import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply, configureGuestAgent, GUEST_PERSONA_PREFIX, GUEST_PROVIDER_NAME, inject as hostInject, WRITER_PERSONA_PREFIX, WRITER_PROVIDER_NAME } from '../index.js'
import { clearRoundProgress, publishRoundProgress, watchRoundProgress } from '../live.js'
import { BOARD_META_KIND, ROUND_META_KIND, projectionDefinition } from '../projection.js'
import { computeRoundtableMetrics, extractSourceTokens } from '../metrics.js'
import { getOpenGoalTurnRound, getSearchesInCurrentRound, observeRoundSessionEvent, reserveRound } from '../round-lifecycle.js'
import { buildClientBundle } from '../scripts/build-client.mjs'
import { apply as applyTools, countHanChars, enforceBodyLengthBudget, guestPrompt, isLocatableFactSource, parseLengthBudget, validateBoardArgs } from '../tools.js'

test('public package includes its license, preset, goal mode, and consistency invariants', () => {
  const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.version, '0.8.1')
  assert.equal(pkg.engines?.dsh, '>=0.2.3-alpha.2')
  assert.equal(pkg.license, 'MIT')
  assert.deepEqual(hostInject, [])
  assert.ok(pkg.files.includes('metrics.js'))
  assert.equal(read('client.js'), buildClientBundle())
  assert.match(read('LICENSE'), /^MIT License/u)
  const skill = read('skill/SKILL.md')
  assert.match(skill, /MIT License/u)
  assert.doesNotMatch(skill, /ASCII knowledge graphs/iu)
  const toolsSrc = read('tools.js')
  assert.doesNotMatch(toolsSrc, /Carry the user[’']s contributions into notes verbatim/u)
  assert.equal(JSON.parse(read('locale/zh.json')).meta.title, '圆桌讨论 @熊言熊语')
  const patch = read('cordis.patch.yml')
  assert.match(patch, /provider: roundtable-sidebar-guest/u)
  assert.doesNotMatch(patch, /preset-roundtable-sidebar-guest/u)
  assert.doesNotMatch(patch, /勿手选/u)
  assert.match(patch, /guestTimeoutMs: 180000/u)
  assert.match(patch, /@deepseek-ai\/dsh-tool-goal/u)
  assert.match(patch, /blockedAfterConsecutiveRounds: 1/u)
  assert.equal((patch.match(/@deepseek-ai\/dsh-agent-preset/gu) || []).length, 1)
  assert.match(patch, /tool-fs[\s\S]*write:\s*false[\s\S]*edit:\s*false[\s\S]*applyPatch:\s*false/u)
  assert.equal((patch.match(/prefix:\s+>-/gu) || []).length, 1)
  for (const [idx, rawLine] of patch.split('\n').entries()) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const m = line.match(/^(?:-\s+)?[A-Za-z0-9_-]+:\s+(.+)$/u)
    if (!m) continue
    const val = m[1].trim()
    if (val === '>-' || val === '|' || val.startsWith("'") || val.startsWith('"') || val.startsWith('[')) continue
    assert.equal(val.includes(': '), false, `Unquoted colon-space in cordis.patch.yml:${idx + 1}: ${rawLine}`)
  }
})

test('live progress only returns snapshots to the profile owner', async () => {
  let watch
  apply({
    effect: fn => fn(),
    skills: { register() {} },
    on() {},
    inject(names, fn) {
      if (names.includes('connection')) fn({ connection: { rpc: { handle(_route, handler) { watch = handler } } } })
    },
  })
  const result = await watch('watch', { sessionId: 'release-session' }, undefined, { principal: { kind: 'guest' } })
  assert.equal(result.error.code, 'roundtable-sidebar/forbidden')
})

test('round progress separates sessions and settles a completed round', async () => {
  publishRoundProgress('release-a', 'call', { round: 1, question: 'A' })
  publishRoundProgress('release-b', 'call', { round: 2, question: 'B' })
  assert.equal((await watchRoundProgress({ sessionId: 'release-a', callId: 'call' })).snapshot.question, 'A')
  assert.equal((await watchRoundProgress({ sessionId: 'release-b', callId: 'call' })).snapshot.question, 'B')
  clearRoundProgress('release-a', 'call')
  assert.equal((await watchRoundProgress({ sessionId: 'release-a', callId: 'call' })).state, 'settled')
  assert.equal((await watchRoundProgress({ sessionId: 'release-b', callId: 'call' })).state, 'active')
  clearRoundProgress('release-b', 'call')
})

test('archived graphs hydrate from structured edges instead of legacy text', () => {
  const board = validateBoardArgs({
    round: 1, synthesis: 'Collect evidence', coreContradiction: 'Speed and rigor',
    graphNodes: [{ id: 'q', label: 'Question' }, { id: 'a', label: 'Answer' }],
    graphEdges: [{ from: 'q', to: 'a', kind: 'derives' }],
  })
  const state = projectionDefinition.init()
  const replayed = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { meta: { kind: BOARD_META_KIND, ...board, graph: 'Legacy graph' } },
  })
  assert.match(projectionDefinition.wire.view(replayed).boards[0].graph, /\[derives\] --> \[02\] Answer/u)
})

test('live identifiers are treated as separate session and call fields', async () => {
  const first = { sessionId: 'release-part:one', callId: 'two' }
  const second = { sessionId: 'release-part', callId: 'one:two' }
  publishRoundProgress(first.sessionId, first.callId, { question: 'First round' })
  publishRoundProgress(second.sessionId, second.callId, { question: 'Second round' })
  assert.equal((await watchRoundProgress(first)).snapshot.question, 'First round')
  assert.equal((await watchRoundProgress(second)).snapshot.question, 'Second round')
  clearRoundProgress(first.sessionId, first.callId)
  clearRoundProgress(second.sessionId, second.callId)
})

async function roundHarness() {
  let roundTool
  let observeSessionEvent
  apply({
    effect: fn => fn(),
    skills: { register() {} },
    on(name, listener) {
      assert.equal(name, 'session/event')
      observeSessionEvent = listener
    },
  })
  const { promise: completion, resolve: complete } = Promise.withResolvers()
  const ctx = {
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: session => session.projection } } },
    tools: { register(tool) { if (tool.name === 'roundtable_sidebar_round') roundTool = tool } },
    subagents: {
      getProvider: () => ({}),
      resolveMaxDepth: () => 2,
      async startActivation() {
        return { dispose: async () => {}, result: completion }
      },
    },
  }
  await applyTools(ctx)
  const args = {
    topic: 'Release test', question: 'What changed?', language: 'English',
    speakers: [{ id: 'guest', name: 'Guest', stance: 'Check evidence' }],
  }
  function createSession(id) {
    const events = []
    const session = { id, projection: projectionDefinition.init() }
    function append(type, data, sourceEventSeqs, project = true) {
      const event = { type, data, seq: 100 + events.length * 2, sourceEventSeqs }
      events.push(event)
      observeSessionEvent(session, event)
      if (project) session.projection = projectionDefinition.apply(session.projection, event)
      return event
    }
    const recordCall = (callId, turn = 1, step = 1) => append('tool/call', { callId, name: 'roundtable_sidebar_round', turn, step })
    const execute = callId => roundTool.execute(args, { agent: { session }, callId, signal: new AbortController().signal })
    return {
      session, recordCall, execute,
      start(callId, { turn = 1, step = 1, log = true } = {}) {
        const call = log ? recordCall(callId, turn, step) : null
        return { call, result: execute(callId) }
      },
      settle(call, meta, { project = true } = {}) {
        return append('tool/result', {
          turn: call.data.turn, step: call.data.step,
          message: { source: { kind: 'tool', callId: call.data.callId }, isError: !meta },
          meta,
        }, [call.seq], project)
      },
      project(event) { session.projection = projectionDefinition.apply(session.projection, event) },
      endStep(turn, step) { append('step/end', { turn, step }) },
    }
  }
  return { createSession, complete }
}

const guestResult = { stopReason: 'completed', output: [{ type: 'text', text: 'Test statement.' }] }

test('a session cannot start a second round until DSH commits and projects the first result', async () => {
  const { createSession, complete } = await roundHarness()
  const one = createSession('release-overlapping-rounds')
  const other = createSession('release-independent-rounds')
  const first = one.start('first')
  const independent = other.start('first')
  try {
    await assert.rejects(one.start('while-speaking').result, /a round is already running/u)
  } finally {
    complete(guestResult)
  }
  const meta = await first.result
  assert.equal((await independent.result).round, 1)
  assert.equal(meta.round, 1)
  assert.equal(meta.kind, ROUND_META_KIND)

  // The async tool has returned, but the host has not stored its result yet.
  const competing = one.start('during-host-post-execute')
  await assert.rejects(competing.result, /a round is already running/u)
  one.settle(competing.call)
  const reusedId = one.start('first')
  await assert.rejects(reusedId.result, /a round is already running/u)
  one.settle(reusedId.call)
  await assert.rejects(one.start('after-unrelated-result').result, /a round is already running/u)

  const event = one.settle(first.call, meta, { project: false })
  await assert.rejects(one.start('before-projection').result, /a round is already running/u)
  one.project(event)
  const next = one.start('next')
  assert.equal((await next.result).round, 2)
})

test('the terminal error releases only its own round reservation', async () => {
  const { createSession, complete } = await roundHarness()
  complete(guestResult)
  const harness = createSession('release-host-failure')
  const original = harness.start('host-rejected')
  await original.result
  await assert.rejects(harness.start('during-host-rejection').result, /a round is already running/u)
  harness.settle(original.call)
  const retry = harness.start('retry')
  assert.equal((await retry.result).round, 1)
})

test('a closed step recovers an abandoned round and an unlogged call cannot reserve a round', async () => {
  const { createSession, complete } = await roundHarness()
  complete(guestResult)
  const harness = createSession('release-abandoned-round')
  await assert.rejects(harness.start('unlogged', { log: false }).result, /recorded tool call/u)
  const original = harness.start('lost-result')
  assert.equal((await original.result).round, 1)
  harness.endStep(1, 1)
  assert.equal((await harness.start('after-step', { step: 2 }).result).round, 1)
})

test('ambiguous recorded calls cannot claim a reservation', async () => {
  const { createSession, complete } = await roundHarness()
  complete(guestResult)
  const harness = createSession('release-ambiguous-call')
  const a = harness.recordCall('duplicate')
  const b = harness.recordCall('duplicate')
  await assert.rejects(harness.execute('duplicate'), /must be unambiguous/u)
  harness.settle(a)
  harness.settle(b)
  assert.equal((await harness.start('fresh').result).round, 1)
})

test('a call can settle before first progress and retains its own terminal revision', async () => {
  const target = { sessionId: 'release-fast-completion', callId: 'settled-first' }
  const pending = watchRoundProgress(target)
  clearRoundProgress(target.sessionId, target.callId)
  const settled = await pending
  assert.equal(settled.state, 'settled')
  assert.ok(settled.revision > 0)
  publishRoundProgress('unrelated-release-session', 'later-call', { round: 1 })
  assert.deepEqual(await watchRoundProgress(target), settled)
  clearRoundProgress('unrelated-release-session', 'later-call')
})

test('fact-check validation rejects unlocatable sources and guestTimeoutMs isolates hung speakers', async () => {
  assert.equal(isLocatableFactSource('https://example.com/study'), true)
  assert.equal(isLocatableFactSource('DOI: 10.1038/s41586-024-00001-1'), true)
  assert.equal(isLocatableFactSource('模型记忆'), false)
  assert.equal(isLocatableFactSource('model memory'), false)
  assert.throws(
    () => validateBoardArgs({
      round: 1,
      synthesis: 's',
      coreContradiction: 'c',
      graphNodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      graphEdges: [],
      factChecks: [{ claim: 'Claim', status: 'verified', source: '常识' }],
    }),
    /verifiable URL, DOI\/PMID\/arXiv ID/u,
  )

  const tools = new Map()
  let observeSessionEvent
  let disposedCount = 0
  const registeredSkills = []
  apply({
    effect: fn => fn(),
    skills: { register(s) { registeredSkills.push(s) } },
    on(name, listener) { observeSessionEvent = listener },
  })
  assert.equal(registeredSkills.length, 0, 'host entry must not register global skills outside preset')

  let state = projectionDefinition.init()
  const session = { id: 'timeout-session', options: { provider: 'deepseek', model: 'deepseek-chat' } }
  const ctx = {
    logger: { warn() {} },
    get(key) {
      if (key === 'subagentModelSelection') {
        return { allowedRoutes: () => [{ provider: 'openai', model: 'gpt-5' }] }
      }
      return undefined
    },
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: {
      getProvider: () => ({}),
      resolveMaxDepth: () => 2,
      async startActivation(opts) {
        const isHung = opts.agentOptions?.model === 'gpt-5'
        return {
          dispose: async () => { disposedCount += 1 },
          result: isHung
            ? new Promise(() => {})
            : Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '【论证】\n\n**核心结论。**\n\nTL;DR: 完成。' }] }),
        }
      },
    },
  }
  await applyTools(ctx, { provider: 'spawn', guestTimeoutMs: 50 })

  const modelsRes = await tools.get('roundtable_sidebar_models').execute({}, { agent: { session, options: session.options } })
  assert.equal(modelsRes.source, 'subagent_settings')
  assert.equal(modelsRes.moderatorModel, 'deepseek/deepseek-chat')
  assert.equal(modelsRes.pool[0].route, 'openai/gpt-5')

  const call = { type: 'tool/call', seq: 1, data: { callId: 'c-timeout', name: 'roundtable_sidebar_round', turn: 1, step: 1 } }
  observeSessionEvent(session, call)
  const res = await tools.get('roundtable_sidebar_round').execute({
    topic: 'T',
    question: 'Q',
    questionType: 'explore',
    language: '中文',
    speakers: [{ id: 'a', name: 'Alice', stance: 'S', dossier: 'Representative work (2024)' }],
  }, { agent: { session }, callId: 'c-timeout', signal: new AbortController().signal })
  assert.equal(res.questionType, 'explore')
  assert.equal(res.statements[0].status, 'ok')
  assert.equal(res.statements[0].model, '', 'hung primary route fell back to default model')
  assert.ok(disposedCount >= 2)
  assert.ok(guestPrompt({
    args: { topic: 'T', question: 'Q', language: '中文', mode: 'free', speakers: [{ id: 'a', name: 'Alice', stance: 'S' }] },
    speaker: { id: 'a', name: 'Alice', stance: 'S', dossier: 'Representative work (2024)' },
    round: 1,
    history: [],
    spoken: [],
  }).includes('## Grounding dossier'))
})

test('metrics module and projection fold timing, retries, search grounding, and goal interruptions', () => {
  let state = projectionDefinition.init()
  state = projectionDefinition.apply(state, {
    type: 'tool/call',
    data: { name: 'web_search', callId: 'ws-1', args: { query: 'Snyder 2016 cfDNA' } },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: {
      message: { source: { callId: 'ws-1' }, content: [{ type: 'text', text: 'Found https://doi.org/10.1016/j.cell.2015.11.050' }] },
    },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: {
      meta: {
        kind: ROUND_META_KIND,
        round: 1,
        questionType: 'execute',
        durationMs: 240,
        mode: 'free',
        topic: 'T',
        question: 'Q1',
        context: { userInput: '必须兼顾低成本部署', direction: '', rosterDecision: '' },
        statements: [
          { id: 'a', name: 'Alice', stance: 'S1', status: 'ok', action: 'Argue', body: 'Open claim about latency and cost.', tldr: 'Latency matters.', model: '', assignedProvider: '', assignedModel: '', durationMs: 110 },
          { id: 'b', name: 'Bob', stance: 'S2', status: 'ok', action: 'Challenge', body: 'Alice says "Open claim about latency and cost", but 【你】提到的低成本部署更关键。', tldr: 'Address cost.', model: '', assignedProvider: 'openai', assignedModel: 'gpt-5', durationMs: 120 },
        ],
      },
    },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/call',
    data: { name: 'roundtable_sidebar_board', callId: 'b-fail' },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b-fail' }, isError: true } },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/call',
    data: { name: 'roundtable_sidebar_board', callId: 'b-ok' },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: {
      message: { source: { callId: 'b-ok' }, isError: false },
      meta: {
        kind: BOARD_META_KIND,
        round: 1,
        synthesis: 'S',
        coreContradiction: 'C',
        graph: 'G',
        factChecks: [{ claim: 'Snyder 2016', status: 'verified', source: 'DOI: 10.1016/j.cell.2015.11.050' }],
      },
    },
  })
  state = projectionDefinition.apply(state, {
    type: 'goal/change',
    data: { kind: 'goal/change', operation: 'create', goal: { id: 'g-1', phase: 'active' } },
  })
  state = projectionDefinition.apply(state, {
    type: 'goal/change',
    data: { kind: 'goal/change', operation: 'pause', goal: { id: 'g-1', phase: 'paused' } },
  })

  const metrics = state.metrics
  assert.deepEqual(metrics.clashRate, { clashedStatements: 1, eligibleStatements: 1, rate: 1 })
  assert.deepEqual(metrics.userParticipationRate, { roundsWithUserInput: 1, totalRounds: 1, hasClosingUserInput: false, rate: 1 })
  assert.deepEqual(metrics.userResponseRate, { respondedRounds: 1, roundsWithUserInput: 1, rate: 1 })
  assert.deepEqual(metrics.boardRetryRate, { failures: 1, calls: 2, rate: 0.5 })
  assert.deepEqual(metrics.guestFallbackRate, { fallbackStatements: 1, failedStatements: 0, routedStatements: 1, totalStatements: 2, rate: 0.5 })
  assert.equal(metrics.roundTiming.avgRoundDurationMs, 240)
  assert.equal(metrics.roundTiming.avgSpeakerDurationMs, 115)
  assert.equal(metrics.factCheckCoverage.locatableRate, 1)
  assert.equal(metrics.factCheckCoverage.searchGroundedRate, 1)
  assert.deepEqual(metrics.goalInterruptionRate, { goalsInterrupted: 1, goalsCompleted: 0, goalsCreated: 1, rate: 1 })
  assert.equal(computeRoundtableMetrics({ rounds: [], boards: [] }).clashRate.rate, null)
})

