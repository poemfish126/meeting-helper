import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { renderSafeMarkdown } from '../../utils/safeMarkdown.js';

export class StudioView extends LitElement {
    static styles = css`
        * {
            box-sizing: border-box;
            font-family: var(--font);
        }
        :host {
            display: block;
            height: 100%;
            min-height: 0;
        }
        .page {
            display: flex;
            flex-direction: column;
            height: 100%;
            gap: var(--space-sm);
            padding: var(--space-md);
        }
        .columns {
            flex: 1;
            min-height: 0;
            display: grid;
            grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
            gap: var(--space-md);
        }
        .column {
            min-height: 0;
            overflow-y: auto;
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
        }
        .columns.translating {
            grid-template-columns: minmax(0, 5fr) minmax(0, 3fr) minmax(0, 3fr);
        }
        .transcript,
        .translation {
            border-left: 1px solid var(--border);
            padding-left: var(--space-md);
            gap: var(--space-sm);
        }
        .empty {
            color: var(--text-secondary);
            font-size: var(--font-size-sm);
            padding: var(--space-md) 0;
        }
        .answer-title {
            color: var(--text-secondary);
            font-size: var(--font-size-sm);
            margin-bottom: 4px;
            user-select: text;
            overflow-wrap: anywhere;
        }
        .answer-body {
            font-size: var(--response-font-size, 15px);
            line-height: 1.55;
            user-select: text;
            cursor: text;
            overflow-wrap: anywhere;
        }
        .answer-body p,
        .answer-body ul,
        .answer-body ol {
            margin: 0 0 0.6em;
        }
        .answer-body ul,
        .answer-body ol {
            padding-left: 1.4em;
        }
        .answer-body pre {
            background: var(--bg-elevated);
            border-radius: var(--radius-sm);
            padding: 10px;
            overflow-x: auto;
        }
        .answer-body code {
            font-family: var(--font-mono);
            font-size: 0.9em;
        }
        .failed {
            color: var(--danger);
            font-size: var(--font-size-sm);
            user-select: text;
        }
        .line {
            font-size: var(--font-size-sm);
            line-height: 1.5;
            user-select: text;
            cursor: text;
            overflow-wrap: anywhere;
        }
        .speaker {
            color: var(--text-secondary);
            font-weight: var(--font-weight-medium);
            margin-right: 6px;
        }
        .speaker.me {
            color: var(--accent);
        }
        .line.carried {
            opacity: 0.6;
        }
        .line.waiting {
            color: var(--text-secondary);
        }
        .translation .answer-body {
            font-size: var(--font-size-sm);
        }
        .divider {
            font-size: var(--font-size-xs);
            color: var(--text-secondary);
            border-bottom: 1px solid var(--border-color, color-mix(in srgb, var(--text-primary) 15%, transparent));
            padding-bottom: 4px;
            margin-bottom: 4px;
        }
        .row {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            align-items: center;
        }
        button,
        select {
            height: 30px;
            border: 1px solid color-mix(in srgb, var(--text-primary) 22%, transparent);
            border-radius: var(--radius-sm);
            background: transparent;
            color: var(--text-primary);
            font-size: var(--font-size-xs);
            padding: 0 10px;
            cursor: pointer;
        }
        button:hover {
            background: var(--bg-hover);
        }
        button.on {
            border-color: var(--accent);
            color: var(--accent);
        }
        button.command {
            font-family: var(--font-mono);
            letter-spacing: 0.02em;
        }
        button.recording {
            border-color: var(--danger);
            color: var(--danger);
        }
        button.suggestion {
            height: auto;
            min-height: 30px;
            padding: 6px 10px;
            text-align: left;
            white-space: normal;
        }
        button:focus-visible,
        select:focus-visible,
        input:focus-visible {
            outline: 2px solid var(--accent);
            outline-offset: 1px;
        }
        .spacer {
            flex: 1;
        }
        label {
            color: var(--text-secondary);
            font-size: var(--font-size-xs);
            display: flex;
            align-items: center;
            gap: 6px;
        }
        input[type='text'] {
            flex: 1;
            min-width: 160px;
            height: 36px;
            border: 1px solid color-mix(in srgb, var(--text-primary) 22%, transparent);
            border-radius: var(--radius-sm);
            background: var(--bg-elevated);
            color: var(--text-primary);
            font-size: var(--font-size-sm);
            padding: 0 12px;
        }
        input.participants {
            flex: 0 1 200px;
            min-width: 120px;
            height: 30px;
            font-size: var(--font-size-xs);
        }
        .send {
            height: 36px;
            background: var(--accent);
            border-color: var(--accent);
            color: var(--btn-primary-text, #000);
            font-weight: var(--font-weight-medium);
        }
        .send:hover {
            background: var(--accent-hover);
        }
        .notice {
            font-size: var(--font-size-xs);
            color: var(--warning);
            overflow-wrap: anywhere;
        }
        @media (max-width: 760px) {
            .columns,
            .columns.translating {
                grid-template-columns: 1fr;
                grid-template-rows: 3fr 2fr;
            }
            .columns.translating {
                grid-template-rows: 3fr 2fr 2fr;
            }
            .transcript,
            .translation {
                border-left: none;
                border-top: 1px solid var(--border);
                padding: var(--space-sm) 0 0;
            }
        }
    `;

