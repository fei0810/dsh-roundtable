/**
 * Moderator-side tools for `@insightpaper/dsh-roundtable-sidebar`:
 * - `roundtable_sidebar_round`: runs guest subagents sequentially, streaming per-speaker
 *   progress over ./live.js for both the left anchor card and Right Sidebar workbench.
 * - `roundtable_sidebar_board`: updates the persistent Right Sidebar board projection
 *   (evolving ASCII knowledge graph, core contradiction, blind spots, stance trajectories,
 *   and fact-checks) while keeping the left main conversation ultra-clean.
 */
import { loadSkill } from './skill/load.js'
import { clearRoundProgress, publishRoundProgress } from './live.js'
import {
  BOARD_META_KIND,
  PROJECTION_KEY,
  REPORT_META_KIND,
  REPORT_SECTIONS,
  ROUND_META_KIND,
  projectionDefinition,
  renderAsciiGraph,
} from './projection.js'

export const name = 'insightpaper-roundtable-sidebar-tools'
export const inject = ['tools', 'subagents', 'systemPrompt', 'sessionProjections']

const ROUND_TOOL_NAME = 'roundtable_sidebar_round'
const BOARD_TOOL_NAME = 'roundtable_sidebar_board'
const REPORT_TOOL_NAME = 'roundtable_sidebar_report'
const MAX_SPEAKERS = 5
const FULL_ROUNDS = 3
const runningRoundSessions = new Set()

const MODES = {
  free: 'Free debate. Respond to the question and to what the others have said.',
  steelman: 'Steelman round. First restate your main opponent\'s argument in the strongest form they would endorse. Then, on a new paragraph starting "However, I still disagree because:", give your specific remaining objection.',
  assumptions: 'Hidden assumption hunt. Name one premise that every position at this table, including yours, takes for granted, and explore what follows if it is false.',
  stress: 'Extreme scenario stress test. Apply your position to the scenario in the question and say honestly where it holds and where it breaks.',
  'so-what': 'Ground it in practice. Give one specific, actionable recommendation ("do X because Y") grounded in your position, and acknowledge the strongest objection raised against it in this discussion. Do not hedge with "it depends".',
}

const SHIFT_KINDS = ['new', 'unchanged', 'refined', 'shifted', 'conceded']
const FACT_STATUSES = ['verified', 'disputed', 'unverified']
const NODE_KINDS = ['question', 'position', 'tension', 'synthesis', 'assumption']
const NODE_STATUSES = ['steady', 'new', 'shifted']
const EDGE_KINDS = ['clashes', 'supports', 'derives', 'shifts']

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
  return { provider, guestPreset, guestModels }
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
  const selection = typeof ctx?.get === 'function' ? ctx.get('subagentModelSelection') : ctx?.subagentModelSelection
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

export function assignRoutes(speakers, history, pool) {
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
    return pool.length === 0 ? undefined : pool[seats.get(speaker.id) % pool.length]
  })
}

