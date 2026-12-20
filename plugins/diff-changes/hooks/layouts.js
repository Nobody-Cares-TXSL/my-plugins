export const comparisonLayouts = Object.freeze([
  Object.freeze(['split','并排']),
  Object.freeze(['stack','上下']),
  Object.freeze(['swipe','滑动'])
])
export function comparisonCaption(mode, before='修改前', after='修改后') {
  if(mode==='stack') return '上：'+before+' / 下：'+after
  if(mode==='swipe') return '左：'+before+' / 右：'+after
  return before+' → '+after
}
export const boundedColumns=(width, height, cols, maxRows=22)=>
  Math.max(1, Math.min(cols,120,Math.floor(maxRows*2*width/height)))

// Stack compares at reading width. Pane scrolling, not shrinking the entire
// composite, handles the height; other modes keep their compact overview.
export function comparisonImageGrid(dimensions, paneColumns, {stack=false,maxRows=22}={}) {
  const [width,height]=dimensions
  const cols=Number.isFinite(paneColumns)&&paneColumns>=1?Math.floor(paneColumns):48
  const columns=stack?boundedColumns(width,height,cols,64):boundedColumns(width,height,cols,maxRows)
  return {columns,rows:Math.max(1,Math.round(columns*height/width/2))}
}

export function swipeStops(columns){
  return columns>=61?[0,10,20,30,40,50,60,70,80,90,100]:[0,25,50,75,100]
}
