// Shared by the installer and the Mod; native code is never loaded from the
// worktree under review. Resolve ~/.local on the user's own computer.
export const rustInstallParts=['.local','share','claude-diff-changes','native','v1.6.0-beta.12']
export function nativeInstallPath(home,parts,create=false) {
  const fs=require('node:fs'),p=require('node:path')
  if(process.platform!=='linux'||typeof process.getuid!=='function'||!p.isAbsolute(home))return null
  const uid=process.getuid()
  let dir=fs.realpathSync(home)
  const homeStat=fs.statSync(dir)
  if(!homeStat.isDirectory()||homeStat.uid!==uid||(homeStat.mode&0o022))return null
  for(const part of parts){
    dir=p.join(dir,part)
    try{if(create)fs.mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
    const s=fs.lstatSync(dir)
    if(!s.isDirectory()||s.uid!==uid||(s.mode&0o022))return null
  }
  return p.join(dir,'png-renderer')
}
export function inspectInstalled(home,parts,cwd) {
  const fs=require('node:fs'),p=require('node:path')
  const file=nativeInstallPath(home,parts)
  if(!file)return null
  const st=fs.lstatSync(file)
  if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o022)||(st.mode&0o100)===0)return null
  const root=fs.realpathSync(cwd)
  if(file.startsWith(root.endsWith(p.sep)?root:root+p.sep))return null
  return file
}
const probe='const nativeInstallPath='+nativeInstallPath.toString()+';try{const p=('+inspectInstalled.toString()+')(process.argv[1],'+JSON.stringify(rustInstallParts)+',process.argv[2]);if(p)process.stdout.write(JSON.stringify(p))}catch{}'
const cache=new Map()
export async function getInstalledImageBin($,cwd) {
  const explicit=await $.env.get('CLAUDE_DIFF_RUST_IMAGE_BIN')
  if(explicit)return explicit==='off'?null:explicit
  const home=await $.env.get('HOME')
  if(typeof home!=='string'||!home.startsWith('/'))return null
  const project=cwd||await $.session.cwd()
  if(typeof project!=='string'||!project.startsWith('/'))return null
  const key=JSON.stringify([home,project])
  if(!cache.has(key)){
    if(cache.size>=24)cache.delete(cache.keys().next().value)
    cache.set(key,(async()=>{
      try{
        const r=await $.process.run(['node','-e',probe,'--',home,project],{timeoutMs:1000})
        if(r.exitCode===0&&!r.isStdoutTruncated&&typeof r.stdout==='string'&&r.stdout.length<2300)
          return JSON.parse(r.stdout)
      }catch{}
      return null
    })())
  }
  return cache.get(key)
}
