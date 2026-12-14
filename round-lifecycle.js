import { extractSourceTokens, hasNonEmptyToolContent, isFailedToolResult, sanitizeResultMetaForSources } from './metrics.js'
import { ROUND_META_KIND, extractHumanMessageTexts, isTextConsumedIn } from './projection.js'

const ROUND_TOOL_NAME = 'roundtable_sidebar_round'
const roundSessions = new WeakMap()

function ensureSessionState(session) {
  let state = roundSessions.get(session)
  if (!state) {
    state = {
      calls: new Map(),
      searchCalls: new Map(),
      reservation: undefined,
      openTurnGoalRound: 0,
      openTurnRoundsCompleted: 0,
      hasStartedRound: false,
      pendingUserInputs: [],
      openingHumanTexts: [],
      searchesInCurrentRound: 0,
      observedSources: new Set(),
    }
    roundSessions.set(session, state)
  }
  return state
}

function endsCall(event, call) {
  const data = event.data ?? event
  if (event.type === 'tool/result') {
    return data.message?.source?.callId === call.data.callId
      && event.sourceEventSeqs?.includes(call.seq)
  }
  // DSH drains dispatches and appends recovery results before ending their step.
  return data.turn === call.data.turn
    && (event.type === 'turn/end' || (event.type === 'step/end' && data.step === call.data.step))
}

/** Observe committed DSH events at the host root, independent of the calling agent's scope. */
export function observeRoundSessionEvent(session, event) {
  const data = event.data ?? event
  if (event.type === 'turn/start') {
    const state = ensureSessionState(session)
    state.openTurnGoalRound = 0
    state.openTurnRoundsCompleted = 0
    return
  }
  if (event.type === 'user/message' || event.type === 'agent/inbox/spliced') {
    const state = ensureSessionState(session)
    const src = data?.source ?? event.source
    if (event.type === 'user/message' && src && typeof src === 'object' && src.kind === 'goal' && Number.isInteger(src.round) && src.round >= 1) {
      state.openTurnGoalRound = src.round
    }
    const texts = extractHumanMessageTexts(event)
    if (texts.length > 0) {
      if (!state.hasStartedRound && !state.reservation?.running) {
        for (const text of texts) {
          if (!state.openingHumanTexts.includes(text)) {
            state.openingHumanTexts.push(text)
            if (state.openingHumanTexts.length > 8) state.openingHumanTexts.shift()
          }
        }
      } else {
        let blockedCallId = state.reservation?.running
          ? (state.reservation.call?.data?.callId ?? state.reservation.call?.callId ?? '')
          : ''
        if (!blockedCallId && data?.target === 'next-step' && state.calls.size === 1) {
          const pendingCall = [...state.calls.values()][0]
          blockedCallId = pendingCall?.data?.callId ?? pendingCall?.callId ?? ''
        }
        for (const text of texts) {
          if (!state.pendingUserInputs.some(entry => entry.text === text)) {
            state.pendingUserInputs.push({ text, blockedCallId })
          }
        }
      }
    }
    return
  }
  if (event.type === 'tool/call' && data.name === ROUND_TOOL_NAME) {
    const state = ensureSessionState(session)
    state.calls.set(event.seq, event.data ? event : { ...event, data })
    return
  }
  if (event.type === 'tool/call' && typeof data.name === 'string'
    && !data.name.startsWith('roundtable_sidebar_')
    && /(?:web_search|web_fetch)/iu.test(data.name)) {
    const state = ensureSessionState(session)
    state.searchCalls.set(event.seq, event.data ? event : { ...event, data })
    return
  }
  const state = roundSessions.get(session)
  if (!state || !['tool/result', 'step/end', 'turn/end'].includes(event.type)) return
  for (const [seq, call] of state.calls) {
    if (endsCall(event, call)) state.calls.delete(seq)
  }
  for (const [seq, sCall] of state.searchCalls) {
    if (endsCall(event, sCall)) {
      state.searchCalls.delete(seq)
      if (event.type === 'tool/result' && !isFailedToolResult(event)) {
        state.searchesInCurrentRound += 1
        try {
          const toolName = String(sCall.data?.name || '')
          const cleanMeta = sanitizeResultMetaForSources(data?.meta)
          const hasFetchBody = /web_fetch/iu.test(toolName) && (hasNonEmptyToolContent(data?.message?.content) || Boolean(cleanMeta))
          const payload = {
            ...hasFetchBody ? { args: sCall.data?.args ?? sCall.data?.arguments ?? sCall.data?.input } : {},
            content: data?.message?.content,
            ...cleanMeta ? { meta: cleanMeta } : {},
          }
          const serialized = JSON.stringify(payload)
          for (const tok of extractSourceTokens(serialized)) {
            state.observedSources.add(tok)
          }
        } catch {}
      }
    }
  }
  if (event.type === 'tool/result' && !isFailedToolResult(event) && typeof data?.name === 'string' && !data.name.startsWith('roundtable_sidebar_')) {
    try {
      const cleanMeta = sanitizeResultMetaForSources(data?.meta)
      const serialized = JSON.stringify(cleanMeta ? { content: data?.message?.content, meta: cleanMeta } : { content: data?.message?.content })
      for (const tok of extractSourceTokens(serialized)) state.observedSources.add(tok)
    } catch {}
  }
  const reservation = state.reservation
  if (reservation && !reservation.terminal && endsCall(event, reservation.call)) {
    reservation.terminal = event
  }
  if (event.type === 'tool/result' && data?.meta?.kind === ROUND_META_KIND && !data?.message?.isError) {
    state.hasStartedRound = true
    state.searchesInCurrentRound = 0
    if (state.openTurnGoalRound > 0) state.openTurnRoundsCompleted += 1
    const usedInput = typeof data.meta.context?.userInput === 'string' ? data.meta.context.userInput : ''
    if (usedInput !== '') {
      state.pendingUserInputs = state.pendingUserInputs.filter(entry => !isTextConsumedIn(entry.text, usedInput))
    }
  }
  if (event.type === 'turn/end') {
    state.openTurnGoalRound = 0
    state.openTurnRoundsCompleted = 0
  }
  if (!state.reservation && state.calls.size === 0 && state.openTurnGoalRound === 0
      && !state.hasStartedRound && state.pendingUserInputs.length === 0 && state.openingHumanTexts.length === 0) {
    roundSessions.delete(session)
  }
}

