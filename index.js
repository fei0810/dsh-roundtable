/**
 * Host half of `@insightpaper/dsh-roundtable-sidebar`: registers the
 * `roundtable-sidebar` skill, keeps `insightpaperRoundtableSidebar` session
 * projection registered at root so Web UI Right Sidebar sessions always have
 * live snapshots across reloads, and exposes the live progress RPC.
 */
import { loadSkill } from './skill/load.js'
import { watchRoundProgress } from './live.js'
import { projectionDefinition } from './projection.js'
import { observeRoundSessionEvent } from './round-lifecycle.js'

export const name = 'insightpaper-roundtable-sidebar'
export const inject = ['skills']

export function apply(ctx) {
  const skill = loadSkill()
  ctx.effect(() => ctx.skills.register({
    name: skill.name,
    description: skill.description,
    source: 'bundled',
    content: skill.content,
  }), 'roundtableSidebar.skill()')

  ctx.on('session/event', observeRoundSessionEvent)

  if (typeof ctx.inject === 'function') {
    ctx.inject(['sessionProjections'], (child) => {
      Promise.resolve(child.sessionProjections.register(projectionDefinition)).catch((error) => {
        const msg = error instanceof Error ? error.message : String(error)
        ctx.logger?.warn?.(`roundtable-sidebar: projection registration failed: ${msg}`)
      })
    })

    ctx.inject(['connection', 'webServer'], (child) => {
      child.connection.rpc.handle('/insightpaper-roundtable-sidebar', async (method, payload, signal, peer) => {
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
      })
    })
  }
}
