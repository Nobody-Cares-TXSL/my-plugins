import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createLatestPreviewQueue} from '../hooks/latest-preview.js'
import {comparisonImageGrid,swipeStops} from '../hooks/layouts.js'
test('only renders the current and latest queued click',async()=>{
 const q=createLatestPreviewQueue(),calls=[]
 let release
 const a=q.run(()=>{calls.push(10);return new Promise(r=>release=r)})
 const b=q.run(()=>calls.push(20))
 const c=q.run(()=>calls.push(80))
 assert.deepEqual(await b,{cancelled:true})
 assert.deepEqual(calls,[10]);release(10)
 assert.equal(await a,10);await c
 assert.deepEqual(calls,[10,80])
})
test('mode changes can invalidate a queued result without overlapping current work',async()=>{
 const q=createLatestPreviewQueue();let release
 const a=q.run(()=>new Promise(r=>release=r))
 const b=q.run(()=>{throw Error('discarded work should not execute')})
 q.clear();assert.deepEqual(await b,{cancelled:true});release('old');assert.equal(await a,'old')
 assert.equal(await q.run(()=>42),42)
})
test('layout keeps aspect ratio within the panel width and swipe has endpoints',()=>{
 for(const size of [[700,1300],[1600,800],[720,720]]){
  const {columns,rows}=comparisonImageGrid(size,83,{stack:true})
  assert.ok(columns<=83&&rows<=64)
  assert.ok(Math.abs(rows-columns*size[1]/size[0]/2)<=0.5)
 }
 for(const w of [44,66,100]){const s=swipeStops(w);assert.equal(s[0],0);assert.equal(s.at(-1),100);assert.ok(s.includes(50))}
})
