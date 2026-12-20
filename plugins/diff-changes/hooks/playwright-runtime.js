// Inlined in both child workers. Run npm from a neutral directory and never
// search the checkout's PATH for an executable.
export function makePlaywrightRuntime(project, frontend=project) {
  const fs=require('node:fs'), p=require('node:path'), os=require('node:os')
  const {createRequire}=require('node:module')
  const {execFileSync}=require('node:child_process')
  const explicit=process.env.CLAUDE_DIFF_UI_PLAYWRIGHT_PATH
  const checkout=fs.realpathSync(project)
  const inProject=file=>file===checkout||file.startsWith(checkout+p.sep)
  const fail=(code,message)=>Object.assign(Error(message),{code})
  const load=entry=>{
    // Use an absolute entry, not NODE_PATH or a bare require from the worker.
    let pw
    try { pw=require(entry) } catch {
      throw fail('DIFF_PLAYWRIGHT_BROKEN','Playwright 已找到，但无法加载；请检查本机安装是否完整。')
    }
    if(typeof pw?.chromium?.launch!=='function')
      throw fail('DIFF_PLAYWRIGHT_BROKEN','Playwright 安装不完整：找不到 Chromium 启动接口。')
    return pw.chromium
  }
  const requireAt=dir=>createRequire(p.join(dir,'package.json'))
  if(explicit){
    if(!p.isAbsolute(explicit))
      throw fail('DIFF_PLAYWRIGHT_PATH','Playwright 显式配置必须指向本机可信安装的绝对路径。')
    let entry
    try {entry=fs.realpathSync(require.resolve(explicit))} catch {
      throw fail('DIFF_PLAYWRIGHT_PATH','Playwright 显式路径无效：请指定本机已安装的 playwright 包目录。')
    }
    if(inProject(entry))
      throw fail('DIFF_PLAYWRIGHT_PATH','Playwright 显式路径必须指向当前项目以外的可信安装。')
    return load(entry)
  }
  if(process.platform!=='win32'){
    const globalEntryAt=dir=>{
      if(!p.isAbsolute(dir)||/[\r\n]/.test(dir))return null
      try{
        // Resolve an absolute package path instead of using ambient NODE_PATH.
        const entry=fs.realpathSync(require.resolve(p.join(dir,'playwright')))
        return inProject(entry)?null:entry
      }catch{return null}
    }
    // The standard npm layout (including nvm) needs no npm subprocess.
    const adjacentEntry=globalEntryAt(p.resolve(p.dirname(process.execPath),'../lib/node_modules'))
    if(adjacentEntry)return load(adjacentEntry)
    let globalEntry
    try {
      const adjacent=p.join(p.dirname(process.execPath),'npm')
      const npm=p.basename(fs.realpathSync(adjacent))==='npm-cli.js'?fs.realpathSync(adjacent):null
      if(npm&&!inProject(npm)){
        const home=fs.realpathSync(os.homedir())
        const cwd=inProject(home)?p.parse(home).root:home
        const env={...process.env}
        for(const name of ['NODE_OPTIONS','NODE_PATH','npm_config_local_prefix','NPM_CONFIG_LOCAL_PREFIX'])delete env[name]
        const dir=execFileSync(process.execPath,[npm,'root','-g'],{cwd,env,encoding:'utf8',timeout:5000,maxBuffer:8192,stdio:['ignore','pipe','pipe']}).trim()
        globalEntry=globalEntryAt(dir)
      }
    }catch{}
    if(globalEntry)return load(globalEntry)
  }
  let entry
  try {entry=requireAt(frontend).resolve('playwright')} catch {
    throw fail('DIFF_PLAYWRIGHT_MISSING','未找到 Playwright：请安装一份本机全局 Playwright，或通过 CLAUDE_DIFF_UI_PLAYWRIGHT_PATH 指定已有安装。')
  }
  return load(fs.realpathSync(entry))
}
export const playwrightRuntimeSource='const makePlaywrightRuntime='+makePlaywrightRuntime.toString()+';'
