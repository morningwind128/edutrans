export const MAX_TEXT = 3600;
export const MAX_ITEMS = 10;

export function paragraphBlocks(items) {
  const lines = [];
  let line = '';
  let previous, bounds;
  const finishLine = () => {
    lines.push({text: line.trim(), ...previous, ...bounds});
    line = '';
  };
  for (const item of items) {
    if (typeof item.str !== 'string' || !item.transform) continue;
    const [,,,, x, y] = item.transform;
    const h = Math.max(1, item.height || Math.abs(item.transform[3]) || 10);
    const text = item.str;
    if (!text.trim()) {
      if (line && text) line += ' ';
      if (line && item.hasEOL) finishLine();
      continue;
    }
    const change = previous && (Math.abs(previous.y - y) > Math.max(h, previous.h) * .45 ||
      x - previous.end > Math.max(h, previous.h) * 3);
    if (line && change) finishLine();
    const gap = previous && (item.dir === 'rtl' ? previous.end - x : x - previous.end);
    if (line && gap > h * .12 && !/\s$/u.test(line) && !/^\s|^[,.!?;:，。！？；：]/u.test(text)) line += ' ';
    const start = line ? previous.start : x;
    const end = x + (item.width || 0);
    bounds = line ? {left: Math.min(bounds.left, x), right: Math.max(bounds.right, end)}
      : {left: x, right: end};
    line += text;
    previous = {start, end, y, h};
    if (item.hasEOL) finishLine();
  }
  if (line.trim()) finishLine();
  const output = [];
  let last;
  for (const l of lines) {
    if (!l.text) continue;
    const gap = last && last.y - l.y;
    const newParagraph = !last || gap <= 0 || gap > Math.max(last.h, l.h) * 1.8 ||
      Math.abs(last.h - l.h) > Math.max(last.h, l.h) * .28 ||
      Math.abs(last.start - l.start) > Math.max(last.h, l.h) * 1.25;
    if (newParagraph) output.push({text: l.text, lines: [l]});
    else {
      const block = output.at(-1);
      block.text += /\p{Script=Han}$/u.test(last.text) && /^\p{Script=Han}/u.test(l.text)
        ? l.text : ' ' + l.text;
      block.lines.push(l);
    }
    last = l;
  }
  return output;
}

export function paragraphs(items) {
  return paragraphBlocks(items).map(block => block.text);
}

export function positionBlocks(blocks, viewport) {
  const clamp = (value, max) => Math.max(0, Math.min(value, max));
  const sizes = blocks.flatMap(block => block.lines.map(line => line.h)).sort((a,b) => a-b);
  const bodySize = sizes[Math.floor((sizes.length - 1) / 2)];
  return blocks.map(block => {
    const rectangles = block.lines.map(({left, right, y, h}) => {
      const [x1, y1] = viewport.convertToViewportPoint(left, y - h * .22);
      const [x2, y2] = viewport.convertToViewportPoint(right, y + h * .82);
      return {left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2)};
    });
    const left = clamp(Math.min(...rectangles.map(r => r.left)), viewport.width);
    const right = clamp(Math.max(...rectangles.map(r => r.right)), viewport.width);
    const top = clamp(Math.min(...rectangles.map(r => r.top)), viewport.height);
    const bottom = clamp(Math.max(...rectangles.map(r => r.bottom)), viewport.height);
    const font = block.lines[0].h * (viewport.userUnit || 1);
    const center = (left + right) / 2;
    const centered = Math.abs(center - viewport.width / 2) <= font * .65
      && (rectangles.length === 1 || (rectangles.some(r => r.left - left > font * .1)
        && rectangles.every(r => Math.abs((r.left + r.right) / 2 - center) <= font * .35)));
    return {left, top, right, bottom, font, centered, heading: block.lines[0].h >= bodySize * 1.4};
  });
}

export function splitText(text, limit = MAX_TEXT) {
  const points = Array.from(text.trim());
  const result = [];
  for (let offset = 0; offset < points.length;) {
    let end = Math.min(offset + limit, points.length);
    if (end < points.length) {
      const min = offset + Math.floor(limit * .65);
      let i = end;
      while (i > min && !/[。！？.!?\s]/u.test(points[i - 1])) i--;
      if (i > min) end = i;
    }
    const piece = points.slice(offset, end).join('').trim();
    if (piece) result.push(piece);
    offset = end;
  }
  return result;
}

export function batchesFor(pages) {
  const batches = [];
  for (const page of pages) {
    let batch = [], size = 0;
    for (const row of page.rows.filter(row => !row.translation)) {
      const len = Array.from(row.text).length;
      if (batch.length && (size + len > MAX_TEXT || batch.length >= MAX_ITEMS)) {
        batches.push(batch); batch = []; size = 0;
      }
      batch.push(row); size += len;
    }
    if (batch.length) batches.push(batch);
  }
  return batches;
}

export async function runBatches(batches, parallel, send, done, stopped) {
  let next = 0, fatal = false;
  const count = Math.max(1, Math.min(4, Math.floor(parallel) || 1, batches.length));
  await Promise.all(Array.from({length: count}, async () => {
    while (!fatal && !stopped() && next < batches.length) {
      const batch = batches[next++];
      let result;
      try { result = await send(batch); }
      catch (_) { result = {ok: false, status: 503, error: '连接中断，已发送的请求可能已消耗额度。'}; }
      if ([400, 401, 402, 403, 429].includes(result.status) || result.status >= 500) fatal = true;
      done(batch, result);
    }
  }));
  return {stopped: fatal || stopped(), dispatched: next};
}
