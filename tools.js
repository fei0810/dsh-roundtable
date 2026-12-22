/**
 * Moderator-side tools for `@insightpaper/dsh-roundtable-sidebar`:
 * - `roundtable_sidebar_models`: read-only discovery of the guest subagent model pool and moderator route.
 * - `roundtable_sidebar_round`: runs guest subagents sequentially with grounding dossiers and per-guest
 *   timeout/fallback, streaming per-speaker progress over ./live.js.
 * - `roundtable_sidebar_board`: updates the persistent Right Sidebar board projection with
 *   search-verified fact-checks, dialectical knowledge graphs, and stance trajectories.
 * - `roundtable_sidebar_report`: saves and confirms type-matched closing reports (`explore` vs `execute`).
 */
import { reportContribution, reportContributorNotes } from './contributions.js'
import { loadSkill } from './skill/load.js'
import { clearReportProgress, clearRoundProgress, publishReportProgress, publishRoundProgress } from './live.js'
import { evidencePackAnchorTokens, formatEvidencePackForSpeaker, normalizeEvidencePack } from './evidence-pack.js'
import { addressesUserInput, extractSourceTokens, isLocatableFactSource, speakerNameTokens } from './metrics.js'
import {
  SCIENTIFIC_TEMPLATE_IDS,
  formatEvidenceQualification,
  evidenceLabel,
  buildTemplateWorksheetMarkdown,
  getScientificTemplate,
  listScientificTemplates,
  scenarioBrief,
  targetGate,
  templateFromPanel,
  normalizeTemplateId,
  resolveEffectiveTemplateId,
  resolveSuppressCoAuthors,
  resolveTemplateSpeakers,
} from './templates.js'
import {
  getLifecycleGates,
  isRetrievalTool,
  getLocalFileReadsInCurrentRound,
  getObservedLocalFileSources,
  getObservedSearchSourcesInRound,
  getObservedSessionSources,
  getOpenGoalTurnRound,
  getSearchesInCurrentRound,
  peekOpeningHumanTexts,
  peekPendingUserInputs,
  reserveRound,
} from './round-lifecycle.js'
import {
  BOARD_META_KIND,
  CRUX_CATEGORIES,
  CRUX_STATUSES,
  DUPLICATE_SIMILARITY,
  EFFECT_KINDS,
  EXECUTE_REPORT_SECTIONS,
  EXPLORE_REPORT_SECTIONS,
  LEAN_POSITIONS,
  MAX_ACTIVE_CRUXES,
  MAX_PATCH_CRUXES,
  POSITION_MOVES,
  PROJECTION_KEY,
  QUESTION_TYPES,
  REPORT_META_KIND,
  ROUND_META_KIND,
  SIMILAR_SIMILARITY,
  USER_ID,
  computeConvergenceHint,
  deriveRoster,
  deriveSessionLedger,
  foldLedger,
  ledgerMap,
  isTextConsumedIn,
  normalizeCheckId,
  projectGraphFromLedger,
  projectionDefinition,
  renderAsciiGraph,
  textSimilarity,
  validateCruxPatch,
} from './projection.js'

export const name = 'insightpaper-roundtable-sidebar-tools'
export const inject = ['tools', 'subagents', 'systemPrompt', 'sessionProjections']

const MODELS_TOOL_NAME = 'roundtable_sidebar_models'
const ROUND_TOOL_NAME = 'roundtable_sidebar_round'
const BOARD_TOOL_NAME = 'roundtable_sidebar_board'
const REPORT_TOOL_NAME = 'roundtable_sidebar_report'
const WRITER_PROVIDER_NAME = 'roundtable-sidebar-writer'
const DEFAULT_WRITER_TIMEOUT_MS = 300_000

export function resolveWriterTimeout(_ctx, config) {
  return config?.writerTimeoutMs ?? DEFAULT_WRITER_TIMEOUT_MS
}
const MAX_SPEAKERS = 5
const FULL_ROUNDS = 3
const DEFAULT_GUEST_TIMEOUT_MS = 180_000
const MODES = {
  free: 'Open discussion. Respond directly to the question on the table and to what other participants have said.',
  'blind-audit': 'Independent blind audit. Inspect the topic, question, and attached evidence anchors strictly on your own without relying on other panelists\' framing. Report concrete defects, contradictions, hidden trends, or missing baselines with exact anchor IDs; if you find no substantive objection backed by evidence, state that plainly instead of fabricating disagreement.',
  steelman: 'Counterpart restatement. First state the strongest case for your main opponent\'s view in a form they would endorse. Then, in a new paragraph, state clearly why you still disagree and what specific point remains unresolved.',
  assumptions: 'Unstated premise check. Point out one default premise that the positions at this table take for granted, and explain what changes if that premise does not hold.',
  stress: 'Extreme-case check. Test your position against the concrete scenario or boundary condition in the question, and state plainly where it holds and where it breaks down.',
  'so-what': 'Practical recommendation. Give one specific, actionable recommendation ("do X because Y") grounded in your view, and address the strongest objection raised against it so far. Do not hedge with "it depends".',
}

const SHIFT_KINDS = ['new', 'unchanged', 'refined', 'shifted', 'conceded']
const FACT_STATUSES = ['verified', 'disputed', 'unverified']
const EVIDENCE_TIERS = ['guideline-label', 'rct-systematic-review', 'cohort-rwe', 'preclinical-case', 'preprint']
const POPULATION_MATCHES = ['exact', 'subgroup-extrapolation', 'species-extrapolation', 'unverified']
const NODE_KINDS = ['question', 'position', 'tension', 'synthesis', 'assumption']
const NODE_STATUSES = ['steady', 'new', 'shifted']
const EDGE_KINDS = ['clashes', 'supports', 'derives', 'shifts']
const ALL_REPORT_SECTIONS = [...new Set([...EXECUTE_REPORT_SECTIONS, ...EXPLORE_REPORT_SECTIONS])]

const NON_PANEL_ACTORS = new Set(['user', 'moderator', 'you', 'host', '你', '用户', '主持人'])

export { isLocatableFactSource }

function isNonPanelActor(val) {
  return typeof val === 'string' && NON_PANEL_ACTORS.has(val.trim().toLowerCase())
}

const activationContractCache = new WeakMap()

function safeCtxGet(ctx, key) {
  if (!ctx || typeof ctx !== 'object') return undefined
  if (typeof ctx.get === 'function') {
    try { return ctx.get(key) } catch { return undefined }
  }
  try { return ctx[key] } catch { return undefined }
}

export function detectHostCapabilities(ctx, exec) {
  const override = exec?.agent?.capabilities ?? safeCtxGet(ctx, 'capabilities')
  const toolsSvc = safeCtxGet(exec?.agent?.ctx, 'tools') ?? ctx?.tools
  const canInspect = typeof toolsSvc?.get === 'function' || typeof toolsSvc?.getAll === 'function'
  // An unscoped DSH root can be empty or have different permissions from this agent.
  const scope = exec?.agent
  const allTools = canInspect && typeof toolsSvc?.getAll === 'function'
    ? (() => { try { return toolsSvc.getAll(scope) } catch { return [] } })()
    : null
  const hasTool = (name) => {
    if (!canInspect) return undefined
    if (typeof toolsSvc.get === 'function') {
      try {
        if (toolsSvc.get(name, scope) !== undefined) return true
      } catch {}
    }
    if (Array.isArray(allTools)) {
      return allTools.some(t => t?.name === name)
    }
    return false
  }
  const defaults = { askUserQuestion: true, webSearch: true, fileRead: true, goal: true }
  const askUserQuestion = typeof override?.askUserQuestion === 'boolean'
    ? override.askUserQuestion
    : (canInspect ? Boolean(hasTool('ask_user_question')) : defaults.askUserQuestion)
  const webSearch = typeof override?.webSearch === 'boolean'
    ? override.webSearch
    : (canInspect ? Boolean(hasTool('web_search') || hasTool('web_fetch')) : defaults.webSearch)
  const fileRead = typeof override?.fileRead === 'boolean'
    ? override.fileRead
    : (canInspect ? Boolean(hasTool('read') || hasTool('read_file')) : defaults.fileRead)
  const goal = typeof override?.goal === 'boolean'
    ? override.goal
    : (canInspect ? Boolean(hasTool('create_goal') && hasTool('update_goal')) : defaults.goal)
  return { askUserQuestion, webSearch, fileRead, goal }
}

function resolveActivationContract(ctx) {
  const subagents = ctx?.subagents
  if (!subagents) return { contract: 'flat', confident: false }
  const cached = activationContractCache.get(subagents)
  if (cached) return { contract: cached, confident: true }
  if (subagents.activationContract === 'nested' || subagents.activationContract === 'flat') {
    activationContractCache.set(subagents, subagents.activationContract)
    return { contract: subagents.activationContract, confident: true }
  }
  const hostVersion = safeCtxGet(ctx, 'dshVersion') ?? safeCtxGet(ctx, 'host')?.dshVersion ?? safeCtxGet(ctx, 'runtime')?.dshVersion
  if (typeof hostVersion === 'string' && /^0\.(?:[01]\.|2\.[01]|2\.2-rc\.1\b)/u.test(hostVersion.trim())) {
    activationContractCache.set(subagents, 'nested')
    return { contract: 'nested', confident: true }
  }
  const candidates = [
    subagents.startActivation,
    Object.getPrototypeOf(subagents)?.startActivation,
  ].filter(fn => typeof fn === 'function')
  for (const fn of candidates) {
    try {
      const src = Function.prototype.toString.call(fn)
      if (/\[native code\]/u.test(src)) continue
      if (/\b[\w$]+\.request\.(?:maxDepth|parent|prompt|outputSchema|agentOptions|agentPreset)\b/u.test(src)) {
        activationContractCache.set(subagents, 'nested')
        return { contract: 'nested', confident: true }
      }
      if (/\b[\w$]+\.(?:parent\.id|maxDepth|outputSchema)\b/u.test(src)) {
        activationContractCache.set(subagents, 'flat')
        return { contract: 'flat', confident: true }
      }
    } catch {}
  }
  return { contract: 'flat', confident: false }
}

function formatActivationSpec(spec, contract) {
  const { provider, label, signal, delivery, parent, prompt, agentPreset, agentOptions, outputSchema, maxDepth } = spec
  if (contract === 'nested') {
    return {
      provider,
      label,
      signal,
      delivery,
      request: {
        parent,
        prompt,
        ...agentPreset === undefined ? {} : { agentPreset },
        ...agentOptions === undefined ? {} : { agentOptions },
        ...outputSchema === undefined ? {} : { outputSchema },
        ...maxDepth === undefined ? {} : { maxDepth },
      },
    }
  }
  return {
    provider,
    label,
    prompt,
    parent,
    signal,
    delivery,
    ...agentPreset === undefined ? {} : { agentPreset },
    ...agentOptions === undefined ? {} : { agentOptions },
    ...outputSchema === undefined ? {} : { outputSchema },
    ...maxDepth === undefined ? {} : { maxDepth },
  }
}

export async function startActivationCompat(ctx, spec) {
  const subagents = ctx?.subagents
  if (!subagents || typeof subagents.startActivation !== 'function') {
    throw new Error('subagents.startActivation is unavailable')
  }
  const { contract, confident } = resolveActivationContract(ctx)
  try {
    return await subagents.startActivation(formatActivationSpec(spec, contract))
  } catch (error) {
    const isPreDispatchRequestShapeError = !confident
      && contract === 'flat'
      && error instanceof TypeError
      && /reading '(?:maxDepth|parent|prompt|outputSchema)'|\brequest\b/u.test(error.message || '')
    if (isPreDispatchRequestShapeError) {
      activationContractCache.set(subagents, 'nested')
      return await subagents.startActivation(formatActivationSpec(spec, 'nested'))
    }
    throw error
  }
}

function normalizeConfig(config) {
  const source = config ?? {}
  const provider = typeof source.provider === 'string' && source.provider !== '' ? source.provider : 'spawn'
  const guestPreset = typeof source.guestPreset === 'string' && source.guestPreset !== '' ? source.guestPreset : undefined
  const guestModels = []
  if (source.guestModels !== undefined) {
    if (!Array.isArray(source.guestModels)) throw new Error('roundtable-sidebar: guestModels must be a list of { provider, model }')
    for (const route of source.guestModels) {
      if (route === null || typeof route !== 'object' || typeof route.provider !== 'string' || route.provider === ''
        || typeof route.model !== 'string' || route.model === '') {
        throw new Error('roundtable-sidebar: each guestModels entry needs a provider and a model')
      }
      guestModels.push({ provider: route.provider, model: route.model })
    }
  }
  let guestTimeoutMs = DEFAULT_GUEST_TIMEOUT_MS
  if (source.guestTimeoutMs !== undefined) {
    if (typeof source.guestTimeoutMs !== 'number' || !Number.isInteger(source.guestTimeoutMs)
      || source.guestTimeoutMs < 50 || source.guestTimeoutMs > 3_600_000) {
      throw new Error('roundtable-sidebar: guestTimeoutMs must be an integer between 50 and 3600000')
    }
    guestTimeoutMs = source.guestTimeoutMs
  }
  const writerTimeoutMs = source.writerTimeoutMs === undefined ? DEFAULT_WRITER_TIMEOUT_MS : source.writerTimeoutMs
  if (!Number.isInteger(writerTimeoutMs) || writerTimeoutMs < 50 || writerTimeoutMs > 3_600_000) {
    throw new Error('roundtable-sidebar: writerTimeoutMs must be an integer between 50 and 3600000')
  }
  const autoApproveOpening = source.autoApproveOpening === true
  const parallelRounds = source.parallelRounds === true
  return { provider, guestPreset, guestModels, guestTimeoutMs, writerTimeoutMs, autoApproveOpening, parallelRounds }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isRoute(value) {
  return isRecord(value) && typeof value.provider === 'string' && value.provider !== ''
    && typeof value.model === 'string' && value.model !== ''
}

function routeLabel(route) {
  return `${route.provider}/${route.model}`
}

function sameRoute(a, b) {
  return a.provider === b.provider && a.model === b.model
}

function failureMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

export function resolveModelPool(ctx, config) {
  if (config.guestModels.length > 0) return config.guestModels
  const selection = safeCtxGet(ctx, 'subagentModelSelection')
  if (selection !== undefined && selection !== null) {
    try {
      const allowed = selection.allowedRoutes?.()
      if (Array.isArray(allowed)) {
        const routes = allowed.filter(isRoute).map(route => ({ provider: route.provider, model: route.model }))
        if (routes.length > 0) return routes
      }
    } catch (error) {
      ctx?.logger?.warn?.(`roundtable-sidebar: subagentModelSelection.allowedRoutes() failed: ${failureMessage(error)}`)
    }
    try {
      const fallbackDefault = selection.defaultRoute?.()
      if (isRoute(fallbackDefault)) {
        return [{ provider: fallbackDefault.provider, model: fallbackDefault.model }]
      }
    } catch (error) {
      ctx?.logger?.warn?.(`roundtable-sidebar: subagentModelSelection.defaultRoute() failed: ${failureMessage(error)}`)
    }
  }
  return []
}

// Brain exposes a per-account catalog. Do not enumerate external providers or
// rotate guests onto paid routes merely because a model is visible.
export async function guestModelOptions(ctx, config) {
  if (!safeCtxGet(ctx, 'brainRuntime')) {
    const pool = resolveModelPool(ctx, config)
    return { pool, source: config.guestModels.length ? 'preset_config' : pool.length ? 'subagent_settings' : 'moderator_inherited' }
  }
  const inherited = { pool: [], source: 'moderator_inherited' }
  try {
    const catalog = await safeCtxGet(ctx, 'brainModelCatalog')?.()
    const llm = safeCtxGet(ctx, 'llm')
    const allowed = catalog?.get('scix')
    if (!allowed || !llm?.listProviders().some(p => p.id === 'scix')) return inherited
    const pool = (await llm.listModels('scix'))
      .filter(m => typeof m.id === 'string' && m.id && allowed.has(m.id))
      .map(m => ({ provider: 'scix', model: m.id }))
    if (config.guestModels.length) {
      const selected = config.guestModels.filter(r => pool.some(p => sameRoute(r, p)))
      if (selected.length !== config.guestModels.length) throw new RangeError('Guest preset contains an unavailable model')
      return { pool: selected, source: 'preset_config' }
    }
    return pool.length ? { pool, source: 'scix_catalog' } : inherited
  } catch (error) {
    if (error instanceof RangeError && config.guestModels.length) throw error
    ctx.logger?.warn?.('roundtable-sidebar: SciX guest catalog unavailable, using session model')
    return inherited
  }
}

export function assignRoutes(speakers, history, pool, inheritByDefault = false) {
  const seats = new Map()
  const assigned = new Map()
  for (const round of history) {
    for (const statement of round.statements) {
      if (!seats.has(statement.id)) seats.set(statement.id, seats.size)
      if (typeof statement.assignedProvider === 'string' && statement.assignedProvider !== '') {
        assigned.set(statement.id, { provider: statement.assignedProvider, model: statement.assignedModel })
      }
    }
  }
  return speakers.map((speaker) => {
    if (!seats.has(speaker.id)) seats.set(speaker.id, seats.size)
    if (speaker.route !== undefined) {
      if (!pool.some(route => sameRoute(route, speaker.route))) {
        throw new Error(`invalid arguments: model "${routeLabel(speaker.route)}" is not available for guests; `
          + (pool.length === 0
            ? 'no guest models are configured, so omit provider and model'
            : `available: ${pool.map(routeLabel).join(', ')}`))
      }
      return speaker.route
    }
    const earlier = assigned.get(speaker.id)
    if (earlier !== undefined && pool.some(route => sameRoute(route, earlier))) return earlier
    if (inheritByDefault && earlier) throw new Error('Previously selected guest model is unavailable. Ask the user to choose a replacement.')
    return inheritByDefault || pool.length === 0 ? undefined : pool[seats.get(speaker.id) % pool.length]
  })
}

function statementText(statement) {
  const head = `【${statement.name}】${statement.action === '' ? '' : `【${statement.action}】`}`
  if (statement.status !== 'ok') return `${head} (did not speak this round: ${statement.body})`
  return `${head}: ${statement.body}${statement.tldr === '' ? '' : `\n\nTL;DR: ${statement.tldr}`}`
}

export function extractStatementInteractions(body, tldr, speakerId, speakers = []) {
  const combined = `${String(tldr || '')}\n${String(body || '')}`.trim()
  if (combined === '') return { replyTo: [], interactionKind: '' }
  const replyTo = []
  let hasOppose = false
  let hasConcede = false
  let hasRespond = false

  if (/(?:【你】|【You】|你的|你方|反例|预算上限)/iu.test(combined)) {
    replyTo.push('user')
    hasRespond = true
  }

  const peers = Array.isArray(speakers) ? speakers.filter(p => p && p.id && p.id !== speakerId && typeof p.name === 'string' && p.name.trim() !== '') : []
  for (const peer of peers) {
    const escaped = peer.name.trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const explicitRe = new RegExp(`(?:^|\\n|\\s)(?:[-*>•]\\s*)?(?:先)?(?:(反驳|质疑|挑战|驳|反对|异议|rebut|challenge|object|disagree|同意|赞同|认同|让步于?|采纳|concede|agree|endorse|accept|回应|回复|respond|reply|针对)\\s*(?:to\\s+)?${escaped}|${escaped}[^\\n]{0,8}[：:])`, 'iu')
    const m = explicitRe.exec(combined)
    if (m) {
      replyTo.push(peer.id)
      const verb = m[1] || ''
      if (/反驳|质疑|挑战|驳|反对|异议|rebut|challenge|object|disagree/iu.test(verb)) hasOppose = true
      else if (/让步|同意|赞同|认同|采纳|concede|agree|endorse|accept/iu.test(verb)) hasConcede = true
      else hasRespond = true
    } else if (combined.includes(peer.name.trim())) {
      replyTo.push(peer.id)
      hasRespond = true
    }
  }

  let interactionKind = ''
  if (hasOppose) interactionKind = 'oppose'
  else if (hasConcede) interactionKind = 'concede'
  else if (hasRespond) interactionKind = 'respond'

  return { replyTo: [...new Set(replyTo)], interactionKind }
}

export function renderHistory(rounds) {
  if (rounds.length === 0) return '(This is the first round.)'
  const firstFull = Math.max(0, rounds.length - FULL_ROUNDS)
  return rounds.map((round, index) => {
    const header = `### Round ${round.round} (${round.mode}) — ${round.question}`
    const body = index >= firstFull
      ? round.statements.map(statementText).join('\n\n')
      : round.statements.filter(s => s.status === 'ok')
        .map(s => `- ${s.name}: ${s.tldr === '' ? s.body.slice(0, 200) : s.tldr}`).join('\n')
    return `${header}\n${body}`
  }).join('\n\n')
}

const BUDGET_UNIT_RE = '(汉字|字(?!节|段|符|母|词|句|样|数|形|体|号|典|幕)|词(?!汇|语|条|曲|典)|words?)'
const BUDGET_SCOPE_RE = '(?:每(?:轮|席|人|位|篇)(?:每(?:轮|席|人|位|篇))?|单(?:席|人|位|篇)|各(?:席|位)|发言|正文|篇幅|字数|speech\\s+length|word\\s*count)'
const BUDGET_COMP_RE = '(?:不超过|不超|以内|少于|低于|不大于|不高于|至多|最多|上限(?:为)?|控制在|限(?:制在)?|约|<=?|≤|≦|＜=?|under|max(?:imum)?(?:\\s+of)?|at\\s+most|no\\s+more\\s+than|within)'
const BUDGET_STRICT_COMP_RE = '(?:不超过|不超|至多|最多|上限(?:为)?|<=?|≤|≦|＜=?|under|max(?:imum)?(?:\\s+of)?|at\\s+most|no\\s+more\\s+than)'
const BUDGET_PER_SEAT_STRICT_RE = '(?:\\s*(?:[/／每]\\s*(?:席|人|位|轮|篇|speakers?|seats?|turns?|rounds?|speech)|per\\s+(?:speaker|seat|turn|round|speech)))'
const BUDGET_PER_SEAT_OPT_RE = `${BUDGET_PER_SEAT_STRICT_RE}?`

const RANGE_BUDGET_SCOPED_RE = new RegExp(
  `(?:${BUDGET_SCOPE_RE}[^。\\n]{0,12}?(\\d{2,4})\\s*[-~～—–至到]\\s*(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_OPT_RE}|(\\d{2,4})\\s*[-~～—–至到]\\s*(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_STRICT_RE})`,
  'iu',
)
const RANGE_BUDGET_BARE_RE = new RegExp(
  `(?:${BUDGET_SCOPE_RE}[^。\\n]{0,12}?)?(\\d{2,4})\\s*[-~～—–至到]\\s*(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_OPT_RE}`,
  'iu',
)
const BOUND_BUDGET_SCOPED_RE = new RegExp(
  `(?:${BUDGET_SCOPE_RE}[^。\\n]{0,16}?${BUDGET_COMP_RE}\\s*(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_OPT_RE}`
  + `|${BUDGET_STRICT_COMP_RE}\\s*(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_STRICT_RE}`
  + `|${BUDGET_SCOPE_RE}[^。\\n]{0,8}?(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}\\s*(?:以内|以下|上限|封顶)`
  + `|(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_STRICT_RE})`,
  'iu',
)
const BOUND_BUDGET_BARE_RE = new RegExp(
  `(?:${BUDGET_SCOPE_RE}[^。\\n]{0,16}?${BUDGET_COMP_RE}\\s*(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_OPT_RE}`
  + `|${BUDGET_STRICT_COMP_RE}\\s*(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_OPT_RE}`
  + `|(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}\\s*(?:以内|以下|上限|封顶)`
  + `|(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_STRICT_RE})`,
  'iu',
)
const BARE_BUDGET_RE = new RegExp(
  `^\\s*(?:${BUDGET_SCOPE_RE}\\s*)?(?:${BUDGET_COMP_RE}\\s*)?(\\d{2,4})\\s*个?${BUDGET_UNIT_RE}${BUDGET_PER_SEAT_OPT_RE}\\s*$`,
  'iu',
)

export function countHanChars(text) {
  return (String(text || '').match(/\p{Script=Han}/gu) || []).length
}

function countWords(text) {
  return (String(text || '').trim().match(/\S+/gu) || []).length
}

export function parseLengthBudget(text, allowBare = false) {
  if (typeof text !== 'string' || text.trim() === '') return null
  const rangeMatch = (allowBare ? RANGE_BUDGET_BARE_RE : RANGE_BUDGET_SCOPED_RE).exec(text)
  if (rangeMatch) {
    const min = Number(rangeMatch[1] ?? rangeMatch[4])
    const max = Number(rangeMatch[2] ?? rangeMatch[5])
    const unitRaw = rangeMatch[3] ?? rangeMatch[6]
    if (Number.isInteger(min) && Number.isInteger(max) && max >= 40 && max <= 5000 && min <= max) {
      return { raw: rangeMatch[0].trim(), min, max, unit: /words?/iu.test(unitRaw) ? 'word' : 'han' }
    }
  }
  const boundMatch = (allowBare ? BOUND_BUDGET_BARE_RE : BOUND_BUDGET_SCOPED_RE).exec(text)
  if (boundMatch) {
    const max = Number(boundMatch[1] ?? boundMatch[3] ?? boundMatch[5] ?? boundMatch[7])
    const unitRaw = boundMatch[2] ?? boundMatch[4] ?? boundMatch[6] ?? boundMatch[8]
    if (Number.isInteger(max) && max >= 40 && max <= 5000) {
      return { raw: boundMatch[0].trim(), min: 0, max, unit: /words?/iu.test(unitRaw) ? 'word' : 'han' }
    }
  }
  if (allowBare) {
    const bareMatch = BARE_BUDGET_RE.exec(text)
    if (bareMatch) {
      const max = Number(bareMatch[1])
      const unitRaw = bareMatch[2]
      if (Number.isInteger(max) && max >= 40 && max <= 5000) {
        return { raw: bareMatch[0].trim(), min: 0, max, unit: /words?/iu.test(unitRaw) ? 'word' : 'han' }
      }
    }
  }
  return null
}

export function resolveLengthBudget(args, history = [], fallbackTexts = []) {
  const directGuidance = parseLengthBudget(args?.lengthGuidance, true)
  if (directGuidance) return directGuidance
  if (Array.isArray(history)) {
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const histGuidance = parseLengthBudget(history[i]?.lengthGuidance, true)
      if (histGuidance) return histGuidance
    }
  }
  const directRoster = parseLengthBudget(args?.context?.rosterDecision, false)
  if (directRoster) return directRoster
  if (Array.isArray(history)) {
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const histRoster = parseLengthBudget(history[i]?.context?.rosterDecision, false)
      if (histRoster) return histRoster
    }
  }
  if (Array.isArray(fallbackTexts)) {
    for (let i = fallbackTexts.length - 1; i >= 0; i -= 1) {
      const parsed = parseLengthBudget(fallbackTexts[i], false)
      if (parsed) return parsed
    }
  }
  const directDir = parseLengthBudget(args?.context?.direction, false)
  if (directDir) return directDir
  if (Array.isArray(history)) {
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const histDir = parseLengthBudget(history[i]?.context?.direction, false)
      if (histDir) return histDir
    }
  }
  return null
}

function hardTruncateUnits(text, unit, maxUnits) {
  if (maxUnits <= 0) return ''
  if (unit === 'word') return text.trim().split(/\s+/u).slice(0, maxUnits).join(' ')
  let han = 0
  let cut = 0
  for (const ch of text) {
    if (/\p{Script=Han}/u.test(ch)) {
      if (han + 1 > maxUnits) break
      han += 1
    }
    cut += ch.length
  }
  return text.slice(0, cut).trim()
}

function finalizeBudgetText(raw, unit) {
  let out = raw.replace(/[，,;；：:\s]+$/u, '').trim()
  const boldMarkers = (out.match(/\*\*/gu) || []).length
  if (boldMarkers % 2 === 1) out += '**'
  if (out !== '' && !/[。！？!?]$/u.test(out)) {
    out += unit === 'word' ? '.' : '。'
  }
  return out
}

