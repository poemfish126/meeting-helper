// Translates the live transcript and the screenshots of a session into Simplified Chinese, for the
// translation column. Lines are sent in batches, so a slow provider still keeps up with the call;
// lines that are already Chinese are shown as they are.
const BATCH = 20;
const SPEAKERS = { them: 'Other', me: 'Me' };

const LINES_PROMPT = `You translate a live meeting transcript into Simplified Chinese.
Each input line looks like <line id="N" speaker="...">text</line>. Return one <line id="N">translation</line> for every input line, with the same id, and nothing else.
Translate faithfully and naturally, as spoken Chinese. Keep names, product names, code identifiers and numbers as they are; after a technical term you may add the English in parentheses.
Speech recognition makes mistakes: when a word is clearly misheard, translate what was meant.`;

const IMAGE_PROMPT = `Translate all readable text in the screenshot into Simplified Chinese.
Keep the structure: headings, lists, tables and the order of the text. Leave code as it is, but translate its comments and the natural-language text around it.
If the text is already Chinese, repeat it. Leave out menus, toolbars and other interface chrome that carries no content. Reply with the translation only, in Markdown.`;

// Mostly Chinese: nothing to translate. A Latin word counts like one character, so a Chinese
// sentence with an English term in it is still Chinese.
function isChinese(text) {
    const han = (text.match(/\p{Script=Han}/gu) || []).length;
    const words = (text.match(/[\p{L}--\p{Script=Han}]+/gv) || []).length;
    if (!han && !words) return true;
    return han / (han + words) > 0.5;
}

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescape = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function parseLines(reply, ids) {
    const found = new Map();
    for (const match of reply.matchAll(/<line id="(\d+)"[^>]*>([\s\S]*?)<\/line>/g)) found.set(Number(match[1]), unescape(match[2].trim()));
    // A single line may come back without its tag.
    if (!found.size && ids.length === 1 && reply.trim()) found.set(ids[0], reply.trim());
    return found;
}

class Translator {
    constructor({ chat, emit, save, items = [] }) {
        Object.assign(this, { chat, emit, save });
        this.items = items.filter(item => item.status === 'done'); // { id, kind: 'line' | 'image', speaker, source, text, status, error, timestamp }
        this.pending = [];
        this.running = false;
        this.lastImage = null;
        this.abort = new AbortController();
    }

    addLines(entries) {
        for (const entry of entries) {
            if (!entry.text || this.items.some(item => item.id === entry.id)) continue;
            const item = { id: entry.id, kind: 'line', speaker: entry.speaker, source: entry.text, timestamp: entry.timestamp, carried: Boolean(entry.carried) };
            if (isChinese(entry.text)) {
                Object.assign(item, { text: entry.text, status: 'done' });
            } else {
                Object.assign(item, { text: '', status: 'pending' });
                this.pending.push(item);
            }
            this.items.push(item);
        }
        this.items.sort((a, b) => a.timestamp - b.timestamp);
        this._changed();
        this._run();
    }

    async addImage(image) {
        if (!image || image === this.lastImage) return; // the same screen, asked about again
        this.lastImage = image;
        const timestamp = Date.now();
        const item = { id: `image-${timestamp}`, kind: 'image', text: '', status: 'pending', timestamp };
        this.items.push(item);
        this._changed();
        try {
            item.text = await this.chat({
                system: IMAGE_PROMPT,
                messages: [{ role: 'user', text: 'Translate the text in this screenshot into Simplified Chinese.', image }],
                webSearch: false,
                signal: this.abort.signal,
                onText: partial => {
                    item.text = partial;
                    this._changed(false);
                },
            });
            item.status = 'done';
        } catch (error) {
            if (this.abort.signal.aborted) return;
            Object.assign(item, { status: 'error', error: error.message });
        }
        this._changed();
    }

    async _run() {
        if (this.running) return;
        this.running = true;
        try {
            while (this.pending.length && !this.abort.signal.aborted) {
                const batch = this.pending.splice(0, BATCH);
                const ids = batch.map((_, index) => index + 1);
                const input = batch.map((item, index) => `<line id="${ids[index]}" speaker="${SPEAKERS[item.speaker] || 'Other'}">${escape(item.source)}</line>`).join('\n');
                try {
                    const reply = await this.chat({
                        system: LINES_PROMPT,
                        messages: [{ role: 'user', text: input }],
                        webSearch: false,
                        signal: this.abort.signal,
                        onText: () => {},
                    });
                    const found = parseLines(reply, ids);
                    batch.forEach((item, index) => {
                        const text = found.get(ids[index]);
                        Object.assign(item, text ? { text, status: 'done' } : { status: 'error', error: 'Not translated' });
                    });
                } catch (error) {
                    if (this.abort.signal.aborted) return;
                    for (const item of batch) Object.assign(item, { status: 'error', error: error.message });
                }
                this._changed();
            }
        } finally {
            this.running = false;
        }
    }

    _changed(save = true) {
        this.emit('translations', { translations: this.items.map(item => ({ ...item })) });
        if (save) this.save(this.items.filter(item => item.status === 'done').map(({ id, kind, speaker, source, text, timestamp }) => ({ id, kind, speaker, source, text, timestamp })));
    }

    stop() {
        this.abort.abort();
        this.pending = [];
    }
}

module.exports = { Translator, isChinese, parseLines };
