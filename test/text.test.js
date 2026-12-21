const test = require('node:test');
const assert = require('node:assert');
const { isQuestion, isEcho, selectKnowledge, stripThinking } = require('../src/studio/text');
const { Segmenter, toWav16k } = require('../src/studio/audio');

test('detects questions in several languages, with or without punctuation', () => {
    for (const text of [
        'What is your biggest weakness',
        'Great. So how would you scale this?',
        'Tell me about yourself.',
        '你为什么想来我们公司',
        '请介绍一下你自己',
        '这个方案可以吗',
        '請介紹一下你做過的項目',
        '自己紹介をお願いできますか',
    ]) {
        assert.ok(isQuestion(text), text);
    }
    for (const text of ['I think that works well.', 'We shipped it last week', '好的,我们继续', 'Thanks everyone', ''])
        assert.ok(!isQuestion(text), text);
});

test('recognizes microphone echo but keeps real replies', () => {
    assert.ok(isEcho('tell me about your last project', ['Tell me about your last project.']));
    assert.ok(isEcho('请介绍一下你最近的项目', ['请介绍一下你最近的项目。']));
    assert.ok(!isEcho('I built a payments service', ['Tell me about your last project.']));
    assert.ok(!isEcho('yes', ['yes']));
});

test('sends whole files when they fit and relevant passages when they do not', () => {
    const filler = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} about gardening and weather. ${'x '.repeat(200)}`).join('\n\n');
    const files = [{ name: 'prices.md', text: `${filler}\n\nThe enterprise plan costs 499 dollars.\n\n${filler}` }];
    assert.equal(selectKnowledge(files, 'q', 1e6)[0].partial, false);
    const [picked] = selectKnowledge(files, 'How much does the enterprise plan cost in dollars?', 5000);
    assert.ok(picked.partial && picked.text.length < 6000);
    assert.match(picked.text, /499 dollars/);
});

test('hides reasoning, also while it is still streaming', () => {
    assert.equal(stripThinking('<thi'), '');
    assert.equal(stripThinking('<think>secret'), '');
    assert.equal(stripThinking('<think>secret</think>\n\nHello'), 'Hello');
});

const tone = (seconds, amplitude) => {
    const buffer = Buffer.alloc(Math.round(seconds * 24000) * 2);
    for (let i = 0; i < buffer.length / 2; i++) buffer.writeInt16LE(Math.round(Math.sin(i / 10) * amplitude), i * 2);
    return buffer;
};

test('splits speech at pauses and ignores clicks and steady noise', () => {
    const segments = [];
    const segmenter = new Segmenter({ onSegment: audio => segments.push(audio && audio.length / 48000) });
    const stream = Buffer.concat([tone(1, 60), tone(2, 8000), tone(1, 60), tone(0.1, 8000), tone(1, 60), tone(1, 8000), tone(1, 60)]);
    for (let i = 0; i < stream.length; i += 4800) segmenter.feed(stream.subarray(i, i + 4800));
    assert.equal(segments.length, 3);
    assert.ok(segments[0] > 2 && segments[0] < 3.3);
    assert.equal(segments[1], null);
    assert.ok(segments[2] > 1);
});

test('long speech is cut so that transcription keeps up', () => {
    let count = 0;
    const segmenter = new Segmenter({ maxSegmentMs: 5000, onSegment: () => count++ });
    segmenter.feed(tone(12, 8000));
    assert.equal(count, 2);
});

test('writes a valid 16 kHz WAV file', () => {
    const wav = toWav16k(tone(1, 1000));
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal(wav.readUInt32LE(40), 32000);
});
