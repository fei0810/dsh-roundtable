/**
 * Dual-keyed, session-isolated live progress coordinator for `@insightpaper/dsh-roundtable-sidebar`.
 * Keys call channels by `(sessionId, callId)` so concurrent sessions reusing a `callId`
 * never collide, uses global monotonic revisions across cleanup cycles, and exposes
 * explicit `state: 'pending' | 'active' | 'settled'`.
 */

const entries = new Map()
const pendingWatchers = new Map()
let globalRevision = 0

function nextRevision() {
  globalRevision += 1
  return globalRevision
}

function callKey(sessionId, callId) {
  if (typeof callId !== 'string' || callId === '') return ''
  const sid = typeof sessionId === 'string' ? sessionId : ''
  return `call:${JSON.stringify([sid, callId])}`
}

function sessionKey(sessionId) {
  return typeof sessionId === 'string' && sessionId !== '' ? `session:${sessionId}` : ''
}

function resolveWatchTarget(target) {
  if (typeof target === 'string') {
    return { key: callKey('', target), isSession: false }
  }
  if (target && typeof target === 'object') {
    if (typeof target.callId === 'string' && target.callId !== '') {
      return { key: callKey(target.sessionId, target.callId), isSession: false }
    }
    if (typeof target.sessionId === 'string' && target.sessionId !== '') {
      return { key: sessionKey(target.sessionId), isSession: true }
    }
  }
  return { key: '', isSession: false }
}

function cloneSnapshot(snapshot, callId) {
  const resolvedCallId = typeof callId === 'string' && callId !== '' ? callId : (typeof snapshot?.callId === 'string' ? snapshot.callId : '')
  if (snapshot?.kind === 'report') {
    return Object.freeze({
      kind: 'report',
      callId: resolvedCallId,
      stage: typeof snapshot.stage === 'string' ? snapshot.stage : 'synthesizing',
      startedAt: typeof snapshot.startedAt === 'number' && Number.isFinite(snapshot.startedAt) ? snapshot.startedAt : Date.now(),
      timeoutMs: typeof snapshot.timeoutMs === 'number' && Number.isFinite(snapshot.timeoutMs) ? snapshot.timeoutMs : 300_000,
      round: snapshot.round,
      questionType: typeof snapshot.questionType === 'string' ? snapshot.questionType : '',
      topic: typeof snapshot.topic === 'string' ? snapshot.topic : '',
    })
  }
  const statements = Array.isArray(snapshot?.statements)
    ? snapshot.statements.map(statement => Object.freeze({
      ...statement,
      ...Array.isArray(statement?.replyTo) ? { replyTo: Object.freeze([...statement.replyTo]) } : {},
    }))
    : []
  const roster = Array.isArray(snapshot?.roster)
    ? snapshot.roster.map((seat, idx) => Object.freeze({
      id: typeof seat?.id === 'string' ? seat.id : '',
      name: typeof seat?.name === 'string' ? seat.name : '',
      stance: typeof seat?.stance === 'string' ? seat.stance : '',
      seatIndex: Number.isInteger(seat?.seatIndex) ? seat.seatIndex : idx,
    }))
    : []
  const rawStates = snapshot?.speakerStates && typeof snapshot.speakerStates === 'object' ? snapshot.speakerStates : {}
  const speakerStates = {}
  for (const [sid, st] of Object.entries(rawStates)) {
    if (!sid || !st || typeof st !== 'object') continue
    speakerStates[sid] = Object.freeze({
      phase: typeof st.phase === 'string' ? st.phase : 'waiting',
      usedFallback: Boolean(st.usedFallback),
      replyTo: Object.freeze(Array.isArray(st.replyTo) ? st.replyTo.filter(x => typeof x === 'string') : []),
      interactionKind: typeof st.interactionKind === 'string' ? st.interactionKind : '',
    })
  }
  return Object.freeze({
    callId: resolvedCallId,
    round: snapshot?.round,
    mode: typeof snapshot?.mode === 'string' ? snapshot.mode : 'free',
    topic: typeof snapshot?.topic === 'string' ? snapshot.topic : '',
    question: typeof snapshot?.question === 'string' ? snapshot.question : '',
    activeSpeakerId: typeof snapshot?.activeSpeakerId === 'string' ? snapshot.activeSpeakerId : '',
    activeSpeakerName: typeof snapshot?.activeSpeakerName === 'string' ? snapshot.activeSpeakerName : '',
    roster: Object.freeze(roster),
    speakerStates: Object.freeze(speakerStates),
    statements: Object.freeze(statements),
  })
}

function flushWaiters(waiters) {
  if (waiters === undefined || waiters.size === 0) return
  const list = [...waiters]
  waiters.clear()
  for (const wake of list) wake()
}

