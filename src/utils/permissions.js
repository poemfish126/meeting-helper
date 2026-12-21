// macOS privacy permissions: microphone, and screen recording (which also covers system audio,
// since SystemAudioDump captures it through ScreenCaptureKit).
const { app, desktopCapturer, ipcMain, shell, systemPreferences } = require('electron');
const { execFile } = require('child_process');
const path = require('path');

const SETTINGS_PANES = {
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
};

function mediaStatus(kind) {
    if (process.platform !== 'darwin') return 'granted';
    try {
        return systemPreferences.getMediaAccessStatus(kind);
    } catch {
        return 'unknown';
    }
}

function run(file, args) {
    return new Promise(resolve => {
        execFile(file, args, { timeout: 3000 }, (error, stdout) => resolve(error ? '' : stdout.trim()));
    });
}

const TERM_PROGRAMS = { 'iTerm.app': 'iTerm', Apple_Terminal: 'Terminal', vscode: 'Visual Studio Code', WarpTerminal: 'Warp', ghostty: 'Ghostty' };

// macOS records the grant against the "responsible" app. Packaged, that is this app; started with
// `npm start`, it is the terminal (or editor) the command ran in, which launched us.
let responsibleApp = null;
async function findResponsibleApp() {
    if (responsibleApp) return responsibleApp;
    if (app.isPackaged) return (responsibleApp = { name: app.getName(), path: '' });
    const bundleId = process.env.__CFBundleIdentifier;
    if (bundleId && /^[\w.-]+$/.test(bundleId)) {
        const found = (await run('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == '${bundleId}'`])).split('\n')[0];
        if (found) return (responsibleApp = { name: path.basename(found, '.app'), path: found });
    }
    const name = TERM_PROGRAMS[process.env.TERM_PROGRAM] || 'your terminal app';
    return (responsibleApp = { name, path: '' });
}

async function getStatus() {
    const microphone = mediaStatus('microphone');
    const screen = mediaStatus('screen');
    return {
        platform: process.platform,
        packaged: app.isPackaged,
        responsibleApp: process.platform === 'darwin' ? await findResponsibleApp() : null,
        microphone,
        screen,
        allGranted: microphone === 'granted' && screen === 'granted',
    };
}

function setupPermissionIpcHandlers() {
    ipcMain.handle('permissions:status', () => getStatus());

    // Shows the system prompt the first time; once answered, macOS only changes it in System Settings.
    ipcMain.handle('permissions:request', async (_, kind) => {
        if (process.platform !== 'darwin') return getStatus();
        if (kind === 'microphone' && mediaStatus('microphone') === 'not-determined') {
            await systemPreferences.askForMediaAccess('microphone').catch(() => false);
        }
        if (kind === 'screen') {
            // Asking for sources makes macOS show its prompt and list the app under Screen Recording.
            await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => {});
        }
        return getStatus();
    });

    ipcMain.handle('permissions:open-settings', async (_, kind) => {
        const pane = SETTINGS_PANES[kind];
        if (!pane || process.platform !== 'darwin') return false;
        await shell.openExternal(pane);
        return true;
    });

    // macOS applies a new Screen Recording grant only to processes started after it.
    ipcMain.handle('permissions:relaunch', () => {
        app.relaunch();
        app.exit(0);
    });
}

module.exports = { setupPermissionIpcHandlers, getStatus };
