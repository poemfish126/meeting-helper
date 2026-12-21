const QUESTION_START =
    /^(so |and |but |ok(ay)?,? |well,? )?(what|why|how|when|where|who|whom|whose|which|can|could|would|will|should|shall|do|does|did|is|are|was|were|have|has|had|may|tell me|describe|explain|walk me through|give me an example|talk about)\b/i;
const QUESTION_CJK =
    /(吗|呢|什么|什麼|怎么|怎麼|怎样|怎樣|为什么|为何|為何|如何|是否|是不是|能不能|可不可以|有没有|有沒有|哪个|哪個|哪些|哪里|哪裡|多少|几个|幾個|谁|誰|请介绍|請介紹|请说明|請說明|请解释|請解釋|谈谈|談談|讲讲|講講|说说|說說|ですか|ますか|でしょうか|까요|습니까|나요)/;

function isQuestion(text) {
    const value = String(text || '').trim();
    if (value.length < 2) return false;
    if (/[?？؟]\s*["”’)]?\s*$/.test(value) || value.includes('¿')) return true;
    const sentences = value
        .split(/[.!。！\n]+/)
        .map(sentence => sentence.trim())
        .filter(Boolean);
    const last = sentences[sentences.length - 1] || '';
    return QUESTION_START.test(last) || QUESTION_CJK.test(last);
}

// Words for alphabetic scripts, character pairs for CJK, which has no word breaks.
function tokenize(text) {
    const value = String(text || '').toLowerCase();
    const tokens = value.match(/[\p{L}\p{N}]+/gu) || [];
    const result = [];
    for (const token of tokens) {
        if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(token)) {
            if (token.length === 1) result.push(token);
            for (let i = 0; i < token.length - 1; i++) result.push(token.slice(i, i + 2));
        } else if (token.length > 1) {
            result.push(token);
        }
    }
    return result;
}

function similarity(a, b) {
    const first = new Set(tokenize(a));
    const second = new Set(tokenize(b));
    if (!first.size || !second.size) return 0;
    let shared = 0;
    for (const token of first) if (second.has(token)) shared++;
    return shared / Math.min(first.size, second.size);
}

// Without headphones the microphone also hears the other side. Drop those duplicates.
function isEcho(text, others) {
    if (tokenize(text).length < 3) return false;
    return others.some(other => similarity(text, other) >= 0.8);
}

function chunkText(text, size = 1200) {
    const chunks = [];
    let current = '';
    for (const paragraph of String(text).split(/\n{2,}/)) {
        for (let start = 0; start < paragraph.length || start === 0; start += size) {
            const piece = paragraph.slice(start, start + size);
            if (current && current.length + piece.length > size) {
                chunks.push(current);
                current = '';
            }
            current += (current ? '\n\n' : '') + piece;
        }
    }
    if (current.trim()) chunks.push(current);
    return chunks;
}

// Files are sent whole when they fit; otherwise only the passages closest to the query are sent.
function selectKnowledge(files, query, budget = 60000) {
    const total = files.reduce((sum, file) => sum + file.text.length, 0);
    if (total <= budget) return files.map(file => ({ name: file.name, text: file.text, partial: false }));

    const wanted = new Set(tokenize(query));
    const scored = [];
    files.forEach((file, fileIndex) => {
        chunkText(file.text).forEach((text, index) => {
            let score = index === 0 ? 0.5 : 0; // the opening usually says what the document is
            for (const token of new Set(tokenize(text))) if (wanted.has(token)) score++;
            scored.push({ fileIndex, index, text, score });
        });
    });
    scored.sort((a, b) => b.score - a.score);

    let used = 0;
    const picked = scored.filter(chunk => {
        if (used + chunk.text.length > budget) return false;
        used += chunk.text.length;
        return true;
    });
    return files
        .map((file, fileIndex) => ({
            name: file.name,
            partial: true,
            text: picked
                .filter(chunk => chunk.fileIndex === fileIndex)
                .sort((a, b) => a.index - b.index)
                .map(chunk => chunk.text)
                .join('\n[...]\n'),
        }))
        .filter(file => file.text);
}

function stripThinking(text) {
    if ('<think>'.startsWith(text.trimStart())) return '';
    return text.replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').trimStart();
}

module.exports = { isQuestion, isEcho, similarity, tokenize, chunkText, selectKnowledge, stripThinking };
