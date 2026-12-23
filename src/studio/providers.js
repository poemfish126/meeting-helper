const { buildRequest, readPath } = require('./curl');
const { runCli } = require('./cli');
const { stripThinking } = require('./text');

// `model` is only pre-filled where the ID is known to be stable; the UI loads live lists for the rest.
const PROVIDERS = {
    openai: { label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys' },
    anthropic: {
        label: 'Claude (Anthropic)',
        kind: 'anthropic',
        model: 'claude-opus-5-5',
        keyUrl: 'https://platform.claude.com/settings/keys',
        webSearch: true,
    },
    gemini: {
        label: 'Gemini',
        kind: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-3.5-flash-lite',
        keyUrl: 'https://aistudio.google.com/apikey',
        webSearch: true,
    },
    grok: { label: 'Grok (xAI)', kind: 'openai', baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai' },
    mistral: { label: 'Mistral', kind: 'openai', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys' },
    cohere: {
        label: 'Cohere',
        kind: 'openai',
        baseUrl: 'https://api.cohere.ai/compatibility/v1',
        modelsUrl: 'https://api.cohere.com/v1/models?endpoint=chat&page_size=100',
        keyUrl: 'https://dashboard.cohere.com/api-keys',
    },
    perplexity: {
        label: 'Perplexity',
        kind: 'openai',
        baseUrl: 'https://api.perplexity.ai',
        modelsUrl: 'https://api.perplexity.ai/v1/models',
        model: 'sonar',
        keyUrl: 'https://www.perplexity.ai/settings/api',
        alwaysSearches: true,
    },
    groq: { label: 'Groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys' },
    openrouter: {
        label: 'OpenRouter (many models, one key)',
        kind: 'openai',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyUrl: 'https://openrouter.ai/keys',
        webSearch: true,
    },
    ollama: { label: 'Ollama (local)', kind: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', noKey: true, editableUrl: true },
    compatible: { label: 'Other OpenAI-compatible server', kind: 'openai', baseUrl: '', optionalKey: true, editableUrl: true },
    curl: { label: 'Custom REST API (cURL)', kind: 'curl', optionalKey: true },
    'claude-code': { label: 'Claude Code CLI', kind: 'cli', noKey: true, noImages: true },
    codex: { label: 'OpenAI Codex CLI', kind: 'cli', noKey: true, noImages: true },
    'gemini-cli': { label: 'Gemini CLI', kind: 'cli', noKey: true, noImages: true },
    'qwen-code': { label: 'Qwen Code CLI', kind: 'cli', noKey: true, noImages: true },
    'custom-cli': { label: 'Other command-line tool', kind: 'cli', noKey: true, noImages: true },
};

async function httpError(response) {
    const body = await response.text().catch(() => '');
    let detail = body;
    try {
        const parsed = JSON.parse(body);
        const error = Array.isArray(parsed) ? parsed[0]?.error : parsed.error;
        detail = error?.message || (typeof error === 'string' ? error : '') || parsed.message || body;
    } catch {
        // Keep the raw body.
    }
    return new Error(`HTTP ${response.status}: ${String(detail).slice(0, 400) || response.statusText}`);
}

async function* readEvents(response) {
    const decoder = new TextDecoder();
    let buffer = '';
    const parse = line => {
        if (!line.startsWith('data:')) return undefined;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return undefined;
        return JSON.parse(data);
    };
    for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
            const event = parse(line);
            if (event !== undefined) yield event;
        }
    }
    const last = parse(buffer + decoder.decode());
    if (last !== undefined) yield last;
}

const toOpenAiMessages = ({ system, messages }) => [
    { role: 'system', content: system },
    ...messages.map(message => ({
        role: message.role,
        content: message.image
            ? [
                  { type: 'text', text: message.text },
                  { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${message.image}` } },
              ]
            : message.text,
    })),
];

async function streamOpenAi(options, onDelta) {
    const { provider, model, key, baseUrl, webSearch, signal } = options;
    const body = { model, messages: toOpenAiMessages(options), stream: true };
    if (webSearch && provider === 'openrouter') body.plugins = [{ id: 'web' }];
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body),
        signal,
    });
    if (!response.ok) throw await httpError(response);
    for await (const event of readEvents(response)) {
        if (event.error) throw new Error(event.error.message || String(event.error));
        const content = event.choices?.[0]?.delta?.content;
        if (typeof content === 'string') onDelta(content);
        else if (Array.isArray(content)) onDelta(content.map(part => part.text || '').join(''));
    }
}

// Gemini 3 and later take a thinking level (2.5 takes a budget and rejects it). Low keeps live answers fast.
const GEMINI_THINKING_LEVEL = /^gemini-([3-9]|\d{2,})(\.\d+)?-/;
function geminiGenerationConfig(model) {
    return GEMINI_THINKING_LEVEL.test(model) ? { generationConfig: { thinkingConfig: { thinkingLevel: 'low' } } } : {};
}

async function streamGemini({ model, key, baseUrl, system, messages, webSearch, signal }, onDelta) {
    const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map(message => ({
            role: message.role === 'assistant' ? 'model' : 'user',
            parts: [...(message.image ? [{ inlineData: { mimeType: 'image/jpeg', data: message.image } }] : []), { text: message.text }],
        })),
        ...(webSearch ? { tools: [{ google_search: {} }] } : {}),
        ...geminiGenerationConfig(model),
    };
    const response = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal,
    });
    if (!response.ok) throw await httpError(response);
    for await (const event of readEvents(response)) {
        if (event.promptFeedback?.blockReason) throw new Error(`Gemini blocked the request: ${event.promptFeedback.blockReason}`);
        for (const part of event.candidates?.[0]?.content?.parts || []) if (part.text && !part.thought) onDelta(part.text);
    }
}

let AnthropicSdk = null;
function anthropicClient(key, baseUrl) {
    AnthropicSdk = AnthropicSdk || require('@anthropic-ai/sdk');
    const Anthropic = AnthropicSdk.default || AnthropicSdk;
    return new Anthropic({ apiKey: key, ...(baseUrl ? { baseURL: baseUrl } : {}) });
}

const SUPPORTS_FALLBACK = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;
const NO_EFFORT = /^claude-(3|haiku-4|sonnet-4-5|sonnet-4-0|sonnet-4-2|opus-4-[012])/;
const BASIC_SEARCH = /^claude-(3|haiku-4|sonnet-4-5|sonnet-4-0|sonnet-4-2|opus-4-[0125])/;

async function streamAnthropic({ model, key, baseUrl, system, messages, webSearch, signal }, onDelta) {
    const client = anthropicClient(key, baseUrl);
    const conversation = messages.map(message => ({
        role: message.role,
        content: [
            ...(message.image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: message.image } }] : []),
            { type: 'text', text: message.text },
        ],
    }));
    const request = {
        model,
        max_tokens: 16000,
        // The prompt and attached files repeat on every turn of a call.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: conversation,
        ...(NO_EFFORT.test(model) ? {} : { output_config: { effort: 'low' } }), // live conversation: latency first
        ...(webSearch
            ? { tools: [{ type: BASIC_SEARCH.test(model) ? 'web_search_20250305' : 'web_search_20260318', name: 'web_search', max_uses: 3 }] }
            : {}),
        ...(SUPPORTS_FALLBACK.test(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    };

    for (let round = 0; round < 4; round++) {
        const stream = client.beta.messages.stream(request, { signal });
        stream.on('text', delta => onDelta(delta));
        const message = await stream.finalMessage();
        if (message.stop_reason === 'refusal') {
            throw new Error(`Claude declined this request${message.stop_details?.category ? ` (${message.stop_details.category})` : ''}.`);
        }
        if (message.stop_reason !== 'pause_turn') return;
        request.messages = [...request.messages, { role: 'assistant', content: message.content }];
    }
}

async function streamCurl({ command, responsePath, key, model, system, messages, signal }, onDelta) {
    const last = messages[messages.length - 1];
    const text = messages
        .map(message => (messages.length > 1 ? `${message.role === 'user' ? 'User' : 'Assistant'}: ` : '') + message.text)
        .join('\n\n');
    const { url, ...init } = buildRequest(command, {
        TEXT: text,
        SYSTEM_PROMPT: system,
        IMAGE: last.image || '',
        API_KEY: key,
        MODEL: model,
        MESSAGES: toOpenAiMessages({ system, messages }),
    });
    const response = await fetch(url, { ...init, signal });
    if (!response.ok) throw await httpError(response);
    if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
        for await (const event of readEvents(response)) {
            const value = readPath(event, responsePath);
            if (typeof value === 'string') onDelta(value);
        }
        return;
    }
    const raw = await response.text();
    if (!responsePath) return onDelta(raw);
    const value = readPath(JSON.parse(raw), responsePath);
    if (typeof value !== 'string') throw new Error(`No text at response path "${responsePath}"`);
    onDelta(value);
}

function validate(options) {
    const definition = PROVIDERS[options.provider];
    if (!definition) throw new Error('Choose an AI provider first');
    const { label, kind } = definition;
    if (!options.key && !definition.noKey && !definition.optionalKey) throw new Error(`Add your ${label} API key first`);
    if (!options.model && ['openai', 'gemini', 'anthropic'].includes(kind)) throw new Error(`Choose a model for ${label}`);
    if (kind === 'openai' && !options.baseUrl) throw new Error('Enter the server address');
    if (kind === 'curl' && !options.command) throw new Error('Enter a cURL command');
    if (definition.noImages && options.messages?.some(message => message.image))
        throw new Error(`${label} cannot read screenshots. Choose another provider for screen questions.`);
    return definition;
}

// Streams one answer. `onText` receives the full visible text so far.
async function streamChat(options, onText = () => {}) {
    const definition = validate(options);
    if (definition.kind === 'cli') {
        const prompt = options.messages.map(message => `${message.role === 'user' ? 'User' : 'Assistant'}: ${message.text}`).join('\n\n');
        return runCli({ ...options, tool: options.provider, customCommand: options.command, prompt, onText });
    }

    let raw = '';
    const onDelta = delta => {
        raw += delta;
        const visible = stripThinking(raw);
        if (visible) onText(visible);
    };
    const stream = { openai: streamOpenAi, gemini: streamGemini, anthropic: streamAnthropic, curl: streamCurl }[definition.kind];
    await stream(options, onDelta);
    const text = stripThinking(raw).trim();
    if (!text) throw new Error('The model returned an empty answer');
    return text;
}

// Load models offers Gemini 3.5 and later only; older ones are being retired. An ID typed by hand is still used as is.
function isCurrentGemini(id) {
    const match = /^gemini-(\d+)(?:\.(\d+))?-/.exec(id);
    if (!match) return false;
    const [major, minor] = [Number(match[1]), Number(match[2] || 0)];
    return major > 3 || (major === 3 && minor >= 5);
}

async function listModels({ provider, key, baseUrl, signal }) {
    const definition = PROVIDERS[provider];
    if (!definition || !['openai', 'gemini', 'anthropic'].includes(definition.kind)) return [];
    if (!key && !definition.noKey && !definition.optionalKey) throw new Error('Add an API key first');

    if (definition.kind === 'anthropic') {
        const models = [];
        for await (const model of anthropicClient(key).models.list({}, { signal })) models.push(model.id);
        return models;
    }
    const url = definition.kind === 'gemini' ? `${baseUrl}/models?pageSize=1000` : definition.modelsUrl || `${baseUrl.replace(/\/+$/, '')}/models`;
    const headers = definition.kind === 'gemini' ? { 'x-goog-api-key': key } : key ? { Authorization: `Bearer ${key}` } : {};
    const response = await fetch(url, { headers, signal });
    if (!response.ok) throw await httpError(response);
    const body = await response.json();
    if (definition.kind === 'gemini') {
        return (body.models || [])
            .filter(model => model.supportedGenerationMethods?.includes('generateContent'))
            .map(model => model.name.replace(/^models\//, ''))
            .filter(isCurrentGemini);
    }
    const list = body.data || body.models || (Array.isArray(body) ? body : []);
    return list
        .map(model => model.id || model.name)
        .filter(Boolean)
        .sort();
}

module.exports = { PROVIDERS, streamChat, listModels, readEvents, httpError, geminiGenerationConfig, isCurrentGemini };
