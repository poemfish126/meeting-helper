const path = require('path');
const { BrowserWindow, desktopCapturer, ipcMain, screen, systemPreferences } = require('electron');

const MAX_WIDTH = 1600; // enough for a vision model to read text, small enough to send quickly

async function captureDisplay(display) {
    if (process.platform === 'darwin' && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))) {
        throw new Error('Allow screen recording in System Settings → Privacy & Security, then restart the app');
    }
    const { width, height } = display.size;
    const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: Math.round(width * display.scaleFactor), height: Math.round(height * display.scaleFactor) },
    });
    const source = sources.find(item => item.display_id === String(display.id)) || sources[0];
    if (!source || source.thumbnail.isEmpty()) throw new Error('The screen could not be captured. Check the screen recording permission.');
    return source.thumbnail;
}

function toJpeg(image) {
    const { width } = image.getSize();
    const resized = width > MAX_WIDTH ? image.resize({ width: MAX_WIDTH, quality: 'best' }) : image;
    return resized.toJPEG(80).toString('base64');
}

const displayOf = window => (window && !window.isDestroyed() ? screen.getDisplayMatching(window.getBounds()) : screen.getPrimaryDisplay());

const captureScreen = async window => toJpeg(await captureDisplay(displayOf(window)));

// A coarse grayscale fingerprint, used to skip automatic captures when nothing changed.
async function captureWithFingerprint(window) {
    const image = await captureDisplay(displayOf(window));
    const bitmap = image.resize({ width: 32, height: 20, quality: 'good' }).toBitmap();
    const fingerprint = [];
    for (let i = 0; i < bitmap.length; i += 4) fingerprint.push((bitmap[i] + bitmap[i + 1] + bitmap[i + 2]) / 3);
    return { image: toJpeg(image), fingerprint };
}

function differs(a, b) {
    if (!a || !b || a.length !== b.length) return true;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length > 3;
}

let regionOpen = false;

// Shows a frozen picture of the screen and lets the user drag a rectangle over it.
async function captureRegion() {
    if (regionOpen) return null;
    regionOpen = true;
    let overlay = null;
    try {
        const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        const image = await captureDisplay(display);
        overlay = new BrowserWindow({
            ...display.bounds,
            frame: false,
            resizable: false,
            movable: false,
            hasShadow: false,
            skipTaskbar: true,
            enableLargerThanScreen: true,
            show: false,
            backgroundColor: '#000000',
            webPreferences: { preload: path.join(__dirname, 'region-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
        });
        overlay.isStudioOverlay = true;
        overlay.setContentProtection(require('../utils/window').isContentProtected());
        overlay.setAlwaysOnTop(true, 'screen-saver');
        overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        await overlay.loadFile(path.join(__dirname, 'region.html'));
        overlay.setBounds(display.bounds);
        overlay.show();
        overlay.focus();

        const contents = overlay.webContents;
        const area = await new Promise(resolve => {
            const onSelect = (event, rect) => {
                if (event.sender === contents) finish(rect);
            };
            const finish = rect => {
                ipcMain.removeListener('studio-region:select', onSelect);
                resolve(rect);
            };
            ipcMain.on('studio-region:select', onSelect);
            overlay.once('closed', () => finish(null));
            // The system may place the window below the menu bar, so tell it its real offset.
            const bounds = overlay.getContentBounds();
            contents.send('studio-region:show', {
                url: `data:image/jpeg;base64,${image.toJPEG(90).toString('base64')}`,
                left: display.bounds.x - bounds.x,
                top: display.bounds.y - bounds.y,
                width: display.bounds.width,
                height: display.bounds.height,
            });
        });
        if (!area) return null;
        const size = image.getSize();
        return toJpeg(image.crop(toPixels(area, display.size, size)));
    } finally {
        regionOpen = false;
        if (overlay && !overlay.isDestroyed()) overlay.destroy();
    }
}

function toPixels(area, displaySize, imageSize) {
    const scaleX = imageSize.width / displaySize.width;
    const scaleY = imageSize.height / displaySize.height;
    const x = Math.max(0, Math.min(imageSize.width - 1, Math.round(area.x * scaleX)));
    const y = Math.max(0, Math.min(imageSize.height - 1, Math.round(area.y * scaleY)));
    return {
        x,
        y,
        width: Math.max(1, Math.min(imageSize.width - x, Math.round(area.width * scaleX))),
        height: Math.max(1, Math.min(imageSize.height - y, Math.round(area.height * scaleY))),
    };
}

module.exports = { captureScreen, captureRegion, captureWithFingerprint, differs, toPixels };
