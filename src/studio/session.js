const { Segmenter } = require('./audio');
const { isQuestion, isEcho, selectKnowledge } = require('./text');
const { QUICK_ACTIONS, NOTES_PROMPT, buildSystemPrompt, buildMeetingContext, parseParticipants } = require('./prompts');
const { Translator } = require('./translation');

const TRANSCRIPT_CHARS = 12000; // recent conversation sent with each question
const TURNS = 6; // earlier questions and answers sent with each question
const PTT_TIMEOUT_MS = 10000;
const SPEAKERS = { them: 'Other', me: 'Me' };

const formatTranscript = transcript =>
    transcript
        .filter(entry => entry.text)
        .map(entry => `${SPEAKERS[entry.speaker]}: ${entry.text}`)
        .join('\n');

// One live session. All I/O is injected, so the logic can be tested without Electron.
class StudioSession {
    constructor({ id, prompt, getSettings, loadFiles, transcribe, chat, captureScreen, emit, save }) {
        Object.assign(this, { id, prompt, getSettings, loadFiles, transcribe, chat, captureScreen, emit, save });
        this.transcript = [];
        this.turns = [];
        this.notes = '';
        this.counter = 0;
        this.current = null;
        this.autoWaiting = false;
        this.closed = false;
        this.ptt = null;
        this.sttAbort = new AbortController();
        this.pendingSpeech = new Set();
        this.lastAudio = { them: 0, me: 0 };
        this.segmenters = { them: this._createSegmenter('them'), me: this._createSegmenter('me') };
        // Capture can stop delivering audio while someone is mid-sentence; close the segment then.
        this.idleTimer = setInterval(() => {
            for (const speaker of ['them', 'me']) {
                if (this.segmenters[speaker].speaking && Date.now() - this.lastAudio[speaker] > 1500) this.segmenters[speaker].flush();
            }
        }, 500);
        this.idleTimer.unref?.();
        this.translator = null;
        this.translations = [];
        if (getSettings().translate) this.setTranslate(true);
    }

    // The translation column: while it is on, every transcript line and every screenshot is translated.
    // Turning it off keeps what was translated, so turning it on again only translates what is new.
    setTranslate(on) {
        if (this.closed || Boolean(on) === Boolean(this.translator)) return;
        if (!on) {
            this.translator.stop();
            this.translations = this.translator.items;
            this.translator = null;
            return;
        }
        this.translator = new Translator({
            chat: request => this.chat(request),
            emit: this.emit,
            save: translations => this.save({ translations }),
            items: this.translations,
        });
        this.translator.addLines(this.transcript);
    }

    _createSegmenter(speaker) {
        let startedAt = 0;
        return new Segmenter({
            onStart: () => {
                startedAt = Date.now();
                this.emit('speaking', { speaker, active: true });
            },
            onSegment: audio => {
                this.emit('speaking', { speaker, active: false });
                if (!audio) return;
                const task = this._addSpeech(speaker, startedAt, audio).finally(() => this.pendingSpeech.delete(task));
                this.pendingSpeech.add(task);
            },
        });
    }

    feed(speaker, pcm) {
        if (this.closed) return;
        if (speaker === 'me' && this.ptt) {
            this.ptt.segmenter.feed(pcm);
            return;
        }
        const { sources } = this.getSettings();
        if (sources !== 'both' && sources !== speaker) return;
        this.lastAudio[speaker] = Date.now();
        this.segmenters[speaker].feed(pcm);
    }

    async _addSpeech(speaker, startedAt, audio) {
        let text;
        try {
            text = await this.transcribe(audio, this.sttAbort.signal);
        } catch (error) {
            if (error.name !== 'AbortError') this.emit('error', { message: `Transcription: ${error.message}` });
            return;
        }
        if (!text) return;

        if (speaker === 'me') {
            const others = this.transcript.filter(entry => entry.speaker === 'them' && Math.abs(entry.timestamp - startedAt) < 15000);
            if (
                isEcho(
                    text,
                    others.map(entry => entry.text)
                )
            )
                return;
        }

        const entry = { id: `${startedAt}-${speaker}`, speaker, text, timestamp: startedAt };
        this.transcript.push(entry);
        // Two people are transcribed in parallel and may finish out of order.
        this.transcript.sort((a, b) => a.timestamp - b.timestamp);
        this.emit('transcript', { transcript: this.transcript });
        this._save();
        this.translator?.addLines([entry]);
        if (speaker === 'them' && !this.closed) this._maybeAutoRespond(text);
    }

    _maybeAutoRespond(text) {
        const mode = this.getSettings().autoResponse;
        if (mode === 'pause' && this.segmenters.them.speaking) return; // they are still talking
        if (mode === 'pause' || (mode === 'question' && isQuestion(text))) {
            this.ask({ kind: 'say', auto: true, title: text }).catch(() => {});
        }
    }

