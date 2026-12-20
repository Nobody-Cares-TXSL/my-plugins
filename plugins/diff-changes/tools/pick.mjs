import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {pickerSource} from '../hooks/picker-core.js'

export const pick=new Function('require',pickerSource+';return pick')(createRequire(import.meta.url))

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  let run
  try{
    run=await pick(process.argv[2],process.argv[3])
    console.log('在打开的网页点选组件，按「保存选择」。关闭窗口可取消。')
    console.log(JSON.stringify(await run.done,null,2))
  }catch(e){console.error(e.message);process.exitCode=1}
  finally{await run?.browser.close()}
}
