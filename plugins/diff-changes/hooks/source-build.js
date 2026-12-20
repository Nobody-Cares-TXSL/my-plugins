// Serialize into the short-lived browser worker. The project is read-only here.
// This is an explicitly configured compiler path, not a general Vite config runner.
export function sourceSnapshot(cwd) {
  const fs=require('node:fs'), p=require('node:path'), {createHash}=require('node:crypto')
  const project=fs.realpathSync(cwd), setting=process.env.CLAUDE_DIFF_APPROVAL_SOURCE_ENTRY
  const src=p.resolve(project,process.env.CLAUDE_DIFF_APPROVAL_SOURCE_ROOT||'src')
  if(!setting||fs.realpathSync(src)!==src||!src.startsWith(project+p.sep))throw Error('源码目录必须是当前项目内的真实子目录')
  const front=p.resolve(project,process.env.CLAUDE_DIFF_UI_FRONTEND_DIR||'.')
  if(fs.realpathSync(front)!==front||!fs.statSync(front).isDirectory()||
    (front!==project&&!front.startsWith(project+p.sep))||(src!==front&&!src.startsWith(front+p.sep)))throw Error('前端依赖目录须包含源码目录且位于项目内')
  const rootRel=p.relative(project,src).split(p.sep).join('/')+'/'
  const entry=p.relative(project,p.resolve(project,setting)).split(p.sep).join('/')
  const exts={'.js':'js','.mjs':'js','.jsx':'jsx','.ts':'ts','.tsx':'tsx','.json':'json','.css':'css','.vue':null,'.svelte':null,
    '.png':'file','.svg':'file','.jpg':'file','.jpeg':'file','.webp':'file','.avif':'file','.woff':'file','.woff2':'file','.ico':'file'}
  const snapshot=new Map()
  let shell=null
  const shellSetting=process.env.CLAUDE_DIFF_APPROVAL_SOURCE_HTML
  if(shellSetting) {
    const f=p.resolve(project,shellSetting)
    if(!f.startsWith(project+p.sep)||fs.realpathSync(f)!==f||!f.endsWith('.html'))throw Error('页面壳必须是项目内明确指定的 HTML 文件')
    const st=fs.statSync(f)
    if(!st.isFile()||st.size>98304)throw Error('页面壳超过 96 KiB 上限')
    const fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
    try {shell=fs.readFileSync(fd,'utf8')}finally{fs.closeSync(fd)}
    // Use the original document structure, not its existing script entry or any executable inline content.
    shell=shell.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,'')
  }
  let sum=0
  function readTree(folder,depth=0) {
    if(depth>10)throw Error('源码目录深度超过预览上限')
    for(const d of fs.readdirSync(folder,{withFileTypes:true})) {
      if(d.name.startsWith('.')||d.isSymbolicLink()||/(^|[.\-_])(secret|secrets|credential|token|env)([.\-_]|$)/i.test(d.name)||
        /^(node_modules|dist|build|coverage|vendor)$/i.test(d.name))continue
      const f=p.join(folder,d.name)
      if(d.isDirectory()){readTree(f,depth+1);continue}
      if(!d.isFile()||!Object.hasOwn(exts,p.extname(f).toLowerCase()))continue
      if(fs.realpathSync(f)!==f)throw Error('源码快照包含链接目标')
      const fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
      try {
        const before=fs.fstatSync(fd)
        if(!before.isFile()||before.size>2_000_000||sum+before.size>12_000_000||snapshot.size>=400)throw Error('源码快照超过 400 文件或 12 MB 上限')
        const bytes=fs.readFileSync(fd), after=fs.fstatSync(fd)
        if(bytes.length!==before.size||after.mtimeMs!==before.mtimeMs)throw Error('采集期间源码发生变化，请重新生成提案')
        sum+=bytes.length
        snapshot.set(p.relative(project,f).split(p.sep).join('/'),bytes)
      }finally{fs.closeSync(fd)}
    }
  }
  readTree(src)
  const publicFiles=new Map()
  const publicRoot=p.join(front,'public')
  let publicSize=0
  const publicMime={'.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2'}
  function readPublic(dir,depth=0){
    if(depth>6)throw Error('公开资源目录过深')
    for(const item of fs.readdirSync(dir,{withFileTypes:true})){
      if(!/^[\w.-]+$/.test(item.name)||item.name.startsWith('.')||/(secret|credential|token)/i.test(item.name))continue
      const file=p.join(dir,item.name)
      if(item.isDirectory()){readPublic(file,depth+1);continue}
      const type=publicMime[p.extname(item.name).toLowerCase()]
      if(!item.isFile()||!type||fs.realpathSync(file)!==file)continue
      const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
      try{
        const st=fs.fstatSync(fd)
        if(!st.isFile()||st.size>2_000_000||publicSize+st.size>8_000_000||publicFiles.size>=120)throw Error('公开预览资源超过上限')
        const bytes=fs.readFileSync(fd)
        if(bytes.length!==st.size||fs.fstatSync(fd).mtimeMs!==st.mtimeMs)throw Error('读取时公开资源发生变化')
        publicSize+=bytes.length
        publicFiles.set('/'+p.relative(publicRoot,file).split(p.sep).join('/'),{bytes,type})
      }finally{fs.closeSync(fd)}
    }
  }
  if(fs.existsSync(publicRoot)){
    if(fs.realpathSync(publicRoot)!==publicRoot)throw Error('公开资源目录不能是链接')
    readPublic(publicRoot)
  }
  const guard=createHash('sha256')
  guard.update(JSON.stringify([rootRel,entry,shell]))
  for(const [name,bytes] of [...snapshot].sort(([a],[b])=>a.localeCompare(b))){
    guard.update(JSON.stringify([name,bytes.length]))
    guard.update(bytes)
  }
  for(const [name,file] of [...publicFiles].sort(([a],[b])=>a.localeCompare(b))){
    guard.update(JSON.stringify([name,file.bytes.length]));guard.update(file.bytes)
  }
  for(const name of ['package.json','package-lock.json','pnpm-lock.yaml','yarn.lock']){
    const f=p.join(front,name)
    if(fs.existsSync(f)&&fs.lstatSync(f).isFile()&&fs.statSync(f).size<=4_000_000){
      guard.update(name);guard.update(fs.readFileSync(f))
    }
  }
  return {project,front,rootRel,entry,shell,snapshot,exts,publicFiles,stamp:guard.digest('hex')}
}
export async function buildSourcePair(cwd,input) {
  const fs=require('node:fs'), p=require('node:path'), {createRequire}=require('node:module')
  const {createHash}=require('node:crypto'), {performance}=require('node:perf_hooks')
  const {project,front,rootRel,entry,shell,snapshot,exts,publicFiles,stamp}=sourceSnapshot(cwd)
  const file=input.file
  if(!entry.startsWith(rootRel)||!file?.startsWith(rootRel))throw Error('约定入口和候选源码都必须在显式源码目录内')
  if(!/\.(vue|jsx|tsx|svelte|ts|js|css)$/i.test(file))throw Error('这类源码不在编译预览范围内')
  const mount=process.env.CLAUDE_DIFF_APPROVAL_SOURCE_MOUNT||'app'
  if(!/^[a-zA-Z][\w-]{0,63}$/.test(mount))throw Error('挂载节点 ID 无效')
  const req=createRequire(p.join(front,'package.json'))
  function localPackage(name) {
    let resolved
    try{resolved=fs.realpathSync(req.resolve(name))}catch{throw Error('项目缺少已安装的编译依赖：'+name)}
    if(!resolved.startsWith(p.join(front,'node_modules')+p.sep))throw Error('编译依赖不在当前项目的 node_modules：'+name)
    return resolved
  }
  const esbuild=req(localPackage('esbuild'))
  if(!snapshot.has(entry))throw Error('找不到配置的源码入口')
  if(typeof input.before!=='string'||typeof input.after!=='string'||!snapshot.get(file)?.equals(Buffer.from(input.before)))throw Error('源码基线已变化或该文件未纳入快照')
  const bundleDir=p.join(require('node:os').tmpdir(),'diff-preview-output')
  const esPath=p.posix
  const importSuffix=['','.ts','.tsx','.js','.jsx','.mjs','.vue','.svelte','.css','.json','/index.ts','/index.tsx','/index.js','/index.jsx','/index.vue']
  let active=snapshot, ranCandidate=false, watchedCandidate=false
  const styleImport='?__diff_source_style'
  let vue,svelte
  const wrapErr=(x,label)=>{
    const first=x?.errors?.[0]
    const detail=(first?.text||x?.message||String(x)).split('\n')[0].slice(0,140)
    return Error(label+'：'+detail)
  }
  function resolveLocal(name,importer) {
    const joined=name.startsWith('@/')?rootRel+name.slice(2):esPath.normalize(esPath.join(esPath.dirname(importer||entry),name))
    if(!joined.startsWith(rootRel))throw Error('源码导入超出约定目录：'+name)
    for(const x of importSuffix)if(active.has(joined+x))return joined+x
    throw Error('未在源码快照中找到导入：'+name)
  }
  function compileVue(key,code) {
    vue||=req(localPackage('@vue/compiler-sfc'))
    const result=vue.parse(code,{filename:key})
    if(result.errors.length)throw result.errors[0]
    const d=result.descriptor, id=createHash('sha256').update(key).digest('hex').slice(0,12)
    if(!d.template||d.template.src||d.template.lang||d.script?.src||d.scriptSetup?.src||d.customBlocks.length||
      d.styles.some(s=>s.src||s.module||(s.lang&&s.lang!=='css')))throw Error('仅支持内联 Vue 模板和普通/ scoped CSS；不运行预处理器或自定义块')
    const styleId='data-v-'+id, scoped=d.styles.some(x=>x.scoped)
    const lang=d.scriptSetup?.lang||d.script?.lang||'js'
    if(!['js','ts'].includes(lang))throw Error('Vue 脚本仅支持 JS / TS；不把 Vue JSX 误按 React JSX 编译')
    let script='const __diff_component={};', bindings={}
    if(d.script||d.scriptSetup){
      const c=vue.compileScript(d,{id:styleId,inlineTemplate:!!d.scriptSetup,genDefaultAs:'__diff_component',isProd:true})
      script=c.content;bindings=c.bindings
    }
    if(!d.scriptSetup) {
      const t=vue.compileTemplate({id:styleId,filename:key,source:d.template.content,scoped,isProd:true,compilerOptions:{bindingMetadata:bindings}})
      if(t.errors.length)throw t.errors[0]
      script+='\n'+t.code+'\n__diff_component.render=render;'
    }
    const css=d.styles.map(s=>{
      const c=vue.compileStyle({id:styleId,filename:key,source:s.content,scoped:!!s.scoped,isProd:true})
      if(c.errors.length)throw c.errors[0]
      return c.code
    }).join('\n')
    return {contents:(css?'import '+JSON.stringify('./'+p.posix.basename(key)+styleImport)+';\n':'')+script+
      (scoped?'\n__diff_component.__scopeId='+JSON.stringify(styleId)+';':'')+'\nexport default __diff_component;',css,loader:lang}
  }
  const vueCache=new Map(), svelteCache=new Map()
  function svelteSource(key) {
    const old=svelteCache.get(key)
    if(old)return old
    svelte||=req(localPackage('svelte/compiler'))
    const x=svelte.compile(active.get(key).toString('utf8'),{filename:key,generate:'client',css:'external',dev:false})
    const out={contents:(x.css?.code?'import '+JSON.stringify('./'+p.posix.basename(key)+styleImport)+';\n':'')+x.js.code,css:x.css?.code||'',loader:'js'}
    svelteCache.set(key,out)
    return out
  }
  function vueSource(key) {
    const old=vueCache.get(key)
    if(old)return old
    const t=compileVue(key,active.get(key).toString('utf8'));vueCache.set(key,t);return t
  }
  const plugin={
    name:'read-only-source-snapshot',
    setup(build){
      build.onResolve({filter:/^diff-source-entry$/},()=>({path:entry,namespace:'snapshot'}))
      build.onResolve({filter:/.*/,namespace:'snapshot'},async a=>{
        if(a.path.endsWith(styleImport))return {path:resolveLocal(a.path.slice(0,-styleImport.length),a.importer),namespace:'component-css'}
        const relative=a.path.startsWith('.')
        const nm=relative?esPath.normalize(esPath.join(esPath.dirname(a.importer),a.path)):''
        // Some projects explicitly reference package CSS under the root node_modules directory.
        // Normalize that public file to a package import, never an arbitrary relative filesystem read.
        const packageCSS=nm.startsWith('node_modules/')&&nm.endsWith('.css')?nm.slice(13):null
        if((relative&&!packageCSS)||a.path.startsWith('@/'))return {path:resolveLocal(a.path,a.importer),namespace:'snapshot'}
        if(a.kind==='url-token'&&(a.path.startsWith('data:')||publicFiles.has(a.path)))return {path:a.path,external:true}
        const request=packageCSS||a.path
        if(!/^(?:@[a-zA-Z\d_-]+\/)?[a-zA-Z\d_.-]+(?:\/[a-zA-Z\d_.-]+)*$/.test(request)||request.split('/').some(x=>x==='..'))throw Error('不在预览范围的外部导入')
        const resolved=await build.resolve(request,{resolveDir:front,kind:a.kind})
        if(resolved.errors.length)return {errors:resolved.errors}
        if(resolved.external||!resolved.path||!fs.realpathSync(resolved.path).startsWith(p.join(front,'node_modules')+p.sep))throw Error('外部依赖必须来自本项目安装目录：'+a.path)
        return {path:resolved.path,namespace:'file',sideEffects:resolved.sideEffects}
      })
      build.onResolve({filter:/.*/,namespace:'component-css'},a=>{
        if(a.kind==='url-token'&&(a.path.startsWith('data:')||publicFiles.has(a.path)))return {path:a.path,external:true}
        if(a.kind==='url-token'&&a.path.startsWith('.'))return {path:resolveLocal(a.path,a.importer),namespace:'snapshot'}
        throw Error('组件样式资源必须在已捕获的源码目录内')
      })
      build.onLoad({filter:/.*/,namespace:'component-css'},({path:key})=>({contents:key.endsWith('.svelte')?svelteSource(key).css:vueSource(key).css,loader:'css'}))
      build.onLoad({filter:/.*/,namespace:'snapshot'},({path:key})=>{
        if(key===file&&ranCandidate)watchedCandidate=true
        const ext=p.extname(key).toLowerCase()
        if(ext==='.vue'){const out=vueSource(key);return {contents:out.contents,loader:out.loader}}
        if(ext==='.svelte'){const out=svelteSource(key);return {contents:out.contents,loader:out.loader}}
        return {contents:active.get(key),loader:ext==='.js'?'jsx':exts[ext]}
      })
    }
  }
  const styles=new Map([['.js','text/javascript; charset=utf-8'],['.css','text/css; charset=utf-8'],['.svg','image/svg+xml'],['.png','image/png'],['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.webp','image/webp'],['.avif','image/avif'],['.woff','font/woff'],['.woff2','font/woff2'],['.ico','image/x-icon']])
  async function emit(ctx,phase) {
    const t=performance.now()
    let built
    try{built=await ctx.rebuild()}catch(e){throw wrapErr(e,phase+'构建失败')}
    const content=new Map([...publicFiles].map(([url,{bytes,type}])=>[url,{body:bytes,type,bytes}]))
    let total=[...publicFiles.values()].reduce((n,x)=>n+x.bytes.length,0)
    for(const f of built.outputFiles||[]){
      const ext=p.extname(f.path).toLowerCase(), type=styles.get(ext)
      total+=f.contents.length
      if(!type||total>14_000_000||content.size>=160)throw Error('预览产物超过安全上限或包含不支持的类型')
      content.set('/'+p.relative(bundleDir,f.path).split(p.sep).join('/'),{type,bytes:Buffer.from(f.contents)})
    }
    if(!content.has('/preview.js'))throw Error('候选构建没有生成浏览器入口')
    const css=content.has('/preview.css')?'<link rel="stylesheet" href="/preview.css">':''
    const entryScript='<script type="module" src="/preview.js"></script>'
    if(shell&&(!/<\/head\s*>/i.test(shell)||!/<\/body\s*>/i.test(shell)))throw Error('项目页面壳必须包含 head 和 body')
    const html=shell?shell.replace(/<\/head\s*>/i,css+'</head>').replace(/<\/body\s*>/i,entryScript+'</body>')
      :'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+css+'<div id="'+mount+'"></div>'+entryScript+'</html>'
    content.set('/index.html',{type:'text/html; charset=utf-8',bytes:Buffer.from(html)})
    return {content,entry:'/index.html',ms:Math.round(performance.now()-t)}
  }
  const config={absWorkingDir:front,entryPoints:[{in:'diff-source-entry',out:'preview'}],bundle:true,write:false,outdir:bundleDir,format:'esm',platform:'browser',
    target:'es2022',jsx:'automatic',minify:true,logLevel:'silent',conditions:['browser','production'],
    tsconfigRaw:'{}',define:{'process.env.NODE_ENV':'"production"','import.meta.env.BASE_URL':'"/"','import.meta.env.MODE':'"production"','import.meta.env.PROD':'true','import.meta.env.DEV':'false','import.meta.env.SSR':'false',__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'},
    loader:Object.fromEntries(Object.entries(exts).filter(([,v])=>v==='file')),assetNames:'assets/[name]-[hash]',publicPath:'/',plugins:[plugin]}
  const ctx=await esbuild.context(config)
  try{
    const baseline=await emit(ctx,'原稿')
    active=new Map(snapshot);active.set(file,Buffer.from(input.after))
    ranCandidate=true;vueCache.clear();svelteCache.clear()
    const candidate=await emit(ctx,'候选稿')
    if(!watchedCandidate)throw Error('当前入口未使用该源码文件，不能假装已预览')
    const equal=baseline.content.size===candidate.content.size&&[...baseline.content].every(([k,v])=>v.bytes.equals(candidate.content.get(k)?.bytes||Buffer.alloc(0)))
    return {baseline,candidate,build:{baselineMs:baseline.ms,candidateMs:candidate.ms,usedSameContext:true,outputEqual:equal,stamp}}
  }finally{await ctx.dispose()}
}
