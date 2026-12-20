import {test} from 'node:test'
import assert from 'node:assert/strict'
import {supportsNativeImages,nativeImagesSource} from '../hooks/native-images.js'

const inside={TMUX:'/tmp/tmux-1/default,123,6',TMUX_PANE:'%4',TERM:'tmux-256color',TERM_PROGRAM:'tmux'}
function probe(env,{pane='$6|on|1|0',clients='xterm-ghostty|ghostty 1.4.0|0',status=0}={}){
  const calls=[]
  const child={spawnSync(cmd,args,opts){
    calls.push([cmd,args])
    assert.equal(opts.timeout,400)
    return {status,stdout:args[2]==='display-message'?pane:clients}
  }}
  const result=new Function('process','require',nativeImagesSource+'return supportsNativeImages();')({env},id=>{
    assert.equal(id,'node:child_process')
    return child
  })
  return {result,calls}
}
for(const [name,env,fixture,expected] of [
  ['direct Ghostty',{TERM_PROGRAM:'ghostty'},null,true],
  ['direct Kitty',{TERM:'xterm-kitty'},null,true],
  ['direct plain terminal',{TERM:'xterm-256color'},null,false],
  ['tmux / Ghostty',inside,null,true],
  ['tmux / Kitty',inside,{clients:'xterm-kitty|kitty 0.45|0'},true],
  ['tmux / Alacritty',inside,{clients:'alacritty|alacritty|0'},false],
  ['detached',inside,{clients:''},false],
  ['mixed attached clients',inside,{clients:'xterm-ghostty|ghostty|0\nalacritty|alacritty|0'},false],
  ['control mode',inside,{clients:'xterm-ghostty|ghostty|1'},false],
  ['different-sized window',inside,{pane:'$6|on|1|1'},false],
  ['passthrough off',inside,{pane:'$6|off|1|0'},false],
  ['focus tracking off',inside,{pane:'$6|on|0|0'},false],
  ['tmux missing',inside,{status:null},false],
  ['NO_COLOR',{...inside,NO_COLOR:'1'},null,false],
  ['explicit off',{...inside,CLAUDE_DIFF_UI_NATIVE_IMAGES:'0'},null,false],
  ['invalid pane',{...inside,TMUX_PANE:'-x'},null,false],
  ['GNU screen nesting',{...inside,STY:'42'},null,false],
]){
  test(name,()=>assert.equal(probe(env,fixture??{}).result,expected))
}
test('looks up only the owning pane session and does not touch terminal settings',()=>{
  assert.deepEqual(probe(inside).calls,[
    ['tmux',['-S','/tmp/tmux-1/default','display-message','-p','-t','%4','#{session_id}|#{allow-passthrough}|#{focus-events}|#{window_bigger}']],
    ['tmux',['-S','/tmp/tmux-1/default','list-clients','-t','$6','-F','#{client_termname}|#{client_termtype}|#{client_control_mode}']],
  ])
  assert.equal(typeof supportsNativeImages,'function')
})