export function enforceBodyLengthBudget(body, budget, args) {
  if (!budget || typeof body !== 'string' || body.trim() === '') return body
  const countUnits = text => (budget.unit === 'word' ? countWords(text) : countHanChars(text))
  if (countUnits(body) <= budget.max) return body

  const peerTokens = new Set()
  for (const sp of args?.speakers || []) {
    for (const tok of speakerNameTokens(sp?.name)) {
      const lower = tok.toLowerCase()
      if (lower.length >= 2) peerTokens.add(lower)
    }
  }
  const userInput = typeof args?.context?.userInput === 'string' ? args.context.userInput : ''

  const paragraphs = body.trim().split(/\n\s*\n/u).map(p => p.trim()).filter(Boolean)
  const items = []
  let orderIdx = 0
  paragraphs.forEach((para, pIdx) => {
    const sentences = (para.match(/[^。！？!?;；\n]+[。！？!?;；]?/gu) || [para])
      .map(s => s.trim())
      .filter(Boolean)
    sentences.forEach((text, sIdx) => {
      const lower = text.toLowerCase()
      const isLead = pIdx === 0 && sIdx === 0
      const isUser = userInput !== '' && addressesUserInput(text, userInput)
      const isPeer = [...peerTokens].some(tok => lower.includes(tok))
        || /(?:"[^"\n]{3,}"|“[^”\n]{3,}”|「[^」\n]{3,}」|『[^』\n]{3,}』)/u.test(text)
      let priority = 50 - orderIdx * 0.1
      if (isLead) priority = 100
      else if (isUser) priority = 90 - orderIdx * 0.01
      else if (isPeer || /(?:PMID|DOI|arXiv|NCT|\b(?:19|20)\d{2}\b)/iu.test(text)) priority = 80 - orderIdx * 0.01
      items.push({ pIdx, sIdx, cIdx: 0, text, units: countUnits(text), priority, isLead, isUser, isPeer })
      orderIdx += 1
    })
  })

  if (items.length === 0) return finalizeBudgetText(hardTruncateUnits(body, budget.unit, budget.max), budget.unit)

  const packClauses = (item, cap, preferredTokens = []) => {
    const clauses = (item.text.match(/[^；;，,——：:]+[；;，,——：:]?/gu) || [item.text])
      .map(c => c.trim())
      .filter(Boolean)
    if (clauses.length <= 1) {
      if (item.units <= cap) return [{ pIdx: item.pIdx, sIdx: item.sIdx, cIdx: 0, text: item.text, units: item.units }]
      const slice = hardTruncateUnits(item.text, budget.unit, cap)
      return slice ? [{ pIdx: item.pIdx, sIdx: item.sIdx, cIdx: 0, text: slice, units: countUnits(slice) }] : []
    }
    const picked = []
    let subUsed = 0
    if (preferredTokens.length > 0) {
      const matchIdx = clauses.findIndex(c => preferredTokens.some(tok => c.toLowerCase().includes(tok)))
      if (matchIdx > 0 && countUnits(clauses[matchIdx]) <= cap) {
        const prefixUnits = countUnits(clauses[0])
        if (prefixUnits + countUnits(clauses[matchIdx]) <= cap) {
          picked.push({ cIdx: 0, text: clauses[0], units: prefixUnits })
          subUsed += prefixUnits
        }
        picked.push({ cIdx: matchIdx, text: clauses[matchIdx], units: countUnits(clauses[matchIdx]) })
        subUsed += countUnits(clauses[matchIdx])
      }
    }
    for (const [cIdx, clause] of clauses.entries()) {
      if (picked.some(p => p.cIdx === cIdx)) continue
      const cUnits = countUnits(clause)
      if (subUsed + cUnits <= cap) {
        picked.push({ cIdx, text: clause, units: cUnits })
        subUsed += cUnits
      } else if (picked.length > 0 && cIdx > Math.max(...picked.map(p => p.cIdx))) {
        break
      }
    }
    if (picked.length === 0) {
      const slice = hardTruncateUnits(clauses[0], budget.unit, cap)
      if (slice) picked.push({ cIdx: 0, text: slice, units: countUnits(slice) })
    }
    return picked
      .sort((a, b) => a.cIdx - b.cIdx)
      .map(p => ({ pIdx: item.pIdx, sIdx: item.sIdx, cIdx: p.cIdx, text: p.text, units: p.units }))
  }

  const selected = []
  const consumedItems = new Set()
  let used = 0
  const leadItem = items.find(it => it.isLead)
  const bestUser = items.find(it => it.isUser && !it.isLead)
  const bestPeer = items.find(it => it.isPeer && !it.isLead && it !== bestUser)

  // Reserve room for user response and peer clash when an oversized lead sentence would eat the budget.
  if (leadItem && (bestUser || bestPeer)) {
    const combinedNeed = leadItem.units + (bestUser?.units || 0) + (bestPeer?.units || 0)
    if (combinedNeed > budget.max && leadItem.units > Math.floor(budget.max * 0.52)) {
      const leadCap = Math.max(Math.min(leadItem.units, Math.floor(budget.max * 0.45)), 35)
      for (const seg of packClauses(leadItem, leadCap)) {
        selected.push(seg)
        used += seg.units
      }
      consumedItems.add(leadItem)
    }
  }

  const userHintTokens = []
  if (userInput !== '') {
    userHintTokens.push('【你】', '【you】', '你的', '反例', '约束')
    for (const seg of userInput.toLowerCase().split(/[\s,.;:!?，。；：！？/()（）【】「」]+/u)) {
      if (seg.length >= 2 && seg.length <= 16) userHintTokens.push(seg)
    }
  }

  const ordered = [...items].sort((a, b) => b.priority - a.priority)
  for (const item of ordered) {
    if (consumedItems.has(item)) continue
    if (used + item.units <= budget.max) {
      selected.push(item)
      consumedItems.add(item)
      used += item.units
    } else if (item === bestUser || item === bestPeer) {
      const rem = budget.max - used
      if (rem >= 20) {
        const segs = packClauses(item, rem, item === bestPeer ? [...peerTokens] : userHintTokens)
        if (segs.length > 0) {
          for (const seg of segs) {
            selected.push(seg)
            used += seg.units
          }
          consumedItems.add(item)
        }
      }
    }
  }

  const remaining = items.filter(it => !consumedItems.has(it)).sort((a, b) => b.priority - a.priority)
  const floorTarget = budget.min > 0 ? budget.min : Math.floor(budget.max * 0.7)
  if (selected.length === 0 || used < floorTarget) {
    const candidates = selected.length === 0 ? [items[0], ...remaining.filter(r => r !== items[0])] : remaining
    for (const cand of candidates) {
      const clauses = (cand.text.match(/[^；;，,——：:]+[；;，,——：:]?/gu) || [cand.text])
        .map(c => c.trim())
        .filter(Boolean)
      let appended = false
      for (const [cIdx, clause] of clauses.entries()) {
        const cUnits = countUnits(clause)
        if (used + cUnits <= budget.max) {
          selected.push({ pIdx: cand.pIdx, sIdx: cand.sIdx, cIdx, text: clause, units: cUnits })
          used += cUnits
          appended = true
        } else {
          break
        }
      }
      if (!appended && selected.length === 0) {
        const slice = hardTruncateUnits(cand.text, budget.unit, budget.max)
        if (slice !== '') selected.push({ pIdx: cand.pIdx, sIdx: cand.sIdx, cIdx: 0, text: slice, units: countUnits(slice) })
        break
      }
      if (used >= floorTarget) break
    }
  }

  selected.sort((a, b) => (a.pIdx - b.pIdx) || (a.sIdx - b.sIdx) || (a.cIdx - b.cIdx))
  const grouped = []
  for (const seg of selected) {
    const bucketIdx = seg.pIdx === 0 ? 0 : 1
    if (!grouped[bucketIdx]) grouped[bucketIdx] = []
    grouped[bucketIdx].push(seg.text)
  }
  const joinParagraph = (parts) => {
    if (budget.unit === 'word') return parts.join(' ')
    return parts.reduce((acc, part, idx) => {
      if (idx === 0) return part
      return `${acc}${/^(?:[-*+•]|\d+[.)、])\s/u.test(part) ? '\n' : ''}${part}`
    }, '')
  }
  const joined = grouped.filter(Boolean).map(joinParagraph).join('\n\n')
  return finalizeBudgetText(joined, budget.unit)
}

export function guestPrompt({ args, speaker, round, history = [], spoken = [] }) {
  const others = args.speakers.filter(s => s.id !== speaker.id)
  const isBlindAudit = args.mode === 'blind-audit'
  const isVeryFirst = history.length === 0 && spoken.length === 0
  const tpl = getScientificTemplate(args.templateId)
  const tplIsEn = /english|\ben\b/iu.test(String(args.language || ''))
  const tplGuidance = tpl ? (tplIsEn ? tpl.en.auditGuidance : tpl.zh.auditGuidance) : ''
  const engagementRules = isBlindAudit
    ? [
        '- BLIND INDEPENDENT AUDIT: You are auditing this independently without seeing other panelists\' Round ' + round + ' remarks. Do not guess or mirror what other seats might say.',
        '- Ground every concrete defect, contradiction, hidden trend, or missing baseline in exact anchor IDs from ## Attached evidence pack (e.g. [DOC-S2.1], [REV2-Q3], [EXP-T1]) or documented sources. Distinguish confirmed facts, inferences, and missing information.',
        '- Do NOT fabricate disagreement: if your independent check finds no substantive evidence-backed objection within your remit, state that plainly and explain what single piece of missing data would change your view.',
        '- Never invent quotations, studies, or statistics. Do not speak for other participants or the moderator.',
      ]
    : (isVeryFirst
      ? [
          '- You open the entire discussion: skip background overview and polite throat-clearing. Put forward your sharpest, most falsifiable core thesis and underlying mechanism so later participants have a clear claim to clash with.',
          '- If ## User contribution (verbatim) or moderator notes carry a contribution from the user (【你】/【You】) or source facts, engage them directly as concrete stakes rather than staying abstract.',
          '- Never invent quotations, studies, or statistics for a real person. Do not speak for other participants or the moderator.',
        ]
      : [
          '- Engage directly with the others, never deliver a parallel monologue. Address them by name, quote their actual words rather than watering them down into generic summaries, and zoom in on the single most surprising or contestable claim instead of replying to everything.',
          '- Use at least one concrete engagement move:',
          '  1) Direct quote + expose premise: quote a specific claim and uncover the unexamined assumption beneath it.',
          '  2) Agreement that advances: agree on a point for completely different underlying reasons, leading to a divergent next step.',
          '  3) Precise mechanism split: agree on the phenomenon, pinpoint where your causal mechanisms diverge (A→B vs C→B), and name what evidence separates them.',
          '  4) Build and extend: take another participant\'s insight through the door they left closed and expose its unexamined implications.',
          '  5) Challenge with consequence: push an opponent\'s principle to its logical endpoint and ask whether they accept that extreme implication.',
          '- Make the exact point of collision explicit: where you part ways and why you cannot both be right.',
          '- If ## User contribution (verbatim) or moderator notes carry a contribution from the user (【你】/【You】), address it explicitly (referencing 【你】/【You】) and respond directly to its concrete claims or constraints.',
          '- Strictly avoid anti-patterns: no empty politeness ("X makes an interesting/insightful point, but..."), no sidestepping ("While others made good points, I want to focus on..."), no continuing an earlier monologue while ignoring what just happened, and never invent quotations, studies, or statistics for a real person. No summary of the discussion and no speaking for others.',
        ])

  const evidenceBlockText = formatEvidencePackForSpeaker(args.evidencePack, speaker.id)
  const evidenceBlock = evidenceBlockText !== ''
    ? [
        '',
        '## Attached evidence pack',
        'Cite the bracketed anchor IDs verbatim (e.g. [DOC-S2.1]) whenever referencing facts, tables, or excerpts below:',
        evidenceBlockText,
      ]
    : []
  const verifiedSourcesBlock = (!isBlindAudit && !isVeryFirst && Array.isArray(args.verifiedSources) && args.verifiedSources.length > 0)
    ? [
        '',
        '## Verified external sources so far',
        'Read-only references verified in prior rounds (cite exact URL/DOI/PMID if used; do not assume beyond what is stated):',
        ...args.verifiedSources.slice(0, 8).map(v => `- ${v.claim} [${v.source}]${v.note ? ` — ${v.note}` : ''}`),
      ]
    : []

  const dossierBlock = typeof speaker.dossier === 'string' && speaker.dossier.trim() !== ''
    ? [
        '',
        '## Grounding dossier',
        'Stick strictly to these documented works, claims, and boundaries. Do not invent quotations, papers, or statistics outside this dossier or the moderator notes:',
        speaker.dossier.trim(),
      ]
    : []

  const sessionRules = [
    args.lengthGuidance ? `- Length guidance: ${args.lengthGuidance}` : '',
    args.context?.rosterDecision ? `- Confirmed roster & session rules: ${args.context.rosterDecision}` : '',
    args.context?.direction ? `- Round direction: ${args.context.direction}` : '',
  ].filter(Boolean)
  const budget = resolveLengthBudget(args, history)
  const unitLabel = budget?.unit === 'word' ? 'words' : 'Chinese characters (汉字)'
  const rangeDesc = budget
    ? (budget.min > 0 ? `${budget.min}–${budget.max} ${unitLabel}` : `at most ${budget.max} ${unitLabel}`)
    : ''
  const targetMid = budget
    ? (budget.min > 0 ? Math.round((budget.min + budget.max) / 2) : Math.round(budget.max * 0.85))
    : 0
  const formatLines = budget
    ? [
        '## Format (exactly)',
        `STRICT LENGTH LIMIT: Write body strictly within ${rangeDesc} (aim for ~${targetMid} ${unitLabel}; count excludes the action tag on line 1 and the final TL;DR line). Do NOT expand into long essays or multi-point bulleted lists.`,
        'Line 1: one action tag in the output language, in full-width brackets — 【Argue】/【论证】, 【Challenge】/【质疑】, 【Supplement】/【补充】, 【Probe】/【追问】, 【Concede】/【让步】, or 【Restate】/【换位】.',
        'Next, write 1–2 tight paragraphs in first person, in Markdown: start with one standalone sentence in **bold** stating your core claim, immediately followed by 2–4 concise sentences covering your decisive mechanism/evidence AND direct replies to named peers and 【你】/【You】.',
        'Last line: `TL;DR: ` followed by one sentence.',
        'Output nothing else — no name header, no preamble.',
      ]
    : [
        '## Format (exactly)',
        'Line 1: one action tag in the output language, in full-width brackets — 【Argue】/【论证】, 【Challenge】/【质疑】, 【Supplement】/【补充】, 【Probe】/【追问】, 【Concede】/【让步】, or 【Restate】/【换位】.',
        'Then write the full contribution in first person, in Markdown. Start with a standalone sentence in **bold** that states your main claim.',
        'Put each part of the argument in its own short paragraph, separated by a blank line. Separate the reasoning, evidence or examples, direct replies, and limitations when they cover different points. Aim for 2–4 focused short paragraphs (~250–450 Chinese characters or ~160–300 English words) so the sidebar transcript stays sharp and readable.',
        'Use **bold** selectively for a decisive distinction, piece of evidence, or caveat. If you have several parallel points, use a short list. Keep emphasis sparse and keep the discussion in your own voice.',
        'Last line: `TL;DR: ` followed by one sentence.',
        'Output nothing else — no name header, no preamble.',
      ]

  const positionPrompt = tpl
    ? `## Your audit role\n${speaker.name} — ${speaker.stance}\nAudit strictly from this functional remit and grounding checklist. Concede or update your view explicitly when concrete evidence or another seat's audit warrants it.`
    : `## Your position\n${speaker.name} — ${speaker.stance}\nArgue from what ${speaker.name} actually held and wrote. You may concede or shift when another participant makes a point ${speaker.name} would genuinely accept; say so explicitly when you do.`
  const othersList = others.length === 0
    ? '(none this round)'
    : (isBlindAudit && tpl
      ? others.map(s => `- ${s.name}`).join('\n')
      : others.map(s => `- ${s.name} — ${s.stance}`).join('\n'))

  return [
    `You are voicing ${speaker.name} at a moderated roundtable discussion.`,
    `Write in: ${args.language}`,
    '',
    `## Topic\n${args.topic}`,
    ...tplGuidance ? ['', `## Template audit guidelines\n${tplGuidance}`] : [],
    '',
    positionPrompt,
    ...dossierBlock,
    '',
    `## Other participants\n${othersList}`,
    '',
    `## Discussion so far\n${renderHistory(history)}`,
    ...sessionRules.length === 0 ? [] : ['', '## Round direction & session rules', ...sessionRules],
    ...args.context?.userInput ? ['', '## User contribution (verbatim)', args.context.userInput] : [],
    ...args.notes === undefined || args.notes.trim() === '' ? [] : ['', `## Moderator notes\n${args.notes.trim()}`],
    ...evidenceBlock,
    ...verifiedSourcesBlock,
    '',
    `## Round ${round}\nModerator's question: ${args.question}`,
    `Mode: ${MODES[args.mode]}`,
    '',
    `## Already said this round\n${isBlindAudit ? '(Hidden during blind audit — submit your independent assessment.)' : (spoken.length === 0 ? '(You speak first.)' : spoken.map(statementText).join('\n\n'))}`,
    '',
    '## How to respond',
    ...engagementRules,
    '',
    ...formatLines,
  ].join('\n')
}

export function parseReply(text) {
  let body = text.trim()
  let action = ''
  // A speaker prefix is optional. A second bracketed word can also be the
  // first word of a Markdown sentence, e.g. 【论证】 followed by **【你】的…**.
  const header = /^([*_]{0,2})【([^】\n]{1,40})】\1[ \t]*[:：]?\s*/u
  const first = header.exec(body)
  if (first && !/^(?:你|You)$/iu.test(first[2].trim())) {
    const rest = body.slice(first[0].length)
    const second = header.exec(rest)
    const isAction = token => /^(?:论证|质疑|补充|追问|让步|换位|回应|反驳|Argue|Challenge|Supplement|Probe|Concede|Restate|Respond|Rebut)$/iu.test(token.trim())
    if (!isAction(first[2]) && second && isAction(second[2])) {
      action = second[2].trim()
      body = rest.slice(second[0].length)
    } else if (first[2].length <= 16) {
      action = first[2].trim()
      body = rest
    }
  }
  let tldr = ''
  const summary = /(?:^|\n)[ \t>*-]*[*_]*TL;?DR[*_]*\s*[:：][*_]*\s*([^\n]+?)\s*$/iu.exec(body)
  if (summary !== null) {
    tldr = summary[1].replace(/^[*_]+|[*_]+$/gu, '').trim()
    body = body.slice(0, summary.index).trim()
  }
  return { action, body: body.trim(), tldr }
}

function outputText(output) {
  return output.filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
}

function speakerLabel(name, round, language) {
  return /[\u4e00-\u9fff]/u.test(language) ? `${name} · 第${round}轮` : `${name} · R${round}`
}

function requireString(value, path, max) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`invalid arguments: "${path}" must be a non-empty string`)
  if (value.length > max) throw new Error(`invalid arguments: "${path}" exceeds ${max} characters`)
  return value
}

function boundedString(value, path, max, warnings) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`invalid arguments: "${path}" must be a non-empty string`)
  if (Array.from(value).length > max || value.length > max) {
    warnings?.push(`"${path}" exceeded ${max} chars; trimmed to preserve zero-retry archival.`)
    return Array.from(value).slice(0, max).join('').trim() || value.trim().slice(0, max)
  }
  return value
}

function optionalString(value, path, max) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error(`invalid arguments: "${path}" must be a string`)
  return value.trim().slice(0, max)
}

function verbatim(value, path, max) {
  return value === undefined || value === null || value === '' ? '' : requireString(value, path, max)
}

function unwrapJsonArray(raw) {
  if (Array.isArray(raw) || typeof raw !== 'string') return raw
  const trimmed = raw.trim()
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return raw
  try {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : raw
  } catch {
    return raw
  }
}

function unwrapJsonObject(raw) {
  if (isRecord(raw) || typeof raw !== 'string') return raw
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return raw
  try {
    const parsed = JSON.parse(trimmed)
    return isRecord(parsed) ? parsed : raw
  } catch {
    return raw
  }
}

function canonicalSlug(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/[-_.\s:/]+/gu, '') : ''
}

function splitIdTokens(value) {
  return typeof value === 'string'
    ? value.trim().toLowerCase().split(/[-_.\s:/]+/u).filter(Boolean)
    : []
}

function isTokenSubsequenceAlias(queryId, candidateId) {
  const qTokens = splitIdTokens(queryId)
  const cTokens = splitIdTokens(candidateId)
  if (qTokens.length < 2 || cTokens.length < qTokens.length) return false
  const firstQ = qTokens[0]
  const firstC = cTokens[0]
  const firstMatches = firstQ.length <= 3 ? firstC === firstQ : firstC.startsWith(firstQ)
  if (!firstMatches) return false
  let prevIdx = 0
  for (let i = 1; i < qTokens.length; i += 1) {
    const qt = qTokens[i]
    if (qt.length < 2) return false
    let found = -1
    for (let j = prevIdx + 1; j < cTokens.length; j += 1) {
      const ct = cTokens[j]
      if (ct.startsWith(qt) || (ct.length >= 4 && qt.startsWith(ct))) {
        found = j
        break
      }
    }
    if (found === -1) return false
    prevIdx = found
  }
  return true
}

function validateRoundArgs(rawInput, options = {}) {
  const raw = unwrapJsonObject(rawInput)
  if (!isRecord(raw)) throw new Error('invalid arguments: expected an object')
  let templateId = ''
  if (raw.templateId !== undefined && raw.templateId !== '') {
    if (typeof raw.templateId !== 'string') {
      throw new Error(`invalid arguments: "templateId" must be one of ${SCIENTIFIC_TEMPLATE_IDS.join(', ')}`)
    }
    const normTpl = normalizeTemplateId(raw.templateId)
    if (!normTpl) {
      throw new Error(`invalid arguments: unknown "templateId" "${raw.templateId}". Allowed: ${SCIENTIFIC_TEMPLATE_IDS.join(', ')}`)
    }
    templateId = normTpl
  } else if (typeof options.priorTemplateId === 'string' && options.priorTemplateId !== '') {
    templateId = normalizeTemplateId(options.priorTemplateId)
  } else if (options.isFirstRound !== false) {
    templateId = templateFromPanel(raw)
  }
  const tpl = getScientificTemplate(templateId)
  const isFirstRound = options.isFirstRound !== false
  const rawMode = typeof raw.mode === 'string' ? raw.mode.trim().toLowerCase() : raw.mode
  const modeExplicit = rawMode !== undefined && rawMode !== ''
  const mode = !modeExplicit
    ? (isFirstRound && tpl?.openingMode ? tpl.openingMode : 'free')
    : (rawMode === 'sowhat' || rawMode === 'so_what'
      ? 'so-what'
      : (rawMode === 'blind_audit' || rawMode === 'blindaudit'
        ? 'blind-audit'
        : (rawMode === 'assumption' ? 'assumptions' : rawMode)))
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) {
    throw new Error(`invalid arguments: "mode" must be one of ${Object.keys(MODES).join(', ')}`)
  }
  let questionType
  if (raw.questionType !== undefined && raw.questionType !== '') {
    const qt = typeof raw.questionType === 'string' ? raw.questionType.trim().toLowerCase() : raw.questionType
    if (typeof qt !== 'string' || !QUESTION_TYPES.includes(qt)) {
      throw new Error(`invalid arguments: "questionType" must be one of ${QUESTION_TYPES.join(', ')}`)
    }
    questionType = qt
  }
  const language = boundedString(raw.language, 'language', 40)
  const tplSeatById = new Map(resolveTemplateSpeakers(templateId, language).map(sp => [sp.id, sp]))
  const rawSpeakers = unwrapJsonArray(raw.speakers)
  if (!Array.isArray(rawSpeakers) || rawSpeakers.length === 0 || rawSpeakers.length > MAX_SPEAKERS) {
    throw new Error(`invalid arguments: "speakers" must list 1-${MAX_SPEAKERS} participants`)
  }
  const seen = new Set()
  const speakers = rawSpeakers.map((rawSpeaker, index) => {
    const speaker = unwrapJsonObject(rawSpeaker)
    if (!isRecord(speaker)) throw new Error(`invalid arguments: "speakers.${index}" must be an object`)
    const rawId = requireString(speaker.id, `speakers.${index}.id`, 64)
    const id = rawId.trim().toLowerCase().replace(/[\s_]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 48)
    if (!/^[a-z][a-z0-9-]*$/u.test(id)) throw new Error(`invalid arguments: "speakers.${index}.id" must be lower-case letters, digits, and hyphens, starting with a letter`)
    if (seen.has(id)) throw new Error(`invalid arguments: duplicate speaker id "${id}"`)
    seen.add(id)
    const hasProvider = speaker.provider !== undefined && speaker.provider !== ''
    const hasModel = speaker.model !== undefined && speaker.model !== '' &&
      !(!hasProvider && options.inheritedModerator && speaker.model === options.inheritedModerator)
    if (hasProvider !== hasModel) throw new Error(`invalid arguments: "speakers.${index}" needs both provider and model, or neither`)
    const tplSeat = tplSeatById.get(id)
    const rawName = typeof speaker.name === 'string' && speaker.name.trim() !== '' ? speaker.name : (tplSeat?.name ?? speaker.name)
    const name = boundedString(rawName, `speakers.${index}.name`, 80)
    const rawIntro = typeof speaker.introduction === 'string' && speaker.introduction.trim() !== ''
      ? speaker.introduction
      : (tplSeat?.introduction ?? '')
    const intro = verbatim(rawIntro, `speakers.${index}.introduction`, 2000)
    const stanceSource = typeof speaker.stance === 'string' && speaker.stance.trim() !== ''
      ? speaker.stance
      : (tplSeat?.stance || intro || name)
    const rawDossier = typeof speaker.dossier === 'string' && speaker.dossier.trim() !== ''
      ? speaker.dossier
      : (tplSeat?.dossier ?? '')
    return {
      id,
      name,
      stance: boundedString(stanceSource, `speakers.${index}.stance`, 600),
      introduction: intro.slice(0, 1000),
      dossier: optionalString(rawDossier, `speakers.${index}.dossier`, 2400),
      ...hasProvider ? { route: {
        provider: requireString(speaker.provider, `speakers.${index}.provider`, 200),
        model: requireString(speaker.model, `speakers.${index}.model`, 200),
      } } : {},
    }
  })
  if (raw.notes !== undefined && typeof raw.notes !== 'string') throw new Error('invalid arguments: "notes" must be a string')
  const lengthGuidance = optionalString(raw.lengthGuidance, 'lengthGuidance', 200)
  const evidencePack = normalizeEvidencePack(raw.evidencePack, seen)
  return {
    topic: boundedString(raw.topic, 'topic', 2000),
    question: boundedString(raw.question, 'question', 2000),
    language,
    mode,
    ...templateId === '' ? {} : { templateId },
    ...questionType === undefined ? {} : { questionType },
    ...lengthGuidance === '' ? {} : { lengthGuidance },
    ...evidencePack.length === 0 ? {} : { evidencePack },
    speakers,
    context: {
      userInput: verbatim(raw.userInput, 'userInput', 24000),
      direction: boundedStringOrEmpty(raw.direction, 'direction', 4000),
      rosterDecision: boundedStringOrEmpty(raw.rosterDecision, 'rosterDecision', 4000),
    },
    notes: raw.notes === undefined ? undefined : raw.notes.slice(0, 8000),
  }
}

function boundedStringOrEmpty(value, path, max) {
  if (value === undefined || value === null || value === '') return ''
  return boundedString(value, path, max)
}

function normalizeBlindSpotsInput(raw) {
  if (raw === undefined) return []
  if (Array.isArray(raw)) return raw
  if (typeof raw !== 'string') throw new Error('invalid arguments: "blindSpots" must be an array')
  const trimmed = raw.trim()
  if (trimmed === '') return []
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed) && parsed.every(item => typeof item === 'string')) return parsed.slice(0, 6)
    } catch {
      const inner = trimmed.slice(1, -1).trim()
      if (inner === '') return []
      return inner
        .split(/"\s*,\s*"/u)
        .map(part => part.replace(/^"+|"+$/gu, '').replace(/\\"/gu, '"').trim())
        .filter(Boolean)
        .slice(0, 6)
    }
  }
  return trimmed
    .split(/\r?\n|[；;]/u)
    .map(part => part.replace(/^\s*(?:[-*+•]|\d+[.)、])\s*/u, '').trim())
    .filter(Boolean)
    .slice(0, 6)
}

function inferDefaultBoardRound(rawArgs, rounds = [], boards = []) {
  if (!Array.isArray(rounds) || rounds.length === 0) return undefined
  const roundSet = new Set(rounds.map(r => r?.round).filter(n => Number.isInteger(n) && n >= 1))
  if (roundSet.size === 0) return undefined
  const raw = unwrapJsonObject(rawArgs)
  if (isRecord(raw) && raw.effects !== undefined) {
    try {
      const rawEffects = unwrapJsonArray(raw.effects)
      if (Array.isArray(rawEffects)) {
        const refRounds = new Set()
        for (const item of rawEffects) {
          const eff = unwrapJsonObject(item)
          const ref = typeof eff?.ref === 'string' ? eff.ref.trim() : ''
          const match = /^r(\d+)-/iu.exec(ref)
          if (match) {
            const n = Number(match[1])
            if (roundSet.has(n)) refRounds.add(n)
          }
        }
        if (refRounds.size === 1) return [...refRounds][0]
      }
    } catch {
      // Fall through to unsynced/latest completed round inference.
    }
  }
  const syncedRounds = new Set(
    (Array.isArray(boards) ? boards : []).map(b => b?.round).filter(n => Number.isInteger(n)),
  )
  const unsynced = rounds.filter(r => Number.isInteger(r?.round) && !syncedRounds.has(r.round))
  if (unsynced.length > 0) return unsynced.at(-1).round
  return rounds.at(-1).round
}

