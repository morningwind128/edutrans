import './preview-source.js';
import '../lib/common.js';
import '../lib/quality.js';
import '../lib/scheduler.js';
import '../lib/engines.js';
import '../lib/router.js';
import * as pdfjs from './vendor/pdf.mjs';
import {paragraphBlocks, positionBlocks, splitText, batchesFor, runBatches} from './core.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', import.meta.url).href;
const $ = id => document.getElementById(id);
const show = (msg, error = '') => {
  $('status').textContent = msg;
  $('error').textContent = error;
  $('error').hidden = !error;
};

let task, doc, filename = '', pages = [], preparedLang, preparedRange;
let busy = false, stop = false, available = false, connecting = false, parallelCap = 4;
let pdfSettings;
const rows = () => pages.flatMap(p => p.rows);
const plan = () => batchesFor(pages.filter(p => p.number >= Number($('first').value) && p.number <= Number($('last').value)));
const range = () => $('first').value + ':' + $('last').value;
const MAX_BYTES = 50 * 1024 * 1024;
const tabParam = new URLSearchParams(location.search).get('previewTab');
const previewTab = /^\d{1,10}$/.test(tabParam || '') ? Number(tabParam) : null;
let viewedPage = 1, renderGeneration = 0, renderTask, artworkTask;
const TRANSFER_KEY = 'pdfCompareTransfer041';
const textOperations = new Set([
  pdfjs.OPS.showText, pdfjs.OPS.showSpacedText,
  pdfjs.OPS.nextLineShowText, pdfjs.OPS.nextLineSetSpacingShowText,
]);
const paneIds = ['original-scroll', 'compare-result'];
const pageReads = new Map();
let pretranslate = false;


async function request(message) {
  const engineId = $('pdf-engine').value;
  const engine = pdfSettings?.engines?.[engineId];
  if (!engine || engine.type === 'device') return {ok:false,error:'请选择可用的在线翻译服务。'};
  const ctx = {targetLang:message.lang, targetLangName:EduTransCommon.langName(message.lang),
    accountConcurrency:pdfSettings.translationPipeline?.accountConcurrency || 2,
    staggerMs:pdfSettings.translationPipeline?.staggerMs, terms:pdfSettings.terms || []};
  try {
    const result = await EduTransRouter.translate(pdfSettings, engineId, message.items.map(row=>row.text), ctx);
    return {ok:true,items:message.items.map((row,i)=>({id:row.id,text:result.texts[i]}))};
  } catch (e) {
    return {ok:false,status:e.status || 0,error:String(e.message || e)};
  }
}

function controls() {
  const all = rows();
  const done = all.filter(row => row.translation).length;
  $('file').disabled = busy;
  $('read-preview').disabled = busy;
  $('connect').disabled = busy || connecting;
  $('pdf-engine').disabled = busy;
  $('first').disabled = $('last').disabled = $('extract').disabled = busy || !doc;
  $('language').disabled = busy || Boolean(preparedLang);
  $('parallel').disabled = busy;
  $('stop').disabled = !busy || stop || !preparedLang;
  const planned = plan().length;
  const next = nextUntranslatedPage();
  $('translate').disabled = busy || !available || (planned
    ? preparedRange !== range() || planned > 100
    : !next);
  $('translate').textContent = planned
    ? (all.some(row => row.error) ? '重试失败段落' : done ? '翻译剩余' : '开始翻译')
    : (next ? '预译下一页' : '开始翻译');
  $('print').disabled = busy || !all.length || done !== all.length;
  $('progress').max = Math.max(1, all.length);
  $('progress').value = done;
  $('prepare-page').disabled = busy || !doc;
}

function add(tag, parent, content, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (content) el.textContent = content;
  parent.append(el);
  return el;
}

function render() {
  const root = $('pages');
  root.replaceChildren();
  for (const page of pages) {
    const section = add('section', root, '', 'page');
    add('h2', section, '第 ' + page.number + ' 页');
    if (!page.rows.length) add('p', section, page.note, 'page-note');
    for (const row of page.rows) {
      const div = add('div', section, '', 'paragraph');
      add('p', div, row.text, 'source');
      row.target = add('p', div, row.translation || '待译', 'translated');
    }
  }
}