test('v0.5.1 regressions: search meta sources, board normalization, and goal progress projection', () => {
  const normalized = validateBoardArgs({
    round: 2,
    synthesis: 'Sync after fixes',
    coreContradiction: 'Speed vs rigor',
    blindSpots: '["Spot A with \\"quote\\"", "Spot B"]',
    graphNodes: Array.from({ length: 14 }, (_, i) => ({
      id: `n${i}`,
      label: i === 7 ? '' : `Node ${i}`,
      detail: i === 7 ? 'Gate: check batch CV <= 5%' : 'Detail',
      status: i === 2 ? 'refined' : (i === 3 ? 'conceded' : 'unchanged'),
    })),
    graphEdges: [{ from: 'n0', to: 'n7', kind: 'derives', label: 'drives' }],
    factChecks: [
      { id: 'c1', claim: 'Cell Genomics 2022 review', status: 'verified', source: 'https://www.cell.com/cell-genomics/fulltext/S2666-979X(22)00205-1' },
      { id: 'c2', claim: 'Nature Comm 2026 model', status: 'verified', source: 'https://www.nature.com/articles/s41467-026-72925-4' },
      { id: 'c3', claim: 'Cancer Discov 2020 HCC', status: 'verified', source: 'https://aacrjournals.org/cancerdiscovery/article-split/10/5/664/2457/' },
    ],
  })
  assert.equal(normalized.graphNodes.length, 14)
  assert.equal(normalized.graphNodes[2].status, 'shifted')
  assert.equal(normalized.graphNodes[3].status, 'shifted')
  assert.equal(normalized.graphNodes[0].status, 'steady')
  assert.equal(normalized.graphNodes[7].label, 'Gate')
  assert.deepEqual(normalized.blindSpots, ['Spot A with "quote"', 'Spot B'])

  let state = projectionDefinition.init()
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: {
      message: { source: { callId: 'ws-meta' }, content: [{ type: 'text', text: 'Search complete.' }] },
      meta: {
        sources: [
          { url: 'https://www.cell.com/cell-genomics/fulltext/S2666-979X%2822%2900205-1#3', title: 'Cell Genomics' },
          { url: 'https://www.nature.com/articles/s41467-026-72925-4_reference.pdf?proof=t#1', title: 'Nat Commun' },
          { url: 'https://aacrjournals.org/cancerdiscovery/article-split/10/5/664/2457/XSLT_Related_Article_Replace_Href#2', title: 'Cancer Discov' },
        ],
      },
    },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b-ok' }, isError: false }, meta: { kind: BOARD_META_KIND, ...normalized } },
  })
  assert.equal(state.metrics.factCheckCoverage.searchGroundedVerified, 3)
  assert.equal(state.metrics.factCheckCoverage.searchGroundedRate, 1)

  state = projectionDefinition.apply(state, {
    type: 'goal/change',
    data: {
      kind: 'goal/change',
      operation: 'create',
      roundsStarted: 0,
      goal: { id: 'g-plan', phase: 'active', maxGoalRounds: 4, objective: '[计划共 4 自动轮] 执行验收' },
    },
  })
  assert.deepEqual(state.goalProgress, {
    id: 'g-plan', phase: 'active', currentRound: 0, maxGoalRounds: 4, objective: '[计划共 4 自动轮] 执行验收',
  })
  state = projectionDefinition.apply(state, {
    type: 'user/message',
    data: { source: { kind: 'goal', goalId: 'g-plan', revision: 1, round: 2 } },
  })
  assert.equal(state.goalProgress.currentRound, 2)
  assert.equal(state.goalProgress.maxGoalRounds, 4)
})

test('v0.5.2 regressions: stringified arrays, cross-round graph node carry-forward, Goal turn fence, and mixed CJK/tech userInput match', () => {
  // 1. Stringified JSON factChecks + cross-round graphNodes carry-forward
  const round1Board = validateBoardArgs({
    round: 1,
    synthesis: 'R1',
    coreContradiction: 'C1',
    graphNodes: [
      { id: 't-ref-transfer', label: '参考集迁移存疑', kind: 'tension', status: 'new' },
      { id: 'p-grayzone-cost', label: '灰区成本项', kind: 'position', status: 'new' },
    ],
    graphEdges: [{ from: 't-ref-transfer', to: 'p-grayzone-cost', kind: 'clashes', label: '冲突' }],
  })
  const round2Board = validateBoardArgs({
    round: 2,
    synthesis: 'R2',
    coreContradiction: 'C2',
    graphNodes: JSON.stringify([{ id: 'a-per-center', label: '逐中心门', kind: 'synthesis', status: 'new' }]),
    graphEdges: [{ from: 'p-grayzone-cost', to: 'a-per-center', kind: 'derives', label: '推演' }],
    factChecks: JSON.stringify([
      { id: 'fc-1', claim: 'EP05 supports multi-site', status: 'verified', source: 'https://clsi.org/shop/standards/ep05/' },
    ]),
  }, [round1Board])
  assert.ok(round2Board.graphNodes.some(n => n.id === 'p-grayzone-cost' && n.status === 'steady'))
  assert.equal(round2Board.factChecks.length, 1)
  assert.throws(
    () => validateBoardArgs({
      round: 2,
      synthesis: 'R2',
      coreContradiction: 'C2',
      graphNodes: [{ id: 'a', label: 'A' }],
      graphEdges: [{ from: 'a', to: 'missing', kind: 'derives' }],
    }, [round1Board]),
    /unknown node "missing"/u,
  )

  // 2. Single-round-per-goal-turn lifecycle guard
  const session = { id: 'goal-fence-session' }
  observeRoundSessionEvent(session, { type: 'turn/start', data: { turn: 2 } })
  observeRoundSessionEvent(session, {
    type: 'user/message',
    data: { source: { kind: 'goal', goalId: 'g1', revision: 1, round: 1 } },
  })
  assert.equal(getOpenGoalTurnRound(session), 1)
  const call1 = { seq: 10, type: 'tool/call', data: { name: 'roundtable_sidebar_round', callId: 'c1', turn: 2, step: 1 } }
  observeRoundSessionEvent(session, call1)
  const res1 = reserveRound(session, 'c1', [])
  res1.running = false
  observeRoundSessionEvent(session, {
    type: 'tool/result',
    seq: 11,
    sourceEventSeqs: [10],
    data: { message: { source: { callId: 'c1' }, isError: false }, meta: { kind: ROUND_META_KIND, round: 2 } },
  })
  const call2SameTurn = { seq: 12, type: 'tool/call', data: { name: 'roundtable_sidebar_round', callId: 'c2', turn: 2, step: 2 } }
  observeRoundSessionEvent(session, call2SameTurn)
  assert.throws(
    () => reserveRound(session, 'c2', [{ round: 1 }, { round: 2 }]),
    /already completed its discussion round in this turn/u,
  )
  observeRoundSessionEvent(session, { type: 'turn/end', data: { turn: 2 } })
  assert.equal(getOpenGoalTurnRound(session), 0)
  observeRoundSessionEvent(session, { type: 'turn/start', data: { turn: 3 } })
  observeRoundSessionEvent(session, {
    type: 'user/message',
    data: { source: { kind: 'goal', goalId: 'g1', revision: 1, round: 2 } },
  })
  const call3NextTurn = { seq: 20, type: 'tool/call', data: { name: 'roundtable_sidebar_round', callId: 'c3', turn: 3, step: 1 } }
  observeRoundSessionEvent(session, call3NextTurn)
  const res3 = reserveRound(session, 'c3', [{ round: 1 }, { round: 2 }])
  assert.equal(res3.call.data.callId, 'c3')

  // 3. Mixed CJK + technical constraint matching (5x + EDTA vs Streck)
  const mixedMetrics = computeRoundtableMetrics({
    rounds: [{
      round: 3,
      context: {
        userInput: '目前单样本测序深度预算上限是 5x，而且来自三家不同医院的采血管（EDTA vs Streck）混在同一个批次里。',
        direction: '',
        rosterDecision: '',
      },
      statements: [{
        id: 'gu',
        name: '顾行',
        stance: 'Cost',
        status: 'ok',
        action: 'Challenge',
        body: '**5x 买不到管型一致性。**\n\nEDTA 与 Streck 在同一批次里混淆了信号。',
        tldr: '5x 无法消除 EDTA 与 Streck 管型混批差异。',
        model: '',
        assignedProvider: '',
        assignedModel: '',
      }],
    }],
  })
  assert.deepEqual(mixedMetrics.userResponseRate, { respondedRounds: 1, roundsWithUserInput: 1, rate: 1 })
})

test('v0.5.3 regressions: 2-attempt guest timeout cap, cauthor_id PMID match, board Goal hint, and compact report strings', async () => {
  // 1. cauthor_id=26771485 matches https://pubmed.ncbi.nlm.nih.gov/26771485/
  const searchTokens = new Set(extractSourceTokens('https://pubmed.ncbi.nlm.nih.gov/?term=Kircher+M&cauthor_id=26771485#1'))
  const claimTokens = extractSourceTokens('https://pubmed.ncbi.nlm.nih.gov/26771485/')
  assert.ok(claimTokens.some(tok => searchTokens.has(tok)), 'cauthor_id PMID must match direct PubMed URL')

  // 2. Routed guest hanging on BOTH routed model and fallback must run at most 2 attempts (not 3)
  let activationCountA = 0
  let observeSessionEvent
  const tools = new Map()
  apply({
    effect: fn => fn(),
    skills: { register() {} },
    on(_name, listener) { observeSessionEvent = listener },
  })
  const session = { id: 'timeout-cap-session', options: { provider: 'deepseek', model: 'deepseek-chat' } }
  let state = projectionDefinition.init()
  const ctx = {
    logger: { warn() {} },
    get(key) {
      if (key === 'subagentModelSelection') return { allowedRoutes: () => [{ provider: 'openai', model: 'gpt-5' }] }
      return undefined
    },
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: {
      getProvider: () => ({}),
      resolveMaxDepth: () => 2,
      async startActivation(opts) {
        if (String(opts.label || '').startsWith('Alice')) {
          activationCountA += 1
          return { dispose: async () => {}, result: new Promise(() => {}) }
        }
        return {
          dispose: async () => {},
          result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '【论证】\n\n**Bob 正常完成。**\n\nTL;DR: 完成。' }] }),
        }
      },
    },
  }
  await applyTools(ctx, { provider: 'spawn', guestTimeoutMs: 50 })

  const roundCall = { type: 'tool/call', seq: 1, data: { callId: 'c-both-hung', name: 'roundtable_sidebar_round', turn: 1, step: 1 } }
  observeSessionEvent(session, roundCall)
  const roundRes = await tools.get('roundtable_sidebar_round').execute({
    topic: 'T',
    question: 'Q',
    questionType: 'execute',
    language: '中文',
    speakers: [
      { id: 'a', name: 'Alice', stance: 'S' },
      { id: 'b', name: 'Bob', stance: 'S2' },
    ],
  }, { agent: { session }, callId: 'c-both-hung', signal: new AbortController().signal })
  assert.equal(activationCountA, 2, 'routed speaker must run at most 2 timeout attempts')
  assert.equal(roundRes.statements[0].status, 'failed')
  assert.equal(roundRes.statements[1].status, 'ok')

  // Settle R1 and open Goal Round 1/2 to verify intermediate goalHint blocks duplicate board calls
  observeSessionEvent(session, { type: 'turn/end', data: { turn: 1 } })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'c-both-hung' } }, meta: roundRes },
  })
  state = projectionDefinition.apply(state, {
    type: 'goal/change',
    data: { kind: 'goal/change', operation: 'create', roundsStarted: 0, goal: { id: 'g-1', phase: 'active', maxGoalRounds: 2, objective: '[计划共 2 自动轮]' } },
  })
  observeSessionEvent(session, { type: 'turn/start', data: { turn: 2 } })
  observeSessionEvent(session, { type: 'user/message', data: { source: { kind: 'goal', goalId: 'g-1', revision: 1, round: 1 } } })
  const boardRes = await tools.get('roundtable_sidebar_board').execute({
    round: 1,
    synthesis: 'Synced once.',
    coreContradiction: 'Speed vs cost.',
    graphNodes: [{ id: 'n1', label: 'Node 1' }, { id: 'n2', label: 'Node 2' }],
    graphEdges: [{ from: 'n1', to: 'n2', kind: 'derives' }],
  }, { agent: { session }, callId: 'b-1', signal: new AbortController().signal })
  assert.match(boardRes.goalHint, /COMPLETE — Round 1 board is SAVED/u)
  assert.match(boardRes.goalHint, /do NOT call roundtable_sidebar_board/u)
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b-1' }, isError: false }, meta: boardRes },
  })

  // 3. saveReport accepts compact string items with [ref] brackets
  const reportRes = await tools.get('roundtable_sidebar_report').execute({
    status: 'draft',
    questionType: 'execute',
    sections: {
      recommendation: ['Adopt 4x within-stratum sequencing [r1-b].'],
      actions: [{ text: 'Split EDTA and Streck cohorts', refs: ['r1-b'] }],
    },
  }, { agent: { session }, callId: 'rep-1', signal: new AbortController().signal })
  assert.equal(reportRes.sections.recommendation[0].text, 'Adopt 4x within-stratum sequencing')
  assert.deepEqual(reportRes.sections.recommendation[0].refs, ['r1-b'])
})

test('v0.5.4 regressions: promote factCheck IDs referenced by graphEdges, normalize report graphNodeIds, and emit execute R1 auto-plan hint', async () => {
  // 1. validateBoardArgs promotes current-round and prior-round factChecks[].id referenced in graphEdges
  const r1Board = validateBoardArgs({
    round: 1,
    synthesis: 'Initial split.',
    coreContradiction: 'Mechanism vs assay.',
    graphNodes: [
      { id: 'q-core', label: 'Core question', status: 'new' },
      { id: 't-metric-thierry', label: 'Thierry metric', status: 'steady' },
    ],
    graphEdges: [{ from: 'q-core', to: 't-metric-thierry', kind: 'derives' }],
    factChecks: [
      { id: 'c-prior-fact', claim: 'Prior benchmark claim: verified cohort size >= 200.', status: 'verified', source: 'https://example.org/prior' },
    ],
  })
  const r2Board = validateBoardArgs({
    round: 2,
    synthesis: 'Refined with fact check links.',
    coreContradiction: 'Necrosis vs chromatin.',
    graphNodes: [
      { id: 'q-core', label: 'Core question', status: 'steady' },
      { id: 't-metric-thierry', label: 'Thierry metric', status: 'shifted' },
    ],
    graphEdges: [
      { from: 'c-long-necrosis', to: 't-metric-thierry', kind: 'supports' },
      { from: 'c-prior-fact', to: 'q-core', kind: 'supports' },
    ],
    factChecks: [
      {
        id: 'c-long-necrosis',
        claim: 'Fragments >10,000 bp derive primarily from necrosis: Thierry 2023 review.',
        status: 'verified',
        source: 'https://hal.science/hal-05262593v1/preview/1-s2.0-S2666979X22002051-main.pdf',
      },
    ],
  }, [r1Board])
  assert.ok(r2Board.graphNodes.some(n => n.id === 'c-long-necrosis' && n.status === 'new'))
  assert.ok(r2Board.graphNodes.some(n => n.id === 'c-prior-fact' && n.status === 'steady'))
  assert.throws(
    () => validateBoardArgs({
      round: 1,
      synthesis: 'Missing edge node.',
      coreContradiction: 'Conflict.',
      graphNodes: [
        { id: 'n1', label: 'Node 1' },
        { id: 'n2', label: 'Node 2' },
      ],
      graphEdges: [{ from: 'missing', to: 'n2', kind: 'supports' }],
    }),
    /unknown node "missing"/u,
  )

  // 2. Round 1 execute board emits auto-plan option reminder; saveReport normalizes >5 and prior-round graphNodeIds
  const tools = new Map()
  const session = { id: 'v054-session' }
  const round1Meta = {
    kind: ROUND_META_KIND,
    round: 1,
    questionType: 'execute',
    mode: 'free',
    topic: 'Execute validation',
    question: 'What is the design?',
    statements: [{ id: 'a', name: 'Alice', stance: 'S1', status: 'ok', action: '论证', body: 'Body', tldr: 'TLDR', model: 'm1', assignedProvider: 'p1', assignedModel: 'm1' }],
  }
  let state = projectionDefinition.apply(projectionDefinition.init(), {
    type: 'tool/result',
    data: { message: { source: { callId: 'r1' } }, meta: round1Meta },
  })
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: { getProvider: () => ({}), resolveMaxDepth: () => 2 },
  }, { provider: 'spawn' })

  const boardTool = tools.get('roundtable_sidebar_board')
  const execBoardR1 = await boardTool.execute({
    round: 1,
    synthesis: 'R1 execute synthesis.',
    coreContradiction: 'Cost vs LoD.',
    graphNodes: [
      { id: 'n1', label: 'N1' },
      { id: 'n2', label: 'N2' },
      { id: 'n3', label: 'N3' },
      { id: 'n4', label: 'N4' },
      { id: 'n5', label: 'N5' },
      { id: 'n6', label: 'N6' },
      { id: 'n-r1-only', label: 'R1 only' },
    ],
    graphEdges: [{ from: 'n1', to: 'n2', kind: 'derives' }],
  }, { agent: { session }, callId: 'b1' })
  assert.match(execBoardR1.goalHint, /批准多轮计划并自动推进/u)
  const renderedR1 = boardTool.output.render({}, execBoardR1)[0].text
  assert.match(renderedR1, /批准多轮计划并自动推进/u)

  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b1' }, isError: false }, meta: execBoardR1 },
  })
  const round2Meta = {
    kind: ROUND_META_KIND,
    round: 2,
    questionType: 'execute',
    mode: 'stress',
    topic: 'Execute validation',
    question: 'Stress test constraints?',
    statements: [{ id: 'a', name: 'Alice', stance: 'S2', status: 'ok', action: '收敛', body: 'Body2', tldr: 'TLDR2', model: 'm1', assignedProvider: 'p1', assignedModel: 'm1' }],
  }
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'r2' } }, meta: round2Meta },
  })
  const execBoardR2 = await boardTool.execute({
    round: 2,
    synthesis: 'R2 final synthesis.',
    coreContradiction: 'Cost vs LoD.',
    graphNodes: [
      { id: 'n1', label: 'N1' },
      { id: 'n2', label: 'N2' },
      { id: 'n3', label: 'N3' },
      { id: 'n4', label: 'N4' },
      { id: 'n5', label: 'N5' },
      { id: 'n6', label: 'N6' },
    ],
    graphEdges: [{ from: 'n1', to: 'n2', kind: 'supports' }],
  }, { agent: { session }, callId: 'b2' })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b2' }, isError: false }, meta: execBoardR2 },
  })

  const reportTool = tools.get('roundtable_sidebar_report')
  const trimmedDraft = await reportTool.execute({
    status: 'draft',
    questionType: 'execute',
    graphNodeIds: ['n-r1-only', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6'],
    sections: {
      recommendation: ['Adopt hybrid gate [r2-a].'],
      actions: ['Run validation [r1-a].'],
    },
  }, { agent: { session }, callId: 'rep-v054' })
  assert.deepEqual(trimmedDraft.graphNodeIds, ['n1', 'n2', 'n3', 'n4', 'n5'])
  await assert.rejects(() => reportTool.execute({
    status: 'draft',
    questionType: 'execute',
    graphNodeIds: ['unknown'],
    sections: {
      recommendation: ['Adopt hybrid gate [r2-a].'],
      actions: ['Run validation [r1-a].'],
    },
  }, { agent: { session }, callId: 'rep-bad' }), /node IDs/u)
})

