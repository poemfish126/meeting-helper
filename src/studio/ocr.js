const { spawn } = require('child_process');

// Apple's Vision and PDFKit frameworks, reached through osascript: offline, no extra download.
const SCRIPT = `
ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('Quartz'); ObjC.import('Vision');
function recognize(data) {
    const request = $.VNRecognizeTextRequest.alloc.init;
    request.recognitionLevel = 0;
    request.usesLanguageCorrection = true;
    request.automaticallyDetectsLanguage = true;
    request.recognitionLanguages = $(['zh-Hans', 'zh-Hant', 'en-US', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-ES', 'pt-BR', 'it-IT', 'ru-RU']);
    const handler = $.VNImageRequestHandler.alloc.initWithDataOptions(data, $({}));
    if (!handler.performRequestsError($([request]), null)) throw new Error('Vision could not read the image');
    const lines = [];
    const results = request.results;
    for (let i = 0; i < results.count; i++) lines.push(ObjC.unwrap(results.objectAtIndex(i).topCandidates(1).objectAtIndex(0).string));
    return lines.join('\\n');
}
function run(argv) {
    const url = $.NSURL.fileURLWithPath(argv[0]);
    if (argv[1] !== 'pdf') return recognize($.NSData.dataWithContentsOfURL(url));
    const document = $.PDFDocument.alloc.initWithURL(url);
    const pages = [];
    const count = Math.min(document.pageCount, Number(argv[2]));
    for (let i = 0; i < count; i++) {
        const page = document.pageAtIndex(i);
        const box = page.boundsForBox($.kPDFDisplayBoxMediaBox).size;
        const image = page.thumbnailOfSizeForBox($.NSMakeSize(box.width * 2, box.height * 2), $.kPDFDisplayBoxMediaBox);
        pages.push(recognize(image.TIFFRepresentation));
    }
    return pages.join('\\n\\n');
}`;

const MAX_PAGES = 60;

function recognizeText(filePath, isPdf) {
    if (process.platform !== 'darwin') {
        return Promise.reject(new Error('This file has no text layer. Reading scanned pages and images (OCR) is only available on macOS.'));
    }
    return new Promise((resolve, reject) => {
        const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-', filePath, isPdf ? 'pdf' : 'image', String(MAX_PAGES)], {
            timeout: 180000,
        });
        let output = '';
        let errors = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', data => (output += data));
        child.stderr.on('data', data => (errors += data));
        child.on('error', reject);
        child.on('close', code =>
            code === 0 ? resolve(output.trim()) : reject(new Error(`OCR failed: ${errors.trim().slice(0, 300) || 'timed out'}`))
        );
        child.stdin.end(SCRIPT);
    });
}

module.exports = { recognizeText, MAX_PAGES };
