import test from 'node:test';
import assert from 'node:assert/strict';
import {paragraphs, paragraphBlocks, positionBlocks, splitText, batchesFor, runBatches} from '../src/pdf/core.mjs';

test('PDF paragraphs preserve page content order, dates and accents', () => {
  const line = (str, y, height=12) => ({str,transform:[height,0,0,height,30,y],height,width:100,hasEOL:true});
  assert.deepEqual(paragraphs([line('Winter results', 800, 16), line('Jędrzej recorded 25 mm', 760), line('on February 28.', 745)]),
    ['Winter results', 'Jędrzej recorded 25 mm on February 28.']);
  assert.equal(splitText('😀'.repeat(401), 200).join(''), '😀'.repeat(401));
});

test('PDF layout keeps body lines together and places both columns and a centered title at source coordinates', () => {
  const line = (str, x, y, width, height=10) =>
    ({str, transform:[height,0,0,height,x,y], height, width, hasEOL:true});
  const items = [line('Title', 150, 750, 100, 20), line('Left paragraph', 35, 690, 144),
    line('continues here.', 35, 678, 93), line('Right paragraph', 220, 690, 150)];
  const blocks = paragraphBlocks(items);
  assert.deepEqual(blocks.map(b=>b.text), ['Title', 'Left paragraph continues here.', 'Right paragraph']);
  const viewport = {width:400,height:800,convertToViewportPoint:(x,y)=>[x,800-y]};
  const [title, left, right] = positionBlocks(blocks, viewport);
  assert.equal(title.centered, true);
  assert.deepEqual([left.left,left.right,right.left,right.right],[35,179,220,370]);
  assert.equal(left.top, right.top);
  assert.ok(left.bottom > right.bottom && title.bottom < left.top);
});

test('PDF batches keep page boundaries and do not retranslate successes', () => {
  const pages = [1,2].map(n => ({rows:[{id:'old', text:'old', translation:'done'}, {id:'p'+n,text:'hello'}]}));
  assert.deepEqual(batchesFor(pages).map(a=>a.map(r=>r.id)), [['p1'],['p2']]);
});

test('runs four simultaneous jobs, maps out-of-order results and stops dispatch on quota failure', async () => {
  let peak = 0, active = 0;
  const received = [];
  const result = await runBatches([1,2,3,4,5,6], 4, async n => {
    peak=Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve,n===3 ? 5 : 40));
    active--;
    return n===3 ? {status:429} : {ok:true};
  }, (n,r)=>received.push([n,r.status||200]), ()=>false);
  assert.equal(peak,4);
  assert.equal(result.dispatched,4);
  assert.equal(received[0][0],3);
  assert.equal(received.length,4);
});
