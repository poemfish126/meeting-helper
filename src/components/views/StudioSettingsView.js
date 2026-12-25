import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

const TYPE_ID = '__type-id__'; // model list entry that switches back to typing an ID

const LANGUAGES = [
    ['auto', 'Detect automatically'],
    ['zh', 'Chinese'],
    ['en', 'English'],
    ['ja', 'Japanese'],
    ['ko', 'Korean'],
    ['es', 'Spanish'],
    ['fr', 'French'],
    ['de', 'German'],
    ['pt', 'Portuguese'],
    ['it', 'Italian'],
    ['ru', 'Russian'],
    ['ar', 'Arabic'],
    ['hi', 'Hindi'],
    ['vi', 'Vietnamese'],
    ['id', 'Indonesian'],
    ['tr', 'Turkish'],
];
const CURL_EXAMPLE = `curl https://example.com/v1/chat/completions \\
  -H "Authorization: Bearer {{API_KEY}}" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "my-model", "stream": true, "messages": "{{MESSAGES}}"}'`;

export class StudioSettingsView extends LitElement {
    static styles = [
        unifiedPageStyles,
        css`
            .form-group.vertical {
                gap: 6px;
            }
            .control {
                width: 320px;
                max-width: 60%;
            }
            textarea.control {
                width: 100%;
                max-width: 100%;
                font-family: var(--font-mono);
                font-size: var(--font-size-xs);
            }
            .button {
                height: 32px;
                width: auto;
                border: 1px solid color-mix(in srgb, var(--text-primary) 22%, transparent);
                border-radius: var(--radius-sm);
                background: transparent;
                color: var(--text-primary);
                font-size: var(--font-size-sm);
                padding: 0 12px;
                cursor: pointer;
            }
            .button:hover {
                background: var(--bg-hover);
            }
            .button:disabled {
                opacity: 0.5;
                cursor: default;
            }
            .actions {
                display: flex;
                align-items: center;
                gap: var(--space-sm);
                flex-wrap: wrap;
            }
            .link {
                color: var(--accent);
                cursor: pointer;
            }
            .status {
                font-size: var(--font-size-sm);
                color: var(--text-secondary);
                user-select: text;
                overflow-wrap: anywhere;
            }
            .status.error {
                color: var(--danger);
            }
            input[type='checkbox'] {
                width: 16px;
                height: 16px;
                accent-color: var(--accent);
            }
        `,
    ];

    static properties = {
        state: { type: Object },
        onStateChange: { type: Function },
        onExternalLink: { type: Function },
        _models: { state: true },
        _status: { state: true },
        _busy: { state: true },
    };

    constructor() {
        super();
        this.state = null;
        this._models = [];
        this._status = null;
        this._busy = false;
    }

    async _run(task) {
        this._busy = true;
        this._status = null;
        try {
            await task();
        } catch (error) {
            this._status = { text: error.message, error: true };
        }
        this._busy = false;
    }

    async _update(changes) {
        try {
            this.onStateChange(await meetingHelper.studio.call('update-settings', changes));
        } catch (error) {
            this._status = { text: error.message, error: true };
        }
    }

    _updateProvider(changes) {
        const { settings } = this.state;
        return this._update({ providers: { ...settings.providers, [settings.provider]: { ...settings.providers[settings.provider], ...changes } } });
    }

    _updateStt(changes) {
        return this._update({ stt: { ...this.state.settings.stt, ...changes } });
    }

    async _setKey(id, input) {
        const key = input.value.trim();
        if (!key) return;
        input.value = '';
        this.onStateChange(await meetingHelper.studio.call('set-key', id, key));
    }

    _renderKey(id, provider) {
        return html`
            <div class="form-group">
                <label class="form-label" for="key-${id}">API key${provider.optionalKey ? ' (optional)' : ''}</label>
                <input
                    id="key-${id}"
                    class="control"
                    type="password"
                    placeholder=${provider.hasKey ? 'Saved. Enter a new key to replace it.' : 'Paste your key'}
                    @change=${event => this._setKey(id, event.target)}
                />
            </div>
            ${
                provider.keyUrl || provider.hasKey
                    ? html`<div class="form-help">
                          ${provider.keyUrl ? html`<span class="link" @click=${() => this.onExternalLink(provider.keyUrl)}>Get a key</span>` : ''}
                          ${
                              provider.hasKey
                                  ? html`<span
                                        class="link"
                                        @click=${async () => this.onStateChange(await meetingHelper.studio.call('set-key', id, ''))}
                                        >Remove saved key</span
                                    >`
                                  : ''
                          }
                      </div>`
                    : ''
            }
        `;
    }

