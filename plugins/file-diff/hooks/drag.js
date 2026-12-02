import { drawRows } from './diff-view.js'

const WHEEL_COLUMNS = 4
const KEY_MOVES = { up: -1, down: 1, pageup: -10, pagedown: 10 }

export default function Drag({ offset, max, trackpad, fileRevision, scrollRevision, view }, surface) {
  const position = () => {
    const state = surface.state
    return state?.fileRevision === fileRevision && state.scrollRevision === scrollRevision
      ? state : { x: offset, fileRevision, scrollRevision }
  }
  const post = data => surface.post({ fileRevision, scrollRevision, ...data })
  const move = next => {
    const state = position()
    const x = Math.max(0, Math.min(next, max))
    if (x === state.x) return
    surface.setState({ ...state, x })
    post({ x, local: !!view })
  }

  surface.onKey(({ key, ctrl, meta }) => {
    if (key === 'left' || key === 'right') {
      const step = ctrl && meta ? 12 : 8
      move(position().x + (key === 'left' ? -step : step))
    }
    if (key === 'home' || key === 'end') move(key === 'home' ? 0 : max)
    if (KEY_MOVES[key]) post({ dy: KEY_MOVES[key] })
  })
  surface.onPointer(({ type, button, x, alt, ctrl, shift }) => {
    if (trackpad && type === 'move' && !button && alt && ctrl) {
      move(position().x + (shift ? WHEEL_COLUMNS : -WHEEL_COLUMNS))
      return
    }
    const state = position()
    if (type === 'down' && button === 'left') surface.setState({ ...state, drag: { x, offset: state.x } })
    if (state.drag && (type === 'move' || type === 'up')) move(state.drag.offset + state.drag.x - x)
    if (state.drag && type === 'up') surface.setState({ ...position(), drag: null })
  })

  const { Box } = surface.elements
  return Box({ width: '100%', height: '100%', flexDirection: 'column',
    children: view ? drawRows(surface.elements, view, Math.min(position().x, max)) : [],
  })
}