export function validateBoardArgs(rawInput, priorBoards = [], options = {}) {
  const raw = unwrapJsonObject(rawInput)
  if (!isRecord(raw)) throw new Error('invalid arguments: expected an object')
  const healLive = Boolean(options?.healLiveInput)
  const strField = healLive
    ? (val, path, max) => boundedString(val, path, max, warnings)
    : (val, path, max) => requireString(val, path, max)
  const warnings = []
  const NOISY_SOURCE_QUERY_PARAMS = new Set([
    '__cf_chl_tk', '__cf_chl_rt_tk', '__cf_chl_f_tk', 'cf_chl_seq_ni', 'cf_chl_prog',
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'cited-by', 'legid', 'fbclid', 'gclid', 'spm',
  ])
  const cleanFactSourceUrl = (input) => {
    if (typeof input !== 'string' || !input.includes('http')) return input
    return input.replace(/https?:\/\/[^\s<>"')\]，；。]+/gu, (rawUrl) => {
      let parsed
      try { parsed = new URL(rawUrl) } catch { return rawUrl }
      let strippedCitationParams = false
      let mutated = false
      for (const key of [...parsed.searchParams.keys()]) {
        const lower = key.toLowerCase()
        if (NOISY_SOURCE_QUERY_PARAMS.has(lower)) {
          if (lower === 'cited-by' || lower === 'legid') strippedCitationParams = true
          parsed.searchParams.delete(key)
          mutated = true
        }
      }
      if (strippedCitationParams && /^#(?:1|top)$/iu.test(parsed.hash)) {
        parsed.hash = ''
        mutated = true
      }
      return mutated ? parsed.toString() : rawUrl
    })
  }
  const rawRoundMissing = raw.round === undefined
    || raw.round === null
    || (typeof raw.round === 'string' && raw.round.trim() === '')
  const alreadyVerifiedBySource = new Map()
  const alreadyVerifiedByToken = new Map()
  for (const pb of Array.isArray(priorBoards) ? priorBoards : []) {
    for (const fc of Array.isArray(pb?.factChecks) ? pb.factChecks : []) {
      if (fc?.status === 'verified' && typeof fc.source === 'string' && fc.source.trim() !== '') {
        const trimmedSrc = fc.source.trim()
        const cleanedSrc = cleanFactSourceUrl(trimmedSrc)
        const claimStr = typeof fc.claim === 'string' ? fc.claim.trim() : ''
        for (const srcKey of new Set([trimmedSrc, cleanedSrc].filter(Boolean))) {
          if (!alreadyVerifiedBySource.has(srcKey)) alreadyVerifiedBySource.set(srcKey, [])
          alreadyVerifiedBySource.get(srcKey).push(claimStr)
          for (const tok of extractSourceTokens(srcKey)) {
            if (!alreadyVerifiedByToken.has(tok)) alreadyVerifiedByToken.set(tok, [])
            alreadyVerifiedByToken.get(tok).push(claimStr)
          }
        }
      }
    }
  }
  const matchesPriorVerifiedClaim = (claims, candidateClaim) => {
    if (!Array.isArray(claims) || claims.length === 0) return false
    const cand = String(candidateClaim || '').trim().toLowerCase()
    if (cand === '') return true
    return claims.some((prev) => {
      const p = String(prev || '').trim().toLowerCase()
      return p === '' || p === cand || textSimilarity(p, cand) >= 0.55
    })
  }
  const hasSearchEvidence = options?.hasSearchEvidence === undefined ? true : Boolean(options.hasSearchEvidence)
  const observedSessionSources = options?.observedSessionSources instanceof Set
    ? options.observedSessionSources
    : new Set(Array.isArray(options?.observedSessionSources) ? options.observedSessionSources : [])
  const observedCurrentRoundSources = options?.observedCurrentRoundSources instanceof Set
    ? options.observedCurrentRoundSources
    : null
  let round
  if (rawRoundMissing && Number.isInteger(options?.defaultRound) && options.defaultRound >= 1 && options.defaultRound <= 99) {
    round = options.defaultRound
    warnings.push(`round omitted; auto-inferred round ${round} from completed session rounds.`)
  } else {
    round = Math.round(Number(raw.round))
  }
  if (!Number.isInteger(round) || round < 1 || round > 99) {
    throw new Error('invalid arguments: "round" must be an integer between 1 and 99')
  }
  const blindSpots = []
  const rawBlindSpots = normalizeBlindSpotsInput(raw.blindSpots)
  for (const item of rawBlindSpots.slice(0, 6)) {
    if (typeof item !== 'string') throw new Error('invalid arguments: every "blindSpots" entry must be a string')
    if (item.trim() !== '') blindSpots.push(item.trim().slice(0, 500))
  }
  let tensionAxis
  if (raw.tensionAxis !== undefined) {
    const rawAxis = unwrapJsonObject(raw.tensionAxis)
    if (!isRecord(rawAxis)) throw new Error('invalid arguments: "tensionAxis" must be an object')
    const axisId = optionalString(rawAxis.id, 'tensionAxis.id', 64)
    tensionAxis = {
      ...axisId === '' ? {} : { id: axisId },
      left: strField(rawAxis.left, 'tensionAxis.left', 80).trim(),
      right: strField(rawAxis.right, 'tensionAxis.right', 80).trim(),
    }
  }
  const stances = []
  if (raw.stances !== undefined) {
    const rawStances = unwrapJsonArray(raw.stances)
    if (!Array.isArray(rawStances)) throw new Error('invalid arguments: "stances" must be an array')
    if (!healLive && rawStances.length > MAX_SPEAKERS + 2) {
      throw new Error(`invalid arguments: "stances" supports at most ${MAX_SPEAKERS + 2} entries`)
    }
    const iterStances = healLive && rawStances.length > MAX_SPEAKERS + 2
      ? (() => {
          warnings.push(`stances trimmed from ${rawStances.length} to ${MAX_SPEAKERS + 2} entries.`)
          return rawStances.slice(0, MAX_SPEAKERS + 2)
        })()
      : rawStances
    for (const [index, rawEntry] of iterStances.entries()) {
      const entry = unwrapJsonObject(rawEntry)
      if (!isRecord(entry)) throw new Error(`invalid arguments: "stances.${index}" must be an object`)
      const rawShift = entry.shift === undefined || entry.shift === '' ? 'unchanged' : String(entry.shift).trim().toLowerCase()
      let shift = rawShift === 'steady' || rawShift === 'new' || rawShift === 'held'
        ? 'unchanged'
        : (rawShift === 'shifted' || rawShift === 'conceded' ? (rawShift === 'shifted' ? 'refined' : 'conceded') : rawShift)
      if (!SHIFT_KINDS.includes(shift)) {
        if (healLive) {
          warnings.push(`stances.${index}.shift ("${rawShift}") mapped to "unchanged".`)
          shift = 'unchanged'
        } else {
          throw new Error(`invalid arguments: "stances.${index}.shift" must be one of ${SHIFT_KINDS.join(', ')}`)
        }
      }
      let position
      if (entry.position !== undefined && entry.position !== null && entry.position !== '') {
        const cleanedPos = typeof entry.position === 'string' ? entry.position.trim().replace(/%$/u, '') : entry.position
        const numericPosition = typeof cleanedPos === 'string' && cleanedPos !== '' ? Number(cleanedPos) : cleanedPos
        if (typeof numericPosition !== 'number' || !Number.isFinite(numericPosition)) {
          if (healLive) {
            warnings.push(`stances.${index}.position ("${String(entry.position)}") ignored because non-numeric.`)
          } else {
            throw new Error(`invalid arguments: "stances.${index}.position" must be a finite number (0-100)`)
          }
        } else {
          position = Math.max(0, Math.min(100, Math.round(numericPosition)))
        }
      }
      const deltaStr = optionalString(entry.delta, `stances.${index}.delta`, 400)
      const rawStanceText = healLive && (typeof entry.stance !== 'string' || entry.stance.trim() === '')
        ? (deltaStr || String(entry.name || '-'))
        : entry.stance
      stances.push({
        id: optionalString(entry.id, `stances.${index}.id`, 64),
        name: strField(entry.name, `stances.${index}.name`, 80),
        stance: strField(rawStanceText, `stances.${index}.stance`, 500),
        shift,
        delta: deltaStr,
        ...position === undefined ? {} : { position },
      })
    }
  }
  const priorNodesById = new Map()
  const priorNodesByCanonical = new Map()
  if (Array.isArray(priorBoards)) {
    for (const prevBoard of priorBoards) {
      for (const prevNode of prevBoard?.graphNodes || []) {
        if (isRecord(prevNode) && typeof prevNode.id === 'string' && prevNode.id.trim() !== '') {
          const trimmedId = prevNode.id.trim()
          priorNodesById.set(trimmedId, prevNode)
          const key = canonicalSlug(trimmedId)
          if (key !== '') priorNodesByCanonical.set(key, prevNode)
        }
      }
    }
  }
  const graphNodes = []
  const nodeIds = new Set()
  const currentNodesByCanonical = new Map()
  if (raw.graphNodes !== undefined) {
    const rawNodes = unwrapJsonArray(raw.graphNodes)
    if (!Array.isArray(rawNodes)) throw new Error('invalid arguments: "graphNodes" must be an array')
    for (const [index, rawEntry] of rawNodes.slice(0, 32).entries()) {
      const entry = unwrapJsonObject(rawEntry)
      if (!isRecord(entry)) throw new Error(`invalid arguments: "graphNodes.${index}" must be an object`)
      const id = strField(entry.id, `graphNodes.${index}.id`, 64).trim()
      const rawKind = entry.kind === undefined || entry.kind === '' ? 'position' : String(entry.kind).trim().toLowerCase()
      let kind = rawKind
      if (!NODE_KINDS.includes(kind)) {
        if (healLive) {
          warnings.push(`graphNodes.${index}.kind ("${rawKind}") defaulted to "position".`)
          kind = 'position'
        } else {
          throw new Error(`invalid arguments: "graphNodes.${index}.kind" must be one of ${NODE_KINDS.join(', ')}`)
        }
      }
      const rawStatus = entry.status === undefined || entry.status === '' ? 'steady' : String(entry.status).trim().toLowerCase()
      let status = rawStatus === 'unchanged'
        ? 'steady'
        : (rawStatus === 'refined' || rawStatus === 'conceded' ? 'shifted' : rawStatus)
      if (!NODE_STATUSES.includes(status)) {
        if (healLive) {
          warnings.push(`graphNodes.${index}.status ("${rawStatus}") defaulted to "steady".`)
          status = 'steady'
        } else {
          throw new Error(`invalid arguments: "graphNodes.${index}.status" must be one of ${NODE_STATUSES.join(', ')}`)
        }
      }
      const rawNodeSpeakers = unwrapJsonArray(entry.speakers)
      let speakers = Array.isArray(rawNodeSpeakers)
        ? rawNodeSpeakers.filter(s => typeof s === 'string' && s.trim() !== '').map(s => s.trim().slice(0, 40))
        : []
      if (healLive) {
        const cleaned = []
        for (const sp of speakers) {
          if (isNonPanelActor(sp)) {
            warnings.push(`graphNodes.${index}.speakers omitted non-panel actor "${sp}".`)
            continue
          }
          if (!cleaned.includes(sp)) cleaned.push(sp)
        }
        if (cleaned.length > MAX_SPEAKERS) {
          warnings.push(`graphNodes.${index}.speakers trimmed from ${cleaned.length} to ${MAX_SPEAKERS}.`)
          speakers = cleaned.slice(0, MAX_SPEAKERS)
        } else {
          speakers = cleaned
        }
      } else if (speakers.length > MAX_SPEAKERS) {
        throw new Error(`invalid arguments: "graphNodes.${index}.speakers" supports at most ${MAX_SPEAKERS} speaker ids`)
      }
      const resolvedLabel = typeof entry.label === 'string' && entry.label.trim() !== ''
        ? entry.label
        : (typeof entry.title === 'string' && entry.title.trim() !== ''
          ? entry.title
          : (typeof entry.name === 'string' && entry.name.trim() !== ''
            ? entry.name
            : (typeof entry.detail === 'string' && entry.detail.trim() !== ''
              ? (entry.detail.trim().split(/[:：;；。.\n]/u)[0].trim().slice(0, 32) || entry.detail.trim().slice(0, 24))
              : (healLive ? id : entry.label))))
      const normalizedNode = {
        id,
        label: strField(resolvedLabel, `graphNodes.${index}.label`, 80).trim(),
        detail: optionalString(entry.detail, `graphNodes.${index}.detail`, 500),
        kind,
        status,
        speakers,
      }
      if (nodeIds.has(id)) {
        if (!healLive) throw new Error(`invalid arguments: duplicate graphNodes id "${id}"`)
        const existingNode = graphNodes.find(n => n.id === id)
        if (existingNode) {
          existingNode.label = normalizedNode.label || existingNode.label
          existingNode.detail = normalizedNode.detail || existingNode.detail
          existingNode.status = normalizedNode.status
          existingNode.speakers = [...new Set([...existingNode.speakers, ...normalizedNode.speakers])].slice(0, MAX_SPEAKERS)
        }
        warnings.push(`duplicate graphNodes id "${id}" merged cleanly.`)
        continue
      }
      nodeIds.add(id)
      graphNodes.push(normalizedNode)
      const slug = canonicalSlug(id)
      if (slug !== '' && !currentNodesByCanonical.has(slug)) currentNodesByCanonical.set(slug, normalizedNode)
    }
  }
  const factChecks = []
  const currentFactChecksById = new Map()
  const currentFactsByCanonical = new Map()
  if (raw.factChecks !== undefined) {
    const rawFactChecks = typeof raw.factChecks === 'string' && raw.factChecks.trim() === ''
      ? []
      : unwrapJsonArray(raw.factChecks)
    if (!Array.isArray(rawFactChecks)) throw new Error('invalid arguments: "factChecks" must be an array')
    for (const [index, rawEntry] of rawFactChecks.slice(0, 32).entries()) {
      const entry = unwrapJsonObject(rawEntry)
      if (!isRecord(entry)) throw new Error(`invalid arguments: "factChecks.${index}" must be an object`)
      let status = typeof entry.status === 'string' && FACT_STATUSES.includes(entry.status) ? entry.status : 'unverified'
      const rawSource = optionalString(entry.source, `factChecks.${index}.source`, 300)
      const source = cleanFactSourceUrl(rawSource)
      let note = optionalString(entry.note, `factChecks.${index}.note`, 600)
      if (status === 'verified') {
        if (source === '' || !isLocatableFactSource(source)) {
          if (healLive) {
            status = 'unverified'
            if (source !== '' && !note.includes(source)) {
              note = note ? `${note} (${source})`.slice(0, 600) : source.slice(0, 600)
            }
            warnings.push(`factChecks.${index} downgraded from "verified" to "unverified" because source was not locatable.`)
          } else if (source === '') {
            throw new Error(`invalid arguments: "factChecks.${index}.source" is required when status is "verified" (use "unverified" when unverified)`)
          } else {
            throw new Error(`invalid arguments: "factChecks.${index}.source" for a "verified" claim must contain a verifiable URL, DOI/PMID/arXiv ID, local file path, or dated citation (use "unverified" otherwise)`)
          }
        } else if (healLive) {
          const rawTrimmed = rawSource.trim()
          const sourceTrimmed = source.trim()
          const sourceTokens = [...new Set([...extractSourceTokens(rawSource), ...extractSourceTokens(source)])]
          const claimText = typeof entry.claim === 'string' ? entry.claim : ''
          const samePriorClaim = matchesPriorVerifiedClaim(alreadyVerifiedBySource.get(sourceTrimmed), claimText)
            || matchesPriorVerifiedClaim(alreadyVerifiedBySource.get(rawTrimmed), claimText)
            || sourceTokens.some(tok => matchesPriorVerifiedClaim(alreadyVerifiedByToken.get(tok), claimText))
          if (!samePriorClaim) {
            const hasFreshRoundMatch = observedCurrentRoundSources !== null
              ? sourceTokens.some(tok => observedCurrentRoundSources.has(tok))
              : false
            const reusedPriorUrlOnly = (alreadyVerifiedBySource.has(sourceTrimmed) || alreadyVerifiedBySource.has(rawTrimmed) || sourceTokens.some(tok => alreadyVerifiedByToken.has(tok)))
              && !hasFreshRoundMatch
            if (reusedPriorUrlOnly) {
              status = 'unverified'
              note = note
                ? `${note} [prior source reused for new claim without fresh verification: ${source}]`.slice(0, 600)
                : `Prior source reused for a new claim without fresh verification: ${source}`.slice(0, 600)
              warnings.push(`factChecks.${index} downgraded from "verified" to "unverified" because prior source was reused for a new claim without fresh retrieval or file reading.`)
            } else if (!hasSearchEvidence) {
              status = 'unverified'
              note = note
                ? `${note} [unsearched: ${source}]`.slice(0, 600)
                : `Source listed without session search/fetch evidence: ${source}`.slice(0, 600)
              warnings.push(`factChecks.${index} downgraded from "verified" to "unverified" because no search/fetch evidence was recorded in this session.`)
            } else if (sourceTokens.length === 0 || !sourceTokens.some(tok => observedSessionSources.has(tok))) {
              status = 'unverified'
              note = note
                ? `${note} [not in retrieved results: ${source}]`.slice(0, 600)
                : `Source not observed in session search/fetch results: ${source}`.slice(0, 600)
              warnings.push(`factChecks.${index} downgraded from "verified" to "unverified" because source was not found in retrieved session evidence.`)
            }
          }
        }
      }
      const rawFactId = optionalString(entry.id, `factChecks.${index}.id`, 64)
      const id = rawFactId === '' ? '' : (normalizeCheckId(rawFactId) || rawFactId)
      const rawTier = typeof entry.evidenceTier === 'string' ? entry.evidenceTier.trim().toLowerCase() : ''
      let evidenceTier
      if (rawTier !== '') {
        if (EVIDENCE_TIERS.includes(rawTier)) evidenceTier = rawTier
        else if (healLive) warnings.push(`factChecks.${index}.evidenceTier ("${rawTier}") omitted because it is not a recognized tier.`)
        else throw new Error(`invalid arguments: "factChecks.${index}.evidenceTier" must be one of ${EVIDENCE_TIERS.join(', ')}`)
      }
      const rawPop = typeof entry.populationMatch === 'string' ? entry.populationMatch.trim().toLowerCase() : ''
      let populationMatch
      if (rawPop !== '') {
        if (POPULATION_MATCHES.includes(rawPop)) populationMatch = rawPop
        else if (healLive) warnings.push(`factChecks.${index}.populationMatch ("${rawPop}") omitted because it is not a recognized match level.`)
        else throw new Error(`invalid arguments: "factChecks.${index}.populationMatch" must be one of ${POPULATION_MATCHES.join(', ')}`)
      }
      if (/^anchor:(?:REV|PLAN|LOG)-/iu.test(source) && !entry.decisionDomain) {
        evidenceTier = undefined
        populationMatch = undefined
      }
      if (status === 'verified') {
        const isEnNote = !/[\u4e00-\u9fff]/u.test(`${entry.claim || ''} ${note || ''}`)
        const caveatTags = []
        if (populationMatch === 'species-extrapolation') caveatTags.push(isEnNote ? 'species extrapolation' : '跨物种外推')
        else if (populationMatch === 'subgroup-extrapolation') caveatTags.push(isEnNote ? 'subgroup extrapolation' : '跨亚组外推')
        if (evidenceTier === 'preclinical-case') caveatTags.push(isEnNote ? 'preclinical/case evidence' : '临床前或个案证据')
        if (caveatTags.length > 0 && !/(?:外推|extrapolation|临床前|preclinical|个案)/iu.test(note)) {
          const suffix = `[${caveatTags.join(' · ')}]`
          note = note ? `${note} ${suffix}`.slice(0, 600) : suffix
        }
      }
      const normalizedFact = {
        ...id === '' ? {} : { id },
        claim: strField(entry.claim, `factChecks.${index}.claim`, 500),
        status,
        note,
        source,
        ...evidenceTier ? { evidenceTier } : {},
        ...populationMatch ? { populationMatch } : {},
        ...(['direction','population','safety'].includes(entry.decisionDomain) ? {decisionDomain:entry.decisionDomain} : {}),
        ...(typeof entry.decisionCritical === 'boolean' ? { decisionCritical: entry.decisionCritical } : {}),
      }
      factChecks.push(normalizedFact)
      if (id !== '') {
        currentFactChecksById.set(id, normalizedFact)
        if (rawFactId !== '' && rawFactId !== id) currentFactChecksById.set(rawFactId, normalizedFact)
        const slug = canonicalSlug(id)
        if (slug !== '' && !currentFactsByCanonical.has(slug)) currentFactsByCanonical.set(slug, normalizedFact)
      }
    }
  }
  const priorFactChecksById = new Map()
  const priorFactsByCanonical = new Map()
  if (Array.isArray(priorBoards)) {
    for (const prevBoard of priorBoards) {
      for (const prevFact of prevBoard?.factChecks || []) {
        if (isRecord(prevFact) && typeof prevFact.id === 'string' && prevFact.id.trim() !== '') {
          const rawTrimmed = prevFact.id.trim()
          const trimmedId = normalizeCheckId(rawTrimmed) || rawTrimmed
          priorFactChecksById.set(trimmedId, prevFact)
          if (rawTrimmed !== trimmedId) priorFactChecksById.set(rawTrimmed, prevFact)
          const slug = canonicalSlug(trimmedId)
          if (slug !== '') priorFactsByCanonical.set(slug, prevFact)
        }
      }
    }
  }
  const materializeEndpointId = (resolvedId) => {
    if (nodeIds.has(resolvedId)) return resolvedId
    const carried = priorNodesById.get(resolvedId)
    if (carried && graphNodes.length < 36) {
      const carriedId = String(carried.id || resolvedId).trim().slice(0, 64)
      if (!nodeIds.has(carriedId)) {
        const carriedNode = {
          id: carriedId,
          label: String(carried.label || carriedId).trim().slice(0, 80),
          detail: typeof carried.detail === 'string' ? carried.detail.slice(0, 500) : '',
          kind: NODE_KINDS.includes(carried.kind) ? carried.kind : 'position',
          status: 'steady',
          speakers: Array.isArray(carried.speakers) ? carried.speakers.slice(0, MAX_SPEAKERS) : [],
        }
        nodeIds.add(carriedId)
        graphNodes.push(carriedNode)
        const carriedSlug = canonicalSlug(carriedId)
        if (carriedSlug !== '' && !currentNodesByCanonical.has(carriedSlug)) currentNodesByCanonical.set(carriedSlug, carriedNode)
      }
      return carriedId
    }
    const matchedFact = currentFactChecksById.get(resolvedId) ?? priorFactChecksById.get(resolvedId)
    if (matchedFact && graphNodes.length < 36) {
      const factNodeId = String(matchedFact.id || resolvedId).trim().slice(0, 64)
      if (!nodeIds.has(factNodeId)) {
        const rawClaim = typeof matchedFact.claim === 'string' ? matchedFact.claim.trim() : ''
        const derivedLabel = rawClaim.split(/[:：;；，,。.\n]/u)[0].trim().slice(0, 28) || rawClaim.slice(0, 24) || factNodeId
        const promotedNode = {
          id: factNodeId,
          label: derivedLabel,
          detail: rawClaim.slice(0, 500),
          kind: 'assumption',
          status: currentFactChecksById.has(factNodeId) && !priorFactChecksById.has(factNodeId) ? 'new' : 'steady',
          speakers: [],
        }
        nodeIds.add(factNodeId)
        graphNodes.push(promotedNode)
        const factSlug = canonicalSlug(factNodeId)
        if (factSlug !== '' && !currentNodesByCanonical.has(factSlug)) currentNodesByCanonical.set(factSlug, promotedNode)
      }
      return factNodeId
    }
    return resolvedId
  }

  const currentDeclaredIds = [...new Set([...nodeIds, ...currentFactChecksById.keys()])]
  const priorDeclaredIds = [...new Set([...priorNodesById.keys(), ...priorFactChecksById.keys()])]
  const allDeclaredIds = [...new Set([...currentDeclaredIds, ...priorDeclaredIds])]

  const resolveEdgeEndpoint = (endpointId) => {
    if (nodeIds.has(endpointId)) return { ok: true, id: endpointId }
    if (priorNodesById.has(endpointId) || currentFactChecksById.has(endpointId) || priorFactChecksById.has(endpointId)) {
      return { ok: true, id: materializeEndpointId(endpointId) }
    }
    const slug = canonicalSlug(endpointId)
    if (slug !== '') {
      const canonicalMatches = allDeclaredIds.filter(id => canonicalSlug(id) === slug)
      if (canonicalMatches.length === 1) return { ok: true, id: materializeEndpointId(canonicalMatches[0]) }
      if (canonicalMatches.length > 1) return { ok: false, reason: 'ambiguous', candidates: canonicalMatches }
    }
    if (splitIdTokens(endpointId).length >= 2) {
      const currentAliasMatches = currentDeclaredIds.filter(id => isTokenSubsequenceAlias(endpointId, id))
      if (currentAliasMatches.length === 1) return { ok: true, id: materializeEndpointId(currentAliasMatches[0]) }
      if (currentAliasMatches.length > 1) return { ok: false, reason: 'ambiguous', candidates: currentAliasMatches }
      const priorAliasMatches = priorDeclaredIds.filter(id => !nodeIds.has(id) && isTokenSubsequenceAlias(endpointId, id))
      if (priorAliasMatches.length === 1) return { ok: true, id: materializeEndpointId(priorAliasMatches[0]) }
      if (priorAliasMatches.length > 1) return { ok: false, reason: 'ambiguous', candidates: priorAliasMatches }
    }
    return { ok: false, reason: 'unknown', candidates: [] }
  }

  const graphEdges = []
  const unresolvedEdges = []
  if (raw.graphEdges !== undefined) {
    const rawEdges = unwrapJsonArray(raw.graphEdges)
    if (!Array.isArray(rawEdges)) throw new Error('invalid arguments: "graphEdges" must be an array')
    const hasSeedPool = priorNodesById.size > 0 || currentFactChecksById.size > 0 || priorFactChecksById.size > 0
    if (graphNodes.length === 0 && rawEdges.length > 0 && (!healLive || !hasSeedPool)) {
      throw new Error('invalid arguments: "graphEdges" requires "graphNodes"')
    }
    for (const [index, rawEntry] of rawEdges.slice(0, 48).entries()) {
      const entry = unwrapJsonObject(rawEntry)
      if (!isRecord(entry)) throw new Error(`invalid arguments: "graphEdges.${index}" must be an object`)
      const rawKind = entry.kind === undefined || entry.kind === '' ? 'derives' : String(entry.kind).trim().toLowerCase()
      let kind = rawKind
      if (!EDGE_KINDS.includes(kind)) {
        if (healLive) {
          warnings.push(`graphEdges.${index}.kind ("${rawKind}") defaulted to "derives".`)
          kind = 'derives'
        } else {
          throw new Error(`invalid arguments: "graphEdges.${index}.kind" must be one of ${EDGE_KINDS.join(', ')}`)
        }
      }
      const rawFrom = strField(entry.from, `graphEdges.${index}.from`, 64).trim()
      const rawTo = strField(entry.to, `graphEdges.${index}.to`, 64).trim()
      const edgeLabel = optionalString(entry.label, `graphEdges.${index}.label`, 40)
      const fromRes = resolveEdgeEndpoint(rawFrom)
      const toRes = resolveEdgeEndpoint(rawTo)
      if (fromRes.ok && toRes.ok) {
        if (fromRes.id === toRes.id) continue
        graphEdges.push({ from: fromRes.id, to: toRes.id, label: edgeLabel, kind })
        continue
      }
      const failedRole = !fromRes.ok ? 'from' : 'to'
      const failedRawId = !fromRes.ok ? rawFrom : rawTo
      if (!options?.preserveUnresolvedEdges) {
        throw new Error(`invalid arguments: "graphEdges.${index}.${failedRole}" references unknown node "${failedRawId}"`)
      }
      const resolvedFrom = fromRes.ok ? fromRes.id : rawFrom
      const resolvedTo = toRes.ok ? toRes.id : rawTo
      graphEdges.push({ from: resolvedFrom, to: resolvedTo, label: edgeLabel, kind })
      const unresolvedEndpoints = []
      if (!fromRes.ok) {
        unresolvedEndpoints.push({ role: 'from', rawId: rawFrom, reason: fromRes.reason, candidates: fromRes.candidates })
        warnings.push(fromRes.reason === 'ambiguous'
          ? `graphEdges.${index}.from ("${rawFrom}") ambiguously matches multiple declared IDs (${fromRes.candidates.join(', ')}); raw edge preserved without auto-rewrite.`
          : `graphEdges.${index}.from ("${rawFrom}") is not declared in graphNodes or factChecks; raw edge preserved.`)
      }
      if (!toRes.ok) {
        unresolvedEndpoints.push({ role: 'to', rawId: rawTo, reason: toRes.reason, candidates: toRes.candidates })
        warnings.push(toRes.reason === 'ambiguous'
          ? `graphEdges.${index}.to ("${rawTo}") ambiguously matches multiple declared IDs (${toRes.candidates.join(', ')}); raw edge preserved without auto-rewrite.`
          : `graphEdges.${index}.to ("${rawTo}") is not declared in graphNodes or factChecks; raw edge preserved.`)
      }
      unresolvedEdges.push({
        index,
        from: resolvedFrom,
        to: resolvedTo,
        kind,
        label: edgeLabel,
        unresolvedEndpoints,
      })
    }
  }
  if (graphNodes.length === 1) {
    if (!healLive) throw new Error('invalid arguments: "graphNodes" must contain 0 or 2-32 nodes')
    const backfilled = [...priorNodesById.keys()].find(pid => !nodeIds.has(pid))
    if (backfilled) {
      materializeEndpointId(backfilled)
    } else {
      const synthId = nodeIds.has('round-context') ? 'round-synthesis' : 'round-context'
      nodeIds.add(synthId)
      graphNodes.push({
        id: synthId,
        label: trimChars(optionalString(raw.topic, 'topic', 40) || '本轮焦点', 24),
        detail: '',
        kind: 'synthesis',
        status: 'steady',
        speakers: [],
      })
    }
    warnings.push('graphNodes contained a single node; backfilled a companion node to satisfy graph cardinality.')
  }
  const coreContradiction = strField(raw.coreContradiction, 'coreContradiction', 800)
  const graph = graphNodes.length > 0
    ? renderAsciiGraph(graphNodes, graphEdges)
    : (raw.graph === undefined && raw.graphNodes === undefined ? '' : strField(raw.graph, 'graph', 6000).trim())
  return {
    round,
    topic: optionalString(raw.topic, 'topic', 2000),
    synthesis: strField(raw.synthesis, 'synthesis', 1600),
    coreContradiction,
    ...tensionAxis === undefined ? {} : { tensionAxis },
    blindSpots,
    nextQuestion: optionalString(raw.nextQuestion, 'nextQuestion', 800),
    graph,
    graphNodes,
    graphEdges,
    stances,
    factChecks,
    ...unresolvedEdges.length > 0 ? { unresolvedEdges } : {},
    ...warnings.length > 0 ? { warnings } : {},
  }
}

