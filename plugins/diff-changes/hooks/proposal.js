import {reviewProfileSource} from './review-profile.js'
import {getInstalledImageBin} from './rust-install-path.js'
import {frontendBinding} from './powerline-picker.js'
import {withOptionalRust} from './rust-image.js'
import {createViewMemo} from './view-memo.js'
import {comparisonLayouts, comparisonCaption, comparisonImageGrid} from './layouts.js'
import { proposalModes } from './proposal-modes.js'
import { componentCode } from './components.js'
import { renderer } from './preview.js'
import { overviewRenderer } from './overview.js'
const PANE='diff-changes-pending'
function fileProposal(){
  const fs=require('node:fs'), path=require('node:path'), {createHash}=require('node:crypto')
  const [cwd,op,raw]=process.argv.slice(1), req=JSON.parse(raw)
  const profile=reviewProfile(cwd,process.env,req.force===true,req.file)
  if(!profile.enabled){process.stdout.write(JSON.stringify({disabled:true}));return}
  if(op==='profile'){process.stdout.write(JSON.stringify({enabled:true}));return}
  const root=fs.realpathSync(cwd), file=path.resolve(root,req.file), rel=path.relative(root,file)
  const emit=x=>process.stdout.write(JSON.stringify(x))
  const pStatic=(r,s)=>path.relative(r,path.resolve(r,s)).split(path.sep).join('/')+'/'
  const hash=x=>createHash('sha256').update(x).digest('hex')
  if(!rel||rel.startsWith('..')||rel.split(path.sep).some(s=>s.startsWith('.')||/^(node_modules|dist|vendor)$/i.test(s)||/(secret|credential|token)/i.test(s))) throw Error('target outside proposal scope')
  if(fs.realpathSync(path.dirname(file))!==path.dirname(file)) throw Error('symlink parent')
  let before=null, id=null
  try{
    const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK|fs.constants.O_NOFOLLOW)
    try{
      const st=fs.fstatSync(fd)
      if(!st.isFile()||st.size>24576) throw Error('unsupported file size or type')
      const bytes=fs.readFileSync(fd)
      if(bytes.length>24576||bytes.includes(0)) throw Error('not a small text file')
      before=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
      id=[st.dev,st.ino,hash(bytes)].join(':')
    }finally{fs.closeSync(fd)}
  }catch(e){if(e.code!=='ENOENT') throw e}
  if(op==='check') return emit({ok:id===req.id})
  let after
  if(req.tool==='Write') {
    if(typeof req.content!=='string') throw Error('missing content')
    after=req.content
  } else {
    if(before===null||before.includes('\r')||before.startsWith('\uFEFF')||typeof req.old!=='string'||!req.old||typeof req.newText!=='string') throw Error('unsupported Edit input')
    const i=before.indexOf(req.old)
    if(i<0||(!req.all&&i!==before.lastIndexOf(req.old))) throw Error('edit not exact')
    after=req.all?before.replaceAll(req.old,()=>req.newText):before.replace(req.old,()=>req.newText)
  }
  if(Buffer.byteLength(after)>24576||after.includes('\0')||after===before) throw Error('empty, binary or oversized proposal')
  const {mkdtempSync,writeFileSync,rmSync}=fs
  const dir=mkdtempSync(path.join(require('node:os').tmpdir(),'cc-diff-'))
  try {
    writeFileSync(path.join(dir,'before'),before??'',{mode:0o600})
    writeFileSync(path.join(dir,'after'),after,{mode:0o600})
    const {spawnSync}=require('node:child_process')
    const result=spawnSync('diff',['-u','--label',before===null?'/dev/null':'a/'+rel,'--label','b/'+rel,'before','after'],{cwd:dir,encoding:'utf8',timeout:1200})
    if(result.status!==1) throw Error('diff not available')
    const lines=result.stdout.split('\n')
    const visual=process.env.CLAUDE_DIFF_APPROVAL_HTML
    const opt=visual && rel===visual && /\.html?$/i.test(rel) && before!==null
    const stage=process.env.CLAUDE_DIFF_APPROVAL_STATIC_ROOT, asset=stage&&rel.startsWith(pStatic(root,stage))&&/\.css$/i.test(rel)&&before!==null
    const source=!!process.env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY && rel.startsWith(pStatic(root,process.env.CLAUDE_DIFF_APPROVAL_SOURCE_ROOT||'src')) && /\.(vue|jsx|tsx|svelte|ts|js|css)$/i.test(rel) && before!==null
    emit({id,rel,lines,visual:opt||asset||source?{before,after,asset:!!asset,source,file:rel}:null})
  }finally{rmSync(dir,{recursive:true,force:true})}
}
const proposalCode=reviewProfileSource+'('+fileProposal.toString()+')()'
const redraw=$=>$.ui.invalidate('ui.render')
async function invokeProposal($,cwd,op,args){
      const raw=JSON.stringify(args)
      if(raw.length>115000) throw Error('proposal too large')
      const r=await $.process.run(['node','-e',proposalCode,'--',cwd,op,raw],{cwd,timeoutMs:2500})
      if(r.exitCode!==0||r.isStdoutTruncated) throw Error('proposal unavailable')
      return JSON.parse(r.stdout)
    }
