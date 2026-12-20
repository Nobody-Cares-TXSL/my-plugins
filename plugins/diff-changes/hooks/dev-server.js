// Both functions are shipped verbatim to a short-lived Node helper by the mod.
// Keep implementation dependencies inside the functions (except inspectFrontend).
export async function inspectFrontend(url, options = {}) {
  const checked = new URL(url)
  if (!['http:', 'https:'].includes(checked.protocol) ||
      !['127.0.0.1','localhost','[::1]'].includes(checked.hostname) || checked.username || checked.password)
    throw Error('只支持明确指定的本机开发网页')
  const selectedRoute = checked.href // #/route can identify a different SPA screen.
  checked.hash = ''
  const result = (kind, message, more = {}) => ({kind, title:'', proof:'', verified:false, message, ...more})
  const marker = String(options.marker || '')
  if (marker.length > 256 || /[\x00-\x1f]/.test(marker)) return result('error','该项目标记无效')
  const probeMs = Math.max(100, Math.min(Number(options.probeMs) || 4000, 20000))
  const timer = AbortSignal.timeout(probeMs)
  const controller = new AbortController()
  const cancel = () => controller.abort()
  timer.addEventListener('abort', cancel, {once:true})
  options.signal?.addEventListener('abort', cancel, {once:true})
  if (options.signal?.aborted) cancel()
  const cap = 262144
  try {
    const response = await new Promise((resolve,reject)=>{
      const http = require(checked.protocol==='https:'?'node:https':'node:http')
      const req = http.get(checked,{signal:controller.signal,agent:false,
        headers:{accept:'text/html,application/xhtml+xml','cache-control':'no-cache'}},res=>{
        resolve({status:res.statusCode,headers:{get:key=>res.headers[key]},peer:res.socket.remoteAddress,
          body:require('node:stream').Readable.toWeb(res)})
      })
      req.on('error',reject)
    })
    const status = response.status
    const skip = async message => { await response.body?.cancel().catch(()=>{}); return result('error', message, {status}) }
    if (status >= 300 && status < 400) {
      const target = response.headers.get('location')
      let kind = '未提供有效 Location'
      try { if(target) kind = new URL(target,checked).origin === checked.origin ? '本机路由发生变化' : '目标不同源' } catch {}
      return await skip('该前端返回 HTTP '+status+' 重定向（'+kind+'），请显式配置最终页面地址；未改去其他路由')
    }
    if (status !== 200) return await skip('该前端返回 HTTP '+status+'，未取得可用的 HTML 页面')
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (contentType && !['text/html','application/xhtml+xml'].includes(contentType)) return await skip('该前端 HTTP 200 不是 HTML 页面（'+contentType.slice(0,80)+'）')
    const reader = response.body?.getReader()
    if (!reader) return result('error','该前端 HTTP 200 但响应为空',{status})
    const hash = require('node:crypto').createHash('sha256')
    const chunks = []
    const max = 4 * 1024 * 1024
    let total = 0, saved = 0
    try {
      for (;;) {
        const {done,value} = await reader.read()
        if (done) break
        total += value.byteLength
        if(total > max) { await reader.cancel(); return result('error','该前端 HTML 超过 4 MiB，无法核对页面身份；请配置轻量入口',{status}) }
        hash.update(value)
        if(saved < cap) {
          const part = Buffer.from(value.subarray(0,cap-saved))
          chunks.push(part); saved+=part.length
        }
      }
    } finally { reader.releaseLock() }
    const html = Buffer.concat(chunks).toString('utf8')
    // A framework shell with a module script is valid HTTP evidence; browser
    // readiness is a separate step and must check the mounted DOM.
    const source = html.replace(/<!--[\s\S]*?(?:-->|$)/g,'').replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'<$1></$1>')
    if(!/<(?:!doctype\s+html|html\b|head\b|body\b|main\b|nav\b|section\b|div\b|h[1-6]\b|p\b|title\b|script\b)/i.test(source))
      return result('error','该前端 HTTP 200 但不是可识别的 HTML 页面',{status})
    const head = source.split(/<\/head\s*>|<body\b/i)[0]
    const title = (head.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || '')
      .replace(/<[^>]*>/g,'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,140)
    const values = []
    for (const tag of head.match(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) || []) {
      const attrs = new Map()
      for (const m of tag.slice(5,-1).matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
        const k=m[1].toLowerCase(); if(!attrs.has(k)) attrs.set(k,m[2]??m[3]??m[4])
      }
      if(attrs.get('name')?.toLowerCase()==='diff-changes-project') values.push(attrs.get('content') || '')
    }
    if(marker && (values.length!==1 || values[0]!==marker)) return result('error','该前端已响应，但项目标记未匹配；未复用、未启动、也未关闭现有服务',{title,status})
    // Tie an approval to the actual listener where Linux exposes one:
    // distinct Vite apps often serve byte-for-byte identical index.html.
    const listener = (() => {
      if(process.platform!=='linux') return ''
      try {
        const fs = require('node:fs'), port = checked.port || (checked.protocol==='https:'?443:80), peer = response.peer
        const inodes = new Set()
        for(const file of ['tcp','tcp6']) {
          let rows;try{rows=fs.readFileSync('/proc/net/'+file,'utf8')}catch{continue}
          // /proc uses host byte-order 32-bit words. Match the address which
          // actually answered the HTTP request, never another loopback alias.
          const le = require('node:os').endianness()==='LE'
          const ip4 = le ? '0100007F' : '7F000001'
          const ip6 = '000000000000000000000000'+(le?'01000000':'00000001')
          const mapped = '0000000000000000'+(le?'FFFF0000':'0000FFFF')+ip4
          const v4 = peer==='127.0.0.1'||peer==='::ffff:127.0.0.1'
          const v6 = peer==='::1'
          for(const line of rows.trim().split('\n').slice(1)) {
            const fields = line.trim().split(/\s+/)
            const [addr,hex]=fields[1].split(':')
            const matches = (v4 && [ip4,'00000000',mapped,'0'.repeat(32)].includes(addr)) ||
                            (v6 && [ip6,'0'.repeat(32)].includes(addr))
            if(matches && fields[3]==='0A' && parseInt(hex,16)===Number(port)) inodes.add(fields[9])
          }
        }
        return inodes.size===1 ? [...inodes][0] : ''
      } catch { return '' }
    })()
    const pageProof=hash.copy().update('\0'+selectedRoute).digest('hex')
    const proof = hash.update('\0'+selectedRoute+'\0'+listener).digest('hex')
    return result('ready', marker?'该前端项目标记已核对':'该前端已响应，请核对当前页面', {title,proof,pageProof,verified:!!marker,status,listener})
  } catch (e) {
    if(options.signal?.aborted) return result('error','已取消检查前端')
    const isRefused = err => err?.code==='ECONNREFUSED' || (Array.isArray(err?.errors)&&err.errors.length>0&&err.errors.every(isRefused))
    if(isRefused(e)||isRefused(e.cause)) return result('absent','该前端端口尚未监听')
    return result('error', timer.aborted?'该前端响应超时，未启动第二个服务':'该前端连接失败，无法确认端口空闲；未启动第二个服务')
  } finally {
    timer.removeEventListener('abort',cancel)
    options.signal?.removeEventListener('abort',cancel)
  }
}

