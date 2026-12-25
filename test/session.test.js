const test = require('node:test');
const assert = require('node:assert');
const { StudioSession } = require('../src/studio/session');

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function createSession(settings = {}, overrides = {}) {
    const events = [];
    const requests = [];
    const saved = {};
    const session = new StudioSession({
        id: '1',
        prompt: { text: 'PROMPT', fileIds: ['f'] },
        getSettings: () => ({ sources: 'both', autoResponse: 'off', autoFollowUps: false, useImage: false, ...settings }),
        loadFiles: ids => ids.map(id => ({ name: `${id}.md`, text: 'FILE TEXT' })),
        transcribe: async audio => audio.toString(),
        chat: async request => {
            requests.push(request);
            request.onText('part');
            await wait(20);
            request.signal.throwIfAborted();
            return `answer ${requests.length}`;
        },
        captureScreen: async () => 'SCREEN',
        emit: (type, payload) => events.push({ type, ...payload }),
        save: data => Object.assign(saved, data),
        ...overrides,
    });
    const say = (speaker, text, at = Date.now()) => session._addSpeech(speaker, at, Buffer.from(text));
    return { session, events, requests, saved, say, statuses: () => events.filter(event => event.type === 'answer' && event.status !== 'streaming') };
}

test('questions include the prompt, files, transcript and earlier turns', async () => {
    const { session, say, requests, saved } = createSession();
    await say('them', 'Budget is 10k');
    await say('me', 'Understood');
    await session.ask({ text: 'first' });
    await session.ask({ text: 'second' });
    assert.match(requests[1].system, /PROMPT[\s\S]*FILE TEXT/);
    assert.deepEqual(
        requests[1].messages.map(message => message.role),
        ['user', 'assistant', 'user']
    );
    assert.match(requests[1].messages[2].text, /Other: Budget is 10k\nMe: Understood[\s\S]*second/);
    assert.equal(saved.transcript.length, 2);
    assert.equal(saved.conversationHistory.length, 2);
    await session.stop();
});

test('answers questions automatically, but only from the other side', async () => {
    const { session, say, requests } = createSession({ autoResponse: 'question' });
    await say('me', 'What time is it?');
    await say('them', 'We are done here.');
    assert.equal(requests.length, 0);
    await say('them', 'What is your timeline?');
    await wait(40);
    assert.equal(requests.length, 1);
    await session.stop();
});

test('pause mode responds to every utterance', async () => {
    const { session, say, requests } = createSession({ autoResponse: 'pause' });
    await say('them', 'We are done here.');
    await wait(40);
    assert.equal(requests.length, 1);
    await session.stop();
});

test('automatic answers never interrupt the user; they run afterwards', async () => {
    const { session, say, requests, statuses } = createSession({ autoResponse: 'question' });
    const manual = session.ask({ text: 'mine' });
    await say('them', 'And what about pricing?');
    assert.equal((await manual).status, 'done');
    await wait(60);
    assert.equal(requests.length, 2);
    assert.deepEqual(
        statuses().map(event => event.status),
        ['done', 'done']
    );
    await session.stop();
});

test('a new question replaces the one in progress', async () => {
    const { session } = createSession();
    const first = session.ask({ text: 'one' });
    const second = session.ask({ text: 'two' });
    assert.equal((await first).status, 'cancelled');
    assert.equal((await second).status, 'done');
    await session.stop();
});

test('screen is attached for screen questions and when "use image" is on', async () => {
    const plain = createSession();
    await plain.session.ask({ text: 'q' });
    await plain.session.ask({ kind: 'screen' });
    assert.equal(plain.requests[0].messages.at(-1).image, null);
    assert.equal(plain.requests[1].messages.at(-1).image, 'SCREEN');
    const attached = createSession({ useImage: true });
    await attached.session.ask({ text: 'q' });
    assert.equal(attached.requests[0].messages.at(-1).image, 'SCREEN');
    await plain.session.stop();
    await attached.session.stop();
});

