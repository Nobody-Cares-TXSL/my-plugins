import { listOf, numbersOf, statementsOf, unquote } from './mermaid-lex'
import { parseGantt, parseJourney, parseKanban, parseTimeline } from './mermaid-plan'
import type { Gantt, Journey, Kanban, Timeline } from './mermaid-plan'
import { parseGitGraph, parseMindmap, parseQuadrant, parseRadar, parseSankey } from './mermaid-shape'
import type { GitGraph, Mindmap, Quadrant, Radar, Sankey } from './mermaid-shape'
import { parsePacket, parseTreemap } from './mermaid-data'
import type { Packet, Treemap } from './mermaid-data'
import { parseArchitecture, parseBlock, parseC4 } from './mermaid-system'
import type { Architecture, Block, C4 } from './mermaid-system'

export type * from './mermaid-plan'
export type * from './mermaid-shape'
export type * from './mermaid-data'
export type * from './mermaid-system'

type Series = { kind: 'bar' | 'line'; name: string; values: number[] }

export type XyChart = { kind: 'xy'; title: string; labels: string[]; yLabel: string; min: number; max: number; series: Series[] }

type Slice = { label: string; value: number }

export type Pie = { kind: 'pie'; title: string; slices: Slice[] }

export type Chart = XyChart | Pie | Gantt | Timeline | Journey | Kanban | Mindmap | Quadrant | Radar | Sankey | GitGraph | Treemap | Packet | Block | Architecture | C4

// Past these a picture stops being easier to read than the source.
const MAX_POINTS = 60
const MAX_SLICES = 16

export function parseMermaid(title: string, lines: readonly string[], start: number): Chart | null {
  const chart = parseKind(lines, start)

  // A frontmatter title names any chart that did not name itself.
  return chart === null || chart.title !== '' || title === '' ? chart : { ...chart, title }
}

// The header word and the parser that reads the lines after it.
const KINDS: readonly (readonly [RegExp, (body: readonly string[]) => Chart | null])[] = [
  [/^xychart(-beta)?\b/, parseXy],
  [/^gantt\b/, parseGantt],
  [/^timeline\b/, parseTimeline],
  [/^journey\b/, parseJourney],
  [/^kanban\b/, parseKanban],
  [/^mindmap\b/, parseMindmap],
  [/^quadrantChart\b/, parseQuadrant],
  [/^radar(-beta)?\b/, parseRadar],
  [/^sankey(-beta)?\b/, parseSankey],
  [/^gitGraph\b/, parseGitGraph],
  [/^treemap(-beta)?\b/, parseTreemap],
  [/^packet(-beta)?\b/, parsePacket],
  [/^block(-beta)?\s*$/, parseBlock],
  [/^architecture(-beta)?\s*$/, parseArchitecture],
]

function parseKind(lines: readonly string[], start: number): Chart | null {
  const head = (lines[start] ?? '').trim()
  const body = lines.slice(start + 1)

  if (/^pie\b/.test(head)) {
    return parsePie(head, body)
  }

  if (/^C4(Context|Container|Component|Dynamic|Deployment)\s*$/.test(head)) {
    return parseC4(head, body)
  }

  const parse = KINDS.find(([pattern]) => pattern.test(head))?.[1]

  return parse === undefined ? null : parse(body)
}

// A nice round step for about `count` gridlines across `span`.
export function niceStep(span: number, count = 4): number {
  const raw = span / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const unit = raw / power

  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power
}

