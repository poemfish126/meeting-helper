// Turns a pasted cURL command into a fetch request. Nothing here is ever given to a shell.
function tokenizeCommand(command) {
    const source = String(command).replace(/\\\r?\n/g, ' ');
    const tokens = [];
    let current = null;
    let quote = null;

    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (quote) {
            if (char === quote) {
                quote = null;
            } else if (char === '\\' && quote === '"' && /["\\$`]/.test(source[i + 1] || '')) {
                current += source[++i];
            } else {
                current += char;
            }
        } else if (char === "'" || char === '"') {
            quote = char;
            current = current ?? '';
        } else if (char === '\\' && i + 1 < source.length) {
            current = (current ?? '') + source[++i];
        } else if (/\s/.test(char)) {
            if (current !== null) tokens.push(current);
            current = null;
        } else {
            current = (current ?? '') + char;
        }
    }
    if (quote) throw new Error('Unclosed quote in command');
    if (current !== null) tokens.push(current);
    return tokens;
}

const IGNORED = new Set([
    '-s',
    '--silent',
    '-S',
    '--show-error',
    '-N',
    '--no-buffer',
    '-L',
    '--location',
    '--compressed',
    '-f',
    '--fail',
    '-sS',
    '-i',
]);

function parseCurl(command) {
    const tokens = tokenizeCommand(command);
    if (tokens.shift() !== 'curl') throw new Error('Command must start with "curl"');
    const request = { url: '', method: '', headers: {}, body: null };

    const addData = value => {
        if (value.startsWith('@')) throw new Error('Reading request data from a file (@file) is not supported');
        request.body = request.body === null ? value : `${request.body}&${value}`;
    };

    while (tokens.length) {
        let flag = tokens.shift();
        const inline = flag.match(/^(--[a-z-]+)=([\s\S]*)$/);
        if (inline) {
            flag = inline[1];
            tokens.unshift(inline[2]);
        }
        const value = () => {
            if (!tokens.length) throw new Error(`Missing value for ${flag}`);
            return tokens.shift();
        };

        if (flag === '-X' || flag === '--request') request.method = value().toUpperCase();
        else if (flag === '-H' || flag === '--header') {
            const header = value();
            const separator = header.indexOf(':');
            if (separator < 1) throw new Error(`Invalid header: ${header}`);
            request.headers[header.slice(0, separator).trim()] = header.slice(separator + 1).trim();
        } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii'].includes(flag)) addData(value());
        else if (flag === '--json') {
            addData(value());
            request.headers['Content-Type'] = 'application/json';
        } else if (flag === '--url') request.url = value();
        else if (IGNORED.has(flag)) continue;
        else if (flag.startsWith('-')) throw new Error(`Unsupported curl option: ${flag}`);
        else if (!request.url) request.url = flag;
        else throw new Error(`Unexpected argument: ${flag}`);
    }

    if (!/^https?:\/\//i.test(request.url)) throw new Error('URL must start with http:// or https://');
    request.method = request.method || (request.body === null ? 'GET' : 'POST');
    const hasContentType = Object.keys(request.headers).some(name => name.toLowerCase() === 'content-type');
    if (request.body !== null && !hasContentType) request.headers['Content-Type'] = 'application/json';
    return request;
}

const fill = (text, variables, encode = value => value) =>
    text.replace(/\{\{(TEXT|SYSTEM_PROMPT|IMAGE|API_KEY|MODEL)\}\}/g, (_, name) => encode(String(variables[name] ?? '')));

// True when the item itself carries the image, rather than holding a list that contains it.
function carriesImage(node) {
    if (typeof node === 'string') return node.includes('{{IMAGE}}');
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    return Object.values(node).some(carriesImage);
}

// Substitution happens after JSON parsing, so quotes and newlines in a prompt cannot break the body.
function fillJson(node, variables) {
    if (typeof node === 'string') return node === '{{MESSAGES}}' ? variables.MESSAGES : fill(node, variables);
    if (Array.isArray(node)) {
        return node.filter(item => variables.IMAGE || !carriesImage(item)).map(item => fillJson(item, variables));
    }
    if (node && typeof node === 'object') {
        return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, fillJson(value, variables)]));
    }
    return node;
}

function buildRequest(command, variables) {
    const request = parseCurl(command);
    // The host must be fixed by the template so prompt text can never choose the destination.
    if (/^https?:\/\/[^/?#]*\{\{/i.test(request.url)) throw new Error('Variables are not allowed in the host name');
    const url = fill(request.url, variables, encodeURIComponent);
    const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, fill(value, variables)]));
    let body = request.body;
    if (body !== null) {
        let parsed;
        try {
            parsed = JSON.parse(body);
        } catch {
            throw new Error('Request body must be valid JSON');
        }
        body = JSON.stringify(fillJson(parsed, variables));
    }
    return { url, method: request.method, headers, body: body ?? undefined };
}

function readPath(value, path) {
    return String(path)
        .replace(/\[(\d+)\]/g, '.$1')
        .split('.')
        .filter(Boolean)
        .reduce((node, key) => (node === null || node === undefined ? undefined : node[key]), value);
}

module.exports = { tokenizeCommand, parseCurl, buildRequest, readPath };
