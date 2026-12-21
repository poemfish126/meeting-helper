const test = require('node:test');
const assert = require('node:assert');
const { parseCurl, buildRequest, readPath } = require('../src/studio/curl');

const values = {
    TEXT: 'say "hi"\nthen $(rm -rf ~) \\ end',
    SYSTEM_PROMPT: 'sys',
    IMAGE: '',
    API_KEY: 'k',
    MODEL: 'm',
    MESSAGES: [{ role: 'user', content: 'x' }],
};

test('parses quoting, line continuations and common flags', () => {
    const request = parseCurl(`curl -sS -X POST 'https://a.test/v1' \\\n -H "Authorization: Bearer {{API_KEY}}" --data-raw '{"a": 1}'`);
    assert.deepEqual(request, {
        url: 'https://a.test/v1',
        method: 'POST',
        headers: { Authorization: 'Bearer {{API_KEY}}', 'Content-Type': 'application/json' },
        body: '{"a": 1}',
    });
});

test('prompt text cannot break out of the JSON body', () => {
    const request = buildRequest(`curl https://a.test -d '{"messages": "{{MESSAGES}}", "prompt": "Q: {{TEXT}}"}'`, values);
    assert.deepEqual(JSON.parse(request.body), { messages: values.MESSAGES, prompt: `Q: ${values.TEXT}` });
});

test('image parts are left out when there is no screenshot', () => {
    const command = `curl https://a.test -d '{"contents":[{"parts":[{"text":"{{TEXT}}"},{"inline":{"data":"{{IMAGE}}"}}]}]}'`;
    assert.equal(JSON.parse(buildRequest(command, values).body).contents[0].parts.length, 1);
    assert.equal(JSON.parse(buildRequest(command, { ...values, IMAGE: 'abc' }).body).contents[0].parts[1].inline.data, 'abc');
});

test('rejects local files, unknown flags, other protocols and variable hosts', () => {
    for (const command of [
        `curl https://a.test -d @/etc/passwd`,
        `curl https://a.test -o /tmp/x`,
        `curl file:///etc/passwd`,
        `wget https://a.test`,
        `curl 'https://a.test`,
    ]) {
        assert.throws(() => parseCurl(command), undefined, command);
    }
    assert.throws(() => buildRequest('curl https://{{TEXT}}/x', values), /host/);
});

test('reads nested response paths', () => {
    assert.equal(readPath({ choices: [{ delta: { content: 'a' } }] }, 'choices[0].delta.content'), 'a');
    assert.equal(readPath({}, 'choices[0].delta.content'), undefined);
});