    _renderProvider() {
        const { settings, providers } = this.state;
        const provider = providers.find(item => item.id === settings.provider);
        const saved = settings.providers[provider.id] || {};
        const listable = ['openai', 'gemini', 'anthropic'].includes(provider.kind);

        return html`
            <section class="surface">
                <div class="surface-title">Answers</div>
                <div class="form-grid">
                    <div class="form-group">
                        <label class="form-label" for="provider">Provider</label>
                        <select
                            id="provider"
                            class="control"
                            @change=${event => {
                                this._models = [];
                                this._status = null;
                                this._update({ provider: event.target.value });
                            }}
                        >
                            ${providers.map(item => html`<option value=${item.id} ?selected=${item.id === provider.id}>${item.label}</option>`)}
                        </select>
                    </div>
                    ${
                        provider.editableUrl
                            ? html`<div class="form-group">
                                  <label class="form-label" for="url">Server address</label>
                                  <input
                                      id="url"
                                      class="control"
                                      type="text"
                                      placeholder=${provider.baseUrl || 'http://localhost:1234/v1'}
                                      .value=${saved.baseUrl || ''}
                                      @change=${event => this._updateProvider({ baseUrl: event.target.value.trim() })}
                                  />
                              </div>`
                            : ''
                    }
                    ${provider.needsKey ? this._renderKey(provider.id, provider) : ''}
                    ${
                        provider.kind === 'curl' || provider.id === 'custom-cli'
                            ? html`<div class="form-group vertical">
                                  <label class="form-label" for="command">${provider.kind === 'curl' ? 'cURL command' : 'Command'}</label>
                                  <textarea
                                      id="command"
                                      class="control"
                                      placeholder=${provider.kind === 'curl' ? CURL_EXAMPLE : 'mytool --non-interactive'}
                                      .value=${saved.command || ''}
                                      @change=${event => this._updateProvider({ command: event.target.value.trim() })}
                                  ></textarea>
                                  <div class="form-help">
                                      ${
                                          provider.kind === 'curl'
                                              ? 'Variables: {{TEXT}}, {{SYSTEM_PROMPT}}, {{MESSAGES}}, {{IMAGE}} (JPEG as base64), {{MODEL}}, {{API_KEY}}.'
                                              : 'The question is sent on standard input; the answer is read from standard output. This tool runs with your user permissions.'
                                      }
                                  </div>
                              </div>`
                            : ''
                    }
                    ${
                        provider.kind === 'curl'
                            ? html`<div class="form-group">
                                  <label class="form-label" for="path">Response path</label>
                                  <input
                                      id="path"
                                      class="control"
                                      type="text"
                                      placeholder="choices[0].delta.content"
                                      .value=${saved.responsePath || ''}
                                      @change=${event => this._updateProvider({ responsePath: event.target.value.trim() })}
                                  />
                              </div>`
                            : ''
                    }
                    <div class="form-group">
                        <label class="form-label" for="model">Model</label>
                        ${
                            // A datalist filters its options by the text already in the field, so a saved model hid the loaded list.
                            this._models.length
                                ? html`<select
                                      id="model"
                                      class="control"
                                      @change=${event => {
                                          if (event.target.value === TYPE_ID) this._models = [];
                                          else this._updateProvider({ model: event.target.value });
                                      }}
                                  >
                                      ${[...new Set([saved.model || provider.defaultModel, ...this._models].filter(Boolean))]
                                          .sort()
                                          .map(model => html`<option value=${model} ?selected=${model === (saved.model || provider.defaultModel)}>${model}</option>`)}
                                      <option value=${TYPE_ID}>Type a different ID…</option>
                                  </select>`
                                : html`<input
                                      id="model"
                                      class="control"
                                      type="text"
                                      placeholder=${provider.defaultModel || (listable ? 'Load models or type an ID' : 'Default')}
                                      .value=${saved.model || ''}
                                      @change=${event => this._updateProvider({ model: event.target.value.trim() })}
                                  />`
                        }
                    </div>
                    ${
                        provider.webSearch
                            ? html`<div class="form-group">
                                  <label class="form-label" for="search">Web search (may cost extra)</label>
                                  <input
                                      id="search"
                                      type="checkbox"
                                      .checked=${settings.webSearch}
                                      @change=${event => this._update({ webSearch: event.target.checked })}
                                  />
                              </div>`
                            : ''
                    }
                    ${provider.alwaysSearches ? html`<div class="form-help">This provider always searches the web.</div>` : ''}
                    <div class="actions">
                        ${
                            listable
                                ? html`<button
                                      class="button"
                                      ?disabled=${this._busy}
                                      @click=${() =>
                                          this._run(async () => {
                                              this._models = await meetingHelper.studio.call('list-models', provider.id);
                                              this._status = { text: `${this._models.length} models loaded. Choose one in the model list.` };
                                          })}
                                  >
                                      Load models
                                  </button>`
                                : ''
                        }
                        <button
                            class="button"
                            ?disabled=${this._busy}
                            @click=${() =>
                                this._run(async () => {
                                    const { text, milliseconds } = await meetingHelper.studio.call('test-provider');
                                    this._status = { text: `Works: “${text}” in ${(milliseconds / 1000).toFixed(1)} s` };
                                })}
                        >
                            Test
                        </button>
                        ${this._busy ? html`<span class="status">Working…</span>` : ''}
                        ${this._status ? html`<span class="status ${this._status.error ? 'error' : ''}" role="status">${this._status.text}</span>` : ''}
                    </div>
                </div>
            </section>
        `;
    }

