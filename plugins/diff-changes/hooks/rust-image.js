// No compilation or shell in the Mod; a separate probe locates the trusted
// Linux-only png-renderer installed by the user.
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function byteAt(s,i) {
  const off=Math.floor(i/3)*4+(i%3), a=alphabet.indexOf(s[off]), b=alphabet.indexOf(s[off+1])
  if(a<0||b<0)return -1
  const shift=(i%3)*2
  return ((a<<(2+shift))|(b>>(4-shift)))&255
}
function word(s,i){return byteAt(s,i)*16777216+byteAt(s,i+1)*65536+byteAt(s,i+2)*256+byteAt(s,i+3)}
function size(s){
  if(typeof s!=='string'||s.length<40||!s.startsWith('iVBORw0KGgoAAAANSUhEU'))return null
  const w=word(s,16),h=word(s,20)
  return w>0&&h>0&&w*h<=16_000_000?[w,h]:null
}
function expectSize(mode,args){
  if(mode==='crop'){
    const [start,end,logical]=args.slice(0,3).map(Number),d=size(args[3])
    if(!d||![start,end,logical].every(Number.isSafeInteger)||start<0||start>=end||end>logical||logical>16000)return null
    return [d[0],Math.max(1,Math.ceil(end*d[1]/logical)-Math.floor(start*d[1]/logical))]
  }
  const a=size(args[1]),b=size(args[2])
  return a&&b&&a[0]===b[0]&&a[1]===b[1]&&(mode==='stack'||mode==='swipe')?[a[0],mode==='stack'?a[1]*2+10:a[1]]:null
}
export function trustedImagePath(bin,cwd){
  if(typeof bin!=='string'||bin.length>2048||!bin.startsWith('/')||!bin.endsWith('/png-renderer')||
     /[\u0000-\u001f\u007f\\]/.test(bin)||bin.split('/').slice(1).some(x=>!x||x==='.'||x==='..'))return false
  if(typeof cwd!=='string'||!cwd.startsWith('/'))return false
  const root=cwd.replace(/\/+$/,'')
  return root!==''&&!bin.startsWith(root+'/')
}
let decodeTable,crcTable
function rawBytes(p,n){
  if(typeof Uint8Array.fromBase64==='function')return Uint8Array.fromBase64(p)
  if(!decodeTable){decodeTable=new Uint8Array(128); for(let i=0;i<64;i++)decodeTable[alphabet.charCodeAt(i)]=i}
  const out=new Uint8Array(n)
  for(let i=0,j=0;i<p.length;i+=4){
    const v=(decodeTable[p.charCodeAt(i)]<<18)|(decodeTable[p.charCodeAt(i+1)]<<12)|
      (decodeTable[p.charCodeAt(i+2)]<<6)|decodeTable[p.charCodeAt(i+3)]
    out[j++]=v>>16;if(j<n)out[j++]=v>>8;if(j<n)out[j++]=v
  }
  return out
}
function crc32(bytes,start,end){
  if(!crcTable){
    crcTable=new Uint32Array(256)
    for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);crcTable[i]=c}
  }
  let c=0xffffffff
  for(let i=start;i<end;i++)c=crcTable[(c^bytes[i])&255]^(c>>>8)
  return (c^0xffffffff)>>>0
}
function validResult(r,expected,limit){
  if(!r||r.exitCode!==0||r.isStdoutTruncated||typeof r.stdout!=='string'||r.stdout.length>Math.ceil(limit/3)*4+256)return null
  const data=JSON.parse(r.stdout),p=data?.png,d=data?.dimensions
  if(typeof p!=='string'||p.length<64||p.length%4||p.length>Math.ceil(limit/3)*4||
     !Array.isArray(d)||d.length!==2||d[0]!==expected[0]||d[1]!==expected[1])return null
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(p))return null
  const actual=size(p);if(!actual||actual[0]!==d[0]||actual[1]!==d[1])return null
  const n=p.length/4*3-(p.endsWith('==')?2:p.endsWith('=')?1:0)
  if(n>limit||n<57)return null
  const raw=rawBytes(p,n)
  // No inflation in the hook. Chunk CRCs catch damaged output; only trusted
  // renderer semantics, not arbitrary third-party content, are supported.
  let pos=8,idatBytes=0
  for(let count=0;count<4096&&pos+12<=n;count++){
    const len=word(p,pos),type=word(p,pos+4),next=pos+12+len
    if(next>n||crc32(raw,pos+4,next-4)!==word(p,next-4))return null
    if(type===0x49454e44)return idatBytes>=6&&len===0&&next===n&&word(p,pos+8)===0xae426082?{png:p,dimensions:d}:null
    if(type===0x49484452){if(pos!==8||len!==13)return null}
    else if(type===0x49444154)idatBytes+=len
    else if(type!==0x73524742||len!==1||idatBytes)return null
    pos=next
  }
  return null
}
export async function withOptionalRust(mode,args,ops,fallback){
  if(ops?.getImageBin&&ops?.nativeRun){
    try{
      const bin=await ops.getImageBin()
      // No session lookup, PNG parsing or child process in the default path.
      if(bin&&trustedImagePath(bin,await ops.getCwd())&&args.every(s=>typeof s==='string'&&s.length<=120000)&&args.reduce((n,s)=>n+s.length,0)<=800000){
        const expected=expectSize(mode,args)
        if(expected){
          const out=validResult(await ops.nativeRun([bin,mode,...args]),expected,mode==='crop'?280000:300000)
          if(out)return out
        }
      }
    }catch{/* Missing binary/runtime, timeout, invalid result, unsupported host or PNG: use Pillow. */}
  }
  return await fallback()
}
