import {withOptionalRust} from './rust-image.js'
import {createViewMemo} from './view-memo.js'
import {comparisonImageGrid} from './layouts.js'
export function stackWindow(dimensions, paneCols, spaceRows, index) {
  const [w,h]=dimensions, grid=comparisonImageGrid(dimensions,paneCols,{stack:true})
  const limit=Number.isFinite(spaceRows)?Math.max(3,Math.floor(spaceRows)):24
  if(grid.rows<=limit)return {index:0,total:1,start:0,end:h,...grid}
  const length=Math.max(1,Math.min(h,Math.floor(h*limit/grid.rows)))
  const total=Math.ceil(h/length), page=Math.max(0,Math.min(total-1,index))
  const start=page*length,end=Math.min(h,start+length)
  return {index:page,total,start,end,...comparisonImageGrid([w,end-start],paneCols,{stack:true})}
}
export const stackCropper=String.raw`
import base64, io, json, sys
from PIL import Image
Image.MAX_IMAGE_PIXELS=8_000_000
start,end,logical=map(int,sys.argv[1:4])
with Image.open(io.BytesIO(base64.b64decode(''.join(sys.argv[4:]),validate=True)),formats=['PNG']) as src:
    if not 0<=start<end<=logical: raise ValueError('invalid vertical window')
    start=min(src.height-1,start*src.height//logical)
    end=min(src.height,max(start+1,(end*src.height+logical-1)//logical))
    out=io.BytesIO()
    src.crop((0,start,src.width,end)).save(out,format='PNG')
if out.tell()>280000: raise ValueError('vertical window too large')
print(json.dumps({'png':base64.b64encode(out.getvalue()).decode()}))
`
// Drop in-flight results whenever source, view, size, or current page changes.
export function createStackViewport() {
  const pages=createViewMemo({limit:4,budget:560000})
  let asset=null,index=0,key='',result=null,seq=0
  function clear(){asset=null;index=0;key='';result=null;seq++;pages.clear()}
  function draw(frame,cols,space,widgets,{run,nativeRun,getImageBin,getCwd,redraw}){
    const {Box,Button,Text}=widgets
    if(asset!==frame.png){clear();asset=frame.png}
    const plan=stackWindow(frame.dimensions,cols,space,index)
    index=plan.index
    if(plan.total===1){
      if(key){key='';result=null;seq++}
      return {frame:{png:frame.png,columns:plan.columns,rows:plan.rows}}
    }
    // Rendered PNGs may be smaller than their logical size after compression.
    // Map these logical crop edges onto actual decoded pixel edges in Python.
    const id=[plan.index,plan.start,plan.end].join(':')
    const choose=n=>{index=n;redraw()}
    const controls=Box({key:'stack-pager',flexDirection:'row',columnGap:1,children:[
      ...(plan.index?[Button({key:'stack-up',label:'上一屏',onPress:()=>choose(plan.index-1)})]:[]),
      Text({children:['画面 '+(plan.index+1)+' / '+plan.total],dimColor:true}),
      ...(plan.index+1<plan.total?[Button({key:'stack-down',label:'下一屏',onPress:()=>choose(plan.index+1)})]:[])
    ]})
    if(id!==key){
      key=id;result=pages.get(id)??null;const token=++seq
      if(!result)void Promise.resolve().then(async()=>{
        if(token!==seq)return
        try{
          const x=await pages.load(id,async()=>{
            const chunks=frame.png.match(/.{1,48000}/g)
            const args=[String(plan.start),String(plan.end),String(frame.dimensions[1]),...chunks]
            return withOptionalRust('crop',args,{nativeRun,getImageBin,getCwd},async()=>{
              const r=await run(['python3','-c',stackCropper,...args])
              return r.exitCode===0&&!r.isStdoutTruncated?JSON.parse(r.stdout):null
            })
          })
          if(token===seq)result=x?.png?x:{error:true}
        }catch{if(token===seq)result={error:true}}
        if(token===seq)redraw()
      })
    }
    return {controls,frame:result?.png?{png:result.png,columns:plan.columns,rows:plan.rows}:null,
      message:result?.error?'分屏显示失败，可切换并排':'正在加载适宽画面…',id}
  }
  return {clear,draw}
}
