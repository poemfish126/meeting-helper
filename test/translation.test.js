const test = require('node:test');
const assert = require('node:assert');
const { Translator, isChinese, parseLines } = require('../src/studio/translation');
const { StudioSession } = require('../src/studio/session');

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

test('recognizes text that is already Chinese', () => {
    assert.equal(isChinese('我们下周发布'), true);
    assert.equal(isChinese('用 Redis 做缓存'), true);
    assert.equal(isChinese('What is your timeline?'), false);
    assert.equal(isChinese('...'), true);
});

test('reads tagged lines, and a single untagged line', () => {
    const found = parseLines('<line id="1">你好</line>\n<line id="2">a &lt; b</line>', [1, 2]);
    assert.equal(found.get(1), '你好');
    assert.equal(found.get(2), 'a < b');
    assert.equal(parseLines('你好', [1]).get(1), '你好');
    assert.equal(parseLines('你好', [1, 2]).size, 0);
});

test('translates lines in one batch, skips Chinese ones and marks lines left out', async () => {
    const requests = [];
    const events = [];
    let saved = [];
    const translator = new Translator({
        chat: async request => {
            requests.push(request);
            return '<line id="1">你好</line>';
        },
        emit: (type, payload) => events.push({ type, ...payload }),
        save: items => (saved = items),
    });
    translator.addLines([
        { id: 'a', speaker: 'them', text: 'Hello', timestamp: 1 },
        { id: 'b', speaker: 'me', text: '好的', timestamp: 2 },
        { id: 'c', speaker: 'me', text: 'Bye', timestamp: 3 },
    ]);
    await wait(10);
    assert.equal(requests.length, 1);
    assert.match(requests[0].messages[0].text, /<line id="1" speaker="Other">Hello<\/line>\n<line id="2" speaker="Me">Bye<\/line>/);
    assert.equal(requests[0].webSearch, false);
    const items = events.at(-1).translations;
    assert.deepEqual(items.map(item => [item.id, item.text, item.status]), [['a', '你好', 'done'], ['b', '好的', 'done'], ['c', '', 'error']]);
    assert.deepEqual(saved.map(item => item.id), ['a', 'b']);
});

test('translates each new screenshot once', async () => {
    const requests = [];
    const translator = new Translator({
        chat: async request => {
            requests.push(request);
            request.onText('标题');
            return '# 标题';
        },
        emit: () => {},
        save: () => {},
    });
    await translator.addImage('IMG');
    await translator.addImage('IMG');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].messages[0].image, 'IMG');
    assert.equal(translator.items[0].text, '# 标题');
});

test('a session translates its transcript and screenshots while translation is on', async () => {
    const settings = { sources: 'both', autoResponse: 'off', autoFollowUps: false, useImage: false, translate: false };
    const requests = [];
    const session = new StudioSession({
        id: '1',
        prompt: { text: 'PROMPT', fileIds: [] },
        getSettings: () => settings,
        loadFiles: () => [],
        transcribe: async audio => audio.toString(),
        chat: async request => {
            requests.push(request);
            if (request.system.includes('meeting transcript')) return '<line id="1">翻译</line>';
            return request.messages.at(-1).image ? '截图翻译' : 'answer';
        },
        captureScreen: async () => 'SCREEN',
        emit: () => {},
        save: () => {},
    });
    await session._addSpeech('them', 1, Buffer.from('Before'));
    assert.equal(requests.length, 0);
    session.setTranslate(true);
    await wait(10);
    assert.deepEqual(session.translator.items.map(item => item.text), ['翻译']);
    await session.ask({ kind: 'screen' });
    await wait(10);
    assert.equal(session.translator.items.find(item => item.kind === 'image').text, '截图翻译');
    session.setTranslate(false);
    session.setTranslate(true);
    await wait(10);
    assert.equal(requests.filter(request => request.system.includes('meeting transcript')).length, 1, 'turned on again, nothing is translated twice');
    await session.stop();
});