    // kind: a QUICK_ACTIONS key, or 'text' for a typed or spoken question
    async ask({ kind = 'text', text = '', image = null, withScreen = false, auto = false, title = '' }) {
        if (this.closed) return null;
        if (this.current) {
            if (auto && !this.current.auto) {
                this.autoWaiting = true; // never interrupt something the user asked for
                return null;
            }
            this.current.controller.abort();
        }

        const action = QUICK_ACTIONS[kind];
        const question = kind === 'text' ? text.trim() : action?.text;
        if (!question) return null;
        const settings = this.getSettings();
        const request = { id: `${this.id}-${++this.counter}`, auto, controller: new AbortController() };
        this.current = request;
        const answer = {
            id: request.id,
            kind,
            auto,
            title: title || action?.title || text.trim(),
            text: '',
            status: 'streaming',
            timestamp: Date.now(),
        };
        this.emit('answer', answer);

        try {
            let screenshot = image;
            if (!screenshot && (withScreen || kind === 'screen' || (settings.useImage && kind !== 'followups')))
                screenshot = await this.captureScreen();
            request.controller.signal.throwIfAborted();
            if (screenshot) this.translator?.addImage(screenshot);

            answer.text = await this.chat({
                ...this._buildRequest(question, screenshot, kind),
                signal: request.controller.signal,
                onText: partial => {
                    if (this.current !== request) return;
                    answer.text = partial;
                    this.emit('answer', { ...answer });
                },
            });
            request.controller.signal.throwIfAborted();
            answer.status = 'done';
            this.turns.push({ question: answer.title, prompt: question, answer: answer.text, kind, auto, timestamp: answer.timestamp });
            this._save();
        } catch (error) {
            const aborted = request.controller.signal.aborted;
            answer.status = aborted ? 'cancelled' : 'error';
            if (!aborted) answer.error = error.message;
        }
        if (this.current === request) this.current = null;
        this.emit('answer', { ...answer });

        if (answer.status === 'done' && !this.current && !this.closed) {
            if (this.autoWaiting) {
                this.autoWaiting = false;
                this.ask({ kind: 'say', auto: true }).catch(() => {});
            } else if (settings.autoFollowUps && kind !== 'followups') {
                this.ask({ kind: 'followups', auto: true }).catch(() => {});
            }
        }
        return answer;
    }

    _buildRequest(question, image, kind) {
        const transcript = formatTranscript(this.transcript);
        const files = selectKnowledge(this.loadFiles(this.prompt.fileIds || []), `${question}\n${transcript.slice(-1500)}`);
        const messages = this.turns
            .filter(turn => turn.kind !== 'followups')
            .slice(-TURNS)
            .flatMap(turn => [
                { role: 'user', text: turn.auto || turn.kind !== 'text' ? `${turn.prompt} (${turn.question})` : turn.prompt },
                { role: 'assistant', text: turn.answer },
            ]);
        // A summary needs the whole conversation; other answers need the recent part.
        const recent = kind === 'summary' ? transcript : transcript.slice(-TRANSCRIPT_CHARS);
        messages.push({ role: 'user', text: recent ? `<transcript>\n${recent}\n</transcript>\n\n${question}` : question, image });
        const context = buildMeetingContext({ participants: parseParticipants(this.getSettings().participants) });
        return { system: buildSystemPrompt(this.prompt, files, context), messages };
    }

    cancel() {
        this.autoWaiting = false;
        this.current?.controller.abort();
    }

    // Push to talk: press once to speak; a pause or a second press sends the question.
    togglePushToTalk() {
        if (this.ptt) {
            if (this.ptt.segmenter.speaking) this.ptt.segmenter.flush();
            else this._endPushToTalk();
            return;
        }
        const segmenter = new Segmenter({
            silenceMs: 1200,
            onStart: () => clearTimeout(this.ptt?.timer),
            onSegment: async audio => {
                this._endPushToTalk();
                if (!audio) return;
                try {
                    const text = await this.transcribe(audio, this.sttAbort.signal);
                    if (text) await this.ask({ kind: 'text', text });
                    else this.emit('error', { message: 'No speech was recognized' });
                } catch (error) {
                    if (error.name !== 'AbortError') this.emit('error', { message: `Transcription: ${error.message}` });
                }
            },
        });
        this.ptt = { segmenter, timer: setTimeout(() => this._endPushToTalk(), PTT_TIMEOUT_MS) };
        this.emit('ptt', { active: true });
    }

    _endPushToTalk() {
        if (!this.ptt) return;
        clearTimeout(this.ptt.timer);
        this.ptt = null;
        this.emit('ptt', { active: false });
    }

    // Adds the end of the previous session's transcript when the prompt is switched mid-call,
    // so the new prompt knows what was said just before. Entries keep their time and are marked carried.
    carryOver(entries) {
        if (this.closed) return;
        const known = new Set(this.transcript.map(entry => entry.id));
        const added = entries.filter(entry => entry.text && !known.has(entry.id)).map(entry => ({ ...entry, carried: true }));
        if (!added.length) return;
        this.transcript.push(...added);
        this.transcript.sort((a, b) => a.timestamp - b.timestamp);
        this.emit('transcript', { transcript: this.transcript });
        this._save();
        this.translator?.addLines(added);
    }

    _save() {
        this.save({
            transcript: this.transcript,
            conversationHistory: this.turns
                .filter(turn => turn.kind !== 'followups')
                .map(turn => ({ timestamp: turn.timestamp, transcription: turn.question, ai_response: turn.answer })),
        });
    }

    // Finishes transcription of the last words before the session is closed.
    async stop() {
        if (this.closed) return;
        clearInterval(this.idleTimer);
        this._endPushToTalk();
        this.closed = true;
        this.cancel();
        this.segmenters.them.flush();
        this.segmenters.me.flush();
        const timeout = setTimeout(() => this.sttAbort.abort(), 15000);
        await Promise.allSettled([...this.pendingSpeech]);
        clearTimeout(timeout);
        this.translator?.stop();
    }
}

function buildNotesRequest(transcript, context = '') {
    return { system: context ? `${NOTES_PROMPT}\n\n${context}` : NOTES_PROMPT, messages: [{ role: 'user', text: `<transcript>\n${formatTranscript(transcript)}\n</transcript>` }] };
}

module.exports = { StudioSession, buildNotesRequest, formatTranscript };
