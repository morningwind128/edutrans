import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/pdf/preview-source.js';
const {identify}=globalThis.EduTransPdfPreview;

test('reads preview page and decoded file name while discarding browser viewer fragment',()=>{
 const x=identify('file:///tmp/%E7%A7%91%E5%AD%A6%20notes.PDF#page=4&zoom=120');
 assert.equal(x.name,'科学 notes.PDF');
 assert.equal(x.page,4);
 assert.equal(x.local,true);
 assert.equal(new URL(x.url).hash,'');
});
test('refuses privileged or credential-bearing addresses and arbitrary non-PDF tabs',()=>{
 for(const url of ['chrome://extensions/file.pdf','chrome-extension://fake/file.pdf','file://another-host/file.pdf',
  'https://alice:secret@example.test/file.pdf','https://example.test/view?file=x.pdf','data:application/pdf,example.pdf'])
   assert.equal(identify(url),null,url);
 assert.equal(identify('https://example.test/paper.pdf?sig=x#page=0').page,1);
});
