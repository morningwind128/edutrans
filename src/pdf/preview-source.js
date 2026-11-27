// Only a PDF address from an explicitly selected browser tab is eligible.
(function (root) {
  'use strict';
  function identify(value) {
    try {
      const url = new URL(value);
      if (!['file:', 'http:', 'https:'].includes(url.protocol) || url.username || url.password ||
          (url.protocol === 'file:' && url.hostname && url.hostname !== 'localhost')) return null;
      const path = decodeURIComponent(url.pathname);
      if (!/\.pdf$/i.test(path)) return null;
      const page = Number(new URLSearchParams(url.hash.slice(1)).get('page'));
      url.hash = '';
      return {url:url.href, local:url.protocol === 'file:', name:path.split('/').pop(),
        page:Number.isSafeInteger(page) && page >= 1 ? page : 1};
    } catch (_) { return null; }
  }
  async function read(source, limit) {
    if (source.local && !await chrome.extension.isAllowedFileSchemeAccess()) {
      throw Error('请在 EduTrans 扩展详情中开启「允许访问文件网址」。');
    }
    const response = await fetch(source.url, {
      credentials: source.local ? 'omit' : 'include',
      redirect: 'error',
      signal: AbortSignal.timeout(45_000)
    });
    if (!response.ok || !response.body) throw Error('此预览无法重新读取，请下载 PDF 后选择文件。');
    if (Number(response.headers.get('Content-Length')) > limit) throw Error('PDF 超过 50 MB。');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw Error('PDF 超过 50 MB。');
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
      throw Error('该地址未返回 PDF；请在原预览中下载文件后重新选择。');
    }
    return bytes;
  }
  root.EduTransPdfPreview = {identify, read};
})(globalThis);
