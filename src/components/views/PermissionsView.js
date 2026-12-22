import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

const ipc = () => window.require('electron').ipcRenderer;

const ITEMS = [
    {
        kind: 'microphone',
        title: 'Microphone',
        uses: 'Hears your own voice: Studio "Me" track, push to talk, and mic or mixed audio mode.',
        pane: 'Microphone',
    },
    {
        kind: 'screen',
        title: 'Screen & System Audio Recording',
        uses: 'Reads the screen for screenshots and region capture, and records the other side of the call (system audio).',
        pane: 'Screen & System Audio Recording',
    },
];

const STATUS_LABEL = {
    granted: 'Allowed',
    denied: 'Not allowed',
    restricted: 'Blocked by policy',
    'not-determined': 'Not asked yet',
    unknown: 'Unknown',
};

export class PermissionsView extends LitElement {
    static styles = [
        unifiedPageStyles,
        css`
            .perm {
                display: grid;
                gap: var(--space-sm);
                padding: var(--space-md);
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                background: var(--bg-elevated);
            }

            .perm-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: var(--space-sm);
            }

            .perm-title {
                color: var(--text-primary);
                font-size: var(--font-size-md);
                font-weight: var(--font-weight-semibold);
            }

            .badge {
                border-radius: 999px;
                padding: 2px 10px;
                font-size: var(--font-size-xs);
                border: 1px solid currentColor;
                white-space: nowrap;
            }

            .badge.ok {
                color: var(--success, #3fb950);
            }

            .badge.bad {
                color: var(--danger, #f85149);
            }

            .badge.wait {
                color: var(--warning, #d29922);
            }

            .uses {
                color: var(--text-secondary);
                font-size: var(--font-size-sm);
                line-height: 1.45;
            }

            ol {
                margin: 0;
                padding-left: 20px;
                color: var(--text-secondary);
                font-size: var(--font-size-sm);
                line-height: 1.6;
            }

            b {
                color: var(--text-primary);
            }

            .buttons {
                display: flex;
                flex-wrap: wrap;
                gap: var(--space-sm);
            }

            button {
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                padding: 8px 12px;
                background: var(--bg-surface);
                color: var(--text-primary);
                font-size: var(--font-size-sm);
                cursor: pointer;
            }

            button:hover {
                border-color: var(--border-strong);
            }

            button.primary {
                background: var(--btn-primary-bg);
                color: var(--btn-primary-text);
                border-color: transparent;
            }

            .banner {
                padding: var(--space-sm) var(--space-md);
                border-radius: var(--radius-sm);
                font-size: var(--font-size-sm);
                line-height: 1.5;
                border: 1px solid var(--border);
                color: var(--text-secondary);
            }

            .banner.ok {
                border-color: var(--success, #3fb950);
                color: var(--text-primary);
            }

            .check {
                display: flex;
                align-items: center;
                gap: 8px;
                color: var(--text-secondary);
                font-size: var(--font-size-sm);
            }

            code {
                font-family: var(--font-mono);
                font-size: var(--font-size-xs);
                color: var(--text-primary);
            }
        `,
    ];

    static properties = {
        onDone: { type: Function },
        _status: { state: true },
        _checkOnStartup: { state: true },
        _screenWasMissing: { state: true },
    };

    constructor() {
        super();
        this.onDone = () => {};
        this._status = null;
        this._checkOnStartup = true;
        this._screenWasMissing = false;
        this._refresh = this._refresh.bind(this);
    }

    connectedCallback() {
        super.connectedCallback();
        this._refresh();
        meetingHelper.storage.getPreferences().then(prefs => (this._checkOnStartup = prefs.checkPermissionsOnStartup !== false));
        // Pick up changes made in System Settings as soon as the user comes back.
        window.addEventListener('focus', this._refresh);
        this._timer = setInterval(this._refresh, 2000);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('focus', this._refresh);
        clearInterval(this._timer);
    }

    async _refresh() {
        const status = await ipc().invoke('permissions:status');
        if (status.screen !== 'granted') this._screenWasMissing = true;
        this._status = status;
    }

    async _request(kind) {
        this._status = await ipc().invoke('permissions:request', kind);
    }

    _open(kind) {
        ipc().invoke('permissions:open-settings', kind);
    }

    _setCheckOnStartup(enabled) {
        this._checkOnStartup = enabled;
        meetingHelper.storage.updatePreference('checkPermissionsOnStartup', enabled);
    }

