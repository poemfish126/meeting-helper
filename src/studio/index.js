const { BrowserWindow, dialog, ipcMain } = require('electron');
const storage = require('../storage');
const store = require('./store');
const knowledge = require('./knowledge');
const { PROVIDERS, streamChat, listModels } = require('./providers');
const { STT_PROVIDERS, transcribe, startLocalWhisper, stopLocalWhisper, checkStt } = require('./stt');
const { QUICK_ACTIONS, buildMeetingContext, parseParticipants, parseCommands } = require('./prompts');
const { StudioSession, buildNotesRequest } = require('./session');
const { captureScreen, captureRegion, captureWithFingerprint, differs } = require('./screen');

let session = null;
let starting = null; // AbortController while a session is being prepared
let screenshotTimer = null;
const CARRY_MINUTES = 5; // transcript carried into the new session when the prompt is switched mid-call

const mainWindow = () => BrowserWindow.getAllWindows().find(window => !window.isStudioOverlay);
const emit = (type, payload) => {
    const window = mainWindow();
    if (window && !window.isDestroyed()) window.webContents.send('studio:event', { type, ...payload });
};

function publicState() {
    const settings = store.getSettings();
    return {
        settings,
        providers: Object.entries(PROVIDERS).map(([id, provider]) => ({
            id,
            label: provider.label,
            kind: provider.kind,
            defaultModel: provider.model || '',
            baseUrl: provider.baseUrl || '',
            keyUrl: provider.keyUrl || '',
            needsKey: !provider.noKey,
            optionalKey: Boolean(provider.optionalKey),
            editableUrl: Boolean(provider.editableUrl),
            webSearch: Boolean(provider.webSearch),
            alwaysSearches: Boolean(provider.alwaysSearches),
            hasKey: Boolean(store.getKey(id)),
        })),
        sttProviders: Object.entries(STT_PROVIDERS).map(([id, provider]) => ({
            id,
            label: provider.label,
            defaultModel: provider.model || '',
            editableUrl: Boolean(provider.editableUrl),
            needsKey: id !== 'local',
            hasKey: Boolean(store.getKey(id)),
        })),
        prompts: store.listPrompts(settings).map(prompt => ({ ...prompt, commands: parseCommands(prompt.text) })),
        files: knowledge.listFiles(),
        quickActions: Object.entries(QUICK_ACTIONS).map(([id, action]) => ({ id, title: action.title })),
        active: Boolean(session),
        carryMinutes: CARRY_MINUTES,
    };
}

async function startSession() {
    await stopSession();
    const settings = store.getSettings();
    const { model, provider } = store.chatOptions(settings);
    const definition = PROVIDERS[provider];
    if (!definition) throw new Error('Choose an AI provider first');
    if (!definition.noKey && !definition.optionalKey && !store.getKey(provider)) throw new Error(`Add your ${definition.label} API key first`);
    if (['openai', 'gemini', 'anthropic'].includes(definition.kind) && !model) throw new Error(`Choose a model for ${definition.label}`);
    checkStt(settings.stt, store.getKey(settings.stt.provider));

    starting = new AbortController();
    const { signal } = starting;
    try {
        if (settings.stt.provider === 'local') {
            emit('preparing', { label: 'Starting speech engine', percentage: null });
            await startLocalWhisper(settings.stt.localModel, progress => emit('preparing', progress), signal);
        }
        signal.throwIfAborted();
    } finally {
        starting = null;
        emit('preparing', { label: '', percentage: null, done: true });
    }

    session = createSession(settings);
    scheduleScreenshots();
    return { id: session.id, promptName: session.prompt.name, sources: settings.sources };
}

// Builds a session for the active prompt and sends the audio to it. Events from a session that has
// been replaced are dropped, so the last words of the previous session do not reach the new view.
function createSession(settings) {
    const id = Date.now().toString();
    const prompt = store.activePrompt(settings);
    storage.saveSession(id, { promptName: prompt.name, customPrompt: prompt.text, participants: parseParticipants(settings.participants) });
    const created = new StudioSession({
        id,
        prompt,
        getSettings: store.getSettings,
        loadFiles: knowledge.readFiles,
        transcribe: (pcm24k, abort) => {
            const { stt, participants } = store.getSettings();
            return transcribe({ settings: stt, key: store.getKey(stt.provider), pcm24k, signal: abort, names: parseParticipants(participants) });
        },
        chat: request => {
            const { onText, ...options } = request;
            return streamChat({ ...store.chatOptions(), ...options }, onText);
        },
        captureScreen: () => captureScreen(mainWindow()),
        emit: (type, payload) => {
            if (session === created) emit(type, payload);
        },
        save: data => storage.saveSession(id, data),
    });
    require('../utils/gemini').setAudioSink((speaker, pcm) => session?.feed(speaker, pcm));
    return created;
}