test('v0.5.5 regressions: >16 graphNodes (17 nodes), canonical slug endpoint/ref/graphNodeId normalization, and stance coercion', async () => {
  // 1. Exact 17-node reproducer from B-board-node-limit.json + separator-mismatched edge endpoint + stance coercion
  const seventeenIds = [
    't-pois-non-iid', 't-n29-widens-only', 'a-n29-floor', 't-center-df2',
    'a-fixed-block', 'a-sigma-upper', 'a-var-limit', 'a-keep-stratum',
    'a-drop-claim', 'a-n29-changecontrol', 'a-unsourced-model', 'n-depth-cap',
    'n-tube-mix', 'a-bg-error', 'a-var-decomp', 't-repeat-budget', 's-gate-first',
  ]
  const board17 = validateBoardArgs({
    round: 2,
    synthesis: '17-node board accepted without retry.',
    coreContradiction: 'Stratified block vs nominal LoD.',
    graphNodes: seventeenIds.map(id => ({ id, label: id, kind: 'position', status: 'new' })),
    graphEdges: [
      { from: 't_pois_non_iid', to: 's-gate-first', kind: 'supports' },
      { from: 't-pois-non-iid', to: 't-pois-non-iid', kind: 'supports' },
    ],
    stances: [{ id: 'a_n29_seat', name: 'Seat A', stance: 'S', shift: 'shifted', position: '72' }],
  })
  assert.equal(board17.graphNodes.length, 17)
  assert.equal(board17.graphEdges.length, 1)
  assert.equal(board17.graphEdges[0].from, 't-pois-non-iid')
  assert.equal(board17.stances[0].shift, 'refined')
  assert.equal(board17.stances[0].position, 72)

  // 2. Exact separator-typo report reproducer from B-report-node-typo.json ('f-n_reg_per_tube' -> 'f-nreg-per-tube')
  const tools = new Map()
  const session = { id: 'v055-session' }
  const round2Meta = {
    kind: ROUND_META_KIND,
    round: 2,
    questionType: 'execute',
    mode: 'stress',
    topic: 'swgs',
    question: 'Q',
    statements: [{ id: 'zheng-yizhou', name: 'Zheng', stance: 'S1', status: 'ok', action: '论证', body: 'Body', tldr: 'TLDR', model: 'm1', assignedProvider: 'p1', assignedModel: 'm1' }],
  }
  let state = projectionDefinition.apply(projectionDefinition.init(), {
    type: 'tool/result',
    data: { message: { source: { callId: 'r2' } }, meta: round2Meta },
  })
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: { getProvider: () => ({}), resolveMaxDepth: () => 2 },
  }, { provider: 'spawn' })

  const boardR2 = await tools.get('roundtable_sidebar_board').execute({
    round: 2,
    synthesis: 'R2 synthesis.',
    coreContradiction: 'Tube blocking vs cost.',
    graphNodes: [
      { id: 'f-gate', label: 'Gate' },
      { id: 'f-tube-block', label: 'Tube block' },
      { id: 'f-nreg-per-tube', label: 'Nreg per tube' },
      { id: 'f-identity', label: 'Identity' },
      { id: 'f-molecule-bottleneck', label: 'Bottleneck' },
    ],
    graphEdges: [{ from: 'f-gate', to: 'f-nreg-per-tube', kind: 'supports' }],
    stances: [{ id: 'zheng_yizhou', name: 'Zheng', stance: 'S1', shift: 'steady', position: 60 }],
  }, { agent: { session }, callId: 'b2' })
  assert.equal(boardR2.stances[0].id, 'zheng-yizhou')
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b2' }, isError: false }, meta: boardR2 },
  })

  const reportTool = tools.get('roundtable_sidebar_report')
  const typoRecovered = await reportTool.execute({
    status: 'draft',
    questionType: 'execute',
    graphNodeIds: ['f-gate', 'f-tube-block', 'f-n_reg_per_tube', 'f-identity', 'f-molecule-bottleneck'],
    sections: {
      recommendation: [{ text: 'Block by tube type.', refs: ['r2-zheng_yizhou'] }],
      actions: ['Freeze N_reg per tube [r2-zheng_yizhou].'],
    },
  }, { agent: { session }, callId: 'rep-v055-exact' })
  assert.deepEqual(typoRecovered.graphNodeIds, ['f-gate', 'f-tube-block', 'f-nreg-per-tube', 'f-identity', 'f-molecule-bottleneck'])
  assert.deepEqual(typoRecovered.sections.recommendation[0].refs, ['r2-zheng-yizhou'])
  assert.deepEqual(typoRecovered.sections.actions[0].refs, ['r2-zheng-yizhou'])

  // 3. Partial unresolvable graphNodeId alongside valid final-board IDs drops only the unresolvable one; all-unknown still throws
  const partialDraft = await reportTool.execute({
    status: 'draft',
    questionType: 'execute',
    graphNodeIds: ['f-gate', 'nonexistent-hallucination'],
    sections: {
      recommendation: [{ text: 'Block by tube type.', refs: ['r2-zheng-yizhou'] }],
      actions: [{ text: 'Freeze N_reg per tube.', refs: ['r2-zheng-yizhou'] }],
    },
  }, { agent: { session }, callId: 'rep-v055-partial' })
  assert.deepEqual(partialDraft.graphNodeIds, ['f-gate'])
  await assert.rejects(() => reportTool.execute({
    status: 'draft',
    questionType: 'execute',
    graphNodeIds: ['unknown'],
    sections: {
      recommendation: [{ text: 'Block by tube type.', refs: ['r2-zheng-yizhou'] }],
      actions: [{ text: 'Freeze N_reg per tube.', refs: ['r2-zheng-yizhou'] }],
    },
  }, { agent: { session }, callId: 'rep-v055-unknown' }), /node IDs/u)
})

test('v0.5.6 regressions: speech length budget propagation/enforcement, domain false-positive guard, and bilingual execute R1 plan gate', async () => {
  // 1. Domain text must NOT false-trigger length parsing; explicit range/bound parses cleanly
  assert.equal(parseLengthBudget('冻结字段：256 字节；看板提交 17 个有效 graphNodes；0.5% 分层'), null)
  const parsedRange = parseLengthBudget('确认 3 席，每席每轮 180–250 字，逐轮核查。')
  assert.deepEqual({ min: parsedRange.min, max: parsedRange.max, unit: parsedRange.unit }, { min: 180, max: 250, unit: 'han' })

  // 2. guestPrompt shows STRICT LENGTH LIMIT + round direction; R2 inherits budget and trims verbose reply into [180, 250] while preserving userInput + peer clash
  const verboseReply = [
    '【论证】',
    '',
    '**在单样本 5x 深度上限与 EDTA 混 Streck 混批下，必须按采血管型分别登记有效分子下限并单独判定放行，决不可跨管型汇总出库。**',
    '',
    '这里补充一段很长的方法学推导与背景综述，用来测试在模型没有遵守字数限制时插件的强约束裁切逻辑是否能够正常生效。在大量浅层全基因组测序文献里面，学者们习惯把名义覆盖深度当作单一缩放参数来解释肿瘤含量与片段组学指标之间的相关性，却往往忽略了采血后细胞破裂、文库构建转化损失、聚合酶链式反应重复扩增以及双端测序读长比例失衡等一连串前分析阶段因素对独立分子总数所造成的衰减。当游离脱氧核糖核酸的提取效率在不同实验室之间产生剧烈波动时，即便测序仪输出了更多原始读段，统计检验的独立等效试验次数也已经触及天花板，继续增加名义覆盖倍数只会让冗余读段比例大幅上升而无法改善最低检出限的实际置信区间下界。更有甚者，在临床多中心回顾性验证过程中，如果前期样本采集使用了不统一的抗凝剂配方和离心操作流程，长片段污染与白细胞裂解产物将显著抬高阴性对照样本背景噪声水平，使得原本在理想参照体系下看似平滑的检出曲线分裂为互不相交的离散层次，从而直接推翻所有跨中心统一阈值假设。',
    '',
    '针对【你】提出的「单样本预算最多 5x 深度，三家医院混管采集包含 EDTA 与 Streck」约束，按 5x 封顶后必须在 EDTA 与 Streck 两个区组内分别锁定有效独立分子数门槛，禁止跨管型混合估算均值。',
    '',
    '陆岑刚才说可以用统一阈值平滑兜底，这恰恰混淆了湿实验稳健性与统计坐标锚定的先后次序。',
    '',
    'TL;DR: 5x 封顶与 EDTA/Streck 混批下应按管型分表锁定有效分子下限。',
  ].join('\n')

  const promptR1 = guestPrompt({
    args: {
      topic: 'TF<1% sWGS',
      question: '如何设计上线门禁？',
      language: '中文',
      mode: 'free',
      context: { userInput: '', direction: '先确立约束排序', rosterDecision: '确认 3 席，每轮每席约 180 至 250 字' },
      speakers: [
        { id: 'stat-lod', name: '沈砚', stance: 'S1' },
        { id: 'lab-ops', name: '陆岑', stance: 'S2' },
      ],
    },
    speaker: { id: 'stat-lod', name: '沈砚', stance: 'S1' },
    round: 1,
    history: [],
    spoken: [],
  })
  assert.match(promptR1, /STRICT LENGTH LIMIT/u)
  assert.match(promptR1, /180–250/u)
  assert.match(promptR1, /## Round direction & session rules/u)

  let observeSessionEvent
  const tools = new Map()
  apply({
    effect: fn => fn(),
    skills: { register() {} },
    on(_name, listener) { observeSessionEvent = listener },
  })
  const session = { id: 'v056-session', options: { provider: 'deepseek', model: 'deepseek-chat' } }
  let state = projectionDefinition.init()
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: {
      getProvider: () => ({}),
      resolveMaxDepth: () => 2,
      async startActivation() {
        return { dispose: async () => {}, result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: verboseReply }] }) }
      },
    },
  }, { provider: 'spawn', guestTimeoutMs: 500 })

  const roundTool = tools.get('roundtable_sidebar_round')
  observeSessionEvent(session, { type: 'turn/start', data: { turn: 1 } })
  observeSessionEvent(session, { type: 'tool/call', seq: 1, data: { callId: 'c-v056-r1', name: 'roundtable_sidebar_round', turn: 1, step: 1 } })
  const r1 = await roundTool.execute({
    topic: 'TF<1% sWGS',
    question: '第 1 轮约束排序',
    questionType: 'execute',
    language: '中文',
    rosterDecision: '确认 3 席，每席每轮 180–250 字',
    speakers: [
      { id: 'stat-lod', name: '沈砚', stance: 'S1' },
      { id: 'lab-ops', name: '陆岑', stance: 'S2' },
    ],
  }, { agent: { session }, callId: 'c-v056-r1', signal: new AbortController().signal })
  assert.equal(r1.lengthGuidance, '每席每轮 180–250 字')
  for (const st of r1.statements) {
    const han = countHanChars(st.body)
    assert.ok(han >= 180 && han <= 250, `R1 Han count ${han} must be within 180-250`)
  }
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'c-v056-r1' } }, meta: r1 },
  })

  // 3. Board R1 for execute emits bilingual mandatory ask_user_question hint with 批准多轮计划并自动推进
  const b1 = await tools.get('roundtable_sidebar_board').execute({
    round: 1,
    synthesis: 'R1 synthesis',
    coreContradiction: 'LoD vs batch floor',
    graphNodes: [{ id: 'n1', label: 'Node 1' }, { id: 'n2', label: 'Node 2' }],
    graphEdges: [{ from: 'n1', to: 'n2', kind: 'derives' }],
  }, { agent: { session }, callId: 'b-v056-r1', signal: new AbortController().signal })
  assert.match(b1.goalHint, /【硬性门禁 \/ MANDATORY FOR EXECUTE ROUND 1】/u)
  assert.match(b1.goalHint, /批准多轮计划并自动推进/u)
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b-v056-r1' }, isError: false }, meta: b1 },
  })

  // 4. Round 2 omits length text everywhere -> inherits R1 lengthGuidance, enforces 180-250, preserves userInput & peer clash
  observeSessionEvent(session, { type: 'turn/end', data: { turn: 1 } })
  observeSessionEvent(session, { type: 'turn/start', data: { turn: 2 } })
  observeSessionEvent(session, { type: 'tool/call', seq: 2, data: { callId: 'c-v056-r2', name: 'roundtable_sidebar_round', turn: 2, step: 1 } })
  const r2 = await roundTool.execute({
    topic: 'TF<1% sWGS',
    question: '第 2 轮压力测试',
    questionType: 'execute',
    language: '中文',
    userInput: '单样本预算最多 5x 深度，三家医院混管采集包含 EDTA 与 Streck',
    rosterDecision: '沿用已确认 3 席，自动推进第 2 轮',
    speakers: [
      { id: 'stat-lod', name: '沈砚', stance: 'S1' },
      { id: 'lab-ops', name: '陆岑', stance: 'S2' },
    ],
  }, { agent: { session }, callId: 'c-v056-r2', signal: new AbortController().signal })
  assert.equal(r2.lengthGuidance, '每席每轮 180–250 字')
  for (const st of r2.statements) {
    const han = countHanChars(st.body)
    assert.ok(han >= 180 && han <= 250, `R2 Han count ${han} must be within 180-250`)
    assert.match(st.body, /5x/u)
    assert.match(st.body, /EDTA.*Streck/u)
    assert.match(st.body, /陆岑/u)
  }
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'c-v056-r2' } }, meta: r2 },
  })
  const metrics = computeRoundtableMetrics(state)
  assert.equal(metrics.userResponseRate.rate, 1)
})

test('v0.5.7 regressions: resilient board archival on ambiguous/unique edge aliases and cross-turn verbatim userInput delivery', async () => {
  // 1. Exact v0.5.6 Session A R3 board failure payload:
  //    - 'fc-pyro-size' uniquely resolves to 'fc-necrosis-pyroptosis-size'
  //    - 'fc-necrosis' ambiguously matches ['fc-necrosis-enzyme', 'fc-necrosis-pyroptosis-size'] -> preserved raw + traceable warning, board saves on 1st call!
  let observeSessionEvent
  const tools = new Map()
  const promptsSeen = []
  apply({
    effect: fn => fn(),
    skills: { register() {} },
    on(_name, listener) { observeSessionEvent = listener },
  })
  const session = { id: 'v057-session', options: { provider: 'deepseek', model: 'deepseek-chat' } }
  let state = projectionDefinition.init()
  const applyProj = ev => { state = projectionDefinition.apply(state, ev) }

  let roundReplyText = '【论证】\n\n**基础立场成立。**\n\n需要锁定上游样本结构与分子转化。\n\nTL;DR: 基础立场成立。'
  let failNextRound = false
  let onSubagentStart = null
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: {
      getProvider: () => ({}),
      resolveMaxDepth: () => 2,
      async startActivation(opts) {
        onSubagentStart?.()
        promptsSeen.push(opts.prompt?.[0]?.text || '')
        if (failNextRound) {
          return { dispose: async () => {}, result: Promise.resolve({ stopReason: 'error', diagnostic: 'simulated transient error', output: [] }) }
        }
        return { dispose: async () => {}, result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: roundReplyText }] }) }
      },
    },
  }, { provider: 'spawn', guestTimeoutMs: 500 })

  const roundTool = tools.get('roundtable_sidebar_round')
  const boardTool = tools.get('roundtable_sidebar_board')

  // Pre-R1 opening message must NOT become Round 1 userInput
  const openingEv = { type: 'user/message', seq: 9, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '我们要上线一套针对肿瘤分数低于 1% 的浅层 WGS cfDNA 早筛分析流程。' }] } }
  observeSessionEvent(session, openingEv)
  applyProj(openingEv)

  observeSessionEvent(session, { type: 'turn/start', data: { turn: 1 } })
  const c1Ev = { type: 'tool/call', seq: 10, data: { callId: 'c1', name: 'roundtable_sidebar_round', turn: 1, step: 1 } }
  observeSessionEvent(session, c1Ev)
  applyProj(c1Ev)
  const r1 = await roundTool.execute({
    topic: 'T', question: 'Q1', questionType: 'execute', language: '中文',
    speakers: [{ id: 'a-gap', name: '林岚', stance: 'S1' }],
  }, { agent: { session }, callId: 'c1', signal: new AbortController().signal })
  assert.equal(r1.context.userInput, '')
  const r1Res = { type: 'tool/result', seq: 11, sourceEventSeqs: [10], data: { message: { source: { callId: 'c1' }, isError: false }, meta: r1 } }
  observeSessionEvent(session, r1Res)
  applyProj(r1Res)

  // Board call with exact v0.5.6 Session A R3 partial ambiguous & unique alias edges saves on first try
  const b1Call = { type: 'tool/call', seq: 12, data: { callId: 'b1', name: 'roundtable_sidebar_board', turn: 1, step: 2 } }
  observeSessionEvent(session, b1Call)
  applyProj(b1Call)
  const b1 = await boardTool.execute({
    round: 1,
    synthesis: 'S',
    coreContradiction: 'C',
    graphNodes: [
      { id: 'q-main', label: '长度与基序谁主因', kind: 'question', status: 'steady', speakers: ['a-gap'] },
      { id: 'a-gap-death', label: '死亡通路证据缺口', kind: 'assumption', status: 'new', speakers: ['a-gap'] },
      { id: 's-redefine', label: '问题重述', kind: 'synthesis', status: 'new', speakers: ['a-gap'] },
    ],
    graphEdges: [
      { from: 'q-main', to: 'a-gap-death', kind: 'derives', label: '导出' },
      { from: 'fc-necrosis', to: 'a-gap-death', kind: 'supports', label: '酶谱非凋亡' },
      { from: 'fc-pyro-size', to: 'a-gap-death', kind: 'supports', label: '长度不可加' },
      { from: 'a-gap-death', to: 's-redefine', kind: 'derives', label: '下一步' },
    ],
    factChecks: [
      { id: 'fc-necrosis-enzyme', claim: 'DNASE1L3 负责坏死 cfDNA 生成', status: 'verified', source: 'https://www.sciencedirect.com/science/article/abs/pii/S0006291X19312057' },
      { id: 'fc-necrosis-pyroptosis-size', claim: '坏死伴 >10 kb 高分子量片段；焦亡核完整性保留', status: 'verified', source: 'https://www.cell.com/med/fulltext/S2666-6340(25)00353-8' },
    ],
  }, { agent: { session }, callId: 'b1', signal: new AbortController().signal })
  assert.ok(b1.graphNodes.some(n => n.id === 'fc-necrosis-pyroptosis-size'), 'unique alias fc-pyro-size must promote fc-necrosis-pyroptosis-size')
  assert.ok(!b1.graphNodes.some(n => n.id === 'fc-necrosis'), 'ambiguous fc-necrosis must NOT guess or overwrite')
  assert.ok(b1.graphEdges.some(e => e.from === 'fc-necrosis' && e.to === 'a-gap-death'), 'ambiguous raw edge must be preserved')
  assert.equal(b1.unresolvedEdges?.length, 1)
  assert.deepEqual(b1.unresolvedEdges[0].unresolvedEndpoints[0], {
    role: 'from',
    rawId: 'fc-necrosis',
    reason: 'ambiguous',
    candidates: ['fc-necrosis-enzyme', 'fc-necrosis-pyroptosis-size'],
  })
  assert.match(b1.warnings?.[0] || '', /ambiguously matches multiple declared IDs/u)
  const b1Res = { type: 'tool/result', seq: 13, sourceEventSeqs: [12], data: { message: { source: { callId: 'b1' }, isError: false }, meta: b1 } }
  observeSessionEvent(session, b1Res)
  applyProj(b1Res)
  assert.equal(state.telemetry.boardFailures, 0)
  assert.equal(state.boards[0].unresolvedEdges.length, 1)

  // End Turn 1, start Turn 2 (Goal Round 1/2), splice steering message WHILE Round 2 is executing!
  const end1 = { type: 'turn/end', seq: 14, data: { turn: 1 } }
  observeSessionEvent(session, end1)
  const start2 = { type: 'turn/start', seq: 15, data: { turn: 2 } }
  observeSessionEvent(session, start2)
  const goalMsg2 = { type: 'user/message', seq: 16, data: { source: { kind: 'goal', goalId: 'g1', revision: 1, round: 1 }, content: '<goal_round>Round: 1/2</goal_round>' } }
  observeSessionEvent(session, goalMsg2)
  applyProj(goalMsg2)

  // Verify Round 2 runs while steering arrives mid-flight -> queued for Round 3, NOT injected into running Round 2
  const steeringText = '目前单样本测序深度预算上限是 5x，而且来自三家不同医院的采血管（EDTA vs Streck）混在同一个批次里。'
  const c2Ev = { type: 'tool/call', seq: 17, data: { callId: 'c2', name: 'roundtable_sidebar_round', turn: 2, step: 1 } }
  observeSessionEvent(session, c2Ev)
  applyProj(c2Ev)
  // Custom hook inside subagent execution simulates mid-round splice during Round 2
  const origExecute = roundTool.execute.bind(roundTool)
  let splicedDuringR2 = false
  onSubagentStart = () => {
    if (splicedDuringR2) return
    splicedDuringR2 = true
    const spliceDuringR2 = { type: 'agent/inbox/spliced', seq: 18, data: { target: 'next-step', content: [steeringText] } }
    observeSessionEvent(session, spliceDuringR2)
    applyProj(spliceDuringR2)
  }
  const r2 = await origExecute({
    topic: 'T', question: 'Q2', questionType: 'execute', language: '中文',
    speakers: [{ id: 'a-gap', name: '林岚', stance: 'S1' }],
  }, { agent: { session }, callId: 'c2', signal: new AbortController().signal })
  onSubagentStart = null
  // Blocked during c2 so c2 doesn't swallow it before it could be sent to guests
  assert.equal(r2.context.userInput, '')
  const r2Res = { type: 'tool/result', seq: 19, sourceEventSeqs: [17], data: { message: { source: { callId: 'c2' }, isError: false }, meta: r2 } }
  observeSessionEvent(session, r2Res)
  applyProj(r2Res)
  const steerUserEv = { type: 'user/message', seq: 20, data: { source: { kind: 'user' }, content: [{ type: 'text', text: steeringText }] } }
  observeSessionEvent(session, steerUserEv)
  applyProj(steerUserEv)
  assert.deepEqual(state.telemetry.pendingUserInputs, [steeringText])

  // Start Turn 3 (Goal Round 2/2): first attempt fails -> pendingUserInputs remains unconsumed; retry omits userInput -> runtime injects verbatim!
  observeSessionEvent(session, { type: 'turn/end', seq: 21, data: { turn: 2 } })
  observeSessionEvent(session, { type: 'turn/start', seq: 22, data: { turn: 3 } })
  observeSessionEvent(session, { type: 'user/message', seq: 23, data: { source: { kind: 'goal', goalId: 'g1', revision: 1, round: 2 }, content: '<goal_round>Round: 2/2</goal_round>' } })

  failNextRound = true
  const c3FailEv = { type: 'tool/call', seq: 24, data: { callId: 'c3-fail', name: 'roundtable_sidebar_round', turn: 3, step: 1 } }
  observeSessionEvent(session, c3FailEv)
  await assert.rejects(() => origExecute({
    topic: 'T', question: 'Q3', questionType: 'execute', language: '中文',
    speakers: [{ id: 'a-gap', name: '林岚', stance: 'S1' }],
  }, { agent: { session }, callId: 'c3-fail', signal: new AbortController().signal }), /no participant could speak/u)
  const c3FailRes = { type: 'tool/result', seq: 25, sourceEventSeqs: [24], data: { message: { source: { callId: 'c3-fail' }, isError: true } } }
  observeSessionEvent(session, c3FailRes)

  failNextRound = false
  roundReplyText = '【论证】\n\n**在 5x 上限与 EDTA 混 Streck 混批下应按管型分层锁定门槛。**\n\n针对【你】提到的 5x 深度上限与三家医院 EDTA vs Streck 混管，必须分管型评估。\n\nTL;DR: 按管型分层门禁。'
  promptsSeen.length = 0
  const c3OkEv = { type: 'tool/call', seq: 26, data: { callId: 'c3-ok', name: 'roundtable_sidebar_round', turn: 3, step: 2 } }
  observeSessionEvent(session, c3OkEv)
  const r3 = await origExecute({
    topic: 'T', question: 'Q3', questionType: 'execute', language: '中文',
    direction: '第 3 轮收口',
    notes: '预算 5x，EDTA vs Streck 混批',
    speakers: [{ id: 'a-gap', name: '林岚', stance: 'S1' }],
  }, { agent: { session }, callId: 'c3-ok', signal: new AbortController().signal })
  assert.equal(r3.context.userInput, steeringText)
  assert.ok(promptsSeen[0].includes(`## User contribution (verbatim)\n${steeringText}`))
  const r3Res = { type: 'tool/result', seq: 27, sourceEventSeqs: [26], data: { message: { source: { callId: 'c3-ok' }, isError: false }, meta: r3 } }
  observeSessionEvent(session, r3Res)
  applyProj(r3Res)
  assert.equal(state.rounds[2].context.userInput, steeringText)
  assert.deepEqual(state.telemetry.pendingUserInputs, [])

  // Subsequent Round 4 must NOT re-inject the already-consumed steeringText
  observeSessionEvent(session, { type: 'turn/end', seq: 28, data: { turn: 3 } })
  observeSessionEvent(session, { type: 'turn/start', seq: 29, data: { turn: 4 } })
  const c4Ev = { type: 'tool/call', seq: 30, data: { callId: 'c4', name: 'roundtable_sidebar_round', turn: 4, step: 1 } }
  observeSessionEvent(session, c4Ev)
  const r4 = await origExecute({
    topic: 'T', question: 'Q4', questionType: 'execute', language: '中文',
    speakers: [{ id: 'a-gap', name: '林岚', stance: 'S1' }],
  }, { agent: { session }, callId: 'c4', signal: new AbortController().signal })
  assert.equal(r4.context.userInput, '')
})

