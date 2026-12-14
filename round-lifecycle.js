import {
  extractSourceTokens,
  extractStructuredFileSources,
  hasNonEmptyToolContent,
  isFailedToolResult,
  sanitizeResultMetaForSources,
} from './metrics.js'
import {
  BOARD_META_KIND,
  REPORT_META_KIND,
  ROUND_META_KIND,
  classifyAskUserAnswer,
  classifyDirectHumanApproval,
  extractHumanMessageTexts,
  extractRawHumanMessageTexts,
  isTextConsumedIn,
} from './projection.js'

const ROUND_TOOL_NAME = 'roundtable_sidebar_round'
const MODELS_TOOL_NAME = 'roundtable_sidebar_models'
const ASK_USER_TOOL_NAME = 'ask_user_question'
const REPORT_TOOL_NAME = 'roundtable_sidebar_report'
const BOARD_TOOL_NAME = 'roundtable_sidebar_board'
const MODELS_META_KIND = 'insightpaper-roundtable-sidebar/models'
const SEARCH_TOOL_RE = /(?:web_search|web_fetch)/iu
const FILE_READ_TOOL_RE = /^(?:read|read_file|view_file|im_read_file|cat)$/iu
const NEGATIVE_OR_REVISION_RE = /(?:调整|修改|删掉|删除|更换|换个|换一|切换|补充|重写|重选|去掉|不要|取消|跳过|暂停|反对|不同意|不确认|先不要|先别|暂不|revise|edit|change|adjust|switch|modify|remove|delete|cancel|skip|reject|decline|not\s+yet|hold)/iu

const roundSessions = new WeakMap()

function ensureSessionState(session) {
  let state = roundSessions.get(session)
  if (!state) {
    state = {
      seqCounter: 0,
      calls: new Map(),
      searchCalls: new Map(),
      fileReadCalls: new Map(),
      gateCalls: new Map(),
      reservation: undefined,
      openTurnGoalRound: 0,
      openTurnRoundsCompleted: 0,
      hasStartedRound: false,
      pendingUserInputs: [],
      openingHumanTexts: [],
      searchesInCurrentRound: 0,
      localFileReadsInCurrentRound: 0,
      observedSources: new Set(),
      observedSearchSourcesInRound: new Set(),
      observedLocalFileSources: new Set(),
      modelsCheckedSeq: 0,
      openingProposedSeq: 0,
      openingProposedText: '',
      openingProposedQuestionType: '',
      openingApprovedSeq: 0,
      openingDecisionSeq: 0,
      openingApprovedKind: '',
      openingApprovedText: '',
      openingApprovedQuestionType: '',
      openingApprovedCustom: '',
      draftReportSeq: 0,
      draftReportVersion: 0,
      draftBoardRound: 0,
      reportApprovedSeq: 0,
      reportApprovedVersion: 0,
      reportDecisionSeq: 0,
      reportApprovedKind: '',
    }
    roundSessions.set(session, state)
  }
  return state
}

function endsCall(event, call) {
  const data = event.data ?? event
  if (event.type === 'tool/result') {
    const callIdMatch = data.message?.source?.callId === call.data.callId
    if (!callIdMatch) return false
    if (Array.isArray(event.sourceEventSeqs) && Number.isInteger(call.seq)) {
      return event.sourceEventSeqs.includes(call.seq)
    }
    return true
  }
  // DSH drains dispatches and appends recovery results before ending their step.
  return data.turn === call.data.turn
    && (event.type === 'turn/end' || (event.type === 'step/end' && data.step === call.data.step))
}

function extractAssistantText(event) {
  const data = event?.data ?? event
  const content = data?.content ?? data?.message?.content ?? event?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .map(item => (typeof item === 'string' ? item : (item?.type === 'text' && typeof item.text === 'string' ? item.text : '')))
    .filter(Boolean)
    .join('\n')
    .trim()
}

