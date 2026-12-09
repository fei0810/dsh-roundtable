/**
 * Shared SessionProjection definition for `@insightpaper/dsh-roundtable-sidebar`.
 * Strictly validates `tool/result` round and board records (preventing corrupt
 * persisted cache hydration from crashing UI), derives the panelist roster cleanly
 * from surviving rounds (with fallback/failure attribution), and preserves
 * structured graph, axis, and fact-check history.
 */

export const PROJECTION_KEY = 'insightpaperRoundtableSidebar'
export const ROUND_META_KIND = 'insightpaper-roundtable-sidebar/round'
export const REPORT_META_KIND = 'insightpaper-roundtable-sidebar/report'
export const REPORT_SECTIONS = ['recommendation', 'actions', 'agreements', 'disagreements', 'validation']
export const BOARD_META_KIND = 'insightpaper-roundtable-sidebar/board'

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cloneList(list) {
  return Array.isArray(list) ? list.map(item => (isRecord(item) ? { ...item } : item)) : []
}

function isStatementRecord(s) {
  return isRecord(s)
    && typeof s.id === 'string' && s.id !== ''
    && typeof s.name === 'string'
    && typeof s.stance === 'string'
    && (s.status === 'ok' || s.status === 'failed')
    && typeof s.action === 'string'
    && typeof s.body === 'string'
    && typeof s.tldr === 'string'
    && typeof s.model === 'string'
    && typeof s.assignedProvider === 'string'
    && typeof s.assignedModel === 'string'
}

function isStanceRecord(s) {
  return isRecord(s)
    && typeof s.name === 'string'
    && typeof s.stance === 'string'
    && (s.position === undefined || (typeof s.position === 'number' && Number.isFinite(s.position)))
}

function isFactCheckRecord(fc) {
  return isRecord(fc)
    && typeof fc.claim === 'string'
    && typeof fc.status === 'string'
}

function isGraphNodeRecord(n) {
  return isRecord(n) && typeof n.id === 'string' && n.id !== '' && typeof n.label === 'string'
}

function isGraphEdgeRecord(e) {
  return isRecord(e) && typeof e.from === 'string' && typeof e.to === 'string' && typeof e.kind === 'string'
}

function graphLabel(text) {
  return typeof text === 'string' ? text.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim() : ''
}

