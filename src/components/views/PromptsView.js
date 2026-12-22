import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

export class PromptsView extends LitElement {
    static styles = [
        unifiedPageStyles,
        css`
            .layout {
                display: grid;
                grid-template-columns: 220px minmax(0, 1fr);
                gap: var(--space-md);
                align-items: start;
            }
            .list {
                display: flex;
                flex-direction: column;
                gap: 2px;
            }
            .item {
                height: 34px;
                border: none;
                border-radius: var(--radius-sm);
                background: transparent;
                color: var(--text-secondary);
                text-align: left;
                padding: 0 10px;
                font-size: var(--font-size-sm);
                cursor: pointer;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .item:hover {
                background: var(--bg-hover);
            }
            .item.selected {
                background: var(--bg-elevated);
                color: var(--text-primary);
            }
            .form-group.vertical {
                gap: 6px;
            }
            .control {
                width: 100%;
            }
            textarea.control {
                min-height: 180px;
            }
            .button {
                height: 32px;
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
            .button.primary {
                background: var(--accent);
                border-color: var(--accent);
                color: var(--btn-primary-text, #000);
            }
            .button:disabled {
                opacity: 0.5;
                cursor: default;
            }
            .actions {
                display: flex;
                gap: var(--space-sm);
                flex-wrap: wrap;
                align-items: center;
            }
            .file {
                display: flex;
                align-items: center;
                gap: var(--space-sm);
                font-size: var(--font-size-sm);
                color: var(--text-primary);
                min-height: 30px;
            }
            .file label {
                flex: 1;
                min-width: 0;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .file .muted {
                font-size: var(--font-size-xs);
                white-space: nowrap;
            }
            input[type='checkbox'] {
                width: 16px;
                height: 16px;
                accent-color: var(--accent);
            }
            .status {
                font-size: var(--font-size-sm);
                color: var(--text-secondary);
                white-space: pre-line;
            }
            .status.error {
                color: var(--danger);
            }
            @media (max-width: 820px) {
                .layout {
                    grid-template-columns: 1fr;
                }
            }
        `,
    ];

    static properties = {
        state: { type: Object },
        onStateChange: { type: Function },
        _draft: { state: true },
        _status: { state: true },
        _busy: { state: true },
    };

    constructor() {
        super();
        this.state = null;
        this._draft = null;
        this._status = null;
        this._busy = false;
    }

    willUpdate() {
        if (!this._draft && this.state) this._open(this.state.settings.promptId);
    }

