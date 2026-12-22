/**
 * Shared SessionProjection definition for `@insightpaper/dsh-roundtable-sidebar`.
 * Strictly validates `tool/result` round, board, and report records (preventing corrupt
 * persisted cache hydration from crashing UI), derives the panelist roster cleanly
 * from surviving rounds (with fallback/failure attribution and grounding dossiers),
 * folds runtime telemetry (`board` retries, Goal interruptions, search evidence),
 * and exposes computed quality metrics.
 */
import { EMPTY_TELEMETRY, computeRoundtableMetrics, extractSourceTokens, extractStructuredFileSources, isFailedToolResult, searchEvidencePayload } from './metrics.js'
import { normalizeTemplateId, templateFromPanel } from './templates.js'

export const PROJECTION_KEY = 'insightpaperRoundtableSidebar'
export const ROUND_META_KIND = 'insightpaper-roundtable-sidebar/round'
export const REPORT_META_KIND = 'insightpaper-roundtable-sidebar/report'
export const QUESTION_TYPES = ['explore', 'execute']
export const EXECUTE_REPORT_SECTIONS = ['recommendation', 'actions', 'risks', 'conditions', 'agreements', 'disagreements', 'validation']
export const EXPLORE_REPORT_SECTIONS = ['agreements', 'mechanisms', 'discriminators', 'openQuestions']
export const REPORT_SECTIONS = EXECUTE_REPORT_SECTIONS
export const BOARD_META_KIND = 'insightpaper-roundtable-sidebar/board'

export const CRUX_STATUSES = Object.freeze(['open', 'converging', 'settled', 'dropped'])
export const CRUX_CATEGORIES = Object.freeze(['route-conflict', 'data-contradiction', 'hidden-trend', 'missing-baseline'])
export const POSITION_MOVES = Object.freeze(['new', 'held', 'shifted', 'conceded'])
export const EFFECT_KINDS = Object.freeze(['raise', 'push', 'oppose', 'concede', 'settle', 'premise'])
export const MAX_PATCH_CRUXES = 6
export const MAX_ACTIVE_CRUXES = 4
export const DUPLICATE_SIMILARITY = 0.6
export const SIMILAR_SIMILARITY = 0.3
export const USER_ID = 'user'

const MAX_OBSERVED_SOURCES = 1000
const CRUX_ID_RE = /^[a-z][a-z0-9-]{1,47}$/u
const ROUND_PREFIX_RE = /^fc-r\d+-/u

const textLen = s => Array.from(s).length
const isCruxActive = status => status === 'open' || status === 'converging'

/** `fc-r3-endmotif-mds` → `endmotif-mds`; other ids are kept as they are. */
export function normalizeCheckId(id) {
  return typeof id === 'string' ? id.trim().replace(ROUND_PREFIX_RE, '') : ''
}

/** Character-bigram Jaccard similarity; works for Chinese and English without a tokenizer. */
export function textSimilarity(a, b) {
  const grams = (text) => {
    const chars = Array.from(String(text || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ''))
    const set = new Set()
    for (let i = 0; i < chars.length - 1; i += 1) set.add(chars[i] + chars[i + 1])
    if (chars.length === 1) set.add(chars[0])
    return set
  }
  const ga = grams(a)
  const gb = grams(b)
  if (ga.size === 0 || gb.size === 0) return 0
  let inter = 0
  for (const g of ga) if (gb.has(g)) inter += 1
  return inter / (ga.size + gb.size - inter)
}

function transitionAllowed(prev, next, reopenReason) {
  if (!prev || prev === next || next === 'dropped') return true
  if (prev === 'open') return next === 'converging' || next === 'settled'
  if (prev === 'converging') return next === 'open' || next === 'settled'
  if (prev === 'settled') return next === 'open' && typeof reopenReason === 'string' && reopenReason.trim() !== ''
  if (prev === 'dropped') return next === 'open'
  return false
}

export const LEAN_POSITIONS = Object.freeze({ '-2': 12, '-1': 31, '0': 50, '1': 69, '2': 88 })

function mergeCrux(prev, patch) {
  if (!prev) return { ...patch, positions: [...(patch.positions || [])] }
  const positions = new Map((prev.positions || []).map(p => [p.speakerId, p]))
  for (const p of patch.positions || []) positions.set(p.speakerId, p)
  const evidence = patch.evidence !== undefined
    ? [...new Set([...(prev.evidence || []), ...patch.evidence])]
    : (prev.evidence ? [...prev.evidence] : undefined)
  const axisChanged = Boolean(
    prev.axis && patch.axis
    && (normalizeClaimKey(prev.axis.left) !== normalizeClaimKey(patch.axis.left)
      || normalizeClaimKey(prev.axis.right) !== normalizeClaimKey(patch.axis.right)),
  )
  const merged = {
    ...prev,
    ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    ...evidence !== undefined ? { evidence } : {},
    ...axisChanged ? { axisChanged: true } : {},
    positions: [...positions.values()],
  }
  if (merged.status !== 'settled') {
    delete merged.resolution
  }
  return merged
}

/**
 * Validate one board call's `{ cruxes, effects }` against the ledger built so far.
 * ctx: { round, ledger: Map<id, crux>, panelIds: Set, refs: Set (refs saved this round), checkIds: Set (normalized) }
 * Returns { ok, errors: string[], cruxes, effects } where cruxes/effects are normalized patches.
 */
export function validateCruxPatch(raw, ctx) {
  const errors = []
  const fail = msg => { errors.push(msg) }
  if (!isRecord(raw)) return { ok: false, errors: ['Provide an object with "cruxes" and "effects".'], cruxes: [], effects: [] }
  const rawCruxes = raw.cruxes === undefined ? [] : raw.cruxes
  const rawEffects = raw.effects === undefined ? [] : raw.effects
  const maxPatch = Number.isInteger(ctx?.maxPatchCruxes) && ctx.maxPatchCruxes >= MAX_PATCH_CRUXES ? ctx.maxPatchCruxes : MAX_PATCH_CRUXES
  if (!Array.isArray(rawCruxes) || rawCruxes.length > maxPatch) fail(`"cruxes" must be an array of 0-${maxPatch} changed cruxes.`)
  if (!Array.isArray(rawEffects)) fail('"effects" must be an array.')
  if (errors.length) return { ok: false, errors, cruxes: [], effects: [] }

  const ledger = ctx.ledger || new Map()
  const merged = new Map(ledger)
  const cruxes = []
  const seenIds = new Set()

  rawCruxes.forEach((c, i) => {
    const at = `cruxes[${i}]`
    if (!isRecord(c)) { fail(`${at} must be an object.`); return }
    const id = typeof c.id === 'string' ? c.id.trim() : ''
    if (!CRUX_ID_RE.test(id)) { fail(`${at}.id must be kebab-case (a-z, 0-9, -), 2-48 chars.`); return }
    if (seenIds.has(id)) { fail(`${at}.id "${id}" appears twice in this patch.`); return }
    seenIds.add(id)
    const prev = ledger.get(id)

    const patch = { id }
    if (c.question !== undefined) {
      if (typeof c.question !== 'string' || textLen(c.question.trim()) < 4 || textLen(c.question.trim()) > 60) fail(`${at}.question must be 4-60 characters.`)
      else patch.question = c.question.trim()
    } else if (!prev) fail(`${at}.question is required for a new crux.`)

    if (!prev && patch.question) {
      const distinctFrom = new Set(Array.isArray(c.distinctFrom) ? c.distinctFrom : [])
      for (const other of merged.values()) {
        if (other.status === 'dropped') continue
        const sim = textSimilarity(patch.question, other.question)
        if (sim >= DUPLICATE_SIMILARITY) {
          fail(`${at} looks like existing crux "${other.id}" (similarity ${sim.toFixed(2)}); reuse that id instead of creating "${id}".`)
        } else if (sim >= SIMILAR_SIMILARITY && !distinctFrom.has(other.id)) {
          fail(`${at} is close to existing crux "${other.id}" (similarity ${sim.toFixed(2)}). Reuse that id, or add "distinctFrom": ["${other.id}"] if it is a genuinely different question.`)
        }
      }
    }

    if (c.status !== undefined && !CRUX_STATUSES.includes(c.status)) fail(`${at}.status must be one of ${CRUX_STATUSES.join(', ')}.`)
    else if (c.status !== undefined) patch.status = c.status
    else if (!prev) fail(`${at}.status is required for a new crux.`)
    if (prev && patch.status && !transitionAllowed(prev.status, patch.status, c.reopenReason)) {
      fail(`${at}: status cannot go from "${prev.status}" to "${patch.status}"${prev.status === 'settled' ? ' without reopenReason' : ''}.`)
    }

    if (c.category !== undefined && c.category !== '') {
      if (typeof c.category !== 'string' || !CRUX_CATEGORIES.includes(c.category.trim())) {
        fail(`${at}.category must be one of ${CRUX_CATEGORIES.join(', ')}.`)
      } else patch.category = c.category.trim()
    }

    if (c.raisedBy !== undefined) {
      if (c.raisedBy !== USER_ID && c.raisedBy !== 'moderator' && !ctx.panelIds?.has(c.raisedBy)) fail(`${at}.raisedBy must be a panel speaker id, "user" or "moderator".`)
      else patch.raisedBy = c.raisedBy
    }

    if (c.axis !== undefined) {
      if (!isRecord(c.axis) || typeof c.axis.left !== 'string' || typeof c.axis.right !== 'string'
        || !c.axis.left.trim() || !c.axis.right.trim() || textLen(c.axis.left.trim()) > 24 || textLen(c.axis.right.trim()) > 24) {
        fail(`${at}.axis needs short "left" and "right" labels (<= 24 chars each).`)
      } else patch.axis = { left: c.axis.left.trim(), right: c.axis.right.trim() }
    }

    for (const [key, max] of [['settleBy', 160], ['resolution', 120], ['reopenReason', 160]]) {
      if (c[key] === undefined) continue
      if (typeof c[key] !== 'string' || !c[key].trim() || textLen(c[key].trim()) > max) fail(`${at}.${key} must be 1-${max} characters.`)
      else patch[key] = c[key].trim()
    }

    if (c.positions !== undefined) {
      if (!Array.isArray(c.positions)) fail(`${at}.positions must be an array.`)
      else {
        patch.positions = []
        c.positions.forEach((p, j) => {
          const pat = `${at}.positions[${j}]`
          if (!isRecord(p)) { fail(`${pat} must be an object.`); return }
          if (p.speakerId !== USER_ID && !ctx.panelIds?.has(p.speakerId)) { fail(`${pat}.speakerId "${p.speakerId}" is not on the panel.`); return }
          if (typeof p.text !== 'string' || !p.text.trim() || textLen(p.text.trim()) > 80) { fail(`${pat}.text must be 1-80 characters.`); return }
          if (!POSITION_MOVES.includes(p.move)) { fail(`${pat}.move must be one of ${POSITION_MOVES.join(', ')}.`); return }
          const out = { speakerId: p.speakerId, text: p.text.trim(), move: p.move, round: ctx.round }
          if (p.lean !== undefined) {
            if (!Number.isInteger(p.lean) || p.lean < -2 || p.lean > 2) { fail(`${pat}.lean must be an integer between -2 and 2.`); return }
            out.lean = p.lean
            out.position = LEAN_POSITIONS[String(p.lean)]
          } else if (p.position !== undefined) {
            if (!Number.isInteger(p.position) || p.position < 0 || p.position > 100) { fail(`${pat}.position must be an integer 0-100.`); return }
            out.position = p.position
          }
          patch.positions.push(out)
        })
      }
    }

    if (c.evidence !== undefined) {
      if (!Array.isArray(c.evidence)) fail(`${at}.evidence must be an array of fact-check ids.`)
      else {
        patch.evidence = []
        for (const e of c.evidence) {
          const nid = normalizeCheckId(e)
          if (!ctx.checkIds?.has(nid)) fail(`${at}.evidence "${e}" is not a saved fact-check id.`)
          else patch.evidence.push(nid)
        }
      }
    }

    const after = mergeCrux(prev, patch)
    if (after.status === 'settled' && !after.resolution) fail(`${at}: a settled crux needs "resolution".`)
    if (isCruxActive(after.status) && !after.settleBy) fail(`${at}: an open or converging crux needs "settleBy".`)
    if (after.positions?.some(p => p.position !== undefined) && !after.axis) fail(`${at}: positions carry coordinates but the crux has no axis.`)
    merged.set(id, after)
    cruxes.push(patch)
  })

  const active = [...merged.values()].filter(c => isCruxActive(c.status)).length
  const maxActive = Number.isInteger(ctx?.maxActiveCruxes) && ctx.maxActiveCruxes >= MAX_ACTIVE_CRUXES
    ? ctx.maxActiveCruxes
    : MAX_ACTIVE_CRUXES
  if (active > maxActive) fail(`${active} cruxes are open or converging; merge or settle some (max ${maxActive}).`)

  const effects = []
  if (Array.isArray(rawEffects)) {
    rawEffects.forEach((e, i) => {
      const at = `effects[${i}]`
      if (!isRecord(e)) { fail(`${at} must be an object.`); return }
      if (!ctx.refs?.has(e.ref)) { fail(`${at}.ref "${e.ref}" is not a speech saved this round.`); return }
      const target = typeof e.crux === 'string' ? e.crux.trim() : ''
      const okTarget = merged.has(target) || /^blind:\d+$/u.test(target)
        || (target.startsWith('check:') && ctx.checkIds?.has(normalizeCheckId(target.slice(6))))
      if (!okTarget) { fail(`${at}.crux "${e.crux}" is not a known crux id, blind:<n> or check:<id>.`); return }
      if (!EFFECT_KINDS.includes(e.kind)) { fail(`${at}.kind must be one of ${EFFECT_KINDS.join(', ')}.`); return }
      effects.push({ ref: e.ref, crux: target.startsWith('check:') ? `check:${normalizeCheckId(target.slice(6))}` : target, kind: e.kind })
    })
  }

  return { ok: errors.length === 0, errors, cruxes, effects }
}