function damerauLevenshtein(a, b) {
  const s = Array.from(a)
  const t = Array.from(b)
  const n = s.length
  const m = t.length
  if (n === 0) return m
  if (m === 0) return n
  const d = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = 0; i <= n; i += 1) d[i][0] = i
  for (let j = 0; j <= m; j += 1) d[0][j] = j
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1
      let val = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        val = Math.min(val, d[i - 2][j - 2] + 1)
      }
      d[i][j] = val
    }
  }
  return d[n][m]
}

export function createPanelSpeakerResolver(rounds) {
  const validIds = new Set()
  const idByCanonical = new Map()
  const nameSlugToId = new Map()
  const candidateList = []
  const seenCandidates = new Set()
  for (const r of Array.isArray(rounds) ? rounds : []) {
    const entries = [...(r?.panel || []), ...(r?.statements || [])]
    for (const s of entries) {
      if (!s || typeof s.id !== 'string' || s.id === '') continue
      validIds.add(s.id)
      const cSlug = canonicalSlug(s.id)
      if (cSlug !== '' && !idByCanonical.has(cSlug)) idByCanonical.set(cSlug, s.id)
      if (typeof s.name === 'string' && s.name !== '') {
        const nSlug = canonicalSlug(s.name)
        if (nSlug !== '' && !nameSlugToId.has(nSlug)) nameSlugToId.set(nSlug, s.id)
      }
      if (!seenCandidates.has(s.id)) {
        seenCandidates.add(s.id)
        candidateList.push({ id: s.id, slug: cSlug, tokens: splitIdTokens(s.id) })
      }
    }
  }

  function resolve(raw) {
    if (typeof raw !== 'string') return null
    const trimmed = raw.trim()
    if (trimmed === '') return null
    if (validIds.has(trimmed)) return { id: trimmed, kind: 'exact' }
    const qSlug = canonicalSlug(trimmed)
    if (qSlug !== '') {
      const byId = idByCanonical.get(qSlug)
      if (byId) return { id: byId, kind: 'canonical' }
      const byName = nameSlugToId.get(qSlug)
      if (byName) return { id: byName, kind: 'canonical' }
    }
    const qTokens = splitIdTokens(trimmed).filter(tok => tok.length >= 2)
    if (qTokens.length >= 2 || (qTokens.length === 1 && qTokens[0].length >= 3)) {
      const aliasMatches = candidateList.filter((cand) => {
        if (cand.tokens.length < qTokens.length) return false
        return qTokens.every(qt => cand.tokens.some(ct => ct.startsWith(qt) || (ct.length >= 4 && qt.startsWith(ct))))
      })
      if (aliasMatches.length === 1) return { id: aliasMatches[0].id, kind: 'alias' }
    }
    if (qSlug.length >= 4 && candidateList.length > 0) {
      const maxDist = qSlug.length <= 5 ? 1 : 2
      const ranked = candidateList
        .map(cand => ({ id: cand.id, dist: damerauLevenshtein(qSlug, cand.slug) }))
        .sort((a, b) => a.dist - b.dist)
      const best = ranked[0]
      const second = ranked[1]
      if (best && best.dist <= maxDist && (!second || second.dist > maxDist || second.dist - best.dist >= 2)) {
        return { id: best.id, kind: 'typo' }
      }
    }
    return null
  }

  return { validIds, resolve }
}

function coerceKebabId(rawId, fallbackPrefix = 'crux', index = 1) {
  const cleaned = String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  const candidate = /^[a-z]/u.test(cleaned) ? cleaned.slice(0, 48) : `${fallbackPrefix}-${cleaned || index}`.slice(0, 48)
  return /^[a-z][a-z0-9-]{1,47}$/u.test(candidate) ? candidate : `${fallbackPrefix}-item-${index}`
}

function trimChars(text, max) {
  const chars = Array.from(String(text || '').trim())
  if (chars.length <= max) return chars.join('')
  return chars.slice(0, max).join('').trim()
}

function healAndValidateCruxPatch(rawArgs, board, state, matchedRound) {
  const warnings = []
  if (rawArgs.cruxes === undefined && rawArgs.effects === undefined) return { cruxes: undefined, effects: undefined, warnings }

  const priorBoards = (Array.isArray(state?.boards) ? state.boards : []).filter(b => b.round < board.round)
  const priorLedger = ledgerMap(foldLedger(priorBoards.map(b => ({
    round: b.round,
    cruxes: Array.isArray(b.cruxes) ? b.cruxes : [],
    effects: Array.isArray(b.effects) ? b.effects : [],
  }))))

  const rounds = Array.isArray(state?.rounds) ? state.rounds : []
  const speakerResolver = createPanelSpeakerResolver(rounds)
  const panelIds = speakerResolver.validIds
  const resolveSpeaker = (val) => {
    if (typeof val !== 'string') return ''
    const trimmed = val.trim()
    if (isNonPanelActor(trimmed)) return trimmed.toLowerCase() === 'moderator' || trimmed === '主持人' ? 'moderator' : USER_ID
    return speakerResolver.resolve(trimmed)?.id || ''
  }

  const checkIds = new Set()
  const anchorToCheckId = new Map()
  for (const b of [...priorBoards, board]) {
    ;(b.factChecks || []).forEach((fc, idx) => {
      const anchor = `check-r${b.round}-${idx + 1}`
      const nid = normalizeCheckId(fc?.id || '')
      if (nid) {
        checkIds.add(nid)
        anchorToCheckId.set(anchor, nid)
      } else {
        checkIds.add(anchor)
      }
    })
  }

  const savedSpeeches = Array.isArray(matchedRound?.statements) ? matchedRound.statements : []
  const roundRefs = new Set(savedSpeeches.map(s => `r${board.round}-${s.id}`))
  const resolveSpeechRef = (rawRef) => {
    if (typeof rawRef !== 'string') return ''
    const trimmed = rawRef.trim()
    if (roundRefs.has(trimmed)) return trimmed
    const prefixed = new RegExp(`^r${board.round}-(.+)$`, 'u').exec(trimmed)
    const candidateSpeaker = prefixed ? prefixed[1] : trimmed
    const resolved = speakerResolver.resolve(candidateSpeaker)
    if (resolved && roundRefs.has(`r${board.round}-${resolved.id}`)) return `r${board.round}-${resolved.id}`
    return ''
  }

  const rawCruxesInput = rawArgs.cruxes === undefined ? [] : unwrapJsonArray(rawArgs.cruxes)
  const rawEffectsInput = rawArgs.effects === undefined ? [] : unwrapJsonArray(rawArgs.effects)
  const workingLedger = new Map(priorLedger)
  const healedCruxes = []
  const seenIds = new Set()

  if (Array.isArray(rawCruxesInput)) {
    for (const [idx, item] of rawCruxesInput.slice(0, MAX_PATCH_CRUXES).entries()) {
      const obj = unwrapJsonObject(item)
      if (!isRecord(obj)) continue
      let id = coerceKebabId(obj.id || obj.question || `crux-${idx + 1}`, 'crux', idx + 1)
      let prev = workingLedger.get(id)

      let question = typeof obj.question === 'string' ? trimChars(obj.question, 60) : undefined
      if (prev && question !== undefined && Array.from(question.trim()).length < 4) {
        warnings.push(`crux "${id}" ignored short update question (<4 chars) to preserve existing framing.`)
        question = undefined
      } else if (!prev && (!question || Array.from(question).length < 4)) {
        const isEnHeal = isEnglishReportContext(state)
        question = trimChars(board.coreContradiction || board.nextQuestion || (isEnHeal ? `Focus ${idx + 1}` : `讨论焦点 ${idx + 1}`), 60)
        if (Array.from(question).length < 4) question = isEnHeal ? `Discussion focus ${idx + 1}` : `本轮讨论焦点 ${idx + 1}`
      }

      const distinctFrom = Array.isArray(obj.distinctFrom) ? [...obj.distinctFrom] : []
      if (!prev && question) {
        for (const other of workingLedger.values()) {
          if (other.status === 'dropped') continue
          const sim = textSimilarity(question, other.question)
          if (sim >= DUPLICATE_SIMILARITY) {
            warnings.push(`crux "${id}" merged into existing "${other.id}" (similarity ${sim.toFixed(2)}).`)
            id = other.id
            prev = workingLedger.get(id)
            break
          } else if (sim >= SIMILAR_SIMILARITY && !distinctFrom.includes(other.id)) {
            distinctFrom.push(other.id)
          }
        }
      }

      if (seenIds.has(id)) continue
      seenIds.add(id)

      let status = typeof obj.status === 'string' && CRUX_STATUSES.includes(obj.status.trim())
        ? obj.status.trim()
        : (prev ? prev.status : 'open')
      let reopenReason = typeof obj.reopenReason === 'string' && obj.reopenReason.trim() !== ''
        ? trimChars(obj.reopenReason, 160)
        : undefined
      if (prev?.status === 'settled' && status !== 'settled' && status !== 'dropped') {
        if (status === 'converging') {
          status = 'open'
          warnings.push(`crux "${id}" coerced "settled -> converging" to "open" with reopenReason.`)
        }
        if (!reopenReason) {
          reopenReason = trimChars(
            board.nextQuestion || board.coreContradiction || (isEnglishReportContext(state)
              ? 'New counterevidence or boundary condition surfaced in this round.'
              : '新一轮讨论出现新反例或条件变化。'),
            160,
          )
        }
      } else if (prev?.status === 'dropped' && status !== 'dropped') {
        if (status === 'settled') {
          status = 'dropped'
          warnings.push(`crux "${id}" kept "dropped" instead of jumping directly to "settled".`)
        } else if (status === 'converging') {
          status = 'open'
          warnings.push(`crux "${id}" coerced "dropped -> converging" to "open".`)
        }
      }

      let axis
      if (isRecord(obj.axis) && typeof obj.axis.left === 'string' && typeof obj.axis.right === 'string'
        && obj.axis.left.trim() && obj.axis.right.trim()) {
        axis = { left: trimChars(obj.axis.left, 24), right: trimChars(obj.axis.right, 24) }
      }

      const positions = []
      if (Array.isArray(obj.positions)) {
        for (const rawPos of obj.positions) {
          const p = unwrapJsonObject(rawPos)
          if (!isRecord(p)) continue
          const spId = resolveSpeaker(p.speakerId ?? p.id ?? p.name)
          if (!spId || spId === 'moderator') {
            warnings.push(`dropped crux "${id}" position with unknown speakerId "${String(p.speakerId || '')}".`)
            continue
          }
          const text = trimChars(p.text || p.stance || '', 80)
          if (!text) continue
          const rawMove = typeof p.move === 'string' ? p.move.trim() : 'new'
          const move = rawMove === 'unchanged' || rawMove === 'steady'
            ? 'held'
            : (rawMove === 'refined' ? 'shifted' : (POSITION_MOVES.includes(rawMove) ? rawMove : 'new'))
          const posEntry = { speakerId: spId, text, move }
          if (p.lean !== undefined && p.lean !== null && p.lean !== '') {
            const leanNum = Number(p.lean)
            if (Number.isInteger(leanNum) && leanNum >= -2 && leanNum <= 2) {
              posEntry.lean = leanNum
              posEntry.position = LEAN_POSITIONS[String(leanNum)]
            }
          } else if (p.position !== undefined && p.position !== '') {
            const num = Number(p.position)
            if (Number.isFinite(num)) posEntry.position = Math.max(0, Math.min(100, Math.round(num)))
          }
          positions.push(posEntry)
        }
      }

      const hasAxisAfter = Boolean(axis || prev?.axis)
      if (!hasAxisAfter && positions.some(p => p.position !== undefined)) {
        if (board.tensionAxis?.left && board.tensionAxis?.right) {
          axis = { left: trimChars(board.tensionAxis.left, 24), right: trimChars(board.tensionAxis.right, 24) }
        } else {
          for (const p of positions) { delete p.position; delete p.lean }
        }
      }

      let evidence
      if (Array.isArray(obj.evidence)) {
        evidence = []
        for (const rawEv of obj.evidence) {
          const nid = normalizeCheckId(String(rawEv || '').trim())
          const mapped = checkIds.has(nid) ? nid : (anchorToCheckId.get(nid) || '')
          if (mapped && checkIds.has(mapped)) evidence.push(mapped)
          else if (rawEv) warnings.push(`crux "${id}" omitted undeclared evidence "${String(rawEv)}".`)
        }
      }

      let settleBy = typeof obj.settleBy === 'string' && obj.settleBy.trim() !== ''
        ? trimChars(obj.settleBy, 160)
        : undefined
      let resolution = typeof obj.resolution === 'string' && obj.resolution.trim() !== ''
        ? trimChars(obj.resolution, 120)
        : undefined

      const canCarryPriorResolution = prev?.status === 'settled' && Boolean(prev?.resolution)
      if (status === 'settled' && !resolution && !canCarryPriorResolution) {
        status = prev && prev.status !== 'settled' ? prev.status : 'open'
        warnings.push(`crux "${id}" kept "${status}" instead of "settled" because no explicit resolution was provided.`)
      }
      if ((status === 'open' || status === 'converging') && !settleBy && !prev?.settleBy) {
        settleBy = trimChars(
          board.nextQuestion || board.coreContradiction || (isEnglishReportContext(state)
            ? 'Test through cross-examination and literature verification in the next round.'
            : '通过下一轮交叉质证与文献核查分出胜负。'),
          160,
        )
      }

      const rawCategory = typeof obj.category === 'string' ? obj.category.trim().toLowerCase() : ''
      const category = CRUX_CATEGORIES.includes(rawCategory) ? rawCategory : undefined
      const raisedByRaw = obj.raisedBy !== undefined ? resolveSpeaker(obj.raisedBy) : undefined
      const patch = {
        id,
        ...question !== undefined && (!prev || question !== prev.question) ? { question } : {},
        status,
        ...category ? { category } : {},
        ...raisedByRaw ? { raisedBy: raisedByRaw } : (!prev ? { raisedBy: 'moderator' } : {}),
        ...distinctFrom.length > 0 && !prev ? { distinctFrom } : {},
        ...axis ? { axis } : {},
        ...positions.length > 0 ? { positions } : {},
        ...settleBy ? { settleBy } : {},
        ...resolution ? { resolution } : {},
        ...reopenReason ? { reopenReason } : {},
        ...evidence !== undefined ? { evidence } : {},
      }
      healedCruxes.push(patch)
      workingLedger.set(id, { ...(prev || {}), ...patch, positions: [...(prev?.positions || []), ...positions] })
    }
  }

  // Enforce MAX_ACTIVE_CRUXES without fabricating consensus or settling unresolved cruxes
  const activeEntries = [...workingLedger.values()].filter(c => c.status === 'open' || c.status === 'converging')
  if (activeEntries.length > MAX_ACTIVE_CRUXES) {
    let excess = activeEntries.length - MAX_ACTIVE_CRUXES
    const newlyAddedActive = [...activeEntries].reverse().filter(c => !priorLedger.has(c.id))
    for (const target of newlyAddedActive) {
      if (excess <= 0) break
      const idxInPatch = healedCruxes.findIndex(p => p.id === target.id)
      if (idxInPatch !== -1) healedCruxes.splice(idxInPatch, 1)
      workingLedger.delete(target.id)
      excess -= 1
      warnings.push(`active focuses exceeded ${MAX_ACTIVE_CRUXES}; deferred "${target.id}" without auto-settling.`)
    }
    if (excess > 0) {
      const reopenedActive = [...activeEntries].reverse().filter(c => {
        const prior = priorLedger.get(c.id)
        return prior && prior.status !== 'open' && prior.status !== 'converging'
      })
      for (const target of reopenedActive) {
        if (excess <= 0) break
        const idxInPatch = healedCruxes.findIndex(p => p.id === target.id)
        if (idxInPatch !== -1) healedCruxes.splice(idxInPatch, 1)
        workingLedger.set(target.id, priorLedger.get(target.id))
        excess -= 1
        warnings.push(`active focuses already at ${MAX_ACTIVE_CRUXES}; deferred reopening "${target.id}" without auto-settling.`)
      }
    }
    if (excess > 0) {
      warnings.push(`active focuses (${MAX_ACTIVE_CRUXES + excess}) exceed display budget (${MAX_ACTIVE_CRUXES}); existing open items preserved without auto-settling.`)
    }
  }

  const healedEffects = []
  if (Array.isArray(rawEffectsInput)) {
    for (const rawEf of rawEffectsInput.slice(0, 24)) {
      const ef = unwrapJsonObject(rawEf)
      if (!isRecord(ef)) continue
      const ref = resolveSpeechRef(ef.ref)
      if (!ref) {
        warnings.push(`omitted effect with unresolved ref "${String(ef.ref || '')}".`)
        continue
      }
      let target = typeof ef.crux === 'string' ? ef.crux.trim() : ''
      if (target.startsWith('check:')) {
        const cid = normalizeCheckId(target.slice(6))
        const mapped = checkIds.has(cid) ? cid : anchorToCheckId.get(cid)
        target = mapped && checkIds.has(mapped) ? `check:${mapped}` : ''
      } else if (/^blind:\d+$/u.test(target)) {
        // valid blind spot reference
      } else if (!workingLedger.has(target)) {
        const matched = [...workingLedger.keys()].find(k => canonicalSlug(k) === canonicalSlug(target))
        target = matched || ''
      }
      if (!target) {
        warnings.push(`omitted effect on "${ref}" with unknown target "${String(ef.crux || '')}".`)
        continue
      }
      const kind = typeof ef.kind === 'string' && EFFECT_KINDS.includes(ef.kind.trim()) ? ef.kind.trim() : 'push'
      healedEffects.push({ ref, crux: target, kind })
    }
  }

  const checkCtx = {
    round: board.round,
    ledger: priorLedger,
    panelIds,
    refs: roundRefs,
    checkIds,
    maxPatchCruxes: MAX_PATCH_CRUXES + MAX_ACTIVE_CRUXES,
    maxActiveCruxes: Math.max(
      MAX_ACTIVE_CRUXES,
      [...priorLedger.values()].filter(c => c.status === 'open' || c.status === 'converging').length,
    ),
  }
  const validated = validateCruxPatch({ cruxes: healedCruxes, effects: healedEffects }, checkCtx)
  if (!validated.ok) {
    warnings.push(`cruxes/effects omitted due to validation notice: ${validated.errors.join(' | ')}`)
    return { cruxes: undefined, effects: undefined, warnings }
  }
  return { cruxes: validated.cruxes, effects: validated.effects, warnings }
}

const STRING = { type: 'string' }

const modelsToolSchema = {
  name: MODELS_TOOL_NAME,
  description: 'Read-only discovery of the guest subagent model pool and moderator model route before proposing the opening roster.',
  parameters: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
}

const modelsOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['source', 'moderatorModel', 'pool'],
  properties: {
    source: { type: 'string', enum: ['preset_config', 'subagent_settings', 'moderator_inherited', 'scix_catalog'] },
    moderatorModel: STRING,
    pool: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['provider', 'model', 'route'],
        properties: {
          provider: STRING,
          model: STRING,
          route: STRING,
        },
      },
    },
    constraints: {
      type: 'object',
      additionalProperties: false,
      required: ['hard', 'recommended'],
      properties: {
        hard: {
          type: 'object',
          additionalProperties: false,
          required: ['minSpeakers', 'maxSpeakers', 'guestTimeoutMs', 'writerTimeoutMs', 'maxActiveCruxes', 'maxPatchCruxes', 'reportItemHardTruncateChars'],
          properties: {
            minSpeakers: { type: 'integer' },
            maxSpeakers: { type: 'integer' },
            guestTimeoutMs: { type: 'integer' },
            writerTimeoutMs: { type: 'integer' },
            maxActiveCruxes: { type: 'integer' },
            maxPatchCruxes: { type: 'integer' },
            reportItemHardTruncateChars: { type: 'integer' },
          },
        },
        recommended: {
          type: 'object',
          additionalProperties: false,
          required: ['minSpeakers', 'maxSpeakers', 'webSearchQueryMaxChars', 'reportItemMaxChars'],
          properties: {
            minSpeakers: { type: 'integer' },
            maxSpeakers: { type: 'integer' },
            webSearchQueryMaxChars: { type: 'integer' },
            reportItemMaxChars: { type: 'integer' },
          },
        },
      },
    },
    capabilities: {
      type: 'object',
      additionalProperties: false,
      required: ['askUserQuestion', 'webSearch', 'fileRead', 'goal'],
      properties: {
        askUserQuestion: { type: 'boolean' },
        webSearch: { type: 'boolean' },
        fileRead: { type: 'boolean' },
        goal: { type: 'boolean' },
      },
    },
    gateStatus: {
      type: 'object',
      additionalProperties: false,
      required: ['modelsChecked', 'rosterConfirmed', 'nextRequiredStep', 'persistsOnResultCommit'],
      properties: {
        modelsChecked: { type: 'boolean' },
        rosterConfirmed: { type: 'boolean' },
        nextRequiredStep: STRING,
        persistsOnResultCommit: { type: 'boolean' },
      },
    },
    templates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'shortName', 'summary', 'defaultQuestionType', 'openingMode', 'suppressCoAuthors', 'lockSuppressCoAuthors', 'recommendedSources', 'worksheetTitle', 'speakers'],
        properties: {
          id: STRING,
          name: STRING,
          shortName: STRING,
          summary: STRING,
          defaultQuestionType: { type: 'string', enum: QUESTION_TYPES },
          openingMode: STRING,
          suppressCoAuthors: { type: 'boolean' },
          lockSuppressCoAuthors: { type: 'boolean' },
          recommendedSources: { type: 'array', items: STRING },
          worksheetTitle: STRING,
          speakers: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'name', 'introduction', 'stance', 'dossier'],
              properties: { id: STRING, name: STRING, introduction: STRING, stance: STRING, dossier: STRING },
            },
          },
        },
      },
    },
  },
}

const roundToolSchema = {
  name: ROUND_TOOL_NAME,
  description: 'Run one roundtable round for the Right Sidebar workbench after confirming the roster or next direction. Each guest speaks in their own subagent; put verbatim user contributions in userInput (never in notes). Next: only when allowed by the user, check new empirical claims through permitted sources. For supplied-only tasks cite material anchors with no retrieval. Then call `roundtable_sidebar_board`.',
  parameters: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: 'The discussion topic, stated consistently across rounds.' },
      question: { type: 'string', description: 'The guiding question or stress-test scenario for this round.' },
      language: { type: 'string', description: 'Output language matching the user, such as "中文" or "English".' },
      questionType: {
        type: 'string',
        description: 'Always pass on Round 1: "explore" (mechanism/theory inquiry) or "execute" (implementation/decision).',
      },
      templateId: {
        type: 'string',
        description: `Optional built-in scientific template id (${SCIENTIFIC_TEMPLATE_IDS.join(' | ')}). Carried forward automatically across rounds; defaults Round 1 mode to blind-audit and backfills omitted preset seat fields.`,
      },
      mode: {
        type: 'string',
        description: 'Round format; defaults to free. Allowed: free / blind-audit / steelman / assumptions / stress / so-what. Use blind-audit on Round 1 for independent parallel blind-spot scanning without peer anchoring.',
      },
      speakers: {
        type: 'array',
        description: `Participants in speaking order, 1-${MAX_SPEAKERS}. Keep ids stable across rounds and vary speaking order.`,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable short id (lower-case letters, digits, hyphens).' },
            name: { type: 'string', description: 'Display name in discussion language.' },
            stance: { type: 'string', description: 'One or two sentences summarizing current stance (use 「…」 or single quotes instead of raw double quotes inside strings).' },
            introduction: { type: 'string', description: 'Opening expertise and reason for inviting this simulated perspective. Repeat for new seats (avoid raw inner double quotes).' },
            dossier: { type: 'string', description: 'Grounding dossier: representative works, core claims or criteria, and 2-3 verifiable sources or boundaries. Supply on round 1 and new seats; carried forward when omitted. Use 「…」 or single quotes instead of inner ASCII double quotes.' },
            provider: { type: 'string', description: 'Explicit LLM provider id when requested by user; requires model.' },
            model: { type: 'string', description: 'Explicit model ID only, paired with provider from the catalog. Never copy the combined moderatorModel label. For inherited seats omit both keys.' },
          },
          required: ['id', 'name'],
        },
      },
      userInput: { type: 'string', description: 'User substantive objection, counterexample, or constraint verbatim. Omit on Round 1 unless the user gave a separate opinion beyond the initial prompt and format settings.' },
      direction: { type: 'string', description: "The agreed change in direction for this round, distinct from the user's substantive contribution." },
      rosterDecision: { type: 'string', description: "How the user confirmed or changed the roster, including adds and replacements." },
      lengthGuidance: { type: 'string', description: 'Per-speech length limit or target from user rules (e.g. "180-250 字"), preserved across rounds.' },
      notes: {
        type: 'string',
        description: 'Other relevant context: core contradiction, blind spots, source excerpts, and verified facts. Never put verbatim user contributions here; use userInput.',
      },
      evidencePack: {
        type: 'array',
        description: 'Optional anchored evidence slices (up to 24 items, 24,000 total chars) for private manuscripts, reviewer comments, tables, or case records beyond the 2,000-char topic limit. Carried forward when omitted.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Short uppercase anchor coordinate (e.g. "DOC-S2.1", "REV2-Q3", "EXP-T1").' },
            label: { type: 'string', description: 'Short human-readable section/table label (<= 120 chars).' },
            text: { type: 'string', description: 'Exact excerpt or table slice (<= 2,400 chars).' },
            source: { type: 'string', description: 'Optional file path or locator.' },
            seats: { type: 'array', items: STRING, description: 'Only these valid speaker IDs may see this slice. Omit seats entirely for all seats. Empty or invalid lists are rejected.' },
          },
          required: ['text'],
        },
      },
    },
    required: ['topic', 'question', 'language', 'speakers'],
  },
}

const roundOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'round', 'mode', 'topic', 'question', 'statements'],
  properties: {
    kind: { type: 'string', const: ROUND_META_KIND },
    round: { type: 'integer' },
    questionType: { type: 'string', enum: QUESTION_TYPES },
    templateId: STRING,
    lengthGuidance: STRING,
    durationMs: { type: 'integer' },
    mode: STRING,
    topic: STRING,
    question: STRING,
    panel: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'stance', 'introduction', 'dossier'],
        properties: { id: STRING, name: STRING, stance: STRING, introduction: STRING, dossier: STRING },
      },
    },
    context: {
      type: 'object',
      additionalProperties: false,
      required: ['userInput', 'direction', 'rosterDecision'],
      properties: { userInput: STRING, direction: STRING, rosterDecision: STRING },
    },
    evidencePack: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'text'],
        properties: {
          id: STRING,
          label: STRING,
          text: STRING,
          source: STRING,
          seats: { type: 'array', items: STRING },
        },
      },
    },
    statements: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'stance', 'status', 'action', 'body', 'tldr', 'model', 'assignedProvider', 'assignedModel'],
        properties: {
          id: STRING,
          name: STRING,
          stance: STRING,
          status: { type: 'string', enum: ['ok', 'failed'] },
          action: STRING,
          body: STRING,
          tldr: STRING,
          model: STRING,
          assignedProvider: STRING,
          assignedModel: STRING,
          durationMs: { type: 'integer' },
          replyTo: { type: 'array', items: STRING },
          interactionKind: { type: 'string', enum: ['oppose', 'concede', 'respond'] },
        },
      },
    },
  },
}