test('v0.7.0 crux ledger projection, live board healing, report prefill, and v0.7 client views', async () => {
  const goldenA = JSON.parse(readFileSync(new URL('./fixtures/a-cfdna.golden.json', import.meta.url), 'utf8'))
  const projAFixture = JSON.parse(readFileSync(new URL('./fixtures/projection-a-cfdna.json', import.meta.url), 'utf8'))

  const tools = new Map()
  const session = { id: 'v070-ledger-session' }
  let state = projectionDefinition.init()
  let observeSessionEvent
  apply({
    effect: fn => fn(),
    skills: { register() {} },
    on(name, cb) { if (name === 'session/event') observeSessionEvent = cb },
  })
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: { getProvider: () => ({}), resolveMaxDepth: () => 2 },
  }, { provider: 'spawn' })

  const boardTool = tools.get('roundtable_sidebar_board')
  const reportTool = tools.get('roundtable_sidebar_report')

  // Replay R1 and R2 from projAFixture + goldenA; test fc-r1-endmotif-mds / fc-r3-endmotif-mds deduplication and live healing
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'r1' } }, meta: projAFixture.rounds[0] },
  })
  const b1 = await boardTool.execute({
    round: 1,
    topic: projAFixture.topic,
    synthesis: projAFixture.boards[0].synthesis,
    coreContradiction: projAFixture.boards[0].coreContradiction,
    blindSpots: projAFixture.boards[0].blindSpots,
    graphNodes: projAFixture.boards[0].graphNodes,
    graphEdges: projAFixture.boards[0].graphEdges,
    stances: projAFixture.boards[0].stances,
    factChecks: [
      { id: 'fc-r1-endmotif-mds', claim: 'End-motif diversity tracks DNASE1L3 genotype', status: 'unverified', note: 'Need cohort check' },
      { id: 'nucleosome-map', claim: 'WPS main peak maps nucleosome protection', status: 'verified', source: 'https://pubmed.ncbi.nlm.nih.gov/26771485/' },
      { id: 'gc-bias', claim: 'GC bias confounds fragment ratios', status: 'verified', source: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8559716/' },
      { id: 'orphan-check', claim: 'Unlinked claim stays in attention block', status: 'unverified', note: 'Pending source' },
    ],
    cruxes: goldenA[0].accepted.cruxes,
    effects: goldenA[0].accepted.effects,
  }, { agent: { session }, callId: 'b1' })
  assert.equal(b1.factChecks[0].id, 'endmotif-mds', 'Round prefix fc-r1- must strip silently')
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b1' }, isError: false }, meta: b1 },
  })

  // Round 2 + healing test: missing settleBy, >60-char question, duplicate fc-r2-endmotif-mds now verified, bad effect ref -> 0 failures!
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'r2' } }, meta: projAFixture.rounds[1] },
  })
  const b2 = await boardTool.execute({
    round: 2,
    topic: projAFixture.topic,
    synthesis: projAFixture.boards[1].synthesis,
    coreContradiction: projAFixture.boards[1].coreContradiction,
    blindSpots: ['未对比低温冻融样本降解速率'],
    nextQuestion: '长度分层后 WPS 峰位是否独立于酶活性？',
    graphNodes: projAFixture.boards[1].graphNodes,
    graphEdges: projAFixture.boards[1].graphEdges,
    stances: projAFixture.boards[1].stances,
    factChecks: [
      { id: 'fc-r2-endmotif-mds', claim: 'End-motif diversity tracks DNASE1L3 genotype', status: 'verified', source: 'https://pubmed.ncbi.nlm.nih.gov/32111602/' },
    ],
    cruxes: [
      ...goldenA[1].accepted.cruxes,
      {
        id: 'extra-healed-crux',
        question: '一个超过六十个字符的超长争点标题用来测试服务端在真实运行时的自动截断与缺省补全机制是否能零重试一次通过并保留完整内容',
        status: 'open',
        // intentionally omit settleBy and pass invalid effect below to prove live healing never rejects
        positions: [{ speakerId: 'lin-heji', text: '主张测试自动截断与位置映射。', move: 'refined', position: 42 }],
        evidence: ['fc-r2-endmotif-mds'],
      },
    ],
    effects: [
      ...goldenA[1].accepted.effects,
      { ref: 'r2-missing-speaker', crux: 'user-counterexample', kind: 'push' },
    ],
  }, { agent: { session }, callId: 'b2' })
  assert.ok(Array.isArray(b2.warnings) && b2.warnings.some(w => w.includes('unresolved ref')))
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b2' }, isError: false }, meta: b2 },
  })
  assert.equal(state.telemetry.boardFailures, 0)

  // Verify ledger folding & evidence deduplication
  assert.ok(state.ledger && Array.isArray(state.ledger.cruxes))
  const endmotifEv = state.ledger.evidence.find(e => e.id === 'endmotif-mds')
  assert.ok(endmotifEv, 'Merged endmotif-mds must appear once in ledger.evidence')
  assert.equal(endmotifEv.status, 'verified')
  assert.deepEqual(endmotifEv.rounds, [1, 2])
  assert.deepEqual(endmotifEv.history.map(h => h.status), ['unverified', 'verified'])
  assert.equal(state.ledger.evidence[0].id, 'orphan-check', 'Unlinked unverified claim sorts first into attention block')

  // Round 3: finalize with axis & explore auto-prefill report (omitting raw.sections!)
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'r3' } }, meta: projAFixture.rounds[2] },
  })
  const b3 = await boardTool.execute({
    round: 3,
    topic: projAFixture.topic,
    synthesis: projAFixture.boards[2].synthesis,
    coreContradiction: projAFixture.boards[2].coreContradiction,
    blindSpots: ['未排查采血管游离 RNA 对片段末端的干扰'],
    graphNodes: projAFixture.boards[2].graphNodes,
    graphEdges: projAFixture.boards[2].graphEdges,
    stances: projAFixture.boards[2].stances,
    cruxes: goldenA[2].accepted.cruxes,
    effects: goldenA[2].accepted.effects,
  }, { agent: { session }, callId: 'b3' })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'b3' }, isError: false }, meta: b3 },
  })

  const draftExplore = await reportTool.execute({
    status: 'draft',
    questionType: 'explore',
  }, { agent: { session }, callId: 'rep-auto-explore' })
  assert.equal(draftExplore.questionType, 'explore')
  assert.ok(draftExplore.sections.agreements.length >= 2)
  assert.ok(draftExplore.sections.mechanisms.length >= 1)
  assert.ok(draftExplore.sections.discriminators.length >= 1)
  assert.ok(draftExplore.sections.openQuestions.length >= 1)
  assert.ok(draftExplore.sections.mechanisms[0].refs.some(r => r.startsWith('crux:')))
  assert.match(reportTool.output.render({}, draftExplore)[0].text, /"报告"/u)

  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'rep-auto-explore' }, isError: false }, meta: draftExplore },
  })

  // Render v0.7 client bundle (WorkbenchTab in ledger/timeline/report + RoundDiffCard + ReportCard)
  const modules = {}
  const prevWin = globalThis.window
  const fakeReact = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const merged = props ? { ...props } : {}
      if (children.length === 1) merged.children = children[0]
      else if (children.length > 1) merged.children = children
      if (typeof type === 'function') return type(merged)
      return { type, props: merged }
    },
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}] },
    useRef(init) { return { current: init } },
    useMemo(fn) { return fn() },
    useEffect() {},
    useCallback(fn) { return fn },
  }
  globalThis.window = {
    __ModuleLoader__: {
      load(def) {
        modules[def.id] = def.factory((id) => (id === 'react' ? fakeReact : null))
      },
    },
  }
  try {
    new Function(readFileSync(new URL('../client.js', import.meta.url), 'utf8'))()
  } finally {
    globalThis.window = prevWin
  }

  const slots = {}
  const dicts = {}
  modules['@insightpaper/dsh-roundtable-sidebar'].apply({
    get: () => undefined,
    sidebarRightTabs: { register: () => () => {} },
    effect: fn => fn(),
    locale: { register: (_n, l, d) => { dicts[l] = d; return () => {} }, bind: () => k => dicts.zh[k] || k },
    slots: { inject: (_n, f) => f(), register: (m, c) => { slots[`${m.name}:${m.key || m.id || ''}`] = c; return () => {} } },
  })
  const t = (k, vals = {}) => (dicts.zh[k] || k).replace(/\{(\w+)\}/gu, (_, n) => String(vals[n]))
  const wb = slots['sidebar.right.pane.tab:@insightpaper/dsh-roundtable-sidebar/workbench']
  const diffCard = slots['tool.call.toolview:roundtable_sidebar_board']
  const reportCard = slots['tool.call.toolview:roundtable_sidebar_report']
  assert.ok(diffCard && reportCard, 'Both RoundDiffCard and ReportCard must register on tool.call.toolview')

  const stringifyTree = (node) => {
    if (!node) return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(stringifyTree).join(' ')
    if (typeof node === 'object') return `${stringifyTree(node.props?.children)}`
    return ''
  }

  // Review phase -> opens ReportView by default with unified 3-tab topbar
  const reviewNode = wb({ t, sessionId: 'v070-s', useProjection: () => state })
  const reviewText = stringifyTree(reviewNode)
  assert.match(reviewText, /概览/u)
  assert.match(reviewText, /实录/u)
  assert.match(reviewText, /报告/u)
  assert.match(reviewText, /报告草稿已生成/u)

  // Overview view -> renders active crux, semantic drift spectrum, status pills + graph CTA, settled conclusions, blind spot, and attention block
  const ledgerNode = wb({
    t, sessionId: 'v070-s', useProjection: () => state,
    useTabInfo: () => ({ tab: { navigation: { params: { view: 'ledger' } } } }),
  })
  const ledgerText = stringifyTree(ledgerNode)
  assert.match(ledgerText, /焦点/u)
  assert.match(ledgerText, /观点关系图/u)
  assert.match(ledgerText, /判决量该放在信号幅度/u)
  assert.match(ledgerText, /看峰位/u)
  assert.match(ledgerText, /关键验证方法/u)
  assert.match(ledgerText, /需要留意/u)
  assert.match(ledgerText, /PMID 32111602/u)
  assert.doesNotMatch(ledgerText, /向左移|向右移|先前位置/u)

  // Timeline view -> renders dossier directly below header, full speech directly without markdown toggle or readFull button
  const timelineNode = wb({
    t, sessionId: 'v070-s', useProjection: () => state,
    useTabInfo: () => ({ tab: { navigation: { params: { view: 'timeline' } } } }),
  })
  const timelineText = stringifyTree(timelineNode)
  assert.match(timelineText, /第 2 轮前插话/u)
  assert.match(timelineText, /主持人小结/u)
  assert.doesNotMatch(timelineText, /发言原始 Markdown/u)
  assert.doesNotMatch(timelineText, /读全文/u)

  // Left chat RoundDiffCard & ReportCard
  const diffCardText = stringifyTree(diffCard({
    phase: 'result', t, sessionId: 'v070-s', useProjection: () => state,
    block: { isError: false, meta: b3 },
  }))
  assert.match(diffCardText, /第 3 轮讨论进展/u)
  const reportCardText = stringifyTree(reportCard({
    phase: 'result', t, sessionId: 'v070-s', useProjection: () => state,
    block: { isError: false, meta: draftExplore },
  }))
  assert.match(reportCardText, /洞察报告 · 基于讨论概览汇总/u)
  assert.match(reportCardText, /查看完整报告/u)
})