function statementText(statement) {
  const head = `【${statement.name}】${statement.action === '' ? '' : `【${statement.action}】`}`
  if (statement.status !== 'ok') return `${head} (did not speak this round: ${statement.body})`
  return `${head}: ${statement.body}${statement.tldr === '' ? '' : `\n\nTL;DR: ${statement.tldr}`}`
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

export function guestPrompt({ args, speaker, round, history, spoken }) {
  const others = args.speakers.filter(s => s.id !== speaker.id)
  const isVeryFirst = history.length === 0 && spoken.length === 0
  const engagementRules = isVeryFirst
    ? [
        '- You open the entire discussion: skip background overview and polite throat-clearing. Put forward your sharpest, most falsifiable core thesis and underlying mechanism so later participants have a clear claim to clash with.',
        '- If the moderator notes carry a contribution from the host (the user) or source facts, engage them directly as concrete stakes rather than staying abstract.',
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
        '- If the moderator notes carry a contribution from the host (the user), respond to it with the same intellectual respect and scrutiny as any participant.',
        '- Strictly avoid anti-patterns: no empty politeness ("X makes an interesting/insightful point, but..."), no sidestepping ("While others made good points, I want to focus on..."), no continuing an earlier monologue while ignoring what just happened, and never invent quotations, studies, or statistics for a real person. No summary of the discussion and no speaking for others.',
      ]

  return [
    `You are voicing ${speaker.name} at a moderated roundtable discussion.`,
    `Write in: ${args.language}`,
    '',
    `## Topic\n${args.topic}`,
    '',
    `## Your position\n${speaker.name} — ${speaker.stance}\nArgue from what ${speaker.name} actually held and wrote. You may concede or shift when another participant makes a point ${speaker.name} would genuinely accept; say so explicitly when you do.`,
    '',
    `## Other participants\n${others.length === 0 ? '(none this round)' : others.map(s => `- ${s.name} — ${s.stance}`).join('\n')}`,
    '',
    `## Discussion so far\n${renderHistory(history)}`,
    ...args.context?.userInput ? ['', '## User contribution (verbatim)', args.context.userInput] : [],
    ...args.notes === undefined || args.notes.trim() === '' ? [] : ['', `## Moderator notes\n${args.notes.trim()}`],
    '',
    `## Round ${round}\nModerator's question: ${args.question}`,
    `Mode: ${MODES[args.mode]}`,
    '',
    `## Already said this round\n${spoken.length === 0 ? '(You speak first.)' : spoken.map(statementText).join('\n\n')}`,
    '',
    '## How to respond',
    ...engagementRules,
    '',
    '## Format (exactly)',
    'Line 1: one action tag in the output language, in full-width brackets — 【Argue】/【论证】, 【Challenge】/【质疑】, 【Build】/【共建】, 【Reframe】/【重构】, 【Concede】/【让步】, or 【Steelman】/【钢人】.',
    'Then write the full contribution in first person, in Markdown. Start with a standalone sentence in **bold** that states your main claim.',
    'Put each part of the argument in its own short paragraph, separated by a blank line. Separate the reasoning, evidence or examples, direct replies, and limitations when they cover different points. Aim for one idea and roughly 1–3 sentences per paragraph. Add paragraphs as needed to preserve the substance and nuance.',
    'Use **bold** selectively for a decisive distinction, piece of evidence, or caveat. If you have several parallel points, use a short list. Keep emphasis sparse and keep the discussion in your own voice.',
    'Last line: `TL;DR: ` followed by one sentence.',
    'Output nothing else — no name header, no preamble.',
  ].join('\n')
}

export function parseReply(text) {
  let body = text.trim()
  let action = ''
  const tag = /^\s*(?:[*_]{0,2}【[^】\n]{1,40}】[*_]{0,2}\s*)?[*_]{0,2}【([^】\n]{1,16})】[*_]{0,2}\s*[:：]?\s*/u.exec(body)
  if (tag !== null) {
    action = tag[1].trim()
    body = body.slice(tag[0].length)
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

function optionalString(value, path, max) {
  if (value === undefined) return ''
  if (typeof value !== 'string') throw new Error(`invalid arguments: "${path}" must be a string`)
  return value.trim().slice(0, max)
}

function verbatim(value, path, max) {
  return value === undefined || value === '' ? '' : requireString(value, path, max)
}

function validateRoundArgs(raw) {
  if (!isRecord(raw)) throw new Error('invalid arguments: expected an object')
  const mode = raw.mode === undefined ? 'free' : raw.mode
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) {
    throw new Error(`invalid arguments: "mode" must be one of ${Object.keys(MODES).join(', ')}`)
  }
  if (!Array.isArray(raw.speakers) || raw.speakers.length === 0 || raw.speakers.length > MAX_SPEAKERS) {
    throw new Error(`invalid arguments: "speakers" must list 1-${MAX_SPEAKERS} participants`)
  }
  const seen = new Set()
  const speakers = raw.speakers.map((speaker, index) => {
    if (!isRecord(speaker)) throw new Error(`invalid arguments: "speakers.${index}" must be an object`)
    const id = requireString(speaker.id, `speakers.${index}.id`, 24)
    if (!/^[a-z][a-z0-9-]*$/u.test(id)) throw new Error(`invalid arguments: "speakers.${index}.id" must be lower-case letters, digits, and hyphens, starting with a letter`)
    if (seen.has(id)) throw new Error(`invalid arguments: duplicate speaker id "${id}"`)
    seen.add(id)
    const hasProvider = speaker.provider !== undefined && speaker.provider !== ''
    const hasModel = speaker.model !== undefined && speaker.model !== ''
    if (hasProvider !== hasModel) throw new Error(`invalid arguments: "speakers.${index}" needs both provider and model, or neither`)
    return {
      id,
      name: requireString(speaker.name, `speakers.${index}.name`, 80),
      stance: requireString(speaker.stance, `speakers.${index}.stance`, 600),
      introduction: verbatim(speaker.introduction, `speakers.${index}.introduction`, 1000),
      ...hasProvider ? { route: {
        provider: requireString(speaker.provider, `speakers.${index}.provider`, 200),
        model: requireString(speaker.model, `speakers.${index}.model`, 200),
      } } : {},
    }
  })
  if (raw.notes !== undefined && typeof raw.notes !== 'string') throw new Error('invalid arguments: "notes" must be a string')
  return {
    topic: requireString(raw.topic, 'topic', 2000),
    question: requireString(raw.question, 'question', 2000),
    language: requireString(raw.language, 'language', 40),
    mode,
    speakers,
    context: {
      userInput: verbatim(raw.userInput, 'userInput', 24000),
      direction: verbatim(raw.direction, 'direction', 4000),
      rosterDecision: verbatim(raw.rosterDecision, 'rosterDecision', 4000),
    },
    notes: raw.notes === undefined ? undefined : raw.notes.slice(0, 8000),
  }
}

export function validateBoardArgs(raw) {
  if (!isRecord(raw)) throw new Error('invalid arguments: expected an object')
  const round = Number(raw.round)
  if (!Number.isInteger(round) || round < 1 || round > 99) {
    throw new Error('invalid arguments: "round" must be an integer between 1 and 99')
  }
  const blindSpots = []
  if (raw.blindSpots !== undefined) {
    if (!Array.isArray(raw.blindSpots)) throw new Error('invalid arguments: "blindSpots" must be an array')
    if (raw.blindSpots.length > 6) throw new Error('invalid arguments: "blindSpots" supports at most 6 entries')
    for (const item of raw.blindSpots) {
      if (typeof item !== 'string') throw new Error('invalid arguments: every "blindSpots" entry must be a string')
      if (item.trim() !== '') blindSpots.push(item.trim().slice(0, 500))
    }
  }
  let tensionAxis
  if (raw.tensionAxis !== undefined) {
    if (!isRecord(raw.tensionAxis)) throw new Error('invalid arguments: "tensionAxis" must be an object')
    const axisId = optionalString(raw.tensionAxis.id, 'tensionAxis.id', 40)
    tensionAxis = {
      ...axisId === '' ? {} : { id: axisId },
      left: requireString(raw.tensionAxis.left, 'tensionAxis.left', 80).trim(),
      right: requireString(raw.tensionAxis.right, 'tensionAxis.right', 80).trim(),
    }
  }
  const stances = []
  if (raw.stances !== undefined) {
    if (!Array.isArray(raw.stances)) throw new Error('invalid arguments: "stances" must be an array')
    if (raw.stances.length > MAX_SPEAKERS + 2) {
      throw new Error(`invalid arguments: "stances" supports at most ${MAX_SPEAKERS + 2} entries`)
    }
    for (const [index, entry] of raw.stances.entries()) {
      if (!isRecord(entry)) throw new Error(`invalid arguments: "stances.${index}" must be an object`)
      const shift = entry.shift === undefined ? 'unchanged' : entry.shift
      if (typeof shift !== 'string' || !SHIFT_KINDS.includes(shift)) {
        throw new Error(`invalid arguments: "stances.${index}.shift" must be one of ${SHIFT_KINDS.join(', ')}`)
      }
      let position
      if (entry.position !== undefined) {
        if (typeof entry.position !== 'number' || !Number.isFinite(entry.position)) {
          throw new Error(`invalid arguments: "stances.${index}.position" must be a finite number (0-100)`)
        }
        position = Math.max(0, Math.min(100, Math.round(entry.position)))
      }
      stances.push({
        id: optionalString(entry.id, `stances.${index}.id`, 24),
        name: requireString(entry.name, `stances.${index}.name`, 80),
        stance: requireString(entry.stance, `stances.${index}.stance`, 500),
        shift,
        delta: optionalString(entry.delta, `stances.${index}.delta`, 400),
        ...position === undefined ? {} : { position },
      })
    }
  }
  const graphNodes = []
  const nodeIds = new Set()
  if (raw.graphNodes !== undefined) {
    if (!Array.isArray(raw.graphNodes)) throw new Error('invalid arguments: "graphNodes" must be an array')
    if (raw.graphNodes.length > 12) throw new Error('invalid arguments: "graphNodes" supports at most 12 nodes')
    if (raw.graphNodes.length === 1) throw new Error('invalid arguments: "graphNodes" must contain 0 or 2-12 nodes')
    for (const [index, entry] of raw.graphNodes.entries()) {
      if (!isRecord(entry)) throw new Error(`invalid arguments: "graphNodes.${index}" must be an object`)
      const id = requireString(entry.id, `graphNodes.${index}.id`, 32).trim()
      if (nodeIds.has(id)) throw new Error(`invalid arguments: duplicate graphNodes id "${id}"`)
      nodeIds.add(id)
      const kind = entry.kind === undefined ? 'position' : entry.kind
      if (typeof kind !== 'string' || !NODE_KINDS.includes(kind)) {
        throw new Error(`invalid arguments: "graphNodes.${index}.kind" must be one of ${NODE_KINDS.join(', ')}`)
      }
      const status = entry.status === undefined ? 'steady' : entry.status
      if (typeof status !== 'string' || !NODE_STATUSES.includes(status)) {
        throw new Error(`invalid arguments: "graphNodes.${index}.status" must be one of ${NODE_STATUSES.join(', ')}`)
      }
      const speakers = Array.isArray(entry.speakers)
        ? entry.speakers.filter(s => typeof s === 'string' && s.trim() !== '').map(s => s.trim().slice(0, 40))
        : []
      if (speakers.length > MAX_SPEAKERS) {
        throw new Error(`invalid arguments: "graphNodes.${index}.speakers" supports at most ${MAX_SPEAKERS} speaker ids`)
      }
      graphNodes.push({
        id,
        label: requireString(entry.label, `graphNodes.${index}.label`, 80).trim(),
        detail: optionalString(entry.detail, `graphNodes.${index}.detail`, 500),
        kind,
        status,
        speakers,
      })
    }
  }
  const graphEdges = []
  if (raw.graphEdges !== undefined) {
    if (!Array.isArray(raw.graphEdges)) throw new Error('invalid arguments: "graphEdges" must be an array')
    if (raw.graphEdges.length > 16) throw new Error('invalid arguments: "graphEdges" supports at most 16 edges')
    if (graphNodes.length === 0 && raw.graphEdges.length > 0) {
      throw new Error('invalid arguments: "graphEdges" requires "graphNodes"')
    }
    for (const [index, entry] of raw.graphEdges.entries()) {
      if (!isRecord(entry)) throw new Error(`invalid arguments: "graphEdges.${index}" must be an object`)
      const kind = entry.kind === undefined ? 'derives' : entry.kind
      if (typeof kind !== 'string' || !EDGE_KINDS.includes(kind)) {
        throw new Error(`invalid arguments: "graphEdges.${index}.kind" must be one of ${EDGE_KINDS.join(', ')}`)
      }
      const from = requireString(entry.from, `graphEdges.${index}.from`, 32).trim()
      const to = requireString(entry.to, `graphEdges.${index}.to`, 32).trim()
      if (!nodeIds.has(from)) throw new Error(`invalid arguments: "graphEdges.${index}.from" references unknown node "${from}"`)
      if (!nodeIds.has(to)) throw new Error(`invalid arguments: "graphEdges.${index}.to" references unknown node "${to}"`)
      if (from === to) throw new Error(`invalid arguments: "graphEdges.${index}" cannot self-loop on "${from}"`)
      graphEdges.push({
        from,
        to,
        label: optionalString(entry.label, `graphEdges.${index}.label`, 40),
        kind,
      })
    }
  }
  const factChecks = []
  if (raw.factChecks !== undefined) {
    if (!Array.isArray(raw.factChecks)) throw new Error('invalid arguments: "factChecks" must be an array')
    if (raw.factChecks.length > 12) throw new Error('invalid arguments: "factChecks" supports at most 12 entries')
    for (const [index, entry] of raw.factChecks.entries()) {
      if (!isRecord(entry)) throw new Error(`invalid arguments: "factChecks.${index}" must be an object`)
      const status = typeof entry.status === 'string' && FACT_STATUSES.includes(entry.status) ? entry.status : 'unverified'
      const source = optionalString(entry.source, `factChecks.${index}.source`, 300)
      if (status === 'verified' && source === '') {
        throw new Error(`invalid arguments: "factChecks.${index}.source" is required when status is "verified" (use "unverified" when unverified)`)
      }
      const id = optionalString(entry.id, `factChecks.${index}.id`, 40)
      factChecks.push({
        ...id === '' ? {} : { id },
        claim: requireString(entry.claim, `factChecks.${index}.claim`, 500),
        status,
        note: optionalString(entry.note, `factChecks.${index}.note`, 600),
        source,
      })
    }
  }
  const coreContradiction = requireString(raw.coreContradiction, 'coreContradiction', 800)
  const graph = graphNodes.length > 0
    ? renderAsciiGraph(graphNodes, graphEdges)
    : requireString(raw.graph, 'graph', 6000).trim()
  return {
    round,
    topic: optionalString(raw.topic, 'topic', 2000),
    synthesis: requireString(raw.synthesis, 'synthesis', 1600),
    coreContradiction,
    ...tensionAxis === undefined ? {} : { tensionAxis },
    blindSpots,
    nextQuestion: optionalString(raw.nextQuestion, 'nextQuestion', 800),
    graph,
    graphNodes,
    graphEdges,
    stances,
    factChecks,
  }
}

const STRING = { type: 'string' }

const roundToolSchema = {
  name: ROUND_TOOL_NAME,
  description: 'Run one roundtable round for the Right Sidebar workbench after the user confirms the roster (round 1) or chooses how to proceed (later rounds). Each guest speaks through their own subagent while a compact TL;DR appears in chat. Carry the user’s contributions into notes verbatim. Next call `roundtable_sidebar_board`.',
  parameters: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: 'The discussion topic, stated consistently across rounds.' },
      question: { type: 'string', description: 'The guiding question or stress-test scenario for this round.' },
      language: { type: 'string', description: 'Output language matching the user, such as "中文" or "English".' },
      mode: {
        type: 'string',
        enum: Object.keys(MODES),
        description: 'Round format; defaults to free. steelman / assumptions / stress / so-what.',
      },
      speakers: {
        type: 'array',
        description: `Participants in speaking order, 1-${MAX_SPEAKERS}. Keep ids stable across rounds and vary speaking order.`,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable short id (lower-case letters, digits, hyphens).' },
            name: { type: 'string', description: 'Display name in discussion language.' },
            stance: { type: 'string', description: 'One or two sentences summarizing current stance.' },
            introduction: { type: 'string', description: 'Opening expertise and reason for inviting this simulated perspective. Repeat for new seats.' },
            provider: { type: 'string', description: 'Explicit LLM provider id when requested by user; requires model.' },
            model: { type: 'string', description: 'Explicit model id when requested by user; requires provider.' },
          },
          required: ['id', 'name', 'stance'],
          additionalProperties: false,
        },
      },
      userInput: { type: 'string', description: "User's substantive contribution verbatim. Copy from the chat; omit when absent." },
      direction: { type: 'string', description: "The agreed change in direction for this round, distinct from the user's substantive contribution." },
      rosterDecision: { type: 'string', description: "How the user confirmed or changed the roster, including adds and replacements." },
      notes: {
        type: 'string',
        description: 'Other relevant context: core contradiction, blind spots, source excerpts, and verified facts. Use userInput for the verbatim user contribution.',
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
    mode: STRING,
    topic: STRING,
    question: STRING,
    panel: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'stance', 'introduction'],
        properties: { id: STRING, name: STRING, stance: STRING, introduction: STRING },
      },
    },
    context: {
      type: 'object',
      additionalProperties: false,
      required: ['userInput', 'direction', 'rosterDecision'],
      properties: { userInput: STRING, direction: STRING, rosterDecision: STRING },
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
        },
      },
    },
  },
}

