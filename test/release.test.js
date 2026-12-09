import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply } from '../index.js'
import { clearRoundProgress, publishRoundProgress, watchRoundProgress } from '../live.js'
import { BOARD_META_KIND, ROUND_META_KIND, projectionDefinition } from '../projection.js'
import { apply as applyTools, validateBoardArgs } from '../tools.js'

test('public package includes its license, preset and moderator skill', () => {
  const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.license, 'MIT')
  assert.match(read('LICENSE'), /^MIT License/u)
  assert.match(read('skill/SKILL.md'), /MIT License/u)
  assert.equal(JSON.parse(read('locale/zh.json')).meta.title, 'InsightPaper圆桌讨论')
  assert.match(read('cordis.patch.yml'), /guestPreset: roundtable-sidebar-guest/u)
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
