const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { getConfigDir } = require('../storage');
const { recognizeText } = require('./ocr');

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const PLAIN = [
    '.txt',
    '.md',
    '.markdown',
    '.csv',
    '.tsv',
    '.json',
    '.yaml',
    '.yml',
    '.xml',
    '.html',
    '.log',
    '.js',
    '.ts',
    '.py',
    '.java',
    '.go',
    '.rs',
    '.sql',
];
const IMAGES = ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.tiff', '.bmp'];
const TEXTUTIL = ['.doc', '.rtf', '.odt']; // converted by a tool that ships with macOS
const EXTENSIONS = ['.pdf', '.docx', ...TEXTUTIL, ...PLAIN, ...IMAGES];

const directory = () => path.join(getConfigDir(), 'knowledge');
const indexPath = () => path.join(directory(), 'index.json');

function listFiles() {
    try {
        return JSON.parse(fs.readFileSync(indexPath(), 'utf8'));
    } catch {
        return [];
    }
}

function saveIndex(files) {
    fs.mkdirSync(directory(), { recursive: true });
    fs.writeFileSync(indexPath(), JSON.stringify(files, null, 2), { mode: 0o600 });
}

function textutil(filePath) {
    if (process.platform !== 'darwin') return Promise.reject(new Error('This format is only supported on macOS. Save it as .docx or .pdf.'));
    return new Promise((resolve, reject) => {
        execFile('/usr/bin/textutil', ['-convert', 'txt', '-stdout', filePath], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout) =>
            error ? reject(new Error('The document could not be read')) : resolve(stdout)
        );
    });
}

async function extractText(filePath) {
    const extension = path.extname(filePath).toLowerCase();
    if (!EXTENSIONS.includes(extension)) throw new Error(`Unsupported file type: ${extension || 'unknown'}`);
    if (PLAIN.includes(extension)) return { text: fs.readFileSync(filePath, 'utf8'), ocr: false };
    if (IMAGES.includes(extension)) return { text: await recognizeText(filePath, false), ocr: true };
    if (TEXTUTIL.includes(extension)) return { text: await textutil(filePath), ocr: false };
    if (extension === '.docx') {
        const { value } = await require('mammoth').extractRawText({ path: filePath });
        return { text: value, ocr: false };
    }

    const { extractText: extractPdf, getDocumentProxy } = await import('unpdf');
    const { totalPages, text } = await extractPdf(await getDocumentProxy(new Uint8Array(fs.readFileSync(filePath))));
    // Some PDFs map characters to look-alike code points (⽉ for 月), which would break search.
    const joined = text.join('\n\n').normalize('NFKC');
    // A scan has little or no text layer.
    if (joined.replace(/\s/g, '').length >= totalPages * 20) return { text: joined, ocr: false };
    return { text: await recognizeText(filePath, true), ocr: true };
}

async function addFile(filePath) {
    const { size } = fs.statSync(filePath);
    if (size > MAX_FILE_BYTES) throw new Error('The file is larger than 20 MB');
    const { text, ocr } = await extractText(filePath);
    const clean = text.replace(/\0/g, '').trim();
    if (!clean) throw new Error('No text was found in this file');

    const file = { id: crypto.randomUUID(), name: path.basename(filePath), size, characters: clean.length, ocr, addedAt: Date.now() };
    fs.mkdirSync(directory(), { recursive: true });
    fs.writeFileSync(path.join(directory(), `${file.id}.txt`), clean, { mode: 0o600 });
    saveIndex([...listFiles(), file]);
    return file;
}

function removeFile(id) {
    const files = listFiles();
    if (!files.some(file => file.id === id)) return;
    fs.rmSync(path.join(directory(), `${id}.txt`), { force: true });
    saveIndex(files.filter(file => file.id !== id));
}

function readFiles(ids) {
    return listFiles()
        .filter(file => ids.includes(file.id))
        .flatMap(file => {
            try {
                return [{ name: file.name, text: fs.readFileSync(path.join(directory(), `${file.id}.txt`), 'utf8') }];
            } catch {
                return [];
            }
        });
}

module.exports = { listFiles, addFile, removeFile, readFiles, extractText, EXTENSIONS, MAX_FILE_BYTES };
