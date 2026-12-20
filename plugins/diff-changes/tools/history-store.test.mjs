import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import p from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {makeHistoryStore} from '../hooks/history-store.js'

const sha=x=>createHash('sha256').update(x).digest('hex')
function fixture(t){
  const cfg=fs.mkdtempSync(p.join(os.tmpdir(),'diff-history-test-'))
  t.after(()=>fs.rmSync(cfg,{recursive:true,force:true}))
  const mkdir=d=>fs.mkdirSync(d,{recursive:true,mode:0o700})
  const save=(f,x)=>fs.writeFileSync(f,JSON.stringify(x))
  const read=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e}}
  const store=(cwd='/test/example',sid='session-one')=>makeHistoryStore({fs,p,sha,cfg,cwd,sid,mkdir,save,read})
  function create(i,{route='/demo',complete=true,missing=false,cwd,sid}={}){
    const root=p.join(cfg,'diff-component',sha(route)), key=sha('round-'+i), dir=p.join(root,key)
    mkdir(dir)
    const capturedAt=new Date(1780000000000+i*1000).toISOString()
    const snapshot={key,capturedAt,round:'round-'+i,rows:[{id:'panel'}],pageChanged:true,overview:true}
    save(p.join(dir,'capture-status.json'),{status:complete?'complete':'before',at:capturedAt})
    fs.writeFileSync(p.join(dir,'before-page.png'),'before')
    if(!missing)fs.writeFileSync(p.join(dir,'after-page.png'),'after')
    store(cwd,sid).retain(root,snapshot,route)
    return {root,dir,key,ref:sha(p.basename(root)+'\0'+key)}
  }
  return {store,create}
}

test('rounds sorted, selectable and isolated by project and session',t=>{
  const {store,create}=fixture(t)
  const a=create(1);create(3,{route:'/details'});create(2)
  assert.deepEqual(store().list().map(x=>x.round),['round-3','round-2','round-1'])
  assert.equal(store().get(a.ref).key,a.key)
  assert.ok(store().keys(a.root).has(a.key))
  assert.deepEqual(store('/other').list(),[])
  assert.equal(store('/test/example','other').get(a.ref),null)
  assert.equal(store().get('../../other'),null)
})

test('incomplete and missing PNGs do not become history',t=>{
  const {store,create}=fixture(t)
  const a=create(1,{complete:false}), b=create(2,{missing:true})
  assert.equal(store().get(a.ref),null);assert.equal(store().get(b.ref),null)
  assert.equal(store().list().length,0)
})

test('dedupes and retains only newest 20 completed rounds across routes',t=>{
  const {store,create}=fixture(t)
  const old=create(1);create(1)
  assert.equal(store().list().length,1)
  for(let i=2;i<=23;i++)create(i,{route:i%2?'/demo':'/login'})
  const rows=store().list()
  assert.equal(rows.length,20);assert.equal(rows[0].round,'round-23');assert.equal(rows.at(-1).round,'round-4')
  assert.equal(store().get(old.ref),null);assert.equal(fs.existsSync(old.dir),false)
})

test('stale capture receipt cannot reuse an old snapshot',t=>{
  const {store,create}=fixture(t)
  const a=create(1)
  fs.writeFileSync(p.join(a.dir,'capture-status.json'),JSON.stringify({status:'before',at:new Date().toISOString()}))
  assert.equal(store().get(a.ref),null)
  assert.equal(store().list().length,0)
})