    static properties = {
        session: { type: Object }, // { transcript, answers, speaking, ptt, notice }
        state: { type: Object },
        onStateChange: { type: Function },
    };

    constructor() {
        super();
        this.session = { transcript: [], answers: [], translations: [], speaking: {}, ptt: false, notice: '' };
        this.state = null;
        this.onStateChange = () => {};
    }

    async _call(channel, ...args) {
        try {
            return await meetingHelper.studio.call(channel, ...args);
        } catch (error) {
            if (!error.cancelled) meetingHelper.element().setStudioNotice(error.message);
            return null;
        }
    }

    // Saves this session to History and goes on in a new one with the chosen prompt.
    async _switchPrompt(promptId) {
        if (promptId === this.state.settings.promptId) return;
        const state = await this._call('switch-prompt', promptId);
        if (state) this.onStateChange(state);
    }

    _renderTranscript(transcript) {
        const carried = transcript.filter(entry => entry.carried).length;
        const line = entry =>
            html`<div class="line ${entry.carried ? 'carried' : ''}">
                <span class="speaker ${entry.speaker}">${entry.speaker === 'me' ? 'Me' : 'Other'}</span>${entry.text}
            </div>`;
        if (!carried) return transcript.map(line);
        return [
            html`<div class="divider">From the previous session (${this.session.previousPromptName || 'earlier prompt'})</div>`,
            ...transcript.filter(entry => entry.carried).map(line),
            html`<div class="divider">This session</div>`,
            ...transcript.filter(entry => !entry.carried).map(line),
        ];
    }

    _renderTranslation(item) {
        if (item.kind === 'image') {
            return html`<div>
                <div class="answer-title">Screenshot${item.status === 'pending' && !item.text ? ' — translating…' : ''}</div>
                <div class="answer-body" data-translation=${item.id}></div>
                ${item.error ? html`<div class="failed">${item.error}</div>` : ''}
            </div>`;
        }
        return html`<div class="line ${item.carried ? 'carried' : ''} ${item.status === 'done' ? '' : 'waiting'}">
            <span class="speaker ${item.speaker}">${item.speaker === 'me' ? '我' : '对方'}</span>${item.status === 'done'
                ? item.text
                : item.status === 'error'
                  ? html`${item.source} <span class="failed">(${item.error})</span>`
                  : html`${item.source} …`}
        </div>`;
    }

    async _setting(changes) {
        const state = await this._call('update-settings', changes);
        if (state) this.onStateChange(state);
    }

    _send() {
        const input = this.shadowRoot.querySelector('#question');
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        this._call('ask', { kind: 'text', text });
    }

    // A command from the prompt's <commands> section. One that takes an argument (such as
    // REVIEW_CODE: <code>) uses the question box, or the clipboard when the box is empty, so
    // pasted code keeps its line breaks.
    _runCommand(command) {
        let text = command.name;
        let title = command.name;
        if (command.argument) {
            const input = this.shadowRoot.querySelector('#question');
            let value = input.value.trim();
            if (!value) {
                try {
                    value = window.require('electron').clipboard.readText().trim();
                } catch {
                    value = '';
                }
            }
            if (!value) {
                meetingHelper.element().setStudioNotice(`${command.name} needs the ${command.argument}: copy it, or type it in the box, then press the button again.`);
                return;
            }
            input.value = '';
            const lines = value.split('\n').length;
            text = `${command.name}: ${lines > 1 ? `\n${value}` : value}`;
            title = `${command.name} (${lines > 1 ? `${lines} lines` : value.slice(0, 60)})`;
        }
        this._call('ask', { kind: 'text', text, title });
    }