function scheduleCleanup(key, entry, ttlMs = 15_000) {
  if (entry.cleanupTimer !== undefined) {
    clearTimeout(entry.cleanupTimer)
    entry.cleanupTimer = undefined
  }
  const timer = setTimeout(() => {
    if (entries.get(key) === entry) entries.delete(key)
  }, ttlMs)
  timer.unref?.()
  entry.cleanupTimer = timer
}

function publishToKey(key, snapshot) {
  if (key === '') return
  let entry = entries.get(key)
  if (entry === undefined) {
    entry = { revision: 0, state: 'active', snapshot: null, waiters: new Set(), cleanupTimer: undefined }
    entries.set(key, entry)
  } else if (entry.cleanupTimer !== undefined) {
    clearTimeout(entry.cleanupTimer)
    entry.cleanupTimer = undefined
  }
  entry.revision = nextRevision()
  entry.state = 'active'
  entry.snapshot = snapshot
  flushWaiters(entry.waiters)
  const pending = pendingWatchers.get(key)
  if (pending !== undefined) {
    pendingWatchers.delete(key)
    flushWaiters(pending)
  }
}

function settleKey(key, isSession, callId) {
  if (key === '') return
  let entry = entries.get(key)
  if (!entry && !isSession) {
    entry = { revision: 0, state: 'pending', snapshot: null, waiters: new Set(), cleanupTimer: undefined }
    entries.set(key, entry)
  }
  if (entry) {
    if (isSession && callId && entry.snapshot?.callId && entry.snapshot.callId !== callId) return
    entry.state = 'settled'
    entry.revision = nextRevision()
    scheduleCleanup(key, entry, isSession ? 60_000 : 15_000)
    flushWaiters(entry.waiters)
  }
  const pending = pendingWatchers.get(key)
  if (pending !== undefined) {
    pendingWatchers.delete(key)
    flushWaiters(pending)
  }
}

/** Publish an updated round snapshot for both (sessionId, callId) and sessionId watchers. */
export function publishRoundProgress(sessionId, callId, snapshot) {
  const cloned = cloneSnapshot(snapshot, callId)
  publishToKey(callKey(sessionId, callId), cloned)
  publishToKey(sessionKey(sessionId), cloned)
}

/** Mark a round call settled and notify both (sessionId, callId) and sessionId watchers. */
export function clearRoundProgress(sessionId, callId) {
  settleKey(callKey(sessionId, callId), false, callId)
  settleKey(sessionKey(sessionId), true, callId)
}

/** Publish a report synthesis snapshot ONLY to the call-scoped (sessionId, callId) channel. */
export function publishReportProgress(sessionId, callId, snapshot) {
  const cloned = cloneSnapshot({ ...snapshot, kind: 'report' }, callId)
  publishToKey(callKey(sessionId, callId), cloned)
}

/** Mark a report synthesis call settled ONLY on its call-scoped channel. */
export function clearReportProgress(sessionId, callId) {
  settleKey(callKey(sessionId, callId), false, callId)
}

function currentState(key, afterRevision) {
  const entry = entries.get(key)
  if (entry !== undefined) {
    return {
      state: entry.state,
      active: entry.state === 'active',
      revision: entry.revision,
      snapshot: entry.snapshot,
    }
  }
  return { state: 'pending', active: false, revision: afterRevision, snapshot: null }
}

/**
 * Long-poll live progress by `{ sessionId, callId }`.
 * Returns `{ state: 'pending' | 'active' | 'settled', active, revision, snapshot }`.
 */
export function watchRoundProgress(target, afterRevision = 0, signal, timeoutMs = 25_000) {
  const { key, isSession } = resolveWatchTarget(target)
  if (key === '') {
    return Promise.resolve({ state: 'settled', active: false, revision: 0, snapshot: null })
  }

  const existing = entries.get(key)
  if (existing !== undefined) {
    if (!isSession && existing.state === 'settled') {
      return Promise.resolve({ state: 'settled', active: false, revision: existing.revision, snapshot: existing.snapshot })
    }
    if (existing.revision > afterRevision) {
      return Promise.resolve({
        state: existing.state,
        active: existing.state === 'active',
        revision: existing.revision,
        snapshot: existing.snapshot,
      })
    }
  }

  if (signal?.aborted) {
    return Promise.resolve(currentState(key, afterRevision))
  }

  return new Promise((resolve) => {
    let done = false
    let timer
    let bucket

    const finish = () => {
      if (done) return
      done = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      if (bucket !== undefined) {
        bucket.delete(finish)
        if (bucket === pendingWatchers.get(key) && bucket.size === 0) {
          pendingWatchers.delete(key)
        }
      }
      resolve(currentState(key, afterRevision))
    }

    if (existing !== undefined) {
      bucket = existing.waiters
    } else {
      bucket = pendingWatchers.get(key)
      if (bucket === undefined) {
        bucket = new Set()
        pendingWatchers.set(key, bucket)
      }
    }
    bucket.add(finish)

    signal?.addEventListener('abort', finish, { once: true })
    timer = setTimeout(finish, timeoutMs)
    timer.unref?.()
  })
}
