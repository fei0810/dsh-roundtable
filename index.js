/**
 * Host half of `@insightpaper/dsh-roundtable-sidebar`: keeps `insightpaperRoundtableSidebar`
 * session projection registered at root so Web UI Right Sidebar sessions always have live
 * snapshots across reloads, observes round lifecycle events, registers the internal
 * zero-tool `roundtable-sidebar-guest` subagent provider (without cluttering user-facing
 * agent presets), and exposes the live progress RPC.
 */
import { watchRoundProgress } from './live.js'
import { projectionDefinition } from './projection.js'
import { observeRoundSessionEvent } from './round-lifecycle.js'

export const name = 'insightpaper-roundtable-sidebar'
export const inject = []

export const GUEST_PROVIDER_NAME = 'roundtable-sidebar-guest'
export const WRITER_PROVIDER_NAME = 'roundtable-sidebar-writer'
export const GUEST_PERSONA_PREFIX = 'You voice one participant in a moderated roundtable discussion. Each message gives you the participant to voice, the discussion so far, and the question on the table. Reply with that participant\'s contribution only, in the first person, following the format the message specifies. You are simulating the participant\'s documented views; do not invent quotations, studies, or statistics. If a message is a direct human chat rather than a structured moderator prompt containing "## Topic" and "## Round", do not role-play: reply in one sentence telling the user to start a new session with the "圆桌讨论 @熊言熊语" preset.'
export const WRITER_PERSONA_PREFIX = 'You synthesize multi-model roundtable discussions into rich, source-grounded DeepResearch reports. Write objectively in the user\'s language, organizing the monograph by research themes, causal mechanisms, evidence comparisons, and actionable boundaries rather than repeating a round-by-round chat log. Cite verified sources using bracketed keys like [S1] and panelist claims by speaker and round. Explicitly distinguish verified findings from unverified or disputed claims, and never invent URLs, DOIs, studies, or numbers beyond the supplied discussion dossier.'

export function configureGuestAgent(agent) {
  const events = typeof agent?.session?.snapshotEvents === 'function' ? agent.session.snapshotEvents() : []
  const descriptor = events.find(ev => ev?.type === 'subagent/descriptor')
  const provider = descriptor?.data?.provider
  if (provider !== GUEST_PROVIDER_NAME && provider !== WRITER_PROVIDER_NAME) return false

  agent.ctx?.tools?.restrict?.({ allow: [] })
  const order = typeof agent.ctx?.systemPrompt?.getSectionOrder === 'function'
    ? agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX')
    : 0
  agent.ctx?.systemPrompt?.section?.({
    name: 'deployment:persona-prefix',
    order,
    text: provider === WRITER_PROVIDER_NAME ? WRITER_PERSONA_PREFIX : GUEST_PERSONA_PREFIX,
    complete: true,
  })
  agent.ctx?.systemPrompt?.suppressRuntimeContext?.()
  return true
}

export function apply(ctx) {
  ctx.on('session/event', observeRoundSessionEvent)

  if (typeof ctx.inject === 'function') {
    ctx.inject(['sessionProjections'], (child) => {
      Promise.resolve(child.sessionProjections.register(projectionDefinition)).catch((error) => {
        const msg = error instanceof Error ? error.message : String(error)
        ctx.logger?.warn?.(`roundtable-sidebar: projection registration failed: ${msg}`)
      })
    })

    ctx.inject(['subagents'], (child) => {
      for (const providerName of [GUEST_PROVIDER_NAME, WRITER_PROVIDER_NAME]) {
        if (typeof child.subagents?.registerProvider === 'function' && child.subagents.getProvider?.(providerName) === undefined) {
          const dispose = child.subagents.registerProvider({
            name: providerName,
            capabilities: {
              agentOptions: true,
              agentPreset: false,
              outputSchema: true,
              depthLimit: true,
            },
            inheritsParentContext: false,
            continuable: true,
            prepareContinuable: () => Promise.resolve({}),
          })
          if (typeof dispose === 'function' && typeof child.effect === 'function') {
            child.effect(() => () => { dispose() }, `roundtable-sidebar: ${providerName} subagent provider`)
          }
        }
      }
      if (typeof child.on === 'function') {
        child.on('agent/created', ({ agent } = {}) => {
          try {
            configureGuestAgent(agent)
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            ctx.logger?.warn?.(`roundtable-sidebar: guest agent setup warning: ${msg}`)
          }
        })
      }
    })

    ctx.inject(['connection', 'webServer'], (child) => {
      const watch = async (method, payload, signal, peer) => {
        if (peer?.principal?.kind !== 'owner') {
          return { ok: false, error: { code: 'roundtable-sidebar/forbidden', message: 'Owner access required', details: {} } }
        }
        const callId = payload && typeof payload.callId === 'string' ? payload.callId : ''
        const sessionId = payload && typeof payload.sessionId === 'string' ? payload.sessionId : ''
        if (method !== 'watch' || payload === null || typeof payload !== 'object' || (callId === '' && sessionId === '')) {
          return {
            ok: false,
            error: {
              code: 'roundtable-sidebar/invalid-request',
              message: 'Expected watch({ callId? , sessionId? , revision? })',
              details: {},
            },
          }
        }
        const rev = typeof payload.revision === 'number' && Number.isInteger(payload.revision) && payload.revision >= 0
          ? payload.revision
          : 0
        const value = await watchRoundProgress({ callId, sessionId }, rev, signal)
        return { ok: true, value }
      }
      if (typeof child.connection.rpc?.handle === 'function') {
        child.connection.rpc.handle('/insightpaper-roundtable-sidebar', watch)
      } else if (typeof child.webServer?.register === 'function' && typeof child.connection.admit === 'function') {
        // SciX exposes authenticated plugin HTTP routes instead of a host-side RPC handler.
        child.webServer.register({
          kind: 'exact',
          path: '/insightpaper-roundtable-sidebar/api/watch',
          async handler(req, res) {
            if (req.method !== 'GET') return res.writeHead(405).end()
            const { peer } = child.connection.admit(req)
            if (peer?.principal?.kind !== 'owner') return res.writeHead(403).end()
            const params = new URL(req.url, 'http://localhost').searchParams
            const sessionId = params.get('sessionId')
            if (!sessionId) return res.writeHead(400).end()
            const result = await watch('watch', {
              sessionId, callId: params.get('callId'), revision: Number(params.get('revision')),
            }, peer.signal, peer)
            if (!res.destroyed) {
              res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
              res.end(JSON.stringify(result))
            }
          },
        })
      }
    })
  }
}
