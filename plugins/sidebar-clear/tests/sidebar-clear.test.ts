import { expect, test } from 'claude-code/testing'
import { register } from '../hooks/sidebar-clear.js'

type Pane = { id: string; backgroundColor?: string }
type Forward = (pane: Pane) => string | undefined
type OpenHook = (engine: undefined, pane: Pane, next: Forward) => string | undefined

test('只为未指定背景的插件面板补上透明背景', () => {
  const backgrounds: (string | undefined)[] = []
  register((event: string, open: OpenHook) => {
    expect(event).toBe('ui.open')
    for (const pane of [
      { id: 'filetree' },
      { id: 'custom-pane', backgroundColor: '#223344' },
      { id: 'settings' },
      { id: 'changes' },
    ]) {
      backgrounds.push(open(undefined, pane, forwarded => forwarded.backgroundColor))
    }
  })
  expect(backgrounds).toEqual(['transparent', '#223344', undefined, undefined])
})