function parseXy(body: readonly string[]): XyChart | null {
  let title = ''
  let labels: string[] = []
  let yLabel = ''
  let range: [number, number] | null = null
  const series: Series[] = []

  for (const statement of statementsOf(body)) {
    const titled = /^title\s+(.*)$/.exec(statement)
    const xAxis = /^x-axis\s*(?:("[^"]*"|[^[\d\s-][^[]*?))?\s*(?:\[(.*)\]|(-?[\d.]+)\s*-->\s*(-?[\d.]+))?$/.exec(statement)
    const yAxis = /^y-axis\s*(?:("[^"]*"|[^\d\s-][^\d]*?))?\s*(?:(-?[\d.]+)\s*-->\s*(-?[\d.]+))?$/.exec(statement)
    const plotted = /^(bar|line)\s*(?:("[^"]*"|\S+)\s*)?\[(.*)\]$/.exec(statement)

    if (titled !== null) {
      title = unquote(titled[1] ?? '')
    } else if (xAxis !== null) {
      labels = xAxis[2] === undefined ? [] : listOf(xAxis[2])
    } else if (yAxis !== null) {
      yLabel = unquote(yAxis[1] ?? '')
      range = yAxis[2] === undefined ? null : [Number(yAxis[2]), Number(yAxis[3])]
    } else if (plotted !== null) {
      const values = numbersOf(plotted[3] ?? '')

      if (values === null || values.length === 0 || values.length > MAX_POINTS) {
        return null
      }

      series.push({ kind: plotted[1] === 'line' ? 'line' : 'bar', name: unquote(plotted[2] ?? ''), values })
    } else {
      return null
    }
  }

  if (series.length === 0) {
    return null
  }

  const points = Math.max(...series.map(one => one.values.length))
  const all = series.flatMap(one => one.values)
  const low = Math.min(0, ...all)
  const high = Math.max(...all)
  const span = high - low
  const step = niceStep(span)
  const [min, max] = range ?? [low, span === 0 ? low + 1 : low + Math.ceil(span / step) * step]

  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return null
  }

  return {
    kind: 'xy',
    title,
    labels: Array.from({ length: points }, (_, i) => labels[i] ?? String(i + 1)),
    yLabel,
    min,
    max,
    series,
  }
}

function parsePie(head: string, body: readonly string[]): Pie | null {
  let title = unquote(/\btitle\s+(.*)$/.exec(head)?.[1] ?? '')
  const slices: Slice[] = []

  for (const statement of statementsOf(body)) {
    const titled = /^title\s+(.*)$/.exec(statement)
    const slice = /^"([^"]*)"\s*:\s*(\d+(?:\.\d+)?)$/.exec(statement)

    if (titled !== null) {
      title = unquote(titled[1] ?? '')
    } else if (slice !== null) {
      slices.push({ label: unquote(slice[1] ?? ''), value: Number(slice[2]) })
    } else {
      return null
    }
  }

  const total = slices.reduce((sum, slice) => sum + slice.value, 0)

  return slices.length === 0 || slices.length > MAX_SLICES || total <= 0 ? null : { kind: 'pie', title, slices }
}

const CHART_NAMES = {
  xy: 'Chart', pie: 'Pie', gantt: 'Gantt', timeline: 'Timeline', journey: 'Journey', kanban: 'Kanban',
  mindmap: 'Mindmap', quadrant: 'Quadrant', radar: 'Radar', sankey: 'Sankey', git: 'Git graph',
  treemap: 'Treemap', packet: 'Packet', block: 'Block diagram', architecture: 'Architecture',
}

export function chartName(chart: Chart): string {
  return chart.kind === 'c4' ? `C4 ${chart.level.toLowerCase()}` : CHART_NAMES[chart.kind]
}

export const formatValue = (value: number): string =>
  value.toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(value) ? 0 : 2 })

export const formatPercent = (share: number): string => `${Number((share * 100).toFixed(share < 0.1 ? 1 : 0))}%`

// A series' legend name: its own, else its kind, numbered among the unnamed ones of that kind.
export function seriesName(chart: XyChart, i: number): string {
  const series = chart.series[i]

  if (series === undefined || series.name !== '') {
    return series?.name ?? ''
  }

  const same = chart.series.filter(other => other.kind === series.kind && other.name === '')

  return same.length === 1 ? series.kind : `${series.kind} ${same.indexOf(series) + 1}`
}