test('v0.7.1 regression: unique speaker ID pinyin typo ("zhu-mu" -> "zhou-mu") archives on first try across graphNodes, stances, cruxes, effects, and report refs while rejecting fabricated "ghost-speaker"', async () => {
  const tools = new Map()
  const session = { id: 'v071-typo-session' }
  let state = projectionDefinition.init()
  apply({ effect: fn => fn(), skills: { register() {} }, on() {} })
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: { getProvider: () => ({}), resolveMaxDepth: () => 2 },
  }, { provider: 'spawn' })

  const roundMeta = round => ({
    kind: ROUND_META_KIND,
    round,
    questionType: 'explore',
    mode: round === 1 ? 'free' : 'assumptions',
    topic: '血浆 cfDNA 片段长度与末端基序',
    question: `Question R${round}`,
    statements: [
      { id: 'chen-xi', name: '陈曦', stance: 'S1', status: 'ok', action: '论证', body: 'B1', tldr: 'T1', model: 'm1', assignedProvider: 'p1', assignedModel: 'm1' },
      { id: 'zhou-mu', name: '周牧', stance: 'S2', status: 'ok', action: '质疑', body: 'B2', tldr: 'T2', model: 'm1', assignedProvider: 'p1', assignedModel: 'm1' },
      { id: 'lin-lan', name: '林岚', stance: 'S3', status: 'ok', action: '重构', body: 'B3', tldr: 'T3', model: 'm1', assignedProvider: 'p1', assignedModel: 'm1' },
    ],
  })

  state = projectionDefinition.apply(state, { type: 'tool/result', data: { message: { source: { callId: 'r1' } }, meta: roundMeta(1) } })
  const b1 = await tools.get('roundtable_sidebar_board').execute({
    round: 1,
    synthesis: 'R1 synthesis.',
    coreContradiction: 'Phase vs enzyme pool.',
    graphNodes: [
      { id: 'n-phase', label: 'Phase invariance', kind: 'position', status: 'new', speakers: ['chen-xi'] },
      { id: 'n-enzyme', label: 'Enzyme pool', kind: 'position', status: 'new', speakers: ['zhou-mu'] },
    ],
    graphEdges: [{ from: 'n-phase', to: 'n-enzyme', kind: 'clashes', label: 'Mechanism split' }],
    stances: [{ id: 'zhou-mu', name: '周牧', stance: 'Enzyme pool drives 4-mer', shift: 'new', position: 70 }],
    cruxes: [{
      id: 'phase-vs-chemistry',
      question: '长度周期相位不变能否判别机制？',
      status: 'open',
      raisedBy: 'zhou-mu',
      axis: { left: '相位可判别', right: '相位恒同构' },
      settleBy: 'MNase 锚定对照换酶实验。',
      positions: [{ speakerId: 'zhou-mu', text: '受酶池控制。', move: 'new', position: 70 }],
    }],
  }, { agent: { session }, callId: 'b1' })
  state = projectionDefinition.apply(state, { type: 'tool/result', data: { message: { source: { callId: 'b1' }, isError: false }, meta: b1 } })

  // Exact v0.7.0 Session A Round 2 failure mode: "zhu-mu" instead of "zhou-mu" across graphNodes, stances, cruxes, effects, plus "user" in graphNodes.0.speakers
  state = projectionDefinition.apply(state, { type: 'tool/result', data: { message: { source: { callId: 'r2' } }, meta: roundMeta(2) } })
  const b2 = await tools.get('roundtable_sidebar_board').execute({
    round: 2,
    synthesis: '遮蔽窗口一致性被收束。',
    coreContradiction: '同观测可解释为酶池改变或分层伪影。',
    graphNodes: [
      { id: 'n-user', label: 'User counterexample', kind: 'assumption', status: 'new', speakers: ['user', 'zhou-mu'] },
      { id: 'n-enzyme', label: 'Enzyme pool shifted', kind: 'position', status: 'shifted', speakers: ['zhu-mu', 'zhou-mu'] },
    ],
    graphEdges: [{ from: 'n-user', to: 'n-enzyme', kind: 'supports', label: 'Requires control' }],
    stances: [{ id: 'zhu-mu', name: '周牧', stance: '改为同分数白细胞比较', shift: 'shifted', position: 68 }],
    cruxes: [{
      id: 'phase-vs-chemistry',
      status: 'converging',
      positions: [{ speakerId: 'zhu-mu', text: '同分数白细胞是否偏移。', move: 'shifted', position: 68 }],
    }],
    effects: [{ ref: 'r2-zhu-mu', crux: 'phase-vs-chemistry', kind: 'concede' }],
  }, { agent: { session }, callId: 'b2' })
  assert.deepEqual(b2.graphNodes[0].speakers, ['zhou-mu'])
  assert.deepEqual(b2.graphNodes[1].speakers, ['zhou-mu'])
  assert.equal(b2.stances[0].id, 'zhou-mu')
  assert.equal(b2.cruxes[0].positions[0].speakerId, 'zhou-mu')
  assert.equal(b2.effects[0].ref, 'r2-zhou-mu')
  assert.ok(b2.warnings.some(w => w.includes('"zhu-mu"') && w.includes('"zhou-mu"')))
  state = projectionDefinition.apply(state, { type: 'tool/result', data: { message: { source: { callId: 'b2' }, isError: false }, meta: b2 } })
  assert.equal(state.telemetry.boardFailures, 0)

  // Report draft with r2-zhu-mu typo ref resolves cleanly to r2-zhou-mu
  const rep = await tools.get('roundtable_sidebar_report').execute({
    status: 'draft',
    questionType: 'explore',
    sections: {
      mechanisms: [{ text: '白细胞非肿瘤片段对照组判别机制。', refs: ['r2-zhu-mu', 'crux:phase-vs-chemistry'] }],
      discriminators: [{ text: 'MNase 换酶实验。', refs: ['crux:phase-vs-chemistry'] }],
    },
  }, { agent: { session }, callId: 'rep-typo' })
  assert.deepEqual(rep.sections.mechanisms[0].refs, ['r2-zhou-mu', 'crux:phase-vs-chemistry'])

  // Completely fabricated unknown speaker still rejects
  await assert.rejects(() => tools.get('roundtable_sidebar_board').execute({
    round: 2,
    synthesis: 's',
    coreContradiction: 'c',
    graphNodes: [
      { id: 'n-user', label: 'A', speakers: ['ghost-speaker'] },
      { id: 'n-enzyme', label: 'B', speakers: [] },
    ],
    graphEdges: [],
  }, { agent: { session }, callId: 'b-bad' }), /unknown speaker "ghost-speaker"/u)
})

test('v0.7.2 regressions: omitted board round inference (B-board-missing-round.json) and Unicode/slash lengthGuidance parsing (speech-length-parser-proof.json)', async () => {
  // 1. Unicode <= / slash-per-seat parsing & domain negative controls
  for (const sample of ['每席 ≤250 汉字', '≤250 汉字/席', '250 汉字/席', '<= 250 字', '每席不超过 250 汉字', '每轮每席不超过 250 汉字', '180-250 汉字/席']) {
    const parsed = parseLengthBudget(sample, true)
    assert.ok(parsed, `expected budget parse for "${sample}"`)
    assert.equal(parsed.max, 250)
    assert.equal(parsed.unit, 'han')
  }
  const wordParsed = parseLengthBudget('<= 200 words/seat', true)
  assert.deepEqual(wordParsed && { max: wordParsed.max, unit: wordParsed.unit }, { max: 200, unit: 'word' })

  for (const domainNoise of ['TF<1% 浅层 WGS', '≤150 bp 片段富集', 'EDTA vs Streck 各跑 ≥20 例含 3 例低 TF 阳性', '4–6 小时常温放置']) {
    assert.equal(parseLengthBudget(domainNoise, true), null, `must ignore domain quantity "${domainNoise}"`)
  }

  // Standalone validateBoardArgs without defaultRound still rejects omitted round
  assert.throws(() => validateBoardArgs({
    synthesis: 's',
    coreContradiction: 'c',
    graphNodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
    graphEdges: [],
  }), /"round" must be an integer between 1 and 99/u)

  // 2. Live round runtime: guestPrompt STRICT LENGTH LIMIT + body <=250 Han enforcement + opening-prompt fallback
  const session = { id: 'v072-live-session' }
  let state = projectionDefinition.init()
  const tools = new Map()
  const promptsSeen = []
  const longSpeech = '【论证】**批次下限必须随管型独立标定并进入触发门槛。**\n\n'
    + '按采血管和分离延迟分层定线，否则白细胞裂解释放基因组 DNA 会持续稀释真实肿瘤分数。'.repeat(14)
    + '\n\nTL;DR: 分层定线并校验精密度。'
  assert.ok(countHanChars(longSpeech) > 400)

  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: {
      getProvider: () => ({}),
      resolveMaxDepth: () => 2,
      async startActivation({ prompt }) {
        promptsSeen.push(prompt[0].text)
        return {
          result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: longSpeech }] }),
          async dispose() {},
        }
      },
    },
  }, { provider: 'spawn' })

  // Opening user prompt carries "每轮每席不超过 250 汉字" across a turn boundary before Round 1
  observeRoundSessionEvent(session, {
    type: 'user/message',
    data: {
      source: { kind: 'user' },
      content: [{ type: 'text', text: '讨论 TF<1% 浅层 WGS cfDNA 早筛上线标准，每轮每席不超过 250 汉字。' }],
    },
  })
  observeRoundSessionEvent(session, { type: 'turn/end', data: { turn: 1 } })

  const speakers = [
    { id: 'chen-jiaping', name: '陈嘉平', stance: 'S1', introduction: 'Intro 1' },
    { id: 'su-li', name: '苏黎', stance: 'S2', introduction: 'Intro 2' },
    { id: 'lin-yanqiu', name: '林砚秋', stance: 'S3', introduction: 'Intro 3' },
  ]
  const gp = guestPrompt({
    args: {
      topic: 'TF<1% 浅层 WGS cfDNA 早筛',
      question: '先定哪条触发阈值？',
      language: '中文',
      lengthGuidance: '≤250 汉字/席',
      speakers,
      context: { rosterDecision: '', direction: '', userInput: '', notes: '' },
    },
    speaker: speakers[0],
    round: 1,
  })
  assert.match(gp, /STRICT LENGTH LIMIT/u)

  const callR1 = {
    type: 'tool/call',
    seq: 1,
    data: { name: 'roundtable_sidebar_round', callId: 'call-v072-r1', turn: 2, step: 1 },
  }
  observeRoundSessionEvent(session, callR1)
  const signal = new AbortController().signal
  const r1Result = await tools.get('roundtable_sidebar_round').execute({
    topic: 'TF<1% 浅层 WGS cfDNA 早筛：技术方案与上线验收标准',
    question: '如何界定分析层 LoD 与确认层 PPV 边界？',
    language: '中文',
    questionType: 'execute',
    mode: 'free',
    // Omit lengthGuidance completely to verify opening user prompt fallback + observeRoundSessionEvent survival
    speakers,
  }, { agent: { session }, callId: 'call-v072-r1', signal })
  observeRoundSessionEvent(session, {
    type: 'tool/result',
    sourceEventSeqs: [1],
    data: { message: { source: { callId: 'call-v072-r1' }, isError: false }, meta: r1Result },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'call-v072-r1' }, isError: false }, meta: r1Result },
  })
  assert.ok(promptsSeen.every(txt => txt.includes('STRICT LENGTH LIMIT')), 'opening prompt budget must inject STRICT LENGTH LIMIT even when lengthGuidance is omitted')
  for (const st of r1Result.statements) {
    assert.ok(countHanChars(st.body) <= 250, `R1 body exceeded 250 Han chars: ${countHanChars(st.body)}`)
  }

  const b1 = await tools.get('roundtable_sidebar_board').execute({
    round: 1,
    topic: r1Result.topic,
    synthesis: 'R1 synthesis.',
    coreContradiction: '分析层 LoD 与确认后 PPV 分界。',
    graphNodes: [
      { id: 'q-layer', label: 'Layer boundary', kind: 'question', status: 'new' },
      { id: 'pos-lod', label: 'LoD stratification', kind: 'position', status: 'new', speakers: ['chen-jiaping'] },
    ],
    graphEdges: [{ from: 'q-layer', to: 'pos-lod', kind: 'derives', label: 'Stratify' }],
    stances: speakers.map(s => ({ id: s.id, name: s.name, stance: s.stance, shift: 'new', position: 50 })),
    cruxes: [{
      id: 'signal-layer-lod',
      question: '批次下限是否必须进入确认触发规则？',
      status: 'open',
      raisedBy: 'lin-yanqiu',
      axis: { left: '仅放分层条件', right: '同时进触发规则' },
      settleBy: '比较双阈值下 PPV 损失。',
      positions: [{ speakerId: 'lin-yanqiu', text: '须进触发规则。', move: 'new', position: 80 }],
    }],
  }, { agent: { session }, callId: 'call-v072-b1' })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'call-v072-b1' }, isError: false }, meta: b1 },
  })

  // Round 2 with explicit Unicode "每席 ≤250 汉字"
  const callR2 = {
    type: 'tool/call',
    seq: 2,
    data: { name: 'roundtable_sidebar_round', callId: 'call-v072-r2', turn: 3, step: 1 },
  }
  observeRoundSessionEvent(session, callR2)
  const r2Result = await tools.get('roundtable_sidebar_round').execute({
    topic: r1Result.topic,
    question: '批次归哪层与桥接等效如何判定？',
    language: '中文',
    questionType: 'execute',
    mode: 'assumptions',
    lengthGuidance: '每席 ≤250 汉字',
    speakers,
  }, { agent: { session }, callId: 'call-v072-r2', signal })
  observeRoundSessionEvent(session, {
    type: 'tool/result',
    sourceEventSeqs: [2],
    data: { message: { source: { callId: 'call-v072-r2' }, isError: false }, meta: r2Result },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'call-v072-r2' }, isError: false }, meta: r2Result },
  })
  for (const st of r2Result.statements) {
    assert.ok(countHanChars(st.body) <= 250, `R2 body exceeded 250 Han chars: ${countHanChars(st.body)}`)
  }

  // 3. Exact B-board-missing-round.json Round 2 payload (omits "round", updates 5 cruxes including 1 settled + 4 open/converging)
  const missingRoundCall = {
    type: 'tool/call',
    seq: 3,
    data: { name: 'roundtable_sidebar_board', callId: 'call-v072-b2' },
  }
  state = projectionDefinition.apply(state, missingRoundCall)
  const b2ArgsFromV071 = {
    blindSpots: [
      '三位都把批次当成「技术偏差」，无人讨论采血管差异会同时改变 cfDNA 产量与片段长度分布，从而改变 bin 内有效分子数。',
      '桥接样本数与容忍带的统计功效在低 TF 层最薄，苏黎只提出改指标，未给出需要多少例才能判等效。',
      '5× 深度上限被当作充足预算，却无人核算它是否会让文库复杂度而非测序深度成为新瓶颈。',
    ],
    coreContradiction: '批次差异到底是一个「技术偏差项」（可在 LoD 分层内吸收），还是一个「信号语义项」（必须改变确认触发与假阳性预算申报）。',
    cruxes: [
      {
        id: 'signal-layer-lod',
        status: 'settled',
        resolution: '两层同数两用：判定内容不进确认层，批次灵敏度下限必须进触发规则。',
        reopenReason: '林砚秋与苏黎就「下限进触发规则」达成一致，陈嘉平接受分层前提。',
      },
      {
        id: 'depth-vs-baseline',
        question: '低 TF 灵敏度该买深度还是买配对基线？',
        status: 'converging',
        settleBy: '同批样本 1× 无配对与 0.3× 配对各画一条分层 LoD 曲线，看是否真的分开。',
        positions: [
          { speakerId: 'chen-jiaping', text: '桥接把全量重做换成预声明窗口内的等效性验证。', position: 78, move: 'held' },
          { speakerId: 'lin-yanqiu', text: '桥接只能减免不能豁免，判据必须分层加精密度。', position: 45, move: 'held' },
        ],
      },
      {
        id: 'bridge-equivalence-metric',
        question: '桥接等效性该判总量还是判分层下限偏移？',
        status: 'open',
        raisedBy: 'moderator',
        axis: { left: '20 例总量等效', right: '分层下限偏移带' },
        settleBy: '以参照批为 0，预声明偏移容忍带，并核算低 TF 层判等效所需样本量。',
        positions: [
          { speakerId: 'chen-jiaping', text: '各跑 ≥20 例含 3 例低 TF 阳性，窗口内判等效。', position: 25, move: 'new' },
          { speakerId: 'su-li', text: '3 例只判没崩；改判批次灵敏度下限的相对偏移。', position: 70, move: 'new' },
          { speakerId: 'lin-yanqiu', text: '须逐层比 LoD 置信区间重叠并同时验精密度。', position: 58, move: 'new' },
        ],
        evidence: ['tf-llod-3pct'],
      },
      {
        id: 'chip-confirmation',
        question: 'CHIP 假阳性是否必须内建确认闭环才可上线？',
        status: 'converging',
        settleBy: '统计确认闭环前后的 PPV 变化，并核算单例成本与报告周期增量。',
        positions: [
          { speakerId: 'su-li', text: '塌陷区靠下限上浮强制送确认，不靠拒检。', position: 80, move: 'shifted' },
          { speakerId: 'chen-jiaping', text: '文库塌陷只能靠入组门槛，下层兜不住。', position: 40, move: 'held' },
        ],
      },
      {
        id: 'preanalytic-tube-strata',
        question: 'EDTA 与 Streck 混批是否必须按采血管分层？',
        status: 'open',
        raisedBy: 'user',
        axis: { left: '混批统一出报告', right: '按管型分层独立定线' },
        settleBy: '同一样本双管型配对实验，比较 cfDNA 产量、片段分布与分层 LoD 偏移。',
        positions: [
          { speakerId: 'su-li', text: '管型改变产量与片段分布，等价于换了一个批次。', position: 75, move: 'new' },
        ],
      },
    ],
    effects: [
      { ref: 'r2-chen-jiaping', crux: 'bridge-equivalence-metric', kind: 'raise' },
      { ref: 'r2-su-li', crux: 'bridge-equivalence-metric', kind: 'oppose' },
      { ref: 'r2-su-li', crux: 'chip-confirmation', kind: 'push' },
      { ref: 'r2-lin-yanqiu', crux: 'bridge-equivalence-metric', kind: 'push' },
      { ref: 'r2-lin-yanqiu', crux: 'signal-layer-lod', kind: 'settle' },
    ],
    factChecks: [
      {
        id: 'tube-yield-fragment',
        claim: '采血管类型与采血到分离血浆间隔共同决定 cfDNA 产量与片段分布。',
        note: 'Warton 等 Mol Diagn Ther 2017（PMID 28631163）；Sci Rep 2025。',
        source: 'https://www.nature.com/articles/s41598-025-03508-4',
        status: 'verified',
      },
      {
        id: 'edta-delay-gdna',
        claim: 'EDTA 管室温放置 4–6 小时后白细胞裂解释放 gDNA 稀释肿瘤分数。',
        note: 'PMC13033619 综述。',
        source: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13033619/',
        status: 'verified',
      },
    ],
    graphNodes: [
      { id: 'q-batch-layer', label: '批次归哪层', detail: '批次差异该写进 LoD 分层条件还是触发规则。', kind: 'question', status: 'new' },
      { id: 'pos-bridge-window', label: '预声明桥接窗口', detail: '桥接以预声明窗口替代全量重做。', kind: 'position', status: 'new', speakers: ['chen-jiaping'] },
      { id: 'pos-dual-threshold', label: '双阈值触发', detail: '阳性强度与批次下限构成双阈值。', kind: 'position', status: 'new', speakers: ['su-li', 'lin-yanqiu'] },
      { id: 'tension-flow', label: '拒检对送检', detail: '文库复杂度塌陷时拒检还是强制送确认。', kind: 'tension', status: 'new', speakers: ['chen-jiaping', 'su-li'] },
      { id: 'q-tube-strata', label: '混管型批次', detail: 'EDTA 与 Streck 混批可能整体平移 LoD。', kind: 'question', status: 'new' },
      { id: 'syn-round2', label: '同数两用', detail: '判定内容不进确认层，下限进触发规则。', kind: 'synthesis', status: 'new' },
      { id: 'fact-llod3', label: '3% 下限事实', detail: '已发表验证 3% TF 下 1× 与 0.1× 灵敏度。', kind: 'assumption', status: 'steady' },
    ],
    graphEdges: [
      { from: 'q-batch-layer', to: 'pos-bridge-window', kind: 'derives', label: '技术层答案' },
      { from: 'q-batch-layer', to: 'pos-dual-threshold', kind: 'derives', label: '触发层答案' },
      { from: 'pos-bridge-window', to: 'pos-dual-threshold', kind: 'clashes', label: '3 例判不了等效' },
      { from: 'tension-flow', to: 'pos-bridge-window', kind: 'clashes', label: '拒检 vs 送确认' },
      { from: 'q-tube-strata', to: 'tension-flow', kind: 'supports', label: '预分析层新变量' },
      { from: 'pos-dual-threshold', to: 'syn-round2', kind: 'derives', label: '同数两用' },
      { from: 'q-tube-strata', to: 'syn-round2', kind: 'derives', label: '待定' },
    ],
    stances: [
      { id: 'chen-jiaping', name: '陈嘉平', position: 45, shift: 'refined', stance: '批次归 LoD 分层，桥接窗口预声明；塌陷区靠入组门槛。', delta: '转向分层判据' },
      { id: 'su-li', name: '苏黎', position: 76, shift: 'refined', stance: '双阈值：强度与批次下限；桥接须判下限偏移带。', delta: '塌陷区改为下限上浮' },
      { id: 'lin-yanqiu', name: '林砚秋', position: 55, shift: 'refined', stance: '桥接逐层判 LoD 区间与精密度，假阳性预算不可减免。', delta: '接受下限进触发规则' },
    ],
    synthesis: 'R2 把「批次归哪层」拆成了两个可执行的答案。',
    tensionAxis: { id: 'analysis-lod-vs-clinical-ppv', left: '分析层 LoD 三件套', right: '临床层确认后 PPV' },
    topic: r1Result.topic,
  }
  const b2 = await tools.get('roundtable_sidebar_board').execute(b2ArgsFromV071, { agent: { session }, callId: 'call-v072-b2' })
  assert.equal(b2.round, 2)
  assert.ok(b2.warnings?.some(w => w.includes('round omitted; auto-inferred round 2')))
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'call-v072-b2' }, isError: false }, meta: b2 },
  })
  assert.equal(state.telemetry.boardFailures, 0)
  assert.equal(state.boards.length, 2)
  await assert.rejects(
    () => tools.get('roundtable_sidebar_board').execute({ ...b2ArgsFromV071, round: 7 }, { agent: { session }, callId: 'call-v072-b7' }),
    /round 7 has not run/u,
  )
})

