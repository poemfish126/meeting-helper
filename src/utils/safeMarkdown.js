// Model output is untrusted: it can echo text from the screen, the call or an attached file,
// and this renderer has Node access. Everything rendered as HTML must go through here.
export function renderSafeMarkdown(content) {
    const text = String(content ?? '');
    if (!window.marked || !window.DOMPurify) {
        const element = document.createElement('div');
        element.textContent = text;
        return element.innerHTML;
    }

    return sanitizeHtml(window.marked.parse(text, { breaks: true, gfm: true }));
}

export function sanitizeHtml(html) {
    return window.DOMPurify.sanitize(html, {
        USE_PROFILES: { html: true },
        FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'img', 'video', 'audio', 'source', 'iframe'],
        FORBID_ATTR: ['style', 'id', 'name'],
    });
}
