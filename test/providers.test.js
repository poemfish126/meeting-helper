const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { streamChat, listModels, PROVIDERS, geminiGenerationConfig, isCurrentGemini } = require('../src/studio/providers');

// Splits the response at awkward places: events and characters arrive in pieces on real networks.
async function withServer(respond, run) {
    const requests = [];
    const server = http.createServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += chunk;
        requests.push({ url: request.url, headers: request.headers, body: body && JSON.parse(body) });
        const { status = 200, type = 'text/event-stream', text } = respond(requests.length);
        response.writeHead(status, { 'content-type': type });
        const bytes = Buffer.from(text);
        for (let i = 0; i < bytes.length; i += 7) {
            response.write(bytes.subarray(i, i + 7));
            if (i % 70 === 0) await new Promise(resolve => setImmediate(resolve));
        }
        response.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        return await run(`http://127.0.0.1:${server.address().port}`, requests);
    } finally {
        server.closeAllConnections();
        server.close();
    }
}
const sse = events => events.map(event => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join('');
const base = {
    key: 'secret',
    model: 'm1',
    system: 'SYS',
    messages: [
        { role: 'user', text: 'earlier' },
        { role: 'assistant', text: 'reply' },
        { role: 'user', text: 'now', image: 'SU1H' },
    ],
};

test('OpenAI-style streaming', async () => {
    const text = sse([
        { choices: [{ delta: { content: '<think>no</think>你' } }] },
        { choices: [{ delta: { content: '好' } }] },
        { choices: [] },
        '[DONE]',
    ]);
    await withServer(
        () => ({ text }),
        async (url, requests) => {
            const partials = [];
            assert.equal(await streamChat({ ...base, provider: 'openai', baseUrl: `${url}/v1/` }, partial => partials.push(partial)), '你好');
            assert.deepEqual(partials, ['你', '你好']);
            const [{ url: path, headers, body }] = requests;
            assert.equal(path, '/v1/chat/completions');
            assert.equal(headers.authorization, 'Bearer secret');
            assert.equal(body.messages[0].content, 'SYS');
            assert.equal(body.messages[3].content[1].image_url.url, 'data:image/jpeg;base64,SU1H');
            assert.ok(!('temperature' in body));
        }
    );
});

test('Gemini streaming', async () => {
    const text = sse([
        { candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: 'Hel' }] } }] },
        { candidates: [{ content: { parts: [{ text: 'lo' }] } }] },
    ]);
    await withServer(
        () => ({ text }),
        async (url, requests) => {
            assert.equal(await streamChat({ ...base, provider: 'gemini', baseUrl: url, webSearch: true }), 'Hello');
            const [{ url: path, headers, body }] = requests;
            assert.equal(path, '/models/m1:streamGenerateContent?alt=sse');
            assert.equal(headers['x-goog-api-key'], 'secret');
            assert.deepEqual(
                body.contents.map(item => item.role),
                ['user', 'model', 'user']
            );
            assert.deepEqual(body.tools, [{ google_search: {} }]);
        }
    );
});

const claudeStream = (text, stop) =>
    [
        [
            'message_start',
            {
                message: {
                    id: 'msg',
                    type: 'message',
                    role: 'assistant',
                    model: 'x',
                    content: [],
                    stop_reason: null,
                    usage: { input_tokens: 1, output_tokens: 1 },
                },
            },
        ],
        ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { index: 0, delta: { type: 'text_delta', text } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 2 } }],
        ['message_stop', {}],
    ]
        .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`)
        .join('');

test('Claude streaming resumes after a pause and reports refusals', async () => {
    await withServer(
        count => ({ text: claudeStream(count === 1 ? 'Hel' : 'lo', count === 1 ? 'pause_turn' : 'end_turn') }),
        async (url, requests) => {
            assert.equal(await streamChat({ ...base, provider: 'anthropic', model: 'claude-opus-5-5', baseUrl: url, webSearch: true }), 'Hello');
            const { headers, body } = requests[0];
            assert.equal(headers.authorization, 'Bearer secret');
            assert.equal(body.output_config.effort, 'low');
            assert.equal(body.fallbacks, 'default');
            assert.equal(body.tools[0].type, 'web_search_20260318');
            assert.ok(!('temperature' in body) && !('thinking' in body));
            assert.equal(body.messages[2].content[0].source.data, 'SU1H');
            assert.equal(requests[1].body.messages.length, 4);
        }
    );
    await withServer(
        () => ({ text: claudeStream('', 'refusal') }),
        async url => {
            await assert.rejects(streamChat({ ...base, provider: 'anthropic', model: 'claude-haiku-4-5', baseUrl: url }), /declined/);
        }
    );
});

test('custom cURL endpoints, streamed and not', async () => {
    const command = url => `curl ${url}/ask -H 'X-Key: {{API_KEY}}' -d '{"m": "{{MESSAGES}}"}'`;
    await withServer(
        () => ({ type: 'application/json', text: '{"out":[{"t":"answer"}]}' }),
        async (url, requests) => {
            assert.equal(await streamChat({ ...base, provider: 'curl', command: command(url), responsePath: 'out[0].t' }), 'answer');
            assert.equal(requests[0].headers['x-key'], 'secret');
            assert.equal(requests[0].body.m.length, 4);
        }
    );
    await withServer(
        () => ({ text: sse([{ t: 'an' }, { t: 'swer' }]) }),
        async url => {
            assert.equal(await streamChat({ ...base, provider: 'curl', command: command(url), responsePath: 't' }), 'answer');
        }
    );
});

test('errors are readable and cancellation stops the request', async () => {
    await withServer(
        () => ({ status: 401, type: 'application/json', text: '{"error":{"message":"bad key"}}' }),
        async url => {
            await assert.rejects(streamChat({ ...base, provider: 'openai', baseUrl: url }), /HTTP 401: bad key/);
        }
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(streamChat({ ...base, provider: 'openai', baseUrl: 'http://127.0.0.1:9', signal: controller.signal }), {
        name: 'AbortError',
    });
    await assert.rejects(streamChat({ ...base, provider: 'openai', baseUrl: 'x', key: '' }), /API key/);
    await assert.rejects(streamChat({ ...base, provider: 'claude-code' }), /cannot read screenshots/);
});

test('lists models', async () => {
    await withServer(
        () => ({ type: 'application/json', text: '{"data":[{"id":"b"},{"id":"a"}]}' }),
        async url => {
            assert.deepEqual(await listModels({ provider: 'ollama', baseUrl: `${url}/v1` }), ['a', 'b']);
        }
    );
});

test('every requested provider is available', () => {
    for (const id of [
        'openai',
        'anthropic',
        'gemini',
        'grok',
        'mistral',
        'cohere',
        'perplexity',
        'curl',
        'ollama',
        'claude-code',
        'gemini-cli',
        'codex',
        'qwen-code',
    ])
        assert.ok(PROVIDERS[id], id);
});

test('Load models offers Gemini 3.5 and later only', () => {
    for (const id of ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.10-pro']) assert.ok(isCurrentGemini(id), id);
    for (const id of ['gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-flash-latest', 'gemma-3-27b-it'])
        assert.ok(!isCurrentGemini(id), id);
});

test('Gemini 3 and later ask for low thinking; 2.5 sends no thinking level', () => {
    assert.deepStrictEqual(geminiGenerationConfig('gemini-3.8-flash'), { generationConfig: { thinkingConfig: { thinkingLevel: 'low' } } });
    assert.deepStrictEqual(geminiGenerationConfig('gemini-2.5-flash'), {});
});