    _translateShortcut() {
        const mac = navigator.platform.startsWith('Mac');
        return mac ? 'Cmd+Ctrl+Shift+8' : 'Ctrl+Alt+Shift+8';
    }

    _region() {
        const input = this.shadowRoot.querySelector('#question');
        const text = input.value.trim();
        input.value = '';
        this._call('ask-region', text);
    }

    willUpdate() {
        // Follow new content only when the reader is already at the end
        for (const column of this.shadowRoot?.querySelectorAll('.column') || []) {
            column.follow = column.scrollHeight - column.scrollTop - column.clientHeight < 60;
        }
    }

    updated() {
        for (const answer of this.session.answers) {
            const body = this.shadowRoot.querySelector(`[data-answer="${answer.id}"]`);
            if (body && body.source !== answer.text) {
                body.source = answer.text;
                body.innerHTML = renderSafeMarkdown(answer.text);
            }
        }
        for (const item of this.session.translations || []) {
            const body = item.kind === 'image' && this.shadowRoot.querySelector(`[data-translation="${item.id}"]`);
            if (body && body.source !== item.text) {
                body.source = item.text;
                body.innerHTML = renderSafeMarkdown(item.text);
            }
        }
        for (const column of this.shadowRoot.querySelectorAll('.column')) if (column.follow !== false) column.scrollTop = column.scrollHeight;
    }

