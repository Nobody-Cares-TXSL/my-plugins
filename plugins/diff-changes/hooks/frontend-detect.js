// Serialized into a trusted helper. Read bounded metadata only, never evaluate repo config.
export async function discoverFrontend(cwd, options={}) {
  const fs=require('node:fs'),p=require('node:path')
  const root=fs.realpathSync(cwd)
  const fail=error=>({error})
  const inside=x=>x===root||x.startsWith(root+p.sep)
  const plain=(dir,name,max=131072)=>{
    try{
      const path=p.join(dir,name),stat=fs.lstatSync(path)
      if(!stat.isFile()||stat.size>max||!inside(fs.realpathSync(path)))return ''
      return fs.readFileSync(path,'utf8')
    }catch{return ''}
  }
  const number=v=>typeof v==='number'&&Number.isInteger(v)&&v>=1024&&v<=65535?v:0
  const dlist = []
  if(options.front){
    try{
      const d=fs.realpathSync(p.resolve(root,options.front))
      if(!inside(d)||!fs.statSync(d).isDirectory())return fail('前端目录必须在项目内')
      dlist.push(d)
    }catch{return fail('前端目录不存在，请检查 CLAUDE_DIFF_UI_FRONTEND_DIR')}
  }else{
    dlist.push(root)
    for(const name of ['frontend','front-end','web','client','ui','vue','apps/web','apps/frontend','apps/admin','packages/web']){
      try{
        const d=p.join(root,name)
        if(fs.lstatSync(d).isDirectory()&&fs.realpathSync(d)===d)dlist.push(d)
      }catch{}
    }
    try{
      const apps=p.join(root,'apps')
      if(fs.lstatSync(apps).isDirectory()&&fs.realpathSync(apps)===apps){
        const entries=fs.readdirSync(apps,{withFileTypes:true})
        if(entries.length>64)return fail('apps 下目录过多，请显式配置前端目录')
        for(const ent of entries){
          if(ent.isDirectory()&&!ent.name.startsWith('.')&&!dlist.includes(p.join(apps,ent.name)))dlist.push(p.join(apps,ent.name))
        }
      }
    }catch{}
  }
  let candidates=[]
  for(const dir of dlist){
    let pkg={}
    try{pkg=JSON.parse(plain(dir,'package.json')||'{}')||{}}catch{}
    const index=plain(dir,'index.html')
    const script=String(pkg.scripts?.dev||'')
    const vite=!!(pkg.dependencies?.vite||pkg.devDependencies?.vite)
    if(vite&&index){
      const configs=['vite.config.js','vite.config.mjs','vite.config.cjs','vite.config.ts','vite.config.mts','vite.config.cts'].map(f=>plain(dir,f)).filter(Boolean)
      const ports=[...new Set(configs.flatMap(t=>[...t.matchAll(/\bport\s*:\s*(\d{4,5})\b/g)].map(m=>number(+m[1]))).filter(Boolean))]
      if(ports.length>1)return fail('Vite 配置有多个端口，请填写实际页面地址')
      const flags=[...script.matchAll(/(?:^|\s)--port(?:=|\s+)(\d{4,5})(?:\s|$)/g)].map(m=>number(+m[1]))
      if(flags.length>1)return fail('Vite 启动脚本有多个端口，请填写实际页面地址')
      const port=flags[0]||ports[0]||5173
      const simple=/^vite(?:\s+(?:--strictPort|--port(?:=|\s+)\d{4,5}))*$/.test(script.trim())
      let bin=''
      try{
        const candidate=fs.realpathSync(p.join(dir,'node_modules/vite/bin/vite.js'))
        if(inside(candidate)&&fs.statSync(candidate).isFile())bin=candidate
      }catch{}
      const argv=simple&&bin?[process.execPath,bin,'--host','127.0.0.1','--port',String(port),'--strictPort']:null
      candidates.push({dir,port,alternates:flags.length||ports.length?[]:[5174],argv,kind:'Vite',manifest:plain(dir,'package.json')})
    }else if(index&&!pkg.scripts?.dev&&!pkg.scripts?.start&&!/type=['"]module['"][^>]+src=['"][^'"]+\.(?:tsx?|jsx)\b/i.test(index)){
      candidates.push({dir,port:8080,alternates:[8000,5500],argv:null,kind:'静态 HTML'})
    }
  }
  // An integrated Spring Boot app is a fallback for reuse, never a derived Maven/Gradle launch.
  if(!candidates.length&&!options.front&&(plain(root,'pom.xml').includes('spring-boot')||
       /springframework\.boot/.test(plain(root,'build.gradle')+plain(root,'build.gradle.kts')))){
    const prop=plain(root,'src/main/resources/application.properties')
    const yml=plain(root,'src/main/resources/application.yml')||plain(root,'src/main/resources/application.yaml')
    const declared=prop.match(/^\s*server\.port\s*[=:]\s*(\d{4,5})\s*$/m)?.[1]||
      yml.match(/^server:\s*\r?\n(?:[ \t]+[^\r\n]*\r?\n)*?[ \t]+port:\s*(\d{4,5})\s*$/m)?.[1]
    const context=prop.match(/^\s*server\.servlet\.context-path\s*[=:]\s*(\/[A-Za-z0-9/_-]*)\s*$/m)?.[1]||'/'
    candidates.push({dir:root,port:number(+declared)||8080,alternates:[],argv:null,kind:'Spring Boot',route:context.endsWith('/')?context:context+'/'})
  }
  if(!candidates.length)return fail('未找到可识别的前端；请填写实际页面地址 CLAUDE_DIFF_UI_URL')
  if(candidates.length!==1)return fail('发现多个前端目录：'+candidates.map(c=>p.relative(root,c.dir)||'.').slice(0,8).join('、')+'；请指定前端目录或页面地址')
  const c=candidates[0], urls=[c.port,...c.alternates].map(port=>'http://127.0.0.1:'+port+(c.route||'/'))
  const reports=await Promise.all(urls.map(url=>inspectFrontend(url,{marker:options.marker,probeMs:650})))
  const hit=(a)=>a.kind==='ready'&&!/swagger|springdoc|openapi|whitelabel|error page/i.test(a.title||'')
  // A non-HTML primary or another visible service does not authorize a fallback cold start.
  if(reports[0].kind==='ready'&&!hit(reports[0]))return fail('候选地址是接口文档或错误页；请显式填写业务页面地址')
  if(reports[0].kind==='error')return fail(reports[0].message)
  const ready=reports.map((r,i)=>hit(r)?i:-1).filter(i=>i>=0)
  if(ready.length>1)return fail('多个本机页面可用；请明确填写 CLAUDE_DIFF_UI_URL')
  if(!ready.length&&reports.slice(1).some(r=>r.kind!=='absent'))return fail('备用端口有服务但未能核对；请明确填写实际页面地址')
  if(!ready.length&&!c.argv&&!options.command)return fail(c.kind+' 尚未运行；先手动启动，或显式配置开发命令。')
  const i=ready[0]??0
  const fingerprint=c.argv?require('node:crypto').createHash('sha256').update(c.manifest).digest('hex'):''
  return {url:urls[i],front:c.dir,command:options.command||c.argv,autoStart:!ready.length&&!options.command,inspection:reports[i],fingerprint,kind:c.kind}
}
