const test = require('node:test');
const assert = require('node:assert');
const { PRESETS, parseCommands } = require('../src/studio/prompts');

test('reads commands, their arguments and alternative names from a prompt', () => {
    const commands = parseCommands(PRESETS.find(prompt => prompt.id === 'interviewer-sde').text);
    assert.deepEqual(
        commands.map(command => command.name),
        ['START', 'SKIP_INTRO', 'REVIEW_CODE', 'NEXT', 'QA', 'SUMMARIZE_FOLLOWUPS', 'DEBRIEF']
    );
    const review = commands.find(command => command.name === 'REVIEW_CODE');
    assert.equal(review.argument, 'code');
    assert.equal(review.description, 'Jump straight into Stage 3 code review.');
    assert.deepEqual(commands.at(-1).aliases, ['END']);
});

test('a prompt without a commands section has no commands', () => {
    assert.deepEqual(parseCommands('Answer briefly. START -> nothing'), []);
    assert.deepEqual(parseCommands('<commands>\n- not a command -> x\n- GO → Go now.\n</commands>'), [
        { name: 'GO', aliases: [], argument: '', description: 'Go now.' },
    ]);
});
