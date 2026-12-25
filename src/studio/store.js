const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const storage = require('../storage');
const { PROVIDERS } = require('./providers');
const { PRESETS } = require('./prompts');

const DEFAULTS = {
    provider: 'gemini',
    providers: {}, // id -> { model, baseUrl, command, responsePath }
    stt: { provider: 'local', model: '', localModel: 'small', baseUrl: '', language: 'auto' },
    sources: 'both', // both | them | me
    participants: '', // names on the call, for the prompt and speech recognition
    autoResponse: 'question', // off | question | pause
    autoFollowUps: false,
    autoNotes: true,
    useImage: false,
    translate: false, // the Chinese translation column
    autoScreenshot: 0, // seconds, 0 = off
    webSearch: false,
    promptId: 'general',
    prompts: [], // custom prompts
    promptFiles: {}, // prompt id -> file ids
};

const settingsPath = () => path.join(storage.getConfigDir(), 'studio.json');

function getSettings() {
    let saved = {};
    try {
        saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    } catch {
        // First run.
    }
    return { ...DEFAULTS, ...saved, stt: { ...DEFAULTS.stt, ...saved.stt } };
}

function updateSettings(changes) {
    const known = Object.fromEntries(Object.entries(changes).filter(([key]) => key in DEFAULTS));
    const next = { ...getSettings(), ...known };
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), { mode: 0o600 });
    return next;
}

function getKey(id) {
    const credentials = storage.getCredentials();
    const legacy = { gemini: credentials.apiKey, groq: credentials.groqApiKey };
    return (credentials.providerKeys?.[id] || legacy[id] || '').trim();
}

function setKey(id, key) {
    if (id === 'gemini') return storage.setApiKey(key);
    if (id === 'groq') return storage.setGroqApiKey(key);
    const keys = { ...storage.getCredentials().providerKeys, [id]: key };
    if (!key) delete keys[id];
    return storage.setCredentials({ providerKeys: keys });
}

function chatOptions(settings = getSettings(), id = settings.provider) {
    const saved = settings.providers[id] || {};
    const definition = PROVIDERS[id] || {};
    return {
        provider: id,
        key: getKey(id),
        model: (saved.model || definition.model || '').trim(),
        baseUrl: ((definition.editableUrl && saved.baseUrl) || definition.baseUrl || '').trim(),
        command: saved.command || '',
        responsePath: saved.responsePath || '',
        webSearch: settings.webSearch && Boolean(definition.webSearch),
    };
}

function listPrompts(settings = getSettings()) {
    return [...PRESETS.map(prompt => ({ ...prompt, preset: true })), ...settings.prompts].map(prompt => ({
        ...prompt,
        fileIds: settings.promptFiles[prompt.id] || [],
    }));
}

function activePrompt(settings = getSettings()) {
    const prompts = listPrompts(settings);
    return prompts.find(prompt => prompt.id === settings.promptId) || prompts[0];
}

function savePrompt({ id, name, text, fileIds }) {
    const settings = getSettings();
    const promptId = id || crypto.randomUUID();
    const changes = { promptFiles: { ...settings.promptFiles, [promptId]: fileIds || [] } };
    if (!PRESETS.some(preset => preset.id === promptId)) {
        if (!name?.trim() || !text?.trim()) throw new Error('A prompt needs a name and instructions');
        const prompt = { id: promptId, name: name.trim(), text };
        changes.prompts = settings.prompts.some(item => item.id === promptId)
            ? settings.prompts.map(item => (item.id === promptId ? prompt : item))
            : [...settings.prompts, prompt];
    }
    updateSettings(changes);
    return promptId;
}

function deletePrompt(id) {
    const settings = getSettings();
    const { [id]: removed, ...promptFiles } = settings.promptFiles;
    updateSettings({
        prompts: settings.prompts.filter(prompt => prompt.id !== id),
        promptFiles,
        promptId: settings.promptId === id ? 'general' : settings.promptId,
    });
}

module.exports = { getSettings, updateSettings, getKey, setKey, chatOptions, listPrompts, activePrompt, savePrompt, deletePrompt };