/**
 * Fold validated patches, round by round, into the crux ledger.
 * patches: [{ round, cruxes, effects }] in round order.
 */
export function foldLedger(patches) {
  const cruxes = new Map()
  const roundDiffs = []
  const effectsByRound = new Map()
  for (const { round, cruxes: patch = [], effects = [] } of patches || []) {
    const diff = { round, raised: [], moved: [], converged: [], settled: [], reopened: [], dropped: [] }
    for (const p of patch) {
      const prev = cruxes.get(p.id)
      const next = mergeCrux(prev, p)
      if (next.status === 'settled' && (typeof next.resolution !== 'string' || next.resolution.trim() === '')) {
        next.status = prev && prev.status !== 'settled' ? prev.status : 'open'
        delete next.resolution
      }
      const moved = (p.positions || []).some(x => x.move === 'shifted' || x.move === 'conceded')
      const axisFlipped = Boolean(
        prev?.axis && p.axis
        && (normalizeClaimKey(prev.axis.left) !== normalizeClaimKey(p.axis.left)
          || normalizeClaimKey(prev.axis.right) !== normalizeClaimKey(p.axis.right)),
      )
      next.history = [...(prev?.history || []), { round, status: next.status, ...axisFlipped ? { axisChanged: true } : {}, positions: (p.positions || []).map(x => ({ ...x })) }]
      next.firstRound = prev?.firstRound ?? round
      next.lastMovedRound = moved || !prev || prev.status !== next.status ? round : prev.lastMovedRound
      if (!prev) diff.raised.push(p.id)
      else if (prev.status !== next.status) {
        const bucket = { converging: 'converged', settled: 'settled', open: 'reopened', dropped: 'dropped' }[next.status]
        if (bucket) diff[bucket].push(p.id)
      } else if (moved) diff.moved.push(p.id)
      cruxes.set(p.id, next)
    }
    effectsByRound.set(round, effects)
    roundDiffs.push(diff)
  }
  return { cruxes: [...cruxes.values()], roundDiffs, effectsByRound: Object.fromEntries(effectsByRound) }
}

export function ledgerMap(folded) {
  return new Map((folded?.cruxes || []).map(c => [c.id, c]))
}

function cruxCodeAt(index) {
  if (index < 26) return String.fromCharCode(65 + index)
  return `C${index + 1}`
}

