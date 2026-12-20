import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import p from 'node:path'
import {createRequire} from 'node:module'
import {reviewProfileSource} from '../hooks/review-profile.js'
const read=new Function('require',reviewProfileSource+'return reviewProfile')(createRequire(import.meta.url))
function fixture(t){
 const dir=fs.mkdtempSync(p.join(os.tmpdir(),'diff-review-test-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(p.join(dir,'.claude'))
 return {dir,file:p.join(dir,'.claude/diff-review.json')}
}
test('default is off, existing environment opt-in still works',t=>{
 const {dir}=fixture(t)
 assert.equal(read(dir,{}).enabled,false)
 assert.equal(read(dir,{CLAUDE_DIFF_APPROVAL:'1'}).enabled,true)
})
test('loads only approved project keys and fingerprints the settings',t=>{
 const {dir,file}=fixture(t), env={}
 const set={version:1,enabled:true,url:'http://127.0.0.1:5173/login',frontend:'web',root:'web/src',entry:'web/src/main.js',html:'web/index.html',ready:'.login'}
 fs.writeFileSync(file,JSON.stringify(set))
 const a=read(dir,env)
 assert.equal(a.enabled,true)
 assert.equal(env.CLAUDE_DIFF_UI_FRONTEND_DIR,'web')
 assert.equal(env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY,'web/src/main.js')
 fs.writeFileSync(file,JSON.stringify({...set,ready:'.other'}))
 assert.notEqual(read(dir,{}).revision,a.revision)
})
test('blocks external URLs, unsafe paths, unknown settings and symlink configs',t=>{
 const {dir,file}=fixture(t)
 for(const extra of [{url:'https://example.org'},{entry:'web/../other.js'},{run:'script'},{url:'http://user:pass@localhost'}]){
   fs.writeFileSync(file,JSON.stringify({version:1,enabled:true,...extra}))
   assert.throws(()=>read(dir,{}))
 }
 fs.unlinkSync(file);fs.symlinkSync('/dev/null',file)
 assert.throws(()=>read(dir,{}))
})
test('explicit disabled configuration overrides inherited opt-in',t=>{
 const {dir,file}=fixture(t)
 fs.writeFileSync(file,'{"version":1,"enabled":false}')
 assert.equal(read(dir,{CLAUDE_DIFF_APPROVAL:'1'}).enabled,false)
})

test('infers a single Vite-style source entry and saved local route, with no project config',t=>{
 const {dir}=fixture(t), env={}
 fs.mkdirSync(p.join(dir,'web/src'),{recursive:true})
 fs.writeFileSync(p.join(dir,'web/index.html'),'<main id="app"></main><script type="module" src="/src/main.js"></script>')
 fs.writeFileSync(p.join(dir,'web/src/main.js'),'console.log(1)')
 fs.writeFileSync(p.join(dir,'.claude/component-diff.json'),JSON.stringify({pages:{'http://127.0.0.1:5173/login':[]}}))
 assert.equal(read(dir,env,true,'web/src/Login.vue').enabled,true)
 assert.equal(env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY,'web/src/main.js')
 assert.equal(env.CLAUDE_DIFF_UI_URL,'http://127.0.0.1:5173/login')
 assert.equal(env.CLAUDE_DIFF_UI_READY,'#app > *')
})

test('ambiguous source entry is code-only, not an arbitrary dev command',t=>{
 const {dir}=fixture(t), env={}
 fs.mkdirSync(p.join(dir,'src'))
 fs.writeFileSync(p.join(dir,'index.html'),'<script type="module" src="/src/a.js"></script><script type="module" src="/src/b.js"></script>')
 read(dir,env,true,'src/example.vue')
 assert.equal(env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY,undefined)
})
