import {originalViewerSource} from './original-viewer.js'
import {roundReviewSource} from './round-review.js'
import {reviewProfileSource} from './review-profile.js'
import {historySource} from './history-store.js'
import {nativeImagesSource} from './native-images.js'
import {playwrightRuntimeSource} from './playwright-runtime.js'
import {inspectFrontend} from './dev-server.js'
import { ruleBookSource } from './rule-store.js'
import { buildSourcePair, sourceSnapshot } from './source-build.js'
import { readScenarios } from './scenarios.js'
import { measureBoundary } from './boundary.js'
// Snapshot matching, identity and geometry in one browser turn. The generated worker
// injects the existing, trusted measureBoundary function into this function's body;
// no element, selector, or project content is evaluated as JavaScript.
function observeRoots(nodes,{ids,one,canvas},boundaryFor) {
  const byId=new Map(), counts=new Map()
  for(const el of nodes){
    const id=one?ids[0]:el.getAttribute('data-diff-id')
    const pair=byId.get(id)
    if(pair)pair.count++
    else byId.set(id,{count:1,el})
  }
  // Uniqueness remains scoped to the light document, just as it is in the picker.
  const unique=(attr,value)=>{
    let index=counts.get(attr)
    if(!index){
      index=new Map()
      for(const e of document.querySelectorAll('['+attr+']')){
        const v=e.getAttribute(attr);index.set(v,(index.get(v)||0)+1)
      }
      counts.set(attr,index)
    }
    return index.get(value)===1
  }
  return ids.map(id=>{
    const selected=byId.get(id)
    if(selected?.count!==1)return {count:selected?.count||0}
    const el=selected.el
    const info={
      tag:el.localName, role:el.getAttribute('role')||'',
      key:(()=>{
        const root=el.getRootNode()
        for(const k of ['data-diff-id','data-testid','data-test','data-qa','id']){
          const v=el.getAttribute(k)
          if(!v||root!==document)continue
          if(unique(k,v))return k+'='+v
        }
        return ''
      })(),
      aria:(el.getAttribute('aria-label')||'').slice(0,120),
      scope:(()=>{
        const getParent=n=>n.assignedSlot||n.parentElement||n.getRootNode()?.host
        const trail=[]
        for(let n=getParent(el),i=0;n&&i<8&&trail.length<3;n=getParent(n),i++){
          const stable=['data-diff-id','data-testid','data-test','data-qa','id','aria-label'].map(k=>[k,n.getAttribute(k)]).find(([,v])=>v)
          if(stable)trail.push([n.localName,stable[0],stable[1].slice(0,120)])
        }
        return trail
      })(),
      text:(el.innerText||'').replace(/\s+/g,' ').trim().slice(0,300),
      disabled:el.matches(':disabled,[aria-disabled=true]'),
    }
    return {count:1,info,boundary:boundaryFor(el,canvas)}
  })
}
export function captureUI() {
  const fs = require('node:fs'), p = require('node:path'), os = require('node:os')
  const { createHash } = require('node:crypto')
  const { spawnSync } = require('node:child_process')
  const [op, cwd, sid, round, arg, detected] = process.argv.slice(1)
  const binding=detected?JSON.parse(detected):null
  const profileOp=['proposal','boundary-probe','check-approval','scenes'].includes(op)
  let config={scenarios:[],revision:null}, scenario=null, profile=null
  if(profileOp){
    try{
      profile=reviewProfile(cwd,process.env,false,JSON.parse(arg||'{}').file,binding?.url)
      config=readScenarios(cwd)
      if(op==='scenes'){process.stdout.write(JSON.stringify({revision:config.revision,scenarios:config.scenarios.map(({id,label,width,height})=>({id,label,width,height}))}));return}
      const req=JSON.parse(arg)
      if(Object.hasOwn(req,'scenarioRevision')&&req.scenarioRevision!==config.revision) throw Error('场景配置已变化，请重新发起提案')
      scenario=req.scenario!==undefined&&req.scenario!==null?config.scenarios.find(x=>x.id===req.scenario):config.scenarios[0]||null
      if(req.scenario!=null&&!scenario)throw Error('指定的审阅场景不存在')
    }catch(e){process.stdout.write(JSON.stringify({error:e.message,ok:false}));return}
  }
  const view=scenario?[scenario.width,scenario.height]:[Number(process.env.CLAUDE_DIFF_UI_WIDTH||1160),Number(process.env.CLAUDE_DIFF_UI_HEIGHT||720)]
  if(!view.every(v=>Number.isInteger(v)&&v>=280&&v<=1600)) throw Error('视口宽高必须为 280–1600')
  const viewport={width:view[0],height:view[1]}
  const sha = x => createHash('sha256').update(x).digest('hex')
  const answer = x => process.stdout.write(JSON.stringify(x))
  const label = s => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0,100)
  const base = profile?.url || binding?.url || process.env.CLAUDE_DIFF_UI_URL
  const input=['history','overview','detail','open-original'].includes(op)?JSON.parse(arg):null
  const review=['before','after','verify-round'].includes(op)&&arg?JSON.parse(arg):null
  const target=review?.target
  if(target!=null&&!/^picked-[a-f0-9]{14}$/.test(target))throw Error('组件验收缺少已点选的规则 ID')
  const offline=op==='history-list'||(input?.ref&&['history','overview','detail','open-original'].includes(op))
  if (!base&&!offline) { answer({ enabled:false }); return }
  const routeKey = value => {
    const u=new URL(value)
    if(!/^#!?\//.test(u.hash))u.hash=''
    return u
  }
  const url=base&&!offline?routeKey(base):null, documentURL=url?new URL(url):null
  if(documentURL)documentURL.hash=''
  if (url&&(!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      !['http:', 'https:'].includes(url.protocol) || url.username || url.password)) {
    answer({enabled:true, error:'组件观察仅支持显式配置的本地网页'}); return
  }
  const cfg = process.env.CLAUDE_CONFIG_DIR || p.join(os.homedir(), '.claude')
  const root = url?p.join(cfg, 'diff-component', sha(cwd + '\0' + sid + '\0' + url.href+(binding?'\0'+(binding.listener||binding.marker||'temporary'):''))):null
  const key = sha(round), dir = root?p.join(root,key):null
  const latest=root&&p.join(root,'latest.json'), receipt=dir&&p.join(dir,'capture-status.json'), activeCapture=root&&p.join(root,'active-capture.json')
  const now=()=>new Date().toISOString()
  let lease=null
  const mkdir = x => fs.mkdirSync(x,{recursive:true,mode:0o700})
  const read = (x, fallback=null) => { try { return JSON.parse(fs.readFileSync(x,'utf8')) } catch(e) { if(e.code==='ENOENT') return fallback; throw e } }
  const save = (x,o) => {const tmp=x+'.tmp-'+process.pid; fs.writeFileSync(tmp,JSON.stringify(o),{mode:0o600});fs.renameSync(tmp,x)}
  const bad = msg => ({enabled:true,error:label(msg),rows:[]})
  const archive=makeHistoryStore({fs,p,sha,cfg,cwd,sid,save,read,mkdir})
  const routeLabel=url?label(url.pathname+(url.hash?('#'+url.hash.slice(1).split('?')[0]):'')):'/'
  const migrateLatest=last=>{
    if(root&&(last?.pageChanged||last?.rows?.length)&&/^[a-f\d]{64}$/.test(last?.key||'')&&read(p.join(root,last.key,'capture-status.json'))?.status==='complete')archive.retain(root,last,routeLabel)
  }
  const native = ['proposal','overview','detail'].includes(op)&&supportsNativeImages()
  function savedRules() {
    const explicitly=!!process.env.CLAUDE_DIFF_UI_RULES
    const setting=process.env.CLAUDE_DIFF_UI_RULES||'.claude/component-diff.json'
    const project=fs.realpathSync(cwd)
    const target=p.resolve(project,setting)
    if(!target.startsWith(project+p.sep))throw Error('组件规则只能取当前项目内的普通小文件')
    let info
    try{info=fs.lstatSync(target)}
    catch(e){if(e.code==='ENOENT'&&!explicitly)return null;throw e}
    const ruleFile=fs.realpathSync(target)
    if(ruleFile!==target||!info.isFile()||info.size>65536)throw Error('组件规则只能取当前项目内的普通小文件')
    const fd=fs.openSync(ruleFile,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
    let saved
    try{
      const open=fs.fstatSync(fd)
      if(!open.isFile()||open.size>65536)throw Error('组件规则超出 64 KiB 或不是普通文件')
      const bytes=Buffer.alloc(open.size+1);let n=0
      while(n<bytes.length){const got=fs.readSync(fd,bytes,n,bytes.length-n,null);if(!got)break;n+=got}
      const end=fs.fstatSync(fd)
      if(n!==open.size||end.mtimeMs!==open.mtimeMs||end.ctimeMs!==open.ctimeMs)throw Error('组件规则在采集期间发生变化，请重新打开')
      saved=parseRuleBook(bytes.subarray(0,n))
    }finally{fs.closeSync(fd)}
    const entries=saved.pages[url.href]
    if(!explicitly&&!Object.hasOwn(saved.pages,url.href))return null
    if(!Array.isArray(entries)||!entries.length||entries.length>24) throw Error('该页面还没有有效的点选规则')
    if(entries.some(r=>!r||!/^picked-[a-f\d]{14}$/.test(r.id)||typeof r.selector!=='string'||!r.selector||r.selector.length>230||!/^[a-z][a-z\d-]*$/.test(r.tag)||typeof r.label!=='string') || new Set(entries.map(r=>r.id)).size!==entries.length) throw Error('组件规则格式或 ID 不正确')
    return entries
  }
  function visualStamp(asset=false) {
    const hash=createHash('sha256')
    if(profileOp) {
      const current=readScenarios(cwd)
      if(current.revision!==config.revision)throw Error('审阅场景配置发生变化，请重新发起提案')
      hash.update(JSON.stringify([current.revision,scenario?.id??null,profile?.revision??null]))
    }
    hash.update(JSON.stringify({route:url.href,viewport,rules:savedRules(),ready:process.env.CLAUDE_DIFF_UI_READY||'',click:process.env.CLAUDE_DIFF_UI_CLICK||'',steps:process.env.CLAUDE_DIFF_UI_STEPS||'',compilerEntry:process.env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY||'',mount:process.env.CLAUDE_DIFF_APPROVAL_SOURCE_MOUNT||''}))
    if(asset){
      const a=loadAssets(process.env.CLAUDE_DIFF_APPROVAL_STATIC_ROOT)
      hash.update(JSON.stringify([a.entry,a.repoPrefix]))
      for(const [key,file] of [...a.content].sort(([a],[b])=>a.localeCompare(b))){
        hash.update(JSON.stringify([key,file.bytes.length]));hash.update(file.bytes)
      }
    }
    return hash.digest('hex')
  }
  function loadAssets(rootSetting) {
    const project=fs.realpathSync(cwd), assetRoot=fs.realpathSync(p.resolve(project,rootSetting))
    if(!assetRoot.startsWith(project+p.sep)) throw Error('静态构建目录必须是项目内独立子目录')
    const content=new Map()
    let total=0
    const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.ico':'image/x-icon'}
    function walk(folder,depth=0) {
      if(depth>8)throw Error('静态构建目录过深')
      for(const e of fs.readdirSync(folder,{withFileTypes:true})){
        if(e.name.startsWith('.')||/(secret|token|credential|node_modules|config)/i.test(e.name)||e.isSymbolicLink())continue
        const f=p.join(folder,e.name)
        if(e.isDirectory()){walk(f,depth+1);continue}
        const type=mime[p.extname(e.name).toLowerCase()]
        if(!e.isFile()||!type||fs.realpathSync(f)!==f)continue
        const fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
        try {
          const size=fs.fstatSync(fd).size
          if(size>3_000_000||total+size>14_000_000||content.size>=180)throw Error('静态资源超过取证上限')
          const bytes=fs.readFileSync(fd)
          if(bytes.length!==size)throw Error('采集期间静态文件改变')
          total+=size
          content.set('/'+p.relative(assetRoot,f).split(p.sep).join('/'),{type,bytes})
        }finally{fs.closeSync(fd)}
      }
    }
    walk(assetRoot)
    const entry='/'+(process.env.CLAUDE_DIFF_UI_ENTRY||'index.html').replace(/^\/+/, '')
    if(!content.has(entry)||!entry.endsWith('.html'))throw Error('找不到静态站点入口 HTML')
    return {content,entry,repoPrefix:p.relative(project,assetRoot).split(p.sep).join('/')+'/'}
  }
  let previewChromium
  async function openPreviewBrowser(){
    // Keep the logical project and rule store unchanged in a monorepo. Only the
    // browser dependency resolver follows the explicitly selected frontend directory.
    const project=fs.realpathSync(cwd)
    let target=project
    const front=process.env.CLAUDE_DIFF_UI_FRONTEND_DIR||binding?.front
    if(front){
      target=fs.realpathSync(p.resolve(project,front))
      if((target!==project&&!target.startsWith(project+p.sep))||!fs.statSync(target).isDirectory())throw Error('前端依赖目录须位于当前项目内')
    }
    const chromium=previewChromium??=makePlaywrightRuntime(project,target)
    const executablePath=process.env.CLAUDE_DIFF_UI_CHROMIUM
    return chromium.launch({headless:true,...(executablePath?{executablePath}:{}),timeout:7000})
  }
  async function pageCapture(folder,phase,stagedHtml=null,assets=null,shared=null,checks=null) {
    if(scenario?.steps?.length&&!assets)throw Error('此场景需要执行页面交互；纯 HTML 预览不支持回放')
    if(binding&&stagedHtml===null&&!assets){
      if(binding.temporary)throw Error('点选器临时启动的服务已关闭。请手动启动项目，然后重新点选以确认服务。')
      const live=await inspectFrontend(url.href,{marker:binding.marker,probeMs:1200})
      if(live.kind!=='ready'||(!binding.marker&&!binding.listener)||(binding.listener&&live.listener!==binding.listener))
        throw Error('自动识别的前端已关闭或服务身份变动，请重新点选核对；没有使用旧截图。')
    }
    const browser=shared||await openPreviewBrowser()
    let context
    try {
      context = await browser.newContext({viewport, deviceScaleFactor:1,
        reducedMotion:'reduce',colorScheme:'light',locale:'en-US',timezoneId:'UTC', serviceWorkers:'block',acceptDownloads:false})
      let ignoredResource=false
      await context.route('**/*',route=>{
        const req=route.request()
        if(assets) {
          const u=new URL(req.url())
          if(u.origin!==url.origin||!['GET','HEAD'].includes(req.method())){if(['stylesheet','script','font','image','media'].includes(req.resourceType()))ignoredResource=true;return route.abort()}
          if(req.isNavigationRequest()&&req.url()!==documentURL.href) return route.abort()
          let key=req.isNavigationRequest()?assets.entry:decodeURIComponent(u.pathname)
          const file=assets.content.get(key)
          if(!file){if(req.resourceType()!=='other')ignoredResource=true;return route.abort()}
          const policy="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; connect-src 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'"
          return route.fulfill({status:200,contentType:file.type,headers:{'content-security-policy':policy,'x-content-type-options':'nosniff'},body:file.bytes})
        }
        if(stagedHtml!==null) return req.isNavigationRequest()&&req.url()===documentURL.href
          ?route.fulfill({status:200,contentType:'text/html; charset=utf-8',headers:{'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"},body:stagedHtml}):route.abort()
        return new URL(req.url()).origin===url.origin && ['GET','HEAD'].includes(req.method())
          ? route.continue() : route.abort()
      })
      await context.routeWebSocket('**/*',ws=>ws.close())
      const page = await context.newPage()
      if(assets)page.on('requestfailed',r=>{if(['stylesheet','script','font','image','media'].includes(r.resourceType()))ignoredResource=true})
      let response
      try{response=await page.goto(url.href,{waitUntil:'load',timeout:6500})}catch(e){
        if(stagedHtml===null&&!assets&&/ERR_CONNECTION_REFUSED|ECONNREFUSED/i.test(e.message))throw Error('项目地址拒绝连接。若开发服务由点选器临时启动，选完会关闭；请在项目终端手动运行开发命令并保持运行，再在下一轮重新采集。')
        throw e
      }
      if(!response?.ok() || new URL(page.url()).origin!==url.origin) throw Error('页面未成功加载，未生成组件差异')
      const saved=savedRules(), chosen=target?saved?.filter(s=>s.id===target):saved
      if(target&&chosen?.length!==1)throw Error('本轮点选的组件已失效，请重新点选')
      if(assets||!chosen||process.env.CLAUDE_DIFF_UI_READY) {
        const ready=process.env.CLAUDE_DIFF_UI_READY||'[data-diff-ready]'
        await page.locator(ready).first().waitFor({state:'attached',timeout:5000})
      }
      // Existing pages may append their saved targets in a later JS turn, even
      // after the HTTP document itself has loaded. Wait only in the live capture.
      if(chosen&&stagedHtml===null&&!assets)await Promise.all(chosen.map(r=>page.locator(r.selector).first().waitFor({state:'attached',timeout:1800}).catch(()=>{})))
      if(assets) {
        const spec=process.env.CLAUDE_DIFF_UI_STEPS
        const steps=scenario?(scenario.steps??[]):spec?JSON.parse(spec):process.env.CLAUDE_DIFF_UI_CLICK?[{action:'click',selector:process.env.CLAUDE_DIFF_UI_CLICK}]:[]
        if(!Array.isArray(steps)||steps.length>8)throw Error('预览回放最多支持 8 个步骤')
        for(const row of steps){
          if(!row||typeof row.selector!=='string'||row.selector.length>225||!['click','fill','press'].includes(row.action))throw Error('回放步骤仅支持唯一选择器上的 click、fill、press')
          const step=page.locator(row.selector)
          if(await step.count()!==1) throw Error('回放点击目标不唯一')
          if(row.action==='click')await step.click({timeout:2200})
          if(row.action==='fill'){
            if(typeof row.text!=='string'||row.text.length>200)throw Error('回放文本上限 200 字符')
            await step.fill(row.text,{timeout:2200})
          }
          if(row.action==='press'){
            if(!['Enter','Escape','Tab','Space','ArrowDown','ArrowUp'].includes(row.key))throw Error('不支持该回放按键')
            await step.press(row.key,{timeout:2200})
          }
        }
      }
      if(scenario?.expect){
        try{await page.locator(scenario.expect).waitFor({state:'visible',timeout:2500})}
        catch{throw Error((phase==='before'?'原稿':'候选稿')+'未达到场景预期状态（须唯一可见）')}
      }
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      await page.evaluate(()=>Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,1200))]))
      const observed=routeKey(page.url())
      const observedDoc=new URL(observed);observedDoc.hash=''
      if(observed.href!==url.href&&(url.hash||!['#/','#!/'].includes(observed.hash)||observedDoc.href!==documentURL.href))
        throw Error('当前路由与已配置的组件观察地址不一致')
      if(checks){
        const rule=chosen?.[0]
        if(!rule)throw Error('验收仅支持已点选的完整组件')
        const region=page.locator(rule.selector)
        if(await region.count()!==1||!await region.isVisible()||await region.evaluate(el=>el.localName)!==rule.tag)throw Error('组件未能唯一定位，未通过验收')
        const verified=[]
        for(const [i,c] of normalizeChecks(checks).entries()){
          await page.mouse.move(0,0)
          const el=c.selector?region.locator(c.selector):region
          if(await el.count()!==1||!await el.isVisible())throw Error('验收 '+(i+1)+' 的目标不可见或不唯一')
          if(c.state==='hover'){
            await el.hover({timeout:1000})
            await page.waitForTimeout(320)
          }else await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
          let actual=''
          if(c.kind==='text')actual=(await el.innerText({timeout:1000})).replace(/\s+/g,' ').trim()
          if(c.kind==='css')actual=await el.evaluate((n,name)=>getComputedStyle(n).getPropertyValue(name).trim(),c.name,{timeout:1000})
          if(c.kind==='attribute')actual=(await el.getAttribute(c.name,{timeout:1000}))??''
          if(c.kind==='enabled')actual=String(await el.isEnabled({timeout:1000}))
          if(c.kind==='disabled')actual=String(await el.isDisabled({timeout:1000}))
          if(!(c.op==='contains'?actual.includes(c.expected):actual===c.expected))throw Error('验收 '+(i+1)+' 未通过：'+label(actual||'无值'))
          verified.push(actual)
        }
        await page.mouse.move(0,0)
        const stable=()=>region.screenshot({animations:'disabled',caret:'hide',timeout:2200})
        const first=sha(await stable());await page.waitForTimeout(120)
        if(first!==sha(await stable()))throw Error('目标画面尚未稳定，不触发弹图')
        if(await region.count()!==1)throw Error('组件重建后无法唯一定位，未通过验收')
      }
      const list = page.locator('[data-diff-id]')
      const allSpecs = chosen?[]:await list.evaluateAll(nodes=>nodes.map(el=>({
        id:el.getAttribute('data-diff-id'),
        label:el.getAttribute('data-diff-label') || el.getAttribute('aria-label') || el.getAttribute('data-diff-id'),
        parent:(()=>{for(let n=el.assignedSlot||el.parentElement||el.getRootNode()?.host;n;n=n.assignedSlot||n.parentElement||n.getRootNode()?.host){if(n.hasAttribute('data-diff-id'))return true}return false})(),
      })))
      const specs=chosen||allSpecs.filter(x=>!x.parent)
      const targets=[], earlyIssues=Object.create(null)
      if(chosen){
        const tested=await Promise.all(specs.map(s=>page.locator(s.selector).evaluateAll(els=>els.map(x=>x.localName))))
        for(const [index,spec] of specs.entries()){
          const tags=tested[index]
          if(tags.length>1||(tags.length===1&&tags[0]!==spec.tag)) earlyIssues[spec.id]='规则定位不唯一或根标签已变化，请重新点选'
          else if(tags.length===1) targets.push({id:spec.id,selector:spec.selector,label:label(spec.label||spec.selector)})
        }
        // Compare the complete outer component rather than rejecting the page
        // or reporting the same pixels twice. Keep both saved rules unchanged.
        const covered=await page.evaluate(targets=>{
          const nodes=targets.map(({selector})=>{try{return document.querySelector(selector)}catch{return null}})
          return nodes.flatMap((node,i)=>{
            if(!node)return []
            const j=nodes.findIndex((other,k)=>k!==i&&other&&(other===node?k<i:other.contains(node)))
            return j<0?[]:[[targets[i].id,targets[j].label]]
          })
        },targets)
        for(const [id,parent] of covered)earlyIssues[id]='子选区已包含在「'+parent+'」内，按完整父组件展示'
      }
      if (specs.length>24) throw Error('单页最多跟踪 24 个组件')
      if (specs.some(x=>!/^[\w.-]{1,70}$/.test(x.id))) throw Error('组件 ID 必须是非空的字母、数字、点、横线或下划线')
      if (!chosen&&new Set(allSpecs.map(x=>x.id)).size!==allSpecs.length) throw Error('出现重复的组件 ID；已停止，防止错配')
      const map=Object.create(null), uncertain=Object.assign(Object.create(null),earlyIssues), identities=Object.create(null)
      await page.evaluate(()=>new Promise(resolve=>{
        window.scrollTo({top:0,left:0,behavior:'instant'})
        requestAnimationFrame(()=>requestAnimationFrame(resolve))
      }))
      const size=await page.evaluate(()=>({width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight}))
      const whole = size.width<=1600 && size.height<=3200
      const canvas=whole?{width:Math.max(size.width,viewport.width),height:Math.max(size.height,viewport.height)}:viewport
      const pageFile=p.join(folder,phase+'-page.png')
      const pageBytes=await page.screenshot({fullPage:whole,animations:'disabled',caret:'hide',timeout:5000,type:'png'})
      if(pageBytes.length>3_500_000) throw Error('整页截图超出大小上限')
      fs.writeFileSync(pageFile,pageBytes,{mode:0o600})
      const tasks=[]
      const available=specs.filter(spec=>!uncertain[spec.id])
      // Keep Playwright's matching semantics, including open shadow roots and
      // complex selectors, when the user picked targets. At most 24 per page.
      const observations=!available.length?[]:chosen
        ?await Promise.all(available.map(spec=>page.locator(spec.selector)
          .evaluateAll(inspectRoots,{ids:[spec.id],one:true,canvas}).then(rows=>rows[0])))
        :await list.evaluateAll(inspectRoots,{ids:available.map(s=>s.id),one:false,canvas})
      for(const [i,spec] of available.entries()){
        const {count:n,info,boundary}=observations[i]
        if(n===0){
          if(chosen)uncertain[spec.id]='找不到已保存的规则；未认定为删除'
          continue
        }
        if(n!==1){uncertain[spec.id]='组件定位不唯一';continue}
        if(chosen&&info.tag!==spec.tag){uncertain[spec.id]='规则定位不唯一或根标签已变化，请重新点选';continue}
        // Explicit identity may survive an element/tag refactor. Unkeyed semantic rows may not.
        identities[spec.id]=info.key?'key:'+info.key:'semantic:'+JSON.stringify([info.tag,info.role,info.aria,info.scope])
        if(boundary.status!=='visible'||!boundary.withinCrop){
          uncertain[spec.id]=boundary.reason||'组件边界超出截图上限'
          continue
        }
        const {rect,fragments,flags,portalCount}=boundary
        if(chosen&&!info.key&&!info.aria)flags.push('按页面定位规则配对；页面结构变化后可重新点选')
        const file=phase+'-'+sha(spec.id)+'.png'
        tasks.push({file,rect,fragments})
        const semantic={text:info.text,aria:info.aria,disabled:info.disabled}
        map[spec.id]={label:label(spec.label),text:label(semantic.text),semantic,file,rect,fragments,flags,portalCount}
      }
      if(tasks.length) {
        const crop=String.raw`
import sys,json,os
from PIL import Image
Image.MAX_IMAGE_PIXELS=8000000
src=Image.open(sys.argv[1]).convert('RGB')
for t in json.loads(sys.argv[3]):
 x,y,w,h=t['rect']
 if t['fragments']==[t['rect']]:
  out=src.crop((x,y,x+w,y+h))
 else:
  out=Image.new('RGB',(w,h),'#eef2f7')
  for left,top,ww,hh in t['fragments']:
   frag=src.crop((left,top,left+ww,top+hh))
   out.paste(frag,(left-x,top-y))
 out.save(os.path.join(sys.argv[2],t['file']),format='PNG')
`
        const cropped=spawnSync('python3',['-c',crop,pageFile,folder,JSON.stringify(tasks)],{timeout:6500,encoding:'utf8'})
        if(cropped.status!==0) throw Error('无法从同一张页面截图裁切组件')
      }
      for(const [id,row] of Object.entries(map)){
        const bytes=fs.readFileSync(p.join(folder,row.file))
        if(bytes.length>1_400_000){uncertain[id]='组件截图超过大小上限';delete map[id];continue}
        row.hash=sha(bytes)
      }
      // Rendering HTML strings intentionally disables scripts/stylesheets and external assets.
      // A successful screenshot of that shell is not evidence of the real SPA.
      const blockedHtml=stagedHtml!==null&&await page.evaluate(()=>Array.from(document.querySelectorAll('script,link[rel~="stylesheet"],img[src],img[srcset],iframe,canvas,video,object,embed,style,[style]')).some(el=>{
        const tag=el.localName
        if(tag==='script')return !['application/ld+json','application/json','importmap'].includes((el.getAttribute('type')||'').toLowerCase())
        if(tag==='style'||el.hasAttribute('style')&&!['img','link','iframe','canvas','video','object','embed'].includes(tag))return /@import|url\(\s*['"]?(?!data:|#)[^'")\s]/i.test(tag==='style'?el.textContent:el.getAttribute('style'))
        if(tag==='img')return el.hasAttribute('srcset')||!/^data:/i.test(el.getAttribute('src')||'')
        return true
      }))
      return {selected:chosen?.map(spec=>spec.id)||[],incomplete:!!blockedHtml||ignoredResource,components:map,pageHash:sha(pageBytes),whole,uncertain,identities,viewport,rulesHash:sha(JSON.stringify({chosen,viewport,observed:observed.href}))}
    } finally {if(context)await context.close().catch(()=>{});if(!shared)await browser.close()}
  }
  function comparePixels(folder,a,b){
    const candidates=[]
    if(a.pageHash!==b.pageHash)candidates.push(['page','before-page.png','after-page.png'])
    for(const [id,first] of Object.entries(a.components)){
      const last=b.components[id]
      if(last&&first.hash!==last.hash)candidates.push(['component:'+id,first.file,last.file])
    }
    if(!candidates.length)return {}
    // Independent Chromium contexts can round a handful of antialiased
    // corners by one RGB step. Keep raw PNGs, only suppress that small signal.
    const code=String.raw`
from PIL import Image,ImageChops
import os,sys,json
Image.MAX_IMAGE_PIXELS=8000000
def load(name):
 with Image.open(os.path.join(sys.argv[1],name),formats=["PNG"]) as f:return f.convert("RGB")
out={}
for key,before,after in json.loads(sys.argv[2]):
 a,b=load(before),load(after)
 if a.size!=b.size:continue
 d=ImageChops.difference(a,b)
 maximum=max(h for l,h in d.getextrema())
 if maximum>1:continue
 bounds=d.getbbox()
 if bounds:
  r,g,b=d.crop(bounds).split()
  # Count nonzero RGB pixels in Pillow's native histogram; do not walk a
  # potentially full-page bounding box in the Python interpreter.
  n=r.width*r.height-ImageChops.lighter(ImageChops.lighter(r,g),b).histogram()[0]
 else:n=0
 if n<=max(2,min(32,a.width*a.height//1024)):
  out[key]={"pixels":n,"maxChannelDelta":maximum,"bounds":bounds}
print(json.dumps(out))
`
    const r=spawnSync('python3',['-c',code,folder,JSON.stringify(candidates)],{timeout:3000,maxBuffer:32768,encoding:'utf8'})
    if(r.status!==0)return {}
    try{return JSON.parse(r.stdout)}catch{return {}}
  }
  const status=(first,last,numericalJitter)=> {
    if(!first) return {kind:'新增',note:'之前不可见，之后可见'}
    if(!last) return {kind:'移除',note:'之前可见，之后不可见'}
    const copy=first.text!==last.text, pixels=first.hash!==last.hash&&!numericalJitter
    if(copy) return {kind:'文案变更',note:label(first.text)+' → '+label(last.text)}
    const moved=first.rect[0]!==last.rect[0]||first.rect[1]!==last.rect[1]
    if(pixels&&moved) return {kind:'布局移动＋画面差异',note:'同一组件位置变化，采样画面也不同'}
    if(pixels) return {kind:'区域画面变化',note:'该区域像素不同，可能来自组件自身或外部遮挡/样式，不作因果归属'}
    if(JSON.stringify(first.semantic)!==JSON.stringify(last.semantic)) return {kind:'状态变更',note:'可访问性标签或禁用状态变化'}
    if(moved) return {kind:'布局移动',note:'组件像素相同，在页面中的位置变了'}
    return null
  }
  function comparison(a,b,folder) {
    const valid=[], uncertain=[], jitter=comparePixels(folder,a,b)
    for(const id of new Set([...Object.keys(a.components),...Object.keys(b.components),...Object.keys(a.uncertain||{}),...Object.keys(b.uncertain||{})])){
      const x=a.components[id], y=b.components[id], identityChanged=a.identities?.[id]&&b.identities?.[id]&&a.identities[id]!==b.identities[id]
      const reason=a.uncertain?.[id]||b.uncertain?.[id]||(identityChanged?'节点身份或稳定父区域发生变化，需重新点选':'')
      if(reason){uncertain.push({id,label:y?.label||x?.label||id,reason});continue}
      const detail=status(x,y,jitter['component:'+id])
      if(detail) valid.push({id,...detail,label:y?.label||x?.label,before:x,after:y})
    }
    return {valid,uncertain,jitter,pageChanged:a.pageHash!==b.pageHash&&!jitter.page}
  }
  // Only the two isolated, immutable proposal versions may capture in
  // parallel. Live before/after snapshots must still straddle the actual edit.
  async function proposalPair(folder,browser,beforeHtml,afterHtml,beforeAssets=null,afterAssets=null){
    const before=()=>pageCapture(folder,'before',beforeHtml,beforeAssets,browser)
    const after=()=>pageCapture(folder,'after',afterHtml,afterAssets,browser)
    if(process.env.CLAUDE_DIFF_UI_PARALLEL_CAPTURE!=='1')return [await before(),await after()]
    const [a,b]=await Promise.allSettled([before(),after()])
    // Both contexts have closed before the pack is discarded or the browser is stopped.
    if(a.status!=='fulfilled')throw a.reason
    if(b.status!=='fulfilled')throw b.reason
    return [a.value,b.value]
  }
  async function main() {
    if(op==='check-approval'){
      const checks=JSON.parse(arg)
      const sameVisual=visualStamp(checks.asset)===checks.visualStamp
      const sameSource=!checks.sourceStamp||sourceSnapshot(cwd).stamp===checks.sourceStamp
      answer({ok:sameVisual&&sameSource});return
    }
    if(op==='proposal'||op==='boundary-probe'){
      const input=JSON.parse(arg)
      const stamp=visualStamp(input.asset&&!input.source)
      const folder=fs.mkdtempSync(p.join(os.tmpdir(),'cc-ui-proposal-'))
      let browser
      try {
        let a,b,buildStats=null
        const assetSetting=process.env.CLAUDE_DIFF_APPROVAL_STATIC_ROOT
        if(input.source) {
          const prepared=await buildSourcePair(cwd,input)
          buildStats=prepared.build
          browser=await openPreviewBrowser()
          ;[a,b]=await proposalPair(folder,browser,null,null,prepared.baseline,prepared.candidate)
        }else if(input.asset&&assetSetting) {
          const base=loadAssets(assetSetting)
          if(!input.file?.startsWith(base.repoPrefix))throw Error('本次改动不在显式静态构建目录')
          const key='/'+input.file.slice(base.repoPrefix.length)
          const existing=base.content.get(key)
          if(!existing||!key.endsWith('.css')||!existing.bytes.equals(Buffer.from(input.before)))throw Error('只对静态构建目录中可核实的 CSS 编辑做应用前渲染')
          const candidate={...base,content:new Map(base.content)}
          candidate.content.set(key,{type:existing.type,bytes:Buffer.from(input.after)})
          browser=await openPreviewBrowser()
          ;[a,b]=await proposalPair(folder,browser,null,null,base,candidate)
        }else{
          browser=await openPreviewBrowser()
          ;[a,b]=await proposalPair(folder,browser,input.before,input.after)
        }
        await browser.close()
        browser=null
        if(a.rulesHash!==b.rulesHash) throw Error('前后路由或定位规则不一致，无法生成可靠的视觉审批')
        if(visualStamp(input.asset&&!input.source)!==stamp)throw Error('预览期间组件规则、回放配置或静态资源发生变化')
        const {valid,uncertain,jitter,pageChanged}=comparison(a,b,folder), hits=valid.map(r=>r.id)
        const unresolved=new Set(uncertain.map(r=>r.id))
        const unconfirmed=(a.selected||[]).filter(id=>unresolved.has(id)||!a.components[id]||!b.components[id]||!String(a.identities[id]).startsWith('key:')||a.identities[id]!==b.identities[id])
        const visualSource=input.source?'源码隔离构建':input.asset?'隔离静态构建':'隔离 HTML'
        // Whole-page evidence and component identity are separate. Keep uncertain
        // regions out of the crops and highlights; do not hide a verified whole page.
        const confirmed=valid.filter(x=>!unconfirmed.includes(x.id))
        for(const id of unconfirmed)if(!uncertain.some(x=>x.id===id))uncertain.push({id,label:a.components[id]?.label||b.components[id]?.label||id,reason:'未用稳定标记确认组件身份，不提供组件级审批'})
        const visualReason=a.incomplete||b.incomplete?'隔离预览没有还原页面依赖或动态内容。':null
        const sceneMeta={visualSource,visualEligible:!visualReason,visualReason,scenario:scenario?.id??null,scenarioRevision:config.revision,viewport,visualStamp:stamp}
        if(op==='boundary-probe'){answer({...sceneMeta,before:a,after:b,changed:valid.map(({id,kind})=>({id,kind})),pageChanged,jitter,uncertain,buildStats});return}
        if(visualReason){answer({...sceneMeta,uncertain,buildStats,choices:[],error:visualSource+'：'+visualReason+'本次仅可审阅代码；请检查点选标记、构建入口或场景。'});return}
        const pair=(code,args)=>{
          const r=spawnSync('python3',['-c',code,...args],{timeout:4500,maxBuffer:2**19,encoding:'utf8'})
          if(r.status!==0) throw Error('could not assemble preview')
          const x=JSON.parse(r.stdout);return {png:x.png,dimensions:x.dimensions}
        }
        const boxes=confirmed.flatMap(({before,after,kind},i)=>Array.from({length:Math.max(before?.fragments?.length||0,after?.fragments?.length||0)},(_,j)=>({before:before?.fragments?.[j],after:after?.fragments?.[j],kind,n:i+1,detached:j>0})))
        const page=pair(input.overviewRenderer,[p.join(folder,'before-page.png'),p.join(folder,'after-page.png'),JSON.stringify(boxes)])
        const f=x=>x?p.join(folder,x.file):'/dev/null'
        // One request-local, trusted Pillow helper. Jobs stay sequential so the
        // unchanged 720 kB budget still stops work before any later choice.
        // A failed/timed-out optional focus pair never makes visual proof eligible.
        const focusProgram=String.raw`
import sys,json,base64,io
from PIL import Image
Image.MAX_IMAGE_PIXELS=8000000
def load(p):
 if p=="/dev/null": return None
 with Image.open(p,formats=["PNG"]) as im:return im.convert("RGB")
def render(paths):
 pair=[load(p) for p in paths]; existing=[im for im in pair if im]
 w=max(im.width for im in existing); h=max(im.height for im in existing)
 scale=min(1,980/w,1300/h); w0=max(1,round(w*scale)); h0=max(1,round(h*scale))
 def frame(im):
  c=Image.new("RGB",(w0,h0),"#111827")
  if im:c.paste(im.resize((max(1,round(im.width*scale)),max(1,round(im.height*scale))),Image.Resampling.LANCZOS),(0,0))
  return c
 def png(img):
  buf=io.BytesIO(); img.save(buf,format="PNG"); return buf.getvalue()
 pair=list(map(frame,pair)); wh=(w0,h0)
 while True:
  raw=[png(im.resize(wh,Image.Resampling.LANCZOS)) if im.size!=wh else png(im) for im in pair]
  if max(map(len,raw))<=40000 or min(wh)<=48:break
  wh=tuple(max(1,x*4//5) for x in wh)
 return {k:dict(png=base64.b64encode(v).decode(),dimensions=wh) for k,v in zip(("before","after"),raw) if len(v)<=40000}
for request in sys.stdin:
 try:print(json.dumps(render(json.loads(request))),flush=True)
 except Exception:print("{}",flush=True)
`
        let focusWorker=null
        const releaseFocus=(w=focusWorker)=>{
          if(!w)return
          if(focusWorker===w)focusWorker=null
          w.lines.close();w.child.stdin.destroy()
          if(w.child.exitCode===null)w.child.kill('SIGKILL')
        }
        const focusPair=async(shot,before,after)=>{
          let w,timer
          try{
            if(!focusWorker){
              const child=require('node:child_process').spawn('python3',['-u','-c',focusProgram],{stdio:['pipe','pipe','ignore']})
              // Missing Python, broken pipes and truncated focus results are optional.
              child.on('error',()=>{});child.stdin.on('error',()=>{})
              const lines=require('node:readline').createInterface({input:child.stdout})
              focusWorker={child,lines,reader:lines[Symbol.asyncIterator]()}
            }
            w=focusWorker
            const next=w.reader.next()
            w.child.stdin.write(JSON.stringify([before,after])+'\n')
            const r=await Promise.race([next,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('focus timeout')),4000)})])
            if(r.done)throw Error('focus stopped')
            const z=JSON.parse(r.value)
            if(z.before&&z.after)shot.focus=z
          }catch{releaseFocus(w)}finally{clearTimeout(timer)}
        }
        try{
          await focusPair(page,p.join(folder,'before-page.png'),p.join(folder,'after-page.png'))
          const choices=[]
          let budget=JSON.stringify(page).length+JSON.stringify(uncertain).length+4000
          for(const {id,before,after,label} of confirmed.slice(0,4)){
            const choice={...pair(input.renderer,[f(before),f(after),'split','50','native']),id,name:label,flags:[...new Set([...(before?.flags||[]),...(after?.flags||[])])]}
            await focusPair(choice,f(before),f(after))
            const amount=JSON.stringify(choice).length
            if(budget+amount>720000) break
            budget+=amount; choices.push(choice)
          }
          answer({...sceneMeta,page,choices,changed:confirmed.length,whole:a.whole&&b.whole,uncertain,buildStats,native});return
        }finally{releaseFocus()}
      }finally{if(browser)await browser.close().catch(()=>{});fs.rmSync(folder,{recursive:true,force:true})}
    }
    if(op==='history-list'){answer({entries:archive.list()});return}
    if(op==='list'){
      const last=read(latest), state=read(receipt)
      migrateLatest(last)
      if(last?.key===key&&last.capturedAt&&state?.status==='complete'){answer({...last,history:false});return}
      answer({enabled:true,rows:[],error:state?.status==='failed'?state.error:undefined});return
    }
    if(op==='history'){
      const saved=archive.get(input.ref)
      if(!saved){answer(bad('该历史记录已失效或超出保留上限'));return}
      const {root:_root,dir:_dir,rootId:_rootId,...snapshot}=saved
      answer({...snapshot,history:true});return
    }
    function resolveSnapshot(){
      if(input.ref){
        const saved=archive.get(input.ref)
        return saved?.key===input.key&&saved.capturedAt===input.capturedAt?{result:saved,folder:saved.dir}:null
      }
      const result=read(latest)
      if(!result?.overview||result.key!==key||result.key!==(input.key||key)||result.capturedAt!==input.capturedAt||read(receipt)?.status!=='complete')return null
      return {result,folder:dir}
    }
    if(op==='discover-round'){
      const chosen=savedRules()
      const match=chosen?.length===1?chosen[0]:null
      answer(match?{componentId:match.id,componentLabel:label(match.label),direct:true}:{})
      return
    }
    if(op==='verify-round'){
      if(!target)throw Error('请先点选一个组件')
      const before=read(p.join(dir,'before.json'))
      if(!before?.components?.[target]||read(activeCapture)?.lease!==before.lease)throw Error('没有本轮目标组件的有效基线')
      const tmp=fs.mkdtempSync(p.join(os.tmpdir(),'cc-ui-round-'))
      try{
        const result=await pageCapture(tmp,'verify',null,null,null,review.checks)
        const c=result.components[target]
        if(!c||result.rulesHash!==before.rulesHash||result.identities[target]!==before.identities[target])throw Error('路线、规则或组件身份变了，请重新点选')
        answer({ok:true,hash:c.hash,rulesHash:result.rulesHash})
      }finally{fs.rmSync(tmp,{recursive:true,force:true})}
      return
    }
    if(op==='before'){
      mkdir(dir)
      const prior=read(latest), keep=prior?.key
      migrateLatest(prior)
      const archived=archive.keys(root)
      if(keep===key)fs.unlinkSync(latest)
      lease=key+'-'+require('node:crypto').randomUUID()
      save(activeCapture,{key,lease});save(receipt,{status:'before',at:now(),lease})
      for (const older of fs.readdirSync(root)) if(/^[a-f\d]{64}$/.test(older)&&older!==key&&older!==keep&&!archived.has(older)) fs.rmSync(p.join(root,older),{force:true,recursive:true})
      const before=await pageCapture(dir,'before')
      if(read(activeCapture)?.lease!==lease)throw Error('采集已被新轮次替换')
      save(p.join(dir,'before.json'),{...before,lease})
      answer({enabled:true,ready:!target||Boolean(before.components[target]),target})
      return
    }
    if(op==='after'){
      const before=read(p.join(dir,'before.json'))
      if(!before)throw Error('没有有效的改动前快照，本轮不显示历史图')
      lease=before.lease
      if(!lease||read(activeCapture)?.lease!==lease)throw Error('旧轮次采集已过期，未更新当前记录')
      const witnessed=review?.witness
      const after=await pageCapture(dir,'after',null,null,null,witnessed?review.checks:null), rows=[]
      if(witnessed&&(!target||after.components[target]?.hash!==witnessed.hash||after.rulesHash!==witnessed.rulesHash||after.identities[target]!==before.identities[target]))throw Error('交验后组件或规则变化，旧结果不弹图')
      if(before.rulesHash!==after.rulesHash) throw Error('本轮中途变更了组件规则，请在下一轮重新采集')
      const {valid,uncertain,pageChanged}=comparison(before,after,dir)
      for(const {id,label,kind,note,before:a,after:b} of valid){
        const flags=[...new Set([...(a?.flags||[]),...(b?.flags||[])])]
        rows.push({id,label,kind,note:[note,...flags].join('；'),before:a?.file||null,after:b?.file||null,beforeRect:a?.rect||null,afterRect:b?.rect||null,beforeFragments:a?.fragments,afterFragments:b?.fragments})
      }
      const result={enabled:true,key,round:label(round),capturedAt:now(),visualSource:'本地开发页实拍',rows,uncertain,pageChanged,whole:before.whole&&after.whole,overview:true,verified:Boolean(witnessed),target:target||null}
      if(read(activeCapture)?.lease!==lease)throw Error('采集期间轮次发生变化，未更新当前记录')
      save(receipt,{status:'complete',at:result.capturedAt,lease})
      if(pageChanged||rows.length)result.ref=archive.retain(root,result,routeLabel)
      save(latest,result)
      answer(result);return
    }
    if(op==='open-original'){
      const snapshot=resolveSnapshot()
      if(!snapshot){answer(bad('原图已轮换，请重新打开改动记录'));return}
      const {folder,result}=snapshot
      const row=input.id?result.rows.find(r=>r.id===input.id):null
      if(input.id&&!row){answer(bad('没有此组件的原图'));return}
      const files=row?[row.before,row.after].map(x=>/^(before|after)-[a-f\d]{64}\.png$/.test(x||'')?p.join(folder,x):null)
        :['before-page.png','after-page.png'].map(x=>p.join(folder,x))
      answer(await openOriginalComparison(files,{mode:input.mode,split:input.split}));
      return
    }
    if(op==='overview'){
      const snapshot=resolveSnapshot()
      if(!snapshot) {answer(bad('截图已轮换，请重新打开改动记录'));return}
      const {result,folder}=snapshot
      const boxes=result.rows.flatMap((r,i)=>Array.from({length:Math.max(r.beforeFragments?.length||1,r.afterFragments?.length||1)},(_,j)=>({before:r.beforeFragments?.[j]??(r.beforeFragments?null:r.beforeRect),after:r.afterFragments?.[j]??(r.afterFragments?null:r.afterRect),kind:r.kind,n:i+1,detached:j>0})))
      const files=['before-page.png','after-page.png'].map(f=>p.join(folder,f))
      const out=spawnSync('python3',['-c',String(input.renderer),...files,JSON.stringify(boxes),input.mode||'split',String(input.split??50),native?'rich':'rich-cells'],{timeout:6500,maxBuffer:2**19,encoding:'utf8'})
      if(out.status!==0){answer(bad('无法生成整页预览（检查 Python / Pillow 或截图尺寸）'));return}
      answer({...JSON.parse(out.stdout),native});return
    }
    if(op==='detail'){
      const snapshot=resolveSnapshot()
      if(!snapshot) {answer(bad('截图已轮换，请重新打开改动记录'));return}
      const {result,folder}=snapshot
      const row=result?.rows.find(x=>x.id===input.id)
      if(!row || !/^[a-f\d]{64}$/.test(result.key)) {answer(bad('组件已不在当前对比'));return}
      const files=[row.before,row.after].map(x=>/^(before|after)-[a-f\d]{64}\.png$/.test(x||'')?p.join(folder,x):'/dev/null')
      const mode=['stack','split','swipe'].includes(input.mode)?input.mode:'split'
      const out=spawnSync('python3',['-c',String(input.renderer),...files,mode,String(input.split??50),native?'native':'cells','rich','no-metrics'],{timeout:4000,maxBuffer:2**19,encoding:'utf8'})
      if(out.status!==0){answer(bad('组件预览需要 Python + Pillow'));return}
      answer(JSON.parse(out.stdout));return
    }
    answer(bad('未知组件操作'))
  }
  main().catch(e=>{
    const raw=e.message||'浏览器取证失败'
    const error=bad(/browserType\.launch|executable doesn.t exist/i.test(raw)?'无法启动 Chromium；请安装此 Playwright 版本的 Chromium，或检查 CLAUDE_DIFF_UI_CHROMIUM。':raw.split('\n')[0])
    if(op==='before'||op==='after')try{if(!lease||read(activeCapture)?.lease===lease){mkdir(dir);save(receipt,{status:'failed',at:now(),error:error.error,lease})}}catch{}
    answer(error)
  })
}
const inspectorSource='const inspectRoots=(nodes,args)=>{const measureBoundary='+measureBoundary.toString()+';return ('+observeRoots.toString()+')(nodes,args,measureBoundary)};'
export const componentCode = nativeImagesSource+historySource+reviewProfileSource+roundReviewSource+originalViewerSource+playwrightRuntimeSource+'const inspectFrontend='+inspectFrontend.toString()+';'+inspectorSource+ ruleBookSource+';const readScenarios = '+readScenarios.toString()+';const sourceSnapshot='+sourceSnapshot.toString()+';const buildSourcePair='+buildSourcePair.toString()+';(' + captureUI.toString() + ')()'