const boardToolSchema = {
  name: BOARD_TOOL_NAME,
  description: 'Sync the synthesis, tensions, graph, stances, and fact-checks to the persistent Right Sidebar after `roundtable_sidebar_round`. Then summarize concisely and ask for the user’s own view and next direction before proceeding.',
  parameters: {
    type: 'object',
    properties: {
      round: { type: 'integer', description: 'Round number just completed (>= 1).' },
      topic: { type: 'string', description: 'Discussion topic title.' },
      synthesis: { type: 'string', description: 'Concise 2-4 sentence moderator takeaway for the round.' },
      coreContradiction: { type: 'string', description: 'The fundamental assumption/mechanism contradiction surfaced this round.' },
      blindSpots: { type: 'array', items: STRING, description: '1-3 meaningful blind spots shared across speakers.' },
      nextQuestion: { type: 'string', description: 'Deeper next guiding question stemming from the contradiction.' },
      tensionAxis: {
        type: 'object',
        description: 'Two opposing poles defining the core tension spectrum (0 = left pole, 100 = right pole). Keep `id` stable across rounds on the same axis.',
        properties: {
          id: { type: 'string', description: 'Stable axis slug across rounds (e.g. "retrieval-vs-synthesis").' },
          left: { type: 'string', description: 'Left pole label (short, max 80 chars).' },
          right: { type: 'string', description: 'Right pole label (short, max 80 chars).' },
        },
        required: ['left', 'right'],
        additionalProperties: false,
      },
      graph: { type: 'string', description: 'Legacy input for unstructured boards. Omit this field when submitting graphNodes and graphEdges; the plugin renders ASCII from those fields.' },
      graphNodes: {
        type: 'array',
        description: 'Structured nodes (2-12 items, unique ids) for both graph views. Supply data only; do not add diagram characters or line breaks in labels.',
        items: {
          type: 'object',
          properties: {
            id: STRING,
            label: { type: 'string', description: 'Short headline (6-16 chars, max 80 chars).' },
            detail: { type: 'string', description: 'One-sentence argument summary shown on selection (max 500 chars).' },
            kind: { type: 'string', enum: NODE_KINDS },
            status: { type: 'string', enum: NODE_STATUSES },
            speakers: { type: 'array', items: STRING, description: `Associated speaker ids from completed rounds (up to ${MAX_SPEAKERS}).` },
          },
          required: ['id', 'label'],
          additionalProperties: false,
        },
      },
      graphEdges: {
        type: 'array',
        description: 'Directed/symmetric semantic relations between graphNodes (0-16 edges; every from/to must match a node id).',
        items: {
          type: 'object',
          properties: {
            from: STRING,
            to: STRING,
            label: STRING,
            kind: { type: 'string', enum: EDGE_KINDS },
          },
          required: ['from', 'to', 'kind'],
          additionalProperties: false,
        },
      },
      stances: {
        type: 'array',
        description: `Per-speaker stance snapshot, shift vs previous rounds, and integer 0-100 coordinate on tensionAxis (up to ${MAX_SPEAKERS + 2}).`,
        items: {
          type: 'object',
          properties: {
            id: STRING,
            name: STRING,
            stance: STRING,
            shift: { type: 'string', enum: SHIFT_KINDS },
            delta: STRING,
            position: { type: 'integer', description: 'Integer 0-100 along tensionAxis.' },
          },
          required: ['name', 'stance'],
          additionalProperties: false,
        },
      },
      factChecks: {
        type: 'array',
        description: 'Checkable empirical claims raised during discussion (0-12 items). Status "verified" REQUIRES a non-empty `source` (URL or citation). Use "unverified" otherwise.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable claim id across rounds so status updates (e.g. unverified -> verified) link together.' },
            claim: STRING,
            status: { type: 'string', enum: FACT_STATUSES },
            note: STRING,
            source: STRING,
          },
          required: ['claim', 'status'],
          additionalProperties: false,
        },
      },
    },
    required: ['round', 'synthesis', 'coreContradiction', 'graphNodes', 'graphEdges'],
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
        },
      },
    },
  },
}