// Ends the current session and goes on with another prompt in a new one, without stopping capture
// or the speech engine. Both sessions are kept in History; the last minutes of the transcript carry over.
async function switchPrompt(promptId) {
    if (!session) throw new Error('No active session');
    if (!store.listPrompts().some(prompt => prompt.id === promptId)) throw new Error('That prompt no longer exists');
    store.updateSettings({ promptId });
    const previous = session;
    const switchedAt = Date.now();
    const next = createSession(store.getSettings());
    session = next;
    scheduleScreenshots();
    emit('session', { id: next.id, promptName: next.prompt.name, previousPromptName: previous.prompt.name });

    // Audio already goes to the new session; the previous one finishes transcribing its last words.
    await previous.stop();
    const cutoff = switchedAt - CARRY_MINUTES * 60 * 1000;
    next.carryOver(previous.transcript.filter(entry => entry.timestamp >= cutoff));
    if (previous.transcript.length && store.getSettings().autoNotes) {
        generateNotes(previous.id).catch(error => console.error('Meeting notes failed:', error.message));
    }
    return publicState();
}

async function stopSession() {
    starting?.abort();
    clearInterval(screenshotTimer);
    screenshotTimer = null;
    if (!session) return;
    const ending = session;
    session = null;
    require('../utils/gemini').setAudioSink(null);
    await ending.stop();
    stopLocalWhisper();
    if (ending.transcript.length && store.getSettings().autoNotes) {
        generateNotes(ending.id).catch(error => console.error('Meeting notes failed:', error.message));
    }
}

async function generateNotes(id) {
    const saved = storage.getSession(id);
    if (!saved?.transcript?.length) throw new Error('This session has no transcript');
    const context = buildMeetingContext({
        date: new Date(saved.createdAt || Number(id) || Date.now()),
        participants: saved.participants || parseParticipants(store.getSettings().participants),
    });
    const notes = await streamChat({ ...store.chatOptions(), ...buildNotesRequest(saved.transcript, context), webSearch: false });
    storage.saveSession(id, { notes });
    emit('notes', { id, notes });
    return notes;
}

function scheduleScreenshots() {
    clearInterval(screenshotTimer);
    screenshotTimer = null;
    const seconds = store.getSettings().autoScreenshot;
    if (!session || !seconds) return;
    let previous = null;
    let busy = false;
    screenshotTimer = setInterval(async () => {
        if (busy || !session || session.current) return;
        busy = true;
        try {
            const { image, fingerprint } = await captureWithFingerprint(mainWindow());
            if (differs(previous, fingerprint)) {
                previous = fingerprint;
                await session?.ask({ kind: 'screen', image, auto: true });
            }
        } catch (error) {
            emit('error', { message: error.message });
            clearInterval(screenshotTimer);
        } finally {
            busy = false;
        }
    }, seconds * 1000);
}

async function askAboutRegion(text) {
    if (!session) return null;
    const image = await captureRegion();
    if (!image) return null;
    return session?.ask(text?.trim() ? { kind: 'text', text, image } : { kind: 'screen', image });
}

const isActive = () => Boolean(session);

function setTranslate(on) {
    store.updateSettings({ translate: on });
    session?.setTranslate(on);
    emit('state', { state: publicState() });
}

function handleShortcut(action) {
    if (action === 'toggleTranslate') return setTranslate(!store.getSettings().translate);
    if (!session) return;
    if (action === 'pushToTalk') session.togglePushToTalk();
    if (action === 'captureRegion') askAboutRegion().catch(error => emit('error', { message: error.message }));
}