function normalizeClaimKey(text) {
  return String(text || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').trim()
}

export function deriveSessionLedger(boards) {
  const boardList = Array.isArray(boards) ? boards : []
  const patches = boardList.map(b => ({
    round: b.round,
    cruxes: Array.isArray(b.cruxes) ? b.cruxes : [],
    effects: Array.isArray(b.effects) ? b.effects : [],
  }))
  const base = foldLedger(patches)
  const codedCruxes = base.cruxes.map((crux, idx) => ({
    ...crux,
    code: cruxCodeAt(idx),
  }))
  const cruxById = new Map(codedCruxes.map(c => [c.id, c]))

  const evidenceEntries = []
  const byNormId = new Map()
  const newEvidenceByRound = new Map()

  for (const b of boardList) {
    const newKeys = []
    ;(b.factChecks || []).forEach((fc, idx) => {
      if (!fc || typeof fc.claim !== 'string' || fc.claim.trim() === '') return
      const normId = normalizeCheckId(fc.id || '')
      const claimKey = normalizeClaimKey(fc.claim)
      const anchor = `check-r${b.round}-${idx + 1}`
      let existing = normId !== '' ? byNormId.get(normId) : undefined
      if (!existing) {
        existing = evidenceEntries.find((item) => {
          if (normId !== '' && item.id !== '' && item.id !== normId) return false
          return normalizeClaimKey(item.claim) === claimKey || textSimilarity(item.claim, fc.claim) >= 0.72
        })
      }
      if (!existing) {
        const key = normId !== '' ? normId : anchor
        const entry = {
          id: normId,
          key,
          claim: fc.claim.trim(),
          status: fc.status || 'unverified',
          note: fc.note || '',
          source: fc.source || '',
          ...fc.evidenceTier ? { evidenceTier: fc.evidenceTier } : {},
          ...fc.decisionDomain ? { decisionDomain: fc.decisionDomain } : {},
          ...fc.populationMatch ? { populationMatch: fc.populationMatch } : {},
          ...(typeof fc.decisionCritical === 'boolean' ? { decisionCritical: fc.decisionCritical } : {}),
          firstRound: b.round,
          latestRound: b.round,
          rounds: [b.round],
          anchor,
          history: [{ round: b.round, status: fc.status || 'unverified', note: fc.note || '', source: fc.source || '', anchor }],
          cruxIds: [],
          citedBy: [],
        }
        evidenceEntries.push(entry)
        if (normId !== '') byNormId.set(normId, entry)
        newKeys.push(key)
      } else {
        if (!existing.id && normId !== '') {
          existing.id = normId
          existing.key = normId
          byNormId.set(normId, existing)
        }
        if (!existing.rounds.includes(b.round)) existing.rounds.push(b.round)
        const lastHist = existing.history.at(-1)
        if (!lastHist || lastHist.round !== b.round || lastHist.status !== fc.status) {
          existing.history.push({ round: b.round, status: fc.status || 'unverified', note: fc.note || '', source: fc.source || '', anchor })
        }
        existing.claim = fc.claim.trim() || existing.claim
        existing.status = fc.status || existing.status
        if (fc.note) existing.note = fc.note
        if (fc.source && fc.source !== existing.source) {
          delete existing.decisionDomain
          delete existing.evidenceTier
          delete existing.populationMatch
        }
        if (typeof fc.decisionCritical === 'boolean') existing.decisionCritical = fc.decisionCritical
        if (fc.source) existing.source = fc.source
        else if (fc.status === 'disputed') existing.source = ''
        if (fc.decisionDomain) existing.decisionDomain = fc.decisionDomain
        if (fc.evidenceTier) existing.evidenceTier = fc.evidenceTier
        if (fc.populationMatch) existing.populationMatch = fc.populationMatch
        existing.latestRound = b.round
        existing.anchor = anchor
      }
    })
    newEvidenceByRound.set(b.round, newKeys)
  }

  for (const crux of codedCruxes) {
    for (const evId of crux.evidence || []) {
      const nid = normalizeCheckId(evId)
      const target = byNormId.get(nid) || evidenceEntries.find(e => e.key === nid || e.anchor === evId)
      if (target && !target.cruxIds.includes(crux.id)) {
        target.cruxIds.push(crux.id)
      }
    }
  }

  for (const b of boardList) {
    for (const ef of b.effects || []) {
      if (!ef || typeof ef.crux !== 'string' || !ef.crux.startsWith('check:')) continue
      const nid = normalizeCheckId(ef.crux.slice(6))
      const target = byNormId.get(nid) || evidenceEntries.find(e => e.key === nid || e.anchor === ef.crux.slice(6))
      if (target && ef.ref && !target.citedBy.includes(ef.ref)) {
        target.citedBy.push(ef.ref)
      }
    }
  }

  for (const ev of evidenceEntries) {
    ev.cruxCodes = ev.cruxIds.map(id => cruxById.get(id)?.code).filter(Boolean)
  }

  const evidenceRank = (ev) => {
    const verified = ev.status === 'verified'
    if (!verified && ev.cruxIds.length === 0) return 0
    if (!verified) return 1
    return 2
  }
  const sortedEvidence = [...evidenceEntries].sort((a, b) => {
    const rDiff = evidenceRank(a) - evidenceRank(b)
    if (rDiff !== 0) return rDiff
    return (b.latestRound - a.latestRound) || (a.firstRound - b.firstRound)
  })

  const latestBoard = boardList.at(-1)
  const blindSpots = latestBoard && Array.isArray(latestBoard.blindSpots)
    ? latestBoard.blindSpots
      .filter(bs => typeof bs === 'string' && bs.trim() !== '')
      .map((text, idx) => ({ index: idx + 1, id: `blind:${idx + 1}`, text: text.trim(), round: latestBoard.round }))
    : []

  const roundDiffs = base.roundDiffs.map(d => ({
    ...d,
    newEvidence: newEvidenceByRound.get(d.round) || [],
  }))

  return {
    cruxes: codedCruxes,
    evidence: sortedEvidence,
    blindSpots,
    roundDiffs,
    effectsByRound: base.effectsByRound,
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cloneList(list) {
  return Array.isArray(list) ? list.map(item => (isRecord(item)
    ? {
      ...item,
      ...Array.isArray(item.replyTo) ? { replyTo: [...item.replyTo] } : {},
    }
    : item)) : []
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
    && (s.replyTo === undefined || (Array.isArray(s.replyTo) && s.replyTo.every(id => typeof id === 'string')))
    && (s.interactionKind === undefined || typeof s.interactionKind === 'string')
    && (s.durationMs === undefined || (typeof s.durationMs === 'number' && Number.isFinite(s.durationMs) && s.durationMs >= 0))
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
export function projectGraphFromLedger(boardsPrefix = [], boardMeta = {}, rounds = []) {
  const list = Array.isArray(boardsPrefix) ? boardsPrefix : []
  const roundNum = Number.isInteger(boardMeta?.round) ? boardMeta.round : (list.at(-1)?.round ?? 1)
  const scopedBoards = list.filter(b => isRecord(b) && Number.isInteger(b.round) && b.round <= roundNum)
  const ledger = deriveSessionLedger(scopedBoards)
  const speakerNames = new Map()
  for (const r of Array.isArray(rounds) ? rounds : []) {
    for (const s of r?.statements || []) {
      if (s?.id && s?.name) speakerNames.set(s.id, String(s.name))
    }
    for (const p of r?.panel || []) {
      if (p?.id && p?.name && !speakerNames.has(p.id)) speakerNames.set(p.id, String(p.name))
    }
  }
  const clip = (s, n) => {
    const chars = Array.from(String(s || '').replace(/[\r\n]+/gu, ' ').trim())
    return chars.length > n ? chars.slice(0, Math.max(1, n - 1)).join('') + '…' : chars.join('')
  }
  const nodes = []
  const nodeIds = new Set()
  const edges = []
  const edgeKeys = new Set()
  const addNode = (node) => {
    if (!node?.id || nodeIds.has(node.id) || nodes.length >= 32) return false
    nodeIds.add(node.id)
    nodes.push({
      id: String(node.id).slice(0, 64),
      label: clip(node.label || node.id, 32) || String(node.id).slice(0, 24),
      detail: clip(node.detail || '', 480),
      kind: ['question', 'position', 'tension', 'synthesis', 'assumption'].includes(node.kind) ? node.kind : 'position',
      status: ['steady', 'new', 'shifted'].includes(node.status) ? node.status : 'steady',
      speakers: [...new Set((node.speakers || []).filter(s => typeof s === 'string' && s && s !== 'moderator'))].slice(0, 5),
    })
    return true
  }
  const addEdge = (from, to, kind, label = '') => {
    if (!from || !to || from === to || !nodeIds.has(from) || !nodeIds.has(to)) return
    if (!['clashes', 'supports', 'derives', 'shifts'].includes(kind)) return
    const key = kind === 'clashes' ? [from, to].sort().join('<>') + ':clashes' : `${from}->${to}:${kind}`
    if (edgeKeys.has(key) || edges.length >= 48) return
    edgeKeys.add(key)
    edges.push({ from, to, kind, label: clip(label, 24) })
  }

  const activeCruxes = (ledger.cruxes || []).filter(c => c.status !== 'dropped').slice(0, 5)
  const evById = new Map((ledger.evidence || []).map(e => [e.key, e]))
  for (const e of ledger.evidence || []) {
    if (e.id && !evById.has(e.id)) evById.set(e.id, e)
  }

  for (const c of activeCruxes) {
    const hubId = `crux-${c.id}`
    const posList = Array.isArray(c.positions) ? c.positions.slice(0, 4) : []
    const hasOpposing = posList.some(a => posList.some(b => {
      if (a.speakerId === b.speakerId) return false
      if (Number.isInteger(a.lean) && Number.isInteger(b.lean)) return a.lean * b.lean < 0
      if (typeof a.position === 'number' && typeof b.position === 'number') return (a.position <= 38 && b.position >= 62) || (b.position <= 38 && a.position >= 62)
      return false
    }))
    const hubKind = c.status === 'settled' ? 'synthesis' : (hasOpposing ? 'tension' : 'question')
    const hubStatus = c.firstRound === roundNum ? 'new' : (c.lastMovedRound === roundNum ? 'shifted' : 'steady')
    const hubDetail = c.resolution ? `${c.question} → ${c.resolution}` : (c.settleBy ? `${c.question}（${c.settleBy}）` : c.question)
    addNode({
      id: hubId,
      label: c.question,
      detail: hubDetail,
      kind: hubKind,
      status: hubStatus,
      speakers: posList.map(p => p.speakerId),
    })

    const leftIds = []
    const rightIds = []
    for (const p of posList) {
      const pid = `pos-${c.id}-${p.speakerId}`
      const spName = speakerNames.get(p.speakerId) || (p.speakerId === USER_ID ? '你' : p.speakerId)
      const pStatus = p.move === 'shifted' || p.move === 'conceded' ? 'shifted' : (p.round === roundNum && p.move === 'new' ? 'new' : 'steady')
      if (addNode({
        id: pid,
        label: `${spName}: ${clip(p.text, 16)}`,
        detail: p.text,
        kind: 'position',
        status: pStatus,
        speakers: [p.speakerId],
      })) {
        if (p.move === 'shifted' || p.move === 'conceded') {
          addEdge(hubId, pid, 'shifts', p.move === 'conceded' ? '采纳修正' : '调整')
        } else if (c.status === 'settled') {
          addEdge(pid, hubId, 'supports', '')
        } else {
          addEdge(hubId, pid, 'derives', '')
        }
        const side = Number.isInteger(p.lean)
          ? (p.lean < 0 ? -1 : (p.lean > 0 ? 1 : 0))
          : (typeof p.position === 'number' ? (p.position <= 38 ? -1 : (p.position >= 62 ? 1 : 0)) : 0)
        if (side < 0) leftIds.push(pid)
        else if (side > 0) rightIds.push(pid)
      }
    }
    if (leftIds.length > 0 && rightIds.length > 0) {
      addEdge(leftIds[0], rightIds[0], 'clashes', '分歧')
    }

    for (const evId of (c.evidence || []).slice(0, 2)) {
      const ev = evById.get(evId)
      if (!ev) continue
      const evNodeId = `ev-${ev.key}`
      const evTag = ev.status === 'verified' ? '已核实' : (ev.status === 'disputed' ? '有争议' : '待核实')
      addNode({
        id: evNodeId,
        label: ev.claim,
        detail: `${evTag}${ev.source ? ' · ' + ev.source : ''}`,
        kind: 'assumption',
        status: 'steady',
        speakers: [],
      })
      addEdge(evNodeId, hubId, 'supports', evTag)
    }
  }

  if (nodes.length === 0 && (boardMeta?.coreContradiction || boardMeta?.synthesis)) {
    addNode({
      id: `r${roundNum}-topic`,
      label: boardMeta.topic || `第 ${roundNum} 轮焦点`,
      detail: boardMeta.coreContradiction || boardMeta.synthesis || '',
      kind: 'question',
      status: 'new',
      speakers: [],
    })
    addNode({
      id: `r${roundNum}-synthesis`,
      label: boardMeta.synthesis || boardMeta.coreContradiction || '本轮小结',
      detail: boardMeta.synthesis || '',
      kind: 'synthesis',
      status: 'steady',
      speakers: [],
    })
    addEdge(`r${roundNum}-topic`, `r${roundNum}-synthesis`, 'derives', '')
  } else if (nodes.length === 1) {
    const synthId = `r${roundNum}-synthesis`
    addNode({
      id: synthId,
      label: boardMeta.synthesis || boardMeta.topic || '本轮小结',
      detail: boardMeta.synthesis || '',
      kind: 'synthesis',
      status: 'steady',
      speakers: [],
    })
    addEdge(nodes[0].id, synthId, 'derives', '')
  }
  return { graphNodes: nodes, graphEdges: edges }
}

export function computeConvergenceHint(state, latestBoard = undefined, latestRound = undefined) {
  const boards = Array.isArray(state?.boards) ? state.boards : []
  const b = latestBoard || boards.at(-1)
  const r = latestRound || (Array.isArray(state?.rounds) ? state.rounds.at(-1) : undefined)
  if (!b || !r || b.round < 2) return { converged: false, reasons: [] }
  if (Array.isArray(r.statements) && r.statements.some(s => s?.status !== 'ok')) return { converged: false, reasons: ['failed_seat'] }
  if (Array.isArray(state?.gates?.pendingUserInputs) && state.gates.pendingUserInputs.length > 0) return { converged: false, reasons: ['pending_user_input'] }
  const ledger = deriveSessionLedger(boards)
  const diff = (ledger.roundDiffs || []).find(d => d.round === b.round) || { raised: [], moved: [], settled: [], reopened: [] }
  if (diff.raised.length > 0 || diff.reopened.length > 0 || diff.moved.length > 0 || diff.settled.length > 0) return { converged: false, reasons: ['crux_active_change'] }
  if ((ledger.evidence || []).some(e => e.status === 'disputed')) return { converged: false, reasons: ['disputed_evidence'] }
  const openCount = (ledger.cruxes || []).filter(c => isCruxActive(c.status)).length
  if (openCount === 0 && (ledger.cruxes || []).some(c => c.status === 'settled')) {
    return { converged: true, reasons: ['all_cruxes_settled'] }
  }
  return { converged: false, reasons: ['open_cruxes_remain'] }
}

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
    const { edges } = entry
    expanded.add(entry.node.id)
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

const CONTROL_ACK_RE = /^(?:(?:继续|好的?|可以|行|同意|确认|开始|下一轮|按建议继续|没问题|收到|继续下一轮|直接生成报告|按主持人提议继续(?:（推荐）|\s*\(Recommended\))?|批准多轮计划并自动推进|确认阵容(?:并开始)?|结束讨论并生成报告|确认(?:报告|定稿)?|(?:好的?|可以|行|同意|收到|没问题)[，,、\s]*(?:继续(?:下一轮)?|按(?:建议|提议|方案)\s*\d*\s*继续|开始吧?|就这样)|ok|okay|yes|yep|sure|continue|proceed|go\s+ahead|approved?|looks?\s+good(?:\s*,?\s*continue)?|sounds?\s+good))[。！!.\s]*$/iu

function extractBlockTexts(content) {
  if (typeof content === 'string') {
    const trimmed = content.trim()
    return trimmed === '' ? [] : [trimmed]
  }
  if (!Array.isArray(content)) return []
  const parts = []
  let hasTypedBlock = false
  for (const item of content) {
    if (typeof item === 'string') {
      const trimmed = item.trim()
      if (trimmed !== '') parts.push(trimmed)
    } else if (isRecord(item) && item.type === 'text' && typeof item.text === 'string') {
      hasTypedBlock = true
      const trimmed = item.text.trim()
      if (trimmed !== '') parts.push(trimmed)
    } else if (isRecord(item) && item.content !== undefined) {
      parts.push(...extractBlockTexts(item.content))
    }
  }
  if (parts.length === 0) return []
  return hasTypedBlock ? [parts.join('\n\n').trim()] : parts
}

const PLAN_APPROVAL = /^批准自动推进至第\s*([1-9]\d{0,2})\s*轮[。！!]?$/u
const PLAN_SINGLE = /^(?:继续(?:一轮|下一轮|讨论)?|按主持人建议继续|开始第\s*\d+\s*轮|continue|next round)[。！!.]?$/iu

// Only a direct human reply after a saved execute board can open additional
// rounds. The authorization is consumed by the turn, never a background job.
export function scixReplyLimit(event, board, finishedRound) {
  if (!board?.scixPlan) return undefined
  if (event.type === 'agent/inbox/spliced' && extractRawHumanMessageTexts(event).length) {
    return { scixThrough: 0, scixAuto: false }
  }
  if (event.type !== 'user/message') return undefined
  const texts = extractRawHumanMessageTexts(event)
  if (!texts.length) return undefined
  const text = texts.join('\n')
  const target = Number(PLAN_APPROVAL.exec(text)?.[1])
  if (board.round === finishedRound && target > board.round && target <= board.round + 4) {
    return { scixThrough: target, scixAuto: true }
  }
  const single = board.round === finishedRound && PLAN_SINGLE.test(text)
  return { scixThrough: single ? board.round + 1 : 0, scixAuto: false }
}

function isSubstantiveHumanText(text) {
  if (typeof text !== 'string') return false
  const trimmed = text.trim()
  if (trimmed === '') return false
  if (/^(?:<goal_round>|<system-reminder>|Agent lead sent a message:)/iu.test(trimmed)) return false
  if (CONTROL_ACK_RE.test(trimmed) || PLAN_APPROVAL.test(trimmed) || /^继续一轮[。！!]?$/u.test(trimmed) || (/【v\d+】$/u.test(trimmed) && REPORT_APPROVAL_CONTAINS_RE.test(trimmed))) return false
  return true
}

/** Extract raw human-authored text blocks without filtering short confirmations (used for explicit gate approvals). */
export function extractRawHumanMessageTexts(event) {
  if (!isRecord(event)) return []
  const data = isRecord(event.data) ? event.data : event
  const texts = []
  if (event.type === 'user/message') {
    const src = data.source ?? event.source
    if (!isRecord(src) || src.kind !== 'user') return []
    const payload = data.content ?? (isRecord(data.message) ? data.message.content : undefined) ?? event.content
    texts.push(...extractBlockTexts(payload))
  } else if (event.type === 'agent/inbox/spliced') {
    if (Array.isArray(data.inserted)) {
      for (const item of data.inserted) {
        if (isQuestionReply(item)) continue
        if (typeof item === 'string') texts.push(item.trim())
        else if (isRecord(item)) texts.push(...extractBlockTexts(item.content ?? item.text ?? item.message?.content))
      }
    }
    const direct = data.content ?? event.content
    if (direct !== undefined) texts.push(...extractBlockTexts(direct))
  }
  return [...new Set(texts.map(t => t.trim()).filter(t => !/^\{[\s\S]*"answer_to_pending_question"/u.test(t) && t !== '' && !/^(?:<goal_round>|<system-reminder>|Agent lead sent a message:)/iu.test(t)))]
}

export const APPROVAL_NEGATIVE_RE = /(?:等待|稍等|等一下|先不|不开始|别开始|不批准|不定稿|不通过|不能|无需|不想|不再|不必|不接受|不希望|\b(?:no|not|wait|later|pause|stop|don['’]t)\b|调整|修改|删掉|删除|更换|换个|换一|切换|补充|重写|重选|去掉|不要|取消|跳过|暂停|反对|不同意|不确认|先不要|先别|暂不|先放着|稍后|暂缓|保留草稿|不过|但是|除了|revise|edit|change|adjust|switch|modify|remove|delete|cancel|skip|reject|decline|not\s+yet|hold|later|defer|keep\s+draft|instead|however|but\s+)/iu
const OPENING_APPROVAL_RE = /^(?:确认(?:(?:探索型|执行型)(?:与|及))?(?:上述|本次|这)?(?:四|4)席(?:阵容)?并开始(?:一轮)?(?:独立)?(?:盲审|讨论)?|确认阵容(?:并开始)?|确认并开始|确认开跑|同意阵容|同意开始|按此阵容(?:开始)?|同意开讨论|confirm\s*(?:the\s*)?(?:roster|panel|lineup)|approve\s*(?:the\s*)?(?:roster|panel|lineup)|start\s*(?:the\s*)?roundtable|确认|同意|开始|好的?|可以|行|没问题|ok|okay|yes|yep|sure|proceed|go\s+ahead|approved?)[。！!.\s]*$/iu
const OPENING_APPROVAL_CONTAINS_RE = /(?:确认阵容|确认并开始|同意阵容|按此阵容|确认开始讨论|confirm\s*(?:the\s*)?(?:roster|panel|lineup)|approve\s*(?:the\s*)?(?:roster|panel|lineup)|start\s*(?:the\s*)?roundtable)/iu
const REPORT_APPROVAL_CONTAINS_RE = /(?:确认(?:这份|该份|此份|当前|最终|本)?(?:报告|草稿|定稿|终版)|批准(?:这份|该份|此份|当前|最终|本)?(?:报告|草稿|定稿|终版)|同意(?:这份|该份|此份|当前|最终|本)?(?:定稿|报告|终版)|可以定稿|定稿吧|confirm(?:\s+(?:the|this))?\s+(?:report|draft)|approve(?:\s+(?:the|this))?\s+(?:report|draft)|finalize(?:\s+(?:the|this))?\s+(?:report|draft))/iu
const REPORT_APPROVAL_SHORT_RE = /^(?:确认|同意|批准|定稿|确认定稿|确认报告|approved?|confirmed?|looks?\s+good)[。！!.\s]*$/iu

function stripNeutralDecisionTerms(text) {
  return String(text || '')
    .replace(/\bgo\s*\/\s*no[\s-]?go\b/giu, ' ')
    .replace(/\btarget-go-nogo\b/giu, ' ')
}

export function classifyDirectHumanApproval(text, kind, draftVersion = 0) {
  if (typeof text !== 'string') return false
  const trimmed = text.trim()
  if (trimmed === '' || /[?？]\s*$/u.test(trimmed)) return false
  if (APPROVAL_NEGATIVE_RE.test(stripNeutralDecisionTerms(trimmed))) return false
  if (kind === 'opening') {
    return OPENING_APPROVAL_RE.test(trimmed) || OPENING_APPROVAL_CONTAINS_RE.test(trimmed)
  }
  if (kind === 'report') {
    const version = /【v(\d+)】/u.exec(trimmed)
    if (version && Number(version[1]) !== draftVersion) return false
    return trimmed === '报告草稿我已确认无误，请正式定稿。' || REPORT_APPROVAL_CONTAINS_RE.test(trimmed) || REPORT_APPROVAL_SHORT_RE.test(trimmed)
  }
  return false
}

function extractToolPayloadObject(event) {
  const data = isRecord(event?.data) ? event.data : event
  if (!isRecord(data)) return null
  if (isRecord(data.meta) && (Array.isArray(data.meta.answers) || data.meta.pending === true
    || data.meta.status === 'pending' || data.meta.cancelled || data.meta.skipped || data.meta.timedOut)) return data.meta
  const content = data.message?.content ?? data.content
  if (isRecord(content) && Array.isArray(content.answers)) return content
  const texts = extractBlockTexts(content)
  for (const rawText of texts) {
    try {
      const parsed = JSON.parse(rawText)
      if (isRecord(parsed)) return parsed
    } catch {}
  }
  return null
}

function normalizeQuestionList(rawArgs) {
  let obj = rawArgs
  if (typeof rawArgs === 'string') {
    try { obj = JSON.parse(rawArgs) } catch { return [] }
  }
  if (!isRecord(obj)) return []
  const qs = obj.questions
  return Array.isArray(qs) ? qs.filter(isRecord) : []
}

// Keep only the latest question. Timed hosts commit a pending result before delivering the answer.
export function beginQuestion(gates, callId, args, seq, beforeRound) {
  const kind = gates.draftReportSeq > 0 ? 'report' : beforeRound && gates.modelsCheckedSeq > 0 ? 'opening' : ''
  gates.currentQuestion = kind && callId ? { callId, args, seq, kind, pending: false } : null
  if (kind) recordQuestionDecision(gates, kind, seq, { approved: false })
}

function recordQuestionDecision(gates, kind, seq, result) {
  const approved = result.approved
  if (kind === 'opening') {
    gates.openingDecisionSeq = seq
    gates.openingApprovedSeq = approved ? seq : 0
    gates.openingApprovedKind = approved ? 'ask_user_question' : ''
    gates.openingApprovedText = approved ? result.proposedText.slice(0, 2000) : ''
    gates.openingApprovedQuestionType = approved ? result.proposedQuestionType : ''
    gates.openingApprovedCustom = approved ? result.custom.slice(0, 1000) : ''
    if (result.custom && retrievalChoice(result.custom) === false) gates.retrievalDisabled = true
  } else {
    gates.reportDecisionSeq = seq
    gates.reportApprovedSeq = approved ? seq : 0
    if (result.custom) gates.reviewInstruction = result.custom.slice(0, 12000)
    gates.reportApprovedVersion = approved ? gates.draftReportVersion : 0
    gates.reportApprovedKind = approved ? 'ask_user_question' : ''
  }
}

export function finishQuestion(gates, callId, event, seq) {
  const q = gates.currentQuestion
  if (!q || q.callId !== callId) return
  const payload = extractToolPayloadObject(event)
  if (payload?.pending === true || payload?.status === 'pending') {
    gates.currentQuestion = !payload.callId || payload.callId === callId ? { ...q, pending: true } : null
    return
  }
  gates.currentQuestion = null
  const baseline = q.kind === 'report' ? gates.draftReportSeq : gates.modelsCheckedSeq
  if (!baseline || q.seq <= baseline) return
  recordQuestionDecision(gates, q.kind, seq, classifyAskUserAnswer(q.args, event, q.kind))
}

function isQuestionReply(item) {
  return (item?.source ?? item?.message?.source)?.kind === 'user-question-reply'
}

function questionReplyPayload(item) {
  const source = item?.source ?? item?.message?.source
  if (!isQuestionReply(item) || source.outcome !== 'answered') return null
  for (const text of extractBlockTexts(item.content ?? item.message?.content)) {
    try {
      const data = JSON.parse(text)
      if (data?.kind === 'answer_to_pending_question' && data.tool === 'ask_user_question' && data.callId === source.callId) return data
    } catch {}
  }
  return null
}

export function consumeQuestionReply(gates, event, seq) {
  const q = gates.currentQuestion
  if (q?.pending !== true) return false
  const data = event.data ?? event
  const replies = event.type === 'user-questions/submitted' ? data.replies
    : event.type === 'user/message' ? [questionReplyPayload(data)]
    : Array.isArray(data.inserted) ? data.inserted.map(questionReplyPayload) : []
  if (!Array.isArray(replies)) return false
  const reply = replies.find(item => item?.callId === q.callId)
  if (!reply) return false
  finishQuestion(gates, q.callId, { meta: reply }, seq)
  return true
}

export function classifyAskUserAnswer(callArgs, resultEvent, kind) {
  const payload = extractToolPayloadObject(resultEvent)
  if (!payload) return { approved: false, status: 'empty', custom: '', proposedText: '', proposedQuestionType: '' }
  if (payload.pending === true || payload.status === 'pending' || payload.timedOut === true || payload.cancelled === true || payload.skipped === true) {
    return { approved: false, status: 'incomplete', custom: '', proposedText: '', proposedQuestionType: '' }
  }
  const answers = Array.isArray(payload.answers) ? payload.answers.filter(isRecord) : []
  if (answers.length === 0) {
    return { approved: false, status: 'empty', custom: '', proposedText: '', proposedQuestionType: '' }
  }
  const questions = normalizeQuestionList(callArgs)
  const questionTexts = questions.map(q => [q.id, q.header, q.question, ...(Array.isArray(q.options) ? q.options.map(o => o?.label) : [])].filter(x => typeof x === 'string').join(' ')).join('\n')
  const selectedAll = []
  const customAll = []
  for (const ans of answers) {
    if (Array.isArray(ans.selected)) {
      for (const s of ans.selected) {
        if (typeof s === 'string' && s.trim() !== '') selectedAll.push(s.trim())
      }
    }
    if (typeof ans.custom === 'string' && ans.custom.trim() !== '') {
      customAll.push(ans.custom.trim())
    }
  }
  if (selectedAll.length === 0 && customAll.length === 0) {
    return { approved: false, status: 'empty', custom: '', proposedText: questionTexts, proposedQuestionType: '' }
  }
  const customJoined = customAll.join('\n')
  const hasExplicitNegativeSelected = selectedAll.some(s => APPROVAL_NEGATIVE_RE.test(stripNeutralDecisionTerms(s)))
  const hasExplicitNegativeCustom = customJoined !== '' && APPROVAL_NEGATIVE_RE.test(stripNeutralDecisionTerms(customJoined))
  if (hasExplicitNegativeSelected || hasExplicitNegativeCustom) {
    return { approved: false, status: 'rejected_or_modify', custom: customJoined, proposedText: questionTexts, proposedQuestionType: '' }
  }
  const cleanLabel = value => value.trim().replace(/\s*[（(](?:推荐|recommended)[)）]$/iu, '').trim()
  const approved = questions.length > 0 && answers.some(ans => {
    const question = questions.find(q => typeof q.id === 'string' && q.id === ans.id)
    if (!question) return false
    const prompt = [question.id, question.header, question.question].join(' ')
    const related = kind === 'opening' ? /阵容|嘉宾|开场|(?:四|4)席|roster|panel|lineup/iu : /报告|定稿|草稿|report|draft|finalize/iu
    const options = Array.isArray(question.options) ? question.options : []
    const selected = Array.isArray(ans.selected) ? ans.selected : []
    const choices = selected.map(value => typeof value === 'string' ? cleanLabel(value) : '')
    if (!choices.length && typeof ans.custom === 'string') choices.push(cleanLabel(ans.custom))
    return choices.length > 0 && choices.every(value => {
      if (selected.length && !options.some(o => typeof o?.label === 'string' && cleanLabel(o.label) === value)) return false
      if (!related.test(prompt) && !related.test(value)) return false
      // An explicit, single choice on the current review card only. Free text still uses the standard path.
      if (kind === 'report' && value === '确认并定稿报告') {
        return questions.length === 1 && answers.length === 1 && selected.length === 1
          && !customJoined && related.test(prompt)
      }
      return classifyDirectHumanApproval(value, kind) || (kind === 'report' && /^(?:yes|是|可以|好的?)$/iu.test(value))
    })
  })
  const qTypeMatch = /\bquestionType\s*[:=：]?\s*["'`「]?(explore|execute)\b/iu.exec(questionTexts)
    || /(?:类型|模式)\s*[:：]\s*(explore|execute)/iu.exec(questionTexts)
  return {
    approved,
    status: approved ? 'approved' : 'not_approved',
    custom: customJoined,
    proposedText: questionTexts,
    proposedQuestionType: qTypeMatch ? qTypeMatch[1].toLowerCase() : '',
  }
}

export function openingRosterFingerprint(speakers = [], questionType = '') {
  const ids = (Array.isArray(speakers) ? speakers : [])
    .map(s => `${String(s?.id || '').trim()}:${String(s?.provider || '').trim()}/${String(s?.model || '').trim()}`)
    .filter(Boolean)
  return `${String(questionType || '').trim()}|${ids.join(',')}`
}

/** Extract substantive human-authored text blocks from DSH user/message or inbox/spliced events. */
export function extractHumanMessageTexts(event) {
  return extractRawHumanMessageTexts(event).filter(isSubstantiveHumanText)
}

export function isTextConsumedIn(text, usedText) {
  const needle = typeof text === 'string' ? text.trim() : ''
  const haystack = typeof usedText === 'string' ? usedText.trim() : ''
  if (!needle || !haystack) return false
  if (haystack === needle) return true
  const needleLines = needle.split(/\r?\n/u).map(l => l.trim()).filter(Boolean)
  const hayLines = haystack.split(/\r?\n/u).map(l => l.trim()).filter(Boolean)
  if (needleLines.length === 0) return false
  if (needleLines.length === 1) return hayLines.some(line => line === needleLines[0])
  for (let i = 0; i <= hayLines.length - needleLines.length; i += 1) {
    let matched = true
    for (let j = 0; j < needleLines.length; j += 1) {
      if (hayLines[i + j] !== needleLines[j]) {
        matched = false
        break
      }
    }
    if (matched) return true
  }
  return false
}

export function isRoundMeta(meta) {
  return isRecord(meta)
    && meta.kind === ROUND_META_KIND
    && Number.isInteger(meta.round) && meta.round >= 1
    && (meta.questionType === undefined || QUESTION_TYPES.includes(meta.questionType))
    && (meta.templateId === undefined || typeof meta.templateId === 'string')
    && (meta.lengthGuidance === undefined || typeof meta.lengthGuidance === 'string')
    && (meta.durationMs === undefined || (typeof meta.durationMs === 'number' && Number.isFinite(meta.durationMs) && meta.durationMs >= 0))
    && typeof meta.mode === 'string'
    && typeof meta.topic === 'string'
    && typeof meta.question === 'string'
    && (meta.context === undefined || (isRecord(meta.context)
      && ['userInput', 'direction', 'rosterDecision'].every(key => typeof meta.context[key] === 'string')))
    && (meta.panel === undefined || (Array.isArray(meta.panel) && meta.panel.every(seat =>
      isRecord(seat)
      && ['id', 'name', 'stance', 'introduction'].every(key => typeof seat[key] === 'string')
      && (seat.dossier === undefined || typeof seat.dossier === 'string'))))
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
    && (meta.unresolvedEdges === undefined || (Array.isArray(meta.unresolvedEdges) && meta.unresolvedEdges.every(isGraphEdgeRecord)))
    && (meta.warnings === undefined || (Array.isArray(meta.warnings) && meta.warnings.every(x => typeof x === 'string')))
    && (meta.zeroSearchWarning === undefined || typeof meta.zeroSearchWarning === 'boolean')
    && (meta.verificationStatus === undefined || ['verified_search', 'verified_local', 'verified_mixed', 'unsearched'].includes(meta.verificationStatus))
    && (meta.cruxes === undefined || (Array.isArray(meta.cruxes) && meta.cruxes.every(c => isRecord(c) && typeof c.id === 'string')))
    && (meta.effects === undefined || (Array.isArray(meta.effects) && meta.effects.every(e => isRecord(e) && typeof e.ref === 'string' && typeof e.crux === 'string' && typeof e.kind === 'string')))
}

export function isReportMeta(meta) {
  if (!isRecord(meta) || meta.kind !== REPORT_META_KIND) return false
  if (!Number.isInteger(meta.round) || meta.round < 1) return false
  if (!['draft', 'confirmed'].includes(meta.status)) return false
  if (meta.questionType !== undefined && !QUESTION_TYPES.includes(meta.questionType)) return false
  if (meta.templateId !== undefined && typeof meta.templateId !== 'string') return false
  if (meta.suppressCoAuthors !== undefined && typeof meta.suppressCoAuthors !== 'boolean') return false
  if (meta.autonomousGoalDraft !== undefined && typeof meta.autonomousGoalDraft !== 'boolean') return false
  if (meta.synthesisMode !== undefined && !['writer', 'moderator', 'deterministic_fallback'].includes(meta.synthesisMode)) return false
  if (meta.fallbackReason !== undefined && typeof meta.fallbackReason !== 'string') return false
  if (typeof meta.userInput !== 'string') return false
  if (meta.deepMarkdown !== undefined && typeof meta.deepMarkdown !== 'string') return false
  if (meta.authors !== undefined && (!Array.isArray(meta.authors) || !meta.authors.every(a =>
    isRecord(a)
    && ['id', 'name', 'role', 'model', 'dossier'].every(k => typeof a[k] === 'string')
    && ['panelist', 'user', 'moderator'].includes(a.kind)))) return false
  if (!Array.isArray(meta.graphNodeIds) || !meta.graphNodeIds.every(id => typeof id === 'string')) return false
  if (!isRecord(meta.sections)) return false
  const allowedKeys = meta.questionType === 'explore' ? EXPLORE_REPORT_SECTIONS : EXECUTE_REPORT_SECTIONS
  const requiredKeys = meta.questionType === 'explore' ? ['mechanisms', 'discriminators'] : ['recommendation', 'actions']
  const isSectionItems = items => Array.isArray(items)
    && items.every(item => isRecord(item) && typeof item.text === 'string'
      && Array.isArray(item.refs) && item.refs.every(ref => typeof ref === 'string'))
  if (!requiredKeys.every(key => isSectionItems(meta.sections[key]))) return false
  return Object.entries(meta.sections).every(([key, items]) => {
    if (allowedKeys.includes(key)) return isSectionItems(items)
    return Array.isArray(items) && items.length === 0
  })
}

function normalizeTelemetry(raw) {
  if (!isRecord(raw)) {
    return {
      boardCalls: 0,
      boardFailures: 0,
      pendingBoardCallIds: [],
      goalsById: {},
      interruptedGoalIds: [],
      observedSources: [],
      hasStartedRound: false,
      pendingUserInputs: [],
    }
  }
  const boardCalls = Number.isInteger(raw.boardCalls) && raw.boardCalls >= 0 ? raw.boardCalls : 0
  const boardFailures = Number.isInteger(raw.boardFailures) && raw.boardFailures >= 0 ? raw.boardFailures : 0
  const pendingBoardCallIds = Array.isArray(raw.pendingBoardCallIds)
    ? [...new Set(raw.pendingBoardCallIds.filter(id => typeof id === 'string' && id !== ''))]
    : []
  const goalsById = {}
  if (isRecord(raw.goalsById)) {
    for (const [key, val] of Object.entries(raw.goalsById)) {
      if (key && typeof val === 'string') goalsById[key] = val
    }
  }
  const interruptedGoalIds = Array.isArray(raw.interruptedGoalIds)
    ? [...new Set(raw.interruptedGoalIds.filter(id => typeof id === 'string' && id !== ''))]
    : []
  const observedSources = Array.isArray(raw.observedSources)
    ? [...new Set(raw.observedSources.filter(s => typeof s === 'string' && s !== ''))].slice(-MAX_OBSERVED_SOURCES)
    : []
  const hasStartedRound = Boolean(raw.hasStartedRound)
  const pendingUserInputs = Array.isArray(raw.pendingUserInputs)
    ? [...new Set(raw.pendingUserInputs.filter(t => typeof t === 'string' && t.trim() !== '').map(t => t.trim()))].slice(-20)
    : []
  return {
    boardCalls,
    boardFailures,
    pendingBoardCallIds,
    goalsById,
    interruptedGoalIds,
    observedSources,
    hasStartedRound,
    pendingUserInputs,
  }
}

export const EMPTY_GATES = Object.freeze({
  lastSeq: 0,
  modelsCheckedSeq: 0,
  openingProposedSeq: 0,
  openingProposedText: '',
  openingProposedQuestionType: '',
  openingApprovedSeq: 0,
  openingApprovedKind: '',
  openingApprovedText: '',
  openingApprovedQuestionType: '',
  openingApprovedCustom: '',
  draftReportSeq: 0,
  draftReportVersion: 0,
  draftBoardRound: 0,
  reportApprovedSeq: 0,
  reportApprovedVersion: 0,
  reportApprovedKind: '',
  currentQuestion: null,
  openingDecisionSeq: 0,
  reportDecisionSeq: 0,
  pendingCalls: Object.freeze({}),
})

// Only direct user instructions set this session preference. Roster replies,
// model text and automated Goal turns cannot silently reopen retrieval.
function retrievalChoice(text) { // A restrictive instruction always wins within the same message.
  if (/(?:不要|禁止|不准|不得|严禁|无需|不|关闭)(?:再|允许|使用|进行|调用|做|访问)?(?:任何)?(?:外部|网上|公开|网络|联网|在线|网页|文献|通用)?(?:检索|搜索|联网|上网|网搜|外查|查网|外发)|(?:仅|只)(?:依据|使用|根据|基于)(?:以下|所给|所附|提供的|我提供的|这些|上述|本地|文中|已有|当前|给定|材料)|(?:仅用附件|只用附件|离线讨论)|\b(?:(?:do not|don't|no|never|disable|without)\s+(?:use\s+|run\s+)?(?:any\s+)?(?:external\s+|online\s+|web\s+|internet\s+)?(?:search\w*|brows\w*|retrieval|internet access)|offline only|use only (?:the )?(?:provided|attached|supplied))\b/iu.test(text)) return false
  if (/(?:^|\n)(?:可检索公开资料。|Allow public searches\.)/iu.test(text)) return true
  if (/^(?:现在|从现在起|接下来|本轮)?(?:请)?(?:恢复|开启|允许)(?:外部|联网|网络|在线)?(?:检索|搜索|联网)(?:[。，！\s]|$)|^(?:allow|enable|resume) (?:web |external |online )?(?:search|retrieval)\b/iu.test(text.trim())) return true
}

export function normalizeGates(raw) {
  if (!isRecord(raw)) {
    return { ...EMPTY_GATES, pendingCalls: {} }
  }
  const int0 = v => (Number.isInteger(v) && v >= 0 ? v : 0)
  const str = v => (typeof v === 'string' ? v : '')
  const pendingCalls = {}
  if (isRecord(raw.pendingCalls)) {
    for (const [cid, entry] of Object.entries(raw.pendingCalls).slice(-40)) {
      if (cid && isRecord(entry) && typeof entry.name === 'string') {
        pendingCalls[cid] = {
          name: entry.name,
          seq: int0(entry.seq),
          ...Number.isInteger(entry.callSeq) ? { callSeq: entry.callSeq } : {},
          ...entry.args !== undefined ? { args: entry.args } : {},
        }
      }
    }
  }
  return {
    lastSeq: int0(raw.lastSeq),
    ...(raw.reviewInstruction ? {reviewInstruction:str(raw.reviewInstruction).slice(0,12000)} : {}),
    ...(typeof raw.retrievalDisabled === 'boolean' ? { retrievalDisabled: raw.retrievalDisabled } : {}),
    ...(Array.isArray(raw.scixModels) ? { scixModels: raw.scixModels.filter(m => typeof m === 'string' && m.startsWith('scix/')) } : {}),
    ...(raw.scixThrough !== undefined ? { scixThrough: int0(raw.scixThrough), scixAuto: raw.scixAuto === true } : {}),
    modelsCheckedSeq: int0(raw.modelsCheckedSeq),
    openingProposedSeq: int0(raw.openingProposedSeq),
    openingProposedText: str(raw.openingProposedText).slice(0, 4000),
    openingProposedQuestionType: str(raw.openingProposedQuestionType),
    openingApprovedSeq: int0(raw.openingApprovedSeq),
    openingApprovedKind: str(raw.openingApprovedKind),
    openingApprovedText: str(raw.openingApprovedText).slice(0, 2000),
    openingApprovedQuestionType: str(raw.openingApprovedQuestionType),
    openingApprovedCustom: str(raw.openingApprovedCustom).slice(0, 1000),
    draftReportSeq: int0(raw.draftReportSeq),
    draftReportVersion: int0(raw.draftReportVersion),
    draftBoardRound: int0(raw.draftBoardRound),
    reportApprovedSeq: int0(raw.reportApprovedSeq),
    reportApprovedVersion: int0(raw.reportApprovedVersion),
    reportApprovedKind: str(raw.reportApprovedKind),
    currentQuestion: isRecord(raw.currentQuestion) && typeof raw.currentQuestion.callId === 'string'
      && ['report', 'opening'].includes(raw.currentQuestion.kind) && int0(raw.currentQuestion.seq) ? raw.currentQuestion : null,
    openingDecisionSeq: int0(raw.openingDecisionSeq),
    reportDecisionSeq: int0(raw.reportDecisionSeq),
    pendingCalls,
  }
}

function appendObservedSources(existing, payload) {
  if (payload === undefined || payload === null) return null
  let serialized = ''
  try {
    serialized = typeof payload === 'string' ? payload : JSON.stringify(payload)
  } catch {
    return null
  }
  const found = [...new Set([
    ...extractStructuredFileSources(payload),
    ...extractSourceTokens(serialized),
  ])]
  if (found.length === 0) return null
  const currentSet = new Set(existing)
  let added = false
  for (const tok of found) {
    if (!currentSet.has(tok)) {
      currentSet.add(tok)
      added = true
    }
  }
  return added ? [...currentSet].slice(-MAX_OBSERVED_SOURCES) : null
}

function normalizeGoalProgress(raw) {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id === '') return null
  const phase = ['active', 'paused', 'blocked', 'complete'].includes(raw.phase) ? raw.phase : 'active'
  const currentRound = Number.isInteger(raw.currentRound) && raw.currentRound >= 0 ? raw.currentRound : 0
  const maxGoalRounds = Number.isInteger(raw.maxGoalRounds) && raw.maxGoalRounds >= 1 ? raw.maxGoalRounds : 1
  const objective = typeof raw.objective === 'string' ? raw.objective : ''
  return { id: raw.id, phase, currentRound, maxGoalRounds, objective }
}

export const EMPTY_LEDGER = Object.freeze({
  cruxes: Object.freeze([]),
  evidence: Object.freeze([]),
  blindSpots: Object.freeze([]),
  roundDiffs: Object.freeze([]),
  effectsByRound: Object.freeze({}),
})

export const INITIAL_STATE = Object.freeze({
  topic: '',
  questionType: '',
  templateId: '',
  roster: Object.freeze([]),
  rounds: Object.freeze([]),
  boards: Object.freeze([]),
  ledger: EMPTY_LEDGER,
  goalProgress: null,
  telemetry: EMPTY_TELEMETRY,
  gates: EMPTY_GATES,
  metrics: Object.freeze(computeRoundtableMetrics({})),
})

function upsertByRound(list, item) {
  const roundNum = Number(item.round)
  const next = list.filter(entry => Number(entry.round) !== roundNum)
  next.push(item)
  next.sort((a, b) => Number(a.round) - Number(b.round))
  return next
}

function deriveTemplateId(rounds, report, fallback) {
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    const tid = normalizeTemplateId(rounds[i]?.templateId)
    if (tid) return tid
  }
  const repTid = normalizeTemplateId(report?.templateId)
  if (repTid) return repTid
  return normalizeTemplateId(fallback) || templateFromPanel(rounds[0])
}

function deriveQuestionType(rounds, report, fallback) {
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    if (QUESTION_TYPES.includes(rounds[i].questionType)) return rounds[i].questionType
  }
  if (report && QUESTION_TYPES.includes(report.questionType)) return report.questionType
  return typeof fallback === 'string' && QUESTION_TYPES.includes(fallback) ? fallback : ''
}

/** Purely derive speaker roster from current rounds so round replacements never leak stale speakers or models. */
export function deriveRoster(rounds) {
  const panelById = new Map()
  for (const r of rounds) {
    for (const seat of r.panel || []) {
      const prev = panelById.get(seat.id) || { introduction: '', dossier: '' }
      panelById.set(seat.id, {
        introduction: seat.introduction !== '' ? seat.introduction : prev.introduction,
        dossier: typeof seat.dossier === 'string' && seat.dossier !== '' ? seat.dossier : prev.dossier,
      })
    }
  }
  const byId = new Map()
  for (const r of rounds) {
    for (const s of r.statements || []) {
      const existing = byId.get(s.id)
      const seatIndex = existing !== undefined ? existing.seatIndex : byId.size
      const planned = s.assignedProvider !== '' && s.assignedModel !== ''
        ? `${s.assignedProvider}/${s.assignedModel}`
        : (existing?.assignedRoute ?? '')
      const usedFallback = Boolean(s.status === 'ok' && s.assignedProvider !== '' && s.model === '')
      const panelInfo = panelById.get(s.id)
      byId.set(s.id, {
        id: s.id,
        seatIndex,
        name: s.name,
        stance: s.stance,
        introduction: panelInfo?.introduction ?? '',
        dossier: panelInfo?.dossier ?? '',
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
    const telemetry = normalizeTelemetry(undefined)
    return {
      topic: '',
      questionType: '',
      templateId: '',
      roster: [],
      rounds: [],
      boards: [],
      ledger: deriveSessionLedger([]),
      goalProgress: null,
      telemetry,
      gates: normalizeGates(undefined),
      metrics: computeRoundtableMetrics({ telemetry }),
    }
  }
  const rounds = Array.isArray(raw.rounds)
    ? raw.rounds.filter(isRoundMeta).map(r => ({
      ...r,
      statements: cloneList(r.statements),
      ...r.panel ? { panel: cloneList(r.panel) } : {},
      ...r.context ? { context: { ...r.context } } : {},
      ...Array.isArray(r.evidencePack) && r.evidencePack.length > 0 ? {
        evidencePack: r.evidencePack.map(item => ({
          ...item,
          ...Array.isArray(item.seats) ? { seats: [...item.seats] } : {},
        })),
      } : {},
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
      ...Array.isArray(b.cruxes) && b.cruxes.length > 0 ? {
        cruxes: b.cruxes.map(c => ({
          ...c,
          ...Array.isArray(c.positions) ? { positions: cloneList(c.positions) } : {},
          ...Array.isArray(c.evidence) ? { evidence: [...c.evidence] } : {},
          ...Array.isArray(c.distinctFrom) ? { distinctFrom: [...c.distinctFrom] } : {},
        })),
      } : {},
      ...Array.isArray(b.effects) && b.effects.length > 0 ? { effects: cloneList(b.effects) } : {},
      ...Array.isArray(b.unresolvedEdges) && b.unresolvedEdges.length > 0 ? {
        unresolvedEdges: b.unresolvedEdges.map(item => ({
          ...item,
          ...Array.isArray(item.unresolvedEndpoints) ? { unresolvedEndpoints: cloneList(item.unresolvedEndpoints) } : {},
        })),
      } : {},
      ...Array.isArray(b.warnings) && b.warnings.length > 0 ? { warnings: [...b.warnings] } : {},
    })).map(withAsciiGraph)
    : []
  boards.sort((a, b) => Number(a.round) - Number(b.round))

  const validReport = isReportMeta(raw.report)
    && raw.report.round === rounds.at(-1)?.round
    && raw.report.round === boards.at(-1)?.round
    ? raw.report
    : undefined

  const telemetry = normalizeTelemetry(raw.telemetry)
  const gates = normalizeGates(raw.gates)
  const goalProgress = normalizeGoalProgress(raw.goalProgress)
  const questionType = deriveQuestionType(rounds, validReport, raw.questionType)
  const templateId = deriveTemplateId(rounds, validReport, raw.templateId)
  const metrics = computeRoundtableMetrics({ rounds, boards, report: validReport, telemetry })
  const ledger = deriveSessionLedger(boards)

  return {
    topic: typeof raw.topic === 'string' ? raw.topic : '',
    questionType,
    ...templateId ? { templateId } : {},
    roster: deriveRoster(rounds),
    rounds,
    boards,
    ledger,
    goalProgress,
    telemetry,
    gates,
    metrics,
    ...validReport ? { report: validReport } : {},
  }
}

const stateSchema = {
  parse(value) {
    if (!isRecord(value) || typeof value.topic !== 'string' || !Array.isArray(value.rounds) || !value.rounds.every(isRoundMeta)) {
      throw new Error('roundtable-sidebar: invalid projection state')
    }
    if (value.questionType !== undefined && value.questionType !== '' && !QUESTION_TYPES.includes(value.questionType)) {
      throw new Error('roundtable-sidebar: invalid projection questionType')
    }
    if (value.templateId !== undefined && typeof value.templateId !== 'string') {
      throw new Error('roundtable-sidebar: invalid projection templateId')
    }
    if (value.boards !== undefined && (!Array.isArray(value.boards) || !value.boards.every(isBoardMeta))) {
      throw new Error('roundtable-sidebar: invalid projection boards')
    }
    if (value.ledger !== undefined && !isRecord(value.ledger)) {
      throw new Error('roundtable-sidebar: invalid projection ledger')
    }
    if (value.report !== undefined && !isReportMeta(value.report)) {
      throw new Error('roundtable-sidebar: invalid projection report')
    }
    if (value.goalProgress !== undefined && value.goalProgress !== null && !isRecord(value.goalProgress)) {
      throw new Error('roundtable-sidebar: invalid projection goalProgress')
    }
    if (value.telemetry !== undefined && !isRecord(value.telemetry)) {
      throw new Error('roundtable-sidebar: invalid projection telemetry')
    }
    if (value.gates !== undefined && !isRecord(value.gates)) {
      throw new Error('roundtable-sidebar: invalid projection gates')
    }
    return normalizeState(value)
  },
}

const wireViewCache = new WeakMap()

export const projectionDefinition = {
  key: PROJECTION_KEY,
  stateVersion: 3,
  stateSchema,
  init: () => INITIAL_STATE,
  apply(state, event) {
    if (!event) return state
    if (event.type === 'turn/end' && state.gates?.scixThrough) {
      return { ...state, gates: { ...state.gates, scixThrough: 0, scixAuto: false } }
    }

    const resolveNextSeq = (baseGates) => (
      Number.isInteger(event.seq) && event.seq > baseGates.lastSeq
        ? event.seq
        : baseGates.lastSeq + 1
    )

    if (event.type === 'assistant/message') {
      const base = normalizeState(state)
      const seq = resolveNextSeq(base.gates)
      if (base.rounds.length === 0 && base.gates.modelsCheckedSeq > 0) {
        const data = isRecord(event.data) ? event.data : event
        const texts = extractBlockTexts(data.content ?? data.message?.content ?? event.content)
        const joined = texts.join('\n').trim()
        if (joined !== '') {
          const qMatch = /\bquestionType\s*[:=：]?\s*["'`「]?(explore|execute)\b/iu.exec(joined)
          const gates = {
            ...base.gates,
            lastSeq: seq,
            openingProposedSeq: seq,
            openingProposedText: joined.slice(0, 4000),
            ...qMatch ? { openingProposedQuestionType: qMatch[1].toLowerCase() } : {},
          }
          return { ...base, gates }
        }
      }
      if (seq !== base.gates.lastSeq) return { ...base, gates: { ...base.gates, lastSeq: seq } }
      return state
    }

    if (event.type === 'tool/call') {
      const toolName = event.data?.name ?? event.name
      const callId = typeof (event.data?.callId ?? event.callId) === 'string' ? (event.data?.callId ?? event.callId) : ''
      const args = event.data?.args ?? event.data?.arguments ?? event.data?.input
      const base = normalizeState(state)
      const seq = resolveNextSeq(base.gates)
      const TRACKED = new Set(['roundtable_sidebar_models', 'ask_user_question', 'roundtable_sidebar_report', 'roundtable_sidebar_board', 'roundtable_sidebar_round', 'paper_search', 'knowledge_search'])
      let gates = { ...base.gates, lastSeq: seq }
      let gatesChanged = false
      if (callId !== '' && typeof toolName === 'string' && TRACKED.has(toolName)) {
        const entries = Object.entries(gates.pendingCalls).slice(-39)
        entries.push([callId, {
          name: toolName,
          seq,
          ...Number.isInteger(event.seq) ? { callSeq: event.seq } : {},
          ...args !== undefined ? { args } : {},
        }])
        gates.pendingCalls = Object.fromEntries(entries)
        gatesChanged = true
      }
      if (toolName === 'ask_user_question') {
        beginQuestion(gates, callId, args, seq, base.rounds.length === 0)
        gatesChanged = true
      }
      if (toolName === 'ask_user_question' && base.rounds.length === 0 && gates.modelsCheckedSeq > 0) {
        const qs = normalizeQuestionList(args)
        const qText = qs.map(q => [q.header, q.question, ...(Array.isArray(q.options) ? q.options.map(o => o?.label) : [])].filter(x => typeof x === 'string').join(' ')).join('\n').trim()
        if (qText !== '') {
          gates.openingProposedSeq = Math.max(gates.openingProposedSeq, seq)
          gates.openingProposedText = [gates.openingProposedText, qText].filter(Boolean).join('\n').slice(0, 4000)
          const qMatch = /\bquestionType\s*[:=：]?\s*["'`「]?(explore|execute)\b/iu.exec(qText)
          if (qMatch) gates.openingProposedQuestionType = qMatch[1].toLowerCase()
          gatesChanged = true
        }
      }
      if (toolName === 'roundtable_sidebar_board') {
        const nextPending = callId && !base.telemetry.pendingBoardCallIds.includes(callId)
          ? [...base.telemetry.pendingBoardCallIds, callId]
          : base.telemetry.pendingBoardCallIds
        const telemetry = {
          ...base.telemetry,
          boardCalls: base.telemetry.boardCalls + 1,
          pendingBoardCallIds: nextPending,
        }
        return {
          ...base,
          gates,
          telemetry,
          metrics: computeRoundtableMetrics({ ...base, telemetry }),
        }
      }
      return gatesChanged ? { ...base, gates } : state
    }

    if (event.type === 'user/message' || event.type === 'agent/inbox/spliced' || event.type === 'user-questions/submitted') {
      const base = normalizeState(state)
      const seq = resolveNextSeq(base.gates)
      const src = event.data?.source ?? event.source
      let nextGoalProgress = base.goalProgress
      if (event.type === 'user/message' && isRecord(src) && src.kind === 'goal' && Number.isInteger(src.round) && src.round >= 1) {
        if (base.goalProgress && (!src.goalId || base.goalProgress.id === src.goalId) && base.goalProgress.currentRound !== src.round) {
          nextGoalProgress = { ...base.goalProgress, currentRound: src.round }
        }
      }
      let nextPendingInputs = base.telemetry.pendingUserInputs
      if (base.rounds.length > 0 || base.telemetry.hasStartedRound) {
        const extracted = extractHumanMessageTexts(event)
        const additions = extracted.filter(text => !nextPendingInputs.includes(text))
        if (additions.length > 0) {
          nextPendingInputs = [...nextPendingInputs, ...additions].slice(-20)
        }
      }
      const plan = scixReplyLimit(event, base.boards.at(-1), base.rounds.at(-1)?.round)
      const updated = { ...base.gates, ...plan, lastSeq: seq }
      let gates = consumeQuestionReply(updated, event, seq) || plan ? updated : base.gates
      const isGoalTurn = event.type === 'user/message' && isRecord(src) && src.kind === 'goal'
      if (!isGoalTurn) {
        const rawTexts = extractRawHumanMessageTexts(event)
        for (const txt of rawTexts) {
          if (base.report?.status === 'draft') gates = { ...gates, reviewInstruction:txt.slice(0,12000), lastSeq:seq }
          const allow = retrievalChoice(txt)
          if (allow !== undefined) gates = { ...gates, lastSeq: seq, retrievalDisabled: !allow }
          if (base.rounds.length === 0 && gates.modelsCheckedSeq > 0 && gates.openingProposedSeq > gates.modelsCheckedSeq && seq > gates.openingProposedSeq) {
            if (classifyDirectHumanApproval(txt, 'opening')) {
              gates = {
                ...gates,
                lastSeq: seq,
                currentQuestion: null,
                openingDecisionSeq: seq,
                openingApprovedSeq: seq,
                openingApprovedKind: 'user_message',
                openingApprovedText: txt.slice(0, 2000),
              }
            } else if (APPROVAL_NEGATIVE_RE.test(txt)) {
              gates = { ...gates, currentQuestion: null, lastSeq: seq }
              recordQuestionDecision(gates, 'opening', seq, { approved: false })
            }
          }
          if (gates.draftReportSeq > 0 && seq > gates.draftReportSeq) {
            if (classifyDirectHumanApproval(txt, 'report', gates.draftReportVersion)) {
              gates = {
                ...gates,
                lastSeq: seq,
                currentQuestion: null,
                reportDecisionSeq: seq,
                reportApprovedSeq: seq,
                reportApprovedVersion: gates.draftReportVersion,
                reportApprovedKind: 'user_message',
              }
            } else if (APPROVAL_NEGATIVE_RE.test(txt) || /【v\d+】/u.test(txt)) {
              gates = {
                ...gates,
                lastSeq: seq,
                currentQuestion: null,
                reportDecisionSeq: seq,
                reportApprovedSeq: 0,
                reportApprovedVersion: 0,
                reportApprovedKind: '',
              }
            }
          }
        }
      }
      if (gates === base.gates && nextGoalProgress === base.goalProgress && nextPendingInputs === base.telemetry.pendingUserInputs) return state
      const nextGates = gates === base.gates ? { ...gates, lastSeq: seq } : gates
      const telemetry = nextPendingInputs === base.telemetry.pendingUserInputs
        ? base.telemetry
        : { ...base.telemetry, pendingUserInputs: nextPendingInputs }
      return {
        ...base,
        goalProgress: nextGoalProgress,
        telemetry,
        gates: nextGates,
        metrics: nextPendingInputs === base.telemetry.pendingUserInputs ? base.metrics : computeRoundtableMetrics({ ...base, telemetry }),
      }
    }

    if (event.type === 'goal/change') {
      const change = event.data
      if (!isRecord(change) || change.kind !== 'goal/change') return state
      const base = normalizeState(state)
      const goalsById = { ...base.telemetry.goalsById }
      const interrupted = new Set(base.telemetry.interruptedGoalIds)
      let changed = false
      let nextGoalProgress = base.goalProgress
      if (change.operation === 'clear' && isRecord(change.cleared) && typeof change.cleared.id === 'string') {
        const gid = change.cleared.id
        if (goalsById[gid] && goalsById[gid] !== 'complete') {
          goalsById[gid] = 'cleared'
          interrupted.add(gid)
          changed = true
        }
        nextGoalProgress = null
      } else if (isRecord(change.goal) && typeof change.goal.id === 'string') {
        const gid = change.goal.id
        const phase = typeof change.goal.phase === 'string' ? change.goal.phase : 'active'
        if (goalsById[gid] !== phase) {
          goalsById[gid] = phase
          changed = true
        }
        if ((change.operation === 'pause' || change.operation === 'block') && !interrupted.has(gid)) {
          interrupted.add(gid)
          changed = true
        }
        nextGoalProgress = normalizeGoalProgress({
          id: gid,
          phase,
          currentRound: Number.isInteger(change.roundsStarted) && change.roundsStarted >= 0
            ? change.roundsStarted
            : (base.goalProgress?.id === gid ? base.goalProgress.currentRound : 0),
          maxGoalRounds: Number.isInteger(change.goal.maxGoalRounds) && change.goal.maxGoalRounds >= 1
            ? change.goal.maxGoalRounds
            : (base.goalProgress?.maxGoalRounds ?? 1),
          objective: typeof change.goal.objective === 'string' ? change.goal.objective : '',
        })
      }
      const goalProgressChanged = JSON.stringify(nextGoalProgress) !== JSON.stringify(base.goalProgress)
      if (!changed && !goalProgressChanged) return state
      const telemetry = {
        ...base.telemetry,
        goalsById,
        interruptedGoalIds: [...interrupted],
      }
      return {
        ...base,
        goalProgress: nextGoalProgress,
        telemetry,
        metrics: computeRoundtableMetrics({ ...base, telemetry }),
      }
    }

    if (event.type !== 'tool/result') return state

    const base = normalizeState(state)
    const seq = resolveNextSeq(base.gates)
    const callId = typeof event.data?.message?.source?.callId === 'string' ? event.data.message.source.callId : ''
    const isError = Boolean(event.data?.message?.isError)
    const meta = event.data?.meta
    let telemetry = base.telemetry
    let telemetryChanged = false
    let gates = { ...base.gates, lastSeq: seq }
    let gatesChanged = false
    const pairedCall = callId !== '' ? gates.pendingCalls[callId] : undefined
    const expectedCallSeq = Number.isInteger(pairedCall?.callSeq) ? pairedCall.callSeq : pairedCall?.seq
    const seqMatches = pairedCall && (!Array.isArray(event.sourceEventSeqs) || event.sourceEventSeqs.includes(expectedCallSeq))
    if (pairedCall) {
      const nextPending = { ...gates.pendingCalls }
      delete nextPending[callId]
      gates.pendingCalls = nextPending
      gatesChanged = true
    }
    const wasPendingBoard = callId !== '' && telemetry.pendingBoardCallIds.includes(callId)

    if (wasPendingBoard) {
      telemetryChanged = true
      telemetry = {
        ...telemetry,
        pendingBoardCallIds: telemetry.pendingBoardCallIds.filter(id => id !== callId),
        boardFailures: telemetry.boardFailures + (isError || !isBoardMeta(meta) ? 1 : 0),
      }
    }

    if (isError) {
      if (telemetryChanged || gatesChanged) {
        return {
          ...base,
          gates,
          telemetry,
          metrics: telemetryChanged ? computeRoundtableMetrics({ ...base, telemetry }) : base.metrics,
        }
      }
      return state
    }

    if (seqMatches && pairedCall.name === 'roundtable_sidebar_models') {
      gates.modelsCheckedSeq = seq
      if (meta?.source === 'scix_catalog' && Array.isArray(meta.pool)) gates.scixModels = meta.pool.map(m => m.route)
      else delete gates.scixModels
      gatesChanged = true
    }

    if (seqMatches && pairedCall.name === 'ask_user_question') {
      finishQuestion(gates, callId, event, seq)
      gatesChanged = true
    }

    if (isRoundMeta(meta)) {
      const nextRounds = upsertByRound(base.rounds, meta)
      const nextTopic = meta.topic !== '' ? meta.topic : base.topic
      const questionType = deriveQuestionType(nextRounds, undefined, base.questionType)
      const usedInput = typeof meta.context?.userInput === 'string' ? meta.context.userInput : ''
      const nextPendingInputs = usedInput !== ''
        ? telemetry.pendingUserInputs.filter(txt => !isTextConsumedIn(txt, usedInput))
        : telemetry.pendingUserInputs
      const nextTelemetry = {
        ...telemetry,
        hasStartedRound: true,
        pendingUserInputs: nextPendingInputs,
      }
      gates.currentQuestion = null
      gates.reportDecisionSeq = seq
      gates.draftReportSeq = 0
      gates.draftBoardRound = 0
      gates.reportApprovedSeq = 0
      gates.reportApprovedVersion = 0
      gates.reportApprovedKind = ''
      delete gates.reviewInstruction
      const nextTemplateId = deriveTemplateId(nextRounds, undefined, base.templateId)
      return {
        topic: nextTopic,
        questionType,
        ...nextTemplateId ? { templateId: nextTemplateId } : {},
        roster: deriveRoster(nextRounds),
        rounds: nextRounds,
        boards: base.boards,
        ledger: base.ledger,
        goalProgress: base.goalProgress,
        telemetry: nextTelemetry,
        gates,
        metrics: computeRoundtableMetrics({ rounds: nextRounds, boards: base.boards, telemetry: nextTelemetry }),
      }
    }

    if (isBoardMeta(meta)) {
      const nextTopic = typeof meta.topic === 'string' && meta.topic !== '' ? meta.topic : base.topic
      const nextBoards = upsertByRound(base.boards, withAsciiGraph(meta))
      const minCalls = nextBoards.length + telemetry.boardFailures
      if (telemetry.boardCalls < minCalls) {
        telemetry = { ...telemetry, boardCalls: minCalls }
      }
      gates.currentQuestion = null
      gates.reportDecisionSeq = seq
      gates.draftReportSeq = 0
      gates.draftBoardRound = 0
      gates.reportApprovedSeq = 0
      gates.reportApprovedVersion = 0
      gates.reportApprovedKind = ''
      const keptTemplateId = deriveTemplateId(base.rounds, undefined, base.templateId)
      return {
        topic: nextTopic,
        questionType: base.questionType,
        ...keptTemplateId ? { templateId: keptTemplateId } : {},
        roster: base.roster,
        rounds: base.rounds,
        boards: nextBoards,
        ledger: deriveSessionLedger(nextBoards),
        goalProgress: base.goalProgress,
        telemetry,
        gates,
        metrics: computeRoundtableMetrics({ rounds: base.rounds, boards: nextBoards, telemetry }),
      }
    }

    if (isReportMeta(meta)) {
      if (base.rounds.at(-1)?.round === meta.round && base.boards.at(-1)?.round === meta.round) {
        const questionType = QUESTION_TYPES.includes(meta.questionType) ? meta.questionType : base.questionType
        delete gates.reviewInstruction
        if (meta.status === 'draft') {
          gates.currentQuestion = null
          gates.reportDecisionSeq = seq
          gates.draftReportSeq = seq
          if (gates.scixThrough) { gates.scixThrough = 0; gates.scixAuto = false }
          gates.draftReportVersion = base.gates.draftReportVersion + 1
          gates.draftBoardRound = meta.round
          gates.reportApprovedSeq = 0
          gates.reportApprovedVersion = 0
          gates.reportApprovedKind = ''
        }
        const nextTemplateId = deriveTemplateId(base.rounds, meta, base.templateId)
        return {
          ...base,
          questionType,
          ...nextTemplateId ? { templateId: nextTemplateId } : {},
          goalProgress: base.goalProgress,
          telemetry,
          gates,
          report: meta,
          metrics: computeRoundtableMetrics({
            rounds: base.rounds,
            boards: base.boards,
            report: meta,
            telemetry,
          }),
        }
      }
    }

    if (!wasPendingBoard && !isFailedToolResult(event)) {
      const name = seqMatches ? pairedCall.name : event.data?.name
      const nextSources = appendObservedSources(
        telemetry.observedSources,
        searchEvidencePayload(name, event.data),
      )
      if (nextSources !== null) {
        telemetry = { ...telemetry, observedSources: nextSources }
        telemetryChanged = true
      }
    }

    if (telemetryChanged || gatesChanged) {
      return {
        ...base,
        gates,
        telemetry,
        metrics: telemetryChanged ? computeRoundtableMetrics({ ...base, telemetry }) : base.metrics,
      }
    }
    return state
  },
  wire: {
    summary: false,
    viewSchema: stateSchema,
    view(state) {
      if (state && typeof state === 'object') {
        const cached = wireViewCache.get(state)
        if (cached !== undefined) return cached
        const normalized = normalizeState(state)
        wireViewCache.set(state, normalized)
        return normalized
      }
      return normalizeState(state)
    },
  },
}