function extractQuestionPromptMeta(rawArgs) {
  let obj = rawArgs
  if (typeof rawArgs === 'string') {
    try { obj = JSON.parse(rawArgs) } catch { obj = null }
  }
  const qs = Array.isArray(obj?.questions) ? obj.questions : []
  const text = qs
    .map(q => [q?.header, q?.question, ...(Array.isArray(q?.options) ? q.options.map(o => o?.label) : [])]
      .filter(x => typeof x === 'string')
      .join(' '))
    .join('\n')
    .trim()
  const qMatch = /\bquestionType\s*[:=：]?\s*["'`「]?(explore|execute)\b/iu.exec(text)
    || /(?:类型|模式)\s*[:：]\s*(explore|execute)/iu.exec(text)
  return { text, questionType: qMatch ? qMatch[1].toLowerCase() : '' }
}

/** Observe committed DSH events at the host root, independent of the calling agent's scope. */
export function observeRoundSessionEvent(session, event) {
  if (!session || !event) return
  const data = event.data ?? event
  const nextSeqFor = (state) => {
    const s = Number.isInteger(event.seq) && event.seq > state.seqCounter ? event.seq : state.seqCounter + 1
    state.seqCounter = s
    return s
  }

  if (event.type === 'turn/start') {
    const state = ensureSessionState(session)
    nextSeqFor(state)
    state.openTurnGoalRound = 0
    state.openTurnRoundsCompleted = 0
    return
  }

  if (event.type === 'assistant/message') {
    const state = ensureSessionState(session)
    const evSeq = nextSeqFor(state)
    if (!state.hasStartedRound && state.modelsCheckedSeq > 0) {
      const text = extractAssistantText(event)
      if (text !== '') {
        state.openingProposedSeq = evSeq
        state.openingProposedText = text.slice(0, 4000)
        const qMatch = /\bquestionType\s*[:=：]?\s*["'`「]?(explore|execute)\b/iu.exec(text)
        if (qMatch) state.openingProposedQuestionType = qMatch[1].toLowerCase()
      }
    }
    return
  }

  if (event.type === 'user/message' || event.type === 'agent/inbox/spliced') {
    const state = ensureSessionState(session)
    const evSeq = nextSeqFor(state)
    const src = data?.source ?? event.source
    const isGoalTurn = event.type === 'user/message' && src && typeof src === 'object' && src.kind === 'goal'
    if (isGoalTurn && Number.isInteger(src.round) && src.round >= 1) {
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
    if (!isGoalTurn) {
      for (const rawText of extractRawHumanMessageTexts(event)) {
        if (!state.hasStartedRound && state.modelsCheckedSeq > 0 && state.openingProposedSeq > state.modelsCheckedSeq && evSeq > state.openingProposedSeq) {
          if (classifyDirectHumanApproval(rawText, 'opening')) {
            state.openingApprovedSeq = evSeq
            state.openingDecisionSeq = evSeq
            state.openingApprovedKind = 'user_message'
            state.openingApprovedText = rawText.slice(0, 2000)
          } else if (NEGATIVE_OR_REVISION_RE.test(rawText)) {
            state.openingApprovedSeq = 0
            state.openingDecisionSeq = evSeq
            state.openingApprovedKind = ''
            state.openingApprovedText = ''
          }
        }
        if (state.draftReportSeq > 0 && evSeq > state.draftReportSeq) {
          if (classifyDirectHumanApproval(rawText, 'report')) {
            state.reportApprovedSeq = evSeq
            state.reportDecisionSeq = evSeq
            state.reportApprovedVersion = state.draftReportVersion
            state.reportApprovedKind = 'user_message'
          } else if (NEGATIVE_OR_REVISION_RE.test(rawText)) {
            state.reportApprovedSeq = 0
            state.reportDecisionSeq = evSeq
            state.reportApprovedVersion = 0
            state.reportApprovedKind = ''
          }
        }
      }
    }
    return
  }

  if (event.type === 'tool/call') {
    const state = ensureSessionState(session)
    const evSeq = nextSeqFor(state)
    const wrapped = event.data
      ? { ...event, gateSeq: evSeq, seq: Number.isInteger(event.seq) ? event.seq : evSeq }
      : { ...event, gateSeq: evSeq, seq: evSeq, data }
    const toolName = data.name
    if (toolName === ROUND_TOOL_NAME) {
      state.calls.set(wrapped.seq, wrapped)
      return
    }
    if (typeof toolName === 'string' && !toolName.startsWith('roundtable_sidebar_') && SEARCH_TOOL_RE.test(toolName)) {
      state.searchCalls.set(wrapped.seq, wrapped)
      return
    }
    if (typeof toolName === 'string' && !toolName.startsWith('roundtable_sidebar_') && FILE_READ_TOOL_RE.test(toolName)) {
      state.fileReadCalls.set(wrapped.seq, wrapped)
      return
    }
    if (toolName === MODELS_TOOL_NAME || toolName === ASK_USER_TOOL_NAME || toolName === REPORT_TOOL_NAME || toolName === BOARD_TOOL_NAME) {
      state.gateCalls.set(wrapped.seq, wrapped)
      if (toolName === ASK_USER_TOOL_NAME && !state.hasStartedRound && state.modelsCheckedSeq > 0) {
        const meta = extractQuestionPromptMeta(data.args ?? data.arguments ?? data.input)
        if (meta.text !== '') {
          state.openingProposedSeq = Math.max(state.openingProposedSeq, evSeq)
          state.openingProposedText = [state.openingProposedText, meta.text].filter(Boolean).join('\n').slice(0, 4000)
          if (meta.questionType) state.openingProposedQuestionType = meta.questionType
        }
      }
      return
    }
    return
  }

  const state = roundSessions.get(session)
  if (!state || !['tool/result', 'step/end', 'turn/end'].includes(event.type)) return
  const evSeq = nextSeqFor(state)

  for (const [seq, call] of state.calls) {
    if (endsCall(event, call)) state.calls.delete(seq)
  }

  for (const [seq, sCall] of state.searchCalls) {
    if (endsCall(event, sCall)) {
      state.searchCalls.delete(seq)
      if (event.type === 'tool/result' && !isFailedToolResult(event)) {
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
          const tokens = [...new Set([
            ...extractStructuredFileSources(payload),
            ...extractSourceTokens(serialized),
          ])]
          if (tokens.length > 0) {
            state.searchesInCurrentRound += 1
            for (const tok of tokens) {
              state.observedSources.add(tok)
              state.observedSearchSourcesInRound.add(tok)
            }
          }
        } catch {}
      }
    }
  }

  for (const [seq, fCall] of state.fileReadCalls) {
    if (endsCall(event, fCall)) {
      state.fileReadCalls.delete(seq)
      if (event.type === 'tool/result' && !isFailedToolResult(event)) {
        try {
          const args = fCall.data?.args ?? fCall.data?.arguments ?? fCall.data?.input
          const cleanMeta = sanitizeResultMetaForSources(data?.meta)
          const payload = {
            ...args !== undefined ? { args } : {},
            ...cleanMeta ? { meta: cleanMeta } : {},
            content: data?.message?.content,
          }
          const structuredFiles = [
            ...extractStructuredFileSources(args),
            ...extractStructuredFileSources(cleanMeta),
          ]
          const textTokens = extractSourceTokens(JSON.stringify(payload)).filter(t => t.startsWith('file:'))
          const fileTokens = [...new Set([...structuredFiles, ...textTokens])]
          if (fileTokens.length > 0) {
            state.localFileReadsInCurrentRound += 1
            for (const tok of fileTokens) {
              state.observedSources.add(tok)
              state.observedLocalFileSources.add(tok)
            }
          }
        } catch {}
      }
    }
  }

  for (const [seq, gCall] of state.gateCalls) {
    if (endsCall(event, gCall)) {
      state.gateCalls.delete(seq)
      if (event.type === 'tool/result' && !data?.message?.isError) {
        const gName = gCall.data?.name
        if (gName === MODELS_TOOL_NAME) {
          state.modelsCheckedSeq = evSeq
        } else if (gName === ASK_USER_TOOL_NAME) {
          const callArgs = gCall.data?.args ?? gCall.data?.arguments ?? gCall.data?.input
          const callGateSeq = Number.isInteger(gCall.gateSeq) ? gCall.gateSeq : gCall.seq
          if (!state.hasStartedRound && state.modelsCheckedSeq > 0 && callGateSeq >= state.modelsCheckedSeq) {
            const res = classifyAskUserAnswer(callArgs, event, 'opening')
            if (res.approved) {
              state.openingApprovedSeq = evSeq
              state.openingDecisionSeq = evSeq
              state.openingApprovedKind = 'ask_user_question'
              state.openingApprovedText = res.proposedText.slice(0, 2000)
              state.openingApprovedQuestionType = res.proposedQuestionType
              state.openingApprovedCustom = res.custom.slice(0, 1000)
            } else {
              state.openingApprovedSeq = 0
              state.openingDecisionSeq = evSeq
              state.openingApprovedKind = ''
              state.openingApprovedText = ''
              state.openingApprovedQuestionType = ''
              state.openingApprovedCustom = ''
            }
          }
          if (state.draftReportSeq > 0 && callGateSeq > state.draftReportSeq) {
            const res = classifyAskUserAnswer(callArgs, event, 'report')
            if (res.approved) {
              state.reportApprovedSeq = evSeq
              state.reportDecisionSeq = evSeq
              state.reportApprovedVersion = state.draftReportVersion
              state.reportApprovedKind = 'ask_user_question'
            } else {
              state.reportApprovedSeq = 0
              state.reportDecisionSeq = evSeq
              state.reportApprovedVersion = 0
              state.reportApprovedKind = ''
            }
          }
        }
      }
    }
  }

  if (event.type === 'tool/result' && !isFailedToolResult(event) && typeof data?.name === 'string' && !data.name.startsWith('roundtable_sidebar_')) {
    try {
      const cleanMeta = sanitizeResultMetaForSources(data?.meta)
      const payload = cleanMeta ? { content: data?.message?.content, meta: cleanMeta } : { content: data?.message?.content }
      const serialized = JSON.stringify(payload)
      for (const tok of extractStructuredFileSources(cleanMeta)) state.observedSources.add(tok)
      for (const tok of extractSourceTokens(serialized)) state.observedSources.add(tok)
    } catch {}
  }

  if (event.type === 'tool/result' && !data?.message?.isError && data?.meta?.kind === MODELS_META_KIND) {
    state.modelsCheckedSeq = Math.max(state.modelsCheckedSeq, evSeq)
  }

  const reservation = state.reservation
  if (reservation && !reservation.terminal && endsCall(event, reservation.call)) {
    reservation.terminal = event
  }

  if (event.type === 'tool/result' && data?.meta?.kind === ROUND_META_KIND && !data?.message?.isError) {
    state.hasStartedRound = true
    state.searchesInCurrentRound = 0
    state.localFileReadsInCurrentRound = 0
    state.observedSearchSourcesInRound.clear()
    state.observedLocalFileSources.clear()
    state.draftReportSeq = 0
    state.draftBoardRound = 0
    state.reportApprovedSeq = 0
    state.reportApprovedVersion = 0
    state.reportDecisionSeq = evSeq
    state.reportApprovedKind = ''
    if (state.openTurnGoalRound > 0) state.openTurnRoundsCompleted += 1
    const usedInput = typeof data.meta.context?.userInput === 'string' ? data.meta.context.userInput : ''
    if (usedInput !== '') {
      state.pendingUserInputs = state.pendingUserInputs.filter(entry => !isTextConsumedIn(entry.text, usedInput))
    }
  }

  if (event.type === 'tool/result' && data?.meta?.kind === BOARD_META_KIND && !data?.message?.isError) {
    state.draftReportSeq = 0
    state.draftBoardRound = 0
    state.reportApprovedSeq = 0
    state.reportApprovedVersion = 0
    state.reportDecisionSeq = evSeq
    state.reportApprovedKind = ''
  }

  if (event.type === 'tool/result' && data?.meta?.kind === REPORT_META_KIND && !data?.message?.isError) {
    if (data.meta.status === 'draft') {
      state.draftReportSeq = evSeq
      state.draftReportVersion += 1
      state.draftBoardRound = Number.isInteger(data.meta.round) ? data.meta.round : 0
      state.reportApprovedSeq = 0
      state.reportApprovedVersion = 0
      state.reportDecisionSeq = evSeq
      state.reportApprovedKind = ''
    }
  }

  if (event.type === 'turn/end') {
    state.openTurnGoalRound = 0
    state.openTurnRoundsCompleted = 0
  }

  if (!state.reservation
      && state.calls.size === 0
      && state.searchCalls.size === 0
      && state.fileReadCalls.size === 0
      && state.gateCalls.size === 0
      && state.openTurnGoalRound === 0
      && !state.hasStartedRound
      && state.pendingUserInputs.length === 0
      && state.openingHumanTexts.length === 0
      && state.observedSources.size === 0
      && state.modelsCheckedSeq === 0
      && state.openingProposedSeq === 0
      && state.openingApprovedSeq === 0
      && state.draftReportSeq === 0
      && state.reportApprovedSeq === 0) {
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

export function getLocalFileReadsInCurrentRound(session) {
  return roundSessions.get(session)?.localFileReadsInCurrentRound ?? 0
}

export function getObservedSessionSources(session) {
  return new Set(roundSessions.get(session)?.observedSources ?? [])
}

export function getObservedLocalFileSources(session) {
  return new Set(roundSessions.get(session)?.observedLocalFileSources ?? [])
}

export function getObservedSearchSourcesInRound(session) {
  return new Set(roundSessions.get(session)?.observedSearchSourcesInRound ?? [])
}

export function getLifecycleGates(session, projectionState = undefined) {
  const live = roundSessions.get(session)
  const pers = projectionState?.gates
  const n = v => (Number.isInteger(v) && v > 0 ? v : 0)

  const modelsCheckedSeq = Math.max(n(live?.modelsCheckedSeq), n(pers?.modelsCheckedSeq))

  const livePropSeq = n(live?.openingProposedSeq)
  const persPropSeq = n(pers?.openingProposedSeq)
  const useLiveProp = livePropSeq > persPropSeq || (livePropSeq === persPropSeq && livePropSeq > 0)
  const openingProposedSeq = useLiveProp ? livePropSeq : persPropSeq
  const openingProposedText = useLiveProp ? (live?.openingProposedText || '') : (pers?.openingProposedText || '')
  const openingProposedQuestionType = useLiveProp ? (live?.openingProposedQuestionType || '') : (pers?.openingProposedQuestionType || '')

  const liveOpenDecisionSeq = n(live?.openingDecisionSeq)
  const persOpenSeq = n(pers?.openingApprovedSeq)
  const useLiveOpen = liveOpenDecisionSeq >= persOpenSeq && liveOpenDecisionSeq > 0
  const openingApprovedSeq = useLiveOpen ? n(live?.openingApprovedSeq) : persOpenSeq
  const openingApprovedKind = useLiveOpen ? (live?.openingApprovedKind || '') : (pers?.openingApprovedKind || '')
  const openingApprovedText = useLiveOpen ? (live?.openingApprovedText || '') : (pers?.openingApprovedText || '')
  const openingApprovedQuestionType = useLiveOpen ? (live?.openingApprovedQuestionType || '') : (pers?.openingApprovedQuestionType || '')
  const openingApprovedCustom = useLiveOpen ? (live?.openingApprovedCustom || '') : (pers?.openingApprovedCustom || '')

  const liveRepDecisionSeq = Math.max(n(live?.draftReportSeq), n(live?.reportDecisionSeq))
  const persRepDecisionSeq = Math.max(n(pers?.draftReportSeq), n(pers?.reportApprovedSeq))
  const useLiveRep = liveRepDecisionSeq >= persRepDecisionSeq && liveRepDecisionSeq > 0

  const draftReportSeq = useLiveRep ? n(live?.draftReportSeq) : n(pers?.draftReportSeq)
  const draftReportVersion = useLiveRep ? n(live?.draftReportVersion) : n(pers?.draftReportVersion)
  const draftBoardRound = useLiveRep ? n(live?.draftBoardRound) : n(pers?.draftBoardRound)

  const rawRepAppSeq = useLiveRep ? n(live?.reportApprovedSeq) : n(pers?.reportApprovedSeq)
  const rawRepAppVersion = useLiveRep ? n(live?.reportApprovedVersion) : n(pers?.reportApprovedVersion)
  const rawRepAppKind = useLiveRep ? (live?.reportApprovedKind || '') : (pers?.reportApprovedKind || '')

  const reportApprovedValid = draftReportSeq > 0
    && rawRepAppSeq > draftReportSeq
    && (draftReportVersion === 0 || rawRepAppVersion === draftReportVersion)

  return {
    modelsChecked: modelsCheckedSeq > 0,
    modelsCheckedSeq,
    openingProposedSeq,
    openingProposedText,
    openingProposedQuestionType,
    rosterConfirmed: openingApprovedSeq > 0 && openingApprovedSeq > modelsCheckedSeq,
    openingApprovedSeq,
    openingApprovedKind,
    openingApprovedText,
    openingApprovedQuestionType,
    openingApprovedCustom,
    draftReportSeq,
    draftReportVersion,
    draftBoardRound,
    reportApproved: reportApprovedValid,
    reportApprovedSeq: reportApprovedValid ? rawRepAppSeq : 0,
    reportApprovedKind: reportApprovedValid ? rawRepAppKind : '',
    hasActiveGoalRound: (live?.openTurnGoalRound ?? 0) > 0,
    openTurnGoalRound: live?.openTurnGoalRound ?? 0,
  }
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