function fitTranslation() {
  for (const block of $('translated-text').children) {
    const line = block.firstElementChild;
    line.style.removeProperty('font-size');
    // Keep the text legible. The full translation is always available in the detail view.
    if (line.scrollHeight > block.clientHeight + 1) {
      const fit = Math.max(.76, block.clientHeight / line.scrollHeight);
      line.style.fontSize = `calc(var(--source-font) * ${fit})`;
    }
    block.classList.toggle('has-overflow', line.scrollHeight > block.clientHeight + 1);
  }
}

function showBlock(block) {
  const source = $('block-source');
  const target = $('block-translation');
  source.textContent = block.text;
  target.replaceChildren();
  for (const row of block.rows) {
    const para = add('p', target, row.translation || row.error || '待译');
    para.lang = row.translation ? $('language').value : 'zh-CN';
  }
  $('block-detail').showModal();
}

function renderTranslation() {
  const root = $('translated-text');
  const empty = $('translated-empty');
  const page = pages.find(p => p.number === viewedPage);
  const lang = $('language').value;
  $('translated-heading').textContent = (lang.startsWith('zh') ? '中文译文' : '译文') + ' · 第 ' + viewedPage + ' 页';
  root.replaceChildren();
  empty.hidden = Boolean(page?.rows.length);
  if (!page?.rows.length) {
    empty.textContent = page?.note || '此页还没有译文。点击「提取本页」，然后开始翻译。';
    return;
  }
  const {width, height} = page;
  for (const block of page.blocks) {
    const {left, top, right, bottom, font, centered, heading} = block.box;
    const text = add('button', root, '', 'compare-paragraph');
    text.type = 'button';
    text.title = '查看完整原文与译文';
    text.setAttribute('aria-haspopup', 'dialog');
    text.style.left = left / width * 100 + '%';
    text.style.top = top / height * 100 + '%';
    text.style.width = (right - left) / width * 100 + '%';
    text.style.height = (bottom - top) / height * 100 + '%';
    text.style.setProperty('--source-font', font / width * 100 + 'cqw');
    if (centered) text.classList.add('centered-block');
    if (heading) text.classList.add('heading-block');
    const line = add('span', text, '', 'compare-text');
    for (const row of block.rows) {
      row.compareTarget = add('span', line, row.translation || row.error || '待译');
      row.compareTarget.classList.toggle('row-error', Boolean(row.error));
      row.compareTarget.lang = row.translation ? lang : 'zh-CN';
    }
    text.addEventListener('click', () => showBlock(block));
  }
  fitTranslation();
}

function pageCanvas(viewport) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  return canvas;
}

async function renderOriginal(number) {
  const generation = ++renderGeneration;
  renderTask?.cancel();
  artworkTask?.cancel();
  $('original-page').hidden = $('translated-sheet').hidden = true;
  $('translated-art').hidden = true;
  $('original-note').textContent = '正在加载原版 PDF…';
  const currentDoc = doc;
  try {
    const page = await currentDoc.getPage(number);
    if (generation !== renderGeneration || currentDoc !== doc) return;
    const original = page.getViewport({scale:1});
    const pane = $('original-scroll');
    const width = Math.max(200, pane.clientWidth - 30);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(3, width * ratio / original.width, Math.sqrt(7_000_000 / (original.width * original.height)));
    const viewport = page.getViewport({scale});
    const canvas = pageCanvas(viewport);
    canvas.id = 'original-page';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '原版 PDF 第 ' + number + ' 页');
    renderTask = page.render({canvas, viewport});
    await renderTask.promise;
    if (generation !== renderGeneration || currentDoc !== doc) return;
    $('original-page').replaceWith(canvas);
    $('original-note').textContent = '';
    $('translated-sheet').style.aspectRatio = `${canvas.width} / ${canvas.height}`;
    $('translated-sheet').hidden = false;
    fitTranslation();
    void renderArtwork(page, viewport, generation);
  } catch (_) {
    if (generation === renderGeneration) {
      $('original-note').textContent = '原版画面暂无法渲染。';
      $('translated-sheet').hidden = false;
      fitTranslation();
    }
  }
}