    _badge(value) {
        const tone = value === 'granted' ? 'ok' : value === 'not-determined' ? 'wait' : 'bad';
        return html`<span class="badge ${tone}">${STATUS_LABEL[value] || value}</span>`;
    }

    _steps(item, appName) {
        const status = this._status[item.kind];
        if (status === 'restricted') {
            return html`<div class="uses">Your organization's device management blocks this permission. Ask your IT administrator to allow it.</div>`;
        }
        const askFirst = item.kind === 'microphone' && status === 'not-determined';
        return html`
            <ol>
                ${askFirst ? html`<li>Click <b>Ask macOS</b> and choose <b>Allow</b> in the dialog. If no dialog appears, continue below.</li>` : ''}
                <li>Click <b>Open System Settings</b> (Privacy &amp; Security → <b>${item.pane}</b>).</li>
                <li>Find <b>${appName}</b> and turn its switch on. If it is not listed, click <b>+</b> and add it from Applications.</li>
                ${
                    item.kind === 'screen'
                        ? html`<li>If macOS asks to quit and reopen, choose <b>Later</b>, then click <b>Restart app</b> here.</li>`
                        : html`<li>Come back here; the status updates by itself.</li>`
                }
            </ol>
            <div class="buttons">
                ${askFirst ? html`<button class="primary" @click=${() => this._request(item.kind)}>Ask macOS</button>` : ''}
                ${
                    item.kind === 'screen' && status !== 'granted'
                        ? html`<button @click=${() => this._request('screen')}>Add to the list</button>`
                        : ''
                }
                <button class=${askFirst ? '' : 'primary'} @click=${() => this._open(item.kind)}>Open System Settings</button>
            </div>
        `;
    }

    render() {
        const status = this._status;
        if (!status) return html`<div class="unified-page"><div class="unified-wrap"><div class="page-title">Permissions</div></div></div>`;

        const appName = status.responsibleApp?.name || 'Meeting Helper';
        const notMac = status.platform !== 'darwin';

        return html`
            <div class="unified-page">
                <div class="unified-wrap">
                    <div>
                        <div class="page-title">Permissions</div>
                        <div class="page-subtitle">The app needs these to hear the call and see your screen.</div>
                    </div>

                    ${
                        notMac
                            ? html`<div class="banner ok">No system permissions to check on this platform.</div>`
                            : status.allGranted
                              ? html`<div class="banner ok">All permissions are allowed. You are ready to go.</div>`
                              : html`
                                    <div class="banner">
                                        macOS keeps these permissions for <b>${appName}</b>.
                                        ${
                                            status.packaged
                                                ? ''
                                                : html`Because the app was started from <b>${appName}</b> (development mode), turn the switch on for
                                                      <b>${appName}</b>, not for Electron.`
                                        }
                                    </div>
                                `
                    }

                    ${
                        notMac
                            ? ''
                            : ITEMS.map(
                                  item => html`
                                      <section class="perm">
                                          <div class="perm-head">
                                              <span class="perm-title">${item.title}</span>
                                              ${this._badge(status[item.kind])}
                                          </div>
                                          <div class="uses">${item.uses}</div>
                                          ${status[item.kind] === 'granted' ? '' : this._steps(item, appName)}
                                      </section>
                                  `
                              )
                    }

                    ${
                        !notMac && (status.screen !== 'granted' || this._screenWasMissing)
                            ? html`
                                  <section class="surface">
                                      <div class="surface-title">Restart after allowing Screen Recording</div>
                                      <div class="surface-subtitle">
                                          macOS applies a new Screen Recording permission only after the app restarts, so the status may still show
                                          “Not allowed” until then.
                                          ${status.packaged ? '' : html`If it still does after the restart, quit and reopen <b>${appName}</b> too.`}
                                      </div>
                                      <div class="buttons"><button @click=${() => ipc().invoke('permissions:relaunch')}>Restart app</button></div>
                                  </section>
                              `
                            : ''
                    }

                    <div class="buttons" style="align-items:center;justify-content:space-between;">
                        <label class="check">
                            <input type="checkbox" .checked=${this._checkOnStartup} @change=${e => this._setCheckOnStartup(e.target.checked)} />
                            Check permissions when the app starts
                        </label>
                        <button @click=${() => this.onDone()}>${status.allGranted || notMac ? 'Done' : 'Skip for now'}</button>
                    </div>
                </div>
            </div>
        `;
    }
}

customElements.define('permissions-view', PermissionsView);
