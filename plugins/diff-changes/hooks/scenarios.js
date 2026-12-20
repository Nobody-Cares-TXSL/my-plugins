// Project-owned, declarative review states. No shell commands or config code.
export function readScenarios(cwd) {
  const fs=require('node:fs'), path=require('node:path'), {createHash}=require('node:crypto')
  const file=path.join(fs.realpathSync(cwd),'.diff-changes-scenarios.json')
  let fd
  try{fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)}
  catch(e){if(e.code==='ENOENT')return {scenarios:[],revision:null};throw Error('审阅场景配置必须是项目根目录内的普通 JSON 文件')}
  let bytes
  try{
    const info=fs.fstatSync(fd)
    if(!info.isFile()||info.size>32768)throw Error('审阅场景配置必须是 32 KiB 以内的普通文件')
    const buffer=Buffer.alloc(info.size+1)
    let n=0
    while(n<buffer.length){const got=fs.readSync(fd,buffer,n,buffer.length-n,n);if(!got)break;n+=got}
    const end=fs.fstatSync(fd)
    if(n!==info.size||end.mtimeMs!==info.mtimeMs||end.ctimeMs!==info.ctimeMs)throw Error('审阅场景配置正在修改，请重开提案')
    bytes=buffer.subarray(0,n)
  }finally{fs.closeSync(fd)}
  const fail=()=>{throw Error('审阅场景配置无效：检查版本、场景 ID、尺寸、步骤和状态断言')}
  let doc
  try{doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{fail()}
  const object=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k))
  const string=(s,max)=>typeof s==='string'&&s.trim()&&s.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s)
  const dim=n=>Number.isInteger(n)&&n>=280&&n<=1600
  const ids=new Set()
  if(!object(doc,['version','scenarios'])||doc.version!==1||!Array.isArray(doc.scenarios)||doc.scenarios.length<1||doc.scenarios.length>6)fail()
  for(const s of doc.scenarios) {
    if(!object(s,['id','label','width','height','steps','expect'])||typeof s.id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(s.id)||ids.has(s.id)||!string(s.label,28)||!dim(s.width)||!dim(s.height)||(s.expect!==undefined&&!string(s.expect,225)))fail()
    ids.add(s.id)
    if(s.steps!==undefined){
      if(!Array.isArray(s.steps)||s.steps.length>8)fail()
      for(const row of s.steps){
        if(!object(row,['action','selector','text','key'])||!string(row.selector,225))fail()
        if(row.action==='click'&&row.key===undefined&&row.text===undefined)continue
        if(row.action==='fill'&&row.key===undefined&&typeof row.text==='string'&&row.text.length<=200)continue
        if(row.action==='press'&&row.text===undefined&&['Enter','Escape','Tab','Space','ArrowDown','ArrowUp'].includes(row.key))continue
        fail()
      }
    }
  }
  return {scenarios:doc.scenarios,revision:createHash('sha256').update(bytes).digest('hex')}
}
