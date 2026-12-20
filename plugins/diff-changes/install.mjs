#!/usr/bin/env node
import fs from 'node:fs'
import p from 'node:path'
import os from 'node:os'
import {createRequire} from 'node:module'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {nativeInstallPath,inspectInstalled,rustInstallParts} from './hooks/rust-install-path.js'
import {withOptionalRust} from './hooks/rust-image.js'
const base=p.dirname(fileURLToPath(import.meta.url))
const require=createRequire(import.meta.url)
// The same code is inlined into the Mod probe; provide CJS require here too.
const api=new Function('require','const nativeInstallPath='+nativeInstallPath.toString()+
  ';return {nativeInstallPath,inspectInstalled:'+inspectInstalled.toString()+'}')(require)
const png='iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNU+LCAgYGBiYGBgYGBAQAT6gG0UJ4H9wAAAABJRU5ErkJggg=='
const home=os.homedir()
const opts={encoding:'utf8',maxBuffer:160000,killSignal:'SIGKILL'}
const invoke=(argv,timeout)=>spawnSync(argv[0],argv.slice(1),{...opts,timeout,cwd:base})
const fallback=why=>console.error('提示：'+why+'\nRust 加速未启用，图片对比继续使用 Pillow。修复后可重新运行安装脚本。')
const errText=r=>(r.stderr||r.error?.message||r.signal||('退出码 '+r.status)).trim().slice(0,2600)
async function verify(bin){
  const check=await withOptionalRust('stack',['50',png,png],{
    getImageBin:()=>bin,getCwd:()=>base,
    nativeRun:argv=>{const r=invoke(argv,3500);return {exitCode:r.status,stdout:r.stdout}}
  },()=>null)
  return check?.dimensions?.join('x')==='2x14'
}
async function install(){
  if(process.argv.length!==2)throw Error('用法：node install.mjs（不需要参数）')
  if(process.platform!=='linux'){fallback('自动编译目前只支持 Linux。');return}
  const bin=api.nativeInstallPath(home,rustInstallParts,true)
  if(!bin)throw Error('安装目录不是由当前用户独占写入的真实目录；没有写入可执行文件。')
  let exists=false
  try{fs.lstatSync(bin);exists=true}catch(e){if(e.code!=='ENOENT')throw e}
  if(exists){
    if(api.inspectInstalled(home,rustInstallParts,base)&&await verify(bin)){
      console.log('Rust 已启用：复用已验过的本机编译产物，未重新编译。');return
    }
    throw Error('安装位置已有未通过校验的文件；未覆盖。检查后移走旧文件再重试：'+bin)
  }
  const tool=process.env.RUSTC||'rustc'
  if(tool!=='rustc'&&!p.isAbsolute(tool))throw Error('RUSTC 如需指定，必须是可信编译器的绝对路径。')
  const probe=invoke([tool,'--version'],10000)
  if(probe.error?.code==='ENOENT'){fallback('未找到 Rust 编译器 rustc。请先安装或启用本机 Rust，再重试；不会自动联网安装。');return}
  if(probe.status!==0){fallback('Rust 编译器无法运行：'+errText(probe));return}
  const dir=fs.mkdtempSync(p.join(p.dirname(bin),'.build-')),tmp=p.join(dir,'png-renderer')
  try{
    console.log('正在本机编译 Rust 图片加速器…')
    const result=invoke([tool,'--edition=2021','-C','opt-level=3','-C','strip=symbols','-C','panic=abort',
      '-C','link-arg=-l:libpng16.so.16',p.join(base,'rust-image','renderer.rs'),'-o',tmp],120000)
    if(result.status!==0){
      const raw=errText(result)
      fallback('Rust 编译失败：'+raw+(/(?:cannot find|not found).*libpng16/s.test(raw)?'\n请安装发行版的 libpng16 运行库。':''))
      return
    }
    fs.chmodSync(tmp,0o700)
    if(!await verify(tmp)){fallback('Rust 编译完成，但真实 PNG 自检失败，未启用该文件。');return}
    try{fs.linkSync(tmp,bin)}catch(e){if(e.code!=='EEXIST')throw e}
    if(!api.inspectInstalled(home,rustInstallParts,base)||!await verify(bin))throw Error('安装结果未通过校验。')
    console.log('Rust 安装成功：已通过 PNG 自检。重新打开 Claude 即可，无需配置环境变量。')
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
}
install().catch(e=>fallback(e.message))
