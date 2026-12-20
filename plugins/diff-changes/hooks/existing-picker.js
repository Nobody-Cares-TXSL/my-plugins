// One local Chrome DevTools connection; no scan of ports, cookie APIs or navigation.
export async function pickExistingChrome(value,output,{timeoutMs=270000,signal,readySelector='',marker='',onPhase=()=>{}}={}){
  const fs=require('node:fs/promises'), p=require('node:path'), os=require('node:os'), {constants}=require('node:fs')
  const {randomUUID,createHash}=require('node:crypto')
  const normalize=v=>loopback(v).href
  const url=loopback(value), project=await fs.realpath(process.cwd())
  output=p.resolve(output||'.claude/component-diff.json')
  if(!output.startsWith(project+p.sep))throw Error('组件规则必须保存在当前项目内')
  async function safeParent(create){
    let dir=project
    for(const part of p.relative(project,p.dirname(output)).split(p.sep).filter(Boolean)){
      dir=p.join(dir,part)
      let st=await fs.lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e;return null})
      if(!st&&create){await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});st=await fs.lstat(dir)}
      if(!st)return null
      if(!st.isDirectory())throw Error('规则目录必须为真实目录，不可使用链接')
    }
    try{if(!(await fs.lstat(output)).isFile())throw Error('规则路径必须为普通文件')}catch(e){if(e.code!=='ENOENT')throw e}
    return dir
  }
  await safeParent(false)
  const profile=p.join(process.env.XDG_CONFIG_HOME||p.join(os.homedir(),'.config'),'google-chrome')
  let fd,portFile
  try{
    fd=await fs.open(p.join(profile,'DevToolsActivePort'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    const st=await fd.stat()
    if(!st.isFile()||st.size>256||(typeof process.getuid==='function'&&st.uid!==process.getuid()))throw Error('浏览器连接记录无效')
    portFile=await fd.readFile('utf8')
  }catch(e){if(e.code==='ENOENT')throw Error('浏览器未启用连接：请在 Chrome 的 chrome://inspect/#remote-debugging 开启远程调试，再选「复用 Chrome 标签页」。');throw e}finally{await fd?.close()}
  const match=/^([1-9]\d{0,4})\r?\n(\/devtools\/browser\/[a-zA-Z0-9-]{12,90})\s*$/.exec(portFile)
  if(!match||Number(match[1])>65535)throw Error('浏览器 DevTools 连接记录格式无效')
  if(signal?.aborted)throw Error('已取消；未保存')
  let socket,id=0,session,worldId,frameId,settle,startTimer,finishTimer,rpc,closing=false
  const pending=new Map(), binding='__diffExisting_'+randomUUID().replaceAll('-','')
  const world='diff-changes-existing-picker-'+binding
  const dead=why=>{for(const task of pending.values()){clearTimeout(task.timer);task.reject(Error(why))}pending.clear()}
  const gone=()=>settle?.reject(Error('浏览器连接已断开；没有保存选区'))
  const abort=()=>{settle?.reject(Error('已取消；未保存'));if(!session)try{socket?.close()}catch{}}
  const finish=reason=>settle?.reject(Error(reason))
  try{
    onPhase('连接当前 Chrome；若浏览器询问，请允许此轮连接。')
    socket=new WebSocket('ws://127.0.0.1:'+match[1]+match[2])
    signal?.addEventListener('abort',abort,{once:true})
    await new Promise((resolve,reject)=>{
      startTimer=setTimeout(()=>reject(Error('浏览器未接受连接；检查 Chrome 的远程调试和授权提示。')),35000)
      socket.addEventListener('open',resolve,{once:true})
      socket.addEventListener('error',()=>reject(Error('浏览器未接受连接；请检查 Chrome 调试开关或授权。')),{once:true})
      socket.addEventListener('close',()=>reject(Error(signal?.aborted?'已取消；未保存':'浏览器连接已关闭；未保存')),{once:true})
    }).finally(()=>clearTimeout(startTimer))
    if(signal?.aborted)throw Error('已取消；未保存')
    function send(method,params={},scope=session,ms=4500){
      return new Promise((resolve,reject)=>{
        const request=++id
        const timer=setTimeout(()=>{pending.delete(request);reject(Error('浏览器响应超时：'+method))},ms)
        pending.set(request,{resolve,reject,timer})
        try{socket.send(JSON.stringify({id:request,method,params,...(scope?{sessionId:scope}:{})}))}
        catch(e){clearTimeout(timer);pending.delete(request);reject(e)}
      })
    }
    rpc=send
    socket.addEventListener('close',()=>{dead('浏览器连接已关闭');if(!closing)gone()})
    socket.addEventListener('message',ev=>{
      let m
      try{m=JSON.parse(String(ev.data))}catch{return}
      if(m.id){
        const task=pending.get(m.id)
        if(!task)return
        pending.delete(m.id);clearTimeout(task.timer)
        if(m.error)task.reject(Error('浏览器无法执行 '+m.error.code))
        else task.resolve(m.result||{})
        return
      }
      if(closing||!session||m.sessionId!==session)return
      if(m.method==='Page.frameNavigated'&&m.params.frame.id===frameId)finish('页面已经重新加载或切换，请再次点选；未保存')
      if(m.method==='Page.navigatedWithinDocument'&&m.params.frameId===frameId)finish('页面路由已切换，请再次点选；未保存')
      if(m.method==='Runtime.bindingCalled'&&m.params.name===binding&&m.params.executionContextId===worldId&&settle){
        if(String(m.params.payload).length>3500)return
        try{
          const payload=JSON.parse(m.params.payload)
          if(payload.cancel===true)finish('已取消；未保存')
          else if(!payload.reload)settle.resolve(payload)
        }catch{}
      }
    })
    const {targetInfos=[]}=await send('Target.getTargets',{},null,33000)
    const local=targetInfos.flatMap(t=>{
      if(t.type!=='page'||t.subtype)return []
      try{const u=loopback(t.url);return u.origin===url.origin?[{targetId:t.targetId,href:u.href}]:[]}catch{return []}
    })
    const exact=local.filter(x=>x.href===url.href)
    const allowed=exact.length?exact:local
    if(!allowed.length)throw Error('浏览器没有打开此项目的标签页；请先打开项目网页，再点选。')
    if(allowed.length!==1)throw Error('浏览器有多个符合条件的标签页；请在 Claude 中指定具体页面地址，或关闭重复标签页后再试。')
    const chosen=allowed[0], href=chosen.href, parsed=new URL(href)
    if([...parsed.searchParams.keys()].some(k=>/^(access_token|refresh_token|token|session|code|password|secret|key)$/i.test(k)))throw Error('页面地址含敏感参数，未保存点选规则。')
    ;({sessionId:session}=await send('Target.attachToTarget',{targetId:chosen.targetId,flatten:true},null))
    const {frameTree}=await send('Page.getFrameTree')
    frameId=frameTree.frame.id
    if(normalize(frameTree.frame.url)!==href)throw Error('页面已切换，请重新点选；未保存')
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Runtime.addBinding',{name:binding,executionContextName:world})
    ;({executionContextId:worldId}=await send('Page.createIsolatedWorld',{frameId,worldName:world}))
    const evaluate=async expression=>{
      const r=await send('Runtime.evaluate',{expression,contextId:worldId,awaitPromise:true,returnByValue:true})
      if(r.exceptionDetails)throw Error('页面点选脚本未正确挂载，未保存')
      return r.result?.value
    }
    const verifyReady=() => evaluate('(()=>{const u=new URL(location.href);if(!/^#!?\\//.test(u.hash))u.hash="";return {url:u.href,ready:!!document.body&&document.readyState!=="loading"&&(!'+JSON.stringify(readySelector)+'||!!document.querySelector('+JSON.stringify(readySelector)+')),marker:document.querySelector("head meta[name=diff-changes-project]")?.content||"",old:!!document.querySelector("[data-changes-picker]")}})()')
    const receipt=await verifyReady()
    if(receipt?.url!==href||!receipt.ready)throw Error('页面未就绪或地址变了，请在该标签页稳定后重试。')
    if(receipt.old)throw Error('页面已有一个点选器，请先保存或取消它。')
    if(marker&&receipt.marker!==marker)throw Error('页面项目标记不一致，未进入点选')
    if(signal?.aborted)throw Error('已取消；未保存')
    const reply=new Promise((resolve,reject)=>{settle={resolve,reject}})
    reply.catch(()=>{})
    finishTimer=setTimeout(()=>finish('点选超时；未保存'),timeoutMs)
    // Pass data in as literals, never browser-provided code.
    await evaluate('('+overlay.toString()+')('+JSON.stringify(binding)+','+JSON.stringify(href)+',('+measureBoundary.toString()+'),true)')
    await send('Page.bringToFront')
    onPhase('已在当前 Chrome 标签页打开点选；完成后点「保存选择」，或点「取消」。')
    const {selector,tag,label}=await reply
    if(signal?.aborted)throw Error('已取消；未保存')
    if(typeof selector!=='string'||selector.length>230||!/^[a-z][a-z\d-]*$/.test(tag)||typeof label!=='string'||!label.trim())throw Error('组件选区无效')
    const assertion=await evaluate('(()=>{const a=document.querySelectorAll('+JSON.stringify(selector)+'); return {count:a.length,tag:a[0]?.localName||"",loc:location.href}})()')
    if(!assertion||normalize(assertion.loc)!==href||assertion.count!==1||assertion.tag!==tag)throw Error('目标无法唯一定位，没有保存')
    const component={id:'picked-'+createHash('sha256').update(selector).digest('hex').slice(0,14),selector,tag,label:label.trim().slice(0,80)}
    const saved=await savePickedRule(output,href,component,safeParent)
    return {output,component:saved,url:href,existing:true}
  }finally{
    closing=true
    clearTimeout(startTimer);clearTimeout(finishTimer)
    signal?.removeEventListener('abort',abort)
    if(socket?.readyState===WebSocket.OPEN&&session&&worldId){
      if(rpc){
        await rpc('Runtime.evaluate',{contextId:worldId,expression:'globalThis['+JSON.stringify(binding+'Cleanup')+']?.()'},session,1200).catch(()=>{})
        await rpc('Runtime.removeBinding',{name:binding},session,800).catch(()=>{})
      }
    }
    try{socket?.close()}catch{}
    dead('浏览器调试连接已断开')
  }
}
export const existingPickerSource='const pickExistingChrome='+pickExistingChrome.toString()+';'
