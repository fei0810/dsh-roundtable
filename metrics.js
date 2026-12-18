/**
 * Quality & runtime telemetry metrics for `@insightpaper/dsh-roundtable-sidebar`.
 * Pure and portable across host, SessionProjection, browser client, and eval scripts.
 */

export const EMPTY_TELEMETRY = Object.freeze({
  boardCalls: 0,
  boardFailures: 0,
  pendingBoardCallIds: Object.freeze([]),
  goalsById: Object.freeze({}),
  interruptedGoalIds: Object.freeze([]),
  observedSources: Object.freeze([]),
  hasStartedRound: false,
  pendingUserInputs: Object.freeze([]),
})

const URL_RE = /https?:\/\/(?:(?![,;]\s*https?:\/\/)[^\s<>"'`，；、。（）【】「」『』《》：])+/giu
const DOI_RE = /\b(?:doi:\s*)?(10\.\d{4,9}\/[^\s<>"'`，；、。）\]]+)/giu
const ARXIV_RE = /\barxiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)\b/giu
const PMID_RE = /\bpmid:\s*(\d{4,9})\b/giu
const PMCID_RE = /\bpmcid:\s*(pmc\d+)\b/giu
const NCT_RE = /\b(nct\d{8})\b/giu
const CHEMBL_RE = /\b(chembl\d{2,10})\b/giu
const CLINVAR_RE = /\b((?:vcv|rcv)\d{6,12}(?:\.\d+)?)\b/giu
const ENSEMBL_RE = /\b(ensg\d{11}(?:\.\d+)?)\b/giu
const ONTOLOGY_RE = /\b((?:efo|mondo|orpha|hp)_\d{4,9})\b/giu
const DBSNP_RE = /\b(rs\d{3,12})\b/giu
const UNIPROT_RE = /\buniprot:\s*([a-nr-z][0-9][a-z0-9]{3}[0-9](?:[a-z0-9]{4})?)\b/giu
const ANCHOR_RE = /\banchor:\s*([a-z][a-z0-9._-]{1,31})\b/giu
const FILE_EXT_GROUP = '(?:md|txt|json|jsonl|ya?ml|csv|tsv|pdf|html?|xml|js|mjs|cjs|ts|tsx|jsx|py|r|sh|sql|toml|ini|cfg|log|tex|bib)'
const FILE_SEP = '(?:\\/|\\\\\\\\|\\\\)'
const FILE_RE = new RegExp(
  `(?:file:\\/\\/([^\\s<>"'\`]+)|(?:^|[\\s("'\`{[:,])((?:[A-Za-z]:${FILE_SEP}[\\w.-]+(?:${FILE_SEP}[\\w.-]+)*|(?:\\.{1,2}${FILE_SEP}|${FILE_SEP})[\\w.-]+${FILE_SEP}[\\w.\\\\/-]*|[\\w.-]+(?:${FILE_SEP}[\\w.-]+)+\\.${FILE_EXT_GROUP}|[\\w.-]+(?:${FILE_SEP}[\\w.-]+)+(?=#L\\d+))(?:#L\\d+(?:-L?\\d+)?)?)(?=[\\s)"'\`},;]|$))`,
  'giu',
)

const QUOTE_SYNTAX_RE = /(?:"[^"\n]{3,}"|“[^”\n]{3,}”|「[^」\n]{3,}」|『[^』\n]{3,}』|(?:^|\n)>\s+\S)/u
const USER_ADDRESS_RE = /(?:【你】|【You】|你(?:提到|指出|提出|问|关心|担心|反驳)|你的(?:观点|问题|反例|判断|补充|约束)|用户(?:提到|提出|指出)|you\s+(?:raised|noted|asked|pointed|argued|mentioned)|your\s+(?:point|question|counterexample|argument|constraint))/iu

const LOCATABLE_UNVERIFIABLE_RE = /^(?:n\/?a|none|null|unknown|memory|model(?:\s+memory)?|common\s+(?:sense|knowledge)|general\s+knowledge|常识|模型记忆|未知|无|暂无|待补充|略)$/iu
const DATED_CITATION_RE = /\b(?:19|20)\d{2}[a-z]?\b/u

function stripTrailingPunct(raw) {
  let out = raw.replace(/[.,;:!?。，；！？）\]]+$/u, '')
  while (out.endsWith(')') && out.split(')').length > out.split('(').length) {
    out = out.slice(0, -1)
  }
  return out
}

const PII_RE = /(?:^|[\s/(\[，；、])(s\d{4}-?\d{3}[\dx](?:\(\d{2}\))?\d{4,6}-?[\dx])(?=$|[\s/),.;:!?，；、\]])/giu
const BIORXIV_RE = /\b(\d{4}\.\d{2}\.\d{2}\.\d{6,})(?:v\d+)?\b/gu

function safeDecode(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

function addEmbeddedUrlTokens(tokens, normHost, decodedPath, decodedSearch) {
  const pathLower = decodedPath.toLowerCase()
  const full = `${normHost}${decodedPath}${decodedSearch}`
  const doiMatch = /(?:^|[/:\s])(10\.\d{4,9}\/[^/\s<>"'`，；、。）\]]+)(?:\/([^/\s<>"'`，；、。）\]]+))?/iu.exec(decodedPath)
  if (doiMatch) {
    const seg1 = stripTrailingPunct(doiMatch[1]).replace(/\.(?:pdf|xml|html?)$/iu, '').toLowerCase()
    tokens.add(`doi:${seg1}`)
    if (doiMatch[2] && !/^(?:full|pdf|abstract|abs|epdf|mediaobjects)$/iu.test(doiMatch[2])) {
      const seg2 = stripTrailingPunct(doiMatch[2]).replace(/\.(?:pdf|xml|html?)$/iu, '').toLowerCase()
      if (seg2) tokens.add(`doi:${seg1}/${seg2}`)
    }
  }
  for (const m of full.matchAll(PII_RE)) {
    const pii = m[1].replace(/[-()]/gu, '').toLowerCase()
    if (pii) tokens.add(`pii:${pii}`)
  }
  const natureMatch = /^nature\.com\/articles\/([a-z0-9][\w-]{5,}?)(?:_reference)?(?:\.pdf)?$/iu.exec(`${normHost}${pathLower}`)
  if (natureMatch) {
    tokens.add(`nature:${natureMatch[1].toLowerCase()}`)
  }
  const pmcMatch = /(?:\/articles\/|[?&]accid=)(pmc\d{4,10})\b/iu.exec(full)
  if (pmcMatch) tokens.add(`pmcid:${pmcMatch[1].toLowerCase()}`)
  const pmidMatch = /(?:(?:pubmed\.ncbi\.nlm\.nih\.gov|ipubmed\.cn)\/|\bmdl-|[?&]cauthor_id=)(\d{5,9})\b/iu.exec(full)
  if (pmidMatch) tokens.add(`pmid:${pmidMatch[1]}`)
  for (const m of full.matchAll(BIORXIV_RE)) {
    tokens.add(`biorxiv:${m[1]}`)
  }
}

export function isFailedToolResult(event) {
  const data = event?.data ?? event
  if (!data || typeof data !== 'object') return false
  if (Boolean(data.message?.isError)) return true
  const meta = data.meta
  if (!meta || typeof meta !== 'object') return false
  if (meta.ok === false) return true
  if (meta.statusCode !== undefined && meta.statusCode !== null && meta.statusCode !== '') {
    const sc = Number(meta.statusCode)
    if (Number.isFinite(sc) && sc >= 400) return true
  }
  if (meta.status !== undefined && meta.status !== null && meta.status !== '') {
    const st = Number(meta.status)
    if (Number.isFinite(st) && st >= 400) return true
  }
  return false
}

const REQUEST_ECHO_META_KEYS = new Set([
  'query', 'q', 'searchquery', 'search_query', 'rawquery',
  'request', 'input', 'args', 'arguments', 'params',
])

export function hasNonEmptyToolContent(content) {
  if (typeof content === 'string') return content.trim() !== ''
  if (Array.isArray(content)) {
    return content.some(item => (
      (typeof item === 'string' && item.trim() !== '')
      || (item && typeof item === 'object' && (
        (typeof item.text === 'string' && item.text.trim() !== '')
        || (typeof item.content === 'string' && item.content.trim() !== '')
        || (typeof item.url === 'string' && item.url.trim() !== '')
      ))
    ))
  }
  return Boolean(content && typeof content === 'object' && Object.keys(content).length > 0)
}

export function sanitizeResultMetaForSources(meta) {
  if (!meta || typeof meta !== 'object') return undefined
  if (typeof meta.kind === 'string' && meta.kind.startsWith('insightpaper-roundtable')) return undefined
  if (
    (Array.isArray(meta.results) && meta.results.length === 0)
    || (Array.isArray(meta.items) && meta.items.length === 0)
    || (Array.isArray(meta.hits) && meta.hits.length === 0)
  ) {
    return undefined
  }
  const clean = {}
  for (const [k, v] of Object.entries(meta)) {
    if (REQUEST_ECHO_META_KEYS.has(k.toLowerCase())) continue
    clean[k] = v
  }
  return Object.keys(clean).length > 0 ? clean : undefined
}

// SciX paper cards carry actual records in meta.sources. Avoid counting echoed search
// inputs, favicon URLs, or unrelated citations embedded in a result snippet.
export function searchEvidencePayload(name, data) {
  const content = data?.message?.content
  const meta = sanitizeResultMetaForSources(data?.meta)
  const bear = /(?:^|[._-])bear_(?:read|search|review)$/iu.test(name)
  const failed = obj => obj?.ok === false || obj?.success === false || Boolean(obj?.error) || /^(?:unavailable|not_found|failed|error|no_results|blocked)$/iu.test(obj?.status || '')
  if (bear && (failed(data?.meta) || data?.message?.isError)) return {}
  if (!bear && name !== 'paper_search' && name !== 'knowledge_search') return meta ? { content, meta } : { content }
  const records = obj => [obj?.sources, obj?.results, obj?.hits, obj?.items].find(Array.isArray)
  const select = rows => rows.map(row => {
    if (typeof row === 'string') return row
    const { url, doi, pmid, arxivId, path, filePath, uri } = row ?? {}
    return { url, doi, pmid: pmid ? 'PMID: ' + pmid : undefined, arxivId: arxivId ? 'arXiv: ' + arxivId : undefined, path, filePath, uri }
  })
  const structured = records(data?.meta)
  if (structured) return { sources: select(bear ? structured.filter(r => r && typeof r === 'object' && !failed(r)) : structured) }
  const blocks = Array.isArray(content) ? content : [content]
  const clean = blocks.map(block => {
    const text = typeof block === 'string' ? block : block?.text
    if (typeof text !== 'string') return block?.url
    try {
      const parsed = JSON.parse(text)
      if (bear && failed(parsed)) return ''
      const rows = Array.isArray(parsed) ? parsed : records(parsed)
      if (bear && !rows) {
        const item = parsed?.paper || parsed?.record || parsed
        return !failed(item) && (item?.title || item?.abstract || item?.fulltext) ? select([item]) : ''
      }
      return rows ? select(bear ? rows.filter(r => r && typeof r === 'object' && !failed(r)) : rows) : sanitizeResultMetaForSources(parsed)
    } catch {
      if (bear) return ''
      if (/^(?:no (?:matching )?(?:results|sources)|未找到|没有找到|无匹配)/iu.test(text.trim())) return ''
      return text.replace(/^\s*(?:query|检索词|查询词)\s*[:：].*$/gimu, '')
    }
  })
  return bear ? { content: clean } : { content: clean, meta }
}

const TRACKING_QUERY_PARAMS = new Set([
  'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'spm', 'ref', 'ref_src', 'ref_url',
])

function stripTrackingQueryParams(search) {
  if (typeof search !== 'string' || search === '' || search === '?') return ''
  try {
    const params = new URLSearchParams(search)
    const kept = new URLSearchParams()
    for (const [k, v] of params.entries()) {
      const lower = k.toLowerCase()
      if (lower.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lower)) continue
      kept.append(k, v)
    }
    const qs = kept.toString()
    return qs ? `?${qs}` : ''
  } catch {
    return search
  }
}

export function normalizeFilePathToken(raw) {
  if (typeof raw !== 'string') return ''
  let candidate = raw.trim()
  if (candidate === '') return ''
  if (/^file:\/\//iu.test(candidate)) candidate = candidate.slice(7)
  candidate = candidate
    .replace(/#L\d+(?:-L?\d+)?$/iu, '')
    .replace(/:\d+(?::\d+)?$/u, '')
    .replace(/\\+/gu, '/')
    .replace(/\/+/gu, '/')
    .replace(/^(?:\.\/)+/u, '')
    .trim()
  if (!candidate || candidate.includes('://') || /^10\.\d{4,9}\//u.test(candidate)) return ''
  if (!/[/.]/u.test(candidate)) return ''
  return `file:${candidate.toLowerCase()}`
}

const STRUCTURED_FILE_KEYS = new Set([
  'path', 'file', 'filepath', 'file_path', 'filename', 'target_file', 'targetfile', 'document_url', 'uri',
])

export function extractStructuredFileSources(value, maxDepth = 4) {
  const tokens = new Set()
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > maxDepth) return
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 50)) visit(item, depth + 1)
      return
    }
    for (const [key, val] of Object.entries(node)) {
      if (typeof val === 'string' && STRUCTURED_FILE_KEYS.has(key.toLowerCase())) {
        const tok = normalizeFilePathToken(val)
        if (tok) tokens.add(tok)
      } else if (val && typeof val === 'object') {
        visit(val, depth + 1)
      }
    }
  }
  visit(value, 0)
  return [...tokens]
}

/** Extract normalized locatable source tokens (URLs, DOIs, PIIs, PMIDs, PMCIDs, arXiv, bioRxiv, NCT, file paths). */
export function extractSourceTokens(text) {
  if (typeof text !== 'string' || text.trim() === '') return []
  const tokens = new Set()
  for (const match of text.matchAll(URL_RE)) {
    const cleaned = stripTrailingPunct(match[0])
    if (cleaned.length < 11) continue
    try {
      const url = new URL(cleaned)
      const path = url.pathname.replace(/\/+$/u, '')
      tokens.add(`${url.origin.toLowerCase()}${path}${url.search}`)
      const decodedPath = safeDecode(url.pathname)
        .replace(/\/XSLT_Related_Article_Replace_Href$/iu, '')
        .replace(/_reference(?:\.pdf)?$/iu, '')
        .replace(/\/+$/u, '')
      const decodedSearch = safeDecode(url.search)
      const cleanQuery = stripTrackingQueryParams(url.search)
      const normHost = url.hostname.toLowerCase().replace(/^(?:embargoed\.)?(?:www\.|m\.)/u, '')
      if (decodedPath !== '' || cleanQuery !== '') {
        tokens.add(`${url.origin.toLowerCase()}${decodedPath.toLowerCase()}${cleanQuery}`)
        tokens.add(`https://${normHost}${decodedPath.toLowerCase()}${cleanQuery}`)
      }
      if (normHost.endsWith('doi.org') && decodedPath.length > 2) {
        tokens.add(`doi:${decodedPath.slice(1).toLowerCase()}`)
      }
      addEmbeddedUrlTokens(tokens, normHost, decodedPath, decodedSearch)
    } catch {
      tokens.add(cleaned.toLowerCase())
    }
  }
  for (const match of text.matchAll(DOI_RE)) {
    const id = stripTrailingPunct(match[1]).toLowerCase()
    if (id) tokens.add(`doi:${id}`)
  }
  for (const match of text.matchAll(PII_RE)) {
    const pii = match[1].replace(/[-()]/gu, '').toLowerCase()
    if (pii) tokens.add(`pii:${pii}`)
  }
  for (const match of text.matchAll(BIORXIV_RE)) {
    tokens.add(`biorxiv:${match[1]}`)
  }
  for (const match of text.matchAll(ARXIV_RE)) {
    tokens.add(`arxiv:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(PMID_RE)) {
    tokens.add(`pmid:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(PMCID_RE)) {
    tokens.add(`pmcid:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(NCT_RE)) {
    tokens.add(match[1].toLowerCase())
  }
  for (const match of text.matchAll(CHEMBL_RE)) {
    tokens.add(`chembl:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(CLINVAR_RE)) {
    tokens.add(`clinvar:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(ENSEMBL_RE)) {
    tokens.add(`ensembl:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(ONTOLOGY_RE)) {
    tokens.add(`ontology:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(DBSNP_RE)) {
    tokens.add(`dbsnp:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(UNIPROT_RE)) {
    tokens.add(`uniprot:${match[1].toLowerCase()}`)
  }
  for (const match of text.matchAll(ANCHOR_RE)) {
    tokens.add(`anchor:${match[1].toLowerCase()}`)
  }
  const withoutUrls = text.replace(URL_RE, ' ')
  for (const match of withoutUrls.matchAll(FILE_RE)) {
    const tok = normalizeFilePathToken(match[1] || match[2] || '')
    if (tok) tokens.add(tok)
  }
  return [...tokens]
}

export function isLocatableFactSource(source) {
  if (typeof source !== 'string') return false
  const trimmed = source.trim()
  if (trimmed === '' || LOCATABLE_UNVERIFIABLE_RE.test(trimmed)) return false
  if (extractSourceTokens(trimmed).length > 0) return true
  return trimmed.length >= 16 && DATED_CITATION_RE.test(trimmed)
}

function isLocatableSourceLocal(source) {
  return isLocatableFactSource(source)
}

export function speakerNameTokens(name) {
  if (typeof name !== 'string') return []
  const trimmed = name.trim()
  if (!trimmed) return []
  const tokens = new Set([trimmed])
  const stripped = trimmed.replace(/\s*[（(][^）)]*[）)]\s*/gu, ' ').trim()
  if (stripped.length >= 2) tokens.add(stripped)
  for (const part of stripped.split(/[\s·•・,/]+/u)) {
    if (/[\u4e00-\u9fff]/u.test(part) && part.length >= 2) tokens.add(part)
    else if (part.length >= 3 && !/^(?:dr|prof|mr|ms|mrs|sir)$/iu.test(part)) tokens.add(part)
  }
  return [...tokens]
}

function mentionsAnyPriorSpeaker(bodyLower, priorStatements, currentSpeakerId) {
  for (const prior of priorStatements) {
    if (prior.id === currentSpeakerId) continue
    for (const token of speakerNameTokens(prior.name)) {
      if (bodyLower.includes(token.toLowerCase())) return true
    }
  }
  return false
}

function sharesSubstring(haystack, needle, cjkLen, latinLen) {
  if (!haystack || !needle) return false
  const normHay = haystack.replace(/\s+/gu, ' ')
  const normNeed = needle.replace(/\s+/gu, ' ').trim()
  if (!normNeed) return false
  const cjkOnly = normNeed.replace(/[^\u4e00-\u9fff]/gu, '')
  if (cjkOnly.length >= cjkLen) {
    const hayCjk = normHay.replace(/[^\u4e00-\u9fff]/gu, '')
    for (let i = 0; i <= cjkOnly.length - cjkLen; i += 1) {
      if (hayCjk.includes(cjkOnly.slice(i, i + cjkLen))) return true
    }
  }
  if (normNeed.length >= latinLen) {
    const hayLower = normHay.toLowerCase()
    const needLower = normNeed.toLowerCase()
    for (let i = 0; i <= needLower.length - latinLen; i += 4) {
      const slice = needLower.slice(i, i + latinLen).trim()
      if (slice.length >= Math.min(latinLen, 10) && hayLower.includes(slice)) return true
    }
  }
  return false
}

const EN_STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'will', 'what', 'when', 'where', 'which',
  'about', 'there', 'their', 'they', 'would', 'could', 'should', 'into', 'than', 'then',
  'more', 'only', 'also', 'some', 'very', 'just', 'like', 'been', 'were', 'your', 'please',
  'round', 'model', 'user', 'point', 'think', 'agree',
])

export function addressesUserInput(combined, userInput) {
  if (!combined || !userInput) return false
  if (USER_ADDRESS_RE.test(combined) || sharesSubstring(combined, userInput, 4, 12)) return true
  const normCombined = combined.replace(/(\d)×/gu, '$1x').toLowerCase()
  const normUser = userInput.replace(/(\d)×/gu, '$1x').toLowerCase()
  const rawTech = [...new Set((normUser.match(/[a-z0-9][a-z0-9.%+-]{1,24}/gu) || []))]
  const techTokens = rawTech.filter(tok => /[a-z]/u.test(tok) && !EN_STOPWORDS.has(tok) && (tok.length >= 4 || /\d/u.test(tok)))
  let matchedTech = 0
  for (const tok of techTokens) {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    if (new RegExp(`(?:^|[^a-z0-9_])${escaped}(?:$|[^a-z0-9_])`, 'iu').test(normCombined)) {
      matchedTech += 1
    }
  }
  if (matchedTech >= 2 || (techTokens.length === 1 && matchedTech === 1 && techTokens[0].length >= 4)) {
    return true
  }
  const cjkSegments = [...new Set(userInput.split(/[^\u4e00-\u9fff]+/gu).map(s => s.trim()).filter(s => s.length >= 3))]
  const matchedCjk = cjkSegments.filter(seg => combined.includes(seg)).length
  return matchedCjk >= 2 || (matchedCjk >= 1 && matchedTech >= 1)
}

function quotesPriorStatement(statement, priorStatements) {
  const combined = `${statement.body || ''}\n${statement.tldr || ''}`
  if (QUOTE_SYNTAX_RE.test(combined)) return true
  for (const prior of priorStatements) {
    if (prior.id === statement.id) continue
    if (sharesSubstring(combined, prior.body, 6, 16) || sharesSubstring(combined, prior.tldr, 6, 16)) {
      return true
    }
  }
  return false
}

function roundRate(num, den) {
  return den > 0 ? Number((num / den).toFixed(4)) : null
}

// Prefer stable record identifiers to URL spellings. A URL and the DOI it embeds
// identify one record. Two different DOI links in a single claim still count twice.
export function distinctSourceCount(checks) {
  const keys = new Set()
  for (const fc of checks) {
    if (!isLocatableSourceLocal(fc.source)) continue
    const add = (tokens) => {
      const ids = tokens.filter(t => !/^https?:/iu.test(t))
      for (const key of ids) keys.add(key)
      if (!ids.length && tokens.length) keys.add(tokens.at(-1))
    }
    for (const link of fc.source.matchAll(URL_RE)) add(extractSourceTokens(link[0]))
    add(extractSourceTokens(fc.source.replace(URL_RE, ' ')))
  }
  return keys.size
}

function foldLatestFactChecks(boards) {
  const map = new Map()
  for (const board of boards) {
    for (const fc of board.factChecks || []) {
      if (!fc?.claim) continue
      const key = typeof fc.id === 'string' && fc.id !== '' ? fc.id : fc.claim.trim()
      const prev = map.get(key)
      map.set(key, {
        ...fc,
        source: fc.source || (fc.status === 'disputed' ? '' : prev?.source || ''),
      })
    }
  }
  return [...map.values()]
}

/** Compute the 8 product/runtime quality metrics from session rounds, boards, report, and telemetry. */
export function computeRoundtableMetrics({ rounds = [], boards = [], report = undefined, telemetry = EMPTY_TELEMETRY } = {}) {
  const tel = telemetry || EMPTY_TELEMETRY
  const priorOk = []
  let eligibleStatements = 0
  let clashedStatements = 0
  let roundsWithUserInput = 0
  let respondedRounds = 0
  let totalStatements = 0
  let routedStatements = 0
  let fallbackStatements = 0
  let failedStatements = 0
  const roundTimings = []
  const roundDurations = []
  const speakerDurations = []

  for (const round of rounds) {
    const userInput = typeof round.context?.userInput === 'string' ? round.context.userInput.trim() : ''
    const hasUserInput = userInput !== ''
    if (hasUserInput) roundsWithUserInput += 1
    let roundAddressedUser = false

    const speakerTimings = []
    for (const st of round.statements || []) {
      totalStatements += 1
      if (typeof st.assignedProvider === 'string' && st.assignedProvider !== '') {
        routedStatements += 1
      }
      if (st.status === 'failed') {
        failedStatements += 1
      } else if (st.status === 'ok') {
        if (typeof st.assignedProvider === 'string' && st.assignedProvider !== '' && st.model === '') {
          fallbackStatements += 1
        }
        if (priorOk.length > 0) {
          eligibleStatements += 1
          const textLower = `${st.body || ''}\n${st.tldr || ''}`.toLowerCase()
          if (mentionsAnyPriorSpeaker(textLower, priorOk, st.id) && quotesPriorStatement(st, priorOk)) {
            clashedStatements += 1
          }
        }
        if (hasUserInput && !roundAddressedUser) {
          const combined = `${st.body || ''}\n${st.tldr || ''}`
          if (addressesUserInput(combined, userInput)) {
            roundAddressedUser = true
          }
        }
        priorOk.push(st)
      }
      const spDur = typeof st.durationMs === 'number' && Number.isFinite(st.durationMs) && st.durationMs >= 0
        ? Math.round(st.durationMs)
        : null
      if (spDur !== null) speakerDurations.push(spDur)
      speakerTimings.push({ id: st.id, name: st.name, status: st.status, durationMs: spDur })
    }
    if (hasUserInput && roundAddressedUser) respondedRounds += 1

    const roundDur = typeof round.durationMs === 'number' && Number.isFinite(round.durationMs) && round.durationMs >= 0
      ? Math.round(round.durationMs)
      : null
    if (roundDur !== null) roundDurations.push(roundDur)
    roundTimings.push({ round: round.round, durationMs: roundDur, speakers: speakerTimings })
  }

  const failures = Number.isInteger(tel.boardFailures) && tel.boardFailures >= 0 ? tel.boardFailures : 0
  const calls = Math.max(
    Number.isInteger(tel.boardCalls) && tel.boardCalls >= 0 ? tel.boardCalls : 0,
    boards.length + failures,
  )

  const foldedChecks = foldLatestFactChecks(boards)
  const verifiedList = foldedChecks.filter(fc => fc.status === 'verified')
  const observedSet = new Set(Array.isArray(tel.observedSources) ? tel.observedSources : [])
  const hasSearchEvidenceLog = observedSet.size > 0
  let locatableVerified = 0
  let searchGroundedVerified = 0
  for (const fc of verifiedList) {
    if (isLocatableSourceLocal(fc.source)) locatableVerified += 1
    const tokens = extractSourceTokens(fc.source)
    if (hasSearchEvidenceLog && tokens.some(tok => observedSet.has(tok))) {
      searchGroundedVerified += 1
    }
  }

  const goalsById = tel.goalsById && typeof tel.goalsById === 'object' ? tel.goalsById : {}
  const goalsCreated = Object.keys(goalsById).length
  const goalsInterrupted = Array.isArray(tel.interruptedGoalIds) ? tel.interruptedGoalIds.length : 0
  const goalsCompleted = Object.values(goalsById).filter(phase => phase === 'complete').length

  return {
    clashRate: {
      clashedStatements,
      eligibleStatements,
      rate: roundRate(clashedStatements, eligibleStatements),
    },
    userParticipationRate: {
      roundsWithUserInput,
      totalRounds: rounds.length,
      hasClosingUserInput: Boolean(typeof report?.userInput === 'string' && report.userInput.trim() !== ''),
      rate: roundRate(roundsWithUserInput, rounds.length),
    },
    userResponseRate: {
      respondedRounds,
      roundsWithUserInput,
      rate: roundRate(respondedRounds, roundsWithUserInput),
    },
    boardRetryRate: {
      failures,
      calls,
      rate: roundRate(failures, calls),
    },
    guestFallbackRate: {
      fallbackStatements,
      failedStatements,
      routedStatements,
      totalStatements,
      rate: roundRate(fallbackStatements, totalStatements),
    },
    roundTiming: {
      totalDurationMs: roundDurations.length > 0 ? roundDurations.reduce((a, b) => a + b, 0) : null,
      avgRoundDurationMs: roundDurations.length > 0
        ? Math.round(roundDurations.reduce((a, b) => a + b, 0) / roundDurations.length)
        : null,
      avgSpeakerDurationMs: speakerDurations.length > 0
        ? Math.round(speakerDurations.reduce((a, b) => a + b, 0) / speakerDurations.length)
        : null,
      rounds: roundTimings,
    },
    factCheckCoverage: {
      verifiedClaims: verifiedList.length,
      totalClaims: foldedChecks.length,
      verifiedRate: roundRate(verifiedList.length, foldedChecks.length),
      uniqueSources: distinctSourceCount(verifiedList),
      locatableVerified,
      searchGroundedVerified,
      hasSearchEvidenceLog,
      locatableRate: roundRate(locatableVerified, verifiedList.length),
      searchGroundedRate: verifiedList.length > 0 && hasSearchEvidenceLog
        ? roundRate(searchGroundedVerified, verifiedList.length)
        : null,
    },
    goalInterruptionRate: {
      goalsInterrupted,
      goalsCompleted,
      goalsCreated,
      rate: roundRate(goalsInterrupted, goalsCreated),
    },
  }
}