const REPORT_ITEM = {
  type: 'object',
  additionalProperties: false,
  properties: { text: STRING, refs: { type: 'array', items: STRING } },
  required: ['text', 'refs'],
}
const reportSectionsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: Object.fromEntries(REPORT_SECTIONS.map(key => [key, { type: 'array', items: REPORT_ITEM }])),
  required: REPORT_SECTIONS,
}
const reportFields = {
  status: { type: 'string', enum: ['draft', 'confirmed'] },
  sections: reportSectionsSchema,
  graphNodeIds: { type: 'array', items: STRING },
  userInput: STRING,
}
const reportToolSchema = {
  name: REPORT_TOOL_NAME,
  description: 'Save an actionable report draft after the user chooses to wrap up. Revise after feedback. Confirm the saved draft only after the user explicitly approves it.',
  parameters: {
    type: 'object',
    properties: {
      ...reportFields,
      userInput: { type: 'string', description: 'Final substantive input from the user, quoted verbatim if present.' },
      sections: {
        ...reportSectionsSchema,
        description: 'Draft sections: moderator recommendation, practical actions, agreements, disagreements, and validation. Cite r<round>-<speaker-id> or check-r<round>-<1-based-index>. Proposals without supporting claims may have empty refs.',
      },
    },
    required: ['status'],
  },
}