const boardToolSchema = {
  name: BOARD_TOOL_NAME,
  description: 'Sync the Right Sidebar board after a round finishes. Provide concise synthesis, coreContradiction, incremental cruxes patch (with optional discrete lean -2..2 on bipolar axes), effects, blindSpots, nextQuestion, and verified factChecks. Do NOT hand-author graphNodes/graphEdges/stances/tensionAxis — the plugin deterministically projects the SVG & ASCII relationship graph from cruxes and evidence.',
  parameters: {
    type: 'object',
    properties: {
      round: { type: 'number', description: 'Round number just completed (>= 1; defaults to the latest completed round when omitted).' },
      topic: { type: 'string', description: 'Discussion topic title.' },
      synthesis: { type: 'string', description: 'Concise 2-4 sentence moderator takeaway for the round (use 「…」 or single quotes instead of inner ASCII double quotes).' },
      coreContradiction: { type: 'string', description: 'The fundamental assumption/mechanism contradiction surfaced this round (use 「…」 or single quotes instead of inner ASCII double quotes).' },
      blindSpots: { type: 'array', items: STRING, description: '1-3 meaningful blind spots shared across speakers.' },
      nextQuestion: { type: 'string', description: 'Deeper next guiding question stemming from the contradiction.' },
      factChecks: {
        type: 'array',
        description: 'Checkable empirical claims raised during discussion (0-32 items). Use a stable id across rounds WITHOUT adding fc-r<N>- round prefixes (e.g. "endmotif-mds"). Status "verified" REQUIRES an exact URL/DOI/PMID/arXiv/ChEMBL/ClinVar ID, anchor:<ID>, or citation observed via search/fetch/read in `source`. Use "unverified" otherwise.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable claim id across rounds WITHOUT round prefixes like fc-r1- or fc-r3- so updates merge automatically.' },
            claim: STRING,
            status: { type: 'string', description: `One of: ${FACT_STATUSES.join(', ')}.` },
            note: STRING,
            source: STRING,
            evidenceTier: { type: 'string', description: `Only for applicable scientific evidence. Omit for editorial comments, plans, logs or project metadata. Optional evidence hierarchy tier: ${EVIDENCE_TIERS.join(', ')}.` },
            decisionDomain: {type:'string',enum:['direction','population','safety'],description:'Only for project-specific pivotal evidence. Omit for background and generic principles.'},
            decisionCritical: { type: 'boolean', description: 'True for each pivotal target decision claim. Only explicitly nonessential background can be false. Missing critical evidence must appear as unverified.' },
            populationMatch: { type: 'string', description: `Optional applicability match: ${POPULATION_MATCHES.join(', ')}.` },
          },
          required: ['claim'],
        },
      },
      cruxes: {
        type: 'array',
        description: `Incremental crux ledger patch (0-${MAX_PATCH_CRUXES} changed or newly raised cruxes only; keep <= ${MAX_ACTIVE_CRUXES} open/converging cruxes active total; reuse exact kebab-case id across rounds). The SVG & ASCII relationship graph is deterministically derived from cruxes and linked evidence.`,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable kebab-case crux id (e.g. "scale-vs-position"). Reuse existing id when updating.' },
            question: { type: 'string', description: 'Sharply framed crux question (4-60 chars; required for new crux).' },
            status: { type: 'string', description: `One of: ${CRUX_STATUSES.join(', ')}.` },
            category: { type: 'string', description: `Optional focus category: ${CRUX_CATEGORIES.join(', ')}.` },
            raisedBy: { type: 'string', description: 'Speaker id, "user", or "moderator".' },
            distinctFrom: { type: 'array', items: STRING, description: 'Existing crux ids this new crux is genuinely distinct from.' },
            axis: {
              type: 'object',
              description: 'Optional two-pole spectrum labels (<= 24 chars each) when stances lie on a bipolar opposition.',
              properties: { left: STRING, right: STRING },
              required: ['left', 'right'],
            },
            positions: {
              type: 'array',
              description: 'Only speakers whose position is new or changed this round.',
              items: {
                type: 'object',
                properties: {
                  speakerId: STRING,
                  text: { type: 'string', description: 'One-line position summary (<= 80 chars).' },
                  move: { type: 'string', description: `One of: ${POSITION_MOVES.join(', ')}.` },
                  lean: { type: 'integer', description: 'Optional discrete stance on axis: -2 (strong left), -1 (lean left), 0 (neutral), 1 (lean right), 2 (strong right). Omit if unpositioned.' },
                },
              },
            },
            settleBy: { type: 'string', description: 'What evidence/experiment would settle this crux (required when open or converging, <= 160 chars).' },
            resolution: { type: 'string', description: 'Concise settlement conclusion (required when settled, <= 120 chars).' },
            reopenReason: { type: 'string', description: 'Why a previously settled crux reopened (<= 160 chars).' },
            evidence: { type: 'array', items: STRING, description: 'Normalized factChecks[].id strings supporting this crux.' },
          },
          required: ['id'],
        },
      },
      effects: {
        type: 'array',
        description: 'Optional tags linking speeches this round (r<round>-<speakerId>) to cruxes, blind:<n>, or check:<id>.',
        items: {
          type: 'object',
          properties: {
            ref: { type: 'string', description: 'Saved speech ref from this round (e.g. "r3-lin-heji").' },
            crux: { type: 'string', description: 'Target crux id, "blind:<n>", or "check:<id>".' },
            kind: { type: 'string', description: `One of: ${EFFECT_KINDS.join(', ')}. Defaults to "push".` },
          },
          required: ['ref', 'crux'],
        },
      },
    },
    required: ['synthesis', 'coreContradiction'],
  },
}

const boardOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'round', 'topic', 'synthesis', 'coreContradiction', 'blindSpots', 'nextQuestion', 'graph', 'graphNodes', 'graphEdges', 'stances', 'factChecks'],
  properties: {
    kind: { type: 'string', const: BOARD_META_KIND },
    round: { type: 'integer' },
    topic: STRING,
    goalHint: STRING,
    scixPlan: { type: 'boolean' },
    convergenceHint: {
      type: 'object',
      additionalProperties: false,
      required: ['converged', 'reasons'],
      properties: {
        converged: { type: 'boolean' },
        reasons: { type: 'array', items: STRING },
      },
    },
    synthesis: STRING,
    coreContradiction: STRING,
    tensionAxis: {
      type: 'object',
      additionalProperties: false,
      required: ['left', 'right'],
      properties: {
        id: STRING,
        left: STRING,
        right: STRING,
      },
    },
    blindSpots: { type: 'array', items: STRING },
    nextQuestion: STRING,
    graph: STRING,
    graphNodes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'label', 'detail', 'kind', 'status', 'speakers'],
        properties: {
          id: STRING,
          label: STRING,
          detail: STRING,
          kind: STRING,
          status: STRING,
          speakers: { type: 'array', items: STRING },
        },
      },
    },
    graphEdges: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['from', 'to', 'label', 'kind'],
        properties: {
          from: STRING,
          to: STRING,
          label: STRING,
          kind: STRING,
        },
      },
    },
    stances: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'stance', 'shift', 'delta'],
        properties: {
          id: STRING,
          name: STRING,
          stance: STRING,
          shift: STRING,
          delta: STRING,
          position: { type: 'integer' },
        },
      },
    },
    factChecks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['claim', 'status', 'note', 'source'],
        properties: {
          id: STRING,
          claim: STRING,
          status: STRING,
          note: STRING,
          source: STRING,
          evidenceTier: STRING,
          populationMatch: STRING,
          decisionDomain: STRING,
          decisionCritical: { type: 'boolean' },
        },
      },
    },
    cruxes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: STRING,
          question: STRING,
          status: STRING,
          category: STRING,
          raisedBy: STRING,
          distinctFrom: { type: 'array', items: STRING },
          axis: {
            type: 'object',
            additionalProperties: false,
            required: ['left', 'right'],
            properties: { left: STRING, right: STRING },
          },
          positions: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['speakerId', 'text', 'move', 'round'],
              properties: {
                speakerId: STRING,
                text: STRING,
                move: STRING,
                round: { type: 'integer' },
                position: { type: 'integer' },
                lean: { type: 'integer' },
              },
            },
          },
          settleBy: STRING,
          resolution: STRING,
          reopenReason: STRING,
          evidence: { type: 'array', items: STRING },
        },
      },
    },
    effects: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ref', 'crux', 'kind'],
        properties: {
          ref: STRING,
          crux: STRING,
          kind: STRING,
        },
      },
    },
    unresolvedEdges: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'from', 'to', 'kind', 'label', 'unresolvedEndpoints'],
        properties: {
          index: { type: 'integer' },
          from: STRING,
          to: STRING,
          kind: STRING,
          label: STRING,
          unresolvedEndpoints: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['role', 'rawId', 'reason', 'candidates'],
              properties: {
                role: STRING,
                rawId: STRING,
                reason: STRING,
                candidates: { type: 'array', items: STRING },
              },
            },
          },
        },
      },
    },
    warnings: { type: 'array', items: STRING },
    zeroSearchWarning: { type: 'boolean' },
    verificationStatus: { type: 'string', enum: ['verified_search', 'verified_local', 'verified_mixed', 'unsearched'] },
  },
}

const REPORT_ITEM = {
  type: 'object',
  additionalProperties: false,
  properties: { text: STRING, refs: { type: 'array', items: STRING }, revised: { type: 'boolean' }, userWording: { type: 'boolean' } },
  required: ['text', 'refs'],
}
const REPORT_ITEM_INPUT = {
  type: 'object',
  properties: { text: STRING, refs: { type: 'array', items: STRING } },
  required: ['text'],
}
const reportSectionsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: Object.fromEntries(ALL_REPORT_SECTIONS.map(key => [key, { type: 'array', items: REPORT_ITEM }])),
}
const reportSectionsInputSchema = {
  type: 'object',
  properties: Object.fromEntries(ALL_REPORT_SECTIONS.map(key => [key, { type: 'array', items: REPORT_ITEM_INPUT }])),
}
const AUTHOR_ITEM = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'role', 'model', 'dossier', 'kind'],
  properties: {
    id: STRING,
    name: STRING,
    role: STRING,
    model: STRING,
    dossier: STRING,
    kind: { type: 'string', enum: ['panelist', 'user', 'moderator'] },
  },
}
const reportFields = {
  status: { type: 'string', enum: ['draft', 'confirmed'] },
  questionType: { type: 'string', enum: QUESTION_TYPES },
  templateId: STRING,
  suppressCoAuthors: { type: 'boolean' },
  sections: reportSectionsSchema,
  graphNodeIds: { type: 'array', items: STRING, description: '0-5 node IDs from the final board graphNodes (at most 5).' },
  userInput: STRING,
  authors: { type: 'array', items: AUTHOR_ITEM },
  deepMarkdown: STRING,
  autonomousGoalDraft: { type: 'boolean' },
  synthesisMode: { type: 'string', enum: ['writer', 'moderator', 'deterministic_fallback'] },
  fallbackReason: STRING,
  reviewVersion: { type: 'integer' },
  reusedDraft: { type: 'boolean' },
  writerTimeoutMs: { type: 'integer' },
}
const reportToolSchema = {
  name: REPORT_TOOL_NAME,
  description: 'Save a compact, type-matched closing report draft (`explore` insight report or `execute` action report) after wrapping up. Keep populated sections concise (2-3 items per section, <= 140 chars per item, total JSON < 2000 chars; use 「…」 or single quotes instead of inner ASCII double quotes). Confirm only after explicit user approval.',
  parameters: {
    type: 'object',
    properties: {
      status: { type: 'string', description: 'Report status: "draft" or "confirmed".' },
      questionType: {
        type: 'string',
        description: 'Report structure: "explore" (agreements, mechanisms, discriminators, openQuestions — auto-populated from the crux ledger when omitted) or "execute" (recommendation, actions, risks, conditions, agreements, disagreements, validation). Defaults to the session questionType.',
      },
      graphNodeIds: { type: 'array', items: STRING, description: 'Optional 0-5 node IDs from the final board graphNodes (auto-filled from the latest board when omitted).' },
      narrativeParagraphs: {
        type: 'array',
        minItems: 2,
        maxItems: 6,
        description: 'Optional 2-6 grounded narrative paragraphs written directly by the moderator to synthesize the report without spawning a separate writer subagent. Every ref must exist in the session (r<round>-<speakerId>, check:<id>, check-r<round>-<idx>, crux:<id>, or anchor:<id>).',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['text', 'refs'],
          properties: {
            text: { type: 'string', maxLength: 360 },
            refs: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string', maxLength: 64 } },
            kind: { type: 'string', maxLength: 32 },
          },
        },
      },
      userInput: { type: 'string', description: 'Only a substantive closing observation, verbatim. Never copy a revision request, approval, or plan command here. Apply edits to sections. Omit when confirming.' },
      suppressCoAuthors: { type: 'boolean', description: 'Hide co-author attribution blocks and render AI functional audit boundary notes instead. Enabled by default for built-in scientific templates (locked true on target-go-nogo).' },
      sections: {
        ...reportSectionsInputSchema,
        description: 'Prefer 2-3 concise one-sentence items per populated section (<= 140 chars each, avoid raw inner double quotes). For "explore", sections may be omitted or partially passed to auto-fill from the crux ledger. Cite r<round>-<speaker-id>, check-r<round>-<1-based-index>, or crux:<id>.',
      },
    },
    required: ['status'],
  },
}

function joinClauses(head, tail) {
  const h = String(head || '').trim()
  const t = String(tail || '').trim()
  if (!h) return t
  if (!t) return h
  if (/[？。！；：:,.;!?]$/u.test(h)) {
    return /[\u4e00-\u9fff]/u.test(h + t) ? `${h}${t}` : `${h} ${t}`
  }
  return /[\u4e00-\u9fff]/u.test(h + t) ? `${h}：${t}` : `${h} ${t}`
}

function buildExploreSectionsFromLedger(state) {
  const ledger = state?.ledger?.cruxes?.length > 0 ? state.ledger : deriveSessionLedger(state?.boards || [])
  const cruxes = Array.isArray(ledger?.cruxes) ? ledger.cruxes : []
  const speakerNameById = new Map((state?.roster || []).map(r => [r.id, r.name]))
  const evidenceById = new Map((ledger?.evidence || []).map(e => [e.id || e.key, e]))
  const cruxSpeechRefs = (crux) => {
    const refs = (crux.positions || [])
      .filter(p => p.speakerId !== USER_ID && Number.isInteger(p.round))
      .map(p => `r${p.round}-${p.speakerId}`)
    for (const evId of crux.evidence || []) {
      const ev = evidenceById.get(normalizeCheckId(evId))
      if (ev?.anchor) refs.push(ev.anchor)
    }
    return [...new Set([`crux:${crux.id}`, ...refs])].slice(0, 6)
  }

  const agreements = cruxes
    .filter(c => c.status === 'settled' && c.resolution)
    .slice(0, 8)
    .map(c => ({
      text: trimChars(joinClauses(c.question, c.resolution), 180),
      refs: cruxSpeechRefs(c),
    }))

  const isEnglishScope = isEnglishReportContext(state)
  const active = cruxes.filter(c => c.status === 'open' || c.status === 'converging')
  const mechanismsSource = active.length > 0 ? active : cruxes.filter(c => c.status !== 'dropped')
  const mechanisms = mechanismsSource.slice(0, 8).map((c) => {
    const posSummary = (c.positions || [])
      .slice(0, 3)
      .map(p => `${speakerNameById.get(p.speakerId) || (p.speakerId === USER_ID ? (isEnglishScope ? 'You' : '你') : p.speakerId)}${isEnglishScope ? ': ' : '：'}${p.text}`)
      .join(isEnglishScope ? '; ' : '；')
    const txt = posSummary ? joinClauses(c.question, posSummary) : c.question
    return { text: trimChars(txt, 220), refs: cruxSpeechRefs(c) }
  })

  const discriminators = active
    .filter(c => c.settleBy)
    .slice(0, 8)
    .map(c => ({
      text: trimChars(`${c.settleBy}`, 180),
      refs: cruxSpeechRefs(c),
    }))
  if (discriminators.length === 0) {
    for (const c of cruxes.filter(c => c.settleBy || c.resolution).slice(0, 4)) {
      discriminators.push({
        text: trimChars(c.settleBy || c.resolution, 180),
        refs: cruxSpeechRefs(c),
      })
    }
  }

  const blindSpots = Array.isArray(ledger?.blindSpots) ? ledger.blindSpots : []
  const openQuestions = [
    ...blindSpots.map(bs => ({ text: trimChars(bs.text, 180), refs: [] })),
    ...active.map(c => ({ text: trimChars(c.question, 160), refs: [`crux:${c.id}`] })),
  ].slice(0, 8)

  return { agreements, mechanisms, discriminators, openQuestions }
}

function isEnglishReportContext(state) {
  const lang = String(state?.rounds?.at(-1)?.language || '').trim()
  if (/english|\ben\b/iu.test(lang)) return true
  if (/[\u4e00-\u9fff]/u.test(lang)) return false
  return !/[\u4e00-\u9fff]/u.test(`${state?.topic || ''} ${state?.rounds?.[0]?.question || ''}`)
}

function resolveModeratorModelLabel(exec) {
  const reqConfig = exec?.agent?.session?.requestHeader?.()?.config
  const opts = exec?.agent?.options
  const modProv = typeof reqConfig?.provider === 'string' && reqConfig.provider !== ''
    ? reqConfig.provider
    : (typeof opts?.provider === 'string' ? opts.provider : '')
  const modModel = typeof reqConfig?.model === 'string' && reqConfig.model !== ''
    ? reqConfig.model
    : (typeof opts?.model === 'string' ? opts.model : '')
  return modProv !== '' && modModel !== '' ? `${modProv}/${modModel}` : ''
}

function buildReportAuthors(state, userInput = '', moderatorModel = '', isEnglish = false) {
  const rounds = Array.isArray(state?.rounds) ? state.rounds : []
  const roster = Array.isArray(state?.roster) && state.roster.length > 0 ? state.roster : deriveRoster(rounds)
  const authors = roster.map(seat => ({
    id: seat.id,
    name: seat.name,
    role: seat.introduction || seat.stance || (isEnglish ? 'Panelist' : '特邀讨论嘉宾'),
    model: seat.actualModel || seat.assignedRoute || moderatorModel || '',
    dossier: seat.dossier || '',
    kind: 'panelist',
  }))
  const userNotes = reportContributorNotes(rounds, userInput)
  if (userNotes) {
    authors.push({
      id: USER_ID,
      name: isEnglish ? 'You (Topic Lead)' : '你（议题发起人）',
      role: isEnglish ? 'Question framing, counterexamples & direction' : '提出问题、补充反例与把控讨论方向',
      model: '',
      dossier: userNotes,
      kind: 'user',
    })
  }
  return authors
}

function compactCellText(text, maxChars = 140) {
  return String(text || '')
    .replace(/\|/gu, '｜')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maxChars)
}

function buildDeterministicDeepMarkdown(state, savedReport, authors, isEnglish) {
  const rounds = Array.isArray(state?.rounds) ? state.rounds : []
  const boards = Array.isArray(state?.boards) ? state.boards : []
  const ledger = state?.ledger?.cruxes?.length > 0 ? state.ledger : deriveSessionLedger(boards)
  const cruxes = Array.isArray(ledger?.cruxes) ? ledger.cruxes : []
  const evidence = Array.isArray(ledger?.evidence) ? ledger.evidence : []
  const blindSpots = Array.isArray(ledger?.blindSpots) ? ledger.blindSpots : []
  const latestBoard = boards.at(-1)
  const speakerNameById = new Map((state?.roster?.length ? state.roster : deriveRoster(rounds)).map(r => [r.id, r.name]))
  const isExplore = (savedReport?.questionType || state?.questionType) !== 'execute'

  const sourceTagByKey = new Map()
  evidence.forEach((ev, idx) => {
    const tag = `[S${idx + 1}]`
    if (ev.id) sourceTagByKey.set(normalizeCheckId(ev.id), tag)
    if (ev.key) sourceTagByKey.set(normalizeCheckId(ev.key), tag)
    if (ev.anchor) sourceTagByKey.set(ev.anchor, tag)
  })
  const refBadge = (rawRef) => {
    const r = String(rawRef || '').trim()
    if (!r) return ''
    const spMatch = /^r(\d+)-([a-z0-9_-]+)$/iu.exec(r)
    if (spMatch) {
      const spName = speakerNameById.get(spMatch[2]) || spMatch[2]
      return isEnglish ? `${spName} (R${spMatch[1]})` : `${spName}·第${spMatch[1]}轮`
    }
    const normCheck = normalizeCheckId(r.replace(/^check:/u, ''))
    if (sourceTagByKey.has(r)) return sourceTagByKey.get(r)
    if (normCheck && sourceTagByKey.has(normCheck)) return sourceTagByKey.get(normCheck)
    return ''
  }

  const lines = []
  const execHeading = isEnglish ? '## 1. Executive Synthesis' : '## 一、研究结论与总体判断'
  lines.push(execHeading, '')
  const leadSection = isExplore ? savedReport.sections?.agreements : savedReport.sections?.recommendation
  if (Array.isArray(leadSection) && leadSection.length > 0) {
    for (const item of leadSection) {
      const cites = (item.refs || []).map(refBadge).filter(Boolean)
      lines.push(`- ${item.text}${cites.length ? (isEnglish ? ` (${cites.join(', ')})` : `（${cites.join('，')}）`) : ''}`)
    }
    lines.push('')
  }
  if (latestBoard?.synthesis) {
    lines.push(latestBoard.synthesis, '')
  }
  if (latestBoard?.coreContradiction) {
    lines.push(
      isEnglish
        ? `**Core unresolved tension**: ${latestBoard.coreContradiction}`
        : `**核心分歧所在**：${latestBoard.coreContradiction}`,
      '',
    )
  }

  const userInterjections = rounds
    .filter(r => typeof r?.context?.userInput === 'string' && r.context.userInput.trim() !== '')
    .map(r => (isEnglish ? `- **Before R${r.round}**: ${r.context.userInput.trim()}` : `- **第 ${r.round} 轮前**：${r.context.userInput.trim()}`))
  if (savedReport.userInput?.trim()) {
    userInterjections.push(isEnglish ? `- **Closing note**: ${savedReport.userInput.trim()}` : `- **收官补充**：${savedReport.userInput.trim()}`)
  }
  if (userInterjections.length > 0) {
    lines.push(
      isEnglish ? '### Steering & Constraints Incorporated' : '### 讨论中纳入的边界条件与用户补充',
      '',
      ...userInterjections,
      '',
    )
  }

  lines.push(isEnglish ? '## 2. Deep Analysis Across Core Focuses' : '## 二、核心焦点深度研判', '')
  if (cruxes.length > 0) {
    cruxes.filter(c => c.status !== 'dropped').forEach((crux, idx) => {
      const statusText = crux.status === 'settled'
        ? (isEnglish ? 'Agreed' : '已达成共识')
        : (crux.status === 'converging' ? (isEnglish ? 'Converging' : '渐趋一致') : (isEnglish ? 'Open' : '尚存分歧'))
      lines.push(isEnglish ? `### ${idx + 1}. ${crux.question} (${statusText})` : `### ${idx + 1}. ${crux.question}（${statusText}）`, '')
      if (crux.axis) {
        lines.push(isEnglish
          ? `**Position spectrum**: ${crux.axis.left} ↔ ${crux.axis.right}`
          : `**观点跨度**：${crux.axis.left} ↔ ${crux.axis.right}`, '')
      }
      for (const pos of crux.positions || []) {
        const who = pos.speakerId === USER_ID ? (isEnglish ? 'You' : '你') : (speakerNameById.get(pos.speakerId) || pos.speakerId)
        const roundLabel = Number.isInteger(pos.round) ? (isEnglish ? `R${pos.round}` : `第 ${pos.round} 轮`) : ''
        const moveLabel = {
          new: isEnglish ? 'initial' : '初立观点',
          held: isEnglish ? 'held' : '坚持',
          shifted: isEnglish ? 'shifted' : '调整',
          conceded: isEnglish ? 'conceded' : '采纳修正',
        }[pos.move] || ''
        lines.push(isEnglish
          ? `- **${who}**${roundLabel || moveLabel ? ` (${[roundLabel, moveLabel].filter(Boolean).join(' · ')})` : ''}: ${pos.text}`
          : `- **${who}**${roundLabel || moveLabel ? `（${[roundLabel, moveLabel].filter(Boolean).join(' · ')}）` : ''}：${pos.text}`)
      }
      if (crux.resolution) {
        lines.push('', isEnglish ? `**Conclusion**: ${crux.resolution}` : `**阶段共识**：${crux.resolution}`)
      }
      if (crux.settleBy) {
        lines.push('', isEnglish ? `**Deciding verification**: ${crux.settleBy}` : `**检验方法与边界**：${crux.settleBy}`)
      }
      const evNotes = (crux.evidence || []).map((eid) => {
        const tag = refBadge(eid)
        const ev = evidence.find(item => item.id === normalizeCheckId(eid) || item.key === eid)
        if (!ev) return ''
        const st = ev.status === 'verified' ? (isEnglish ? 'Verified' : '已核实') : (ev.status === 'disputed' ? (isEnglish ? 'Disputed' : '存在争议') : (isEnglish ? 'Unverified' : '待核实'))
        const qual = formatEvidenceQualification(ev, isEnglish)
        return `${tag ? `${tag} ` : ''}[${st}${qual ? ` · ${qual}` : ''}] ${ev.claim}${ev.source ? (isEnglish ? ` (${ev.source})` : `（${ev.source}）`) : ''}`
      }).filter(Boolean)
      if (evNotes.length > 0) {
        lines.push('', isEnglish ? '**Grounding checks**:' : '**相关查证依据**：', ...evNotes.map(n => `- ${n}`))
      }
      lines.push('')
    })
  } else {
    for (const r of rounds) {
      lines.push(`### ${isEnglish ? `Round ${r.round}` : `第 ${r.round} 轮`}：${r.question}`, '')
      for (const st of (r.statements || []).filter(s => s.status === 'ok')) {
        const bodyLead = st.tldr || st.body.split(/\n{2,}/u)[0]?.replace(/\*\*/gu, '') || ''
        lines.push(`- **${st.name}**${st.action ? `【${st.action}】` : ''}：${bodyLead}`)
      }
      lines.push('')
    }
  }

  lines.push(isEnglish ? '## 3. Comparative Evidence & Position Matrix' : '## 三、观点、依据与验证条件对比', '')
  if (cruxes.length > 0) {
    lines.push(
      isEnglish
        ? '| Focus | Key positions | Evidence status | How to test / decide |'
        : '| 核心焦点 | 主要主张与立场 | 核实情况 | 检验条件与结论 |',
      '| --- | --- | --- | --- |',
    )
    cruxes.filter(x => x.status !== 'dropped').slice(0, 8).forEach((c, idx) => {
      const code = c.code || (idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1))
      const focusLabel = code
        ? (isEnglish ? `Focus ${code} · ${c.question}` : `焦点 ${code} · ${c.question}`)
        : c.question
      const posCell = (c.positions || []).slice(0, 3)
        .map(p => `${speakerNameById.get(p.speakerId) || p.speakerId}: ${p.text}`)
        .join(isEnglish ? '; ' : '；') || '—'
      const evCell = (c.evidence || [])
        .map(eid => refBadge(eid) || eid)
        .filter(Boolean)
        .join(isEnglish ? ', ' : '、') || (isEnglish ? 'Needs check' : '待补充')
      const settleCell = c.resolution || c.settleBy || '—'
      lines.push(`| ${compactCellText(focusLabel, 84)} | ${compactCellText(posCell, 120)} | ${compactCellText(evCell, 60)} | ${compactCellText(settleCell, 100)} |`)
    })
    lines.push('')
  } else {
    const fallbackRows = savedReport.sections?.actions || savedReport.sections?.mechanisms || []
    if (fallbackRows.length > 0) {
      lines.push(
        isEnglish ? '| Item | Summary | Citations |' : '| 维度 | 核心内容 | 对应出处 |',
        '| --- | --- | --- |',
      )
      for (const row of fallbackRows) {
        const cites = (row.refs || []).map(refBadge).filter(Boolean).join(isEnglish ? ', ' : '、') || '—'
        lines.push(`| ${isExplore ? (isEnglish ? 'Mechanism' : '核心分歧') : (isEnglish ? 'Action' : '执行步骤')} | ${compactCellText(row.text, 140)} | ${cites} |`)
      }
      lines.push('')
    }
  }

  const remainingSections = isExplore
    ? [['discriminators', isEnglish ? 'Discriminating Tests & Empirical Criteria' : '可验证的判据与实验设计'],
       ['openQuestions', isEnglish ? 'Unexplored Questions & Caveats' : '局限性与尚未展开的问题']]
    : [['actions', isEnglish ? 'Execution Plan' : '具体执行步骤'],
       ['risks', isEnglish ? 'Risks & Limitations' : '潜在风险与局限'],
       ['conditions', isEnglish ? 'Prerequisites & Stop Conditions' : '适用前提与中止条件'],
       ['validation', isEnglish ? 'Validation Plan' : '后续验证方案']]
  const normDedupText = value => String(value || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').trim()
  const openQuestionTexts = (savedReport.sections?.openQuestions || [])
    .map(item => normDedupText(item?.text))
    .filter(Boolean)
  const uncoveredBlindSpots = isExplore
    ? blindSpots.filter((bs) => {
        const normBs = normDedupText(bs?.text)
        if (!normBs) return false
        return !openQuestionTexts.some((normOq) => {
          if ((normBs.length >= 8 && normOq.includes(normBs)) || (normOq.length >= 8 && normBs.includes(normOq))) {
            return true
          }
          return textSimilarity(normBs, normOq) >= 0.45
        })
      })
    : blindSpots
  const hasSecondary = remainingSections.some(([k]) => (savedReport.sections?.[k] || []).length > 0) || uncoveredBlindSpots.length > 0
  if (hasSecondary) {
    lines.push(isEnglish ? '## 4. Validation, Risks & Remaining Boundaries' : '## 四、检验方案、风险边界与遗留问题', '')
    for (const [key, title] of remainingSections) {
      const items = savedReport.sections?.[key] || []
      if (items.length === 0) continue
      lines.push(`### ${title}`, '')
      for (const item of items) {
        const cites = (item.refs || []).map(refBadge).filter(Boolean)
        lines.push(`- ${item.text}${cites.length ? (isEnglish ? ` (${cites.join(', ')})` : `（${cites.join('，')}）`) : ''}`)
      }
      lines.push('')
    }
    if (uncoveredBlindSpots.length > 0) {
      lines.push(isEnglish ? '### Unexplored Blind Spots' : '### 尚未展开的空白问题', '')
      for (const bs of uncoveredBlindSpots) lines.push(`- ${bs.text}`)
      lines.push('')
    }
  }

  const suppressCoAuthors = resolveSuppressCoAuthors(state, savedReport)
  if (suppressCoAuthors) {
    const roleNames = authors.filter(a => a.kind === 'panelist').map(a => a.name).join(isEnglish ? ', ' : '、')
    lines.push(
      isEnglish ? '## 5. Audit Perspectives & Evidence Boundary' : '## 五、审计视角说明与公开证据边界',
      '',
      isEnglish
        ? `This report synthesizes ${rounds.length} rounds of AI functional audit perspectives (${roleNames || 'audit seats'}), cross-checked against ${evidence.filter(e => e.status === 'verified').length} records checked against their listed sources. Supplied text does not independently verify a claim. These seats are simulated analytical perspectives — NOT human co-authors or external endorsements. Claims marked Unverified, Disputed, or carrying extrapolation warnings require primary experimental, clinical, or regulatory validation before decision sign-off.`
        : `本报告基于 **${rounds.length}** 轮 AI 职能审计视角（${roleNames || '内置审计席位'}）与会话内 **${evidence.filter(e => e.status === 'verified').length}** 条已对照出处的记录整理而成。各审计席位均为模拟分析视角，**不构成真实人类专家联合署名或临床/投资背书**。文中标为「待核实」「存在争议」或带外推警示的论点均须结合一手实验与权威记录复核后方可作为决策依据。`,
    )
  } else if (authors.length > 0) {
    const panelNames = authors.filter(a => a.kind === 'panelist').map(a => a.name).join(isEnglish ? ', ' : '、')
    lines.push(
      isEnglish ? '## 5. Discussion Scope & Evidence Note' : '## 五、研究背景说明与证据边界',
      '',
      isEnglish
        ? `This DeepResearch synthesis integrates ${rounds.length} discussion rounds across panelists (${panelNames}), cross-checked against ${evidence.filter(e => e.status === 'verified').length} retrieved external sources. Unverified claims are marked explicitly and should not be treated as established empirical facts without primary validation.`
        : `本报告综合整理自 **${panelNames}** 等参会嘉宾共 **${rounds.length}** 轮讨论发言，并结合会话内 **${evidence.filter(e => e.status === 'verified').length}** 条已核实出处编制而成。文中未附检索来源或标为「待核实 / 存在争议」的论点仍需进一步查证，不应直接当作既定结论。`,
    )
  }

  return lines.join('\n').trim()
}

