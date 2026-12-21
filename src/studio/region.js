const picture = document.getElementById('picture');
const selection = document.getElementById('selection');
let offset = { left: 0, top: 0 };
let start = null;

window.region.onShow(({ url, left, top, width, height }) => {
    offset = { left, top };
    picture.src = url;
    Object.assign(picture.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
});

const rectangle = event => ({
    x: Math.min(start.x, event.clientX),
    y: Math.min(start.y, event.clientY),
    width: Math.abs(event.clientX - start.x),
    height: Math.abs(event.clientY - start.y),
});

addEventListener('mousedown', event => {
    if (event.button !== 0) return window.region.select(null);
    start = { x: event.clientX, y: event.clientY };
    document.getElementById('hint').style.display = 'none';
});
addEventListener('mousemove', event => {
    if (!start) return;
    const { x, y, width, height } = rectangle(event);
    Object.assign(selection.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
});
addEventListener('mouseup', event => {
    if (!start) return;
    const area = rectangle(event);
    start = null;
    if (area.width < 8 || area.height < 8) {
        selection.style.display = 'none';
        return;
    }
    window.region.select({ ...area, x: area.x - offset.left, y: area.y - offset.top });
});
addEventListener('keydown', event => {
    if (event.key === 'Escape') window.region.select(null);
});