function saveReport(raw, state) {
  const round = state?.rounds?.at(-1)?.round
  const board = state?.boards?.at(-1)
  if (!round || board?.round !== round) throw new Error('Sync the latest round board before drafting the report.')
  if (raw.status === 'confirmed') {
    if (!state.report || state.report.round !== round) throw new Error('Save a draft before confirming the report.')
    if (state.report.status === 'confirmed') return state.report
    const userInput = verbatim(raw.userInput, 'userInput', 24000)
    return { ...state.report, status: 'confirmed', userInput: userInput || state.report.userInput }
  }
  if (state.report?.round === round && state.report.status === 'confirmed') {
    throw new Error('The report for this round is already confirmed.')
  }
  if (raw.status !== 'draft' || !isRecord(raw.sections)) throw new Error('Provide the draft report sections.')
  const availableRefs = new Set([
    ...state.rounds.flatMap(r => r.statements.filter(s => s.status === 'ok').map(s => `r${r.round}-${s.id}`)),
    ...state.boards.flatMap(b => (b.factChecks || []).map((_, index) => `check-r${b.round}-${index + 1}`)),
  ])
  const sections = {}
  for (const key of REPORT_SECTIONS) {
    const list = raw.sections[key]
    if (!Array.isArray(list) || list.length > 8 || ((key === 'recommendation' || key === 'actions') && list.length === 0)) {
      throw new Error(`Report section "${key}" must contain ${key === 'recommendation' || key === 'actions' ? '1' : '0'} to 8 entries.`)
    }
    sections[key] = list.map((item, index) => {
      const text = requireString(item?.text, `sections.${key}.${index}.text`, 1800)
      if (!Array.isArray(item.refs) || item.refs.length > 8 || item.refs.some(ref => !availableRefs.has(ref))) {
        throw new Error(`Invalid reference in report section "${key}". Use a saved speech or fact-check reference.`)
      }
      return { text, refs: [...new Set(item.refs)] }
    })
  }
  const graphNodeIds = raw.graphNodeIds ?? []
  const availableNodes = new Set((board.graphNodes || []).map(n => n.id))
  if (!Array.isArray(graphNodeIds) || graphNodeIds.length > 5 || graphNodeIds.some(id => !availableNodes.has(id))) {
    throw new Error('Choose up to five node IDs from the final board for the report graph.')
  }
  return {
    kind: REPORT_META_KIND, round, status: 'draft', sections,
    graphNodeIds: [...new Set(graphNodeIds)],
    userInput: verbatim(raw.userInput ?? state.report?.userInput, 'userInput', 24000),
  }
}

