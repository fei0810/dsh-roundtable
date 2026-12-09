import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply } from '../index.js'
import { clearRoundProgress, publishRoundProgress, watchRoundProgress } from '../live.js'
import { BOARD_META_KIND, projectionDefinition } from '../projection.js'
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

test('only one round can run at a time in a given session', async () => {
  let roundTool
  const { promise: completion, resolve: complete } = Promise.withResolvers()
  const ctx = {
    effect: fn => fn(),
    systemPrompt: { section() {} },
    sessionProjections: { async register() { return { stateOf: () => projectionDefinition.init() } } },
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
  const sessionId = 'release-overlapping-rounds'
  const exec = { agent: { session: { id: sessionId } }, sessionId, signal: new AbortController().signal }
  const first = roundTool.execute(args, { ...exec, callId: 'first' })
  try {
    await assert.rejects(roundTool.execute(args, { ...exec, callId: 'second' }), /a round is already running/u)
  } finally {
    complete({ stopReason: 'completed', output: [{ type: 'text', text: 'Test statement.' }] })
    await first
  }
  assert.equal((await roundTool.execute(args, { ...exec, callId: 'third' })).statements[0].body, 'Test statement.')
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
