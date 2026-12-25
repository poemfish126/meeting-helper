// The single source of default shortcuts. The renderer asks for them over IPC.
//
// Two groups, each with its own modifiers:
//   Assistant (Command+Control+Shift): asking, listening, reading answers
//   Window (Command+Option+Shift): showing, moving and fading the window
// Number keys for one-step actions, arrow keys for directions. In the assistant group 3 and 4
// are skipped: on macOS, Command+Control+Shift+3/4 copy a screenshot to the clipboard.
const GROUPS = {
    assistant: { name: 'Assistant', mac: 'Cmd+Ctrl+Shift', other: 'Ctrl+Alt+Shift' },
    window: { name: 'Window', mac: 'Cmd+Alt+Shift', other: 'Ctrl+Shift' },
};

const ACTIONS = [
    { key: 'nextStep', group: 'assistant', name: 'Start Session / Ask About Screen', button: '1' },
    { key: 'captureRegion', group: 'assistant', name: 'Capture Region', button: '2' },
    { key: 'pushToTalk', group: 'assistant', name: 'Push to Talk', button: '5' },
    { key: 'previousResponse', group: 'assistant', name: 'Previous Response', button: '6' },
    { key: 'nextResponse', group: 'assistant', name: 'Next Response', button: '7' },
    { key: 'toggleTranslate', group: 'assistant', name: 'Show or Hide Translation', button: '8' },
    { key: 'scrollUp', group: 'assistant', name: 'Scroll Response Up', button: 'Up' },
    { key: 'scrollDown', group: 'assistant', name: 'Scroll Response Down', button: 'Down' },
    { key: 'toggleVisibility', group: 'window', name: 'Show or Hide Window', button: '1' },
    { key: 'toggleClickThrough', group: 'window', name: 'Toggle Click-through', button: '2' },
    { key: 'toggleTransparency', group: 'window', name: 'Toggle See-through', button: '3' },
    { key: 'moveUp', group: 'window', name: 'Move Window Up', button: 'Up' },
    { key: 'moveDown', group: 'window', name: 'Move Window Down', button: 'Down' },
    { key: 'moveLeft', group: 'window', name: 'Move Window Left', button: 'Left' },
    { key: 'moveRight', group: 'window', name: 'Move Window Right', button: 'Right' },
    // A letter, away from the number keys, because it deletes everything
    { key: 'emergencyErase', group: 'window', name: 'Emergency Erase (deletes all data and quits)', button: 'E' },
];

function getDefaultKeybinds(platform = process.platform) {
    const modifiers = group => (platform === 'darwin' ? GROUPS[group].mac : GROUPS[group].other);
    return Object.fromEntries(ACTIONS.map(action => [action.key, `${modifiers(action.group)}+${action.button}`]));
}

function describeActions(platform = process.platform) {
    return ACTIONS.map(({ key, name, group }) => ({
        key,
        name,
        group: `${GROUPS[group].name} (${platform === 'darwin' ? GROUPS[group].mac : GROUPS[group].other})`,
    }));
}

module.exports = { ACTIONS, GROUPS, getDefaultKeybinds, describeActions };