export function readableWriterReferences(text, state, saved, en = false) {
  if (!getScientificTemplate(saved?.templateId)) return text
  const ledger = state?.ledger || {}
  const labels = new Map()
  for (const r of state?.rounds || []) for (const s of r.statements || []) {
    if (s.id && s.name) labels.set('r' + r.round + '-' + s.id, (en ? 'Round ' + r.round : '第' + r.round + '轮') + ' · ' + s.name)
  }
  const active = (ledger.cruxes || []).filter(c => c.status !== 'dropped')
  active.forEach((c,i) => { if (c.id) labels.set('crux:' + c.id, (en ? 'Issue ' : '问题 ') + (i+1)) })
  for (const r of state?.rounds || []) for (const item of r.evidencePack || []) {
    if (item.id) labels.set('anchor:' + item.id, '[' + item.id + ']')
  }
  // Preserve user-supplied lines and never rewrite URLs.
  const exact = Object.values(saved.sections || {}).flat().filter(it => it.userWording).map(it => it.text)
  return text.split('\n').map(line => exact.some(q => q && line.includes(q)) ? line :
    line.replace(/https?:\/\/\S+|\b(?:r\d+-|crux:|anchor:)[a-z0-9_-]+/giu, key => labels.get(key) || key)).join('\n')
}

// The template owns the evidence threshold. A generated statement attributing it
// to an individual must not enter the report without matching their recorded text.
export function unsupportedDecisionAttribution(text, report) {
  if (report?.templateId !== 'target-go-nogo') return false
  let prose = String(text || '')
  for (const item of Object.values(report.sections || {}).flat()) {
    if (item.userWording && item.text) prose = prose.replaceAll(item.text, '')
  }
  // A disclaimer about the template's authority is not a directive.
  // Remove only the negative attribution, keeping any later affirmative one.
  prose = prose
    .replace(/(?:不是|并非|不属于|不代表|并不代表|不表示|不意味着|不能视为|不等于|没有证据表明)(?:由)?(?:用户|发起人|提问者|委托人)/gu, '')
    .replace(/(?:用户|发起人|提问者|委托人)(?:并未|并没有|没有|从未|未曾)(?=要求|决定|指定|设定|指示|作出决定)/gu, '')
    .replace(/(?:仍需|需要|尚需|待|须由)\s*(?:用户|发起人|提问者|委托人)\s*(?:最终)?(?:确认|决定|批准|拍板)/gu, '')
    .replace(/(?:决定|裁决|结论|拍板)(?:仍需|需要|尚需|待)(?:由)?(?:用户|发起人|提问者|委托人)(?:最终)?(?:确认|批准|决定)/gu, '')
    .replace(/\b(?:is not|was not|not|does not represent|was not requested by)\s+(?:the )?(?:user|requester|client)\b/giu, '')
    .replace(/\b(?:user|requester|client) (?:did not|never|has not) (?=require|request|instruct|decide|mandate)/giu, '')
  const person = /用户|发起人|提问者|委托人|(?:the )?(?:user|requester|client)\b/iu
  const decision = /(?:\b(?:hold|no[\s-]?go|go)\b|暂缓|放行|不予?推进|拒绝立项|批准立项|暂停推进|defer|put on hold|greenlight)/iu
  const direction = /要求|决定|指定|设定|坚持|强制|指示|指令|预设|明确|约束|规定|require|insist|mandat|instruct|decid|stipulat|request|impos|constraint|directed/iu
  if (prose.split(/[。！？；\n.!?;]/u).some(sentence =>
    person.test(sentence) && decision.test(sentence) && direction.test(sentence))) {
    return true
  }
  const userFinalDecision = /(?:(?:用户|发起人|提问者|委托人).{0,12}(?:作出|做出|拍板|选定|敲定|决定).{0,10}(?:最终)?(?:决定|结论|裁决)|\b(?:user|requester|client)\b[^.!?]{0,40}\b(?:made|took|decided|chose)\b[^.!?]{0,25}\b(?:final\s+)?(?:decision|verdict|call)\b)/iu
  const verdictClause = /(?:\b(?:hold|no[\s-]?go|go)\b|(?:结论|决定|裁决)\s*(?:是|为|:|：)\s*(?:推进|暂缓|终止|放行|不予?推进|Go|Hold|No[\s-]?Go))/iu
  for (const para of prose.split(/\n{2,}/u)) {
    const sentences = para.split(/[。！？；.!?;]/u).map(s => s.trim()).filter(Boolean)
    for (let i = 0; i < sentences.length - 1; i += 1) {
      if (userFinalDecision.test(sentences[i]) && verdictClause.test(sentences[i + 1])) return true
    }
  }
  return false
}

export function checkTemplateAttribution(state, saved, synthesis, isEnglish, attributionFallbackReason = 'writer_attribution') {
  if (saved.templateId !== 'target-go-nogo') return synthesis
  if (!synthesis.markdown) return synthesis
  const ledger = state?.ledger?.cruxes?.length ? state.ledger : deriveSessionLedger(state?.boards || [])
  if (unsupportedDecisionAttribution(synthesis.markdown, saved)) {
    // Keep the independently validated outline. Do not silently edit a purported quote.
    synthesis = { markdown: buildTemplateWorksheetMarkdown({ ...state, report:saved }, saved.templateId, isEnglish),
      synthesisMode:'deterministic_fallback', fallbackReason: attributionFallbackReason }
  }
  if (!targetGate(ledger).hold) return synthesis
  const source = isEnglish
    ? '> Template evidence check · Hold pending review of unresolved evidence. This is a recommendation, not a recorded user decision.'
    : '> 模板核查建议暂缓推进。仍有关键依据或争议待核对。这项建议由证据规则生成，不代表发起人已作决定。'
  return { ...synthesis, markdown: source + '\n\n' + synthesis.markdown }
}

function buildWriterPrompt(state, savedReport, authors, isEnglish) {
  const rounds = Array.isArray(state?.rounds) ? state.rounds : []
  const boards = Array.isArray(state?.boards) ? state.boards : []
  const ledger = state?.ledger?.cruxes?.length > 0 ? state.ledger : deriveSessionLedger(boards)
  const evidence = Array.isArray(ledger?.evidence) ? ledger.evidence : []
  const isExplore = (savedReport?.questionType || state?.questionType) !== 'execute'

  const suppressCoAuthors = resolveSuppressCoAuthors(state, savedReport)
  const scenarioId = resolveEffectiveTemplateId(state, savedReport)
  const brief = scenarioBrief(scenarioId, isEnglish)
  const sourceList = evidence.map((ev, idx) => {
    const qual = formatEvidenceQualification(ev, isEnglish)
    return `[S${idx + 1}] (${evidenceLabel(ev, isEnglish)}${qual ? ` | ${qual}` : ''}) ${ev.claim}${ev.note ? ` | note: ${ev.note}` : ''}${ev.source ? ` | source: ${ev.source}` : ''}`
  }).join('\n') || '(No external checks logged)'

  const roundDigest = rounds.map((r) => {
    const ui = r?.context?.userInput ? `\n  User interjection before R${r.round}: ${r.context.userInput}` : ''
    const speeches = (r.statements || []).filter(s => s.status === 'ok').map((s) => {
      const cleanBody = String(s.body || '').replace(/\n{2,}/gu, '\n').trim().slice(0, 750)
      return `- **${s.name}** [${s.action || '观点'}] (ref r${r.round}-${s.id}): ${cleanBody}`
    }).join('\n')
    return `### Round ${r.round}: ${r.question}${ui}\n${speeches}`
  }).join('\n\n')

  const authorLines = authors.map(a => `- ${a.name} (${a.kind}): ${a.role}${a.dossier ? ` | Background: ${a.dossier.replace(/\n+/gu, '; ')}` : ''}`).join('\n')
  const langName = isEnglish ? 'English' : '简体中文（规范书面语，避免“钢人”“台账”“争点”等晦涩词）'

  return [
    `Write a thorough, publication-grade DeepResearch report in **${langName}** synthesizing this ${isExplore ? 'exploratory scientific/conceptual' : 'execution & decision'} roundtable.`,
    '',
    `## Topic\n${state.topic}`,
    '',
    suppressCoAuthors
      ? `## Functional Audit Perspectives (Simulated Roles — NOT Co-Authors)\n${authorLines}`
      : `## Participating Contributors\n${authorLines}`,
    '',
    ...(brief ? [
      '## Required decision output before analysis',
      brief.guidance,
      ...(!rounds.some(r => r.evidencePack?.length) ? ['Do not imply materials were reviewed. Label missing inputs and limit conclusions to conditional advice.'] : []),
      'Start with the specific decision and limits. Never print internal camelCase fields like decisionDomain, evidenceTier and populationMatch. Write plain-language labels. Distinguish supplied statements, independent support, and unknowns. Do not infer that a check or revision was performed. Use short separate copy-ready paragraphs. Never cite a database merely because the template suggests it.',
      ...(scenarioId === 'target-go-nogo' && targetGate(ledger).hold ? ['Template evidence check: HOLD pending review. The software already displays the rule and its source. Only discuss the concrete evidence gaps in the narrative. Never describe it as the user’s requirement, constraint, preference, order or vote. Explain the independent gaps. Separate the simulated panel’s recommendation and minority arguments from the template check. Do not recommend approval.'] : []),
    ] : []),
    'Use the exact displayed evidence labels. Never upgrade material-only checks to verified facts or treat a registry entry as a study result. Preserve original study design, outcome and reading scope. Do not print machine reference IDs (such as crux:... or r1-...) or instruction text. Use names and round numbers. Keep citations outside copy-ready text.',
    `## Software-generated moderator outline (never call this a user-provided outline or instruction)\n${JSON.stringify(savedReport.sections)}`,
    '',
    `## Fact-Checks & Verified Sources (cite as [S1], [S2]...)\n${sourceList}`,
    '',
    `## Detailed Roundtable Record\n${roundDigest}`,
    '',
    'Items marked userWording contain exact user-supplied wording. Credit only items marked userWording as user wording. This is wording, not evidence of a user decision. Do not infer a decision from a question or from template rules. Items marked revised are editorial decisions, not speaker endorsements or a vote. Retain dissent and never attribute the revised wording to a seat. Preserve verbatim any revised sentences from the structured outline in the corresponding body sections, with citations attached. Do not quote editing instructions, confirmation commands or plan approvals.',
    '',
    '## Output Requirements (strict)',
    suppressCoAuthors
      ? '- Output pure Markdown body ONLY. Do NOT include a top `# H1` title, co-author list, or final bibliography appendix. STRICTLY FORBIDDEN: do NOT describe the simulated audit seats as human experts, co-authors, or joint signatories ("联合署名"/"专家联署"/"co-authors"). Always preserve evidenceTier and extrapolation warnings attached to [S1]..[Sn].'
      : '- Output pure Markdown body ONLY. Do NOT include a top `# H1` title, contributor list, or final bibliography appendix (the UI and HTML/Markdown exporter render title, co-authors, and clickable bibliography automatically).',
    '- Organize into 4–5 analytical `##` chapters by research logic (never a chronological round-by-round transcript dump):',
    '  1) Executive Verdict & Decision Boundary (what holds, under what conditions, and how the recorded evidence limits it)',
    '  2) Deep Dive by Core Disagreements & Mechanisms (trace competing mechanisms/arguments with concrete citations like `[S1]` and `(Guest, R2)`)',
    '  3) Markdown Comparison Matrix Table (`| col | ... |`) comparing hypotheses, mechanisms/options, verified evidence, and falsifying tests / stop conditions',
    '  4) Concrete Next Steps / Experimental Design, Risks, and Explicit Unverified Claims',
    '- Target 1,400–2,000 Chinese characters or 1,400 English words. Use only citations and quantities present in the record.',
  ].join('\n')
}

async function synthesizeDeepResearchMarkdown(ctx, config, parent, state, savedReport, authors, signal, progressCtx = undefined) {
  const isEnglish = isEnglishReportContext(state)
  if (savedReport.status === 'confirmed'
      && state?.report?.round === savedReport.round
      && typeof state.report?.deepMarkdown === 'string'
      && state.report.deepMarkdown.trim().length >= 200
      && savedReport.userInput === state.report.userInput) {
    return {
      markdown: state.report.deepMarkdown,
      synthesisMode: state.report.synthesisMode || 'writer',
      ...state.report.fallbackReason ? { fallbackReason: state.report.fallbackReason } : {},
    }
  }
  const fallbackMd = typeof savedReport.deepMarkdown === 'string' && savedReport.deepMarkdown.trim() !== ''
    ? savedReport.deepMarkdown
    : buildDeterministicDeepMarkdown(state, savedReport, authors, isEnglish)
  if (!parent || typeof ctx?.subagents?.getProvider !== 'function' || ctx.subagents.getProvider(WRITER_PROVIDER_NAME) === undefined) {
    return { markdown: fallbackMd, synthesisMode: 'deterministic_fallback', fallbackReason: 'writer_unavailable' }
  }
  const writerTimeoutMs = resolveWriterTimeout(ctx, config)
  const startedAt = Date.now()
  const sessionId = progressCtx?.sessionId || ''
  const callId = progressCtx?.callId || ''
  if (callId !== '') {
    publishReportProgress(sessionId, callId, {
      stage: 'synthesizing',
      startedAt,
      timeoutMs: writerTimeoutMs,
      round: savedReport.round,
      questionType: savedReport.questionType || state?.questionType || '',
      topic: state?.topic || '',
    })
  }
  const ac = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ac.abort(new Error(`writer timed out after ${writerTimeoutMs}ms`))
  }, writerTimeoutMs)
  timer.unref?.()
  const attemptSignal = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, ac.signal]) : ac.signal
  const onParentAbort = signal && typeof AbortSignal.any !== 'function' ? () => ac.abort(signal.reason) : undefined
  if (onParentAbort) {
    if (signal.aborted) ac.abort(signal.reason)
    else signal.addEventListener('abort', onParentAbort, { once: true })
  }
  let activation
  try {
    activation = await startActivationCompat(ctx, {
      provider: WRITER_PROVIDER_NAME,
      label: isEnglish ? 'DeepResearch Report' : '深度研究报告执笔',
      prompt: [{ type: 'text', text: buildWriterPrompt(state, savedReport, authors, isEnglish) }],
      parent,
      signal: attemptSignal,
      delivery: 'caller',
      maxDepth: ctx.subagents.resolveMaxDepth?.(undefined),
    })
    const result = await awaitActivationResult(activation, attemptSignal)
    signal?.throwIfAborted?.()
    const text = outputText(result?.output || [])
    const cleaned = text.replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/iu, '$1').trim()
    if (callId !== '') {
      publishReportProgress(sessionId, callId, {
        stage: 'finalizing',
        startedAt,
        timeoutMs: writerTimeoutMs,
        round: savedReport.round,
        questionType: savedReport.questionType || state?.questionType || '',
        topic: state?.topic || '',
      })
    }
    if (result?.stopReason === 'completed' && cleaned.length >= 300 && /##\s+/u.test(cleaned)) {
      return { markdown: readableWriterReferences(cleaned, state, savedReport, isEnglish), synthesisMode: 'writer' }
    }
    return { markdown: fallbackMd, synthesisMode: 'deterministic_fallback', fallbackReason: 'writer_low_quality' }
  } catch (error) {
    if (signal?.aborted) throw error
    ctx?.logger?.warn?.(`roundtable-sidebar: deep writer fallback: ${failureMessage(error)}`)
    return {
      markdown: fallbackMd,
      synthesisMode: 'deterministic_fallback',
      fallbackReason: timedOut ? 'writer_timeout' : 'writer_error',
    }
  } finally {
    clearTimeout(timer)
    if (onParentAbort && signal) signal.removeEventListener('abort', onParentAbort)
    await activation?.dispose?.().catch(() => {})
    if (callId !== '') clearReportProgress(sessionId, callId)
  }
}