async function renderArtwork(page, viewport, generation) {
  try {
    const {fnArray} = await page.getOperatorList();
    if (generation !== renderGeneration || !$('translated-text').children.length) return;
    const canvas = pageCanvas(viewport);
    canvas.id = 'translated-art';
    canvas.setAttribute('aria-hidden', 'true');
    artworkTask = page.render({canvas, viewport, operationsFilter: i => !textOperations.has(fnArray[i])});
    await artworkTask.promise;
    if (generation === renderGeneration) $('translated-art').replaceWith(canvas);
  } catch (_) {
    // Text remains readable on paper when the non-text artwork cannot be rendered.
  }
}

function setPage(number, scroll = true) {
  if (!doc || !Number.isFinite(number)) return;
  viewedPage = Math.min(doc.numPages, Math.max(1, Math.trunc(number)));
  $('view-page').value = viewedPage;
  $('prev-page').disabled = viewedPage <= 1;
  $('next-page').disabled = viewedPage >= doc.numPages;
  $('original-heading').textContent = '原版 PDF · 第 ' + viewedPage + ' 页';
  if (scroll) $('original-scroll').scrollTop = $('compare-result').scrollTop = 0;
  renderTranslation();
  void renderOriginal(viewedPage);
  for (const number of pageReads.keys()) {
    if (number < viewedPage || number > viewedPage + 1) pageReads.delete(number);
  }
  const next = viewedPage + 1;
  const currentDoc = doc;
  $('next-page').removeAttribute('title');
  if (next <= doc.numPages) void warmPage(next).then(page => {
    if (page && doc === currentDoc && next === viewedPage + 1) $('next-page').title = '已在本机准备下一页';
  });
  void translateAhead();
  controls();
}

async function getPageRows(number, pdf = doc) {
  const page = await pdf.getPage(number);
  const content = await page.getTextContent();
  const viewport = page.getViewport({scale:1});
  const extracted = paragraphBlocks(content.items);
  const boxes = positionBlocks(extracted, viewport);
  let index = 0;
  const blocks = extracted.map(({text}, i) => ({text, box: boxes[i],
    rows: splitText(text).map(piece => ({id:`p${number}-s${++index}`,text:piece}))}));
  return {number, width: viewport.width, height: viewport.height, blocks,
    note:'本页没有可提取的文字，可能是扫描件或空白页。', rows: blocks.flatMap(block => block.rows)};
}

function warmPage(number) {
  if (pageReads.has(number)) return pageReads.get(number);
  const pending = getPageRows(number).catch(() => {
    if (pageReads.get(number) === pending) pageReads.delete(number);
    return null;
  });
  pageReads.set(number, pending);
  return pending;
}

function nextUntranslatedPage() {
  if (!doc || !preparedLang || viewedPage >= doc.numPages) return null;
  const current = pages.find(page => page.number === viewedPage);
  if (!current?.rows.length || current.rows.some(row => !row.translation)) return null;
  const next = pages.find(page => page.number === viewedPage + 1);
  if (next && (!next.rows.length || next.rows.every(row => row.translation))) return null;
  return viewedPage + 1;
}

async function restoreTransfer(source) {
  const data = (await chrome.storage.local.get(TRANSFER_KEY))[TRANSFER_KEY];
  if (!data || !Array.isArray(data.documents)) return 0;
  if (Date.now() - data.createdAt > 2 * 60 * 60 * 1000) {
    await chrome.storage.local.remove(TRANSFER_KEY);
    return 0;
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source.url));
  const sourceHash = Array.from(new Uint8Array(hash), v=>v.toString(16).padStart(2,'0')).join('');
  const saved = data.documents.find(d=>d.tabId === previewTab && d.sourceHash === sourceHash);
  if (!saved || !Array.isArray(saved.pages) || ![...$('language').options].some(o=>o.value === saved.language)) return 0;
  const restored = [];
  for (const old of saved.pages) {
    if (!Number.isInteger(old.number) || old.number < 1 || old.number > doc.numPages || !Array.isArray(old.rows)) return 0;
    const page = await getPageRows(old.number);
    if (page.rows.length !== old.rows.length || page.rows.some((r,i)=>r.text !== old.rows[i].text ||
      typeof old.rows[i].translation !== 'string')) return 0;
    page.rows.forEach((r,i)=>{r.translation = old.rows[i].translation;});
    restored.push(page);
  }
  if (!restored.length) return 0;
  pages = restored.sort((a,b)=>a.number-b.number);
  preparedLang = saved.language;
  $('language').value = preparedLang;
  $('first').value = pages[0].number;
  $('last').value = pages.at(-1).number;
  preparedRange = range();
  render();
  setPage(Number.isInteger(saved.viewedPage) ? saved.viewedPage : pages[0].number);
  const remaining = data.documents.filter(d=>d!==saved);
  if (remaining.length) await chrome.storage.local.set({[TRANSFER_KEY]:{...data,documents:remaining}});
  else await chrome.storage.local.remove(TRANSFER_KEY);
  return rows().length;
}