    _open(id) {
        const prompt = this.state.prompts.find(item => item.id === id) || this.state.prompts[0];
        this._draft = { ...prompt, fileIds: [...prompt.fileIds] };
        this._status = null;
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

    _save(changes = {}, message = 'Saved') {
        return this._run(async () => {
            this._draft = { ...this._draft, ...changes };
            const { id, state } = await meetingHelper.studio.call('save-prompt', this._draft);
            this._draft = { ...this._draft, id };
            this.onStateChange(state);
            if (message) this._status = { text: message };
        });
    }

    _toggleFile(id, attached) {
        const fileIds = attached ? [...this._draft.fileIds, id] : this._draft.fileIds.filter(item => item !== id);
        // A new prompt is stored only once it has a name and instructions
        if (this._draft.id) this._save({ fileIds }, '');
        else this._draft = { ...this._draft, fileIds };
    }

    _addFiles() {
        return this._run(async () => {
            const { added, errors, state } = await meetingHelper.studio.call('add-files');
            this.onStateChange(state);
            if (added.length) {
                this._draft = { ...this._draft, fileIds: [...this._draft.fileIds, ...added] };
                if (this._draft.id) this.onStateChange((await meetingHelper.studio.call('save-prompt', this._draft)).state);
            }
            if (errors.length) this._status = { text: errors.join('\n'), error: true };
        });
    }

    render() {
        if (!this.state || !this._draft) return '';
        const { prompts, files, settings } = this.state;
        const draft = this._draft;
        return html`
            <div class="unified-page">
                <div class="unified-wrap">
                    <div>
                        <div class="page-title">Prompts and files</div>
                        <div class="page-subtitle">The prompt in use sets how Studio sessions answer</div>
                    </div>
                    <div class="layout">
                        <div class="list">
                            ${prompts.map(
                                prompt =>
                                    html`<button class="item ${prompt.id === draft.id ? 'selected' : ''}" @click=${() => this._open(prompt.id)}>
                                        ${prompt.name}${prompt.id === settings.promptId ? ' (in use)' : ''}
                                    </button>`
                            )}
                            <button
                                class="item"
                                @click=${() => {
                                    this._draft = { id: '', name: '', text: '', fileIds: [] };
                                    this._status = null;
                                }}
                            >
                                + New prompt
                            </button>
                        </div>
                        <section class="surface">
                            <div class="form-grid">
                                <div class="form-group vertical">
                                    <label class="form-label" for="name">Name</label>
                                    <input
                                        id="name"
                                        class="control"
                                        type="text"
                                        .value=${draft.name}
                                        ?disabled=${draft.preset}
                                        @input=${event => (this._draft = { ...draft, name: event.target.value })}
                                    />
                                </div>
                                <div class="form-group vertical">
                                    <label class="form-label" for="text">Instructions</label>
                                    <textarea
                                        id="text"
                                        class="control"
                                        .value=${draft.text}
                                        ?disabled=${draft.preset}
                                        @input=${event => (this._draft = { ...draft, text: event.target.value })}
                                    ></textarea>
                                </div>
                                <div class="actions">
                                    ${
                                        draft.preset
                                            ? html`<button
                                                  class="button"
                                                  @click=${() => (this._draft = { id: '', name: `${draft.name} copy`, text: draft.text, fileIds: [...draft.fileIds] })}
                                              >
                                                  Copy to edit
                                              </button>`
                                            : html`<button class="button primary" ?disabled=${this._busy} @click=${() => this._save()}>Save</button>`
                                    }
                                    ${
                                        draft.id && draft.id !== settings.promptId
                                            ? html`<button
                                                  class="button"
                                                  @click=${async () => this.onStateChange(await meetingHelper.studio.call('update-settings', { promptId: draft.id }))}
                                              >
                                                  Use this prompt
                                              </button>`
                                            : ''
                                    }
                                    ${
                                        draft.id && !draft.preset
                                            ? html`<button
                                                  class="button"
                                                  @click=${() =>
                                                      this._run(async () => {
                                                          this.onStateChange(await meetingHelper.studio.call('delete-prompt', draft.id));
                                                          this._draft = null;
                                                      })}
                                              >
                                                  Delete
                                              </button>`
                                            : ''
                                    }
                                </div>

                                <div class="form-label">Files for this prompt</div>
                                ${files.map(
                                    file => html`
                                        <div class="file">
                                            <input
                                                id="file-${file.id}"
                                                type="checkbox"
                                                .checked=${draft.fileIds.includes(file.id)}
                                                @change=${event => this._toggleFile(file.id, event.target.checked)}
                                            />
                                            <label for="file-${file.id}" title=${file.name}>${file.name}</label>
                                            <span class="muted">${file.characters.toLocaleString()} characters${file.ocr ? ', OCR' : ''}</span>
                                            <button
                                                class="button"
                                                aria-label="Remove ${file.name}"
                                                @click=${() =>
                                                    this._run(async () => {
                                                        this.onStateChange(await meetingHelper.studio.call('remove-file', file.id));
                                                        this._draft = { ...this._draft, fileIds: this._draft.fileIds.filter(id => id !== file.id) };
                                                    })}
                                            >
                                                Remove
                                            </button>
                                        </div>
                                    `
                                )}
                                <div class="actions">
                                    <button class="button" ?disabled=${this._busy} @click=${this._addFiles}>
                                        ${this._busy ? 'Working…' : 'Add files…'}
                                    </button>
                                    <span class="form-help"
                                        >PDF, Word, text or images, up to 20 MB each. Text is extracted on this computer and sent to your provider
                                        with each question.</span
                                    >
                                </div>
                                ${this._status ? html`<div class="status ${this._status.error ? 'error' : ''}" role="status">${this._status.text}</div>` : ''}
                            </div>
                        </section>
                    </div>
                </div>
            </div>
        `;
    }
}

customElements.define('prompts-view', PromptsView);
