/**
 * Structured evidence-pack anchoring for `@insightpaper/dsh-roundtable-sidebar`.
 * Lets moderators attach private manuscript sections, reviewer comments,
 * experimental tables, or longitudinal records with stable coordinate IDs
 * (e.g. `DOC-S2.1`, `REV2-Q3`, `EXP-T1`, `LAB-D42-EGFR`) without tripping the
 * 2,000-character topic limit.
 */

export const MAX_EVIDENCE_ITEMS = 24
export const MAX_EVIDENCE_ITEM_CHARS = 2400
export const MAX_TOTAL_EVIDENCE_CHARS = 24000
export const EVIDENCE_ANCHOR_ID_RE = /^[A-Z][A-Z0-9._-]{1,31}$/u

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function unwrapArray(raw) {
  if (Array.isArray(raw) || typeof raw !== 'string') return raw
  const trimmed = raw.trim()
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return raw
  try {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : raw
  } catch {
    return raw
  }
}

export function normalizeAnchorId(rawId, fallbackIndex = 1) {
  if (typeof rawId === 'string' && rawId.trim() !== '') {
    const cleaned = rawId
      .trim()
      .replace(/^anchor:/iu, '')
      .replace(/^\[+|\]+$/gu, '')
      .toUpperCase()
      .replace(/[^A-Z0-9._-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32)
    if (EVIDENCE_ANCHOR_ID_RE.test(cleaned)) return cleaned
    if (/^[0-9]/u.test(cleaned)) {
      const prefixed = `EV-${cleaned}`.slice(0, 32)
      if (EVIDENCE_ANCHOR_ID_RE.test(prefixed)) return prefixed
    }
  }
  return `EV-${fallbackIndex}`
}

/**
 * Validate and normalize an optional `evidencePack` array.
 * Each item: `{ id?, label?, text, source?, seats? }`.
 */
export function normalizeEvidencePack(rawInput, validSpeakerIds = null) {
  if (rawInput === undefined || rawInput === null || rawInput === '') return []
  const list = unwrapArray(rawInput)
  if (!Array.isArray(list)) {
    throw new Error('invalid arguments: "evidencePack" must be an array')
  }
  const seen = new Set()
  const items = []
  let totalChars = 0
  for (const [index, rawItem] of list.slice(0, MAX_EVIDENCE_ITEMS).entries()) {
    const item = typeof rawItem === 'string'
      ? { text: rawItem }
      : (isRecord(rawItem) ? rawItem : null)
    if (!item) {
      throw new Error(`invalid arguments: "evidencePack.${index}" must be an object or string`)
    }
    const rawText = typeof item.text === 'string' ? item.text.trim() : ''
    if (rawText === '') {
      throw new Error(`invalid arguments: "evidencePack.${index}.text" must be a non-empty string`)
    }
    const remaining = MAX_TOTAL_EVIDENCE_CHARS - totalChars
    if (remaining <= 0) break
    const text = rawText.slice(0, Math.min(MAX_EVIDENCE_ITEM_CHARS, remaining))
    totalChars += text.length

    let id = normalizeAnchorId(item.id, index + 1)
    if (seen.has(id)) {
      let suffix = 2
      while (seen.has(`${id.slice(0, 28)}-${suffix}`)) suffix += 1
      id = `${id.slice(0, 28)}-${suffix}`
    }
    seen.add(id)

    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 120) : ''
    const source = typeof item.source === 'string' ? item.source.trim().slice(0, 300) : ''
    let seats
    if (Object.hasOwn(item, 'seats')) {
      const rawSeats = unwrapArray(item.seats)
      if (!Array.isArray(rawSeats) || !rawSeats.length || rawSeats.some(s => typeof s !== 'string' || !s.trim())) {
        throw new Error('invalid arguments: evidencePack.' + index + '.seats must be a nonempty list of speaker IDs. Omit only for all seats.')
      }
      seats = [...new Set(rawSeats.map(s => s.trim().toLowerCase().replace(/[\s_]+/gu, '-')))]
      const unknown = seats.filter(id => validSpeakerIds && !validSpeakerIds.has(id))
      if (unknown.length) {
        const reason = unknown.length === seats.length ? 'contains no valid speaker IDs' : 'contains unknown speaker IDs'
        throw new Error('invalid arguments: evidencePack.' + index + '.seats ' + reason + ' (' + unknown.join(', ') + ')')
      }
    }
    items.push({
      id,
      ...label ? { label } : {},
      text,
      ...source ? { source } : {},
      ...seats ? { seats } : {},
    })
  }
  return items
}

/** Filter and format attached evidence snippets visible to a given speaker seat. */
export function formatEvidencePackForSpeaker(evidencePack, speakerId) {
  if (!Array.isArray(evidencePack) || evidencePack.length === 0) return ''
  const visible = evidencePack.filter(item => (
    !Object.hasOwn(item, 'seats') || (Array.isArray(item.seats) && item.seats.includes(speakerId))
  ))
  if (visible.length === 0) return ''
  return visible.map((item) => {
    const head = [
      `[${item.id}]`,
      item.label ? item.label : '',
      item.source ? `(source: ${item.source})` : '',
    ].filter(Boolean).join(' ')
    return `${head}\n${item.text}`
  }).join('\n\n')
}

/** Extract normalized `anchor:<id>` tokens for all attached evidence items. */
export function evidencePackAnchorTokens(evidencePack) {
  if (!Array.isArray(evidencePack) || evidencePack.length === 0) return []
  const tokens = new Set()
  for (const item of evidencePack) {
    if (typeof item?.id === 'string' && item.id.trim() !== '') {
      tokens.add(`anchor:${item.id.trim().toLowerCase()}`)
    }
  }
  return [...tokens]
}

/** Extract referenced evidence anchor IDs from speech or board text. */
export function extractReferencedAnchors(text, evidencePack = []) {
  if (typeof text !== 'string' || text.trim() === '' || !Array.isArray(evidencePack) || evidencePack.length === 0) {
    return []
  }
  const found = []
  const upper = text.toUpperCase()
  for (const item of evidencePack) {
    const id = typeof item?.id === 'string' ? item.id.toUpperCase() : ''
    if (!id) continue
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    if (new RegExp(`(?:^|[^A-Z0-9_-])${escaped}(?:$|[^A-Z0-9_-])`, 'u').test(upper)) {
      found.push(item.id)
    }
  }
  return found
}