function progress(extra = '', error = '') {
  const all = rows(), done = all.filter(r => r.translation).length, failed = all.filter(r => r.error).length;
  const notes = pages.filter(p => !p.rows.length).length;
  const pending = all.length - done - failed;
  show(`已译 ${done} / ${all.length} 段 · 待译 ${pending} · 失败 ${failed} · 无可提取文字或读取失败 ${notes} 页${extra ? ' · ' + extra : ''}`, error);
  controls();
}

async function openPdf(bytes, name, initialPage) {
  if (task) { await task.destroy().catch(() => {}); task = undefined; }
  task = pdfjs.getDocument({
    data: bytes,
    cMapUrl: new URL('./vendor/cmaps/', import.meta.url).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('./vendor/standard_fonts/', import.meta.url).href,
    useWasm: false, isEvalSupported: false, enableXfa: false, disableFontFace: true,
  });
  doc = await task.promise;
  filename = name;
  const page = initialPage ? Math.min(doc.numPages, initialPage) : 1;
  $('first').value = page;
  $('first').max = $('last').max = doc.numPages;
  $('last').value = initialPage ? page : Math.min(doc.numPages, 30);
  $('document-name').textContent = filename;
  $('view-page').max = doc.numPages;
  $('page-total').textContent = '/ ' + doc.numPages;
  $('comparison').hidden = $('page-navigation').hidden = false;
  $('settings').open = false;
  setPage(page);
  show(`${filename} · 共 ${doc.numPages} 页。请选择页范围并提取文字。`);
}

function resetDocument() {
  ++renderGeneration;
  renderTask?.cancel();
  artworkTask?.cancel();
  renderTask = artworkTask = undefined;
  $('comparison').hidden = $('page-navigation').hidden = true;
  $('document-name').textContent = '';
  pages = []; doc = undefined; preparedLang = undefined; preparedRange = undefined;
  pageReads.clear();
  pretranslate = false;
  delete $('status').dataset.reusedSegments;
  render();
}

function parseError(e) {
  return e.name === 'PasswordException' ? '此 PDF 已加密，请选择解锁后的副本。' :
    '文件无法读取或格式不受支持；也可下载后手动选择。';
}