test('late transcription keeps chronological order and echo is dropped', async () => {
    const { session, say } = createSession();
    const now = Date.now();
    await say('them', 'please describe the second project', now + 2000);
    await say('me', 'please describe the second project', now + 2100);
    await say('me', 'hello there everyone', now);
    assert.deepEqual(
        session.transcript.map(entry => entry.speaker),
        ['me', 'them']
    );
    await session.stop();
});

test('failures are reported and the next question still works', async () => {
    let failures = 1;
    const { session } = createSession(
        {},
        {
            chat: async () => {
                if (failures--) throw new Error('HTTP 500');
                return 'fine';
            },
        }
    );
    const failed = await session.ask({ text: 'a' });
    assert.equal(failed.error, 'HTTP 500');
    assert.equal((await session.ask({ text: 'b' })).text, 'fine');
    await session.stop();
});

const speech = seconds => {
    const buffer = Buffer.alloc(seconds * 48000);
    for (let i = 0; i < buffer.length / 2; i++) buffer.writeInt16LE(Math.round(Math.sin(i / 10) * 8000), i * 2);
    return buffer;
};

test('push to talk asks when the speaker pauses and stays out of the transcript', async () => {
    const { session, events, requests } = createSession({ sources: 'them' }, { transcribe: async () => 'spoken question' });
    session.togglePushToTalk();
    session.feed('me', speech(1));
    session.feed('me', Buffer.alloc(48000 * 1.5));
    await wait(60);
    assert.deepEqual(
        events.filter(event => event.type === 'ptt').map(event => event.active),
        [true, false]
    );
    assert.match(requests[0].messages.at(-1).text, /spoken question/);
    assert.equal(session.transcript.length, 0);
    await session.stop();
});

test('stopping transcribes the last words', async () => {
    const { session, saved } = createSession(
        {},
        {
            transcribe: async () => {
                await wait(30);
                return 'final words';
            },
        }
    );
    session.feed('them', speech(1));
    await session.stop();
    assert.equal(saved.transcript[0].text, 'final words');
});

test('a switched session carries the previous transcript in order, marked, once', async () => {
    const { session, say, saved, requests } = createSession();
    await say('them', 'Now a coding question', 2000);
    const earlier = [
        { id: '1000-them', speaker: 'them', text: 'Tell me about yourself', timestamp: 1000 },
        { id: '1500-me', speaker: 'me', text: 'I build apps', timestamp: 1500 },
    ];
    session.carryOver(earlier);
    session.carryOver(earlier);
    assert.deepEqual(
        saved.transcript.map(entry => [entry.text, Boolean(entry.carried)]),
        [
            ['Tell me about yourself', true],
            ['I build apps', true],
            ['Now a coding question', false],
        ]
    );
    await session.ask({ text: 'solve it' });
    assert.match(requests[0].messages.at(-1).text, /Tell me about yourself[\s\S]*Now a coding question/);
});

test('nothing is carried into a session that has stopped', async () => {
    const { session, saved } = createSession();
    await session.stop();
    session.carryOver([{ id: '1-them', speaker: 'them', text: 'late', timestamp: 1 }]);
    assert.equal(saved.transcript, undefined);
});

test('the meeting date and the listed participants reach the system prompt', async () => {
    const { session, requests } = createSession({ participants: 'Priya Shah, Wei Chen\nPriya Shah；Marco' });
    await session.ask({ text: 'Who owns the migration?' });
    const context = requests[0].system.match(/<meeting_context>[\s\S]*<\/meeting_context>/)[0];
    assert.match(context, /Meeting date: \w+day, /);
    assert.match(context, /Participants: Priya Shah, Wei Chen, Marco\n/);
    assert.match(context, /"Me" is the user/);
    await session.stop();
});

test('without participants the context still gives the date and who Me and Other are', async () => {
    const { session, requests } = createSession();
    await session.ask({ text: 'Anything?' });
    assert.match(requests[0].system, /<meeting_context>\nMeeting date: [\s\S]*"Other" is anyone else[^\n]*\n<\/meeting_context>/);
    assert.doesNotMatch(requests[0].system, /Participants:/);
    await session.stop();
});
