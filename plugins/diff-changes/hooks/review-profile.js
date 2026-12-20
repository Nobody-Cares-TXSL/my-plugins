function inferReview(cwd,env,file,selectedURL){
  const fs=require('node:fs'), p=require('node:path')
  if(!file||typeof file!=='string')return
  const root=fs.realpathSync(cwd), rel=p.relative(root,p.resolve(root,file)).split(p.sep).join('/')
  if(!rel||rel.split('/').some(x=>x.startsWith('.')||/^(?:node_modules|dist|vendor)$/i.test(x)))return
  const bounded=(name,max)=>{
    try{
      const path=p.join(root,name)
      if(fs.realpathSync(path)!==path)return ''
      const fd=fs.openSync(path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
      try{const st=fs.fstatSync(fd);if(!st.isFile()||st.size>max)return '';return fs.readFileSync(fd,'utf8')}finally{fs.closeSync(fd)}
    }catch{return ''}
  }
  const local=url=>{
    try{const u=new URL(url);return /^(http|https):$/.test(u.protocol)&& !u.username&&!u.password&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)?u.href:null}catch{return null}
  }
  let routes=[]
  try{routes=Object.keys(JSON.parse(bounded('.claude/component-diff.json',65536)).pages||{}).map(local).filter(Boolean)}catch{}
  const route=local(selectedURL)||local(env.CLAUDE_DIFF_UI_URL)||(routes.length===1?routes[0]:null)
  if(/\.html?$/i.test(rel)&&!env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY){
    env.CLAUDE_DIFF_APPROVAL_HTML||=rel
    env.CLAUDE_DIFF_UI_URL||=route||'http://127.0.0.1:5173/'
    env.CLAUDE_DIFF_UI_READY||='body'
    return
  }
  if(!/\.(vue|jsx|tsx|svelte|ts|js|css)$/i.test(rel)||env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY)return
  const source=rel.match(/^(.*?)(?:\/|^)src\//)
  if(!source)return
  const front=source[1], shell=(front?front+'/':'')+'index.html'
  const doc=bounded(shell,98304)
  const mod=doc.match(/<script\b(?=[^>]*\btype\s*=\s*["']module["'])(?=[^>]*\bsrc\s*=\s*["'](?:\.?\/)?(src\/[A-Za-z0-9_.\/-]+\.(?:tsx?|jsx?|mjs))["'])[^>]*>/ig)||[]
  if(mod.length!==1)return
  const sourceRel=mod[0].match(/\bsrc\s*=\s*["'](?:\.?\/)?(src\/[A-Za-z0-9_.\/-]+)["']/i)?.[1]
  const entry=(front?front+'/':'')+sourceRel
  if(!sourceRel||sourceRel.split('/').some(x=>!x||x==='.'||x==='..')||!bounded(entry,2_000_000))return
  if(front)env.CLAUDE_DIFF_UI_FRONTEND_DIR||=front
  env.CLAUDE_DIFF_APPROVAL_SOURCE_ROOT||=(front?front+'/':'')+'src'
  env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY=entry
  env.CLAUDE_DIFF_APPROVAL_SOURCE_HTML||=shell
  env.CLAUDE_DIFF_UI_URL||=route||'http://127.0.0.1:5173/'
  env.CLAUDE_DIFF_UI_READY||='#app > *'
}
// Narrow, declarative project settings. Nothing in the file can run a command.
export function reviewProfile(cwd,env=process.env,force=false,file=null,selectedURL=null) {
  function fallback(){
    inferReview(cwd,env,file,selectedURL)
    return {enabled:force||env.CLAUDE_DIFF_APPROVAL==='1'}
  }
  const fs=require('node:fs'), p=require('node:path')
  let root
  try{root=fs.realpathSync(cwd)}catch{return fallback()}
  const dir=p.join(root,'.claude'), target=p.join(dir,'diff-review.json')
  try{if(fs.realpathSync(dir)!==dir)throw Error('审批配置目录不能是链接')}
  catch(e){if(e.code==='ENOENT')return fallback();throw e}
  let fd
  try{fd=fs.openSync(target,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)}
  catch(e){if(e.code==='ENOENT')return fallback();throw e}
  let raw
  try{
    const st=fs.fstatSync(fd)
    if(!st.isFile()||st.size>4096)throw Error('审批配置须为 4 KiB 以内的普通 JSON 文件')
    const b=Buffer.alloc(4097), n=fs.readSync(fd,b,0,b.length,0)
    if(n!==st.size)throw Error('审批配置读取期间变化')
    raw=b.subarray(0,n).toString('utf8')
  }finally{fs.closeSync(fd)}
  const doc=JSON.parse(raw), allowed=['version','enabled','url','ready','frontend','root','entry','html']
  if(!doc||typeof doc!=='object'||Array.isArray(doc)||doc.version!==1||typeof doc.enabled!=='boolean'||Object.keys(doc).some(k=>!allowed.includes(k)))throw Error('无效的审批配置')
  if(!doc.enabled)return force?fallback():{enabled:false}
  const rel=v=>typeof v==='string'&&v.length<=220&&/^[\w.-]+(?:\/[\w.-]+)*$/.test(v)&&v.split('/').every(x=>x!=='.'&&x!=='..')
  for(const key of ['frontend','root','entry','html'])if(doc[key]!==undefined&&!rel(doc[key]))throw Error('审批路径必须是项目内的相对路径')
  if((doc.root||doc.frontend||doc.html)&&!doc.entry)throw Error('隔离构建配置缺少入口')
  if(doc.url!==undefined){
    const u=new URL(doc.url)
    if(typeof doc.url!=='string'||doc.url.length>500||u.username||u.password||!/^(http|https):$/.test(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname))throw Error('审批预览只支持本机页面')
  }
  if(doc.ready!==undefined&&(typeof doc.ready!=='string'||!doc.ready||doc.ready.length>180||/[\x00-\x1f\x7f]/.test(doc.ready)))throw Error('审批就绪选择器无效')
  for(const [key,value] of Object.entries({
    CLAUDE_DIFF_UI_URL:doc.url,CLAUDE_DIFF_UI_READY:doc.ready,CLAUDE_DIFF_UI_FRONTEND_DIR:doc.frontend,
    CLAUDE_DIFF_APPROVAL_SOURCE_ROOT:doc.root,CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY:doc.entry,CLAUDE_DIFF_APPROVAL_SOURCE_HTML:doc.html
  }))if(value!==undefined)env[key]=value
  inferReview(cwd,env,file,selectedURL)
  return {enabled:true,revision:require('node:crypto').createHash('sha256').update(raw).digest('hex'),url:doc.url}
}
export const reviewProfileSource='const inferReview = '+inferReview.toString()+';const reviewProfile = '+reviewProfile.toString()+';'