test('v0.7.3 six-barrier red-team regressions: search tracking, schema alignment, crux/board self-healing, clash-safe <=250 truncation, source/ack guards, and HTML anchor parity', async () => {
  const session = { id: 'v073-barrier-session' }
  let state = projectionDefinition.init()
  const tools = new Map()
  apply({ effect: fn => fn(), skills: { register() {} }, on() {} })
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    subagents: {
      getProvider: () => ({}),
      resolveMaxDepth: () => 2,
      async startActivation() {
        return {
          result: Promise.resolve({
            stopReason: 'completed',
            output: [{ type: 'text', text: '【论证】**主结论先行。**\n\nTL;DR: 一句话。' }],
          }),
          async dispose() {},
        }
      },
    },
  }, { provider: 'spawn' })

  const roundTool = tools.get('roundtable_sidebar_round')
  const boardTool = tools.get('roundtable_sidebar_board')
  const reportTool = tools.get('roundtable_sidebar_report')
  const signal = new AbortController().signal

  // Barrier 2: schema alignment (healed inputs must not be blocked by rigid schema enums / additionalProperties / integers)
  assert.equal(roundTool.parameters.properties.mode.enum, undefined)
  assert.equal(roundTool.parameters.properties.questionType.enum, undefined)
  assert.equal(boardTool.parameters.properties.round.type, 'number')
  assert.equal(boardTool.parameters.properties.stances.items.additionalProperties, undefined)
  assert.equal(boardTool.parameters.properties.cruxes.items.properties.positions.items.additionalProperties, undefined)
  assert.equal(reportTool.parameters.properties.sections.additionalProperties, undefined)
  assert.equal(boardTool.output.schema.additionalProperties, false)

  // Barrier 4 & 5: false-positive guards on parseLengthBudget, URL_RE, FILE_RE, and CONTROL_ACK_RE
  for (const trap of ['检索词 <= 90 字符', '每张节点标题不超过 40 字', '摘要 100-150 字', '字节 <= 256 字节']) {
    assert.equal(parseLengthBudget(trap, false), null, `free-form text must not trigger budget: ${trap}`)
  }
  assert.equal(parseLengthBudget('检索词 <= 90 字符', true), null)
  assert.equal(isLocatableFactSource('model/memory'), false)
  assert.equal(isLocatableFactSource('EDTA/Streck'), false)
  assert.equal(isLocatableFactSource('dsh-roundtable-sidebar/tools.js#L10'), true)
  const cjkUrlTokens = extractSourceTokens('见https://pubmed.ncbi.nlm.nih.gov/38490303/（PubMed）或')
  assert.ok(cjkUrlTokens.includes('https://pubmed.ncbi.nlm.nih.gov/38490303'))
  assert.equal(cjkUrlTokens.some(tok => tok.includes('%EF%BC%88') || tok.includes('（')), false)

  // Barrier 4B: oversized lead sentence must NOT crowd out userInput response or peer clash
  const budget250 = { raw: '每席不超过 250 汉字', min: 0, max: 250, unit: 'han' }
  const clashBody = [
    `**${'核小体遮蔽窗口虽然保持了主峰周期与百六十六碱基的稳定分布但在多癌种样本和妊娠早期队列之间却无法独立固定末端基序频率因此仅靠保护窗定位模型会系统性遗漏游离酶谱切换引起的四聚体切点重组'.repeat(1)}，**`,
    '针对【你】提出的肝癌与妊娠窗口相同而基序不同反例，须先按片段长度分层匹配再比对末端。',
    '韩铮刚才认为长度匹配后差异若消失就证伪了酶谱切换，恰恰倒果为因。',
  ].join('\n\n')
  const trimmedClash = enforceBodyLengthBudget(clashBody, budget250, {
    speakers: [{ id: 'zhou-mu', name: '周牧' }, { id: 'han-zheng', name: '韩铮' }],
    context: { userInput: '肝癌与妊娠遮蔽窗口几乎一样，但末端 CCCA 基序比例差很多' },
  })
  assert.ok(countHanChars(trimmedClash) <= 250, `trimmed Han count ${countHanChars(trimmedClash)} must be <= 250`)
  assert.match(trimmedClash, /反例|【你】|分层/u, 'must preserve userInput response')
  assert.match(trimmedClash, /韩铮/u, 'must preserve named peer clash')

  // Tight budget with user keyword only in trailing clause preserves 【你】 clause
  const tightUserBody = [
    '**首段结论给出固定门限。**',
    '先写一段纯属背景填充的长句用来模拟没有实质约束的信息展开测试裁剪机制如何优先保留后面出现的用户约束关键词，这里针对【你】关心的抗凝管混批误差与假阳性漂移做硬性阻断。',
  ].join('\n\n')
  const trimmedTightUser = enforceBodyLengthBudget(tightUserBody, { raw: '每席 ≤60 汉字', min: 0, max: 60, unit: 'han' }, {
    speakers: [{ id: 'zhou-mu', name: '周牧' }],
    context: { userInput: 'EDTA 混 Streck' },
  })
  assert.ok(countHanChars(trimmedTightUser) <= 60)
  assert.match(trimmedTightUser, /【你】/u, 'tight budget must keep clause referencing 【你】')

  // Failed Round 1 must NOT set hasStartedRound in projection OR round-lifecycle, so roster revision chat is NOT injected into R1 userInput
  const r1FailCall = { type: 'tool/call', seq: 8, data: { name: 'roundtable_sidebar_round', callId: 'c-r1-fail', turn: 1, step: 1 } }
  const r1FailRes = { type: 'tool/result', seq: 9, sourceEventSeqs: [8], data: { message: { source: { callId: 'c-r1-fail' }, isError: true }, meta: {} } }
  const rosterRevisionMsg = { type: 'user/message', seq: 9, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '请把第三位嘉宾换成研究片段长度的专家，重新确认阵容。' }] } }
  observeRoundSessionEvent(session, r1FailCall)
  state = projectionDefinition.apply(state, r1FailCall)
  observeRoundSessionEvent(session, r1FailRes)
  state = projectionDefinition.apply(state, r1FailRes)
  observeRoundSessionEvent(session, rosterRevisionMsg)
  state = projectionDefinition.apply(state, rosterRevisionMsg)
  assert.equal(state.telemetry.hasStartedRound, false)
  assert.deepEqual(state.telemetry.pendingUserInputs, [])

  // Barrier 1 & 3 & P1-4: long uppercase/underscore speaker IDs in roundTool + mandatory top search render + procedural ACK suppression
  const ackMsg = {
    type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text: '批准多轮计划并自动推进' }] },
  }
  observeRoundSessionEvent(session, ackMsg)
  state = projectionDefinition.apply(state, ackMsg)
  assert.equal(getSearchesInCurrentRound(session), 0)
  const r1Call = { type: 'tool/call', seq: 10, data: { name: 'roundtable_sidebar_round', callId: 'c-r1', turn: 1, step: 2 } }
  observeRoundSessionEvent(session, r1Call)
  state = projectionDefinition.apply(state, r1Call)
  const r1Meta = await roundTool.execute({
    topic: 'cfDNA 技术方案与上线验收标准',
    question: '边界如何切分？',
    language: '中文',
    mode: 'sowhat',
    // Omit questionType intentionally to test inferredExecuteTopic fallback in board R1
    speakers: [
      { id: 'Clinical_Oncologist_Lead_Bench_1', name: '周牧', stance: 'S1' },
      { id: 'han-zheng', name: '韩铮', stance: 'S2' },
    ],
  }, { agent: { session }, callId: 'c-r1', signal })
  assert.equal(r1Meta.context.userInput, '', 'failed R1 + roster revision chat must never leak into R1 userInput')
  assert.equal(r1Meta.speakers?.[0]?.id ?? r1Meta.panel[0].id, 'clinical-oncologist-lead-bench-1')
  assert.equal(r1Meta.mode, 'so-what')
  const r1Rendered = roundTool.output.render({}, r1Meta)[0].text
  assert.match(r1Rendered.split('\n')[0], /MANDATORY ROUND 1 SEARCH/u)
  observeRoundSessionEvent(session, {
    type: 'tool/result',
    sourceEventSeqs: [10],
    data: { message: { source: { callId: 'c-r1' }, isError: false }, meta: r1Meta },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'c-r1' }, isError: false }, meta: r1Meta },
  })
  assert.equal(state.telemetry.pendingUserInputs.length, 0, 'CONTROL_ACK_RE must suppress procedural approval')

  // Round 1 board: 0 searches does NOT throw (0% boardFailures), warns in output.render, sets inferredExecuteTopic goalHint, and seeds 4 open cruxes
  observeRoundSessionEvent(session, { type: 'tool/call', seq: 11, data: { name: 'roundtable_sidebar_board', callId: 'c-b1', turn: 1, step: 2 } })
  const b1 = await boardTool.execute({
    round: 1,
    synthesis: 'R1 conclusion.',
    coreContradiction: 'Depth vs baseline.',
    graphNodes: [
      { id: 'n1', label: 'Node 1', speakers: ['Clinical_Oncologist_Lead_Bench_1', '你'] },
      { id: 'n2', label: 'Node 2', speakers: ['han-zheng'] },
      { id: 'n-r1-ephemeral', label: 'R1 Ephemeral' },
    ],
    graphEdges: [{ from: 'n1', to: 'n2', kind: 'clashes', label: 'split' }],
    factChecks: [
      { id: 'fc-r1-window-evidence', claim: 'Window claim', status: 'verified', source: 'https://example.com/r1' },
      { id: 'unlocatable-check', claim: 'Weak citation', status: 'verified', source: 'Nature 2023' }, // should auto-downgrade live!
    ],
    cruxes: [
      { id: 'c-one', question: '第一个争点问题？', status: 'open', settleBy: '实验一。' },
      { id: 'c-two', question: '第二个分歧问题？', status: 'settled', resolution: '已有定论。' },
      { id: 'c-three', question: '第三个检验标准？', status: 'open', settleBy: '实验三。' },
      { id: 'c-four', question: '第四个质控口径？', status: 'open', settleBy: '实验四。' },
      { id: 'c-five', question: '第五个混管误差？', status: 'open', settleBy: '实验五。' },
    ],
  }, { agent: { session }, callId: 'c-b1', signal })
  assert.equal(b1.factChecks[1].status, 'unverified')
  assert.ok(b1.warnings.some(w => w.includes('unverified')))
  assert.match(b1.goalHint, /批准多轮计划并自动推进/u, 'inferredExecuteTopic must trigger execute R1 goalHint')
  const b1Rendered = boardTool.output.render({}, b1)[0].text
  assert.match(b1Rendered, /Per-round search note/u)
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'c-b1' }, isError: false }, meta: b1 },
  })

  // Record a real web_search before Round 2 completes -> counter resets on round completion -> new search before R2 board
  observeRoundSessionEvent(session, { type: 'tool/call', seq: 12, data: { name: 'roundtable_sidebar_round', callId: 'c-r2', turn: 2, step: 1 } })
  const r2Meta = await roundTool.execute({
    topic: 'cfDNA 技术方案与上线验收标准',
    question: 'R2 检验',
    language: '中文',
    speakers: [
      { id: 'Clinical_Oncologist_Lead_Bench_1', name: '周牧', stance: 'S1' },
      { id: 'han-zheng', name: '韩铮', stance: 'S2' },
    ],
  }, { agent: { session }, callId: 'c-r2', signal })
  observeRoundSessionEvent(session, {
    type: 'tool/result',
    sourceEventSeqs: [12],
    data: { message: { source: { callId: 'c-r2' }, isError: false }, meta: r2Meta },
  })
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'c-r2' }, isError: false }, meta: r2Meta },
  })
  observeRoundSessionEvent(session, { type: 'tool/call', seq: 13, data: { name: 'web_search', callId: 'c-ws2', turn: 2, step: 2 } })
  assert.equal(getSearchesInCurrentRound(session), 1)

  // P0-3 + P0-4: Round 2 board adds 6 new cruxes on top of 4 open (overflow -> must auto-settle without wiping cruxes/effects!),
  // reopens settled crux c-two as "converging", passes short update question "短问", duplicate node IDs, and single node backfill!
  const b2 = await boardTool.execute({
    synthesis: 'R2'.repeat(900), // >1600 chars -> trimmed without throwing!
    coreContradiction: 'Core split R2.',
    graphNodes: [
      { id: 'n-r2-only', label: 'R2 Node', kind: 'question', status: 'new', speakers: ['主持人'] },
      { id: 'n-r2-only', label: 'R2 Node Updated', kind: 'question', status: 'steady', speakers: ['han-zheng'] },
    ],
    graphEdges: [],
    stances: [
      { id: '周牧', name: '周牧', stance: 'S1', shift: 'steady', position: '75%' },
      { id: 'han-zheng', name: '韩铮', stance: 'S2', shift: 'refined', position: 30 },
    ],
    factChecks: [
      { id: 'window-evidence', claim: 'Window claim', status: 'verified', source: 'https://example.com/r2' },
    ],
    cruxes: [
      { id: 'c-one', question: '短问', status: 'open' }, // <4 char update -> preserved prev.question
      { id: 'c-two', status: 'converging' }, // settled -> converging -> coerced to open + reopenReason
      { id: 'c-new-a', question: '全新争点甲是否独立？', status: 'open', settleBy: '检验甲。' },
      { id: 'c-new-b', question: '全新争点乙如何校准？', status: 'open', settleBy: '检验乙。' },
      { id: 'c-new-c', question: '全新争点丙门槛多少？', status: 'open', settleBy: '检验丙。' },
      { id: 'c-new-d', question: '全新争点丁样本量？', status: 'open', settleBy: '检验丁。' },
    ],
    effects: [
      { ref: 'r2-han-zheng', crux: 'c-one', kind: 'push' },
    ],
  }, { agent: { session }, callId: 'c-b2', signal })
  assert.equal(b2.round, 2)
  assert.equal(b2.graphNodes.length, 2, 'single deduplicated node must backfill a companion node')
  assert.equal(b2.stances[0].position, 75)
  assert.ok(Array.isArray(b2.cruxes) && b2.cruxes.length > 0, 'P0-3: cruxes must NOT wipe to undefined on MAX_ACTIVE_CRUXES overflow')
  assert.ok(Array.isArray(b2.effects) && b2.effects.length === 1, 'P0-3: effects must NOT wipe to undefined')
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: { message: { source: { callId: 'c-b2' }, isError: false }, meta: b2 },
  })
  assert.equal(state.ledger.cruxes.filter(c => c.status === 'open' || c.status === 'converging').length <= 4, true)
  assert.equal(state.telemetry.boardFailures, 0)
  assert.doesNotMatch(boardTool.output.render({}, b2)[0].text, /Per-round search note/u)

  // Barrier 1 (P1-3) + Barrier 3 (saveReport healing): inside <goal_round>, report render suppresses ask_user_question;
  // resolves Chinese ref r2-周牧, check:window-evidence, historical-only graphNodeIds backfill, and rejects r5-han-zheng
  observeRoundSessionEvent(session, { type: 'user/message', data: { source: { kind: 'goal', round: 1 }, content: [{ type: 'text', text: '<goal_round>R2</goal_round>' }] } })
  const rep = await reportTool.execute({
    status: 'draft',
    questionType: 'execute',
    graphNodeIds: ['n-r1-ephemeral'], // R1-only node -> should backfill from final board rather than dropping graph
    sections: {
      recommendation: [{ text: 'Adopt tiered LoD gate.', refs: ['r2-周牧', 'check:window-evidence'] }],
      actions: [
        'Run paired validation [r2-han-zheng, fc-r1-window-evidence].',
        '采用 pcr2-assay 与 tier1-score 核验 chr1-22 片段（r2-周牧、check:window-evidence）。',
        'Verify crux [crux:c-one].',
      ],
      openQuestions: [{ text: 'Extra section from explore', refs: [] }], // extra cross-type section with required sections present -> healed
    },
  }, { agent: { session }, callId: 'c-rep', signal })
  assert.deepEqual(rep.sections.recommendation[0].refs, ['r2-clinical-oncologist-lead-bench-1', 'check-r2-1'])
  assert.deepEqual(rep.sections.actions[0].refs, ['r2-han-zheng', 'check-r2-1'])
  assert.deepEqual(rep.sections.actions[1].refs, ['r2-clinical-oncologist-lead-bench-1', 'check-r2-1'])
  assert.ok(rep.graphNodeIds.length >= 1 && rep.graphNodeIds.includes('n-r2-only'))
  const goalRepRender = reportTool.output.render({}, rep)[0].text
  assert.match(goalRepRender, /NEVER call ask_user_question/u)
  assert.match(goalRepRender, /update_goal\(action: "complete"\)/u)
  state = projectionDefinition.apply(state, { type: 'tool/result', data: { meta: rep } })

  // Non-existent round reference MUST still reject
  await assert.rejects(() => reportTool.execute({
    status: 'draft',
    questionType: 'execute',
    sections: {
      recommendation: [{ text: 'Rec', refs: ['r5-han-zheng'] }],
      actions: [{ text: 'Act', refs: ['r2-han-zheng'] }],
    },
  }, { agent: { session }, callId: 'c-rep-bad', signal }), /Invalid reference/u)

  // Barrier 6: client HTML exports merge fc-r1-window-evidence + window-evidence cleanly & resolve 100% of hash anchors
  const fakeReact = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const merged = props ? { ...props } : {}
      if (children.length === 1) merged.children = children[0]
      else if (children.length > 1) merged.children = children
      if (typeof type === 'function') return type(merged)
      return { type, props: merged }
    },
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useMemo: fn => fn(),
    useEffect() {},
    useRef: init => ({ current: init }),
    useCallback: fn => fn,
  }
  const modules = {}
  const prevWin = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(def) {
        modules[def.id] = def.factory(id => (id === 'react' ? fakeReact : null))
      },
    },
  }
  try {
    new Function(readFileSync(new URL('../client.js', import.meta.url), 'utf8'))()
  } finally {
    globalThis.window = prevWin
  }
  const clientSlots = {}
  const clientDicts = {}
  modules['@insightpaper/dsh-roundtable-sidebar'].apply({
    get: () => undefined,
    sidebarRightTabs: { register: () => () => {} },
    effect: fn => fn(),
    locale: { register: (_n, l, d) => { clientDicts[l] = d; return () => {} }, bind: () => k => clientDicts.zh[k] || k },
    slots: { inject: (_n, f) => f(), register: (m, c) => { clientSlots[`${m.name}:${m.key || m.id || ''}`] = c; return () => {} } },
  })
  const tFn = (k, vals = {}) => (clientDicts.zh[k] || k).replace(/\{(\w+)\}/gu, (_, n) => String(vals[n]))
  const wbNode = clientSlots['sidebar.right.pane.tab:@insightpaper/dsh-roundtable-sidebar/workbench']({
    t: tFn,
    sessionId: 'v073-barrier-session',
    useProjection: () => state,
  })
  const findNodes = (node, pred, out = []) => {
    if (!node) return out
    if (Array.isArray(node)) { node.forEach(n => findNodes(n, pred, out)); return out }
    if (typeof node === 'object') {
      if (pred(node)) out.push(node)
      findNodes(node.props?.children, pred, out)
    }
    return out
  }
  const prevDoc = globalThis.document
  const prevCreateUrl = URL.createObjectURL
  const prevRevokeUrl = URL.revokeObjectURL
  const htmlBlobs = []
  try {
    URL.createObjectURL = blob => { htmlBlobs.push(blob); return 'blob:v073' }
    URL.revokeObjectURL = () => {}
    globalThis.document = {
      createElement: () => ({ click() {}, remove() {} }),
      body: { appendChild() {} },
    }
    for (const label of [tFn('reportArchiveDownload'), tFn('reportActionDownload')]) {
      const btn = findNodes(wbNode, n => n.type === 'button' && String(n.props?.children).startsWith(label))[0]
      assert.ok(btn, `missing export button ${label}`)
      btn.props.onClick()
    }
  } finally {
    globalThis.document = prevDoc
    URL.createObjectURL = prevCreateUrl
    URL.revokeObjectURL = prevRevokeUrl
  }
  const [archiveHtml, actionHtml] = await Promise.all(htmlBlobs.map(b => b.text()))
  assert.equal([...archiveHtml.matchAll(/id="check-window-evidence"/gu)].length, 1, 'archive.html must merge fc-r1-window-evidence and window-evidence into 1 article')
  assert.match(archiveHtml, /id="check-r1-1"/u)
  assert.match(archiveHtml, /id="check-r2-1"/u)
  const archiveIds = new Set([...archiveHtml.matchAll(/\bid="([^"]+)"/gu)].map(m => m[1]))
  const actionIds = new Set([...actionHtml.matchAll(/\bid="([^"]+)"/gu)].map(m => m[1]))
  assert.equal(actionIds.size, [...actionHtml.matchAll(/\bid="([^"]+)"/gu)].length, 'action.html DOM IDs must be unique')
  for (const m of actionHtml.matchAll(/href="#([^"]+)"/gu)) {
    assert.ok(actionIds.has(m[1]), `broken internal anchor #${m[1]} in action.html`)
  }
  for (const m of actionHtml.matchAll(/-archive\.html#([^"]+)"/gu)) {
    assert.ok(archiveIds.has(m[1]), `broken cross-file anchor #${m[1]} into archive.html`)
  }
})

test('v0.7.4 regression: internal guest provider registers silently and applies zero-tool persona on agent/created', () => {
  const registered = []
  let createdHandler
  let disposed = false
  apply({
    on() {},
    effect: fn => fn(),
    inject(names, fn) {
      if (names.includes('subagents')) {
        fn({
          subagents: {
            getProvider: () => undefined,
            registerProvider(provider) {
              if (provider.start === undefined && provider.continuable !== true) {
                throw new Error(`subagent provider "${provider.name}" must declare continuable or implement start (UNSUPPORTED_CAPABILITY)`)
              }
              registered.push(provider)
              return () => { disposed = true }
            },
          },
          effect(cleanupFn) {
            const disposer = cleanupFn()
            if (typeof disposer === 'function') this._cleanup = disposer
          },
          on(ev, handler) {
            if (ev === 'agent/created') createdHandler = handler
          },
        })
      }
    },
  })
  assert.deepEqual(registered.map(r => r.name), [GUEST_PROVIDER_NAME, WRITER_PROVIDER_NAME])
  assert.equal(registered[0].capabilities.agentPreset, false)
  assert.equal(registered[0].inheritsParentContext, false)
  assert.equal(registered[0].continuable, true)
  assert.equal(typeof registered[0].prepareContinuable, 'function')
  assert.equal(registered[1].capabilities.agentPreset, false)
  assert.equal(registered[1].inheritsParentContext, false)
  assert.equal(registered[1].continuable, true)
  assert.equal(typeof registered[1].prepareContinuable, 'function')
  assert.equal(typeof createdHandler, 'function')

  const calls = []
  const guestAgent = {
    session: { snapshotEvents: () => [{ type: 'subagent/descriptor', data: { provider: GUEST_PROVIDER_NAME } }] },
    ctx: {
      tools: { restrict: arg => calls.push(['restrict', arg]) },
      systemPrompt: {
        getSectionOrder: k => (k === 'DEPLOYMENT_PERSONA_PREFIX' ? 10 : 0),
        section: arg => calls.push(['section', arg]),
        suppressRuntimeContext: () => calls.push(['suppressRuntimeContext']),
      },
    },
  }
  createdHandler({ agent: guestAgent })
  assert.deepEqual(calls[0], ['restrict', { allow: [] }])
  assert.equal(calls[1][0], 'section')
  assert.equal(calls[1][1].name, 'deployment:persona-prefix')
  assert.equal(calls[1][1].text, GUEST_PERSONA_PREFIX)
  assert.equal(calls[1][1].complete, true)
  assert.deepEqual(calls[2], ['suppressRuntimeContext'])

  // Regular agents (moderator or other subagents) remain untouched
  const nonGuestCalls = []
  const regularAgent = {
    session: { snapshotEvents: () => [{ type: 'subagent/descriptor', data: { provider: 'spawn' } }] },
    ctx: {
      tools: { restrict: () => nonGuestCalls.push('restrict') },
      systemPrompt: { section: () => nonGuestCalls.push('section'), suppressRuntimeContext: () => nonGuestCalls.push('suppress') },
    },
  }
  assert.equal(configureGuestAgent(regularAgent), false)
  assert.deepEqual(nonGuestCalls, [])
  assert.equal(disposed, false)
})

test('v0.7.4 UI regression: stance drift spectrum, dossier above full timeline speech, no raw check slugs, no hollow bars, clean tabStream in HTML', async () => {
  const fakeReact = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const merged = props ? { ...props } : {}
      if (children.length === 1) merged.children = children[0]
      else if (children.length > 1) merged.children = children
      if (typeof type === 'function') return type(merged)
      return { type, props: merged }
    },
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useMemo: fn => fn(),
    useEffect() {},
    useRef: init => ({ current: init }),
    useCallback: fn => fn,
  }
  const modules = {}
  const prevWin = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(def) { modules[def.id] = def.factory(id => (id === 'react' ? fakeReact : null)) },
    },
  }
  try {
    new Function(readFileSync(new URL('../client.js', import.meta.url), 'utf8'))()
  } finally {
    globalThis.window = prevWin
  }
  const clientSlots = {}
  const clientDicts = {}
  modules['@insightpaper/dsh-roundtable-sidebar'].apply({
    get: () => undefined,
    sidebarRightTabs: { register: () => () => {} },
    effect: fn => fn(),
    locale: { register: (_n, l, d) => { clientDicts[l] = d; return () => {} }, bind: () => k => clientDicts.zh[k] || k },
    slots: { inject: (_n, f) => f(), register: (m, c) => { clientSlots[`${m.name}:${m.key || m.id || ''}`] = c; return () => {} } },
  })
  const tFn = (k, vals = {}) => (clientDicts.zh[k] || k).replace(/\{(\w+)\}/gu, (_, n) => String(vals[n]))
  const wb = clientSlots['sidebar.right.pane.tab:@insightpaper/dsh-roundtable-sidebar/workbench']
  const findNodes = (node, pred, out = []) => {
    if (!node) return out
    if (Array.isArray(node)) { node.forEach(n => findNodes(n, pred, out)); return out }
    if (typeof node === 'object') {
      if (pred(node)) out.push(node)
      findNodes(node.props?.children, pred, out)
    }
    return out
  }
  const stringify = (node) => {
    if (!node) return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(stringify).join(' ')
    if (typeof node === 'object') return stringify(node.props?.children)
    return ''
  }

  const v074Tools = new Map()
  let st = projectionDefinition.init()
  apply({ effect: fn => fn(), skills: { register() {} }, on() {} })
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => st } } },
    tools: { register(tool) { v074Tools.set(tool.name, tool) } },
    subagents: { getProvider: () => ({}), resolveMaxDepth: () => 2 },
  }, { provider: 'spawn' })
  const v074BoardTool = v074Tools.get('roundtable_sidebar_board')
  const v074Session = { id: 'v074-ui' }

  st = projectionDefinition.apply(st, {
    type: 'tool/result',
    data: {
      meta: {
        kind: ROUND_META_KIND,
        round: 1,
        questionType: 'explore',
        mode: 'free',
        topic: 'cfDNA 甲基化用于癌症 MRD',
        question: '低肿瘤分数下如何区分组织损伤？',
        panel: [{ id: 'lu-yuming', name: '卢煜明', stance: '先证明肿瘤特异性', introduction: '香港中文大学', dossier: 'Lo et al. PNAS 2010' }],
        context: { userInput: '', direction: '', rosterDecision: '' },
        statements: [{ id: 'lu-yuming', name: '卢煜明', stance: '先证明肿瘤特异性', status: 'ok', action: '论证', tldr: '先证肿瘤特异性。', body: '**先证肿瘤特异性。**\n\n第一段完整正文。\n\n第二段实验细节。', model: '', assignedProvider: '', assignedModel: '' }],
      },
    },
  })
  const v074B1 = await v074BoardTool.execute({
    round: 1,
    topic: 'cfDNA 甲基化用于癌症 MRD',
    synthesis: '关注背景组织与 CHIP',
    coreContradiction: '广谱灵敏度 vs 特异性',
    cruxes: [{
      id: 'chip-specificity',
      question: '能否区分良性与 CHIP 背景？',
      status: 'open',
      axis: { left: '广谱多位点', right: '肿瘤特异性' },
      settleBy: '配对白细胞测序后比较',
      positions: [{ speakerId: 'lu-yuming', text: '先证信号来自肿瘤。', position: 70, move: 'new' }],
    }],
    effects: [],
    factChecks: [{ id: 'chip-background', claim: '配对白细胞可剔除部分CHIP假阳性', status: 'verified', source: 'https://pubmed.ncbi.nlm.nih.gov/32111602/' }],
    graphNodes: [{ id: 'n1', label: '特异信号', kind: 'question', status: 'new', speakers: ['lu-yuming'] }, { id: 'n2', label: 'CHIP背景', kind: 'assumption', status: 'new', speakers: ['lu-yuming'] }],
    graphEdges: [{ from: 'n1', to: 'n2', kind: 'clashes', label: '假阳性风险' }],
  }, { agent: { session: v074Session }, callId: 'v074-b1' })
  st = projectionDefinition.apply(st, { type: 'tool/result', data: { meta: v074B1 } })
  st = projectionDefinition.apply(st, {
    type: 'tool/result',
    data: {
      meta: {
        kind: ROUND_META_KIND,
        round: 2,
        questionType: 'explore',
        mode: 'free',
        topic: 'cfDNA 甲基化用于癌症 MRD',
        question: 'R2 标定方案',
        context: { userInput: '', direction: '', rosterDecision: '' },
        statements: [{ id: 'lu-yuming', name: '卢煜明', stance: '先证明肿瘤特异性', status: 'ok', action: '回应', tldr: '术前血浆稀释标定。', body: '术前血浆稀释标定细节内容。', model: '', assignedProvider: '', assignedModel: '' }],
      },
    },
  })
  const v074B2 = await v074BoardTool.execute({
    round: 2,
    topic: 'cfDNA 甲基化用于癌症 MRD',
    synthesis: '推进到 R2',
    coreContradiction: '标定阈值',
    cruxes: [{
      id: 'chip-specificity',
      question: '能否区分良性与 CHIP 背景？',
      status: 'converging',
      axis: { left: '广谱多位点', right: '肿瘤特异性' },
      settleBy: '配对白细胞测序后比较',
      positions: [{ speakerId: 'lu-yuming', text: '用术前血浆稀释。', position: 84, move: 'shifted' }],
    }],
    effects: [{ ref: 'r2-lu-yuming', crux: 'check:chip-background', kind: 'premise' }],
    factChecks: [],
    graphNodes: [{ id: 'n1', label: '特异信号', kind: 'question', status: 'steady', speakers: ['lu-yuming'] }, { id: 'n2', label: 'CHIP背景', kind: 'assumption', status: 'steady', speakers: ['lu-yuming'] }],
    graphEdges: [{ from: 'n1', to: 'n2', kind: 'clashes', label: '假阳性风险' }],
  }, { agent: { session: v074Session }, callId: 'v074-b2' })
  st = projectionDefinition.apply(st, { type: 'tool/result', data: { meta: v074B2 } })

  // Overview view checks
  const overviewTree = wb({ t: tFn, sessionId: 'v074-ui', useProjection: () => st, useTabInfo: () => ({ tab: { navigation: { params: { view: 'ledger' } } } }) })
  assert.equal(findNodes(overviewTree, n => n.props?.className === 'iprs-progress-seg').length, 0, 'hollow wireframe progress bars must be removed')
  assert.ok(findNodes(overviewTree, n => n.props?.className === 'iprs-graph-btn').length === 1, 'direct graph button must appear in overview header')
  const spectrum = findNodes(overviewTree, n => n.props?.className === 'iprs-crux-spectrum')[0]
  assert.ok(spectrum, 'CruxAxisTrack must render iprs-crux-spectrum')
  const spectrumText = stringify(spectrum)
  assert.match(spectrumText, /第 1→2 轮：向「肿瘤特异性」靠拢/u)
  assert.doesNotMatch(spectrumText, /向右移|向左移/u)

  // Timeline view checks
  const timelineTree = wb({ t: tFn, sessionId: 'v074-ui', useProjection: () => st, useTabInfo: () => ({ tab: { navigation: { params: { view: 'timeline' } } } }) })
  assert.equal(findNodes(timelineTree, n => String(n.props?.className || '').includes('iprs-inline-md')).length, 0)
  assert.equal(findNodes(timelineTree, n => String(n.props?.className || '').includes('iprs-read-full-btn')).length, 0)
  const timelineStr = stringify(timelineTree)
  assert.match(timelineStr, /第一段完整正文。/u)
  assert.match(timelineStr, /第二段实验细节。/u)
  assert.doesNotMatch(timelineStr, /chip-background/u, 'raw English check slug must not leak onto effect chips')
  assert.match(timelineStr, /补充依据 · 配对白细胞可剔除部分CHI…/u)

  // Dossier comes directly below .iprs-tl-shead inside .iprs-tl-main
  const mainCols = findNodes(timelineTree, n => n.props?.className === 'iprs-tl-main')
  assert.ok(mainCols.length >= 1)
  const firstKids = (Array.isArray(mainCols[0].props.children) ? mainCols[0].props.children : [mainCols[0].props.children]).filter(Boolean)
  assert.equal(firstKids[0].props?.className, 'iprs-tl-shead')
  assert.ok(String(firstKids[1].props?.className || '').includes('iprs-tl-dossier'), 'dossier must render directly below speaker header')
})

