import { clamp } from './diff.js'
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
  const move = (state, next, drag = state.drag) => {
    const x = clamp(next, max)
    if (x === state.x && drag === state.drag) return
    surface.setState({ ...state, x, drag })
    if (x !== state.x) post({ x, local: !!view })
  }

  surface.onKey(({ key, ctrl, meta }) => {
    if (key === 'left' || key === 'right') {
      const step = ctrl && meta ? 12 : 8
      const state = position()
      move(state, state.x + (key === 'left' ? -step : step))
    }
    if (key === 'home' || key === 'end') move(position(), key === 'home' ? 0 : max)
    if (KEY_MOVES[key]) post({ dy: KEY_MOVES[key] })
  })
  surface.onPointer(({ type, button, x, alt, ctrl, shift }) => {
    const state = position()
    if (trackpad && type === 'move' && !button && alt && ctrl) {
      move(state, state.x + (shift ? WHEEL_COLUMNS : -WHEEL_COLUMNS))
      return
    }
    if (type === 'down' && button === 'left') surface.setState({ ...state, drag: { x, offset: state.x } })
    if (state.drag && (type === 'move' || type === 'up')) {
      move(state, state.drag.offset + state.drag.x - x, type === 'up' ? null : state.drag)
    }
  })

  const { Box } = surface.elements
  return Box({ width: '100%', height: '100%', flexDirection: 'column',
    children: view ? drawRows(surface.elements, view, Math.min(position().x, max)) : [],
  })
}
