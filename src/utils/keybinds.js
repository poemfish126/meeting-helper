// The single source of default shortcuts. The renderer asks for them over IPC.
//
// One-step actions use Command+Control+Shift (Ctrl+Alt+Shift elsewhere) with a number key.
// 3 and 4 are skipped: on macOS, Command+Control+Shift+3/4 copy a screenshot to the clipboard.
// Moving, scrolling and the emergency erase keep their own keys: arrows read better than
// numbers, and erasing everything should not sit next to everyday shortcuts.
const ACTIONS = [
    { key: 'nextStep', name: 'Start Session / Ask About Screen', digit: '1' },
    { key: 'toggleVisibility', name: 'Show or Hide Window', digit: '2' },
    { key: 'captureRegion', name: 'Capture Region', digit: '5' },
    { key: 'pushToTalk', name: 'Push to Talk', digit: '6' },
    { key: 'previousResponse', name: 'Previous Response', digit: '7' },
    { key: 'nextResponse', name: 'Next Response', digit: '8' },
    { key: 'toggleClickThrough', name: 'Toggle Click-through', digit: '9' },
    { key: 'toggleTransparency', name: 'Toggle See-through', digit: '0' },
    { key: 'moveUp', name: 'Move Window Up', mac: 'Alt+Up', other: 'Ctrl+Up' },
    { key: 'moveDown', name: 'Move Window Down', mac: 'Alt+Down', other: 'Ctrl+Down' },
    { key: 'moveLeft', name: 'Move Window Left', mac: 'Alt+Left', other: 'Ctrl+Left' },
    { key: 'moveRight', name: 'Move Window Right', mac: 'Alt+Right', other: 'Ctrl+Right' },
    { key: 'scrollUp', name: 'Scroll Response Up', mac: 'Cmd+Shift+Up', other: 'Ctrl+Shift+Up' },
    { key: 'scrollDown', name: 'Scroll Response Down', mac: 'Cmd+Shift+Down', other: 'Ctrl+Shift+Down' },
    { key: 'emergencyErase', name: 'Emergency Erase (deletes all data and quits)', mac: 'Cmd+Shift+E', other: 'Ctrl+Shift+E' },
];

function getDefaultKeybinds(platform = process.platform) {
    const isMac = platform === 'darwin';
    const modifiers = isMac ? 'Cmd+Ctrl+Shift' : 'Ctrl+Alt+Shift';
    return Object.fromEntries(ACTIONS.map(action => [action.key, action.digit ? `${modifiers}+${action.digit}` : isMac ? action.mac : action.other]));
}

module.exports = { ACTIONS, getDefaultKeybinds };