/** Lay out one branch per relation. Shared targets and cycles refer back to numbered nodes. */
export function renderAsciiGraph(nodes, edges) {
  const outgoing = new Map(nodes.map((node, index) => [node.id, { node, index: index + 1, edges: [] }]))
  const incoming = new Set()
  for (const edge of edges) {
    const source = outgoing.get(edge.from)
    if (!source || !outgoing.has(edge.to)) continue
    source.edges.push(edge)
    if (edge.kind !== 'clashes') incoming.add(edge.to)
  }

  const entries = [...outgoing.values()]
  const sources = entries.filter(entry => entry.edges.length > 0)
  const roots = sources.filter(({ node }) => !incoming.has(node.id))
  const candidates = roots.concat(sources, entries)
  const expanded = new Set()
  const lines = []
  const identify = ({ node, index }) => `[${String(index).padStart(2, '0')}] ${graphLabel(node.label)}`

  function visit(entry, prefix) {
    const { node, edges } = entry
    expanded.add(node.id)
    edges.forEach((edge, index) => {
      const last = index === edges.length - 1
      const target = outgoing.get(edge.to)
      const reference = expanded.has(target.node.id) || edge.kind === 'clashes'
      const direction = edge.kind === 'clashes' ? '<->' : '-->'
      const label = edge.label ? graphLabel(edge.label) : ''
      const kind = graphLabel(edge.kind) || 'derives'
      const relation = label ? `${kind}: ${label}` : kind
      lines.push(`${prefix}${last ? '`' : '+'}--[${relation}] ${direction} ${identify(target)}${reference ? ' (ref)' : ''}`)
      if (!reference) {
        lines[lines.length - 1] += nodeMetadata(target.node)
        visit(target, prefix + (last ? '    ' : '|   '))
      }
    })
  }

  function nodeMetadata(node) {
    const type = graphLabel(node.kind) || 'position'
    const speakers = Array.isArray(node.speakers) ? node.speakers.map(graphLabel).filter(Boolean) : []
    const status = node.status === 'new' || node.status === 'shifted' ? ` [${node.status.toUpperCase()}]` : ''
    return ` [${type}]${speakers.length ? ' (' + speakers.join(', ') + ')' : ''}${status}`
  }

  for (const entry of candidates) {
    if (expanded.has(entry.node.id)) continue
    if (lines.length) lines.push('')
    lines.push(`+-- ${identify(entry)}${nodeMetadata(entry.node)}`)
    visit(entry, '    ')
  }
  return lines.join('\n')
}

export function isRoundMeta(meta) {
  return isRecord(meta)
    && meta.kind === ROUND_META_KIND
    && Number.isInteger(meta.round) && meta.round >= 1
    && typeof meta.mode === 'string'
    && typeof meta.topic === 'string'
    && typeof meta.question === 'string'
    && (meta.context === undefined || (isRecord(meta.context)
      && ['userInput', 'direction', 'rosterDecision'].every(key => typeof meta.context[key] === 'string')))
    && (meta.panel === undefined || (Array.isArray(meta.panel) && meta.panel.every(seat =>
      isRecord(seat) && ['id', 'name', 'stance', 'introduction'].every(key => typeof seat[key] === 'string'))))
    && Array.isArray(meta.statements)
    && meta.statements.every(isStatementRecord)
}

export function isBoardMeta(meta) {
  return isRecord(meta)
    && meta.kind === BOARD_META_KIND
    && Number.isInteger(meta.round) && meta.round >= 1
    && typeof meta.synthesis === 'string'
    && typeof meta.coreContradiction === 'string'
    && typeof meta.graph === 'string'
    && (meta.tensionAxis === undefined || (isRecord(meta.tensionAxis) && typeof meta.tensionAxis.left === 'string' && typeof meta.tensionAxis.right === 'string'))
    && (meta.blindSpots === undefined || (Array.isArray(meta.blindSpots) && meta.blindSpots.every(x => typeof x === 'string')))
    && (meta.stances === undefined || (Array.isArray(meta.stances) && meta.stances.every(isStanceRecord)))
    && (meta.factChecks === undefined || (Array.isArray(meta.factChecks) && meta.factChecks.every(isFactCheckRecord)))
    && (meta.graphNodes === undefined || (Array.isArray(meta.graphNodes) && meta.graphNodes.every(isGraphNodeRecord)))
    && (meta.graphEdges === undefined || (Array.isArray(meta.graphEdges) && meta.graphEdges.every(isGraphEdgeRecord)))
}

export function isReportMeta(meta) {
  return isRecord(meta) && meta.kind === REPORT_META_KIND
    && Number.isInteger(meta.round) && meta.round >= 1
    && ['draft', 'confirmed'].includes(meta.status)
    && typeof meta.userInput === 'string'
    && Array.isArray(meta.graphNodeIds) && meta.graphNodeIds.every(id => typeof id === 'string')
    && isRecord(meta.sections) && REPORT_SECTIONS.every(key => Array.isArray(meta.sections[key])
      && meta.sections[key].every(item => isRecord(item) && typeof item.text === 'string'
        && Array.isArray(item.refs) && item.refs.every(ref => typeof ref === 'string')))
}

export const INITIAL_STATE = Object.freeze({
  topic: '',
  roster: Object.freeze([]),
  rounds: Object.freeze([]),
  boards: Object.freeze([]),
})

function upsertByRound(list, item) {
  const roundNum = Number(item.round)
  const next = list.filter(entry => Number(entry.round) !== roundNum)
  next.push(item)
  next.sort((a, b) => Number(a.round) - Number(b.round))
  return next
}

/** Purely derive speaker roster from current rounds so round replacements never leak stale speakers or models. */
export function deriveRoster(rounds) {
  const byId = new Map()
  for (const r of rounds) {
    for (const s of r.statements || []) {
      const existing = byId.get(s.id)
      const seatIndex = existing !== undefined ? existing.seatIndex : byId.size
      const planned = s.assignedProvider !== '' && s.assignedModel !== ''
        ? `${s.assignedProvider}/${s.assignedModel}`
        : (existing?.assignedRoute ?? '')
      const usedFallback = Boolean(s.status === 'ok' && s.assignedProvider !== '' && s.model === '')
      byId.set(s.id, {
        id: s.id,
        seatIndex,
        name: s.name,
        stance: s.stance,
        assignedProvider: s.assignedProvider,
        assignedModel: s.assignedModel,
        assignedRoute: planned,
        actualModel: s.status === 'ok' ? s.model : '',
        model: s.status === 'ok' ? s.model : '',
        usedFallback,
        lastStatus: s.status,
        lastRound: r.round,
      })
    }
  }
  return [...byId.values()]
}

function withAsciiGraph(board) {
  return board.graphNodes?.length
    ? { ...board, graph: renderAsciiGraph(board.graphNodes, board.graphEdges || []) }
    : board
}

function normalizeState(raw) {
  if (!isRecord(raw)) {
    return { topic: '', roster: [], rounds: [], boards: [] }
  }
  const rounds = Array.isArray(raw.rounds)
    ? raw.rounds.filter(isRoundMeta).map(r => ({
      ...r,
      statements: cloneList(r.statements),
      ...r.panel ? { panel: cloneList(r.panel) } : {},
      ...r.context ? { context: { ...r.context } } : {},
    }))
    : []
  rounds.sort((a, b) => Number(a.round) - Number(b.round))

  const boards = Array.isArray(raw.boards)
    ? raw.boards.filter(isBoardMeta).map(b => ({
      ...b,
      tensionAxis: isRecord(b.tensionAxis) && typeof b.tensionAxis.left === 'string' && typeof b.tensionAxis.right === 'string'
        ? {
          ...typeof b.tensionAxis.id === 'string' && b.tensionAxis.id !== '' ? { id: b.tensionAxis.id } : {},
          left: b.tensionAxis.left,
          right: b.tensionAxis.right,
        }
        : undefined,
      blindSpots: Array.isArray(b.blindSpots) ? [...b.blindSpots] : [],
      graphNodes: cloneList(b.graphNodes).map(n => ({
        ...n,
        detail: typeof n.detail === 'string' ? n.detail : '',
        kind: typeof n.kind === 'string' ? n.kind : 'position',
        status: typeof n.status === 'string' ? n.status : 'steady',
        speakers: Array.isArray(n.speakers) ? [...n.speakers] : [],
      })),
      graphEdges: cloneList(b.graphEdges).map(e => ({
        ...e,
        label: typeof e.label === 'string' ? e.label : '',
      })),
      stances: cloneList(b.stances),
      factChecks: cloneList(b.factChecks),
    })).map(withAsciiGraph)
    : []
  boards.sort((a, b) => Number(a.round) - Number(b.round))

  return {
    topic: typeof raw.topic === 'string' ? raw.topic : '',
    roster: deriveRoster(rounds),
    rounds,
    boards,
    ...isReportMeta(raw.report) && raw.report.round === rounds.at(-1)?.round
      && raw.report.round === boards.at(-1)?.round ? { report: raw.report } : {},
  }
}

const stateSchema = {
  parse(value) {
    if (!isRecord(value) || typeof value.topic !== 'string' || !Array.isArray(value.rounds) || !value.rounds.every(isRoundMeta)) {
      throw new Error('roundtable-sidebar: invalid projection state')
    }
    if (value.boards !== undefined && (!Array.isArray(value.boards) || !value.boards.every(isBoardMeta))) {
      throw new Error('roundtable-sidebar: invalid projection boards')
    }
    if (value.report !== undefined && !isReportMeta(value.report)) {
      throw new Error('roundtable-sidebar: invalid projection report')
    }
    return normalizeState(value)
  },
}

export const projectionDefinition = {
  key: PROJECTION_KEY,
  stateVersion: 1,
  stateSchema,
  init: () => INITIAL_STATE,
  apply(state, event) {
    if (event?.type !== 'tool/result') return state
    const meta = event.data?.meta
    if (isRoundMeta(meta)) {
      const base = normalizeState(state)
      const nextRounds = upsertByRound(base.rounds, meta)
      const nextTopic = meta.topic !== '' ? meta.topic : base.topic
      return {
        topic: nextTopic,
        roster: deriveRoster(nextRounds),
        rounds: nextRounds,
        boards: base.boards,
      }
    }
    if (isBoardMeta(meta)) {
      const base = normalizeState(state)
      const nextTopic = typeof meta.topic === 'string' && meta.topic !== '' ? meta.topic : base.topic
      return {
        topic: nextTopic,
        roster: base.roster,
        rounds: base.rounds,
        boards: upsertByRound(base.boards, withAsciiGraph(meta)),
      }
    }
    if (isReportMeta(meta)) {
      const base = normalizeState(state)
      if (base.rounds.at(-1)?.round === meta.round && base.boards.at(-1)?.round === meta.round) {
        return { ...base, report: meta }
      }
    }
    return state
  },
  wire: {
    summary: false,
    viewSchema: stateSchema,
    view(state) {
      return normalizeState(state)
    },
  },
}