export function getOpenGoalTurnRound(session) {
  return roundSessions.get(session)?.openTurnGoalRound ?? 0
}

export function peekOpeningHumanTexts(session) {
  return [...(roundSessions.get(session)?.openingHumanTexts ?? [])]
}

export function getSearchesInCurrentRound(session) {
  return roundSessions.get(session)?.searchesInCurrentRound ?? 0
}

export function getObservedSessionSources(session) {
  return new Set(roundSessions.get(session)?.observedSources ?? [])
}

/** Return unconsumed human messages ready for this round call, preserving arrival order. */
export function peekPendingUserInputs(session, callId = '', projectionState = undefined) {
  const liveEntries = roundSessions.get(session)?.pendingUserInputs ?? []
  const blockedSet = new Set(
    liveEntries
      .filter(entry => entry.blockedCallId !== '' && entry.blockedCallId === callId)
      .map(entry => entry.text),
  )

  const merged = []
  for (const entry of liveEntries) {
    if (entry.blockedCallId !== '' && entry.blockedCallId === callId) continue
    if (!merged.includes(entry.text)) merged.push(entry.text)
  }
  for (const text of projectionState?.telemetry?.pendingUserInputs ?? []) {
    if (typeof text === 'string' && text.trim() !== '' && !blockedSet.has(text) && !merged.includes(text)) {
      merged.push(text)
    }
  }
  return merged
}

export function reserveRound(session, callId, history) {
  const state = roundSessions.get(session)
  if (state && Array.isArray(history) && history.length > 0) state.hasStartedRound = true
  const previous = state?.reservation
  const terminal = previous?.terminal
  if (previous && (previous.running || !terminal)) {
    throw new Error(`${ROUND_TOOL_NAME}: a round is already running in this session or awaiting its recorded result`)
  }
  const meta = terminal?.data.meta
  const isFailedTerminal = Boolean(terminal?.data?.message?.isError)
  // The committed result and its SessionProjection can be observed separately.
  if (!isFailedTerminal && meta?.kind === ROUND_META_KIND && !history.some(round => round.round === meta.round)) {
    throw new Error(`${ROUND_TOOL_NAME}: a round is already running in this session or awaiting its recorded result`)
  }
  const matches = state ? [...state.calls.values()].filter(event => event.data.callId === callId) : []
  const [call] = matches
  if (matches.length !== 1) throw new Error(`${ROUND_TOOL_NAME}: a recorded tool call is required and must be unambiguous`)
  state.calls.delete(call.seq)
  if (state.openTurnGoalRound > 0 && state.openTurnRoundsCompleted >= 1) {
    throw new Error(`${ROUND_TOOL_NAME}: Goal round ${state.openTurnGoalRound} already completed its discussion round in this turn. Sync roundtable_sidebar_board if not yet synced, write a brief progress update, and END THIS TURN NOW so DSH advances to the next goal round (pass any mid-turn user message as userInput in that next goal round).`)
  }
  const reservation = { call, running: true, terminal: undefined }
  state.reservation = reservation
  return reservation
}
