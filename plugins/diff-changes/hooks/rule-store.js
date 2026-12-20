// Pure rules shared verbatim by the two isolated Node programs. The Claude Mod
// compiler does not provide node: imports; Node APIs below are only used when a
// subprocess actually opens/commits a local rule file.
export const RULE_BOOK_MAX_BYTES=64*1024
export function parseRuleBook(raw){
  const size=Buffer.isBuffer(raw)?raw.length:typeof raw==='string'?Buffer.byteLength(raw,'utf8'):-1
  if(size<0||size>RULE_BOOK_MAX_BYTES)throw Error('组件规则文件须为 UTF-8 JSON 且不超过 64 KiB；未保存')
  let book
  try{book=JSON.parse(Buffer.isBuffer(raw)?new TextDecoder('utf-8',{fatal:true}).decode(raw):raw)}
  catch{throw Error('现有组件规则不是有效的 UTF-8 JSON，未覆盖')}
  if(!book||book.version!==1||!book.pages||typeof book.pages!=='object'||Array.isArray(book.pages))
    throw Error('组件规则文件格式无效，未覆盖')
  for(const entries of Object.values(book.pages)){
    if(!Array.isArray(entries)||entries.length>24)throw Error('每个页面最多保存 24 个有效组件')
    const ids=new Set(),selectors=new Set()
    for(const r of entries){
      if(!r||typeof r.id!=='string'||!/^picked-[a-f\d]{14}$/.test(r.id)||ids.has(r.id)||
        typeof r.selector!=='string'||!r.selector.trim()||r.selector.length>230||selectors.has(r.selector)||
        typeof r.tag!=='string'||!/^[a-z][a-z\d-]*$/.test(r.tag)||typeof r.label!=='string')
        throw Error('组件规则的定位、标签或 ID 无效，未覆盖')
      ids.add(r.id);selectors.add(r.selector)
    }
  }
  return book
}
export const ruleBookSource='const RULE_BOOK_MAX_BYTES='+RULE_BOOK_MAX_BYTES+';const parseRuleBook='+parseRuleBook.toString()

// safeParent is supplied by the picker after it establishes its project root.
// A lease is not stolen: elapsed time alone cannot show its owner stopped.
export async function savePickedRule(output,href,component,safeParent,{lockWaitMs=3500}={}){
  const fs=require('node:fs/promises'),constants=require('node:fs').constants,path=require('node:path')
  const {randomUUID}=require('node:crypto')
  const parent=await safeParent(true)
  const lock=output+'.lock'
  const deadline=Date.now()+lockWaitMs
  let lease=null,tmp=null,tmpHandle=null
  try{
    for(;;){
      try{lease=await fs.open(lock,'wx',0o600);break}catch(e){
        if(e.code!=='EEXIST')throw e
        const left=deadline-Date.now()
        if(left<=0)throw Error('组件规则正被另一操作占用，未保存。请稍后重试；若写入者异常退出，确认它已停止后再清理规则文件旁的 .lock')
        await new Promise(r=>setTimeout(r,Math.min(left,20+Math.floor(Math.random()*31))))
      }
    }
    if(await safeParent(false)!==parent)throw Error('组件规则目录发生变化，未保存')
    async function readCurrent(){
      let fh
      try{fh=await fs.open(output,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))}
      catch(e){if(e.code==='ENOENT')return null;throw e}
      try{
        const info=await fh.stat()
        if(!info.isFile()||info.size>RULE_BOOK_MAX_BYTES)throw Error('组件规则必须是普通文件且不超过 64 KiB，未覆盖')
        const bytes=Buffer.alloc(RULE_BOOK_MAX_BYTES+1)
        let end=0
        while(end<bytes.length){const {bytesRead}=await fh.read(bytes,end,bytes.length-end,null);if(!bytesRead)break;end+=bytesRead}
        if(end>RULE_BOOK_MAX_BYTES)throw Error('组件规则文件超过 64 KiB，未覆盖')
        return bytes.subarray(0,end)
      }finally{await fh.close()}
    }
    const original=await readCurrent()
    const book=original===null?{version:1,pages:{}}:parseRuleBook(original)
    const entries=Object.hasOwn(book.pages,href)?book.pages[href]:[]
    const prior=entries.find(r=>r.selector===component.selector)
    const saved=prior?{...prior,...component,id:prior.id}:component
    if(prior)entries[entries.indexOf(prior)]=saved
    else entries.push(saved)
    book.pages[href]=entries
    const serialized=Buffer.from(JSON.stringify(book,null,2)+'\n','utf8')
    parseRuleBook(serialized)
    const candidate=path.join(parent,'.component-diff-'+randomUUID()+'.tmp')
    tmpHandle=await fs.open(candidate,'wx',0o600);tmp=candidate
    await tmpHandle.writeFile(serialized);await tmpHandle.sync();await tmpHandle.close();tmpHandle=null
    if(await safeParent(false)!==parent)throw Error('组件规则目录发生变化，未保存')
    // Also decline ordinary edits by another editor which does not use our lock
    // when they are observed before the final rename.
    const beforeRename=await readCurrent()
    if(original===null?beforeRename!==null:beforeRename===null||!original.equals(beforeRename))
      throw Error('其他程序已修改组件规则，保留其更改；请重新选择')
    await fs.rename(tmp,output);tmp=null
    return saved
  }finally{
    try{if(tmpHandle)await tmpHandle.close()}
    finally{
      try{if(tmp)await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}
      finally{if(lease){try{await lease.close()}finally{await fs.unlink(lock).catch(e=>{if(e.code!=='ENOENT')throw e})}}}
    }
  }
}
