const { toWav16k } = require('./audio');
const { httpError, geminiGenerationConfig } = require('./providers');
const runtime = require('../utils/native-ai-runtime');

const STT_PROVIDERS = {
    local: { label: 'On this computer (Whisper)' },
    groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
    openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe' },
    gemini: { label: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.5-flash-lite' },
    compatible: { label: 'Other OpenAI-compatible server', baseUrl: '', model: 'whisper-1', editableUrl: true },
};

const local = { process: null, url: null, model: null, starting: null };

async function startLocalWhisper(model, onProgress, signal) {
    if (local.process && local.process.exitCode === null && local.model === model) return local.url;
    stopLocalWhisper();
    const report = label => progress =>
        onProgress?.({ label, percentage: progress.expectedBytes ? Math.round((progress.downloadedBytes / progress.expectedBytes) * 100) : null });
    const executablePath = await runtime.ensureNativeBinary('whisper', report('Speech engine'), signal);
    const modelPath = await runtime.ensureWhisperModel(model, report('Speech model'), signal);
    signal?.throwIfAborted();
    const port = await runtime.getAvailablePort();
    const child = runtime.startNativeServer({
        executablePath,
        arguments: ['-m', modelPath, '--host', '127.0.0.1', '--port', String(port)],
        name: 'Whisper',
    });
    Object.assign(local, { process: child, url: `http://127.0.0.1:${port}`, model });
    try {
        await runtime.waitForServer(`${local.url}/`, child, 120000);
        signal?.throwIfAborted();
    } catch (error) {
        stopLocalWhisper();
        throw error;
    }
    return local.url;
}

function stopLocalWhisper() {
    runtime.stopNativeServer(local.process);
    Object.assign(local, { process: null, url: null, model: null });
}

// Whisper describes non-speech in brackets, for example [BLANK_AUDIO] or (music).
const cleanTranscript = text =>
    String(text || '')
        .replace(/\[[^\]]*\]|\([^)]*\)|（[^）]*）|♪/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

// Speech recognition spells names better when it is told them; Whisper reads a short prompt.
const namesHint = names => (names?.length ? `Participants: ${names.join(', ')}.`.slice(0, 600) : '');

async function transcribe({ settings, key, pcm24k, signal, names = [] }) {
    const { provider, language } = settings;
    const definition = STT_PROVIDERS[provider];
    if (!definition) throw new Error('Choose a transcription provider first');
    const wav = toWav16k(pcm24k);
    const model = settings.model || definition.model;

    if (provider === 'gemini') {
        const hint = (language && language !== 'auto' ? ` The language is ${language}.` : '') + (names.length ? ` Names that may be spoken: ${names.join(', ')}.` : '');
        const response = await fetch(`${definition.baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
                contents: [
                    {
                        role: 'user',
                        parts: [
                            { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } },
                            {
                                text: `Transcribe the speech word for word in its original language.${hint} Return only the transcript, or nothing if there is no speech.`,
                            },
                        ],
                    },
                ],
                ...geminiGenerationConfig(model),
            }),
            signal,
        });
        if (!response.ok) throw await httpError(response);
        const body = await response.json();
        return cleanTranscript((body.candidates?.[0]?.content?.parts || []).map(part => (part.thought ? '' : part.text || '')).join(''));
    }

    const form = new FormData();
    form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
    form.append('response_format', 'json');
    let url;
    const headers = {};
    if (provider === 'local') {
        if (!local.url) throw new Error('The local speech engine is not running');
        url = `${local.url}/inference`;
        form.append('temperature', '0.0');
        form.append('language', language || 'auto');
        // The Chinese sentence steers the output to simplified characters and punctuation.
        const prompt = [language === 'zh' ? '以下是普通话的句子。' : '', namesHint(names)].filter(Boolean).join(' ');
        if (prompt) form.append('prompt', prompt);
    } else {
        const baseUrl = (definition.editableUrl ? settings.baseUrl : definition.baseUrl).replace(/\/+$/, '');
        url = `${baseUrl}/audio/transcriptions`;
        form.append('model', model);
        if (language && language !== 'auto') form.append('language', language);
        if (names.length) form.append('prompt', namesHint(names));
        if (key) headers.Authorization = `Bearer ${key}`;
    }
    const response = await fetch(url, { method: 'POST', headers, body: form, signal });
    if (!response.ok) throw await httpError(response);
    return cleanTranscript((await response.json()).text);
}

function checkStt(settings, key) {
    const definition = STT_PROVIDERS[settings.provider];
    if (!definition) throw new Error('Choose a transcription provider first');
    if (['groq', 'openai', 'gemini'].includes(settings.provider) && !key) throw new Error(`Add your ${definition.label} API key for transcription`);
    if (definition.editableUrl && !settings.baseUrl) throw new Error('Enter the transcription server address');
}

module.exports = { STT_PROVIDERS, transcribe, startLocalWhisper, stopLocalWhisper, checkStt, cleanTranscript };