export async function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const skill = loadSkill()
  const record = await ctx.sessionProjections.register(projectionDefinition)

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'insightpaper-roundtable-sidebar',
    order: 100,
    interpolate: false,
    text: skill.content,
  }), 'roundtableSidebar.section()')

  async function speak(parent, args, speaker, route, round, history, spoken, signal) {
    const prompt = [{ type: 'text', text: guestPrompt({ args, speaker, round, history, spoken }) }]
    const maxDepth = ctx.subagents.resolveMaxDepth(undefined)
    const attempts = route === undefined ? [undefined] : [route, undefined]
    let failure = 'no reply'
    for (const attempt of attempts) {
      signal.throwIfAborted()
      let activation
      try {
        activation = await ctx.subagents.startActivation({
          provider: config.provider,
          label: speakerLabel(speaker.name, round, args.language),
          prompt,
          parent,
          signal,
          delivery: 'caller',
          ...config.guestPreset === undefined ? {} : { agentPreset: config.guestPreset },
          ...attempt === undefined ? {} : { agentOptions: { provider: attempt.provider, model: attempt.model } },
          ...maxDepth === undefined ? {} : { maxDepth },
        })
        const onAbort = () => { void activation.dispose().catch(() => undefined) }
        signal.addEventListener('abort', onAbort, { once: true })
        let result
        try {
          result = await activation.result
        } finally {
          signal.removeEventListener('abort', onAbort)
        }
        signal.throwIfAborted()
        const text = outputText(result.output)
        if (result.stopReason === 'completed' && text !== '') {
          return { status: 'ok', ...parseReply(text), model: attempt === undefined ? '' : `${attempt.provider}/${attempt.model}` }
        }
        failure = result.diagnostic ?? `subagent ended with ${result.stopReason}`
      } catch (error) {
        signal.throwIfAborted()
        failure = failureMessage(error)
      } finally {
        await activation?.dispose().catch((error) => {
          ctx.logger.warn(`roundtable-sidebar: guest disposal failed: ${failureMessage(error)}`)
        })
      }
      ctx.logger.warn(`roundtable-sidebar: ${speaker.id} did not speak${attempt === undefined ? '' : ` on ${attempt.provider}/${attempt.model}`}: ${failure}`)
    }
    return { status: 'failed', action: '', body: failure.slice(0, 500), tldr: '', model: '' }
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
            `Round ${value.round} (${value.mode}) — full statements are rendered in the Right Sidebar workbench and summarized in the compact left anchor card; do not repeat full statements in chat.`,
            '',
            value.statements.map(statementText).join('\n\n'),
            ...failed.length === 0 ? [] : ['', `Did not speak: ${failed.map(statement => statement.name).join(', ')}.`],
            ...value.statements.some(statement => statement.assignedProvider !== '') ? ['', `Models: ${value.statements.map(statement => `${statement.name} = ${
              statement.assignedProvider === '' ? 'moderator model'
                : statement.model === '' && statement.status === 'ok' ? `moderator model (${statement.assignedProvider}/${statement.assignedModel} unavailable)`
                  : `${statement.assignedProvider}/${statement.assignedModel}`}`).join('; ')}.`] : [],
            '',
            `Next: call ${BOARD_TOOL_NAME} for round ${value.round} with \`graphNodes\` (2-12), \`graphEdges\` (0-16), \`tensionAxis\` (keep \`id\` stable across rounds on the same axis), \`stances\` (using valid speaker ids and 0-100 \`position\`), and \`factChecks\` (include non-empty \`source\` when \`status === "verified"\`). If ${BOARD_TOOL_NAME} rejects arguments, fix and retry ONLY ${BOARD_TOOL_NAME} — do not re-run ${ROUND_TOOL_NAME}.`,
          ].join('\n'),
        }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(rawArgs, exec) {
      const args = validateRoundArgs(rawArgs)
      const parent = exec.agent
      if (parent === undefined) throw new Error(`${ROUND_TOOL_NAME} requires a calling agent`)
      if (ctx.subagents.getProvider(config.provider) === undefined) {
        throw new Error(`${ROUND_TOOL_NAME}: subagent provider "${config.provider}" is not available in this profile`)
      }
      const callId = typeof exec.callId === 'string' ? exec.callId : ''
      const sessionId = typeof parent.session?.id === 'string' && parent.session.id !== ''
        ? parent.session.id : (typeof exec.sessionId === 'string' ? exec.sessionId : '')
      const sessionKey = sessionId || parent.session
      if (runningRoundSessions.has(sessionKey)) {
        throw new Error(`${ROUND_TOOL_NAME}: a round is already running in this session`)
      }
      runningRoundSessions.add(sessionKey)
      const statements = []
      try {
        const history = record.stateOf(parent.session).rounds
        const round = history.reduce((max, item) => Math.max(max, Number.isInteger(item.round) ? item.round : 0), 0) + 1
        const pool = resolveModelPool(ctx, config)
        const routes = assignRoutes(args.speakers, history, pool)
        for (const [index, speaker] of args.speakers.entries()) {
          publishRoundProgress(sessionId, callId, {
            round,
            mode: args.mode,
            topic: args.topic,
            question: args.question,
            activeSpeakerId: speaker.id,
            activeSpeakerName: speaker.name,
            statements: [...statements],
          })
          const route = routes[index]
          const spoken = await speak(parent, args, speaker, route, round, history, statements, exec.signal)
          statements.push({
            id: speaker.id, name: speaker.name, stance: speaker.stance, ...spoken,
            assignedProvider: route?.provider ?? '', assignedModel: route?.model ?? '',
          })
          publishRoundProgress(sessionId, callId, {
            round,
            mode: args.mode,
            topic: args.topic,
            question: args.question,
            activeSpeakerId: args.speakers[index + 1]?.id ?? '',
            activeSpeakerName: args.speakers[index + 1]?.name ?? '',
            statements: [...statements],
          })
        }
        if (statements.every(statement => statement.status !== 'ok')) {
          throw new Error(`${ROUND_TOOL_NAME}: no participant could speak — ${statements[0].body}`)
        }
        if (record.stateOf(parent.session).rounds.some(saved => saved.round >= round)) {
          throw new Error(`${ROUND_TOOL_NAME}: the discussion advanced before this round could be saved`)
        }
        return {
          kind: ROUND_META_KIND, round, mode: args.mode, topic: args.topic, question: args.question,
          panel: args.speakers.map(({ id, name, stance, introduction }) => ({ id, name, stance, introduction })),
          context: args.context, statements,
        }
      } finally {
        clearRoundProgress(sessionId, callId)
        runningRoundSessions.delete(sessionKey)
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
            `Right Sidebar workbench synced for Round ${value.round} (projection "${PROJECTION_KEY}").`,
            'The user can read the cumulative ASCII knowledge graph, stance trajectories, blind spots, and fact-checks directly in the Right Sidebar.',
            'Summarize in 2–4 sentences in the main chat. Use ask_user_question to invite the user’s own observation, objection, or question and ask how they want to proceed. A proposed next question or pre-set round count is not approval. Wait before starting another round. Carry the user’s words into the next round userInput field so the guests can respond directly. If the user chooses to conclude, prepare the draft with roundtable_sidebar_report.',
          ].join(' '),
        }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(rawArgs, exec) {
      const board = validateBoardArgs(rawArgs)
      const session = exec?.agent?.session
      if (session !== undefined) {
        const state = record.stateOf(session)
        const rounds = Array.isArray(state?.rounds) ? state.rounds : []
        if (rounds.length === 0) {
          throw new Error(`invalid arguments: cannot sync board for round ${board.round} before running ${ROUND_TOOL_NAME}`)
        }
        const matchedRound = rounds.find(r => r.round === board.round)
        if (matchedRound === undefined) {
          throw new Error(`invalid arguments: round ${board.round} has not run in this session (completed: ${rounds.map(r => r.round).join(', ')})`)
        }
        const validSpeakerIds = new Set(rounds.flatMap(r => (r.statements || []).map(s => s.id)))
        for (const [idx, s] of board.stances.entries()) {
          if (s.id !== '' && !validSpeakerIds.has(s.id)) {
            throw new Error(`invalid arguments: "stances.${idx}.id" ("${s.id}") is not a participant in this session (${[...validSpeakerIds].join(', ')})`)
          }
        }
        for (const [idx, node] of board.graphNodes.entries()) {
          for (const spId of node.speakers) {
            if (!validSpeakerIds.has(spId)) {
              throw new Error(`invalid arguments: "graphNodes.${idx}.speakers" contains unknown speaker "${spId}" (${[...validSpeakerIds].join(', ')})`)
            }
          }
        }
      }
      return { kind: BOARD_META_KIND, ...board }
    },
  }

  const reportDefinition = {
    ...reportToolSchema,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { kind: { type: 'string', const: REPORT_META_KIND }, round: { type: 'integer' }, ...reportFields },
        required: ['kind', 'round', ...Object.keys(reportFields)],
      },
      render(_args, value) {
        return [{ type: 'text', text: `Action report ${value.status} saved. It is available from Export in the Roundtable sidebar.` }]
      },
      presentationMeta: (_args, value) => value,
    },
    async execute(raw, exec) {
      const session = exec?.agent?.session
      if (session === undefined) throw new Error(`${REPORT_TOOL_NAME} requires a session.`)
      return saveReport(raw, record.stateOf(session))
    },
  }

  ctx.effect(() => ctx.tools.register(reportDefinition), 'roundtableSidebar.reportTool()')
  ctx.effect(() => ctx.tools.register(roundDefinition), 'roundtableSidebar.roundTool()')
  ctx.effect(() => ctx.tools.register(boardDefinition), 'roundtableSidebar.boardTool()')
}