export async function ensureFrontend(url, command, options = {}) {
  const marker = options.marker || ''
  if(options.signal?.aborted) throw Error('已取消启动前端')
  const probe = () => inspectFrontend(url,{marker,probeMs:options.probeMs,signal:options.signal})
  const initial = await probe()
  if(options.signal?.aborted) throw Error('已取消启动前端')
  if(initial.kind==='ready') {
    if(options.requireAbsent)throw Error('前端端口在确认后已被占用；本次未复用也未启动，请重新点选')
    if(options.existingProof ? initial.proof===options.existingProof : initial.verified) return null
    throw Error('该前端地址已在使用，项目身份尚未确认或页面已变化；请重新核对标题和地址')
  }
  if(initial.kind!=='absent') throw Error(initial.message)
  if(options.existingProof) throw Error('该前端在确认后已停止；这次只允许复用，不会改为执行开发命令，请重新点选')
  if(!command) throw Error('该项目的前端未运行，请设置 CLAUDE_DIFF_UI_DEV_ARGV 或先启动开发服务器')
  if(process.platform==='win32') throw Error('Windows 请先手动启动前端；未接管现有服务')
  const fs = require('node:fs')
  const {spawn} = require('node:child_process')
  const cwd = fs.realpathSync(options.cwd || process.cwd())
  let argv
  try { argv = Array.isArray(command)?command:JSON.parse(command) } catch {}
  if(!Array.isArray(argv)||!argv.length||argv.length>32||typeof argv[0]!=='string'||!argv[0].trim()||
     argv.some(x=>typeof x!=='string'||x.length>512||/[\u0000-\u001f\u007f]/.test(x))) throw Error('前端启动命令应为 JSON 字符串数组')
  const extra = options.env || {}
  if(!extra || typeof extra!=='object' || Array.isArray(extra) || Object.keys(extra).length>32) throw Error('前端环境配置无效')
  for(const [k,v] of Object.entries(extra)) {
    if(!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)||typeof v!=='string'||v.length>1024||/[\x00-\x1f\x7f]/.test(v)||
       /^(PATH|HOME|USER|SHELL|BASH_ENV|ENV|IFS|CDPATH|NODE_.*|LD_.*|DYLD_.*|NPM_CONFIG_.*|PYTHON.*|CLASSPATH|JAVA_TOOL_OPTIONS|RUBYOPT|PERL5OPT|GIT_.*|SSH_.*|XDG_.*|TMPDIR|TMP|TEMP|COMSPEC|PATHEXT|__PROTO__|CONSTRUCTOR|PROTOTYPE)$/i.test(k) ||
       /TOKEN|SECRET|CREDENTIAL|PASSW(?:OR)?D|API_?KEY|PRIVATE_?KEY|AUTHORIZATION/i.test(k)) throw Error('前端环境配置包含保留或敏感键，不执行')
  }
  // On Linux, distinguish the listener that our process group actually
  // opened from another app that won a port race. Never terminate by port.
  function ownsListener(group, listener) {
    if(process.platform!=='linux' || !/^\d+$/.test(listener)) return false
    try {
      const inode = 'socket:['+listener+']'
      // Only inspect fds of our own process group. Never read command lines
      // or environments of unrelated programs.
      for(const pid of fs.readdirSync('/proc')) {
        if(!/^\d+$/.test(pid)) continue
        try {
          const stat = fs.readFileSync('/proc/'+pid+'/stat','utf8')
          if(Number(stat.slice(stat.lastIndexOf(')')+2).split(' ')[2])!==group) continue
          for(const fd of fs.readdirSync('/proc/'+pid+'/fd')) {
            try{if(inode===fs.readlinkSync('/proc/'+pid+'/fd/'+fd)) return true}catch{}
          }
        } catch {}
      }
    } catch {}
    return false
  }
  // A detached guardian owns exactly one process group. Losing the helper's
  // IPC connection is a cleanup signal even when that helper gets SIGKILL.
  // A machine shutdown or simultaneously killing the guardian is outside this
  // contract. No arbitrary pid, port or pre-existing process is signalled.
  function guardian() {
    const {spawn} = require('node:child_process')
    let child, closing=false
    const notice = x => { if(process.connected) { try{process.send(x,()=>{})}catch{} } }
    function terminate(sig) {
      if(!child?.pid) return false
      try { process.kill(-child.pid,sig); return true } catch { return false }
    }
    async function stop() {
      if(closing) return
      closing=true
      if(terminate('SIGTERM')) {
        for(let i=0;i<10 && terminate(0);i++) await new Promise(r=>setTimeout(r,60))
        if(terminate(0)) terminate('SIGKILL')
      }
      process.exit(0)
    }
    for(const ev of ['disconnect','SIGTERM','SIGINT','SIGHUP']) process.once(ev,stop)
    process.on('message', m=>{
      if(m.stop) { void stop();return }
      if(closing || child || !m.argv || !process.connected) return
      try {
        child=spawn(m.argv[0],m.argv.slice(1),{cwd:m.cwd,env:{...process.env,...m.extra},shell:false,detached:true,stdio:'ignore'})
        child.once('spawn',()=>notice({pid:child.pid}))
        child.once('error',e=>{notice({failure:'命令无法启动（'+(e.code||'系统错误')+'）'});void stop()})
        child.once('exit',(code,signal)=>{notice({failure:'进程提前退出（'+(signal||'退出码 '+code)+'）'});void stop()})
      } catch(e) {notice({failure:'命令无法启动（'+(e.code||'系统错误')+'）'});void stop()}
    })
  }
  const env = {}
  for(const [k,v] of Object.entries(process.env))
    if(/^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z_]+|TERM|TMPDIR|TMP|TEMP|XDG_CONFIG_HOME|XDG_CACHE_HOME|XDG_DATA_HOME|PNPM_HOME|NVM_DIR)$/.test(k)) env[k]=v
  if(options.signal?.aborted) throw Error('已取消启动前端')
  const guard = spawn(process.execPath,['-e',';('+guardian.toString()+')()'],{cwd,env,detached:true,stdio:['ignore','ignore','ignore','ipc']})
  let group=0, failed='', ended=false, closing
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const end = new Promise(resolve=>{
    const finish=()=>{ended=true;resolve()}
    guard.once('error',e=>{failed='无法启动进程监管器（'+(e.code||'系统错误')+'）';finish()})
    guard.once('exit',finish)
  })
  guard.on('message', m=>{ if(m.pid) group=m.pid;if(m.failure) failed=m.failure })
  guard.send({cwd,argv,extra},e=>{if(e)failed='启动通道已关闭'})
  const abort=()=>{void stop()}
  function stop() {
    if(closing) return closing
    options.signal?.removeEventListener('abort',abort)
    if(guard.connected) { try{guard.send({stop:true},()=>{})}catch{} }
    closing=end
    return closing
  }
  options.signal?.addEventListener('abort',abort,{once:true})
  const deadline=Date.now()+Math.max(300,Math.min(120000,Number(options.startupMs)||45000))
  let last='尚未监听'
  try {
    do {
      if(options.signal?.aborted) throw Error('已取消启动前端')
      if(ended||failed) throw Error('前端开发'+(failed||'进程已结束')+'；最后探测：'+last)
      const state=await probe()
      if(options.signal?.aborted) throw Error('已取消启动前端')
      if(state.kind==='ready' && !failed && !ended && group) {
        if(ownsListener(group,state.listener)) return stop
        if(process.platform!=='linux' && state.verified) return stop
        last='收到 HTML，但未能证明该端口由本次启动的进程监听；请手动启动后确认复用'
      } else last=state.message
      await sleep(120)
    }while(Date.now()<deadline)
    throw Error('前端启动后仍未就绪；最后探测：'+last)
  }catch(e){await stop();throw e}
}
