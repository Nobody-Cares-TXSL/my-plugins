import {nativeImagesSource} from './native-images.js'
// Runs as an isolated Node helper through the Mods process API, not in the UI sandbox.
export function captureMain() {
  const fs = require('node:fs'), p = require('node:path'), os = require('node:os')
  const { execFileSync, spawnSync } = require('node:child_process')
  const { createHash, randomBytes } = require('node:crypto')
  const sha = b => createHash('sha256').update(b).digest('hex')
  const token = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
  const [op, work, sid, arg, sub] = process.argv.slice(1)
  const git = (args, cwd = work) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd, timeout: 3000, maxBuffer: 2 ** 22, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const root = fs.realpathSync(git(['rev-parse', '--show-toplevel']).toString().trim())
  const stateRoot = p.join(process.env.CLAUDE_CONFIG_DIR || p.join(os.homedir(), '.claude'), 'diff-changes')
  const home = p.join(stateRoot, sha(root), sha(sid))
  const store = p.join(home, 'blobs')
  const ledger = p.join(home, 'changes.json')
  const maxFile = 8 * 1024 * 1024, maxTotal = 32 * 1024 * 1024, maxStored = 128 * 1024 * 1024, maxPaths = 900
  const ext = /\.(png|jpe?g|webp|avif|css|scss|less|html|vue|svelte|astro|svg|jsx?|tsx?|json|ya?ml|mdx?|py|rs|go|c|cpp|h|hpp|java|lua|toml|sql)$/i
  const img = /\.(png|jpe?g|webp|avif)$/i
  const privatePath = /(?:^|[\\/])(?:\.[^\\/]+|node_modules|vendor|dist|build|coverage|secrets?|credentials?)(?:[\\/]|$)|(?:^|[\\/])[^\\/]*(?:secret|credential|token)[^\\/]*$/i
  const reply = data => process.stdout.write(JSON.stringify(data))
  const mkdir = dir => fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  function atomic(file, data) {
    const tmp = file + '.' + randomBytes(8).toString('hex')
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, file)
  }
  function read(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) }
    catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
  }
  const pending = p.join(home,'pending.json'), magic = Buffer.from('DCP1'), maxMeta = 8*1024*1024
  const putBlob = (hash,buf) => {
    try { fs.writeFileSync(p.join(store,hash),buf,{mode:0o600,flag:'wx'}) }
    catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  function readAt(fd,start,len) {
    const b = Buffer.allocUnsafe(len)
    for (let n=0;n<len;) {
      const k=fs.readSync(fd,b,n,len-n,start+n)
      if (!k) throw Error('采集缓存不完整')
      n+=k
    }
    return b
  }
  function writeAll(fd,buf) {
    for (let n=0;n<buf.length;) {
      const k=fs.writeSync(fd,buf,n,buf.length-n)
      if (!k) throw Error('无法保存采集缓存')
      n+=k
    }
  }
  // For tree-wide scans keep the preimage in ONE temporary, atomic private file,
  // rather than creating and deleting a separate blob for every unaffected file.
  // Layout: magic | raw preimages | manifest JSON | manifest length (uint32 LE).
  // Keep the legacy JSON reader so an in-flight beta.7 edit can still finish.
  function beginPack(id) {
    for (const name of fs.readdirSync(home)) {
      const m=/^pending-pack-(\d+)-[a-f0-9]{64}\.tmp$/.exec(name)
      if (!m) continue
      try { process.kill(Number(m[1]),0) } catch(e) {
        if(e.code==='ESRCH') try { fs.unlinkSync(p.join(home,name)) } catch(u) { if(u.code!=='ENOENT') throw u }
      }
    }
    const tmp=p.join(home,'pending-pack-'+process.pid+'-'+id+'.tmp')
    const fd=fs.openSync(tmp,'wx',0o600), offsets=new Map()
    const block=Buffer.allocUnsafe(64*1024)
    let cursor=magic.length,used=0
    const flush=()=>{if(used){writeAll(fd,block.subarray(0,used));used=0}}
    function append(buf) {
      if(buf.length>block.length-used) flush()
      if(buf.length>=block.length) writeAll(fd,buf)
      else {buf.copy(block,used);used+=buf.length}
    }
    try {
      append(magic)
      const before=snapshot(null,null,(hash,buf) => {
        if(!offsets.has(hash)) {offsets.set(hash,cursor);append(buf);cursor+=buf.length}
        return offsets.get(hash)
      })
      flush()
      const meta=Buffer.from(JSON.stringify({id,single:null,before})), tail=Buffer.alloc(4)
      if(meta.length>maxMeta) throw Error('采集清单超出上限')
      tail.writeUInt32LE(meta.length); writeAll(fd,meta); writeAll(fd,tail)
      fs.closeSync(fd)
    } catch(e) {
      try {fs.closeSync(fd)} catch {}
      fs.unlinkSync(tmp); throw e
    }
    try {fs.renameSync(tmp,pending)} catch(e) {fs.unlinkSync(tmp);throw e}
  }
  function openPending() {
    let fd
    try {fd=fs.openSync(pending,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)}
    catch(e) {if(e.code==='ENOENT') return null; throw e}
    try {
      const st=fs.fstatSync(fd),n=st.size
      if(!st.isFile()||n<4||n>maxTotal+maxMeta+8) throw Error('采集缓存大小异常')
      if(!readAt(fd,0,4).equals(magic)) {
        if(n>maxMeta) throw Error('旧采集清单大小异常')
        const item=JSON.parse(readAt(fd,0,n).toString('utf8'));fs.closeSync(fd)
        return {item}
      }
      const m=readAt(fd,n-4,4).readUInt32LE(),end=n-4-m
      if(m>maxMeta||end<4||end>maxTotal+4) throw Error('采集清单无效')
      const item=JSON.parse(readAt(fd,end,m).toString('utf8'))
      return {item,close:()=>fs.closeSync(fd),promote:c=>{
        if(!token(c.hash)||!Number.isSafeInteger(c.offset)||!Number.isSafeInteger(c.size)||c.size<0||c.size>maxFile||c.offset<4||c.offset+c.size>end) throw Error('采集偏移无效')
        const b=readAt(fd,c.offset,c.size)
        if(sha(b)!==c.hash) throw Error('采集缓存内容与原记录不符')
        putBlob(c.hash,b)
      }}
    } catch(e) {fs.closeSync(fd);throw e}
  }
  function realFile(f) {
    // Native realpath avoids walking each ancestor in JS (musl can lack /proc).
    try { return fs.realpathSync.native(f) } catch { return fs.realpathSync(f) }
  }
  function snapshot(single, before = null, stage = null) {
    const paths = single ? [single] : [...new Set(git(['ls-files','--cached','--others','--exclude-standard','-z'],root).toString('utf8').split('\0').filter(Boolean))]
    const files = Object.create(null)
    let skipped = 0, total = 0, count = 0
    const storedThisScan = new Set()
    for (const rel of paths.sort()) {
      if (!ext.test(rel) || privatePath.test(rel) || /[\u0000-\u001f\u007f\ufffd]/.test(rel)) continue
      if (++count > maxPaths) throw Error('候选文件超出扫描上限；未记录此工具的差异')
      const f = p.resolve(root, rel)
      if (!f.startsWith(root + p.sep)) continue
      let stat
      try { stat = fs.lstatSync(f) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
      if (!stat.isFile() || realFile(f) !== f) continue
      const limit = img.test(rel) ? maxFile : 1024 * 1024
      if (stat.size > limit) { files[rel] = { skipped: true }; skipped++; continue }
      total += stat.size
      if (total > maxTotal) throw Error('扫描超过 32 MiB；未记录此工具的差异')
      const fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
      let buf
      try {
        const check = fs.fstatSync(fd)
        if (!check.isFile() || check.size !== stat.size || check.ino !== stat.ino || check.dev !== stat.dev) throw Error('文件在采集时被替换')
        buf = Buffer.allocUnsafe(check.size) // consumed only after a verified full read
        let n = 0
        while (n < buf.length) {
          const k = fs.readSync(fd, buf, n, buf.length - n, n)
          if (!k) break
          n += k
        }
        if (n !== buf.length || fs.fstatSync(fd).mtimeMs !== check.mtimeMs) throw Error('文件在采集时仍在写入')
      } finally { fs.closeSync(fd) }
      const hash = sha(buf)
      files[rel] = { hash, size: buf.length }
      // Still read and hash every file: size/mtime are not proof of byte equality.
      if (stage) files[rel].offset = stage(hash,buf)
      else if ((!before || before[rel]?.hash !== hash) && !storedThisScan.has(hash)) {
        putBlob(hash,buf)
        storedThisScan.add(hash)
      }
    }
    return { files, skipped }
  }
  function list() {
    const state = read(ledger, { events: [], compacted: false })
    let full = Object.create(null), turn = Object.create(null)
    const lastTurn = state.events.at(-1)?.turn
    for (const e of state.events) {
      for (const c of e.changes) {
        full[c.path] = { ...c, before: Object.hasOwn(full, c.path) ? full[c.path].before : c.before }
        if (e.turn === lastTurn) turn[c.path] = { ...c, before: Object.hasOwn(turn, c.path) ? turn[c.path].before : c.before }
      }
    }
    const rows = group => Object.values(group).filter(c => c.before !== c.after).sort((a,b) => a.path.localeCompare(b.path))
    return { all: rows(full).slice(0,100), turn: rows(turn).slice(0,100), turnId:lastTurn, compacted: state.compacted }
  }
  function gc(events, extra = new Set()) {
    const keep = new Set(extra)
    for (const event of events) for (const c of event.changes) {
      if (c.before) keep.add(c.before)
      if (c.after) keep.add(c.after)
    }
    if (!fs.existsSync(store)) return
    for (const entry of fs.readdirSync(store)) if (token(entry) && !keep.has(entry)) fs.unlinkSync(p.join(store,entry))
  }
  if (op === 'list') { reply(list()); return }
  if (op === 'begin') {
    mkdir(store)
    const id = randomBytes(32).toString('hex')
    gc(read(ledger,{events:[]}).events)
    const single = arg ? p.relative(root,p.resolve(work,arg)) : null
    if (single && (single === '..' || single.startsWith('..'+p.sep) || !ext.test(single) || privatePath.test(single))) { reply({}); return }
    if (single && spawnSync('git',['--no-optional-locks','check-ignore','--',single],{ cwd:root,timeout:2000 }).status === 0) { reply({}); return }
    if(single) atomic(pending,{id,single,before:snapshot(single)})
    else beginPack(id)
    reply({ id }); return
  }
  if (op === 'discard' || op === 'end') {
    if (!token(arg)) { reply({changes:0}); return }
    const open=openPending()
    if(!open) { reply({changes:0}); return }
    const {item}=open, changes=[]
    let old,after
    try {
      if(item?.id!==arg) { reply({changes:0}); return }
      old=read(ledger,{events:[],compacted:false})
      fs.unlinkSync(pending)
      if(op==='discard') {gc(old.events);reply({changes:0});return}
      after=snapshot(item.single,item.before.files)
      const promoted=new Set()
      for(const file of new Set([...Object.keys(item.before.files),...Object.keys(after.files)])) {
        const a=item.before.files[file],b=after.files[file]
        if(a?.skipped||b?.skipped||a?.hash===b?.hash) continue
        if(a && open.promote && !promoted.has(a.hash)) {open.promote(a);promoted.add(a.hash)}
        changes.push({path:file,before:a?.hash??null,after:b?.hash??null,image:img.test(file)})
      }
    } finally {open.close?.()}
    if (changes.length) old.events.push({turn:String(sub || 'unknown').slice(0,100), changes})
    // A hash can occur in many events; its immutable blob size never changes.
    const sizes = new Map()
    let size = () => {
      const hashes = new Set(old.events.flatMap(e=>e.changes.flatMap(c=>[c.before,c.after])).filter(Boolean))
      let bytes = 0
      for (const h of hashes) {
        if (!sizes.has(h)) sizes.set(h,fs.statSync(p.join(store,h)).size)
        bytes += sizes.get(h)
      }
      return bytes
    }
    while (old.events.length > 60 || (old.events.length > 1 && size() > maxStored)) {
      old.events.shift(); old.compacted = true
    }
    atomic(ledger,old); gc(old.events)
    reply({changes: changes.length, skipped: item.before.skipped+after.skipped, ...list()}); return
  }
  if (op === 'detail') {
    const req = JSON.parse(arg), {before, after, image, mode, split} = req
    const pair = [before,after]
    if (pair.some(h => h !== null && !token(h))) throw Error('无效的历史版本')
    if (!read(ledger,{events:[]}).events.some(e=>e.changes.some(c=>c.path===req.path)) || pair.every(h=>h===null)) throw Error('文件不在此会话历史')
    const paths = pair.map(h=>h?p.join(store,h):'/dev/null')
    if (!image) {
      const r = spawnSync('git',['-c','core.pager=cat','--no-pager','diff','--no-index','--no-ext-diff','--no-textconv','--no-color','--',...paths],{encoding:'utf8',timeout:2000,maxBuffer:2**21})
      if (r.error || ![0,1].includes(r.status)) throw Error('无法生成文本差异')
      reply({ lines:r.stdout.split('\n').slice(4,65).map(s=>s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').slice(0,240)) }); return
    }
    const native = supportsNativeImages()
    const r = spawnSync('python3',['-c', String(req.renderer), ...paths, ['split','stack','swipe'].includes(mode)?mode:'split', String(split??50),native?'native':'cells','rich'],{encoding:'utf8',maxBuffer:2**19,timeout:5200})
    if (r.status !== 0) throw Error('图片预览需要 Python 3 + Pillow（或原图超过安全尺寸）')
    reply(JSON.parse(r.stdout)); return
  }
  throw Error('未知命令')
}
export const captureCode = nativeImagesSource+'(' + captureMain.toString() + ')()'