    _renderTranscription() {
        const { settings, sttProviders } = this.state;
        const { stt } = settings;
        const provider = sttProviders.find(item => item.id === stt.provider);
        return html`
            <section class="surface">
                <div class="surface-title">Transcription</div>
                <div class="form-grid">
                    <div class="form-group">
                        <label class="form-label" for="stt">Provider</label>
                        <select id="stt" class="control" @change=${event => this._updateStt({ provider: event.target.value, model: '' })}>
                            ${sttProviders.map(item => html`<option value=${item.id} ?selected=${item.id === stt.provider}>${item.label}</option>`)}
                        </select>
                    </div>
                    ${
                        stt.provider === 'local'
                            ? html`<div class="form-group">
                                      <label class="form-label" for="whisper">Speech model</label>
                                      <select id="whisper" class="control" @change=${event => this._updateStt({ localModel: event.target.value })}>
                                          ${[
                                              ['tiny', 'Tiny (75 MB, fastest)'],
                                              ['base', 'Base (141 MB)'],
                                              ['small', 'Small (465 MB, recommended)'],
                                              ['large-v3-turbo', 'Large v3 Turbo (547 MB, most accurate)'],
                                          ].map(
                                              ([value, label]) => html`<option value=${value} ?selected=${stt.localModel === value}>${label}</option>`
                                          )}
                                      </select>
                                  </div>
                                  <div class="form-help">Audio stays on this computer. The model is downloaded on first use.</div>`
                            : html`
                                  ${
                                      provider.editableUrl
                                          ? html`<div class="form-group">
                                                <label class="form-label" for="stt-url">Server address</label>
                                                <input
                                                    id="stt-url"
                                                    class="control"
                                                    type="text"
                                                    placeholder="http://localhost:8000/v1"
                                                    .value=${stt.baseUrl}
                                                    @change=${event => this._updateStt({ baseUrl: event.target.value.trim() })}
                                                />
                                            </div>`
                                          : ''
                                  }
                                  ${this._renderKey(provider.id, { ...provider, optionalKey: provider.editableUrl })}
                                  <div class="form-group">
                                      <label class="form-label" for="stt-model">Model</label>
                                      <input
                                          id="stt-model"
                                          class="control"
                                          type="text"
                                          placeholder=${provider.defaultModel}
                                          .value=${stt.model}
                                          @change=${event => this._updateStt({ model: event.target.value.trim() })}
                                      />
                                  </div>
                              `
                    }
                    <div class="form-group">
                        <label class="form-label" for="language">Spoken language</label>
                        <select id="language" class="control" @change=${event => this._updateStt({ language: event.target.value })}>
                            ${LANGUAGES.map(([value, label]) => html`<option value=${value} ?selected=${stt.language === value}>${label}</option>`)}
                        </select>
                    </div>
                </div>
            </section>
        `;
    }

    _renderSession() {
        const { settings } = this.state;
        const checkbox = (key, label) => html`
            <div class="form-group">
                <label class="form-label" for=${key}>${label}</label>
                <input id=${key} type="checkbox" .checked=${settings[key]} @change=${event => this._update({ [key]: event.target.checked })} />
            </div>
        `;
        return html`
            <section class="surface">
                <div class="surface-title">Sessions</div>
                <div class="form-grid">
                    <div class="form-group">
                        <label class="form-label" for="sources">Listen to</label>
                        <select id="sources" class="control" @change=${event => this._update({ sources: event.target.value })}>
                            <option value="both" ?selected=${settings.sources === 'both'}>Me and the other side</option>
                            <option value="them" ?selected=${settings.sources === 'them'}>Only the other side (system audio)</option>
                            <option value="me" ?selected=${settings.sources === 'me'}>Only me (microphone)</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label class="form-label" for="participants">Meeting participants</label>
                        <textarea
                            id="participants"
                            class="control"
                            rows="2"
                            placeholder="Priya Shah, Wei Chen, Marco"
                            .value=${settings.participants || ''}
                            @change=${event => this._update({ participants: event.target.value })}
                        ></textarea>
                    </div>
                    <div class="form-help">
                        Names separated by commas or lines. They help speech recognition spell names and let the assistant tell who
                        said what and who owns an action item. Changes apply to the next question.
                    </div>
                    <div class="form-help">
                        Use headphones when listening to both, so the microphone does not pick up the other side. Tell participants when you
                        transcribe a call; many places require their consent.
                    </div>
                    ${checkbox('autoNotes', 'Write meeting notes when a session ends')}
                    ${checkbox('autoFollowUps', 'Suggest follow-up questions after every answer')}
                    <div class="form-help">Both send an extra request to your provider.</div>
                </div>
            </section>
        `;
    }

    render() {
        if (!this.state) return '';
        return html`
            <div class="unified-page">
                <div class="unified-wrap">
                    <div>
                        <div class="page-title">Providers</div>
                        <div class="page-subtitle">Used by Studio sessions</div>
                    </div>
                    ${this._renderProvider()} ${this._renderTranscription()} ${this._renderSession()}
                </div>
            </div>
        `;
    }
}

customElements.define('studio-settings-view', StudioSettingsView);
