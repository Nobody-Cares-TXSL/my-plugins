import {createViewMemo} from './view-memo.js'
import {createLatestPreviewQueue} from './latest-preview.js'
import {comparisonLayouts as modes, comparisonCaption, comparisonImageGrid, swipeStops} from './layouts.js'
import { registerPowerlinePicker, registerPickerCommand, pickerButton, frontendBinding, pickedFrontend } from './powerline-picker.js'
import { registerProposal } from './proposal.js'
import { overviewRenderer } from './overview.js'
import { componentCode } from './components.js'
import { captureCode } from './capture.js'
import { renderer } from './preview.js'
import { normalizeChecks } from './round-review.js'
const P = 'diff-changes'
const editing = new Set(['Edit','Write','MultiEdit','NotebookEdit'])
const fresh = () => ({ all: [], turn: [] })
const opaque = () => Math.random().toString(36).slice(2) + '-' + Date.now()
const clean = s => String(s).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,160)

  const featureState={plugin:'diff-changes',key:'featureSwitch'}
  const reviewState={plugin:'diff-changes',key:'reviewModes'}
  let featureEnabled=false, switchPending=false, reviewMode='edit'
  let roundBinding=null, roundInit=null, baselineJob=null, readyProof=null, editSerial=0, unsafeRound=false, popupRound='', roundWriterCount=0
  const roundUI=()=>featureEnabled&&reviewMode==='round'
  const reviewLabel=()=>reviewMode==='round'?'轮末验收':'逐次审批'
  async function toggleReview($){
    if(!featureEnabled){await closed($);return}
    if(busy){await $.ui.toast('这一轮还在进行，结束后再切换模式。');return}
    if(switchPending)return
    switchPending=true
    try{
      const sid=await $.session.id(), saved=await $.state.get(reviewState)
      const entries=Object.entries(saved.value||{}).filter(([id,v])=>id!==sid&&['edit','round'].includes(v)).slice(-63)
      const selected=reviewMode==='round'?'edit':'round'
      const result=await $.state.set(reviewState,Object.fromEntries([...entries,[sid,selected]]),{ifVersion:saved.version})
      if(!result.isSet){await $.ui.toast('模式刚被更新，请重试。');return}
      reviewMode=selected;invalidate($)
      await $.ui.toast(selected==='round'?'轮末验收已开启：先点选组件，改动按 Claude 自身权限写入，验收通过才弹。':'逐次审批已开启：Edit / Write 写入前暂停。')
    }finally{switchPending=false}
  }
  const isEnabled=()=>featureEnabled
  const closed=$=>$.ui.toast('Diff:关。点 Powerline 的 Diff:关，或运行 /diff-toggle 开启。')
  async function toggleFeature($){
    if(switchPending)return
    switchPending=true
    try{
      const sid=await $.session.id()
      const state=await $.state.get(featureState)
      const entries=Object.entries(state.value||{}).filter(([id,val])=>id!==sid&&typeof val==='boolean').slice(-63)
      const enabled=!(state.value?.[sid]??featureEnabled)
      const result=await $.state.set(featureState,Object.fromEntries([...entries,[sid,enabled]]),{ifVersion:state.version})
      if(!result.isSet){await $.ui.toast('开关状态刚被更新，请再点一次。');return}
      featureEnabled=enabled
      if(!enabled){historyPage=null;uiRevision++;previewQueue.clear();viewMemo.clear();try{await $.ui.close({id:P})}catch{}}
      invalidate($)
      await $.ui.toast(enabled?'Diff 已开启：'+reviewLabel()+'。':'Diff 已关闭：不预览、不记新历史；Claude 原权限模式不变。')
    }catch{await $.ui.toast('Diff 开关未能保存，请重试。')}finally{switchPending=false}
  }
  function toggleButton(Button,$){return Button({key:'diff-toggle',label:featureEnabled?'Diff:开':'Diff:关',onPress:()=>toggleFeature($)})}
  const viewMemo=createViewMemo({limit:8,budget:1700000}), previewQueue=createLatestPreviewQueue()
  let data = fresh(), scope = 'turn', mode = 'split', amount = 50, selected = null, detail = null
  let warn = '', called = 0, epoch = 0, version = 0, round = opaque(), busy = false, offset = 0
  let active = false
  let ui={enabled:false, rows:[]}, uiBefore=null, uiTouched=false, component=false, viewUI="page", element=null, uiDetail=null, uiRevision=0
  let historyPage=null, historyList=[], historyError=''
  const historySize=5
  async function invokeUI($,op, arg='',atRound=round) {
    // An absent URL lets a code-only session bypass the Chromium worker.
    // If the host cannot resolve the hint, leave the authoritative worker check in place.
    let binding=null
    const offline=op==='history-list'||op==='history'||(['overview','detail','open-original'].includes(op)&&Boolean(JSON.parse(arg).ref))
    if(!offline)try{binding=(roundUI()&&!roundBinding?.direct?roundBinding:null)||await frontendBinding($);if(!binding&&!(await $.env.get('CLAUDE_DIFF_UI_URL')))return {enabled:false}}catch{}
    const cwd=await $.session.cwd(), sid=await $.session.id()
    if(!cwd||!sid) return {enabled:false}
    const r=await $.process.run(['node','-e',componentCode,'--',op,cwd,sid,atRound,arg,...(binding?[JSON.stringify(binding)]:[])],{cwd,timeoutMs:28000})
    if(r.exitCode!==0||r.isStdoutTruncated) return {enabled:true,error:'组件快照未完成',rows:[]}
    return JSON.parse(r.stdout)
  }
  async function openOriginal($){
    if(!ui.key||!ui.capturedAt||(viewUI==='component'&&!element))return
    const params={key:ui.key,capturedAt:ui.capturedAt,ref:ui.ref||null,id:viewUI==='component'?element:null,mode,split:amount}
    const r=await invokeUI($,'open-original',JSON.stringify(params)).catch(()=>null)
    if(!r?.ok)await $.ui.toast(clean(r?.error||'无法打开原图'))
  }
  async function showElement($,keepCurrent=false){
    const revision=++uiRevision
    if(!ui.key||ui.error||viewUI==='component'&&!element){uiDetail=null;invalidate($);return}
    const overview=viewUI==='page'
    const params={key:ui.key,capturedAt:ui.capturedAt,ref:ui.ref||null,id:overview?null:element,mode,split:mode==='swipe'?amount:50}
    const viewKey=JSON.stringify(params)
    const cached=viewMemo.get(viewKey)
    if(cached){uiDetail=cached;invalidate($);return}
    if(!keepCurrent)uiDetail=null; invalidate($)
    const op=overview?'overview':'detail', args=JSON.stringify({...params,renderer:overview?overviewRenderer:renderer})
    const result=await viewMemo.load(viewKey,()=>previewQueue.run(()=>invokeUI($,op,args))).catch(()=>({error:'无法显示组件截图'}))
    if(revision===uiRevision&&!result?.cancelled){uiDetail=result;invalidate($)}
  }

  const invalidate = $ => $.ui.invalidate('ui.render')
  const rows = () => data[scope] || []
  function apply(result) {
    data = result
    selected = rows().find(r=>r.path===selected)?.path || rows()[0]?.path || null
    offset = Math.min(offset, Math.max(0,rows().length-5))
  }
  async function update($) {
    const change = ++version
    const r = rows().find(f=>f.path===selected)
    if(!r){detail=null;invalidate($);return}
    const key=JSON.stringify(['file',r.path,r.before,r.after,r.image,r.image?mode:'text',r.image&&mode==='swipe'?amount:50])
    const cached=viewMemo.get(key)
    if(cached){detail=cached;invalidate($);return}
    detail = null; invalidate($)
    try {
      const args=JSON.stringify({...r,mode,split:amount,renderer})
      const output = await viewMemo.load(key,()=>previewQueue.run(()=>invoke($,'detail',args)))
      if (change === version && !output?.cancelled) detail = output
    } catch (e) {
      if (change === version) detail = {error:clean(e.message)}
    }
    if (change === version) invalidate($)
  }
  async function showHistory($,open=false){
    const r=++uiRevision
    historyPage=0;historyList=[];historyError='读取历史…';uiDetail=null
    if(open)await $.ui.open({id:P,title:'改动记录',focus:true,columns:86,rows:34,closeOnEscape:true})
    invalidate($)
    const seen=await invokeUI($,'history-list').catch(()=>({error:'读取历史失败'}))
    if(r!==uiRevision)return
    historyList=seen.entries||[];historyError=seen.error||''
    invalidate($)
  }
  async function openHistory($,ref){
    const r=++uiRevision
    const snapshot=await invokeUI($,'history',JSON.stringify({ref})).catch(()=>({error:'历史截图不可用'}))
    if(r!==uiRevision)return
    if(!snapshot.history){historyError=snapshot.error||'历史截图不可用';invalidate($);return}
    historyPage=null;ui=snapshot;component=true;viewUI=ui.overview?'page':'component';element=ui.rows?.[0]?.id??null
    mode='split';amount=50
    await showElement($)
  }
  async function show($,automatic=false) {
    historyPage=null;uiRevision++
    const openedRound=round, openedEpoch=epoch
    const [listed,prior]=await Promise.allSettled([invoke($,'list'),invokeUI($,'list','',openedRound)])
    if(openedRound!==round||openedEpoch!==epoch)return
    if(listed.status==='fulfilled'){apply(listed.value);warn=''}else warn=clean(listed.reason?.message||'无法读取本地差异记录')
    if(prior.status==='fulfilled'&&prior.value?.enabled){
      const live=prior.value
      ui=ui.error&&!ui.history&&!live.error&&!live.overview?{...live,error:ui.error}:live
    }else if(ui.history)ui={enabled:false,rows:[]}
    component=Boolean(ui.enabled&&(ui.overview||ui.rows?.length||ui.error))
    viewUI=automatic&&ui.target?'component':ui.overview?"page":"component"
    mode='split';amount=50;previewQueue.clear();viewMemo.clear()
    element=ui.rows?.find(x=>x.id===ui.target||x.id===element)?.id||ui.rows?.[0]?.id||null
    const placed=await $.ui.open({id:P,title:'改动记录',focus:true,columns:component?86:62,rows:34,closeOnEscape:true})
    if(automatic&&!placed?.isPlaced){await $.ui.toast('本轮验收通过，有组件差异。用 /diff-changes 查看。');return}
    if(component) await showElement($); else await update($)
  }
