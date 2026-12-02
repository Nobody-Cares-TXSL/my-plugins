import { codeWindow } from './diff.js'

const DIFF_COLORS = { '+': ['success', 'diffAdded'], '-': ['error', 'diffRemoved'] }

export function drawRows(kit, view, offset) {
  const { Box, Code, Text } = kit
  const { rows, columns, codeColumns, digits, path, unstaged } = view
  const number = value => String(value ?? '').padStart(digits)
  return rows.map(row => {
    if (typeof row === 'string') return Text({ dimColor: true, wrap: 'truncate-end', children: [row] })
    const gutter = number(row.oldNumber) + ' ' + number(row.newNumber) + ' ' + row.mark + ' '
    const [color, fill] = DIFF_COLORS[row.mark] ?? []
    const backgroundColor = unstaged ? fill : undefined
    const source = codeWindow(row, offset, codeColumns)
    return Box({ width: columns, height: 1, flexDirection: 'row', backgroundColor, children: [
      Text({ color: backgroundColor ? undefined : color, dimColor: !color, children: [gutter] }),
      Box({ width: codeColumns, height: 1, overflow: 'hidden', children: source ? [
        Code({ source, path, wrap: 'truncate-end' }),
      ] : [] }),
    ] })
  })
}
