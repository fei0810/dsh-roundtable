import { ROUND_META_KIND } from './projection.js'

const ROUND_TOOL_NAME = 'roundtable_sidebar_round'
const roundSessions = new WeakMap()

function endsCall(event, call) {
  if (event.type === 'tool/result') {
    return event.data.message?.source?.callId === call.data.callId
      && event.sourceEventSeqs?.includes(call.seq)
  }
  // DSH drains dispatches and appends recovery results before ending their step.
  return event.data.turn === call.data.turn
    && (event.type === 'turn/end' || (event.type === 'step/end' && event.data.step === call.data.step))
}

/** Observe committed DSH events at the host root, independent of the calling agent's scope. */
export function observeRoundSessionEvent(session, event) {
  let state = roundSessions.get(session)
  if (event.type === 'tool/call' && event.data.name === ROUND_TOOL_NAME) {
    if (!state) {
      state = { calls: new Map(), reservation: undefined }
      roundSessions.set(session, state)
    }
    state.calls.set(event.seq, event)
    return
  }
  if (!state || !['tool/result', 'step/end', 'turn/end'].includes(event.type)) return
  for (const [seq, call] of state.calls) {
    if (endsCall(event, call)) state.calls.delete(seq)
  }
  const reservation = state.reservation
  if (reservation && !reservation.terminal && endsCall(event, reservation.call)) {
    reservation.terminal = event
  }
  if (!state.reservation && state.calls.size === 0) roundSessions.delete(session)
}

export function reserveRound(session, callId, history) {
  const state = roundSessions.get(session)
  const previous = state?.reservation
  const terminal = previous?.terminal
  if (previous && (previous.running || !terminal)) {
    throw new Error(`${ROUND_TOOL_NAME}: a round is already running in this session or awaiting its recorded result`)
  }
  const meta = terminal?.data.meta
  // The committed result and its SessionProjection can be observed separately.
  if (meta?.kind === ROUND_META_KIND && !history.some(round => round.round === meta.round)) {
    throw new Error(`${ROUND_TOOL_NAME}: a round is already running in this session or awaiting its recorded result`)
  }
  const matches = state ? [...state.calls.values()].filter(event => event.data.callId === callId) : []
  const [call] = matches
  if (matches.length !== 1) throw new Error(`${ROUND_TOOL_NAME}: a recorded tool call is required and must be unambiguous`)
  state.calls.delete(call.seq)
  const reservation = { call, running: true, terminal: undefined }
  state.reservation = reservation
  return reservation
}