function saveReport(rawInput, state, options = {}) {
  const raw = unwrapJsonObject(rawInput)
  const round = state?.rounds?.at(-1)?.round
  const board = state?.boards?.at(-1)
  if (!round || board?.round !== round) throw new Error('Sync the latest round board before drafting the report.')
  if (!isRecord(raw)) throw new Error('Provide valid report arguments.')
  if (raw.status === 'confirmed') {
    if (!state.report || state.report.round !== round) throw new Error('Save a draft before confirming the report.')
    const alreadyConfirmed = state.report.status === 'confirmed'
    const userInput = alreadyConfirmed ? '' : reportContribution(verbatim(raw.userInput, 'userInput', 24000))
    const cleanSections = {}
    for (const secKey of ALL_REPORT_SECTIONS) {
      if (Array.isArray(state.report.sections?.[secKey])) {
        cleanSections[secKey] = state.report.sections[secKey].map(it => ({
          text: String(it?.text ?? ''),
          ...(it?.revised === true ? { revised:true } : {}),
          ...(it?.userWording === true ? { userWording:true } : {}),
          refs: Array.isArray(it?.refs) ? it.refs.map(r => String(r)) : [],
        }))
      }
    }
    const confirmed = {
      kind: REPORT_META_KIND,
      round: state.report.round,
      status: 'confirmed',
      ...(QUESTION_TYPES.includes(state.report.questionType) ? { questionType: state.report.questionType } : {}),
      ...(typeof state.report.templateId === 'string' && state.report.templateId !== '' ? { templateId: state.report.templateId } : {}),
      ...(typeof state.report.suppressCoAuthors === 'boolean' ? { suppressCoAuthors: state.report.suppressCoAuthors } : {}),
      sections: cleanSections,
      graphNodeIds: Array.isArray(state.report.graphNodeIds) ? state.report.graphNodeIds.map(id => String(id)) : [],
      userInput: userInput || reportContribution(state.report.userInput),
      reusedDraft: true,
      ...(Array.isArray(state.report.authors) ? { authors: state.report.authors.map(a => ({ id: String(a.id || ''), name: String(a.name || ''), role: String(a.role || ''), model: String(a.model || ''), dossier: String(a.dossier || ''), kind: a.kind })) } : {}),
      ...(typeof state.report.deepMarkdown === 'string' ? { deepMarkdown: state.report.deepMarkdown } : {}),
      ...(typeof state.report.autonomousGoalDraft === 'boolean' ? { autonomousGoalDraft: state.report.autonomousGoalDraft } : {}),
      ...(state.report.synthesisMode === 'writer' || state.report.synthesisMode === 'moderator' || state.report.synthesisMode === 'deterministic_fallback'
        ? { synthesisMode: state.report.synthesisMode }
        : {}),
      ...(state.report.reviewVersion ? { reviewVersion: state.report.reviewVersion } : {}),
      ...(state.report.writerTimeoutMs ? { writerTimeoutMs: state.report.writerTimeoutMs } : {}),
      ...(typeof state.report.fallbackReason === 'string' && state.report.fallbackReason !== ''
        ? { fallbackReason: state.report.fallbackReason }
        : {}),
    }
    return confirmed
  }
  if (state.report?.round === round && state.report.status === 'confirmed') {
    throw new Error('The report for this round is already confirmed.')
  }
  const rawSectionsInput = raw.sections === undefined ? undefined : unwrapJsonObject(raw.sections)

  let reportType
  if (raw.questionType !== undefined) {
    if (typeof raw.questionType !== 'string' || !QUESTION_TYPES.includes(raw.questionType)) {
      throw new Error(`invalid arguments: "questionType" must be one of ${QUESTION_TYPES.join(', ')}`)
    }
    reportType = raw.questionType
  } else if (QUESTION_TYPES.includes(state.questionType)) {
    reportType = state.questionType
  } else if (isRecord(rawSectionsInput)
    && ('mechanisms' in rawSectionsInput || 'discriminators' in rawSectionsInput || 'openQuestions' in rawSectionsInput)
    && !('recommendation' in rawSectionsInput) && !('actions' in rawSectionsInput)) {
    reportType = 'explore'
  } else {
    reportType = 'execute'
  }

  const ledgerForExplore = state?.ledger?.cruxes?.length > 0 ? state.ledger : deriveSessionLedger(state?.boards || [])
  const canPrefillExplore = reportType === 'explore' && Array.isArray(ledgerForExplore?.cruxes) && ledgerForExplore.cruxes.length > 0
  const prefilledExplore = canPrefillExplore ? buildExploreSectionsFromLedger(state) : {}
  const rawSections = rawSectionsInput === undefined && canPrefillExplore
    ? prefilledExplore
    : (isRecord(rawSectionsInput) ? rawSectionsInput : null)
  if (raw.status !== 'draft' || !isRecord(rawSections)) throw new Error('Provide the draft report sections.')

  const expectedKeys = reportType === 'explore' ? EXPLORE_REPORT_SECTIONS : EXECUTE_REPORT_SECTIONS
  const requiredKeys = reportType === 'explore' ? ['mechanisms', 'discriminators'] : ['recommendation', 'actions']
  const hasRequiredSections = requiredKeys.every((reqKey) => {
    const val = unwrapJsonArray(rawSections[reqKey])
    return (Array.isArray(val) && val.length > 0) || (canPrefillExplore && Array.isArray(prefilledExplore[reqKey]) && prefilledExplore[reqKey].length > 0)
  })
  for (const key of Object.keys(rawSections)) {
    if (!expectedKeys.includes(key)) {
      const list = unwrapJsonArray(rawSections[key])
      if (Array.isArray(list) && list.length > 0 && !hasRequiredSections) {
        throw new Error(`Report section "${key}" is not used for "${reportType}" discussions. Use: ${expectedKeys.join(', ')}.`)
      }
    }
  }

  const availableRefs = new Set([
    ...state.rounds.flatMap(r => r.statements.filter(s => s.status === 'ok').map(s => `r${r.round}-${s.id}`)),
    ...state.boards.flatMap(b => (b.factChecks || []).map((_, index) => `check-r${b.round}-${index + 1}`)),
    ...(ledgerForExplore?.cruxes || []).map(c => `crux:${c.id}`),
  ])
  const latestOkRoundBySpeaker = new Map()
  for (const r of state.rounds || []) {
    for (const st of r.statements || []) {
      if (st.status === 'ok') latestOkRoundBySpeaker.set(st.id, r.round)
    }
  }
  const checkAnchorByNormId = new Map()
  for (const b of state.boards || []) {
    ;(b.factChecks || []).forEach((fc, index) => {
      const nid = normalizeCheckId(fc?.id || '')
      if (nid) checkAnchorByNormId.set(nid, `check-r${b.round}-${index + 1}`)
    })
  }
  const refByCanonical = new Map([...availableRefs].map(ref => [canonicalSlug(ref), ref]))
  const reportSpeakerResolver = createPanelSpeakerResolver(state.rounds)
  const resolveRef = (rawRef) => {
    if (typeof rawRef !== 'string') return undefined
    const trimmed = rawRef.trim()
    if (availableRefs.has(trimmed)) return trimmed
    if (trimmed.startsWith('crux:')) {
      const cid = canonicalSlug(trimmed.slice(5))
      const match = (ledgerForExplore?.cruxes || []).find(c => canonicalSlug(c.id) === cid)
      if (match) return `crux:${match.id}`
    }
    const speechMatch = /^r(\d+)-(.+)$/iu.exec(trimmed)
    if (speechMatch) {
      const resolvedSp = reportSpeakerResolver.resolve(speechMatch[2])
      if (resolvedSp) {
        const candidateRef = `r${speechMatch[1]}-${resolvedSp.id}`
        if (availableRefs.has(candidateRef)) return candidateRef
      }
    }
    const bareSpeaker = !/^r\d+-/iu.test(trimmed) ? reportSpeakerResolver.resolve(trimmed) : null
    if (bareSpeaker && latestOkRoundBySpeaker.has(bareSpeaker.id)) {
      const candidateRef = `r${latestOkRoundBySpeaker.get(bareSpeaker.id)}-${bareSpeaker.id}`
      if (availableRefs.has(candidateRef)) return candidateRef
    }
    const normCheck = normalizeCheckId(trimmed.startsWith('check:') ? trimmed.slice(6) : trimmed)
    if (normCheck && checkAnchorByNormId.has(normCheck)) return checkAnchorByNormId.get(normCheck)
    return refByCanonical.get(canonicalSlug(trimmed))
  }
  const sections = {}
  for (const key of expectedKeys) {
    const rawList = unwrapJsonArray(rawSections[key])
    const fallbackList = canPrefillExplore && Array.isArray(prefilledExplore[key]) ? prefilledExplore[key] : []
    const isEmptyExplicitExplore = canPrefillExplore && Array.isArray(rawList) && rawList.length === 0 && fallbackList.length > 0
    const rawResolvedList = (rawList === undefined || isEmptyExplicitExplore)
      ? (requiredKeys.includes(key) && fallbackList.length > 0 ? fallbackList : (canPrefillExplore ? fallbackList : (requiredKeys.includes(key) ? undefined : [])))
      : rawList
    const list = Array.isArray(rawResolvedList) ? rawResolvedList.slice(0, 8) : rawResolvedList
    const min = requiredKeys.includes(key) ? 1 : 0
    if (!Array.isArray(list) || list.length < min) {
      throw new Error(`Report section "${key}" must contain ${min} to 8 entries.`)
    }
    sections[key] = list.map((rawItem, index) => {
      if (typeof rawItem === 'string') {
        const refTokenSource = '(?:(?<![a-z0-9_-])r\\d+-(?!\\d+(?:[\\s,;，；、。）\\]]|$))[^\\s,;[\\])）】、；，。（]+|(?<![a-z0-9_-])check-r\\d+-\\d+|(?<![a-z0-9_-])check:[^\\s,;[\\])）】、；，。（]+|(?<![a-z0-9_-])fc-r\\d+-[a-z0-9_-]+|(?<![a-z0-9_-])crux:[a-z][a-z0-9-]*)'
        const refMatches = [...rawItem.matchAll(new RegExp(refTokenSource, 'giu'))].map(m => m[0])
        const stripped = rawItem.replace(new RegExp(`\\s*[\\[(（](?:${refTokenSource}[\\s,;，；、]*)+[\\])）]\\s*\\.?$`, 'iu'), '').trim()
        const text = boundedString(stripped || rawItem, `sections.${key}.${index}.text`, 1800)
        const resolvedRefs = []
        for (const ref of refMatches) {
          const match = resolveRef(ref)
          if (!match) {
            throw new Error(`Invalid reference in report section "${key}". Use a saved speech, fact-check, or crux reference.`)
          }
          resolvedRefs.push(match)
        }
        return { text, refs: [...new Set(resolvedRefs)].slice(0, 8) }
      }
      const item = unwrapJsonObject(rawItem)
      const text = boundedString(item?.text, `sections.${key}.${index}.text`, 1800)
      const rawRefsInput = item?.refs === undefined ? [] : unwrapJsonArray(item.refs)
      if (!Array.isArray(rawRefsInput)) {
        throw new Error(`Invalid reference in report section "${key}". Use a saved speech, fact-check, or crux reference.`)
      }
      const resolvedRefs = []
      for (const ref of rawRefsInput.slice(0, 8)) {
        const match = resolveRef(ref)
        if (!match) {
          throw new Error(`Invalid reference in report section "${key}". Use a saved speech, fact-check, or crux reference.`)
        }
        resolvedRefs.push(match)
      }
      const previous = state.report?.round === round ? state.report.sections?.[key] : null
      const old = previous?.find(p => p.text === text)
      const revised = previous && (!old || old.revised === true)
      // Only exact human-provided replacements receive this attribution.
      const userWording = old?.userWording || (revised && text.length >= 8 && state.gates?.reviewInstruction?.includes(text))
      return { text, refs: [...new Set(resolvedRefs)], ...(revised ? {revised:true} : {}), ...(userWording ? {userWording:true} : {}) }
    })
  }
  const rawGraphNodeIds = unwrapJsonArray(raw.graphNodeIds ?? [])
  if (!Array.isArray(rawGraphNodeIds) || rawGraphNodeIds.some(id => typeof id !== 'string')) {
    throw new Error('Choose up to five node IDs from the final board for the report graph.')
  }
  const finalNodeById = new Map((board.graphNodes || []).map(n => [n.id, n.id]))
  const finalNodeByCanonical = new Map((board.graphNodes || []).map(n => [canonicalSlug(n.id), n.id]))
  const allSessionKeys = new Set([
    ...(state.boards || []).flatMap(b => (b.graphNodes || []).flatMap(n => [n.id, canonicalSlug(n.id)])),
    ...(state.boards || []).flatMap(b => (b.factChecks || []).map(fc => fc.id).filter(Boolean).flatMap(id => [id, canonicalSlug(id)])),
  ])
  const resolvedFinalIds = []
  let recognizedCount = 0
  for (const rawId of rawGraphNodeIds) {
    const trimmed = rawId.trim()
    const key = canonicalSlug(trimmed)
    const finalMatch = finalNodeById.get(trimmed) ?? finalNodeByCanonical.get(key)
    if (finalMatch) {
      resolvedFinalIds.push(finalMatch)
      recognizedCount += 1
    } else if (trimmed !== '' && (allSessionKeys.has(trimmed) || (key !== '' && allSessionKeys.has(key)))) {
      recognizedCount += 1
    }
  }
  if (rawGraphNodeIds.length > 0 && recognizedCount === 0) {
    throw new Error('Choose up to five node IDs from the final board for the report graph.')
  }
  if (rawGraphNodeIds.length > 0 && resolvedFinalIds.length === 0 && Array.isArray(board.graphNodes) && board.graphNodes.length > 0) {
    for (const node of board.graphNodes.slice(0, 4)) {
      if (node?.id) resolvedFinalIds.push(node.id)
    }
  }
  const graphNodeIds = (() => {
    const picked = [...new Set(resolvedFinalIds)].slice(0, 5)
    if (picked.length > 0 || rawGraphNodeIds.length > 0) return picked
    const kindRank = { synthesis: 0, tension: 1, question: 2, position: 3, assumption: 4 }
    const candidates = Array.isArray(board.graphNodes)
      ? [...board.graphNodes].filter(n => n?.id).sort((a, b) => (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9))
      : []
    return [...new Set(candidates.map(n => n.id))].slice(0, 5)
  })()
  const validAnchorRefs = new Set(
    (state.rounds || []).flatMap(r => (r.evidencePack || []).map(item => item?.id).filter(Boolean).map(id => `anchor:${id}`)),
  )
  const evidenceList = Array.isArray(ledgerForExplore?.evidence) ? ledgerForExplore.evidence : []
  const evidenceTagByRef = new Map()
  evidenceList.forEach((ev, idx) => {
    const tag = `[S${idx + 1}]`
    if (ev.id) {
      const nid = normalizeCheckId(ev.id)
      if (nid) {
        evidenceTagByRef.set(nid, tag)
        evidenceTagByRef.set(`check:${nid}`, tag)
      }
    }
    if (ev.anchor) evidenceTagByRef.set(ev.anchor, tag)
    for (const hStep of ev.history || []) {
      if (hStep?.anchor) evidenceTagByRef.set(hStep.anchor, tag)
    }
  })
  let validatedParagraphs = null
  if (raw.narrativeParagraphs !== undefined) {
    const rawParas = unwrapJsonArray(raw.narrativeParagraphs)
    if (!Array.isArray(rawParas) || rawParas.length < 2 || rawParas.length > 6) {
      throw new Error('narrativeParagraphs must contain 2 to 6 grounded objects with { text, refs }.')
    }
    validatedParagraphs = rawParas.map((rawPara, idx) => {
      const para = unwrapJsonObject(rawPara)
      if (!isRecord(para)) throw new Error(`narrativeParagraphs.${idx} must be an object with { text, refs }.`)
      const text = boundedString(para.text, `narrativeParagraphs.${idx}.text`, 360)
      if (/^\s*\|/mu.test(text)) {
        throw new Error(`narrativeParagraphs.${idx}.text must be prose only (Markdown tables are generated deterministically).`)
      }
      for (const sMatch of text.matchAll(/\[S(\d+)\]/gu)) {
        const sIdx = Number(sMatch[1])
        if (!Number.isInteger(sIdx) || sIdx < 1 || sIdx > evidenceList.length) {
          throw new Error(`Ungrounded source tag ${sMatch[0]} in narrativeParagraphs.${idx}.text (available: [S1]..[S${evidenceList.length}]).`)
        }
      }
      const rawRefs = unwrapJsonArray(para.refs)
      if (!Array.isArray(rawRefs) || rawRefs.length < 1 || rawRefs.length > 8) {
        throw new Error(`narrativeParagraphs.${idx}.refs must contain 1 to 8 valid session references.`)
      }
      const resolvedRefs = []
      for (const rawRef of rawRefs) {
        const trimmed = typeof rawRef === 'string' ? rawRef.trim() : ''
        if (!trimmed) throw new Error(`Invalid empty reference in narrativeParagraphs.${idx}.refs.`)
        if (validAnchorRefs.has(trimmed)) {
          resolvedRefs.push(trimmed)
          continue
        }
        const match = resolveRef(trimmed)
        if (!match) {
          throw new Error(`Invalid reference "${trimmed}" in narrativeParagraphs.${idx}.refs. Use a saved speech, fact-check, crux, or evidence anchor reference.`)
        }
        resolvedRefs.push(match)
      }
      const kind = typeof para.kind === 'string' ? para.kind.trim().slice(0, 32) : ''
      return { text, refs: [...new Set(resolvedRefs)], ...(kind ? { kind } : {}) }
    })
  }
  const finalUserInput = reportContribution(verbatim(raw.userInput, 'userInput', 24000)) || reportContribution(state.report?.userInput)
  const effectiveTemplateId = resolveEffectiveTemplateId(state)
  if (Object.values(sections).flat().some(item => !item.userWording && unsupportedDecisionAttribution(item.text, {templateId:effectiveTemplateId}))) {
    throw new Error('Separate the template evidence rule from the user’s words. Never assign the Go/Hold/No-Go decision to the user. Revise the report only.')
  }
  const effectiveSuppressCoAuthors = resolveSuppressCoAuthors(state, {
    templateId: effectiveTemplateId,
    suppressCoAuthors: typeof raw.suppressCoAuthors === 'boolean' ? raw.suppressCoAuthors : undefined,
  })
  const draftMeta = {
    kind: REPORT_META_KIND,
    round,
    status: 'draft',
    questionType: reportType,
    ...(effectiveTemplateId ? { templateId: effectiveTemplateId } : {}),
    ...(effectiveSuppressCoAuthors || typeof raw.suppressCoAuthors === 'boolean' ? { suppressCoAuthors: effectiveSuppressCoAuthors } : {}),
    sections,
    graphNodeIds,
    userInput: finalUserInput,
  }
  const isEnglish = isEnglishReportContext(state)
  const authors = buildReportAuthors(state, finalUserInput, options.moderatorModel || '', isEnglish)
  const baseDeepMarkdown = buildDeterministicDeepMarkdown(state, draftMeta, authors, isEnglish)
  if (validatedParagraphs) {
    const speakerNameById = new Map(authors.map(a => [a.id, a.name]))
    const formatRefBadge = (ref) => {
      if (evidenceTagByRef.has(ref)) return evidenceTagByRef.get(ref)
      const sp = /^r(\d+)-([a-z0-9_-]+)$/iu.exec(ref || '')
      if (sp) return `${speakerNameById.get(sp[2]) || sp[2]} · R${sp[1]}`
      if (ref.startsWith('anchor:')) return `[${ref.slice(7)}]`
      if (ref.startsWith('crux:')) {
        const c = (ledgerForExplore?.cruxes || []).find(item => item.id === ref.slice(5))
        return c ? (isEnglish ? `Focus ${c.code || '?'}` : `焦点 ${c.code || '?'}`) : ref
      }
      return ref
    }
    const narrativeLines = [
      isEnglish ? '## 1. Executive Synthesis' : '## 一、核心结论与总体研判',
      '',
      ...validatedParagraphs.flatMap((para) => {
        const cleanText = readableWriterReferences(para.text, state, draftMeta, isEnglish)
        const badges = [...new Set(para.refs.map(formatRefBadge).filter(Boolean))]
        const citeSuffix = badges.length > 0 ? (isEnglish ? ` (${badges.join(', ')})` : `（${badges.join('，')}）`) : ''
        return [`${cleanText}${citeSuffix}`, '']
      }),
    ]
    const splitMarker = isEnglish ? '\n## 3. ' : '\n## 三、'
    const tailIdx = baseDeepMarkdown.indexOf(splitMarker)
    let deterministicTail = tailIdx >= 0 ? baseDeepMarkdown.slice(tailIdx + 1) : ''
    if (deterministicTail) {
      deterministicTail = isEnglish
        ? deterministicTail
          .replace(/^## 3\. /gmu, '## 2. ')
          .replace(/^## 4\. /gmu, '## 3. ')
          .replace(/^## 5\. /gmu, '## 4. ')
        : deterministicTail
          .replace(/^## 三、/gmu, '## 二、')
          .replace(/^## 四、/gmu, '## 三、')
          .replace(/^## 五、/gmu, '## 四、')
    }
    const compiledMarkdown = [narrativeLines.join('\n').trim(), deterministicTail].filter(Boolean).join('\n\n')
    return {
      ...draftMeta,
      authors,
      deepMarkdown: compiledMarkdown,
      synthesisMode: 'moderator',
    }
  }
  return {
    ...draftMeta,
    authors,
    deepMarkdown: baseDeepMarkdown,
  }
}

async function awaitActivationResult(activation, attemptSignal) {
  return await new Promise((resolve, reject) => {
    if (attemptSignal.aborted) {
      reject(attemptSignal.reason ?? new Error('aborted'))
      return
    }
    const onAbort = () => {
      reject(attemptSignal.reason ?? new Error('aborted'))
    }
    attemptSignal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(activation.result).then(
      (value) => {
        attemptSignal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        attemptSignal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

export async function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  // Brain presets inherit global shell and file mutations even when tool-fs disables writes.
  // Restrict only the preset, never the root. Preset tools and attached knowledge stay in scope.
  if (safeCtxGet(ctx, 'brainRuntime') && typeof ctx.tools.restrict === 'function' && typeof ctx.tools.get === 'function') {
    const deny = ['bash', 'pwsh', 'write', 'edit', 'apply_patch', 'subagent', 'generate_image', 'memory_write']
      .filter(name => ctx.tools.get(name) != null)
    if (deny.length) ctx.tools.restrict({ deny })
  }
  const scix = Boolean(safeCtxGet(ctx, 'brainRuntime'))
  const skill = loadSkill()
  const record = await ctx.sessionProjections.register(projectionDefinition)
  // Preset-scoped, checked at dispatch, including after history replay.
  if (typeof ctx.tools.guard === 'function') ctx.tools.guard(exec => {
    const session = exec?.agent?.session
    if (session && exec.name === 'ask_user_question' && getOpenGoalTurnRound(session) > 0) {
      return 'Inside autonomous <goal_round>: do not call ask_user_question. End this turn to advance, or call update_goal(action: "blocked" | "complete").'
    }
    if (session && isRetrievalTool(exec.name) && record.stateOf(session)?.gates?.retrievalDisabled) {
      return 'External retrieval is disabled by this user. Do not retry, delegate or use other tools to search. Use the provided material only. Mark unsupported claims unverified.'
    }
  })

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'insightpaper-roundtable-sidebar',
    order: 100,
    interpolate: false,
    text: skill.content,
  }), 'roundtableSidebar.section()')

  async function speak(parent, args, speaker, route, round, history, spoken, signal, onStatusChange) {
    const prompt = [{ type: 'text', text: guestPrompt({ args, speaker, round, history, spoken }) }]
    const maxDepth = ctx.subagents.resolveMaxDepth(undefined)
    const queue = route === undefined ? [undefined] : [route, undefined]
    let retriedDefaultTimeout = false
    let failure = 'no reply'
    let attemptIndex = 0
    while (queue.length > 0) {
      const attempt = queue.shift()
      if (attemptIndex > 0) {
        onStatusChange?.('fallback')
      }
      attemptIndex += 1
      signal.throwIfAborted()
      const timeoutAc = new AbortController()
      let timedOut = false
      const timeoutError = new Error(`timed out after ${config.guestTimeoutMs}ms`)
      const timer = setTimeout(() => {
        timedOut = true
        timeoutAc.abort(timeoutError)
      }, config.guestTimeoutMs)
      timer.unref?.()
      const attemptSignal = typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutAc.signal])
        : timeoutAc.signal
      const onParentAbort = typeof AbortSignal.any === 'function'
        ? undefined
        : () => timeoutAc.abort(signal.reason)
      if (onParentAbort !== undefined) {
        if (signal.aborted) timeoutAc.abort(signal.reason)
        else signal.addEventListener('abort', onParentAbort, { once: true })
      }

      let activation
      try {
        activation = await startActivationCompat(ctx, {
          provider: config.provider,
          label: speakerLabel(speaker.name, round, args.language),
          prompt,
          parent,
          signal: attemptSignal,
          delivery: 'caller',
          ...config.guestPreset === undefined ? {} : { agentPreset: config.guestPreset },
          ...attempt === undefined ? {} : { agentOptions: { provider: attempt.provider, model: attempt.model } },
          ...maxDepth === undefined ? {} : { maxDepth },
        })
        const disposeOnAbort = () => { void activation.dispose().catch(() => undefined) }
        attemptSignal.addEventListener('abort', disposeOnAbort, { once: true })
        let result
        try {
          result = await awaitActivationResult(activation, attemptSignal)
        } finally {
          attemptSignal.removeEventListener('abort', disposeOnAbort)
        }
        signal.throwIfAborted()
        const text = outputText(result.output)
        if (result.stopReason === 'completed' && text !== '') {
          const parsed = parseReply(text)
          const budget = resolveLengthBudget(args, history)
          return {
            status: 'ok',
            ...parsed,
            body: enforceBodyLengthBudget(parsed.body, budget, args),
            model: attempt === undefined ? '' : `${attempt.provider}/${attempt.model}`,
          }
        }
        failure = result.diagnostic ?? `subagent ended with ${result.stopReason}`
      } catch (error) {
        signal.throwIfAborted()
        failure = timedOut ? timeoutError.message : failureMessage(error)
        if (timedOut && route === undefined && attempt === undefined && !retriedDefaultTimeout) {
          retriedDefaultTimeout = true
          queue.push(undefined)
        }
      } finally {
        clearTimeout(timer)
        if (onParentAbort !== undefined) signal.removeEventListener('abort', onParentAbort)
        await activation?.dispose().catch((error) => {
          ctx?.logger?.warn?.(`roundtable-sidebar: guest disposal failed: ${failureMessage(error)}`)
        })
      }
      ctx?.logger?.warn?.(`roundtable-sidebar: ${speaker.id} did not speak${attempt === undefined ? '' : ` on ${attempt.provider}/${attempt.model}`}: ${failure}`)
    }
    return { status: 'failed', action: '', body: failure.slice(0, 500), tldr: '', model: '' }
  }

  const modelsDefinition = {
    ...modelsToolSchema,
    output: {
      schema: modelsOutputSchema,
      render(_args, value) {
        const modLine = value.moderatorModel === '' ? 'unknown (current session model)' : value.moderatorModel
        const caps = value.capabilities || { askUserQuestion: true, webSearch: true, fileRead: true, goal: true }
        const searchStep = caps.webSearch
          ? 'only if user permits retrieval and a functional panel is not already provided, run at least one concise `web_search` (<= 90 chars) on the topic to identify representative panelists and verify their key works/criteria for dossiers, '
          : (caps.fileRead ? 'read any local reference files with `read`/`read_file` if needed, ' : '')
        const confirmStep = caps.askUserQuestion
          ? 'then call ask_user_question and wait for user confirmation before calling roundtable_sidebar_round'
          : 'then present the roster clearly and wait for an explicit human confirmation reply before calling roundtable_sidebar_round'
        const goalNote = scix && !caps.goal ? ' Execute topics support a bounded plan by explicit chat approval after Round 1.' : caps.goal ? '' : ' Note: Goal tools are unavailable in this host, so advance execute topics interactively round-by-round without create_goal.'
        const gateNote = `Opening gate: ${searchStep}propose the requested number of seats (default 3–5) with dossiers, planned model routes, and tentative questionType, ${confirmStep} (even when the prompt specifies round count, seat count, or length). A model substitution alone never approves the roster. After changes, wait for a separate explicit 「确认阵容并开始」 answer before dispatch. Inside tool JSON string values, use 「…」 or single quotes instead of inner ASCII double quotes.${goalNote}`
        const templatesList = Array.isArray(value.templates) && value.templates.length > 0
          ? [
              'Built-in scientific templates (pass templateId on roundtable_sidebar_round; Round 1 defaults to blind-audit):',
              ...value.templates.map(tpl => `- ${tpl.id}: ${tpl.name} (${tpl.defaultQuestionType}, opening=${tpl.openingMode}, suggested databases only=${tpl.recommendedSources.join('/')}, seats=${tpl.speakers.map(s => s.id).join(', ')}) ${scenarioBrief(tpl.id, true)?.guidance || ''}`),
            ].join('\n')
          : ''
        if (value.pool.length === 0) {
          return [{
            type: 'text',
            text: [
              `Guest model pool is empty (source: ${value.source}). Moderator model: ${modLine}. Omit provider and model for every seat. Guests inherit the session model. Only offer explicit model choices when a route is listed. ${gateNote}`,
              ...templatesList ? [templatesList] : [],
            ].join('\n'),
          }]
        }
        return [{
          type: 'text',
          text: [
            `Available guest model routes (source: ${value.source}; moderator: ${modLine}):`,
            ...value.pool.map((entry, idx) => `- [${idx + 1}] ${entry.route} (provider: "${entry.provider}", model: "${entry.model}")`),
            value.source === 'scix_catalog'
              ? 'Unpinned seats inherit the moderator. Offer model choice during opening. Only pin a seat to a user-selected route using the exact provider and model above.'
              : 'Seats without explicit provider/model are assigned round-robin by seat index and stay sticky across rounds; to pin a seat, pass its exact provider and model pair.',
            ...templatesList ? [templatesList] : [],
            gateNote,
          ].join('\n'),
        }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(_args, exec) {
      const { pool, source } = await guestModelOptions(ctx, config)
      const moderatorModel = resolveModeratorModelLabel(exec)
      const capabilities = detectHostCapabilities(ctx, exec)
      const session = exec?.agent?.session
      const projState = session !== undefined ? record.stateOf(session) : undefined
      if (projState?.gates?.retrievalDisabled) capabilities.webSearch = false
      const gates = session !== undefined ? getLifecycleGates(session, projState) : { modelsChecked: false, rosterConfirmed: false }
      const writerTimeoutMs = resolveWriterTimeout(ctx, config)
      return {
        source,
        moderatorModel,
        pool: pool.map(route => ({ provider: route.provider, model: route.model, route: routeLabel(route) })),
        constraints: {
          hard: {
            minSpeakers: 1,
            maxSpeakers: MAX_SPEAKERS,
            guestTimeoutMs: config.guestTimeoutMs,
            writerTimeoutMs,
            maxActiveCruxes: MAX_ACTIVE_CRUXES,
            maxPatchCruxes: MAX_PATCH_CRUXES,
            reportItemHardTruncateChars: 1800,
          },
          recommended: {
            minSpeakers: 3,
            maxSpeakers: MAX_SPEAKERS,
            webSearchQueryMaxChars: 90,
            reportItemMaxChars: 140,
          },
        },
        capabilities,
        gateStatus: {
          modelsChecked: true,
          rosterConfirmed: Boolean(gates.rosterConfirmed),
          nextRequiredStep: gates.rosterConfirmed
            ? ROUND_TOOL_NAME
            : (capabilities.askUserQuestion ? 'ask_user_question (confirm roster)' : 'await explicit human confirmation'),
          persistsOnResultCommit: true,
        },
        templates: listScientificTemplates('zh'),
      }
    },
  }

  const roundDefinition = {
    ...roundToolSchema,
    output: {
      schema: roundOutputSchema,
      render(_args, value) {
        const failed = value.statements.filter(statement => statement.status !== 'ok')
        return [{
          type: 'text',
          text: [
            `【本轮核验 / ROUND ${value.round} VERIFICATION】User restrictions take priority. For offline or supplied-material-only requests skip retrieval and use only supplied evidence. Otherwise, before calling ${BOARD_TOOL_NAME} for Round ${value.round}, verify any newly raised empirical claims via concise \`web_search\`/\`web_fetch\` (<= 90 chars), \`paper_search\`/\`knowledge_search\` when available, or \`read\`/\`read_file\` on user-provided files (do not mark new claims \`verified\` using only earlier rounds' unrelated URLs). Pure conceptual or offline discussions without external retrieval can still sync ${BOARD_TOOL_NAME} with \`unverified\` status.`,
            '',
            `Round ${value.round} (${value.mode}${value.questionType ? `, ${value.questionType}` : ''}) — full statements are rendered in the Right Sidebar workbench and summarized in the compact left anchor card; do not repeat full statements in chat.`,
            '',
            value.statements.map(statementText).join('\n\n'),
            ...failed.length === 0 ? [] : ['', `Did not speak: ${failed.map(statement => statement.name).join(', ')}.`],
            ...value.statements.some(statement => statement.assignedProvider !== '') ? ['', `Models: ${value.statements.map(statement => `${statement.name} = ${
              statement.assignedProvider === '' ? 'moderator model'
                : statement.model === '' && statement.status === 'ok' ? `moderator model (${statement.assignedProvider}/${statement.assignedModel} unavailable)`
                  : `${statement.assignedProvider}/${statement.assignedModel}`}`).join('; ')}.`] : [],
            '',
            `Next (ROUND ${value.round} SYNC): verify new empirical claims only if permitted and tools are available (via \`web_search\`/\`web_fetch\` or local \`read\`/\`read_file\`), then call ${BOARD_TOOL_NAME} for round ${value.round} with \`cruxes\` (changed/new cruxes only, reusing exact ids; keep <= ${MAX_ACTIVE_CRUXES} active), \`effects\`, \`graphNodes\` (2-12), \`graphEdges\` (0-16), \`tensionAxis\`, \`stances\`, and \`factChecks\` (use stable id without fc-r<N>- prefix). If ${BOARD_TOOL_NAME} rejects arguments, fix and retry ONLY ${BOARD_TOOL_NAME} — do not re-run ${ROUND_TOOL_NAME}.`,
          ].join('\n'),
        }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(rawArgs, exec) {
      const parent = exec.agent
      if (parent === undefined) throw new Error(`${ROUND_TOOL_NAME} requires a calling agent`)
      if (ctx.subagents.getProvider(config.provider) === undefined) {
        throw new Error(`${ROUND_TOOL_NAME}: subagent provider "${config.provider}" is not available in this profile`)
      }
      const callId = typeof exec.callId === 'string' ? exec.callId : ''
      const session = parent.session
      if (!session) throw new Error(`${ROUND_TOOL_NAME} requires a session`)
      const sessionId = typeof session.id === 'string' ? session.id : ''
      const state = record.stateOf(session)
      const history = state.rounds
      const priorTemplateId = resolveEffectiveTemplateId(state)
      const inheritedModerator = !scix && history.length === 0 && resolveModelPool(ctx, config).length === 0
        ? resolveModeratorModelLabel(exec) : ''
      const args = validateRoundArgs(rawArgs, { priorTemplateId, isFirstRound: history.length === 0, inheritedModerator })
      const effectiveTemplate = getScientificTemplate(args.templateId)
      const resolvedOpeningQuestionType = args.questionType ?? (QUESTION_TYPES.includes(state.questionType) ? state.questionType : effectiveTemplate?.defaultQuestionType)
      if (scix && history.length && state.boards.at(-1)?.scixPlan) {
        if (history.at(-1).round !== state.boards.at(-1).round) throw new Error('Sync the previous round board before continuing.')
        if (!(state.gates.scixThrough > history.at(-1).round)) throw new Error('Wait for a fresh human reply before another round. Do not exceed the approved plan.')
      }
      const capabilities = detectHostCapabilities(ctx, exec)
      if (history.length === 0 && config.autoApproveOpening !== true) {
        const gates = getLifecycleGates(session, state)
        if (!gates.modelsChecked) {
          throw new Error(`${ROUND_TOOL_NAME}: opening gate blocked — call ${MODELS_TOOL_NAME} first, then propose the roster and wait for explicit user confirmation before starting Round 1.`)
        }
        if (!gates.rosterConfirmed) {
          const channel = capabilities.askUserQuestion
            ? 'ask_user_question (or explicit user confirmation message)'
            : 'an explicit user confirmation message after presenting the proposed roster'
          throw new Error(`${ROUND_TOOL_NAME}: opening gate blocked — wait for explicit user confirmation of the proposed panel roster and questionType via ${channel} before starting Round 1.`)
        }
        if (gates.openingProposedQuestionType && resolvedOpeningQuestionType && resolvedOpeningQuestionType !== gates.openingProposedQuestionType && !gates.openingApprovedCustom) {
          throw new Error(`${ROUND_TOOL_NAME}: opening gate blocked — approved questionType was "${gates.openingProposedQuestionType}", not "${resolvedOpeningQuestionType}". Re-confirm with the user before changing questionType.`)
        }
        if (gates.openingProposedText && !gates.openingApprovedCustom) {
          const proposedLower = gates.openingProposedText.toLowerCase()
          const bulletMatches = gates.openingProposedText.match(/(?:^|\n)\s*(?:\d+[.)、]|[-*•])\s*\S+/gu) || []
          const seatMatched = args.speakers.some((sp) => {
            const nameLower = String(sp?.name || '').trim().toLowerCase()
            const idLower = String(sp?.id || '').trim().toLowerCase()
            return (nameLower.length >= 2 && proposedLower.includes(nameLower))
              || (idLower.length >= 2 && proposedLower.includes(idLower))
          })
          if (bulletMatches.length >= 2 && args.speakers.length > 0 && !seatMatched) {
            throw new Error(`${ROUND_TOOL_NAME}: opening gate blocked — proposed roster does not match the speakers passed to Round 1. Re-confirm the updated roster with the user first.`)
          }
        }
      }
      const questionType = resolvedOpeningQuestionType
      const priorPanel = new Map()
      for (const prev of history) {
        for (const seat of prev.panel || []) {
          const prevSeat = priorPanel.get(seat.id) || { dossier: '' }
          if (typeof seat.dossier === 'string' && seat.dossier !== '') {
            priorPanel.set(seat.id, { dossier: seat.dossier })
          } else if (!priorPanel.has(seat.id)) {
            priorPanel.set(seat.id, prevSeat)
          }
        }
      }
      const effectiveSpeakers = args.speakers.map((speaker) => {
        const dossier = speaker.dossier !== '' ? speaker.dossier : (priorPanel.get(speaker.id)?.dossier ?? '')
        return { ...speaker, dossier }
      })
      const priorEvidencePack = (() => {
        for (let i = history.length - 1; i >= 0; i -= 1) {
          if (Array.isArray(history[i]?.evidencePack) && history[i].evidencePack.length > 0) {
            return history[i].evidencePack
          }
        }
        return []
      })()
      const effectiveEvidencePack = Array.isArray(args.evidencePack) && args.evidencePack.length > 0
        ? args.evidencePack
        : normalizeEvidencePack(priorEvidencePack, new Set(effectiveSpeakers.map(s => s.id)))
      const reservation = reserveRound(session, callId, history)
      const pendingInputs = peekPendingUserInputs(session, callId, state)
      let resolvedUserInput = args.context.userInput
      if (pendingInputs.length > 0) {
        const missing = pendingInputs.filter(text => !isTextConsumedIn(text, resolvedUserInput))
        if (missing.length > 0) {
          resolvedUserInput = resolvedUserInput === ''
            ? missing.join('\n\n')
            : `${resolvedUserInput}\n\n${missing.join('\n\n')}`
        }
      }
      const effectiveContext = { ...args.context, userInput: reportContribution(resolvedUserInput) }
      const roundStartMs = Date.now()
      const statements = []
      const sessionOpeningTexts = peekOpeningHumanTexts(session)
      const resolvedBudget = resolveLengthBudget(args, history, sessionOpeningTexts)
      const effectiveLengthGuidance = args.lengthGuidance || resolvedBudget?.raw || ''
      try {
        const round = history.reduce((max, item) => Math.max(max, Number.isInteger(item.round) ? item.round : 0), 0) + 1
        const { pool, source } = await guestModelOptions(ctx, config)
        const routes = assignRoutes(effectiveSpeakers, history, pool, scix && source !== 'preset_config')
        const liveRoster = effectiveSpeakers.map((s, idx) => ({ id: s.id, name: s.name, stance: s.stance, seatIndex: idx }))
        const speakerStates = Object.fromEntries(effectiveSpeakers.map(s => [
          s.id,
          { phase: args.mode === 'blind-audit' ? 'speaking' : 'waiting', usedFallback: false, replyTo: [], interactionKind: '' },
        ]))
        const verifiedSources = []
        const seenVerifiedSrc = new Set()
        for (const pb of state?.boards || []) {
          for (const fc of pb?.factChecks || []) {
            if (fc?.status !== 'verified' || typeof fc.source !== 'string') continue
            const src = fc.source.trim()
            if (src === '' || /^anchor:/iu.test(src) || !isLocatableFactSource(src) || seenVerifiedSrc.has(src)) continue
            seenVerifiedSrc.add(src)
            verifiedSources.push({ claim: String(fc.claim || '').trim(), source: src, note: String(fc.note || '').trim() })
          }
        }
        const effectiveRoundArgs = {
          ...args,
          context: effectiveContext,
          ...effectiveLengthGuidance ? { lengthGuidance: effectiveLengthGuidance } : {},
          ...effectiveEvidencePack.length > 0 ? { evidencePack: effectiveEvidencePack } : {},
          ...verifiedSources.length > 0 ? { verifiedSources } : {},
          speakers: effectiveSpeakers,
        }
        const runParallelWave = args.mode === 'blind-audit' || (config.parallelRounds && round >= 2)
        if (runParallelWave) {
          publishRoundProgress(sessionId, callId, {
            round,
            mode: args.mode,
            topic: args.topic,
            question: args.question,
            activeSpeakerId: effectiveSpeakers[0]?.id ?? '',
            activeSpeakerName: effectiveSpeakers[0]?.name ?? '',
            roster: liveRoster,
            speakerStates: { ...speakerStates },
            statements: [],
          })
          const blindResults = await Promise.all(effectiveSpeakers.map(async (speaker, index) => {
            const route = routes[index]
            const speakStartMs = Date.now()
            const spoken = await speak(
              parent,
              effectiveRoundArgs,
              speaker,
              route,
              round,
              history,
              [],
              exec.signal,
              (phase) => {
                if (phase === 'fallback') {
                  speakerStates[speaker.id] = { ...speakerStates[speaker.id], phase: 'fallback', usedFallback: true }
                  publishRoundProgress(sessionId, callId, {
                    round,
                    mode: args.mode,
                    topic: args.topic,
                    question: args.question,
                    activeSpeakerId: speaker.id,
                    activeSpeakerName: speaker.name,
                    roster: liveRoster,
                    speakerStates: { ...speakerStates },
                    statements: [...statements],
                  })
                }
              },
            )
            const usedFallback = Boolean(spoken.status === 'ok' && route && spoken.model === '')
            speakerStates[speaker.id] = {
              phase: spoken.status === 'ok' ? 'done' : 'error',
              usedFallback,
              replyTo: [],
              interactionKind: '',
            }
            const entry = {
              id: speaker.id,
              name: speaker.name,
              stance: speaker.stance,
              ...spoken,
              assignedProvider: route?.provider ?? '',
              assignedModel: route?.model ?? '',
              durationMs: Math.max(0, Date.now() - speakStartMs),
            }
            statements.push(entry)
            const nextPending = effectiveSpeakers.find(s => speakerStates[s.id]?.phase === 'speaking' || speakerStates[s.id]?.phase === 'fallback')
            publishRoundProgress(sessionId, callId, {
              round,
              mode: args.mode,
              topic: args.topic,
              question: args.question,
              activeSpeakerId: nextPending?.id ?? '',
              activeSpeakerName: nextPending?.name ?? '',
              roster: liveRoster,
              speakerStates: { ...speakerStates },
              statements: [...statements],
            })
            return entry
          }))
          statements.length = 0
          statements.push(...blindResults)
        } else {
          for (const [index, speaker] of effectiveSpeakers.entries()) {
            speakerStates[speaker.id] = { phase: 'speaking', usedFallback: false, replyTo: [], interactionKind: '' }
            publishRoundProgress(sessionId, callId, {
              round,
              mode: args.mode,
              topic: args.topic,
              question: args.question,
              activeSpeakerId: speaker.id,
              activeSpeakerName: speaker.name,
              roster: liveRoster,
              speakerStates: { ...speakerStates },
              statements: [...statements],
            })
            const route = routes[index]
            const speakStartMs = Date.now()
            const spoken = await speak(
              parent,
              effectiveRoundArgs,
              speaker,
              route,
              round,
              history,
              statements,
              exec.signal,
              (phase) => {
                if (phase === 'fallback') {
                  speakerStates[speaker.id] = { ...speakerStates[speaker.id], phase: 'fallback', usedFallback: true }
                  publishRoundProgress(sessionId, callId, {
                    round,
                    mode: args.mode,
                    topic: args.topic,
                    question: args.question,
                    activeSpeakerId: speaker.id,
                    activeSpeakerName: speaker.name,
                    roster: liveRoster,
                    speakerStates: { ...speakerStates },
                    statements: [...statements],
                  })
                }
              },
            )
            const interactions = spoken.status === 'ok'
              ? extractStatementInteractions(spoken.body, spoken.tldr, speaker.id, effectiveSpeakers)
              : { replyTo: [], interactionKind: '' }
            const usedFallback = Boolean(spoken.status === 'ok' && route && spoken.model === '')
            speakerStates[speaker.id] = {
              phase: spoken.status === 'ok' ? 'done' : 'error',
              usedFallback,
              replyTo: interactions.replyTo,
              interactionKind: interactions.interactionKind,
            }
            statements.push({
              id: speaker.id, name: speaker.name, stance: speaker.stance, ...spoken,
              assignedProvider: route?.provider ?? '', assignedModel: route?.model ?? '',
              durationMs: Math.max(0, Date.now() - speakStartMs),
              ...interactions.replyTo.length > 0 ? { replyTo: interactions.replyTo } : {},
              ...interactions.interactionKind ? { interactionKind: interactions.interactionKind } : {},
            })
            publishRoundProgress(sessionId, callId, {
              round,
              mode: args.mode,
              topic: args.topic,
              question: args.question,
              activeSpeakerId: effectiveSpeakers[index + 1]?.id ?? '',
              activeSpeakerName: effectiveSpeakers[index + 1]?.name ?? '',
              roster: liveRoster,
              speakerStates: { ...speakerStates },
              statements: [...statements],
            })
          }
        }
        if (statements.every(statement => statement.status !== 'ok')) {
          throw new Error(`${ROUND_TOOL_NAME}: no participant could speak — ${statements[0].body}`)
        }
        if (record.stateOf(session).rounds.some(saved => saved.round >= round)) {
          throw new Error(`${ROUND_TOOL_NAME}: the discussion advanced before this round could be saved`)
        }
        return {
          kind: ROUND_META_KIND,
          round,
          ...questionType === undefined ? {} : { questionType },
          ...args.templateId ? { templateId: args.templateId } : {},
          ...effectiveLengthGuidance === '' ? {} : { lengthGuidance: effectiveLengthGuidance },
          durationMs: Math.max(0, Date.now() - roundStartMs),
          mode: args.mode,
          topic: args.topic,
          question: args.question,
          panel: effectiveSpeakers.map(({ id, name, stance, introduction, dossier }) => ({ id, name, stance, introduction, dossier })),
          context: effectiveContext,
          ...effectiveEvidencePack.length > 0 ? { evidencePack: effectiveEvidencePack } : {},
          statements,
        }
      } finally {
        clearRoundProgress(sessionId, callId)
        reservation.running = false
      }
    },
  }

  const boardDefinition = {
    ...boardToolSchema,
    output: {
      schema: boardOutputSchema,
      render(_args, value) {
        return [{
          type: 'text',
          text: [
            ...(value.goalHint ? [value.goalHint] : []),
            `Right Sidebar workbench synced for Round ${value.round} (projection "${PROJECTION_KEY}").`,
            'The user can inspect the relationship graph (SVG & text), stance trajectories, unexplored questions, and fact-checks directly in the Right Sidebar.',
            ...(value.zeroSearchWarning
              ? [`Per-round search note: no new \`web_search\` was logged between Round ${value.round} and this board sync; only if the user permits retrieval, run at least 1 fresh \`web_search\` on subsequent rounds.`]
              : []),
            ...(Array.isArray(value.warnings) && value.warnings.length > 0
              ? [`Board archived on first try with normalization note(s) (do NOT re-call ${BOARD_TOOL_NAME} for this round): ${value.warnings.join(' | ')}`]
              : []),
            ...(value.convergenceHint?.converged
              ? ['Convergence note (advisory only): all active cruxes are settled with no failed seats, disputed evidence, or pending user input. Consider offering "结束讨论并生成报告" as the recommended option (never auto-stop without user confirmation or goal plan completion).']
              : []),
            ...(value.goalHint
              ? []
              : [
                  'Interactive turn: summarize in 2–4 sentences in the main chat and call `ask_user_question` with a single combined card (default option naming the proposed next question + optional free-text view, or wrap up). Wait before starting another round.',
                  'Autonomous `<goal_round>` turn: do NOT call `ask_user_question`. End the turn to continue to the next planned round, or on the final round save the draft with `roundtable_sidebar_report` and call `update_goal(complete)`, or call `update_goal(blocked)` if human-only information is missing.',
                ]),
          ].join(' '),
        }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(rawArgs, exec) {
      const session = exec?.agent?.session
      const state = session !== undefined ? record.stateOf(session) : undefined
      const sessionRounds = Array.isArray(state?.rounds) ? state.rounds : []
      const defaultRound = session !== undefined
        ? inferDefaultBoardRound(rawArgs, sessionRounds, state?.boards ?? [])
        : undefined
      const activeEvidencePack = (() => {
        for (let i = sessionRounds.length - 1; i >= 0; i -= 1) {
          if (Array.isArray(sessionRounds[i]?.evidencePack) && sessionRounds[i].evidencePack.length > 0) {
            return sessionRounds[i].evidencePack
          }
        }
        return []
      })()
      const attachedAnchorTokens = evidencePackAnchorTokens(activeEvidencePack)
      const observedSessionSources = session === undefined
        ? new Set()
        : new Set([...(state?.telemetry?.observedSources ?? []), ...getObservedSessionSources(session), ...attachedAnchorTokens])
      const searchCountInRound = session === undefined ? 0 : getSearchesInCurrentRound(session)
      const localReadCountInRound = session === undefined ? 0 : getLocalFileReadsInCurrentRound(session)
      const observedCurrentRoundSources = session === undefined
        ? null
        : new Set([...getObservedSearchSourcesInRound(session), ...getObservedLocalFileSources(session), ...attachedAnchorTokens])
      const hasSearchEvidence = session === undefined
        ? true
        : (searchCountInRound > 0 || localReadCountInRound > 0 || attachedAnchorTokens.length > 0 || observedSessionSources.size > 0)
      const board = validateBoardArgs(rawArgs, state?.boards ?? [], {
        preserveUnresolvedEdges: true,
        defaultRound,
        healLiveInput: session !== undefined,
        hasSearchEvidence,
        observedSessionSources,
        observedCurrentRoundSources,
      })
      const capabilities = detectHostCapabilities(ctx, exec)
      let goalHint
      let loggedZeroSearch = false
      let verificationStatus = 'unsearched'
      if (session !== undefined) {
        const rounds = Array.isArray(state?.rounds) ? state.rounds : []
        if (rounds.length === 0) {
          throw new Error(`invalid arguments: cannot sync board for round ${board.round} before running ${ROUND_TOOL_NAME}`)
        }
        const matchedRound = rounds.find(r => r.round === board.round)
        if (matchedRound === undefined) {
          throw new Error(`invalid arguments: round ${board.round} has not run in this session (completed: ${rounds.map(r => r.round).join(', ')})`)
        }
        if (searchCountInRound > 0 && localReadCountInRound > 0) verificationStatus = 'verified_mixed'
        else if (searchCountInRound > 0) verificationStatus = 'verified_search'
        else if (localReadCountInRound > 0) verificationStatus = 'verified_local'
        else {
          verificationStatus = 'unsearched'
          loggedZeroSearch = !state?.gates?.retrievalDisabled
        }
        const cruxPatch = healAndValidateCruxPatch(rawArgs, board, state, matchedRound)
        if (cruxPatch.cruxes !== undefined) board.cruxes = cruxPatch.cruxes
        if (cruxPatch.effects !== undefined) board.effects = cruxPatch.effects
        if (cruxPatch.warnings.length > 0) {
          board.warnings = [...(board.warnings || []), ...cruxPatch.warnings]
        }
        const panelResolver = createPanelSpeakerResolver(rounds)
        const validSpeakerIds = panelResolver.validIds
        const filteredStances = []
        for (const [idx, s] of board.stances.entries()) {
          if (isNonPanelActor(s.id) || isNonPanelActor(s.name)) {
            board.warnings = [...(board.warnings || []), `stances.${idx}.id ("${s.id || s.name}") omitted non-panel participant from stance list.`]
            continue
          }
          if (s.id !== '') {
            const match = panelResolver.resolve(s.id) ?? (s.name ? panelResolver.resolve(s.name) : null)
            if (match) {
              if (match.id !== s.id && (match.kind === 'typo' || match.kind === 'alias')) {
                board.warnings = [...(board.warnings || []), `stances.${idx}.id ("${s.id}") auto-resolved to panel speaker "${match.id}" (${match.kind}).`]
              }
              s.id = match.id
            } else {
              throw new Error(`invalid arguments: "stances.${idx}.id" ("${s.id}") is not a participant in this session (${[...validSpeakerIds].join(', ')})`)
            }
          }
          filteredStances.push(s)
        }
        board.stances = filteredStances
        const parsedRawBoard = unwrapJsonObject(rawArgs)
        if (board.graphNodes.length === 0 && (!isRecord(parsedRawBoard) || parsedRawBoard.graphNodes === undefined)) {
          const priorBoardsPrefix = (state?.boards ?? []).filter(b => b.round < board.round)
          const projected = projectGraphFromLedger([...priorBoardsPrefix, board], board, rounds)
          board.graphNodes = projected.graphNodes
          board.graphEdges = projected.graphEdges
          if (board.graphNodes.length > 0) {
            board.graph = renderAsciiGraph(board.graphNodes, board.graphEdges)
          }
        }
        const priorBoardsForConv = (state?.boards ?? []).filter(b => b.round < board.round)
        const convergenceHint = computeConvergenceHint(
          { ...state, boards: [...priorBoardsForConv, board] },
          board,
          matchedRound,
        )
        for (const [idx, node] of board.graphNodes.entries()) {
          const nextSpeakers = []
          for (const spId of node.speakers) {
            if (isNonPanelActor(spId)) {
              board.warnings = [...(board.warnings || []), `graphNodes.${idx}.speakers omitted non-panel actor "${spId}".`]
              continue
            }
            const match = panelResolver.resolve(spId)
            if (match) {
              if (match.id !== spId && (match.kind === 'typo' || match.kind === 'alias')) {
                board.warnings = [...(board.warnings || []), `graphNodes.${idx}.speakers ("${spId}") auto-resolved to panel speaker "${match.id}" (${match.kind}).`]
              }
              nextSpeakers.push(match.id)
            } else {
              throw new Error(`invalid arguments: "graphNodes.${idx}.speakers" contains unknown speaker "${spId}" (${[...validSpeakerIds].join(', ')})`)
            }
          }
          node.speakers = [...new Set(nextSpeakers)]
        }
        const goalTurnRound = getOpenGoalTurnRound(session)
        const inferredExecuteTopic = !state?.questionType && !matchedRound?.questionType
          && /技术方案|实施方案|上线验收|验收标准|行动方案|工程方案|\bSOP\b|implementation\s+plan|rollout\s+plan/iu.test(`${board.topic} ${matchedRound?.topic || ''} ${matchedRound?.question || ''}`)
        if (scix && !capabilities.goal && (state.questionType === 'execute' || matchedRound?.questionType === 'execute')) {
          board.scixPlan = true
          const through = state.gates.scixThrough || 0
          if (through > board.round) {
            goalHint = 'Approved SciX plan through Round ' + through + '. Continue to the next round NOW in the same turn. Verify sources and save one board per round. No question card.'
          } else if (through === board.round && state.gates.scixAuto) {
            goalHint = 'Approved plan complete. Save a draft report now and STOP. Never auto-confirm or call ask_user_question.'
          } else {
            goalHint = 'STOP and wait for a human chat reply. No ask_user_question. Summarize, propose milestones, and offer 继续一轮, 结束讨论并生成报告 or the exact command 批准自动推进至第 ' + (board.round + 2) + ' 轮 (replace the number with the user-requested final round, 1 to 4 additional rounds).'
          }
        } else if (goalTurnRound > 0) {
          const maxGoalRounds = state?.goalProgress?.maxGoalRounds ?? 0
          const alreadyHadBoardThisRound = Array.isArray(state?.boards) && state.boards.some(b => b.round === board.round)
          goalHint = maxGoalRounds > 0 && goalTurnRound < maxGoalRounds
            ? `${alreadyHadBoardThisRound ? 'DUPLICATE BOARD CALL — ALREADY SAVED. ' : ''}GOAL ROUND ${goalTurnRound}/${maxGoalRounds} COMPLETE — Round ${board.round} board is SAVED. Call ZERO more tools in this turn (do NOT call roundtable_sidebar_board, roundtable_sidebar_round, roundtable_sidebar_report, web_search, update_goal, or ask_user_question). Output ONLY 2–3 plain-text progress sentences and finish your response now so DSH launches Goal Round ${goalTurnRound + 1}/${maxGoalRounds}.`
            : `FINAL GOAL ROUND ${goalTurnRound}/${maxGoalRounds || goalTurnRound} BOARD SAVED — Next call roundtable_sidebar_report({ status: "draft", questionType: "execute", ... }) with 2–3 concise one-sentence items per section (<= 140 chars each; use 「…」 instead of inner ASCII double quotes so JSON never breaks), then call get_goal() + update_goal(action: "complete"), write a brief plain-text closing note (NEVER call ask_user_question in <goal_round>), and end the turn.`
        } else if (board.round === 1 && (state?.questionType === 'execute' || matchedRound?.questionType === 'execute' || inferredExecuteTopic)) {
          if (capabilities.goal) {
            goalHint = '【硬性门禁 / MANDATORY FOR EXECUTE ROUND 1】Round 1 board is saved for an "execute" discussion. Next: write 2–4 sentences summarizing Round 1 tensions in the main chat, then call `ask_user_question` with ONE card whose `options` array MUST contain an option labeled `"批准多轮计划并自动推进"` (to arm `create_goal` for the remaining rounds and Action Report draft). NEVER omit `"批准多轮计划并自动推进"` or replace it with an alternate-angle option — if you also want to offer a mode shift, pass 4 options: [1] "按主持人建议继续（推荐）", [2] "批准多轮计划并自动推进", [3] optional mode shift (e.g. "换个追问角度（查默认前提 / 极端情形检验）"), [4] "结束讨论并生成报告". Wait for the user reply.'
          } else {
            goalHint = capabilities.askUserQuestion
              ? '【EXECUTE ROUND 1（逐轮推进）】Round 1 board is saved for an "execute" discussion. Goal auto-run tools are unavailable in this host, so advance interactively round-by-round: write 2–4 sentences summarizing Round 1 tensions in the main chat, then call `ask_user_question` with 3 options ([1] "按主持人建议继续（推荐）", [2] "换个追问角度（查默认前提 / 极端情形检验）", [3] "结束讨论并生成报告"). Wait for the user reply.'
              : '【EXECUTE ROUND 1（逐轮推进）】Round 1 board is saved for an "execute" discussion. Goal and question-card tools are unavailable in this host: write 2–4 sentences summarizing Round 1 tensions and propose the next focus, then wait for the user reply before advancing.'
          }
        }
      }
      return {
        kind: BOARD_META_KIND,
        ...board,
        ...(typeof convergenceHint !== 'undefined' && convergenceHint.converged ? { convergenceHint } : {}),
        ...(goalHint ? { goalHint } : {}),
        ...(loggedZeroSearch ? { zeroSearchWarning: true } : {}),
        verificationStatus,
      }
    },
  }

  const reportDefinition = {
    ...reportToolSchema,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { kind: { type: 'string', const: REPORT_META_KIND }, round: { type: 'integer' }, ...reportFields },
        required: ['kind', 'round', 'status', 'sections', 'graphNodeIds', 'userInput'],
      },
      render(_args, value) {
        const label = value.questionType === 'explore' ? 'Insight report' : 'Action report'
        const suffix = value.status === 'draft'
          ? scix
            ? 'The latest Report Card is the review control. Do NOT call ask_user_question or any more tools. Invite edits or explicit confirmation in plain text and END this turn. A new draft always needs fresh approval.'
            : (value.autonomousGoalDraft
              ? 'Draft saved inside autonomous <goal_round>. Next, call get_goal() and update_goal(action: "complete"), then write a plain-text closing summary and END THE TURN (NEVER call ask_user_question).'
              : 'A Report Card is now shown in the left chat and openable in the Right Sidebar "报告" view; ask the user with ask_user_question whether to revise any item or confirm.')
          : 'The confirmed report is available for HTML export in the Right Sidebar.'
        const detail = value.reviewVersion ? ' (v' + value.reviewVersion + ', ' + value.synthesisMode +
          (value.fallbackReason ? ', ' + value.fallbackReason : '') + ', limit ' + value.writerTimeoutMs + 'ms' +
          (value.reusedDraft ? ', reused approved draft' : '') + ')' : ''
        const recovery = value.status === 'draft' && value.synthesisMode === 'deterministic_fallback'
          ? ' Explicitly disclose the fallback and reason. Offer retrying just the report from this board, without new rounds, searches or assumed approval. With a question card include a retry option.' : ''
        return [{ type: 'text', text: `${label} ${value.status} saved${detail}. ${suffix}${recovery}` }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(raw, exec) {
      const session = exec?.agent?.session
      if (session === undefined) throw new Error(`${REPORT_TOOL_NAME} requires a session.`)
      const sessionId = typeof session.id === 'string' ? session.id : ''
      const callId = typeof exec.callId === 'string' ? exec.callId : ''
      const state = record.stateOf(session)
      const moderatorModel = resolveModeratorModelLabel(exec)
      const gates = getLifecycleGates(session, state)
      const parsedInput = unwrapJsonObject(raw)
      if (isRecord(parsedInput) && parsedInput.status === 'confirmed') {
        const latestRound = state?.rounds?.at(-1)?.round
        const latestBoardRound = state?.boards?.at(-1)?.round
        const alreadyConfirmed = Boolean(state?.report && state.report.round === latestRound && state.report.status === 'confirmed')
        if (!alreadyConfirmed) {
          if (gates.hasActiveGoalRound) {
            throw new Error(`${REPORT_TOOL_NAME}: cannot confirm the final report inside an autonomous <goal_round>. Save status: "draft", complete the goal, and wait for explicit user confirmation on a direct human turn.`)
          }
          if (!state?.report || !latestRound || latestBoardRound !== latestRound || state.report.round !== latestRound) {
            throw new Error('Save a draft before confirming the report.')
          }
          if (!gates.reportApproved || (gates.draftBoardRound > 0 && gates.draftBoardRound !== latestRound)) {
            throw new Error(`${REPORT_TOOL_NAME}: confirmation gate blocked — explicit user approval is required after the latest draft report is presented (via ask_user_question or an explicit confirmation message). Revising, cancelling, or continuing without explicit approval does not confirm the report.`)
          }
        }
      }
      const saved = saveReport(raw, state, { moderatorModel })
      if (saved.status === 'draft') {
        const expectedRound = saved.round
        const expectedDraftVersion = gates.draftReportVersion
        saved.reviewVersion = expectedDraftVersion + 1
        saved.writerTimeoutMs = resolveWriterTimeout(ctx, config)
        if (saved.synthesisMode === 'moderator') {
          // Grounded narrativeParagraphs already compiled deterministically in saveReport (0 writer subagent calls).
        } else if (exec?.agent) {
          const synth = await synthesizeDeepResearchMarkdown(
            ctx, config, exec.agent, state, saved, saved.authors || [], exec.signal,
            { sessionId, callId },
          )
          Object.assign(saved, { deepMarkdown:synth.markdown, synthesisMode:synth.synthesisMode })
          if (synth.fallbackReason) saved.fallbackReason = synth.fallbackReason
        } else {
          saved.synthesisMode = 'deterministic_fallback'
          saved.fallbackReason = 'writer_unavailable'
        }
        if (saved.templateId === 'target-go-nogo') {
          const attrReason = saved.synthesisMode === 'moderator' ? 'moderator_attribution' : 'writer_attribution'
          const checked = checkTemplateAttribution(state, saved, {
            markdown:saved.deepMarkdown, synthesisMode:saved.synthesisMode, fallbackReason:saved.fallbackReason,
          }, isEnglishReportContext(state), attrReason)
          saved.deepMarkdown = checked.markdown
          saved.synthesisMode = checked.synthesisMode
          if (checked.fallbackReason) saved.fallbackReason = checked.fallbackReason
        }
        const latestState = record.stateOf(session)
        const latestGates = getLifecycleGates(session, latestState)
        if (latestState?.rounds?.at(-1)?.round !== expectedRound
            || latestState?.boards?.at(-1)?.round !== expectedRound
            || latestState?.report?.status === 'confirmed'
            || latestGates.draftReportVersion !== expectedDraftVersion) {
          throw new Error(`${REPORT_TOOL_NAME}: report state advanced while synthesizing draft; re-run draft against the latest board.`)
        }
      }
      if (getOpenGoalTurnRound(session) > 0 && saved.status === 'draft') {
        saved.autonomousGoalDraft = true
      }
      return saved
    },
  }

  ctx.effect(() => ctx.tools.register(modelsDefinition), 'roundtableSidebar.modelsTool()')
  ctx.effect(() => ctx.tools.register(reportDefinition), 'roundtableSidebar.reportTool()')
  ctx.effect(() => ctx.tools.register(roundDefinition), 'roundtableSidebar.roundTool()')
  ctx.effect(() => ctx.tools.register(boardDefinition), 'roundtableSidebar.boardTool()')
}