    _renderAnswer(answer) {
        if (answer.kind === 'followups' && answer.status === 'done') {
            const questions = answer.text
                .split('\n')
                .map(line => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
                .filter(Boolean)
                .slice(0, 5);
            return html`
                <div>
                    <div class="answer-title">Follow-up questions (click for an answer)</div>
                    <div class="row">
                        ${questions.map(
                            question =>
                                html`<button class="suggestion" @click=${() => this._call('ask', { kind: 'text', text: question })}>
                                    ${question}
                                </button>`
                        )}
                    </div>
                </div>
            `;
        }
        return html`
            <div>
                <div class="answer-title">
                    ${answer.title}${answer.status === 'streaming' && !answer.text ? ' — thinking…' : ''}${answer.status === 'cancelled' ? ' — stopped' : ''}
                </div>
                <div class="answer-body" data-answer=${answer.id}></div>
                ${answer.error ? html`<div class="failed">${answer.error}</div>` : ''}
            </div>
        `;
    }

    render() {
        const { transcript, answers, translations = [], speaking, ptt, notice } = this.session;
        const settings = this.state?.settings;
        if (!settings) return '';
        const streaming = answers.some(answer => answer.status === 'streaming');
        const visible = answers.filter(answer => answer.status !== 'cancelled' || answer.text);
        const actions = (this.state.quickActions || []).filter(action => action.id !== 'screen');
        const commands = (this.state.prompts || []).find(prompt => prompt.id === settings.promptId)?.commands || [];

        return html`
            <div class="page">
                <div class="columns ${settings.translate ? 'translating' : ''}">
                    <div class="column" aria-live="polite">
                        ${visible.length ? visible.map(answer => this._renderAnswer(answer)) : html`<div class="empty">Answers appear here. Ask below, or let the assistant respond to the call.</div>`}
                    </div>
                    <div class="column transcript">
                        ${transcript.length ? this._renderTranscript(transcript) : html`<div class="empty">The live transcript appears here.</div>`}
                        ${speaking.them ? html`<div class="line"><span class="speaker">Other</span>…</div>` : ''}
                        ${speaking.me ? html`<div class="line"><span class="speaker me">Me</span>…</div>` : ''}
                    </div>
                    ${settings.translate
                        ? html`<div class="column translation" aria-label="Chinese translation">
                              ${translations.length
                                  ? translations.map(item => this._renderTranslation(item))
                                  : html`<div class="empty">The transcript and screenshots appear here in Chinese.</div>`}
                          </div>`
                        : ''}
                </div>

                ${notice ? html`<div class="notice" role="status">${notice}</div>` : ''}
                ${commands.length
                    ? html`<div class="row" aria-label="Commands from this prompt">
                          ${commands.map(
                              command =>
                                  html`<button
                                      class="command"
                                      @click=${() => this._runCommand(command)}
                                      title="${command.description}${command.aliases.length ? ` (also: ${command.aliases.join(', ')})` : ''}${command.argument
                                          ? ` — uses the text in the box below, or the clipboard`
                                          : ''}"
                                  >
                                      ${command.name}${command.argument ? '…' : ''}
                                  </button>`
                          )}
                      </div>`
                    : ''}

                <div class="row">
                    ${actions.map(action => html`<button @click=${() => this._call('ask', { kind: action.id })}>${action.title}</button>`)}
                    <span class="spacer"></span>
                    <input
                        class="participants"
                        type="text"
                        aria-label="Meeting participants"
                        placeholder="Participants: Priya, Wei…"
                        title="Names on the call, separated by commas. They help transcription spell them and tell who said what; used from the next question."
                        .value=${settings.participants || ''}
                        @change=${event => this._setting({ participants: event.target.value })}
                    />
                    <label title="Saves this session to History and continues in a new one, with the last ${this.state.carryMinutes} minutes of the transcript">
                        Prompt
                        <select @change=${event => this._switchPrompt(event.target.value)}>
                            ${(this.state.prompts || []).map(
                                prompt => html`<option value=${prompt.id} ?selected=${prompt.id === settings.promptId}>${prompt.name}</option>`
                            )}
                        </select>
                    </label>
                    <label>
                        Auto-answer
                        <select @change=${event => this._setting({ autoResponse: event.target.value })}>
                            <option value="off" ?selected=${settings.autoResponse === 'off'}>Off</option>
                            <option value="question" ?selected=${settings.autoResponse === 'question'}>When asked a question</option>
                            <option value="pause" ?selected=${settings.autoResponse === 'pause'}>After every pause</option>
                        </select>
                    </label>
                </div>
                <div class="row">
                    <button @click=${() => this._call('ask', { kind: 'screen' })} title="Capture the whole screen">Screen</button>
                    <button @click=${this._region} title="Select an area of the screen">Region</button>
                    <button
                        class=${settings.useImage ? 'on' : ''}
                        aria-pressed=${settings.useImage}
                        @click=${() => this._setting({ useImage: !settings.useImage })}
                        title="Attach the screen to every question"
                    >
                        Use image: ${settings.useImage ? 'on' : 'off'}
                    </button>
                    <button
                        class=${settings.translate ? 'on' : ''}
                        aria-pressed=${settings.translate}
                        @click=${() => this._setting({ translate: !settings.translate })}
                        title="Translate the transcript and screenshots into Chinese, in a column on the right (default shortcut ${this._translateShortcut()})"
                    >
                        Translate: ${settings.translate ? 'on' : 'off'}
                    </button>
                    <label>
                        Auto capture
                        <select @change=${event => this._setting({ autoScreenshot: Number(event.target.value) })}>
                            ${[0, 10, 30, 60].map(
                                seconds =>
                                    html`<option value=${seconds} ?selected=${settings.autoScreenshot === seconds}>
                                        ${seconds ? `Every ${seconds} s` : 'Off'}
                                    </option>`
                            )}
                        </select>
                    </label>
                    <button class=${ptt ? 'recording' : ''} @click=${() => this._call('push-to-talk')} title="Ask by voice">
                        ${ptt ? 'Listening… press to send' : 'Talk'}
                    </button>
                </div>
                <div class="row">
                    <input
                        id="question"
                        type="text"
                        aria-label="Question"
                        placeholder="Ask anything…"
                        @keydown=${event => event.key === 'Enter' && !event.isComposing && this._send()}
                    />
                    ${streaming ? html`<button class="send" @click=${() => this._call('cancel')}>Stop</button>` : html`<button class="send" @click=${this._send}>Ask</button>`}
                </div>
            </div>
        `;
    }
}

customElements.define('studio-view', StudioView);