test('v0.7.5 documentation & localization purity gate: separate zh/en READMEs, meta.detail, and zero jargon or leaked tool names', () => {
  const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.files.includes('README.md'))
  assert.ok(pkg.files.includes('README.en.md'))

  const readmeZh = read('README.md')
  const readmeEn = read('README.en.md')
  const zhLocale = JSON.parse(read('locale/zh.json'))
  const enLocale = JSON.parse(read('locale/en.json'))
  const toolsZh = JSON.parse(read('locale/tools/zh.json'))
  const patch = read('cordis.patch.yml')

  assert.equal(zhLocale.meta.detail, 'README.md')
  assert.equal(enLocale.meta.detail, 'README.en.md')
  assert.match(readmeZh, /\*\*简体中文\*\*\s*·\s*\[English\]\(README\.en\.md\)/u)
  assert.match(readmeEn, /\[简体中文\]\(README\.md\)\s*·\s*\*\*English\*\*/u)

  // Strict language separation between README.md and README.en.md
  assert.doesNotMatch(readmeZh, /^##\s+[A-Za-z]/mu, 'README.md must not contain English section headings')
  assert.doesNotMatch(readmeEn, /^##\s+[\u4e00-\u9fff]/mu, 'README.en.md must not contain Chinese section headings')

  // Banned jargon and buzzwords across user-facing docs and Chinese locales
  const bannedJargon = [
    '辩证图谱', '演化合题', '结构张力', '争点账本', '证据账本', '模型路由',
    '单席超时', '可定位事实核查', '主持人预设', '赋能', '抓手', '闭环', '鲁棒性',
  ]
  const readmeZhProse = readmeZh.replace(/```[\s\S]*?```/gu, '')
  const surfaces = [
    ['README.md', readmeZhProse],
    ['locale/zh.json', JSON.stringify(zhLocale)],
    ['locale/tools/zh.json', JSON.stringify(toolsZh)],
  ]
  for (const [label, text] of surfaces) {
    for (const term of bannedJargon) {
      assert.equal(text.includes(term), false, `${label} must not contain jargon "${term}"`)
    }
    assert.doesNotMatch(text, /roundtable_sidebar_/u, `${label} must not expose internal tool names`)
  }
  const presetDescLine = patch.split('\n').find(l => l.trim().startsWith('description:')) || ''
  for (const term of bannedJargon) {
    assert.equal(presetDescLine.includes(term), false, `cordis.patch.yml description must not contain "${term}"`)
  }
  assert.doesNotMatch(pkg.description, /grounding dossiers|dialectical/iu)
  assert.doesNotMatch(readmeEn, /grounding dossiers|dialectical/iu)
})

test('v0.7.6 brand, icon, plain-language & topbar-punctuation gates: @熊言熊语 branding, 36x36 icon, zero jargon/leaks across zh/en/skill, no dangling dot', () => {
  const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  const pkg = JSON.parse(read('package.json'))
  const zhLocale = JSON.parse(read('locale/zh.json'))
  const enLocale = JSON.parse(read('locale/en.json'))
  const toolsZh = JSON.parse(read('locale/tools/zh.json'))
  const toolsEn = JSON.parse(read('locale/tools/en.json'))
  const patch = read('cordis.patch.yml')
  const skill = read('skill/SKILL.md')
  const toolsSrc = read('tools.js')
  const readmeZh = read('README.md')
  const readmeEn = read('README.en.md')
  const iconSvg = read('icon.svg')

  // 1. Creator branding across manifests, locales, patch, skill, and docs (allow npm scope @insightpaper/dsh-roundtable-sidebar in install commands)
  assert.equal(pkg.author, '熊言熊语')
  assert.equal(zhLocale.meta.title, '圆桌讨论 @熊言熊语')
  assert.equal(enLocale.meta.title, 'Roundtable @熊言熊语')
  assert.match(patch, /^\s*name:\s*圆桌讨论 @熊言熊语$/mu)
  assert.match(toolsZh.meta.title, /@熊言熊语/u)
  assert.match(toolsEn.meta.title, /@熊言熊语/u)
  assert.doesNotMatch(skill, /InsightPaper/u)
  assert.match(readmeZh, /@熊言熊语/u)
  assert.match(readmeZh, /kaopu_bear/u)
  assert.match(readmeEn, /@熊言熊语/u)
  assert.match(readmeEn, /kaopu_bear/u)
  for (const [label, content] of [
    ['locale/zh.json', JSON.stringify(zhLocale)],
    ['locale/en.json', JSON.stringify(enLocale)],
    ['locale/tools/zh.json', JSON.stringify(toolsZh)],
    ['locale/tools/en.json', JSON.stringify(toolsEn)],
    ['README.md', readmeZh.replace(/@insightpaper\/dsh-roundtable-sidebar/gu, '')],
    ['README.en.md', readmeEn.replace(/@insightpaper\/dsh-roundtable-sidebar/gu, '')],
  ]) {
    assert.doesNotMatch(content, /InsightPaper/iu, `${label} must not reference InsightPaper brand`)
  }

  // 2. Self-contained 36x36 SVG icon without background tile, text, style, or script
  assert.match(iconSvg, /width="36"\s+height="36"\s+viewBox="0 0 36 36"/u)
  assert.doesNotMatch(iconSvg, /<(?:text|style|script|foreignObject)\b/iu)
  assert.ok(Buffer.byteLength(iconSvg, 'utf8') < 16384)

  // 3. Zero obscure jargon or mixed-language leaks in Chinese & English UI and Skill option templates
  const zhText = [JSON.stringify(zhLocale.meta), ...Object.values(zhLocale.ui)].join('\n')
  const enUiText = [JSON.stringify(enLocale.meta), ...Object.values(enLocale.ui)].join('\n')
  for (const badZh of ['钢人', '失效模式', '放行回滚', '修正参数', '修改指令', '定稿指令', '(Recommended)']) {
    assert.equal(zhText.includes(badZh), false, `locale/zh.json contains banned phrasing: ${badZh}`)
    assert.equal(skill.includes(badZh), false, `skill/SKILL.md contains banned phrasing: ${badZh}`)
  }
  assert.doesNotMatch(toolsSrc, /【钢人】|Steelman/u)
  assert.doesNotMatch(enUiText, /roundtable_sidebar_|\bledger\b|\bcrux(?:es)?\b|\bsteelman\b|\bTL;DR\b|\bASCII\b|Fault line/iu)
  assert.match(skill, /批准多轮计划并自动推进/u)
  assert.match(toolsSrc, /批准多轮计划并自动推进/u)

  // 4. Zero dangling trailing dot on phaseBetween & review topbar
  assert.doesNotMatch(zhLocale.ui.phaseBetween, /·\s*$/u)
  assert.doesNotMatch(enLocale.ui.phaseBetween, /·\s*$/u)

  const fakeReact = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const merged = props ? { ...props } : {}
      if (children.length === 1) merged.children = children[0]
      else if (children.length > 1) merged.children = children
      if (typeof type === 'function') return type(merged)
      return { type, props: merged }
    },
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}] },
    useRef(init) { return { current: init } },
    useMemo(fn) { return fn() },
    useEffect() {},
    useCallback(fn) { return fn },
  }
  const modules = {}
  const prevWin = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(def) { modules[def.id] = def.factory(id => (id === 'react' ? fakeReact : null)) },
    },
  }
  try {
    new Function(read('client.js'))()
  } finally {
    globalThis.window = prevWin
  }
  const clientSlots = {}
  const dicts = {}
  modules['@insightpaper/dsh-roundtable-sidebar'].apply({
    get: () => undefined,
    sidebarRightTabs: { register: () => () => {} },
    effect: fn => fn(),
    locale: { register: (_n, l, d) => { dicts[l] = d; return () => {} }, bind: () => k => dicts.zh[k] || k },
    slots: { inject: (_n, f) => f(), register: (m, c) => { clientSlots[`${m.name}:${m.key || m.id || ''}`] = c; return () => {} } },
  })
  const reviewTopbar = clientSlots['sidebar.right.pane.tab:@insightpaper/dsh-roundtable-sidebar/workbench']({
    t: (k, vars) => (zhLocale.ui[k] || k).replace(/\{(\w+)\}/gu, (_, x) => String(vars?.[x] ?? `{${x}}`)),
    sessionId: 'dot-check',
    useProjection: () => ({
      topic: '测试无尾点',
      questionType: 'explore',
      roster: [{ id: 'a', name: '甲', stance: 's1' }],
      rounds: [{ round: 2, mode: 'free', topic: '测试无尾点', question: 'Q2', statements: [{ id: 'a', name: '甲', stance: 's1', status: 'ok', action: '论证', body: '正文', tldr: '要点' }] }],
      boards: [{ round: 2, topic: '测试无尾点', synthesis: 'S', coreContradiction: 'C', graphNodes: [], graphEdges: [], stances: [], factChecks: [], cruxes: [{ id: 'c1', question: 'Q', status: 'open', firstRound: 1, positions: [], settleBy: 'E' }] }],
      report: { round: 2, status: 'draft', questionType: 'explore', sections: { agreements: [], mechanisms: [{ text: 'M', refs: [] }], discriminators: [{ text: 'D', refs: [] }], openQuestions: [] }, graphNodeIds: [], userInput: '' },
    }),
  })
  const flatText = JSON.stringify(reviewTopbar)
  assert.doesNotMatch(flatText, /第 2 轮[^"]*·"/u, 'review topbar must never render a dangling trailing dot')
})

