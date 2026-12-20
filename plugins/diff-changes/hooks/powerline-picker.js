import {ensureFrontend,inspectFrontend} from './dev-server.js'
import {discoverFrontend} from './frontend-detect.js'
import { pickerSource } from './picker-core.js'
import {existingPickerSource} from './existing-picker.js'
const COMMAND='diff-pick-component'
const CANCEL_COMMAND='diff-cancel-picker'
const STATUS_COMMAND='diff-picker-status'
const PANE='diff-picker-status'
const DEFAULT_RULES='.claude/component-diff.json'

function pickerWorker(){
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
  const [op,raw]=process.argv.slice(1), input=JSON.parse(raw||'{}')
  const say=x=>process.stdout.write(JSON.stringify(x))
  const report=e=>{
    const raw=String(e?.message||'')
    if(e?.code?.startsWith('DIFF_PLAYWRIGHT_'))return raw
    if(/browserType\.launch|headless|headed|display|executable doesn.t exist/i.test(raw))return '无法启动 Chromium；检查完整浏览器路径和桌面会话。'
    if(/^(已取消|点选超时|只能|只支持|组件|规则|无法打开|目标|页面|该页|视口|该前端|该项目|前端|Windows|浏览器)/.test(raw))return raw.split('\n')[0].slice(0,240)
    return '点选未完成，没有取得保存回执。'
  }
  const temp=fs.realpathSync(os.tmpdir())
  function control(name){
    if(!/^cc-picker-[A-Za-z0-9]{6}$/.test(name||''))throw Error('无效的点选会话')
    const dir=path.join(temp,name), st=fs.lstatSync(dir)
    if(!st.isDirectory()||fs.realpathSync(dir)!==dir||(typeof process.getuid==='function'&&st.uid!==process.getuid()))throw Error('无效的点选会话')
    return dir
  }
  async function main(){
    if(op==='prepare'){
      const realRoot=fs.realpathSync(process.cwd())
      let resolved
      if(input.url){
        const front=fs.realpathSync(path.resolve(realRoot,input.front||'.'))
        if(front!==realRoot&&!front.startsWith(realRoot+path.sep))throw Error('前端目录必须在当前项目内')
        if(!fs.statSync(front).isDirectory())throw Error('前端目录必须是真实的项目子目录')
        const inspection=await inspectFrontend(input.url,{marker:input.marker})
        resolved={url:input.url,front,inspection,command:input.command}
      }else resolved=await discoverFrontend(realRoot,{front:input.front,marker:input.marker,command:input.command})
      if(resolved.error||resolved.inspection.kind==='error'){say({error:resolved.error||resolved.inspection.message});return}
      const dir=fs.mkdtempSync(path.join(temp,'cc-picker-'))
      say({...resolved,name:path.basename(dir)})
      return
    }
    const dir=control(input.name), state=path.join(dir,'status'), cancelled=path.join(dir,'cancel')
    if(op==='status'){say({status:fs.existsSync(state)?fs.readFileSync(state,'utf8'):'等待浏览器启动'});return}
    if(op==='cancel'){fs.writeFileSync(cancelled,'1',{flag:'a',mode:0o600});say({ok:true});return}
    if(op==='cleanup'){fs.rmSync(dir,{recursive:true,force:true});say({ok:true});return}
    if(op!=='execute')throw Error('未知点选操作')
    const ctrl=new AbortController(), check=()=>{if(fs.existsSync(cancelled))ctrl.abort()}
    check()
    const timer=setInterval(check,160);timer.unref()
    let run,result,stopFrontend
    const phase=value=>fs.writeFileSync(state,value,{mode:0o600})
    try{
      let env
      if(input.environment){
        try{env=JSON.parse(input.environment)}catch{throw Error('前端环境配置应为 JSON 对象')}
        if(!env||typeof env!=='object'||Array.isArray(env))throw Error('前端环境配置应为 JSON 对象')
      }
      const project=fs.realpathSync(process.cwd()), front=fs.realpathSync(input.front)
      if ((front!==project&&!front.startsWith(project+path.sep))||!fs.statSync(front).isDirectory())throw Error('前端目录必须在当前项目内')
      if(input.fingerprint){
        const file=path.join(front,'package.json'), st=fs.lstatSync(file)
        if(!st.isFile()||st.size>131072||require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==input.fingerprint)
          throw Error('前端启动清单已变更，请重新点选确认')
      }
      phase('正在检查地址、等待真实项目就绪…')
      stopFrontend=await ensureFrontend(input.url,input.command,{cwd:front,marker:input.marker,existingProof:input.proof,requireAbsent:input.autoStart,signal:ctrl.signal,env})
      if(input.reuse===true){
        result=await pickExistingChrome(input.url,input.output,{timeoutMs:270000,readySelector:input.ready,marker:input.marker,signal:ctrl.signal,onPhase:phase})
      }else{
      phase('正在打开 Chromium 并等页面组件挂载…')
      run=await pick(input.url,input.output,{timeoutMs:270000,dependencyDir:front,readySelector:input.ready,marker:input.marker,expectedProof:stopFrontend?null:input.pageProof,signal:ctrl.signal})
      phase('浏览器已就绪；在那里点选并保存。')
      result=await run.done
      }
    }catch(e){result={error:report(e)}}
    finally{
      clearInterval(timer)
      await run?.browser.close().catch(()=>{})
      await stopFrontend?.()
    }
    say({...result,temporary:!!stopFrontend})
  }
  main().catch(e=>say({error:report(e)}))
}
const code=pickerSource+';'+existingPickerSource+';const inspectFrontend='+inspectFrontend.toString()+';const ensureFrontend='+ensureFrontend.toString()+';const discoverFrontend='+discoverFrontend.toString()+';('+pickerWorker.toString()+')()'
const safe=s=>String(s??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,150)
let running=false,status='',control=null,cancelledLocally=false
const knownFrontends=new Map()
const bindingKey=(cwd,sid)=>JSON.stringify([cwd,sid])
export async function pickedFrontend($){
  const cwd=await $.session.cwd(),sid=await $.session.id()
  return cwd&&sid?knownFrontends.get(bindingKey(cwd,sid))||null:null
}
export async function frontendBinding($){
  const explicit=(await $.env.get('CLAUDE_DIFF_UI_URL'))||''
  const cwd=await $.session.cwd(),sid=await $.session.id()
  const binding=cwd&&sid?knownFrontends.get(bindingKey(cwd,sid)):null
  return binding?.requestedURL===explicit&&(!explicit||binding.url!==binding.requestedURL)?binding:null
}
function rememberFrontend(cwd,sid,target){
  if(!cwd||!sid)return
  const k=bindingKey(cwd,sid)
  knownFrontends.delete(k)
  if(knownFrontends.size>=24)knownFrontends.delete(knownFrontends.keys().next().value)
  knownFrontends.set(k,target)
}
const launchState={plugin:'diff-changes',key:'pickerLaunch'}
async function activeState($){
  const st=await $.state.get(launchState)
  const v=st.value
  return {version:st.version,value:v&&v.expires>Date.now()?v:null}
}
const redraw=$=>$.ui.invalidate('ui.render')
async function pickerCall($,cwd,op,input,timeoutMs=4500){
  const raw=JSON.stringify(input)
  if(raw.length>56000)throw Error('点选参数太长')
  const response=await $.process.run(['node','-e',code,'--',op,raw],{cwd,timeoutMs})
  if(response.exitCode!==0||response.isStdoutTruncated) throw Error('点选助手未返回结果')
  return JSON.parse(response.stdout)
}
async function openStatus($){
  try{await $.ui.open({id:PANE,title:'点选组件',columns:58,rows:8,closeOnEscape:true})}catch{}
}
async function launch($){
  if(running){await refresh($);await openStatus($);return}
  const existing=await activeState($)
  if(existing.value){await refresh($);await openStatus($);return}
  const id=String(Date.now())+'-'+Math.random().toString(36).slice(2)
  const expires=Date.now()+365000
  const owned=await $.state.set(launchState,{id,expires,control:null,cancelled:false},{ifVersion:existing.version})
  if(!owned.isSet){await refresh($);await openStatus($);return}
  running=true;control=null;cancelledLocally=false
  status='正在检查本机页面与项目归属…';redraw($)
  try{
    await openStatus($)
    try{await $.ui.toast('正在检查前端。可用 /diff-picker-status 查看，/diff-cancel-picker 取消。')}catch{}
    const explicitURL=await $.env.get('CLAUDE_DIFF_UI_URL')
    const cwd=await $.session.cwd()
    if(!cwd){status='找不到当前 Claude 项目的目录。';return}
    const front=(await $.env.get('CLAUDE_DIFF_UI_FRONTEND_DIR'))||''
    const marker=(await $.env.get('CLAUDE_DIFF_UI_PROJECT_MARKER'))||''
    const output=(await $.env.get('CLAUDE_DIFF_UI_RULES'))||DEFAULT_RULES
    const command=(await $.env.get('CLAUDE_DIFF_UI_DEV_ARGV'))||''
    const environment=(await $.env.get('CLAUDE_DIFF_UI_DEV_ENV'))||''
    const ready=(await $.env.get('CLAUDE_DIFF_UI_PICKER_READY'))||''
    if(command.length>20000||environment.length>20000||ready.length>225){status='点选配置过长，未执行开发命令。';return}
    if(cancelledLocally){status='已取消；未打开浏览器。';return}
    const prepared=await pickerCall($,cwd,'prepare',{url:explicitURL,front,marker,command},8500)
    if(prepared.error){status=safe(prepared.error);return}
    control={cwd,name:prepared.name}
    const claim=await activeState($)
    if(claim.value?.id!==id||claim.value.cancelled||cancelledLocally){status='已取消；未打开浏览器。';return}
    const posted=await $.state.set(launchState,{...claim.value,control},{ifVersion:claim.version})
    if(!posted.isSet){status='点选状态已变化，本次未继续。';return}
    const info=prepared.inspection, url=prepared.url
    const proof=info.kind==='ready'?info.proof:undefined
    let reuse=false
    if(info.kind==='ready'){
      status='请选择在已打开的 Chrome 标签页点选，还是新开隔离窗口。';redraw($)
      const same='复用 Chrome 标签页', fresh='新开隔离窗口'
      const answer=await $.ui.ask('确认项目：'+safe(info.title||'无页面标题')+' · '+safe(url),[same,fresh,'取消']).catch(()=>null)
      const live=await activeState($)
      if(![same,fresh].includes(answer)||cancelledLocally||live.value?.id!==id||live.value.cancelled){status='已取消；未复用现有服务。';return}
      reuse=answer===same
    }
    if(prepared.autoStart){
      const label='确认启动此项目'
      status='检测到 '+safe(prepared.kind)+'；等待确认启动。';redraw($)
      const plan=JSON.stringify(prepared.command)
      const answer=await $.ui.ask('启动 '+safe(prepared.front)+' · '+safe(url)+' · '+String(plan).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,640),[label,'取消']).catch(()=>null)
      const live=await activeState($)
      if(answer!==label||cancelledLocally||live.value?.id!==id||live.value.cancelled){status='已取消；未执行开发命令。';return}
    }
    status=info.kind==='absent'?'正在启动当前项目的前端…':'正在连接已核对的前端…';redraw($)
    const result=await pickerCall($,cwd,'execute',{name:prepared.name,front:prepared.front,url,output,reuse,command:prepared.command,environment,autoStart:prepared.autoStart,fingerprint:prepared.autoStart?prepared.fingerprint:'',ready,marker,proof,pageProof:info.kind==='ready'&&!info.verified?info.pageProof:undefined},345000)
    if(result.component){
      const {component}=result,pageURL=result.url||url
      rememberFrontend(cwd,await $.session.id(),{url:pageURL,requestedURL:explicitURL||'',front:prepared.front,marker,
        listener:info.listener||'',temporary:result.temporary,componentId:component.id,componentLabel:component.label,componentSelector:component.selector})
      status='已保存组件：'+safe(component.label)+(result.temporary?'；临时服务已关闭。后续实况比较请先启动并重新点选。':'')
      try{
        const draft=await $.prompt.read()
        const text=[
          '点选组件：'+safe(component.label),
          '页面地址：'+pageURL,
          'CSS 选择器：'+component.selector,
          '组件规则：'+(result.output||output),
        ].join('\n')
        const filled=await $.prompt.fill({text:(draft.text?'\n\n':'')+text+'\n\n',mode:'append'})
        status+=filled.isFilled?'；已填入输入框，等待发送。':'；输入框暂不可写。'
      }catch{status+='；输入框暂不可写。'}
    }else status=safe(result.error||'没有收到点选保存回执。')
  }catch{status='点选器未完成；请检查本机浏览器、前端地址和项目依赖。'}
  finally{
    const last=control;control=null
    if(last)await pickerCall($,last.cwd,'cleanup',last).catch(()=>{})
    try{
      const live=await activeState($)
      if(live.value?.id===id)await $.state.set(launchState,null,{ifVersion:live.version})
    }catch{}
    running=false;redraw($)
    try{await $.ui.toast(status)}catch{}
    await openStatus($)
  }
}
async function refresh($){
  const st=await activeState($),live=st.value?.control
  if(!live||st.value.cancelled)return
  const r=await pickerCall($,live.cwd,'status',live).catch(()=>null)
  if(r?.status){status=safe(r.status);redraw($)}
}
async function cancel($){
  cancelledLocally=true
  for(let i=0;i<3;i++){
    const st=await activeState($),live=st.value?.control
    if(!st.value){status='当前没有可取消的点选任务。';break}
    const marked=await $.state.set(launchState,{...st.value,cancelled:true},{ifVersion:st.version})
    if(!marked.isSet)continue
    if(live){
      const r=await pickerCall($,live.cwd,'cancel',live).catch(()=>null)
      status=r?.ok?'已请求取消；如果已经提交保存，以最终回执为准。':'本次会话已结束或不可达；若窗口仍在请关闭。'
    } else status='已请求取消；本次不会继续启动。'
    break
  }
  redraw($)
  try{await $.ui.toast(status)}catch{}
}
export function pickerButton($,Button,style){const label=running?'查看点选进度':'点选组件';return Button({key:'changes-picker',label,onPress:()=>launch($),...style?.(label)})}
export async function registerPickerCommand($){
  await $.command.register({name:COMMAND,description:'打开本机网页的组件点选器'})
  await $.command.register({name:CANCEL_COMMAND,description:'取消当前组件点选'})
  await $.command.register({name:STATUS_COMMAND,description:'查看当前组件点选进度'})
}
export function registerPowerlinePicker(on,isEnabled=()=>true){
  on('command.run',{command:COMMAND},async $=>{if(!isEnabled()){await $.ui.toast('Diff 已关闭，先用 Powerline 或 /diff-toggle 开启。');return {}}await launch($);return {}}).catch(($,e,next)=>{if(!next.called)return {}})
  on('command.run',{command:CANCEL_COMMAND},async $=>{await cancel($);return {}}).catch(($,e,next)=>{if(!next.called)return {}})
  on('command.run',{command:STATUS_COMMAND},async $=>{await refresh($);try{await $.ui.toast(status||'当前没有打开的点选任务。')}catch{};await openStatus($);return {}}).catch(($,e,next)=>{if(!next.called)return {}})
  on('ui.render',{component:'Pane',requestId:PANE},($,e,next)=>{
    if(e.surface!=='terminal')return next(e)
    const {Box,Text,Button}=$.ui.resolve(e)
    return Box({flexDirection:'column',children:[Text({children:[status]}),Box({flexDirection:'row',children:running?[
      Button({key:'refresh-picker-progress',label:'刷新进度',onPress:()=>refresh($)}),
      Button({key:'cancel-picker-run',label:'取消本次点选',onPress:()=>cancel($)}),
    ]:[Button({key:'close-picker-result',label:'关闭',onPress:()=>$.ui.close({id:PANE})})]})]})
  })
}