async function setScope($, value) {
  scope=value;offset=0;selected=rows().find(f=>f.path===selected)?.path || rows()[0]?.path || null
  await update($)
}
async function setMode($,value) {mode=value;await (component?showElement($):update($))}
async function swipeAt($,percent) {if(amount===percent)return;amount=percent;await (component?showElement($,true):update($))}
export function register(on) {
  registerPowerlinePicker(on,isEnabled)
  registerProposal(on,()=>featureEnabled&&reviewMode==='edit')
  on('session.start', async ($,e,next) => {
    previewQueue.clear();viewMemo.clear();version++;epoch++; called=0; data=fresh(); detail=null; selected=null; warn=''; active=false; round=opaque(); offset=0;ui={enabled:false,rows:[]};uiBefore=null;uiTouched=false;element=null;uiDetail=null;uiRevision++;component=false
    historyPage=null;historyList=[];historyError=''
    try{featureEnabled=(await $.state.get(featureState)).value?.[await $.session.id()]===true}catch{featureEnabled=false}
    await $.command.register({name:'diff-toggle',description:'开启或关闭本会话的 Diff Changes 和写入前审批'})
    try{reviewMode=(await $.state.get(reviewState)).value?.[await $.session.id()]==='round'?'round':'edit'}catch{reviewMode='edit'}
    await $.tool.register({name:'diff_ready',isDeferred:false,description:'轮末验收模式专用。选中组件修改结束后调用，提供来自用户要求的 1–6 项可实际核对的断言。仅验收浏览器状态，不写文件。必须在最后一次改动和终端操作之后调用；失败则修复后重试，不要编造已验收。',inputSchema:{type:'object',properties:{checks:{type:'array',minItems:1,maxItems:6,items:{type:'object',properties:{selector:{type:'string',description:'相对于所选完整组件的 CSS 选择器，省略表示组件根节点'},state:{enum:['default','hover']},kind:{enum:['text','css','attribute','enabled','disabled']},name:{type:'string',description:'CSS 属性或 HTML 属性名'},op:{enum:['equals','contains']},expected:{type:'string'}},required:['kind','expected'],additionalProperties:false}}},required:['checks'],additionalProperties:false}})
    await $.command.register({name:'diff-mode',description:'在逐次审批和轮末验收之间切换'})
    await $.command.register({name:P,description:'查看本轮和会话的文件及图片差异'})
    await $.command.register({name:'diff-history',description:'按轮次回看本会话的历史网页截图'})
    await registerPickerCommand($)
    return next(e)
  })
  on('command.run',{command:'diff-toggle'},async $=>{await toggleFeature($);return {}})
  on('command.run',{command:'diff-mode'},async $=>{await toggleReview($);return {}})
  on('prompt.submit',async ($,e,next)=>{
    if(e.command||!roundUI())return next(e)
    const picked=await pickedFrontend($).catch(()=>null)
    if(!picked?.componentId&&!(await $.env.get('CLAUDE_DIFF_UI_URL')))return next(e)
    return next({...e,context:[...(e.context??[]),'本轮启用 Diff Changes 轮末验收，已点选 1 个组件。若用户要求修改该组件，所有编辑与终端检查结束后，调用 mcp__diff-changes__diff_ready，提供直接由用户要求推出的浏览器断言；不确定验收条件就说明，不杜撰。以工具结果为准，失败则修复重试。验收后不要再写相关文件；如需再写，必须重新交验。']})
  })
  on('tool.call',{tool:'mcp__diff-changes__diff_ready'},async ($,e)=>{
    if(roundInit)await roundInit
    if(e.agentId)return {result:'请由主对话交验，不要从子代理调用。'}
    if(!roundUI())return {result:'本会话未开启轮末验收。'}
    if(!roundBinding?.componentId)return {result:'本轮没有已锁定的点选组件，请先点选。'}
    if(!uiBefore?.ready)return {result:'本轮缺少可用的改动前基线：'+clean(uiBefore?.error||'没有采集回执')+'。'}
    if(!editSerial)return {result:'本轮没有写入记录。'}
    if(unsafeRound||roundWriterCount)return {result:'该轮仍有并发或后台写入，无法确认验收点。'}
    const sequence=editSerial, current=round
    let checks
    try{checks=normalizeChecks(e.checks)}catch(err){return {result:clean(err.message)}}
    readyProof=null
    const answer=await invokeUI($,'verify-round',JSON.stringify({target:roundBinding.componentId,checks}),current).catch(()=>({error:'浏览器验收未完成'}))
    if(!answer.ok||!answer.hash||sequence!==editSerial||current!==round||unsafeRound||roundWriterCount)return {result:clean(answer.error||'验收未通过或验收期间有后续改动。')}
    readyProof={sequence,current,checks,hash:answer.hash,rulesHash:answer.rulesHash}
    return {result:'浏览器实际通过 '+checks.length+' 项检查。现在结束本轮；如果再改文件，必须重新交验。'}
  })
  on('command.run',{command:P},async $=>{if(!featureEnabled){await closed($);return {}}await show($);return {}})
  on('command.run',{command:'diff-history'},async $=>{if(!featureEnabled){await closed($);return {}}await showHistory($,true);return {}})
  on('turn.start',async ($,e,next)=>{
    if (!e.agentId) {
      historyPage=null;previewQueue.clear();viewMemo.clear();version++;detail=null;round=e.turnId || opaque(); data={...data,turn:[]}; warn=''; busy=true; uiBefore=null;uiTouched=false;ui={enabled:false,rows:[]};element=null;uiDetail=null;uiRevision++
      const starting=round
      roundBinding=null;baselineJob=null;readyProof=null;editSerial=0;unsafeRound=false;roundWriterCount=0
      // The host can dispatch the first tool while a turn.start handler is awaiting.
      // Publish the initialization promise before doing any async preparation.
      roundInit=(async()=>{
        let picked=roundUI()?await pickedFrontend($).catch(()=>null):null
        if(roundUI()&&!picked&&await $.env.get('CLAUDE_DIFF_UI_URL')){
          const single=await invokeUI($,'discover-round').catch(()=>null)
          if(single?.componentId)picked=single
        }
        if(starting===round)roundBinding=picked
      })().catch(()=>{})

    }
    return next(e)
  })
  on('turn.complete',async ($,e,next)=>{
    if (!e.agentId) {
      const finishing=round
      if(roundInit)await roundInit
      if(finishing!==round)return next(e)
      const normal=e.reason==='answer'&&!e.isAborted
      let proved=null
      if(roundUI()&&roundBinding?.componentId){
        const proof=readyProof, target=roundBinding.componentId
        const verified=normal&&proof?.current===round&&proof.sequence===editSerial&&!unsafeRound&&!roundWriterCount
        if(verified&&uiBefore?.ready){
          const result=await invokeUI($,'after',JSON.stringify({target,checks:proof.checks,witness:{hash:proof.hash,rulesHash:proof.rulesHash}}),finishing).catch(()=>({enabled:true,rows:[],error:'改动后网页取证失败'}))
          if(finishing!==round)return next(e)
          ui=result; element=ui.rows?.find(row=>row.id===target)?.id||null
          if(result.verified&&result.ref&&element&&popupRound!==finishing){popupRound=finishing;proved=result}
          else if(result.error)warn=result.error
        }else if(editSerial)warn=normal?'本轮尚未通过组件验收，不自动弹图。':'本轮没有正常收尾，不自动弹图。'
      }else if(featureEnabled&&uiBefore?.ready&&uiTouched){
        const result=await invokeUI($,'after','',finishing).catch(()=>({enabled:true,rows:[],error:'改动后网页取证失败'}))
        if(finishing!==round)return next(e)
        ui=result; element=ui.rows?.[0]?.id||null
        if(component) await showElement($)
      }
      busy=false; invalidate($)
      const out=await next(e)
      if(proved&&finishing===round)try{
        // Use the already verified snapshot, not a second lookup of mutable
        // current-turn UI state while other mods finalize the same turn.
        ui=proved;historyPage=null;component=true;viewUI='component';element=proved.target
        mode='split';amount=50;previewQueue.clear();viewMemo.clear()
        const placed=await $.ui.open({id:P,title:'已验收组件差异',columns:86,rows:34,closeOnEscape:true})
        if(placed?.isPlaced){
          await showElement($)
          $.ui.log('组件验收通过 · 已打开本轮差异图。')
          await $.ui.toast('已弹出本轮组件差异。可点图片查看原图。')
        }
        else await $.ui.toast('本轮验收通过，有组件差异。用 /diff-changes 查看。')
      }catch{await $.ui.toast('本轮验收通过，有组件差异。用 /diff-changes 查看。')}
      return out
    }
    return next(e)
  })
  on('tool.call',async ($,e,next)=>{
    const inspect = editing.has(e.tool) || e.tool==='Bash'
    if (!featureEnabled||!inspect) return next(e)
    if(roundInit)await roundInit
    const tracked=roundUI()&&roundBinding?.componentId
    const writerRound=round
    if(tracked){
      editSerial++; readyProof=null
      if(e.agentId||e.run_in_background){unsafeRound=true;return next(e)}
      if(!baselineJob){
        baselineJob=invokeUI($,'before',JSON.stringify({target:roundBinding.componentId}),writerRound).catch(()=>({enabled:true,rows:[],error:'改动前网页取证失败'}))
      }
      const captured=await baselineJob
      if(writerRound===round){uiBefore=captured;if(captured.error)ui=captured}
      roundWriterCount++
    }
    const now=epoch
    const mine=++called
    if (active || e.agentId || e.run_in_background) {
      if (active) epoch++
      try{return await next(e)}finally{if(tracked&&writerRound===round)roundWriterCount--}
    }
    active=true
    const thisRound=round
    let begin
    try {
      try {
        const f = editing.has(e.tool) ? e.file_path || e.notebook_path : ''
        if (editing.has(e.tool) && !f) return await next(e)
        if(!uiBefore){
          const result=await invokeUI($,'before','',thisRound).catch(()=>({enabled:true,rows:[],error:'改动前网页取证失败'}))
          if(round===thisRound){uiBefore=result;if(uiBefore.error)ui=uiBefore}
        }
        begin=await invoke($,'begin',f)
      } catch (err) { warn=clean(err.message); invalidate($) }
      const result=await next(e)
      if (begin?.id) {
        const done = epoch===now && called===mine && !(result?.isError || result?.is_error || result?.deny || result?.result?.isError || result?.result?.is_error || result?.result?.error)
        const id = begin.id
        const out=await invoke($, done?'end':'discard',id,thisRound).catch(err=>{warn=clean(err.message);return null})
        begin = null
        if (epoch===now && thisRound===round && out?.changes) {
          apply(out)
          if(out.changes>0) uiTouched=true
          if (out.skipped) warn='部分文件超过采集体积上限'
          if (selected) await update($)
        } else if (!done) warn='重叠、失败或来源不明的改动未入账'
        invalidate($)
      }
      return result
    } finally {
      if (begin?.id) await invoke($,'discard',begin.id).catch(()=>{})
      active=false
      if(tracked&&writerRound===round)roundWriterCount--
    }
  }).catch(($,e,next)=>{ if (!next.called) return next(e) })
  on('ui.render',{component:'AbovePrompt',plugin:P,surface:'terminal'},async ($,e,next)=>{
    const prev=await next(e)
    if (busy || e.props.isWorking || e.props.hasSurvey || e.props.view?.agentId) return prev
    const {Box,Button}= $.ui.resolve(e)
    const hasChanges=Boolean(data.turn.length||warn||ui.rows?.length||ui.error||ui.pageChanged)
    return Box({flexDirection:'column',children:[prev,Box({gap:1,children:[
      toggleButton(Button,$),
      ...(featureEnabled?[Button({key:'diff-mode',label:reviewLabel(),onPress:()=>toggleReview($)})]:[]),
      ...(featureEnabled&&hasChanges?[Button({key:'changes-open',label:ui.history?'改动记录':ui.rows?.length?'改动记录 · '+ui.rows.length+' 组件':ui.pageChanged?'改动记录 · 页面有变化':'改动记录 · '+data.turn.length+' 文件',onPress:()=>show($)})]:[]),
      ...(featureEnabled?[pickerButton($,Button)]:[]),
    ]})]})
  })
  on('ui.render',{component:'powerlineSegments',plugin:P,surface:'terminal'},($,e)=>{
    const {Box,Button,Text}= $.ui.resolve(e)
    const segment=(color,child)=>Box({backgroundColor:color,children:[child]})
    const band=(color,content)=>({plain:true,children:[Text({color:'#11111b',backgroundColor:color,bold:true,children:[' '+content+' ']})]})
    const hasChanges=Boolean(data.turn.length||warn||ui.rows?.length||ui.error||ui.pageChanged)
    const label=ui.history?'改动记录':ui.rows?.length?'改动记录 '+ui.rows.length+' 组件':ui.pageChanged?'页面变化':data.turn.length?'改动记录 '+data.turn.length:'改动记录'
    const stateColor=featureEnabled?'#a6e3a1':'#a6adc8', stateLabel=featureEnabled?'Diff:开':'Diff:关'
    const pickColor='#94e2d5', historyColor='#b4befe'
    return Box({children:[
      segment(stateColor,Button({key:'diff-toggle',label:stateLabel,onPress:()=>toggleFeature($),...band(stateColor,(featureEnabled?'\uf205':'\uf204')+' '+stateLabel)})),
      ...(featureEnabled?[segment('#f9e2af',Button({key:'diff-mode',label:reviewLabel(),onPress:()=>toggleReview($),...band('#f9e2af',reviewLabel())}))]:[]),
      ...(featureEnabled&&hasChanges&&e.props.extra!==false?[segment(historyColor,Button({key:'changes-powerline',label,onPress:()=>show($),...band(historyColor,'\uf1da '+label)}))]:[]),
      ...(featureEnabled&&e.props.extra!==false?[segment(pickColor,pickerButton($,Button,label=>band(pickColor,'\uf245 '+label)))]:[]),
    ]})
  })
  on('ui.render',{component:'Pane',requestId:P},($,e,next)=>{
    if(e.surface!=='terminal') return next(e)
    const {Box,Button,Text,Raster,Image}=$.ui.resolve(e)
    const cols=e.props.bodyColumns || 50
    const file=rows().find(f=>f.path===selected)
    const t=(s,p={})=>Text({children:[s],wrap:'truncate-end',...p})
    const btn=(key,label,onPress,hotkey)=>Button({key,label,onPress,plain:true,...(hotkey?{hotkey}:{})})
    const row=(children)=>Box({flexDirection:'row',columnGap:2,children})
    const slide=()=>row(swipeStops(cols).map(value=>btn('swipe-'+value,(value===amount?'●':'')+value+'%',()=>swipeAt($,value))))
    const nativePicture=p=>Boolean(Image&&p.native&&(p.png||(mode==='stack'&&p.parts?.length===2)))
    const addImage=(body,key,picture,alt,original=false)=>{
      const one=(k,part,stack=false)=>{
        const grid=comparisonImageGrid(part.dimensions,cols,{stack,maxRows:36})
        const image=Image({key:k+'-image',source:{png:part.png},...grid,alt})
        body.push(original?Button({key:k+'-pixel',label:'放大原图',plain:true,onPress:()=>openOriginal($),children:[image]}):image)
      }
      if(mode==='stack'&&picture.parts?.length===2){
        picture.parts.forEach((part,i)=>{body.push(t(i?'修改后':'修改前',{bold:true}));one(key+'-'+i,part,true)})
      } else if(picture.png)one(key,picture)
    }
    const tabs=()=>row([
      btn('components-tab','组件 '+(ui.rows?.length||0),async()=>{component=true;viewUI=ui.overview?'page':'component';await showElement($)},'7'),
      btn('files-tab','文件 '+data.turn.length,async()=>{uiRevision++;component=false;await update($)},'8'),
      btn('history-tab','历史',()=>showHistory($),'6'),
      btn('close-ui','关闭',()=>$.ui.close({id:P}),'q')
    ])
    if(historyPage!==null){
      const pages=Math.max(1,Math.ceil(historyList.length/historySize))
      const body=[row([btn('history-back','返回本轮',()=>show($),'b'),btn('history-refresh','刷新',()=>showHistory($),'r'),btn('history-close','关闭',()=>$.ui.close({id:P}),'q')]),t('视觉改动历史 · 本项目 / 本会话 · '+historyList.length+' 轮',{bold:true})]
      if(historyError)body.push(t(historyError,{color:'yellow'}))
      else if(!historyList.length)body.push(t('暂无可回看的视觉改动。',{dimColor:true}))
      historyList.slice(historyPage*historySize,(historyPage+1)*historySize).forEach((entry,i)=>{
        const stamp=new Date(entry.capturedAt)
        const label=(Number.isNaN(stamp.valueOf())?'时间未知':stamp.toLocaleString('zh-CN',{hour12:false}))+' · '+clean(entry.route)+' · '+(entry.count?entry.count+' 个组件':'整页变化')
        body.push(btn('history-choice-'+entry.ref,label,()=>openHistory($,entry.ref),String(i+1)))
      })
      if(pages>1)body.push(row([
        ...(historyPage>0?[btn('history-prev','上一页',()=>{uiRevision++;historyPage--;invalidate($)},'[')]:[]),
        t((historyPage+1)+' / '+pages),
        ...(historyPage+1<pages?[btn('history-next','下一页',()=>{uiRevision++;historyPage++;invalidate($)},']')]:[])
      ]))
      return Box({flexDirection:'column',children:body})
    }
    if(component&&ui.enabled) {
      const body=[tabs(),row([
        btn('view-page',(viewUI==='page'?'●':'○')+'整体页面',async()=>{viewUI='page';await showElement($)},'9'),
        btn('view-element',(viewUI==='component'?'●':'○')+'整体组件',async()=>{viewUI='component';await showElement($)},'0')
      ]),t((viewUI==='page'?(ui.whole?'整体页面':'仅视口 · 超出整页尺寸上限'):'整体组件')+' · 修改前 → 修改后',{bold:true})]
      if(ui.history)body.push(t('历史快照（非本轮） · '+clean(ui.route)+' · '+clean(ui.capturedAt||'时间未知'),{color:'yellow'}),row([btn('return-history','返回历史',()=>showHistory($),'b'),btn('return-current','返回本轮',()=>show($))]))
      else if(ui.capturedAt)body.push(t((ui.verified?'本轮验收通过 · ':'本轮 · ')+clean(ui.visualSource||'本地网页采集')+' · '+clean(ui.round)+' · '+clean(ui.capturedAt),{dimColor:true}))
      if(ui.error) body.push(Text({children:['本轮无可用画面：'+ui.error],color:'yellow'}))
      else if(warn&&!ui.history)body.push(t(warn,{color:'yellow'}))
      if(!ui.overview&&!ui.error&&!ui.history)body.push(t('本轮尚无已配对的改动前后画面。',{dimColor:true}))
      for(const issue of (ui.uncertain||[]).slice(0,4))body.push(t('未确认：'+issue.label+' · '+issue.reason,{color:'yellow'}))
      if(ui.overview&&!ui.rows?.length&&!ui.error) body.push(t(ui.pageChanged?'页面有变化，未命中标记组件':'没有可见页面或组件变化',{dimColor:true}))
      for(const [i,f] of (ui.rows||[]).entries()){
        body.push(btn('component-'+i,(element===f.id?'▸ ':'  ')+f.label+' · '+f.kind,async()=>{element=f.id;viewUI='component';await showElement($)},i<2?String(i+1):undefined))
      }
      const current=ui.rows?.find(f=>f.id===element)
      if((viewUI==='page'&&ui.overview)||(viewUI==='component'&&current)){
        body.push(row(modes.map(([k,v],i)=>btn('u-mode-'+k,(mode===k?'●':'○')+v,()=>setMode($,k),String(i+3)))))
        if(mode==='swipe') body.push(slide())
        body.push(btn('view-original','放大原图',()=>openOriginal($),'z'))
      }
      if(viewUI==='page' && ui.overview) {
        body.push(t(ui.rows?.length?'框号与列表对应 · 点组件即可切换':'保留全页上下文',{dimColor:true}))
        if(uiDetail?.error) body.push(t(uiDetail.error,{color:'yellow'}))
        else if(uiDetail?.rgb){
          const pixels=uiDetail
          if(nativePicture(pixels)){
            if(mode==='split') body.push(t('修改前 · 修改后',{dimColor:true}))
            addImage(body,'overview-image',pixels,'整页对比：点「放大原图」查看',true)
          } else if(Raster) body.push(Raster({key:'overview-raster',...raster(pixels.rgb,cols)}))
        } else body.push(t('读取整页截图…',{dimColor:true}))
      } else if(current && viewUI==='component') {
        body.push(t(current.note,{dimColor:true}))
        if(uiDetail?.error) body.push(t(uiDetail.error,{color:'yellow'}))
        else if(uiDetail?.rgb) {
          const pixels=uiDetail
          if(nativePicture(pixels)){
            if(mode==='split') body.push(t('修改前 · 修改后',{dimColor:true}))
            addImage(body,'component-image',pixels,'组件对比：点「放大原图」查看',true)
          } else if(Raster) body.push(Raster({key:'component-raster',...raster(pixels.rgb,cols)}))
        } else body.push(t('读取组件前后图…',{dimColor:true}))
      }
      if(viewUI==='component'&&!current&&!ui.error) body.push(t('没有可选择的改动组件',{dimColor:true}))
      return Box({flexDirection:'column',children:body})
    }
    const body=[...(ui.enabled?[tabs()]:[row([btn('history-tab','历史',()=>showHistory($),'6')])]),row([
      btn('turn','本轮 '+data.turn.length,()=>setScope($,'turn'),'1'),
      btn('all','会话 '+data.all.length,()=>setScope($,'all'),'2'),
      btn('refresh','刷新',async()=>{try{apply(await invoke($,'list'))}catch(err){warn=clean(err.message)};await update($)},'r'),
      btn('close','关闭',()=>$.ui.close({id:P}),'q')
    ]),t((scope==='turn'?'最近有改动的一轮 · 首次→末次':'会话 · 单文件首次→末次')+(data.compacted?'（已裁剪旧历史）':''),{dimColor:true})]
    if(warn) body.push(t(warn,{color:'yellow'}))
    if(!rows().length) body.push(t('暂无可配对的改动',{dimColor:true}))
    rows().slice(offset,offset+5).forEach((f,i)=>body.push(btn('file-'+i,(f.path===selected?'▸ ':'  ')+(f.image?'图 ':'文 ')+f.path,async()=>{selected=f.path;await update($)})))
    if(rows().length>5) body.push(row([
      btn('previous-files','上一页',()=>{offset=Math.max(0,offset-5);invalidate($)}),
      btn('next-files','下一页',()=>{offset=Math.min(rows().length-1,offset+5);invalidate($)})
    ]))
    if(file) {
      body.push(t(clean(file.path),{bold:true}))
      if(file.image) {
        body.push(row(modes.map(([k,v],i)=>btn('mode-'+k,(mode===k?'●':'○')+v,()=>setMode($,k),String(i+3)))))
        body.push(t(comparisonCaption(mode),{dimColor:true}))
        if(mode==='swipe') body.push(slide())
      }
      if (!detail) body.push(t('读取前后版本…',{dimColor:true}))
      else if (detail.error) body.push(t(detail.error,{color:'yellow'}))
      else if (detail.rgb && Raster) {
        body.push(t(detail.total ? '变化 '+detail.n+'/'+detail.total+' 像素 · '+(100*detail.n/detail.total).toFixed(2)+'%' : '新增／删除或尺寸不一致，未计算像素比例',{dimColor:true}))
        if(nativePicture(detail)){
          addImage(body,'changes-image',detail,'没有原生图片，请用支持图片的终端')
        } else body.push(Raster({key:'changes-preview',...raster(detail.rgb,cols)}))
      } else if (detail.lines) {
        for (const line of detail.lines.slice(0,50)) body.push(t(line,{color:line.startsWith('+')?'green':line.startsWith('-')?'red':undefined}))
      }
    }
    return Box({flexDirection:'column',children:body})
  })
}
function raster(encoded, max) {
  const src=Uint8Array.fromBase64(encoded), w=src[0], h=src[1]
  const columns=Math.max(1,Math.min(w,max)), rows=Math.max(1,Math.ceil(h*columns/w/2))
  const cells=[]
  const px=(x,y)=>{
    const at=2+(Math.min(h-1,Math.floor(y*h/(2*rows)))*w+Math.floor(x*w/columns))*3
    return (src[at]<<16)|(src[at+1]<<8)|src[at+2]
  }
  for(let y=0;y<rows;y++) for(let x=0;x<columns;x++) cells.push(0x2580,px(x,y*2),px(x,y*2+1))
  return {columns,rows,cells:new Uint8Array(Uint32Array.from(cells).buffer).toBase64()}
}
async function invoke($, op, arg='', sub='') {
  const cwd=await $.session.cwd(), sid=await $.session.id()
  if (!cwd || !sid) throw Error('无可关联的会话')
  const r=await $.process.run(['node','-e',captureCode,'--',op,cwd,sid,arg,sub],{cwd,timeoutMs:12000})
  if (r.exitCode!==0 || r.isStdoutTruncated) {
    const msg=r.stderr?.match(/Error: ([^\n]+)/)?.[1]
    throw Error(msg || '无法读取本地差异记录')
  }
  return JSON.parse(r.stdout)
}