test('v0.8.0 DeepResearch report, panelist co-authors, opening search rule, 对话窗口/侧边栏 terminology, HTML & Markdown export', async () => {
  const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  const zhLocale = JSON.parse(read('locale/zh.json'))
  const skill = read('skill/SKILL.md')
  const readmeZh = read('README.md')
  const readmeEn = read('README.en.md')

  // 1. Terminology parity: no stale 左栏/右栏 in user-facing zh locale or README
  const zhUiJoined = [JSON.stringify(zhLocale.meta), ...Object.values(zhLocale.ui)].join('\n')
  assert.doesNotMatch(zhUiJoined, /左栏|右栏/u)
  assert.doesNotMatch(readmeZh, /左栏|右栏|左侧对话区|右侧面板/u)
  assert.match(zhUiJoined, /对话窗口/u)
  assert.match(zhUiJoined, /侧边栏/u)
  assert.match(readmeZh, /## 这个插件有什么不一样/u)
  assert.match(readmeEn, /## What Makes This Different/u)
  assert.match(skill, /opening topic search \(MANDATORY\)/iu)
  assert.match(skill, /web_search.*representative researchers/iu)

  // 2. Host subagent registration includes WRITER_PROVIDER_NAME alongside GUEST_PROVIDER_NAME
  const providers = new Map()
  apply({
    on() {},
    inject(services, cb) {
      if (Array.isArray(services) && services.includes('subagents')) {
        cb({
          subagents: {
            getProvider: name => providers.get(name),
            registerProvider: spec => { providers.set(spec.name, spec); return () => providers.delete(spec.name) },
          },
          effect(fn) { fn() },
          on() {},
        })
      }
    },
  })
  assert.ok(providers.has(GUEST_PROVIDER_NAME))
  assert.ok(providers.has(WRITER_PROVIDER_NAME))

  const writerSections = []
  assert.equal(configureGuestAgent({
    session: { snapshotEvents: () => [{ type: 'subagent/descriptor', data: { provider: WRITER_PROVIDER_NAME } }] },
    ctx: {
      tools: { restrict() {} },
      systemPrompt: {
        getSectionOrder: () => 0,
        section: s => writerSections.push(s),
        suppressRuntimeContext() {},
      },
    },
  }), true)
  assert.equal(writerSections[0]?.text, WRITER_PERSONA_PREFIX)

  // 3. Tools report execution with live DeepResearch writer synthesis + fallback + panelist authors
  const session = {
    id: 'v080-research-session',
    requestHeader: () => ({ config: { provider: 'deepseek', model: 'deepseek-chat' } }),
  }
  let state = projectionDefinition.init()
  const roundArgs = {
    topic: 'cfDNA 片段组学与癌症早筛阈值',
    question: '极低肿瘤分数下应选末端基序还是核小体峰位？',
    language: '中文',
    questionType: 'explore',
    speakers: [
      { id: 'lu-yuming', name: '卢煜明', stance: '先做组织溯源区分创伤噪声', introduction: '香港中文大学教授', dossier: 'Lo et al. PNAS 2010；Nat Biotechnol 2021' },
      { id: 'han-qiemei', name: '韩切酶', stance: '末端基序比酶切峰位更直接', introduction: '片段酶切机制学者', dossier: 'Jiang et al. Cancer Discov 2020' },
    ],
  }
  state = projectionDefinition.apply(state, {
    type: 'tool/result',
    data: {
      meta: {
        kind: ROUND_META_KIND,
        round: 1,
        questionType: 'explore',
        mode: 'free',
        topic: roundArgs.topic,
        question: roundArgs.question,
        panel: roundArgs.speakers,
        context: { userInput: '测序预算上限 5x，如何控制假阳性？', direction: '聚焦 5x 预算约束', rosterDecision: '已确认' },
        statements: [
          { id: 'lu-yuming', name: '卢煜明', stance: '先做组织溯源区分创伤噪声', status: 'ok', action: '论证', body: '**组织来源与 5x 预算下需固定白细胞配对对照。**\n\n低深度下应先扣除造血背景。', tldr: '先扣除造血背景。', model: 'deepseek/deepseek-reasoner', assignedProvider: 'deepseek', assignedModel: 'deepseek-reasoner' },
          { id: 'han-qiemei', name: '韩切酶', stance: '末端基序比酶切峰位更直接', status: 'ok', action: '质疑', body: '**末端基序在 5x 深度下比单个核小体峰位统计更稳。**\n\nCCCA 基序可汇总全基因组信号。', tldr: '基序全基因组聚拢更稳。', model: 'openai/claude-sonnet-4-5', assignedProvider: 'openai', assignedModel: 'claude-sonnet-4-5' },
        ],
      },
    },
  })
  const b1 = {
    kind: BOARD_META_KIND,
    round: 1,
    topic: roundArgs.topic,
    synthesis: '首轮围绕 5x 低深度下的基序聚拢 vs 组织溯源去噪展开。',
    coreContradiction: '5x 深度下空间分辨与统计功效冲突',
    cruxes: [{
      id: 'motif-vs-wps',
      question: '5x 预算下选末端基序还是核小体峰位？',
      status: 'converging',
      axis: { left: '核小体峰位', right: '末端基序' },
      settleBy: '同队列 5x 下采样配对对比 CCCA 与 WPS AUC。',
      positions: [
        { speakerId: 'lu-yuming', text: '须结合配对白细胞去噪', position: 32, move: 'new' },
        { speakerId: 'han-qiemei', text: '全基因组基序聚拢方差更低', position: 78, move: 'new' },
      ],
      evidence: ['ccca-5x'],
    }],
    factChecks: [{ id: 'ccca-5x', claim: 'CCCA 末端基序跨全基因组聚合，在浅层测序中可保持信号稳定性。', status: 'verified', source: 'https://pubmed.ncbi.nlm.nih.gov/32111602/' }],
    graphNodes: [
      { id: 'n-q', label: '5x 预算路径选择', kind: 'question', status: 'new', speakers: ['lu-yuming', 'han-qiemei'] },
      { id: 'n-m', label: 'CCCA 全基因组基序', kind: 'position', status: 'new', speakers: ['han-qiemei'] },
    ],
    graphEdges: [{ from: 'n-m', to: 'n-q', kind: 'supports', label: '降方差' }],
    stances: [],
    blindSpots: ['尚未检验不同采血管保存时间的影响'],
    graph: 'n-m --supports--> n-q',
  }
  state = projectionDefinition.apply(state, { type: 'tool/result', data: { meta: b1 } })

  const toolsWithWriter = new Map()
  await applyTools({
    logger: { warn() {} },
    get: () => undefined,
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => state } } },
    tools: { register(tool) { toolsWithWriter.set(tool.name, tool) } },
    subagents: {
      getProvider: name => (name === WRITER_PROVIDER_NAME ? { name } : undefined),
      resolveMaxDepth: () => 2,
      async startActivation({ provider, prompt }) {
        assert.equal(provider, WRITER_PROVIDER_NAME)
        assert.match(prompt[0].text, /卢煜明/u)
        assert.match(prompt[0].text, /韩切酶/u)
        assert.match(prompt[0].text, /\[S1\]/u)
        return {
          dispose: async () => {},
          result: Promise.resolve({
            stopReason: 'completed',
            output: [{
              type: 'text',
              text: [
                '## 一、研究结论与决策边界',
                '',
                '在 5x 测序深度预算下，全基因组聚合的末端基序方案具备更高的信噪比优势 [S1]，但仍须搭配白细胞对照抑制造血假阳性（卢煜明，第 1 轮；韩切酶，第 1 轮）。',
                '',
                '## 二、关键路线的机制对比',
                '',
                '| 评估维度 | 末端基序聚合（韩切酶） | 组织溯源+白细胞去噪（卢煜明） |',
                '| --- | --- | --- |',
                '| 5x 统计功效 | 全基因组计数方差低 [S1] | 受限于局部覆盖深度 |',
                '| 假阳性控制 | 须补加白细胞过滤 | 原生面向造血噪声 |',
                '',
                '## 三、验证实验与未尽事宜',
                '',
                '建议在同一批样本下采样至 5x 后头对头比较两者 AUC，并排查采血管保存时长的混杂因素。'.repeat(4),
              ].join('\n'),
            }],
          }),
        }
      },
    },
  }, { provider: 'spawn' })

  const rep = await toolsWithWriter.get('roundtable_sidebar_report').execute({
    status: 'draft',
    questionType: 'explore',
    graphNodeIds: ['n-q', 'n-m'],
  }, { agent: { session }, callId: 'rep-deep-1', signal: new AbortController().signal })

  assert.equal(rep.authors.length, 3, 'authors must include both panelists plus user contributor')
  assert.deepEqual(rep.authors.map(a => a.name), ['卢煜明', '韩切酶', '你（议题发起人）'])
  assert.match(rep.deepMarkdown, /\| 评估维度 \|/u)
  assert.match(rep.deepMarkdown, /\[S1\]/u)
  state = projectionDefinition.apply(state, { type: 'tool/result', data: { meta: rep } })

  // 4. Client ReportView + HTML + Markdown export include co-authors, DeepResearch table, and verified bibliography
  const fakeReact = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const merged = props ? { ...props } : {}
      if (children.length === 1) merged.children = children[0]
      else if (children.length > 1) merged.children = children
      if (typeof type === 'function') return type(merged)
      return { type, props: merged }
    },
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}] },
    useRef(init) { return { current: init } },
    useMemo(fn) { return fn() },
    useEffect() {},
    useCallback(fn) { return fn },
  }
  const modules = {}
  const prevWin = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(def) { modules[def.id] = def.factory(id => (id === 'react' ? fakeReact : null)) },
    },
  }
  try {
    new Function(read('client.js'))()
  } finally {
    globalThis.window = prevWin
  }
  const clientSlots = {}
  const dicts = {}
  modules['@insightpaper/dsh-roundtable-sidebar'].apply({
    get: () => undefined,
    sidebarRightTabs: { register: () => () => {} },
    effect: fn => fn(),
    locale: { register: (_n, l, d) => { dicts[l] = d; return () => {} }, bind: () => k => dicts.zh[k] || k },
    slots: { inject: (_n, f) => f(), register: (m, c) => { clientSlots[`${m.name}:${m.key || m.id || ''}`] = c; return () => {} } },
  })
  const t = (k, vals = {}) => (zhLocale.ui[k] || k).replace(/\{(\w+)\}/gu, (_, n) => String(vals[n]))
  const wbNode = clientSlots['sidebar.right.pane.tab:@insightpaper/dsh-roundtable-sidebar/workbench']({
    t,
    sessionId: 'v080-research-session',
    useProjection: () => state,
  })
  const wbText = JSON.stringify(wbNode)
  assert.match(wbText, /参与讨论与联合署名/u)
  assert.match(wbText, /卢煜明/u)
  assert.match(wbText, /韩切酶/u)
  assert.match(wbText, /深度报告/u)
  assert.match(wbText, /仅看要点/u)
  assert.match(wbText, /讨论中联网核实的资料|核实资料与嘉宾参考档案/u)

  // Trigger HTML & Markdown export buttons from ReportView
  const exported = []
  const origDoc = globalThis.document
  const origCreateUrl = URL.createObjectURL
  const origRevokeUrl = URL.revokeObjectURL
  const blobs = []
  try {
    URL.createObjectURL = b => { blobs.push(b); return 'blob:v080' }
    URL.revokeObjectURL = () => {}
    globalThis.document = {
      createElement: () => ({ click() { exported.push(this.download) }, remove() {} }),
      body: { appendChild() {} },
    }
    const walkBtns = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walkBtns); return }
      if (node.type === 'button' && ['导出报告 HTML', '导出 Markdown'].includes(node.props?.children)) {
        node.props.onClick()
      }
      walkBtns(node.props?.children)
    }
    walkBtns(wbNode)
  } finally {
    globalThis.document = origDoc
    URL.createObjectURL = origCreateUrl
    URL.revokeObjectURL = origRevokeUrl
  }
  assert.equal(exported.length, 2)
  assert.ok(exported.some(f => f.endsWith('-insight.html')))
  assert.ok(exported.some(f => f.endsWith('-research.md')))
  const contents = await Promise.all(blobs.map(b => b.text()))
  const htmlOut = contents[exported.findIndex(f => f.endsWith('-insight.html'))]
  const mdOut = contents[exported.findIndex(f => f.endsWith('-research.md'))]
  assert.match(htmlOut, /<table><thead><tr><th>评估维度<\/th>/u)
  assert.match(htmlOut, /卢煜明/u)
  assert.match(htmlOut, /https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/32111602\//u)
  assert.match(htmlOut, /-archive\.html#/u)
  assert.match(mdOut, /## 参与讨论与联合署名/u)
  assert.match(mdOut, /\| 评估维度 \|/u)
  assert.match(mdOut, /\[S1\]/u)
})
