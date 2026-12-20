import {playwrightRuntimeSource} from './playwright-runtime.js'
import {measureBoundary} from './boundary.js'
import {ruleBookSource,savePickedRule} from './rule-store.js'
function loopback(value){
  const url=new URL(value)
  if(!['http:','https:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password) throw Error('只支持明确指定的本机开发网页')
  if(!/^#!?\//.test(url.hash))url.hash=''
  return url
}
function overlay(binding,href,measure,existing=false) {
  const route=()=>{const u=new URL(location.href);if(!/^#!?\//.test(u.hash))u.hash='';return u.href}
  if(route()!==href) return
  function install() {
    const node=document.createElement('div')
    node.style.cssText='all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647'
    node.setAttribute('data-changes-picker','')
    const ui=node.attachShadow({mode:'open'})
    ui.innerHTML='<style>:host{all:initial} #panel{position:absolute;right:18px;top:18px;width:min(415px,calc(100vw - 36px));box-sizing:border-box;pointer-events:auto;background:#111d30;color:white;border:1px solid #566985;border-radius:14px;padding:16px;font:14px system-ui;box-shadow:0 8px 30px #09142550} b{font-size:16px} p{margin:10px 0;color:#cad5e4} button,input{font:inherit;border-radius:7px;border:1px solid #617597;padding:6px 10px} button{background:#1c304d;color:white;cursor:pointer} button:disabled{opacity:.35;cursor:default} #save{background:#087b61;color:white} input{max-width:140px} .buttons{display:flex;gap:6px;flex-wrap:wrap}.frame{position:absolute;pointer-events:none;border:3px solid #ec8122;background:#ffad3115;box-sizing:border-box;border-radius:4px;display:none}.hint{position:absolute;left:0;top:-27px;background:#b44b00;color:white;padding:3px 7px;border-radius:5px;font:13px system-ui;white-space:nowrap}</style><div class="frame"><span class="hint"></span></div><div id="panel"><b>Changes · 点选整体组件</b><p id="state">点击内容优先选整个组件；Alt+点击选当前元素。橙框是根，虚线是可确认的浮层。</p><div class="buttons"><button id="interact">操作页面</button><button id="up" disabled>扩大到父组件</button><button id="reload-picker">重新载入</button><button id="cancel-picker">取消</button><input id="label" aria-label="给组件命名" placeholder="组件名称"><button id="save" disabled>保存选择</button></div></div>'
    document.documentElement.append(node)
    const frame=ui.querySelector('.frame'), hint=ui.querySelector('.hint'), up=ui.querySelector('#up'), status=ui.querySelector('#state'), input=ui.querySelector('input'), save=ui.querySelector('#save')
    const panel=ui.querySelector('#panel')
    const dock=atBottom=>{panel.style.top=atBottom?'auto':'18px';panel.style.bottom=atBottom?'18px':'auto'}
    dock(innerWidth<620)
    let chosen=null, extra=[], selecting=true
    const handlers=new AbortController()
    const captured={capture:true,signal:handlers.signal}
    globalThis[binding+'Cleanup']=()=>{
      handlers.abort();if(raf)cancelAnimationFrame(raf);node.remove();delete globalThis[binding+'Cleanup']
    }
    ui.querySelector('#cancel-picker').addEventListener('click',e=>{if(e.isTrusted)globalThis[binding](JSON.stringify({cancel:true}))})
    const parent=el=>el.assignedSlot||el.parentElement||el.getRootNode()?.host
    const exactly=(selector,el)=>{
      if(selector.length>230)return false
      const m=document.querySelectorAll(selector)
      return m.length===1&&m[0]===el
    }
    const scopes='main,nav,header,footer,aside,form,article,section,dialog,ul,ol,table,tbody,[role="navigation"],[role="region"],[role="menu"],[role="tablist"],[role="listbox"],[role="dialog"],[role="grid"],[role="list"]'
    function localSelectors(el) {
      const tag=el?.localName, out=[]
      if(!tag||!/^[a-z][a-z\d-]*$/.test(tag)||['html','body'].includes(tag))return out
      if(el.id)out.push('#'+CSS.escape(el.id))
      for(const key of ['data-diff-id','data-testid','data-test','data-qa','aria-label']){
        const v=el.getAttribute(key)
        if(v&&/^[^"\\\r\n\t]{1,100}$/.test(v))out.push(tag+'['+key+'="'+v+'"]')
      }
      const role=el.getAttribute('role')
      if(role&&/^[a-z-]+$/.test(role)&&!['button','link','none','presentation'].includes(role))out.push(tag+'[role="'+role+'"]')
      for(const name of el.classList)out.push(tag+'.'+CSS.escape(name))
      if(el.matches(scopes))out.push(tag)
      return out
    }
    const candidate=el=>{
      if(!el?.isConnected)return null
      const local=localSelectors(el)
      if(!local.length)return null // A scoped selector still needs an element selector.
      for(const s of local)if(exactly(s,el))return s
      for(let a=parent(el),i=0;a&&i<6;a=parent(a),i++){
        const scope=localSelectors(a).find(s=>exactly(s,a))
        if(!scope)continue
        for(const q of local){const s=scope+' '+q;if(s.length<=225&&exactly(s,el))return s}
      }
      return null
    }
    function selectorFor(el){
      const stable=candidate(el)
      if(stable)return stable
      if(!el?.isConnected||el.getRootNode()!==document||!/^[a-z][a-z\d-]*$/.test(el.localName))return null
      let path=''
      for(let current=el;current;current=current.parentElement){
        const anchor=localSelectors(current).find(s=>exactly(s,current))
        if(anchor&&path&&exactly(anchor+' > '+path,el))return anchor+' > '+path
        const tag=current.localName
        const siblings=current.parentElement?[...current.parentElement.children].filter(n=>n.localName===tag):[current]
        const escaped=CSS.escape(tag)
        const part=siblings.length>1?escaped+':nth-of-type('+(siblings.indexOf(current)+1)+')':escaped
        path=path?part+' > '+path:part
        if(exactly(path,el))return path
        if(path.length>230)break
      }
      return null
    }
    const popup='[role="menu"],[role="listbox"],[role="dialog"],dialog,[role="tooltip"],[role="tree"]'
    const localRoot=el=>{
      const stack=[]
      for(let a=el;a&&!['body','html','main'].includes(a.localName);a=parent(a)) stack.push(a)
      const declared=stack.find(a=>a.hasAttribute('data-diff-id')&&candidate(a))
      if(declared)return declared
      const semantic=stack.filter(a=>a.matches(scopes))
      let n=semantic.findIndex(a=>candidate(a))
      // Keep the whole semantic component even when it needs a position rule.
      if(n<0&&semantic.length)n=0
      // An ordinary list is frequently just the body of a navigation component.
      // Do not let its <ul> crop the title, footer, or controls out of the diff.
      if(n>=0&&semantic[n].matches('ul:not([role]),ol:not([role]),[role="list"]')){
        const next=semantic.slice(n+1).find(a=>!a.matches('ul:not([role]),ol:not([role]),[role="list"]'))
        if(next&&next.matches('nav,[role="navigation"]'))return next
      }
      return semantic[n]||stack.find(a=>candidate(a))||el
    }
    const promote=el=>{
      for(let p=el;p&&!['body','html'].includes(p.localName);p=parent(p)){
        const marked=p.hasAttribute('data-diff-owner'), id=p.id, named=p.matches(popup)&&id
        if(!marked&&!named)continue
        const roots=new Set()
        let unclear=false
        if(marked){
          const key=p.getAttribute('data-diff-owner')
          const matches=key?[...document.querySelectorAll('[data-diff-id]')].filter(n=>n.getAttribute('data-diff-id')===key):[]
          if(matches.length===1)roots.add(matches[0]);else unclear=true
        }
        if(named){
          const owners=[...document.querySelectorAll('[aria-owns~='+CSS.escape(id)+'],[aria-controls~='+CSS.escape(id)+']')]
          if(!marked&&!owners.length)continue
          if(owners.length&&document.querySelectorAll('#'+CSS.escape(id)).length!==1)unclear=true
          for(const t of owners){
            // A control with only an id is not, by itself, an entire menu.
            const r=localRoot(t)
            if(r.matches(scopes)||r.hasAttribute('data-diff-id'))roots.add(r);else unclear=true
          }
        }
        const [r]=roots
        if(!unclear&&roots.size===1&&r!==p&&!p.contains(r)&&candidate(r))
          return {el:r,note:'已通过显式关联选中整个组件'}
        return {el:p,note:'无法唯一确定所属组件，仅选择当前浮层'}
      }
      return {el:localRoot(el)}
    }
    // Geometry is always measured live. Only the last coordinates written to
    // our isolated overlay are reused; never cache DOM ownership or page boxes.
    const painted=new WeakMap()
    function paintBox(element,[l,t,w,h]){
      const prev=painted.get(element)
      if(!prev||prev[0]!==l||prev[1]!==t||prev[2]!==w||prev[3]!==h){
        Object.assign(element.style,{left:l+'px',top:t+'px',width:w+'px',height:h+'px'})
        painted.set(element,[l,t,w,h])
      }
      if(element.style.display!=='block')element.style.display='block'
    }
    function trimExtra(n){while(extra.length>n)extra.pop().remove()}
    const draw=el=>{
      const b=measure(el,{width:innerWidth,height:innerHeight,viewportOnly:true})
      if(b.status!=='visible'){if(frame.style.display!=='none')frame.style.display='none';trimExtra(0);return b}
      const [l,t,w,h]=b.fragments[0]
      if(chosen) {
        const bottom=innerWidth<620
        dock(bottom)
        const x=panel.getBoundingClientRect()
        if(l+w>x.left&&l<x.right&&t+h>x.top&&t<x.bottom)dock(!bottom)
      }
      paintBox(frame,b.fragments[0])
      const label='<'+el.localName+'>'+ (el.getAttribute('aria-label')?' · '+el.getAttribute('aria-label'):'')
      if(hint.textContent!==label)hint.textContent=label
      for(let i=1;i<b.fragments.length;i++){
        let item=extra[i-1]
        if(!item){item=document.createElement('div');item.className='frame';item.style.borderStyle='dashed';ui.append(item);extra.push(item)}
        paintBox(item,b.fragments[i])
      }
      trimExtra(b.fragments.length-1)
      return b
    }
    const choose=(el,note)=>{
      chosen=el;const b=draw(el)
      const s=selectorFor(el)
      const identity=el.id||['data-diff-id','data-testid','data-test','data-qa','aria-label'].some(k=>el.hasAttribute(k))
      status.textContent=s?'已选中 '+s+(b.status==='visible'?' · '+b.fragments.length+' 个边界区域':' · '+b.reason)+(!identity?' · 自动定位':''):'无法生成定位路径，请尝试选取父组件。'
      if(note)status.textContent+=' · '+note
      if(!input.dataset.edited) input.value=el.getAttribute('aria-label')||el.localName
      up.disabled=!parent(el)||['body','html'].includes(parent(el).localName)
      save.disabled=!s
    }
    // An event burst cannot paint more than once per screen refresh. A trusted
    // click below always computes its own live target; it never uses hover state.
    let raf=0,hover=null
    function queuePaint(){
      if(raf)return
      raf=requestAnimationFrame(()=>{
        raf=0
        const hit=hover;hover=null
        if(!selecting)return
        if(chosen){if(!hit)draw(chosen);return}
        if(hit?.target.isConnected)draw(hit.alt?hit.target:promote(hit.target).el)
      })
    }
    addEventListener('pointermove',ev=>{
      if(!selecting||chosen)return
      const hit=ev.composedPath(),target=hit[0]
      if(hit.includes(node)||!(target instanceof Element)){hover=null;return}
      hover={target,alt:ev.altKey};queuePaint()
    },captured)
    addEventListener('click',ev=>{
      if(!selecting||!ev.isTrusted)return
      const hit=ev.composedPath(),target=hit[0]
      if(hit.includes(node)||!(target instanceof Element))return
      ev.preventDefault();ev.stopImmediatePropagation()
      if(raf){cancelAnimationFrame(raf);raf=0}hover=null
      input.dataset.edited=''
      const selection=ev.altKey?{el:target}:promote(target);choose(selection.el,selection.note)
    },captured)
    addEventListener('submit',ev=>{ev.preventDefault();ev.stopImmediatePropagation()},captured)
    input.addEventListener('input',()=>{input.dataset.edited='1'})
    const interact=ui.querySelector('#interact')
    interact.addEventListener('click',ev=>{
      if(!ev.isTrusted)return
      selecting=!selecting
      interact.textContent=selecting?'操作页面':'锁定点选'
      if(selecting){status.textContent='已恢复点选。重新选取当前状态下的完整组件。';window.focus()}
      else {chosen=null;hover=null;frame.style.display='none';trimExtra(0);up.disabled=true;save.disabled=true;status.textContent='可展开菜单或调整页面状态。完成后点「锁定点选」。表单提交仍禁用。'}
    })
    up.addEventListener('click',ev=>{if(ev.isTrusted&&chosen&&parent(chosen)&&!up.disabled) choose(parent(chosen))})
    const reload=ui.querySelector('#reload-picker')
    if(existing){reload.hidden=true;interact.hidden=true}
    reload.addEventListener('click',ev=>{
      if(!ev.isTrusted||reload.disabled)return
      reload.disabled=true;save.disabled=true
      status.textContent='重新载入当前页面；以前的选区不会沿用。'
      globalThis[binding](JSON.stringify({reload:true}))
    })
    addEventListener('resize',()=>{if(chosen) queuePaint();else dock(innerWidth<620)},{signal:handlers.signal})
    addEventListener('scroll',()=>{if(chosen) queuePaint()},captured)
    save.addEventListener('click',ev=>{
      if(!selecting||!ev.isTrusted) return
      if(route()!==href){status.textContent='路由已变更，请为新路由重新打开点选器。';return}
      const selector=selectorFor(chosen)
      if(!selector||!input.value.trim())return
      save.disabled=true; status.textContent='正在保存到项目规则，不修改网页源文件。'
      globalThis[binding](JSON.stringify({selector,tag:chosen.localName,label:input.value.trim().slice(0,80)}))
    })
  }
  if(document.readyState==='loading') addEventListener('DOMContentLoaded',install,{once:true}); else install()
}
async function pick(urlValue, output, {headless=false, executablePath=process.env.CLAUDE_DIFF_UI_CHROMIUM, timeoutMs=0, dependencyDir, readySelector='', marker='', expectedProof=null, signal}={}){
  const fs=require('node:fs/promises')
  const path=require('node:path')
  const {createHash,randomUUID}=require('node:crypto')
  const url=loopback(urlValue)
  const documentURL=value=>{const u=loopback(value);u.hash='';return u.href}
  const project=await fs.realpath(process.cwd())
  output=path.resolve(output||'.claude/component-diff.json')
  if(!output.startsWith(project+path.sep)) throw Error('组件规则必须保存在当前项目内')
  // Walk existing parents first; never mkdir recursively through a symlink.
  async function safeParent(create){
    let parent=project
    for(const part of path.relative(project,path.dirname(output)).split(path.sep).filter(Boolean)){
      parent=path.join(parent,part)
      let entry=await fs.lstat(parent).catch(e=>{if(e.code!=='ENOENT')throw e;return null})
      if(!entry&&create){
        await fs.mkdir(parent,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e})
        entry=await fs.lstat(parent)
      }
      if(!entry) return null
      if(!entry.isDirectory())throw Error('规则目录必须是项目内的真实目录')
    }
    try{if(!(await fs.lstat(output)).isFile())throw Error('规则路径不是普通文件')}catch(e){if(e.code!=='ENOENT')throw e}
    return parent
  }
  await safeParent(false)
  const dependencies=dependencyDir?await fs.realpath(dependencyDir):project
  if(dependencies!==project&&!dependencies.startsWith(project+path.sep))throw Error('前端依赖目录必须在当前项目内')
  if(signal?.aborted)throw Error('已取消；未保存')
  const chromium=makePlaywrightRuntime(project,dependencies)
  const browser=await chromium.launch({headless,timeout:12000,...(executablePath?{executablePath}:{})})
  let stopPick=null
  const onAbort=()=>stopPick?stopPick('已取消；未保存'):void browser.close().catch(()=>{})
  signal?.addEventListener('abort',onAbort,{once:true})
  try{
    if(signal?.aborted)throw Error('已取消；未保存')
    const [width,height]=[Number(process.env.CLAUDE_DIFF_UI_WIDTH||1160),Number(process.env.CLAUDE_DIFF_UI_HEIGHT||720)]
    if(![width,height].every(v=>Number.isInteger(v)&&v>=280&&v<=1600))throw Error('视口宽高必须为 280–1600')
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',colorScheme:'light',serviceWorkers:'block',acceptDownloads:false})
    await context.route('**/*',r=>new URL(r.request().url()).origin===url.origin&&['GET','HEAD'].includes(r.request().method())?r.continue():r.abort())
    await context.routeWebSocket('**/*',ws=>ws.close())
    const page=await context.newPage()
    const cdp=await context.newCDPSession(page)
    const binding='__commitChangesPick_'+randomUUID().replaceAll('-','')
    const world='changes-component-picker'
    const ids=new Set()
    cdp.on('Runtime.executionContextCreated',({context:c})=>{if(c.name===world)ids.add(c.id)})
    let resolve,reject,pending=true,liveRoute=url.href
    const done=new Promise((a,b)=>{resolve=a;reject=b})
    done.catch(()=>{})
    const stop=reason=>{if(pending){pending=false;reject(Error(reason))}}
    const deadline=timeoutMs>0?setTimeout(()=>stop('点选超时；未保存'),timeoutMs):null
    done.finally(()=>{if(deadline)clearTimeout(deadline);signal?.removeEventListener('abort',onAbort)}).catch(()=>{})
    page.on('close',()=>stop('已取消；未保存'))
    browser.on('disconnected',()=>stop('已取消；未保存'))
    let reloading=false
    cdp.on('Runtime.bindingCalled',async e=>{
      if(!pending||reloading||e.name!==binding||!ids.has(e.executionContextId))return
      try{
        if(loopback(page.url()).href!==liveRoute) throw Error('页面已切换，未保存')
        const {selector,tag,label,reload,cancel}=JSON.parse(e.payload)
        if(cancel===true){stop('已取消；未保存');return}
        if(reload===true){
          reloading=true
          ids.clear()
          try{await show(await page.reload({waitUntil:'load',timeout:10000}))}
          finally{reloading=false}
          return
        }
        pending=false
        if(typeof selector!=='string'||selector.length>230||!/^[a-z][a-z\d-]*$/.test(tag)||typeof label!=='string'||!label.trim())throw Error('组件选区无效')
        const match=await page.locator(selector).evaluateAll(nodes=>nodes.map(n=>n.localName))
        if(match.length!==1||match[0]!==tag)throw Error('目标无法唯一定位，没有保存')
        const component={id:'picked-'+createHash('sha256').update(selector).digest('hex').slice(0,14),selector,tag,label:label.trim().slice(0,80)}
        const saved=await savePickedRule(output,liveRoute,component,safeParent)
        resolve({output,component:saved,url:liveRoute})
      }catch(e){pending=false;reject(e)}
    })
    if(process.env.PICK_DEBUG) cdp.on('Runtime.exceptionThrown',ev=>console.error(ev.exceptionDetails.exception?.description||ev.exceptionDetails.text))
    await cdp.send('Runtime.enable')
    await cdp.send('Runtime.addBinding',{name:binding,executionContextName:world})
    async function show(res){
    if(!res?.ok()||documentURL(res.url())!==documentURL(liveRoute)||loopback(page.url()).origin!==url.origin)
      throw Error('无法打开已指定页面，未保存')
    if(expectedProof){
      const bytes=await res.body()
      const key=new URL(urlValue).href
      if(bytes.length>4*1024*1024||createHash('sha256').update(bytes).update('\0'+key).digest('hex')!==expectedProof)
        throw Error('页面在确认后发生变化，未进入点选；请重新核对页面')
    }
    if(marker){
      const tags=await page.locator('head meta[name="diff-changes-project"]').evaluateAll(els=>els.map(e=>e.getAttribute('content')))
      if(tags.length!==1||tags[0]!==marker)throw Error('页面项目标记不一致，未进入点选')
    }
    try{
      if(readySelector)await page.locator(readySelector).waitFor({state:'visible',timeout:6500})
      else await page.waitForFunction(()=>!!document.body&&(document.body.innerText.trim().length>0||Array.from(document.body.querySelectorAll('img,canvas,video,svg,input,button,[role="main"]')).some(e=>e.getClientRects().length>0&&getComputedStyle(e).visibility==='visible')),null,{timeout:6500})
    }catch{throw Error('页面已响应，但预期组件没有挂载，请检查前端或点选就绪选择器')}
    if(signal?.aborted)throw Error('已取消；未保存')
    stopPick=stop
    const {frameTree}=await cdp.send('Page.getFrameTree')
    const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:world})
    ids.add(executionContextId)
    // The router may replace the URL while mounting. Keep the verified document
    // and use the actual route for the overlay and saved rules.
    const {result:{value:mounted}}=await cdp.send('Runtime.evaluate',{
      expression:'({href:location.href,document:performance.getEntriesByType("navigation")[0]?.name})',
      contextId:executionContextId,returnByValue:true
    })
    const observed=loopback(mounted.href)
    if(observed.origin!==url.origin||documentURL(mounted.document)!==documentURL(res.url()))
      throw Error('页面已跳转到其他文档，请指定实际页面地址')
    liveRoute=observed.href
    const source='('+overlay.toString()+')('+JSON.stringify(binding)+','+JSON.stringify(liveRoute)+',('+measureBoundary.toString()+'))'
    const drawn=await cdp.send('Runtime.evaluate',{expression:source,contextId:executionContextId,awaitPromise:true})
    if(drawn.exceptionDetails)throw Error(drawn.exceptionDetails.exception?.description||'无法打开点选器')
    await page.locator('[data-changes-picker]').waitFor({state:'attached',timeout:3000}).catch(()=>{throw Error('页面点选层未挂载，请重新打开点选器')})
    }
    await show(await page.goto(url.href,{waitUntil:'load',timeout:10000}))
    return {browser,page,done}
  } catch(e){signal?.removeEventListener('abort',onAbort);await browser.close().catch(()=>{});if(signal?.aborted)throw Error('已取消；未保存');throw e}
}
// Both the Mod and the stand-alone node command use the same picker implementation.
export const pickerSource=[
  ruleBookSource,
  playwrightRuntimeSource,
  'const savePickedRule='+savePickedRule.toString(),
  'const measureBoundary='+measureBoundary.toString(),
  'const loopback='+loopback.toString(),
  'const overlay='+overlay.toString(),
  'const pick='+pick.toString()
].join(';\n')