const cleanReview=s=>String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'�')
function numberDiff(lines) {
  let a=null,b=null
  return lines.map((raw,i)=>{
    const text=cleanReview(raw)
    const h=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if(h){a=Number(h[1]);b=Number(h[2]);return {text}}
    if(i<2||a===null) return {text}
    if(text[0]==='-') return {text,n:a++,side:'original'}
    if(text[0]==='+') return {text,n:b++,side:'proposed'}
    if(text[0]===' ') return {text,n:b++,side:'proposed',old:a++}
    return {text}
  })
}
async function drawMode($,cwd,mode,level,shot){
  const args=[String(level),shot.focus.before.png,shot.focus.after.png]
  return withOptionalRust(mode,args,{
    getImageBin:()=>getInstalledImageBin($,cwd),getCwd:()=>cwd,
    nativeRun:argv=>$.process.run(argv,{cwd,timeoutMs:900})
  },async()=>{
    const r=await $.process.run(['python3','-c',proposalModes,mode,...args],{cwd,timeoutMs:3500})
    if(r.exitCode!==0||r.isStdoutTruncated) return {error:true}
    return JSON.parse(r.stdout)
  })
}
export function registerProposal(on,isEnabled=()=>true) {
  const modeMemo=createViewMemo({limit:6,budget:600000})
  let viewEpoch=0
  let pending=null, tab='page', zoom=null, line=null, busy=false
  let mode='split',level=50,rendered=null,rev=0,pick=0
  on('tool.call',{tool:['Edit','Write','MultiEdit','NotebookEdit']},async ($,e,next)=>{
    if(!isEnabled())return next(e)
    const cwd=await $.session.cwd()
    if(e.tool!=='Edit'&&e.tool!=='Write')return {deny:'当前项目要求逐次预览。请用 Edit 或 Write 单独提出改动；不要改用脚本直接写入。'}
    if(e.agentId||busy) return {deny:'已有待审改动或调用来自子代理。不要改用其他工具绕过；请等待后再逐项提出。'}
    busy=true // Reserve the one approval pane before any further await.
    try{
      const sid=await $.session.id()
      const portBinding=await frontendBinding($).catch(()=>null)
      const detectedArgs=portBinding?[JSON.stringify(portBinding)]:[]
      const req={force:true,tool:e.tool,file:e.file_path,old:e.old_string,newText:e.new_string,all:e.replace_all,content:e.content}
      const plan=await invokeProposal($,cwd,'plan',req)
      pending={...plan,numbered:numberDiff(plan.lines),pictures:null,cwd,loading:!!plan.visual};pick=0;mode='split';level=50;rendered=null;rev++; tab='code';zoom=null;line=null
      const opened=await $.ui.open({id:PANE,title:'待审批差异',columns:86,rows:29,focus:true,closeOnEscape:true})
      redraw($)
      if(!opened?.isPlaced) return {deny:'终端暂未显示待审面板。请加宽终端后重新提出编辑。'}
      let pictures=null, catalog=null, index=0
      const readCatalog=async()=>{
        const r=await $.process.run(['node','-e',componentCode,'--','scenes',cwd,sid,'pending',JSON.stringify({file:plan.rel}),...detectedArgs],{cwd,timeoutMs:2500})
        if(r.exitCode!==0||r.isStdoutTruncated)throw Error('无法读取审阅场景配置')
        const result=JSON.parse(r.stdout)
        if(result.error)throw Error(result.error)
        if(!Array.isArray(result.scenarios))throw Error('无法读取审阅场景配置')
        return result
      }
      const active=()=>catalog?.scenarios[index]??null
      const switchLabel='切换审阅场景'
      const resetView=()=>{
        modeMemo.clear();viewEpoch++
        zoom=null;line=null;pick=0;mode='split';level=50;rendered=null;rev++;tab='code'
      }
      // Never persist screenshots beyond this Edit/Write proposal. Retain at
      // most three successful scenes and at most 1.5M serialized characters.
      const cache=new Map()
      let cacheSize=0
      const discard=(key)=>{
        const entry=cache.get(key)
        if(entry){cacheSize-=entry.size;cache.delete(key)}
      }
      const remember=(key,value,size)=>{
        discard(key)
        if(size>750000)return
        while(cache.size>=3||cacheSize+size>1500000)discard(cache.keys().next().value)
        cache.set(key,{value,size});cacheSize+=size
      }
      const checkInput=async(evidence,scene)=>{
        try{
          const checks=JSON.stringify({file:plan.rel,sourceStamp:evidence.buildStats?.stamp,visualStamp:evidence.visualStamp,asset:!!plan.visual?.asset&&!plan.visual?.source,scenario:scene,scenarioRevision:catalog.revision})
          const checked=await $.process.run(['node','-e',componentCode,'--','check-approval',cwd,sid,'pending',checks,...detectedArgs],{cwd,timeoutMs:5200})
          if(checked.exitCode!==0||checked.isStdoutTruncated)return 'unknown'
          const outcome=JSON.parse(checked.stdout)
          return outcome.ok===true?'current':outcome.ok===false&&!outcome.error?'changed':'unknown'
        }catch{return 'unknown'}
      }
      const checkFile=()=>invokeProposal($,cwd,'check',{force:true,file:req.file,id:plan.id})
      const matches=(evidence,scene)=>evidence?.scenario===scene&&evidence.scenarioRevision===catalog.revision
      const canApplyVisually=evidence=>!!(evidence?.page&&evidence.native&&!evidence.error&&evidence.visualEligible!==false)
      const update=async()=>{
        resetView()
        pictures=null
        const selected=active(), key=selected?.id??null
        const cached=cache.get(key)
        pending={...pending,pictures,scene:selected,loading:true,validating:!!cached}
        redraw($)
        if(cached){
          if(!(await checkFile().catch(()=>null))?.ok)return '原文件已变化或无法重新验明，未写入。请重新生成提案。'
          const status=matches(cached.value,key)?await checkInput(cached.value,key):'unknown'
          if(status==='current'){
            pictures=cached.value
            remember(key,pictures,cached.size)
          }else{
            cache.clear();cacheSize=0
            const current=await readCatalog().catch(()=>null)
            if(!current||current.revision!==catalog.revision)return '审阅场景配置已变化或无法重新验明，旧预览作废；未写入。'
            if(status==='unknown')pictures={error:'未能重新验证缓存画面，已隐藏旧图。本次仅可审阅代码。'}
          }
          pending={...pending,validating:false}
          redraw($)
        }
        if(!pictures){
          const args=JSON.stringify({...plan.visual,scenario:key,scenarioRevision:catalog.revision,renderer,overviewRenderer})
          try {
            const r=await $.process.run(['node','-e',componentCode,'--','proposal',cwd,sid,'pending',args,...detectedArgs],{cwd,timeoutMs:plan.visual.source?23500:18000})
            if(r.exitCode===0&&!r.isStdoutTruncated)pictures=JSON.parse(r.stdout)
            if(pictures?.page&&!matches(pictures,key))pictures={error:'场景与当前预览不一致，本次仅可审阅代码。'}
            if(canApplyVisually(pictures)&&pictures.visualEligible===true&&pictures.visualStamp&&(!plan.visual.source||pictures.buildStats?.stamp))remember(key,pictures,r.stdout.length)
          }catch{pictures={error:'视觉预览超时或失败，只能审阅代码差异。'}}
        }
        if(!pictures?.page&&!pictures?.error)pictures={error:'没有生成可核对的视觉预览，只能审阅代码差异。'}
        if(pictures?.page&&pictures.native&&!pictures.error)tab='page'
        pending={...pending,pictures,loading:false,validating:false}
        redraw($)
      }
      if(plan.visual){
        try{catalog=await readCatalog()}catch(e){pictures={error:cleanReview(e.message)}}
        if(catalog){const invalid=await update();if(invalid)return {deny:invalid}}
        else {pending={...pending,pictures,loading:false};redraw($)}
      }
      const sceneTitle=scene=>scene?'｜'+cleanReview(scene.label)+' '+scene.width+'×'+scene.height:''
      for (;;) {
        const selected=active()
        const applyLabel=canApplyVisually(pictures)?'应用改动':'仅按代码应用'
        const options=[applyLabel,'取消提案','批注并返工',...(catalog?.scenarios.length>1?[switchLabel]:[])]
        const answer=await $.ui.ask('审阅 '+cleanReview(plan.rel)+sceneTitle(selected)+'（尚未写入）', options).catch(()=>null)
        if(answer===applyLabel) break
        if(answer===switchLabel&&catalog?.scenarios.length>1){
          const names=catalog.scenarios.map((s,i)=>(i+1)+'. '+cleanReview(s.label)+' · '+s.width+'×'+s.height+(i===index?'（当前）':''))
          const question='选择审阅场景（只重新预览，不写入文件）'
          let choice
          if(names.length<=3){
            choice=await $.ui.ask(question,[...names,'返回审批']).catch(()=>null)
          }else{
            const groups=['场景 1–3'+(index<3?'（含当前）':''),'场景 4–'+names.length+(index>=3?'（含当前）':'')]
            for(;;){
              const group=await $.ui.ask(question,[...groups,'返回审批']).catch(()=>null)
              const n=groups.indexOf(group)
              if(n<0){choice=group;break}
              choice=await $.ui.ask(question,n===0?[...names.slice(0,3),'返回场景分组']:[...names.slice(3),'返回场景分组']).catch(()=>null)
              if(choice!=='返回场景分组')break
            }
          }
          if(!choice)return {deny:'已关闭场景选择，本次提案未写入。'}
          const nextIndex=names.indexOf(choice)
          if(nextIndex>=0&&nextIndex!==index){index=nextIndex;const invalid=await update();if(invalid)return {deny:invalid}}
          continue
        }
        if(answer!=='批注并返工') return {deny:'已取消本次提案，没有写入文件。'}
        const scope=(tab==='code'&&line ? (line.side==='original'?'原文件':'候选稿')+'第 '+line.n+' 行'
          :tab==='component'&&pictures?.choices?.[pick]?.name ? '组件「'+cleanReview(pictures.choices[pick].name)+'」'
          :tab==='page'?'整页预览':'文件差异')+sceneTitle(selected)
        const comment=await $.ui.ask('批注目标：'+scope+'。选「Type something else」填写批注。', ['返回审批','丢弃提案']).catch(()=>null)
        if(comment==='返回审批') continue
        if(comment==='丢弃提案'||!comment) return {deny:'已取消本次提案，没有写入文件。'}
        const note=cleanReview(comment).trim().slice(0,1600)
        if(!note) continue
        return {deny:'用户要求返工。旧提案已丢弃，原文件未写入。请根据批注提出新版，重新等待审批；不要沿用旧审批或换工具写入。批注：'+JSON.stringify({file:plan.rel,anchor:scope,scene:selected?.id??null,note})}
      }
      if(catalog){
        const current=await readCatalog().catch(()=>null)
        if(!current||current.revision!==catalog.revision)return {deny:'审阅场景配置已变化，旧预览作废；未写入，请重新生成提案。'}
      }
      if(pictures?.visualStamp&&await checkInput(pictures,active()?.id??null)!=='current')
        return {deny:'源码、页面壳、依赖清单、定位规则或视觉输入已变化，旧预览作废；未写入，请重新生成提案。'}
      if(!(await checkFile()).ok) return {deny:'原文件已变化，没有写入。请重新生成提案。'}
      if(!isEnabled())return {deny:'Diff 开关已变化，旧审批不再应用；本次未写入。'}
      return await next(e)
    }catch {
      if(!next.called) return {deny:'无法准备或显示可靠的审批预览；未写入。'}
      throw Error('Claude 没有完成这次编辑')
    } finally {
      pending=null;rendered=null;rev++;redraw($)
      modeMemo.clear();try{await $.ui.close({id:PANE})}catch{}finally{busy=false}
    }
  }).catch(($,e,next)=>{if(!next.called) return {deny:'审批异常或超时，未写入。'}})
  on('ui.render',{component:'Pane',requestId:PANE},($,e,next)=>{
    if(!pending||e.surface!=='terminal') return next(e)
    const {Box,Button,Text,Image}= $.ui.resolve(e), cols=e.props.bodyColumns||48
    const label=(key,v)=>Button({key,label:(tab===key?'● ':'')+v,onPress:()=>{tab=key;zoom=null;line=null;mode='split';rendered=null;rev++;redraw($)}})
    const text=(v,props={})=>Text({children:[v],...props})
    const views=[label('page','整体页面'),label('component','完整组件'),label('code','代码差异')]
    const out=[text('仅预览 · 尚未写入',{bold:true}),Box({flexDirection:'row',columnGap:2,children:views}),text(pending.rel)]
    if(pending.scene)out.push(text('场景：'+cleanReview(pending.scene.label)+' · '+pending.scene.width+'×'+pending.scene.height,{bold:true}))
    if(pending.pictures?.visualSource)out.push(text('画面来源：'+pending.pictures.visualSource+'，不是运行中页面的实拍。',{dimColor:true}))
    if(pending.pictures?.visualEligible===false&&!pending.pictures.error)out.push(text((pending.pictures.visualReason||'组件身份未确认。')+'本次仅按代码审批。',{color:'yellow'}))
    if(pending.loading)out.push(text(pending.validating?'正在核验已查看场景…':'正在构建和渲染前后版本…',{dimColor:true}))
    if(pending.pictures?.page&&!pending.pictures.native)out.push(text('未识别为受测图片终端，本次仅按代码审批。',{color:'yellow'}))
    if(pending.pictures?.error) out.push(text(pending.pictures.error,{color:'yellow'}))
    if(tab==='code'){
      out.push(text(line?'批注目标：'+(line.side==='original'?'原文件':'候选稿')+'第 '+line.n+' 行':'点行号，把批注定位到这一行。',{dimColor:true}))
      for(const [i,ln] of pending.numbered.entries()){
        const value=text(ln.text,{color:ln.text.startsWith('+')?'green':ln.text.startsWith('-')?'red':undefined})
        out.push(ln.n===undefined?value:Box({flexDirection:'row',columnGap:1,children:[
          Button({key:'line-'+i,label:(line===ln?'●':'')+ln.n,onPress:()=>{line=ln;redraw($)}}),value]}))
      }
    }else{
      const info=pending.pictures
      const shot=tab==='component'?info?.choices?.[pick]:info?.page
      if(info?.uncertain?.length) out.push(text(info.uncertain.length+' 处定位不确定，不判为组件改动。',{color:'yellow'}))
      if(info?.buildStats) out.push(text('原稿构建 '+info.buildStats.baselineMs+' ms · 候选增量 '+info.buildStats.candidateMs+' ms',{dimColor:true}))
      if(tab==='page'&&info?.whole===false) out.push(text('仅当前视口（页面超出整页尺寸限制）',{dimColor:true}))
      if(tab==='component'&&info?.choices?.length>1) out.push(Box({flexDirection:'column',children:info.choices.map((c,i)=>Button({
        key:'component-choose-'+i,label:(i===pick?'● ':'')+c.name,onPress:()=>{pick=i;mode='split';zoom=null;rendered=null;rev++;redraw($)}
      }))}))
      if(tab==='component'&&info?.changed>info?.choices?.length) out.push(text('部分组件未单列，请结合整页核对。',{dimColor:true}))
      if(!Image||!shot?.png) out.push(text(tab==='component'&&info?.page?'没有可确认的组件，仍可查看整页或代码差异。':'这次没有画面预览，请查看代码差异。'));
      else {
        const select=async (kind,percent)=>{
          if(!pending||!shot.focus) return
          const n=++rev, cwd=pending.cwd
          const key=[viewEpoch,tab,pick,kind,kind==='swipe'?percent:50].join(':')
          const hit=modeMemo.get(key)
          mode=kind;level=percent;zoom=null;rendered=hit??null;redraw($)
          if(kind==='split'||kind==='stack'||hit) return
          const outcome=await modeMemo.load(key,()=>drawMode($,cwd,kind,percent,shot)).catch(()=>({error:true}))
          if(n===rev&&pending){rendered=outcome;redraw($)}
        }
        const selectZoom=(key,v)=>Button({key:'zoom-'+key,label:(zoom===key?'● ':'')+v,onPress:()=>{zoom=key;redraw($)}})
        if(shot.focus) {
          out.push(Box({flexDirection:'row',columnGap:1,children:comparisonLayouts.map(([key,label])=>Button({
            key:'style-'+key,label:(!zoom&&mode===key?'● ':'')+label,onPress:()=>select(key,level)
          }))}))
          out.push(Box({flexDirection:'row',columnGap:2,children:[selectZoom(null,'返回对比'),selectZoom('before','放大原稿'),selectZoom('after','放大候选稿')]}))
        }
        const adjustable=!zoom&&mode==='swipe'
        if(adjustable) out.push(Box({flexDirection:'row',columnGap:1,children:swipeStops(cols).map(p=>Button({key:'slide-'+p,label:(level===p?'●':'')+p+'%',plain:true,onPress:()=>select('swipe',p)}))}))
        const stage=zoom==='before'?'原稿（放大）':zoom==='after'?'候选稿（放大）'
          :comparisonCaption(mode,'原稿','候选稿')
        out.push(text(tab==='component'?shot.name+' · '+stage:stage,{dimColor:true}))
        const active=zoom&&shot.focus?.[zoom]?shot.focus[zoom]:mode==='split'?shot:rendered
        const draw=(id,frame,stack=false,onPress=null)=>{
          const grid=comparisonImageGrid(frame.dimensions,cols,{stack,maxRows:zoom?54:35})
          const image=Image({key:id+'-image',source:{png:frame.png},...grid,alt:'当前终端不支持图片预览'})
          out.push(onPress?Button({key:id,plain:true,label:'放大',onPress,children:[image]}):image)
        }
        const click=v=>()=>{zoom=zoom?null:v;redraw($)}
        if(!zoom&&mode==='stack'&&shot.focus){
          for(const key of ['before','after']){
            out.push(text(key==='before'?'原稿':'候选稿',{dimColor:true}))
            draw('pending-stack-'+key,shot.focus[key],true,click(key))
          }
        }else if(active?.png){
          if(shot.flags?.length)out.push(text(shot.flags.join('；'),{dimColor:true}))
          draw('pending-view-'+(pending.scene?.id??'legacy')+'-'+tab+'-'+pick+'-'+(zoom??mode)+'-'+level,active,Boolean(zoom),shot.focus?click('after'):null)
        }else out.push(text(rendered?.error?'无法生成这张对比图，请切回并排。':'正在生成对比…',{dimColor:true}))
      }
    }
    return Box({flexDirection:'column',children:out})
  })
}