$('file').addEventListener('change', async () => {
  if (busy) return;
  const file = $('file').files[0];
  if (!file) return;
  if (file.size > MAX_BYTES) { show('请重新选择文件。', 'PDF 超过 50 MB。'); return; }
  busy = true;
  resetDocument(); controls(); show('正在打开 PDF…');
  try {
    await openPdf(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (e) { show('无法打开 PDF。', parseError(e)); }
  finally { busy = false; controls(); }
});

async function openPreview() {
  if (previewTab === null || busy) return;
  busy = true;
  resetDocument(); controls(); show('正在读取当前 PDF 预览…');
  try {
    const source = EduTransPdfPreview.identify((await chrome.tabs.get(previewTab)).url);
    if (!source) throw Error('当前预览地址不可读。请确认文件网址权限，或手动选择 PDF。');
    const bytes = await EduTransPdfPreview.read(source, MAX_BYTES);
    const current = await chrome.tabs.get(previewTab).catch(()=>null);
    if (EduTransPdfPreview.identify(current?.url)?.url !== source.url) throw Error('原 PDF 预览已切换，请从新预览重新打开。');
    await openPdf(bytes, source.name, source.page);
    let restored = 0;
    try { restored = await restoreTransfer(source); } catch (_) { /* Invalid or inaccessible saved result is not applied. */ }
    if (restored) {
      $('status').dataset.reusedSegments = restored;
      progress('已带入原有译文，未重新调用模型');
    } else {
      busy = false;
      await extractPages();
    }
  } catch (e) {
    show('无法读取当前 PDF。', e.name === 'TypeError' ? parseError(e) : (e.message || parseError(e)));
  } finally { busy = false; controls(); }
}

async function extractPages() {
  if (busy) return;
  const first = Number($('first').value), last = Number($('last').value);
  if (!doc || !Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first ||
      last > doc.numPages || last - first >= 300) {
    show('请检查页范围。', '范围必须位于文件内，且一次最多选择 300 页。'); return;
  }
  busy = true; stop = true; preparedRange = undefined; controls();
  try {
    for (let n = first; n <= last; n++) {
      show(`正在本机提取第 ${n} / ${last} 页…`);
      const old = pages.find(p=>p.number===n);
      let page;
      try {
        page = await (pageReads.get(n) || getPageRows(n));
        if (!page) throw Error('PDF page read failed');
        page.rows.forEach((r,i)=>{
          const previous = old?.rows[i];
          if (previous?.text === r.text) r.translation = previous.translation;
        });
      } catch (_) {
        page = old || {number:n, note:'本页文字读取失败，请对照原 PDF。', rows:[]};
      }
      pages = pages.filter(p=>p.number!==n);
      pages.push(page);
    }
    pages.sort((a,b)=>a.number-b.number);
    preparedRange = range();
    render();
    setPage(first, viewedPage !== first);
    $('settings').open = false;
  } finally {
    busy = false;
    progress(plan().length ? `预计 ${plan().length} 次请求` : '本范围无需再翻译', plan().length > 100 ? '单次任务超过 100 批，请缩小页范围。' : '');
  }
}
$('extract').addEventListener('click', extractPages);

async function translateBatches(batches, lang, label, stopped) {
  let lastError = '';
  const timings = [];
  $('progress').dataset.peakConcurrency = '0';
  const result = await runBatches(batches, Math.min(parallelCap, Number($('parallel').value)),
    batch => request({type:'translate', lang, items:batch.map(({id,text}) => ({id,text}))}),
    (batch, response) => {
      if (response.timing) {
        timings.push(response.timing);
        const peak = Math.max(...timings.map(t => timings.filter(v => v.start <= t.start && t.start < v.end).length));
        $('progress').dataset.peakConcurrency = String(peak);
      }
      const translations = new Map((response.items || []).map(row => [row.id, row.text]));
      for (const row of batch) {
        const translation = translations.get(row.id);
        row.translation = typeof translation === 'string' && translation.trim() ? translation.trim() : '';
        row.error = row.translation ? '' : response.error || '该段缺少译文，请重试。';
        for (const target of [row.target, row.compareTarget]) {
          if (!target) continue;
          target.textContent = row.translation || row.error;
          target.classList.toggle('row-error', Boolean(row.error));
          target.lang = row.translation ? lang : 'zh-CN';
        }
      }
      fitTranslation();
      if (!response.ok) lastError = response.error || '部分请求失败。';
      progress(stop ? '等待已发送请求结束' : label, lastError);
    }, stopped);
  return {...result, error:lastError};
}

async function translateAhead() {
  const number = nextUntranslatedPage();
  if (!pretranslate || !available || busy || number === null) return;
  const stale = () => stop || viewedPage < number - 1 || viewedPage > number;
  busy = true; stop = false;
  progress(`正在准备第 ${number} 页`);
  try {
    const existing = pages.find(page => page.number === number);
    const page = existing || await warmPage(number);
    if (stale()) return;
    if (!page || !page.rows.length) {
      if (page && !existing) {
        pages.push(page);
        pages.sort((a,b)=>a.number-b.number);
      }
      pretranslate = false;
      if (viewedPage === number) renderTranslation();
      progress(`第 ${number} 页没有可预译文字`);
      return;
    }
    if (!existing) {
      pages.push(page);
      pages.sort((a,b)=>a.number-b.number);
    }
    render();
    if (viewedPage === number) setPage(number, false);
    const label = `正在后台预译第 ${number} 页`;
    progress(label);
    const result = await translateBatches(batchesFor([page]), preparedLang, label, stale);
    const complete = page.rows.every(row => row.translation);
    if (result.error || (!complete && !stale())) pretranslate = false;
    progress(complete ? `第 ${number} 页已预译` : `第 ${number} 页预译未完成`, result.error);
  } finally {
    busy = false;
    controls();
  }
  // If the reader reached this page during translation, look ahead one more.
  if (viewedPage === number) void translateAhead();
}

$('translate').addEventListener('click', async () => {
  const batches = plan();
  if (busy || !available || batches.length > 100 || (batches.length && preparedRange !== range())) return;
  if (!batches.length) {
    pretranslate = true;
    void translateAhead();
    return;
  }
  const lang = preparedLang || $('language').value;
  preparedLang = lang;
  pretranslate = true;
  busy = true; stop = false;
  document.title = filename.replace(/\.pdf$/i, '') + ' · 双语译文';
  progress('翻译中');
  try {
    const result = await translateBatches(batches, lang, '翻译中', () => stop);
    if (result.error || result.stopped) pretranslate = false;
    progress(result.stopped ? '已停止后续请求' : '本轮请求已结束', result.error);
  } finally {
    busy = false;
    controls();
  }
  void translateAhead();
});
for (const id of ['first', 'last']) $(id).addEventListener('input', () => {
  if (preparedRange && preparedRange !== range()) show('页范围已修改，请重新提取文字。');
  controls();
});
$('stop').addEventListener('click', () => { stop = true; pretranslate = false; progress('等待已发送请求结束'); });
$('print').addEventListener('click', () => window.print());
async function connect() {
  if (connecting || busy) return;
  connecting = true;
  available = false;
  $('service').textContent = '正在读取配置';
  controls();
  try {
    pdfSettings = await EduTransCommon.getSettings();
    const select = $('pdf-engine'), old = select.value;
    select.replaceChildren();
    for (const engine of Object.values(pdfSettings.engines || {}).filter(e => e.type !== 'device')) {
      const option = document.createElement('option');
      option.value = engine.id; option.textContent = engine.name || engine.id; select.appendChild(option);
    }
    select.value = [...select.options].some(o=>o.value === old) ? old :
      ([...select.options].some(o=>o.value === pdfSettings.defaultEngineId) ? pdfSettings.defaultEngineId : select.options[0]?.value || '');
    available = Boolean(select.value); parallelCap = Math.min(4,pdfSettings.translationPipeline?.accountConcurrency || 2);
    $('service').textContent = available ? '使用所选服务；开始翻译后发送文字' : '请先配置在线翻译服务';
    if (available) {
      if (!busy && pages.length && !$('status').dataset.reusedSegments) progress(plan().length ? '可开始翻译' : '翻译已完成');
      else if (previewTab === null && !doc && !busy) show('请选择一个 PDF 文件。');
    } else if (!busy && !doc) show('仍可选择 PDF 并本机提取文字。', '请先配置在线翻译服务。');
  } finally { connecting = false; controls(); }
}
$('prev-page').addEventListener('click',()=>setPage(viewedPage-1));
$('next-page').addEventListener('click',()=>setPage(viewedPage+1));
$('view-page').addEventListener('change',e=>setPage(e.target.valueAsNumber));
$('prepare-page').addEventListener('click',()=>{
  $('first').value = $('last').value = viewedPage;
  void extractPages();
});
$('language').addEventListener('change',renderTranslation);
$('connect').addEventListener('click', connect);
$('read-preview').hidden = previewTab === null;
$('read-preview').addEventListener('click', openPreview);
for (const [id, other] of [paneIds, [...paneIds].reverse()]) {
  $(id).addEventListener('scroll', () => {
    if (!$('translated-sheet').hidden && !$('original-page').hidden && $(other).scrollTop !== $(id).scrollTop) {
      $(other).scrollTop = $(id).scrollTop;
    }
  }, {passive: true});
}
new ResizeObserver(fitTranslation).observe($('translated-sheet'));
controls();
connect();
openPreview();