function exportSession(saved) {
    const lines = [`# ${saved.promptName || 'Session'} — ${new Date(saved.createdAt).toLocaleString()}`, ''];
    if (saved.notes) lines.push(saved.notes, '');
    if (saved.transcript?.length) {
        lines.push('## Transcript', '');
        for (const entry of saved.transcript) {
            lines.push(`**${entry.speaker === 'me' ? 'Me' : 'Other'}** (${new Date(entry.timestamp).toLocaleTimeString()}${entry.carried ? ', from the previous session' : ''}): ${entry.text}`, '');
        }
    }
    if (saved.conversationHistory?.length) {
        lines.push('## Assistant', '');
        for (const turn of saved.conversationHistory) lines.push(`### ${turn.transcription}`, '', turn.ai_response, '');
    }
    return lines.join('\n');
}

function setupStudioIpcHandlers() {
    const handle = (channel, handler) =>
        ipcMain.handle(`studio:${channel}`, async (event, ...args) => {
            try {
                return { success: true, data: await handler(...args) };
            } catch (error) {
                const cancelled = error.name === 'AbortError';
                if (!cancelled) console.error(`[Studio] ${channel}:`, error.message);
                return { success: false, cancelled, error: error.message };
            }
        });

    handle('get-state', publicState);
    handle('update-settings', changes => {
        store.updateSettings(changes);
        if ('autoScreenshot' in changes) scheduleScreenshots();
        if ('translate' in changes) session?.setTranslate(changes.translate);
        return publicState();
    });
    handle('set-key', (id, key) => {
        store.setKey(id, String(key || '').trim());
        return publicState();
    });
    handle('list-models', id => {
        const { provider, key, baseUrl } = store.chatOptions(store.getSettings(), id);
        return listModels({ provider, key, baseUrl, signal: AbortSignal.timeout(20000) });
    });
    handle('test-provider', async () => {
        const started = Date.now();
        const text = await streamChat({
            ...store.chatOptions(),
            webSearch: false,
            system: 'Reply with one word.',
            messages: [{ role: 'user', text: 'Say OK.' }],
            signal: AbortSignal.timeout(60000),
        });
        return { text: text.slice(0, 200), milliseconds: Date.now() - started };
    });

    handle('start', startSession);
    handle('stop', stopSession);
    handle('switch-prompt', switchPrompt);
    handle('cancel-start', () => starting?.abort());
    handle('ask', ({ kind, text, withScreen, title }) => {
        if (!session) throw new Error('No active session');
        return session.ask({ kind, text, withScreen, title: typeof title === 'string' ? title.slice(0, 200) : '' });
    });
    handle('ask-region', askAboutRegion);
    handle('cancel', () => session?.cancel());
    handle('push-to-talk', () => session?.togglePushToTalk());

    handle('save-prompt', prompt => ({ id: store.savePrompt(prompt), state: publicState() }));
    handle('delete-prompt', id => {
        store.deletePrompt(id);
        return publicState();
    });
    handle('add-files', async () => {
        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow(), {
            properties: ['openFile', 'multiSelections'],
            filters: [{ name: 'Documents and images', extensions: knowledge.EXTENSIONS.map(extension => extension.slice(1)) }],
        });
        const added = [];
        const errors = [];
        for (const filePath of canceled ? [] : filePaths) {
            try {
                added.push((await knowledge.addFile(filePath)).id);
            } catch (error) {
                errors.push(`${require('path').basename(filePath)}: ${error.message}`);
            }
        }
        return { added, errors, state: publicState() };
    });
    handle('remove-file', id => {
        knowledge.removeFile(id);
        const { promptFiles } = store.getSettings();
        store.updateSettings({
            promptFiles: Object.fromEntries(Object.entries(promptFiles).map(([prompt, ids]) => [prompt, ids.filter(item => item !== id)])),
        });
        return publicState();
    });

    handle('generate-notes', generateNotes);
    handle('export-session', async id => {
        const saved = storage.getSession(id);
        if (!saved) throw new Error('Session not found');
        const { canceled, filePath } = await dialog.showSaveDialog(mainWindow(), { defaultPath: `session-${id}.md` });
        if (canceled) return false;
        require('fs').writeFileSync(filePath, exportSession(saved));
        return true;
    });
}

function shutdown() {
    starting?.abort();
    clearInterval(screenshotTimer);
    if (session) {
        // The app may be erasing its data right now; nothing may be written after this point.
        session.save = () => {};
        session.sttAbort.abort();
        session.cancel();
        session = null;
    }
    stopLocalWhisper();
}

module.exports = { setupStudioIpcHandlers, handleShortcut, isActive, shutdown, exportSession };
