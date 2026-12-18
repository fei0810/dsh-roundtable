/**
 * Built-in scientific roundtable templates, co-author suppression policy,
 * unified evidence qualification helpers, and deterministic worksheet builders.
 *
 * Inline-bundle contract (scripts/build-client.mjs):
 * - Zero top-level `import` statements.
 * - Only top-level `export const` / `export function` declarations.
 * - All internal helpers use `tpl` prefix to avoid client factory scope collisions.
 * - No hex color literals matching `/#[0-9a-fA-F]{3,8}\b/u`.
 */

export const SCIENTIFIC_TEMPLATE_IDS = Object.freeze([
  'rebuttal-stress-test',
  'anomaly-triage',
  'target-go-nogo',
])

const TPL_DEFAULT_SETTLE_PLACEHOLDERS = new Set([
  '待回答',
  '待补充',
  'TBD',
  'To be determined',
])

function tplIsEnglish(language) {
  const s = String(language || '').trim()
  if (/english|\ben\b/iu.test(s)) return true
  if (/[\u4e00-\u9fff]/u.test(s)) return false
  return false
}

function tplCleanCell(text, maxChars = 140) {
  return String(text || '')
    .replace(/\|/gu, '｜')
    .replace(/\r?\n+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maxChars)
}

function tplNormalizeCheckId(id) {
  return typeof id === 'string' ? id.trim().replace(/^fc-r\d+-/u, '') : ''
}

function tplCollectEvidencePack(projection) {
  const rounds = Array.isArray(projection?.rounds) ? projection.rounds : []
  const byId = new Map()
  for (const r of rounds) {
    const pack = Array.isArray(r?.evidencePack) ? r.evidencePack : []
    for (const item of pack) {
      if (item && typeof item.id === 'string' && item.id.trim() !== '') {
        byId.set(item.id.trim(), item)
      }
    }
  }
  return [...byId.values()]
}

function tplExtractAnchorsFromText(text, knownIds) {
  if (typeof text !== 'string' || text === '' || knownIds.size === 0) return []
  const found = []
  const seen = new Set()
  const bracketRe = /\[([A-Za-z][A-Za-z0-9._-]{1,39})\]/gu
  for (const m of text.matchAll(bracketRe)) {
    const id = m[1]
    if (knownIds.has(id) && !seen.has(id)) {
      seen.add(id)
      found.push(id)
    }
  }
  const prefixRe = /\banchor:([A-Za-z][A-Za-z0-9._-]{1,39})\b/giu
  for (const m of text.matchAll(prefixRe)) {
    const raw = m[1]
    for (const kid of knownIds) {
      if (kid.toLowerCase() === raw.toLowerCase() && !seen.has(kid)) {
        seen.add(kid)
        found.push(kid)
      }
    }
  }
  return found
}

function tplCollectLedger(projection) {
  if (projection?.ledger && (Array.isArray(projection.ledger.cruxes) || Array.isArray(projection.ledger.evidence))) {
    return {
      cruxes: Array.isArray(projection.ledger.cruxes) ? projection.ledger.cruxes : [],
      evidence: Array.isArray(projection.ledger.evidence) ? projection.ledger.evidence : [],
      blindSpots: Array.isArray(projection.ledger.blindSpots) ? projection.ledger.blindSpots : [],
    }
  }
  const boards = Array.isArray(projection?.boards) ? projection.boards : []
  const evMap = new Map()
  for (const b of boards) {
    for (const fc of b?.factChecks || []) {
      const nid = tplNormalizeCheckId(fc?.id || '')
      const key = nid ? `id:${nid}` : `claim:${String(fc?.claim || '').trim().toLowerCase()}`
      evMap.set(key, {
        ...fc,
        id: nid || undefined,
        key,
      })
    }
  }
  return {
    cruxes: [],
    evidence: [...evMap.values()],
    blindSpots: (boards.at(-1)?.blindSpots || []).map(text => ({ text })),
  }
}

function tplSpeakerNameMap(projection) {
  const map = new Map()
  for (const seat of projection?.roster || []) {
    if (seat?.id) map.set(seat.id, seat.name || seat.id)
  }
  for (const r of projection?.rounds || []) {
    for (const st of r?.statements || []) {
      if (st?.id && !map.has(st.id)) map.set(st.id, st.name || st.id)
    }
  }
  return map
}

function tplCategoryLabel(category, isEn) {
  const zhMap = {
    'route-conflict': '方案比较',
    'data-contradiction': '数据矛盾',
    'hidden-trend': '隐性趋势',
    'missing-baseline': '缺失基线',
  }
  const enMap = {
    'route-conflict': 'Alternative approaches',
    'data-contradiction': 'Data conflict',
    'hidden-trend': 'Hidden trend',
    'missing-baseline': 'Missing baseline',
  }
  return (isEn ? enMap : zhMap)[category] || (isEn ? 'General focus' : '常规焦点')
}

function tplStatusLabel(status, isEn) {
  const zhMap = {
    open: '尚未解决',
    converging: '尚待确认',
    settled: '已形成阶段结论',
    dropped: '暂不展开',
  }
  const enMap = {
    open: 'Open',
    converging: 'Pending confirmation',
    settled: 'Resolution recorded',
    dropped: 'Deferred',
  }
  return (isEn ? enMap : zhMap)[status] || status || (isEn ? 'Open' : '尚未解决')
}

function tplFactStatusLabel(status, isEn) {
  const zhMap = {
    verified: '已核实',
    disputed: '存在争议',
    unverified: '待核实',
  }
  const enMap = {
    verified: 'Verified',
    disputed: 'Disputed',
    unverified: 'Unverified',
  }
  return (isEn ? enMap : zhMap)[status] || (isEn ? 'Unverified' : '待核实')
}

function tplTierLabel(tier, isEn) {
  const zhMap = {
    'guideline-label': '指南/说明书',
    'rct-systematic-review': 'RCT/系统综述',
    'cohort-rwe': '队列/真实世界',
    'preclinical-case': '临床前/个案',
    preprint: '预印本',
  }
  const enMap = {
    'guideline-label': 'Guideline/Label',
    'rct-systematic-review': 'RCT/Meta',
    'cohort-rwe': 'Cohort/RWE',
    'preclinical-case': 'Preclinical/Case',
    preprint: 'Preprint',
  }
  return (isEn ? enMap : zhMap)[tier] || ''
}

function tplPopLabel(pop, isEn) {
  const zhMap = {
    exact: '人群/口径匹配',
    'subgroup-extrapolation': '跨亚组外推',
    'species-extrapolation': '跨物种外推',
    unverified: '适用性未验证',
  }
  const enMap = {
    exact: 'Exact match',
    'subgroup-extrapolation': 'Subgroup extrapolation',
    'species-extrapolation': 'Species extrapolation',
    unverified: 'Applicability unverified',
  }
  return (isEn ? enMap : zhMap)[pop] || ''
}

function tplSanitizeSettleBy(text, latestBoard) {
  const s = String(text || '').trim()
  if (!s) return ''
  if (TPL_DEFAULT_SETTLE_PLACEHOLDERS.has(s)) return ''
  if (latestBoard?.nextQuestion && s === String(latestBoard.nextQuestion).trim()) return ''
  if (latestBoard?.coreContradiction && s === String(latestBoard.coreContradiction).trim()) return ''
  return s
}

export const SCIENTIFIC_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'rebuttal-stress-test',
    defaultQuestionType: 'execute',
    openingMode: 'blind-audit',
    suppressCoAuthors: true,
    lockSuppressCoAuthors: false,
    recommendedSources: Object.freeze(['PubMed', 'OpenAlex', 'arXiv', 'bioRxiv']),
    worksheetSuffix: 'rebuttal-matrix',
    zh: Object.freeze({
      name: '论文返修与投稿前检查',
      shortName: '论文返修',
      summary: '逐条对照意见和原稿，起草回复、替换句和限期核查计划。',
      worksheetTitle: '逐条抗辩策略与最小补实验矩阵',
      exportLabel: '导出返修矩阵 (.md)',
      exportShortLabel: '导出返修矩阵',
      starterPrompt: '请使用科研模板 rebuttal-stress-test（论文返修博弈与投稿前庭审）。我将提供手稿核心章节/审稿意见与时间样本约束，请先用内置 4 席职能排雷阵容并在确认后以 blind-audit 首轮并发盲扫：\n【待补充材料：粘贴审稿意见 / 手稿核心结论 / 补实验时间与资源约束】',
      auditGuidance: '职能审计轨（论文返修与投稿前庭审）：严格引用 [DOC-...] / [REV-...] 证据锚点；返修任务须映射真实审稿意见，投稿前模拟审查须明确标注“模拟质疑”且不得虚构 Reviewer 编号；不得编造实验数据或文献。',
      speakers: Object.freeze([
        Object.freeze({
          id: 'strict-method-reviewer',
          name: '方法学与因果设计审稿人',
          introduction: '专审研究设计、对照完整性、因果链条跳步与外部效度边界',
          stance: '先核查因果主张是否超出实验设计与对照所能支撑的边界',
          dossier: '核查清单（互斥边界：不重复统计 p 值细节）：\n1) 阳性/阴性对照与盲法/随机化是否缺失；\n2) 主结论是否存在未排除的替代因果解释；\n3) 结论外推到更大人群/体系时是否缺外部效度边界。\n必须产出：受影响的结论锚点、致命缺陷说明与成立前提。',
        }),
        Object.freeze({
          id: 'stats-artifact-skeptic',
          name: '统计与伪影质控挑刺官',
          introduction: '专审统计口径、检验功效、多重比较、数据泄漏与批次/仪器伪影',
          stance: '优先检验显著结论在替换分析口径或去除伪影后是否依然稳健',
          dossier: '核查清单（互斥边界：聚焦数据与统计稳健性）：\n1) 样本量功效、多重假设校正、异常值剔除与数据泄漏风险；\n2) 批次效应、基线漂移或测量伪影是否能解释观测效应；\n3) 明确判断哪些质疑仅靠现有数据重分析即可解决，无需补做湿实验。',
        }),
        Object.freeze({
          id: 'minimal-rebuttal-strategist',
          name: '既有证据抗辩与最小补实验官',
          introduction: '在真实时间与经费约束下，优先以既有证据顶回并设计最小补实验',
          stance: '能用既有正文/附录锚点或一手文献有据顶回的绝不盲目加实验',
          dossier: '核查清单：\n1) 逐条比对审稿意见与手稿既有图/表/附录锚点，识别审稿人误读或已回应点；\n2) 对无法顶回的硬伤，在用户时间/样本约束内设计最低成本的最小判决补实验；\n3) 区分“零补实验顶回 / 既有数据重分析 / 必补最小实验”三档路径。',
        }),
        Object.freeze({
          id: 'editor-scope-auditor',
          name: '冲突裁决与主张边界审计官',
          introduction: '从期刊编辑视角裁决冲突审稿要求，锁定安全降调与改写边界',
          stance: '面对互相打架的审稿要求，用清晰主张边界换取审稿闭环',
          dossier: '核查清单：\n1) 识别不同审稿人之间互相冲突或超出本文范围（out of scope）的要求；\n2) 给出采纳或礼貌拒绝某项要求的编辑层面依据；\n3) 当补实验不可行时，给出不伤核心贡献的安全降调措辞与局限性声明边界。',
        }),
      ]),
    }),
    en: Object.freeze({
      name: 'Rebuttal & Pre-Submission Stress-Test',
      shortName: 'Rebuttal',
      summary: 'Audit major-revision reviewer comments or pre-submission manuscripts via blind-audit, then converge on minimal rebuttal actions.',
      worksheetTitle: 'Rebuttal Strategy & Minimal-Experiment Matrix',
      exportLabel: 'Export rebuttal matrix (.md)',
      exportShortLabel: 'Rebuttal matrix',
      starterPrompt: 'Use scientific template rebuttal-stress-test (Rebuttal & Pre-Submission Stress-Test). I will provide manuscript excerpts, reviewer comments, and time/resource constraints. Please propose the built-in 4-seat functional audit panel and start Round 1 with blind-audit after confirmation:\n[Paste reviewer comments / core claims / time & sample constraints here]',
      auditGuidance: 'Functional audit track (Rebuttal & Pre-Submission): cite [DOC-...] / [REV-...] anchors strictly; map real reviewer comments verbatim when provided, label pre-submission critiques as simulated without inventing reviewer IDs, and never fabricate data or citations.',
      speakers: Object.freeze([
        Object.freeze({
          id: 'strict-method-reviewer',
          name: 'Methodology & Causal Design Reviewer',
          introduction: 'Audits experimental controls, causal leaps, and external validity boundaries',
          stance: 'Check whether causal claims exceed what the study design and controls actually support',
          dossier: 'Audit scope (non-overlapping with p-value audits):\n1) Missing positive/negative controls, blinding, or randomization;\n2) Unexcluded alternative causal explanations;\n3) Over-extrapolation beyond tested cohorts or systems.\nRequired output: affected claim anchors, structural flaws, and validity conditions.',
        }),
        Object.freeze({
          id: 'stats-artifact-skeptic',
          name: 'Statistical & Artifact Auditor',
          introduction: 'Audits power, multiplicity, leakage, batch/instrument artifacts, and reanalysis robustness',
          stance: 'Test whether key effects survive alternative pipelines and artifact checks',
          dossier: 'Audit scope (data & statistical robustness):\n1) Power, multiple testing, outlier handling, and data leakage;\n2) Batch effects, baseline drift, or measurement artifacts;\n3) Explicitly separate issues solvable by reanalyzing existing data from those requiring new experiments.',
        }),
        Object.freeze({
          id: 'minimal-rebuttal-strategist',
          name: 'Minimal-Rebuttal Strategist',
          introduction: 'Prioritizes evidence-backed pushback from existing data and designs minimal experiments under constraints',
          stance: 'Push back with anchored manuscript/literature evidence before adding costly experiments',
          dossier: 'Audit scope:\n1) Cross-check reviewer claims against existing manuscript/supplement anchors to spot misreadings;\n2) Design the smallest decisive experiment within user time/sample limits for genuine gaps;\n3) Separate evidence-backed pushback, existing-data reanalysis, and mandatory minimal experiments.',
        }),
        Object.freeze({
          id: 'editor-scope-auditor',
          name: 'Editor Scope & Conflict Arbiter',
          introduction: 'Arbitrates conflicting reviewer demands and defines safe scope calibration',
          stance: 'Resolve conflicting demands with explicit claim boundaries and editorial rationale',
          dossier: 'Audit scope:\n1) Identify conflicting or out-of-scope reviewer requests;\n2) Provide editorial rationale to accept or decline specific requests;\n3) Define safe claim-calibration wording and limitation boundaries when new experiments are infeasible.',
        }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'anomaly-triage',
    defaultQuestionType: 'explore',
    openingMode: 'blind-audit',
    suppressCoAuthors: true,
    lockSuppressCoAuthors: false,
    recommendedSources: Object.freeze(['PubMed', 'OpenAlex', 'EuropePMC', 'arXiv']),
    worksheetSuffix: 'hypothesis-triage',
    zh: Object.freeze({
      name: '科研异常排查',
      shortName: '异常排障',
      summary: '比较可能的解释，在预算内判断是否值得复测，何时停止归因。',
      worksheetTitle: '竞争性假设与排查优先级表',
      exportLabel: '导出假设排查表 (.md)',
      exportShortLabel: '导出假设排查表',
      starterPrompt: '请使用科研模板 anomaly-triage（科研异常排障与判决实验设计）。我将提供异常实验现象、数据片段与已有对照条件，请先用内置 4 席排障阵容并在确认后以 blind-audit 首轮并发盲扫：\n【待补充材料：异常现象描述 / 原始数据或统计摘要 / 已有对照与排查约束】',
      auditGuidance: '职能审计轨（科研异常排障与判决实验）：优先区分仪器/样本伪影、统计管线敏感性与真实替代机制；提出判决实验时必须明确不同假设下的差异化观测预期与证伪条件；无依据时严禁编造精确耗时或概率数字。',
      speakers: Object.freeze([
        Object.freeze({
          id: 'artifact-qc-detective',
          name: '实验伪影与样本质控侦探',
          introduction: '专查样本污染、试剂批次、仪器定标与数据前处理环节的技术伪影',
          stance: '在宣称新机制前，先用最低成本排除样本与仪器伪影',
          dossier: '核查清单：\n1) 样本混杂、降解、污染、批次切换与仪器校准漂移；\n2) 前处理脚本、单位换算、缺失值编码与阈值截断错误；\n3) 给出不重做整套实验即可核查的原始日志/QC 指标。',
        }),
        Object.freeze({
          id: 'stats-sensitivity-auditor',
          name: '统计敏感性与分析管线审计官',
          introduction: '专查归一化、离群点、模型设定与替代分析路径对结论的敏感性',
          stance: '检查异常信号是否仅在单一分析口径或少数极端样本下出现',
          dossier: '核查清单：\n1) 检验离群样本、归一化方式、协变量调整与分组切分敏感性；\n2) 排查辛普森悖论、回归均值与多重比较假阳性；\n3) 给出 1–2 个可立即执行的稳健性重算方案。',
        }),
        Object.freeze({
          id: 'alt-mechanism-hunter',
          name: '替代机制与隐性混杂猎手',
          introduction: '专查能解释同一异常结果的竞争生物学/物理机制与未测混杂变量',
          stance: '提出至少一个与主假设同样能解释现有数据的竞争机制',
          dossier: '核查清单：\n1) 挖掘反馈环、补偿通路、亚群异质性或边界条件变化；\n2) 明确竞争机制对既有数据的解释力及尚未解释的残差；\n3) 标出哪些既有文献冲突支持替代解释。',
        }),
        Object.freeze({
          id: 'crucial-exp-designer',
          name: '基线对照与最小判决实验设计师',
          introduction: '首轮核查基线对照与零成本复查，次轮设计区分竞争假说的最小判决实验',
          stance: '每个判决实验必须能同时给出“支持 A 且排除 B”的清晰分支判据',
          dossier: '核查清单：\n1) 首轮盲扫先独立审查阳性/阴性对照完整性、基线漂移与半天内可完成的零成本复核；\n2) 第 2 轮起汇总各方竞争假设，设计最小判决实验，写清不同假设的差异化预测与明确中止条件（Go/No-Go）。',
        }),
      ]),
    }),
    en: Object.freeze({
      name: 'Anomaly Triage & Crucial Experiment',
      shortName: 'Anomaly Triage',
      summary: 'Triage negative or unexpected results by separating artifacts, statistical sensitivity, and competing mechanisms into decisive tests.',
      worksheetTitle: 'Competing Hypotheses & Triage Matrix',
      exportLabel: 'Export triage matrix (.md)',
      exportShortLabel: 'Triage matrix',
      starterPrompt: 'Use scientific template anomaly-triage (Anomaly Triage & Crucial Experiment). I will provide the anomalous observation, data excerpts, and existing controls. Please propose the built-in 4-seat triage panel and start Round 1 with blind-audit after confirmation:\n[Paste anomaly description / raw data summary / controls & resource constraints here]',
      auditGuidance: 'Functional audit track (Anomaly Triage): separate sample/instrument artifacts, analytical sensitivity, and competing mechanisms; any proposed crucial experiment must specify divergent predictions and falsification criteria; never fabricate cost or probability numbers.',
      speakers: Object.freeze([
        Object.freeze({
          id: 'artifact-qc-detective',
          name: 'Artifact & Sample QC Detective',
          introduction: 'Audits sample contamination, reagent batches, calibration drift, and preprocessing bugs',
          stance: 'Rule out technical and sample artifacts at minimal cost before claiming new mechanisms',
          dossier: 'Audit scope:\n1) Sample degradation, contamination, batch shifts, and calibration drift;\n2) Preprocessing scripts, unit conversions, missing-value codes, and thresholding;\n3) Low-cost raw log or QC checks before repeating full experiments.',
        }),
        Object.freeze({
          id: 'stats-sensitivity-auditor',
          name: 'Statistical & Pipeline Sensitivity Auditor',
          introduction: 'Audits normalization, outliers, model specification, and multiverse analytical sensitivity',
          stance: 'Test whether the anomaly survives alternative analytical specifications',
          dossier: 'Audit scope:\n1) Outlier leverage, normalization, covariate adjustment, and stratification;\n2) Simpson paradox, regression to the mean, and multiple-testing false positives;\n3) Concrete robustness re-analyses executable on existing data.',
        }),
        Object.freeze({
          id: 'alt-mechanism-hunter',
          name: 'Alternative Mechanism & Confounder Hunter',
          introduction: 'Surfaces competing mechanistic explanations and unmeasured confounders',
          stance: 'Articulate at least one rival mechanism equally consistent with current observations',
          dossier: 'Audit scope:\n1) Feedback loops, compensatory pathways, subgroup heterogeneity, or regime shifts;\n2) Explanatory fit and unexplained residuals of each rival hypothesis;\n3) Conflicting literature conditions supporting alternative mechanisms.',
        }),
        Object.freeze({
          id: 'crucial-exp-designer',
          name: 'Baseline Control & Crucial Experiment Designer',
          introduction: 'Audits baseline controls in Round 1 and designs decisive discriminating experiments in Round 2+',
          stance: 'Every crucial experiment must yield divergent predictions that falsify at least one hypothesis',
          dossier: 'Audit scope:\n1) In Round 1 blind-audit, check positive/negative controls, baseline drift, and half-day zero-cost checks;\n2) From Round 2 onward, synthesize rival hypotheses into a minimal discriminating experiment with explicit stop conditions.',
        }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'target-go-nogo',
    defaultQuestionType: 'execute',
    openingMode: 'blind-audit',
    suppressCoAuthors: true,
    lockSuppressCoAuthors: true,
    recommendedSources: Object.freeze(['OpenTargets', 'ChEMBL', 'PubMed', 'ClinicalTrials.gov', 'UniProt']),
    worksheetSuffix: 'target-go-nogo',
    zh: Object.freeze({
      name: '药物靶点立项判断',
      shortName: '靶点立项',
      summary: '分开核对内部材料与公开证据，标出推进条件和仍需解决的风险。',
      worksheetTitle: '药物靶点 Go/No-Go 证据矩阵与关键反例清单',
      exportLabel: '导出靶点决策矩阵 (.md)',
      exportShortLabel: '导出靶点矩阵',
      starterPrompt: '请使用科研模板 target-go-nogo（药物靶点 Go/No-Go 投决庭审）。请基于公开证据（OpenTargets / ChEMBL / PubMed / ClinicalTrials.gov）用内置 4 席对抗审计阵容，在确认阵容后以 blind-audit 首轮并发盲扫：\n【待补充信息：靶点基因/蛋白名、目标适应证、拟定干预方向（激动/抑制/降解）与当前阶段】',
      auditGuidance: '生命科学靶点 Go/No-Go 商业审计轨：必须绑定具体靶点、适应证与干预方向；优先核验 OpenTargets / ChEMBL / PubMed / ClinicalTrials.gov 公开一手记录（无专用工具时退化为限定官方源检索）；每条核实依据必须标注 evidenceTier 与 populationMatch，严禁将临床前/动物模型包装为人类临床证据；关键证据不足或反例未解时必须输出 Hold（暂缓）及解除条件；禁止虚构专家联合署名。',
      speakers: Object.freeze([
        Object.freeze({
          id: 'human-genetics-auditor',
          name: '人类遗传学因果验证官',
          introduction: '基于 OpenTargets、GWAS、LOF 与孟德尔随机化核查人类因果证据与人群边界',
          stance: '无人类遗传学或人体因果锚点时，绝不高估靶点与适应证的因果确定性',
          dossier: '核查清单（公开源：OpenTargets / PubMed / ClinVar / gnomAD）：\n1) 靶点基因在目标适应证的人类遗传学关联、方向一致性（LOF/GOF 与拟定药理方向是否吻合）；\n2) 因果基因定位风险（邻近基因连锁不平衡）与人群/亚组适用性；\n3) 明确区分大规模人类遗传学队列（cohort-rwe）与体外关联。',
        }),
        Object.freeze({
          id: 'druggability-tox-auditor',
          name: '成药性与脱靶毒理审计官',
          introduction: '基于 ChEMBL 与公开毒理资料审计成药可行性、选择性与在靶/脱靶安全窗',
          stance: '高生物相关性若缺乏可成药口袋或安全治疗窗，仍应果断亮红灯',
          dossier: '核查清单（公开源：ChEMBL / OpenTargets / PubMed）：\n1) 小分子/抗体/核酸等模态的可成药性、已知工具分子活性与选择性谱；\n2) 正常组织表达分布与人源 LOF 表型提示的在靶毒性（on-target toxicity）；\n3) 同家族脱靶风险与安全窗边界（体外活性按 preclinical-case 标注）。',
        }),
        Object.freeze({
          id: 'species-translation-skeptic',
          name: '动物模型与物种外推挑刺官',
          introduction: '专查临床前细胞/动物模型与人类病理的物种差异及生物标志物转化断层',
          stance: '凡以小鼠或细胞表型外推人类临床疗效，必须标红物种差异与转化缺口',
          dossier: '核查清单（公开源：PubMed / OpenTargets）：\n1) 靶点在模式动物与人类的同源性、表达谱及免疫/代谢通路差异；\n2) 临床前药效终点与人类临床终点之间的生物标志物桥接是否成立；\n3) 强制拦截“真 PMID 洗白跨物种外推”（preclinical-case + species-extrapolation）。',
        }),
        Object.freeze({
          id: 'clinical-failure-autopsy',
          name: '同通路失败临床尸检官',
          introduction: '基于 ClinicalTrials.gov 与 PubMed 复盘同靶点/同通路终止或阴性临床试验',
          stance: '不解释清楚前人为什么死在 II/III 期，就没有理由批准新立项 Go',
          dossier: '核查清单（公开源：ClinicalTrials.gov / PubMed / OpenFDA）：\n1) 检索同靶点或上下游同通路已终止、暂停或未达主要终点的临床试验（NCT 编号）；\n2) 拆解失败主因：假说失效（生物学无效）、暴露不足/PK 失败、毒性受限还是人群未分层；\n3) 给出本项目相比既往失败管线的硬性差异化门槛与 No-Go/Hold 触发线。',
        }),
      ]),
    }),
    en: Object.freeze({
      name: 'Drug Target Go/No-Go Diligence',
      shortName: 'Target Go/No-Go',
      summary: 'Public-evidence 4-seat target diligence (OpenTargets/ChEMBL/PubMed/ClinicalTrials.gov) with fictional co-author attribution disabled.',
      worksheetTitle: 'Drug Target Go/No-Go Evidence & Counter-Evidence Matrix',
      exportLabel: 'Export target matrix (.md)',
      exportShortLabel: 'Target matrix',
      starterPrompt: 'Use scientific template target-go-nogo (Drug Target Go/No-Go Diligence). Please run the built-in 4-seat adversarial diligence panel grounded in OpenTargets / ChEMBL / PubMed / ClinicalTrials.gov, starting Round 1 with blind-audit after confirmation:\n[Provide target gene/protein, indication, modality/direction, and stage here]',
      auditGuidance: 'Life-science target Go/No-Go track: bind every judgment to target, indication, and pharmacological direction; prioritize public records from OpenTargets / ChEMBL / PubMed / ClinicalTrials.gov (falling back to official-domain web/paper search when dedicated tools are absent); tag evidenceTier and populationMatch on every check; output Hold when pivotal evidence is missing or counter-evidence is unresolved; never fabricate co-author attribution.',
      speakers: Object.freeze([
        Object.freeze({
          id: 'human-genetics-auditor',
          name: 'Human Genetics Causality Auditor',
          introduction: 'Audits human causal genetics via OpenTargets, GWAS, LOF, and Mendelian randomization',
          stance: 'Do not overstate causal confidence without human genetic or clinical anchors',
          dossier: 'Audit scope (OpenTargets / PubMed / ClinVar / gnomAD):\n1) Directionality alignment between human LOF/GOF genetics and intended modulation;\n2) Locus-to-gene ambiguity and population/subgroup specificity;\n3) Distinguish human cohort genetics (cohort-rwe) from in-vitro associations.',
        }),
        Object.freeze({
          id: 'druggability-tox-auditor',
          name: 'Druggability & Toxicology Auditor',
          introduction: 'Audits tractability, selectivity, and on-target/off-target safety margins via ChEMBL',
          stance: 'Strong biology without tractability or a safety window still warrants No-Go or Hold',
          dossier: 'Audit scope (ChEMBL / OpenTargets / PubMed):\n1) Modality feasibility, tool-compound potency, and selectivity profiles;\n2) Normal-tissue expression and human LOF safety liabilities (on-target tox);\n3) Paralog off-target liabilities (tag in-vitro potency as preclinical-case).',
        }),
        Object.freeze({
          id: 'species-translation-skeptic',
          name: 'Species Translation Skeptic',
          introduction: 'Audits animal-to-human translation gaps and biomarker bridge validity',
          stance: 'Flag every mouse or cell-line extrapolation as species-extrapolation unless bridged in humans',
          dossier: 'Audit scope (PubMed / OpenTargets):\n1) Species divergence in target homology, expression, and pathway wiring;\n2) Translational biomarker bridge between preclinical and clinical endpoints;\n3) Block real-PMID preclinical evidence from masquerading as clinical proof.',
        }),
        Object.freeze({
          id: 'clinical-failure-autopsy',
          name: 'Clinical Failure Autopsy Auditor',
          introduction: 'Autopsies terminated or negative same-target/pathway trials on ClinicalTrials.gov and PubMed',
          stance: 'No Go decision without explaining why prior Phase II/III trials failed',
          dossier: 'Audit scope (ClinicalTrials.gov / PubMed / OpenFDA):\n1) Identify terminated, withdrawn, or negative same-target/pathway NCT trials;\n2) Separate biology failure, PK/exposure failure, toxicity, and patient-selection errors;\n3) Define hard differentiation gates and Hold/No-Go stop conditions.',
        }),
      ]),
    }),
  }),
])

export function normalizeTemplateId(value) {
  if (typeof value !== 'string') return ''
  const raw = value.trim().toLowerCase().replace(/[_\s]+/gu, '-')
  if (!raw) return ''
  if (SCIENTIFIC_TEMPLATE_IDS.includes(raw)) return raw
  return ''
}

export function getScientificTemplate(templateId) {
  const id = normalizeTemplateId(templateId)
  if (!id) return null
  return SCIENTIFIC_TEMPLATES.find(item => item.id === id) || null
}

export function resolveTemplateSpeakers(templateId, language = 'zh') {
  const tpl = getScientificTemplate(templateId)
  if (!tpl) return []
  const pack = tplIsEnglish(language) ? tpl.en : tpl.zh
  return pack.speakers.map(sp => ({
    id: sp.id,
    name: sp.name,
    introduction: sp.introduction,
    stance: sp.stance,
    dossier: sp.dossier,
  }))
}

export function listScientificTemplates(language = 'zh') {
  const isEn = tplIsEnglish(language)
  return SCIENTIFIC_TEMPLATES.map((tpl) => {
    const pack = isEn ? tpl.en : tpl.zh
    return {
      id: tpl.id,
      name: pack.name,
      shortName: pack.shortName,
      summary: pack.summary,
      defaultQuestionType: tpl.defaultQuestionType,
      openingMode: tpl.openingMode,
      suppressCoAuthors: tpl.suppressCoAuthors,
      lockSuppressCoAuthors: tpl.lockSuppressCoAuthors,
      recommendedSources: [...tpl.recommendedSources],
      worksheetTitle: pack.worksheetTitle,
      speakers: pack.speakers.map(sp => ({
        id: sp.id,
        name: sp.name,
        introduction: sp.introduction,
        stance: sp.stance,
        dossier: sp.dossier,
      })),
    }
  })
}

// Restore a missing template only for a complete built-in blind panel. A
// partial ID match or freely assembled discussion must stay unclassified.
export function templateFromPanel(round) {
  if (round?.mode !== 'blind-audit') return ''
  const seats = round.speakers ?? round.panel ?? round.statements
  if (!Array.isArray(seats) || seats.length !== 4) return ''
  const ids = new Set(seats.map(s => s?.id))
  if (ids.size !== 4) return ''
  const matches = SCIENTIFIC_TEMPLATES.filter(t => t.zh.speakers.length === 4 &&
    t.zh.speakers.every(s => ids.has(s.id)))
  return matches.length === 1 ? matches[0].id : ''
}

export function resolveEffectiveTemplateId(projection, report = null) {
  const fromReport = normalizeTemplateId(report?.templateId)
  if (fromReport) return fromReport
  const fromProjReport = normalizeTemplateId(projection?.report?.templateId)
  if (fromProjReport) return fromProjReport
  const fromTop = normalizeTemplateId(projection?.templateId)
  if (fromTop) return fromTop
  const rounds = Array.isArray(projection?.rounds) ? projection.rounds : []
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    const rid = normalizeTemplateId(rounds[i]?.templateId)
    if (rid) return rid
  }
  return templateFromPanel(rounds[0])
}

export function resolveSuppressCoAuthors(projection, report = null) {
  const templateId = resolveEffectiveTemplateId(projection, report)
  const tpl = getScientificTemplate(templateId)
  if (tpl?.lockSuppressCoAuthors) return true
  if (typeof report?.suppressCoAuthors === 'boolean') return report.suppressCoAuthors
  if (typeof projection?.report?.suppressCoAuthors === 'boolean') return projection.report.suppressCoAuthors
  if (tpl) return Boolean(tpl.suppressCoAuthors)
  return false
}

export function hasEvidenceExtrapolationWarning(ev) {
  if (!ev || typeof ev !== 'object') return false
  return ev.populationMatch === 'species-extrapolation'
    || ev.populationMatch === 'subgroup-extrapolation'
    || ev.populationMatch === 'unverified'
    || ev.evidenceTier === 'preclinical-case'
}

export function formatEvidenceQualification(ev, isEnglish = false) {
  if (!ev || typeof ev !== 'object') return ''
  const parts = []
  if (/离线方法学判断|逻辑推演/u.test(ev.note || '')) return ''
  if (/^anchor:(?:REV|PLAN|LOG)-/iu.test(ev.source || '') && !ev.decisionDomain) return ''
  const tier = tplTierLabel(ev.evidenceTier, isEnglish)
  const pop = tplPopLabel(ev.populationMatch === 'exact' && (ev.status !== 'verified' || materialCheck(ev) || onlyAbstract(ev) || registryOnly(ev))
    ? 'unverified' : ev.populationMatch, isEnglish)
  if (tier) parts.push(tier)
  if (pop) parts.push(pop)
  if (parts.length === 0) return ''
  const warn = hasEvidenceExtrapolationWarning(ev) || pop === tplPopLabel('unverified', isEnglish)
  const joined = parts.join(' · ')
  return warn ? (isEnglish ? `⚠ ${joined}` : `⚠ ${joined}`) : joined
}

export function hasTemplateWorksheetData(projection, report = null) {
  const templateId = resolveEffectiveTemplateId(projection, report)
  if (!getScientificTemplate(templateId)) return false
  const ledger = tplCollectLedger(projection)
  if (ledger.cruxes.filter(c => c?.status !== 'dropped').length > 0) return true
  if (ledger.evidence.length > 0) return true
  if (tplCollectEvidencePack(projection).length > 0) return true
  const sections = report?.sections || projection?.report?.sections
  if (sections && typeof sections === 'object') {
    return Object.values(sections).some(arr => Array.isArray(arr) && arr.length > 0)
  }
  return false
}

// A public worksheet must not expose local file locations. Internal mode is explicit.
function tplShareText(value, internal) {
  if (internal || !value) return value
  return String(value).split('\n').map(line => line
    .replace(/(?:file:\/\/\/|(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|~\/|(?<![\w./-])\/(?:Users|private|home|tmp|mnt|Volumes|var|opt|root|data|mock)\/)[^|，。；）)\]\n]*/gu, '[local file]')
  ).join('\n')
}

function tplSource(source, internal) {
  const value = String(source || '').trim()
  if (!internal && /^(?:\/|~\/|[A-Za-z]:[\\/]|\\\\|file:)/iu.test(value)) return ''
  return tplShareText(value, internal).replace(/^anchor:([A-Z0-9_.-]+)$/iu, '[$1]')
}

// Shared by the desktop report, worksheet, and the writer. Reuse the edited,
// versioned sections as the only source of decisions and copy-ready text.
export function scenarioBrief(id, en = false) {
  const row = {
    'rebuttal-stress-test': [
      ['审稿原话与稿件原句', '截止日、能核查什么、不能补什么', '可直接使用的回复与正文', '先写当前事实允许直接复制的回复和正文替换句，再写核对项、负责人、截止日和查不清时的退路。不要预先声称已修改、已核实或已完成。日期不重叠也要核对先后，单列逆序、重叠、部分缺失和全未知的处理。'],
      ['Reviewer comment and manuscript text', 'Deadline and available checks', 'Reply and replacement wording', 'Separate a paste-ready reply and manuscript replacement from checks, owners, deadlines and the fallback. Never imply unperformed edits or checks are complete. Check time order separately from overlap. Cover reversed, overlapping and missing dates.'],
    ],
    'anomaly-triage': [
      ['异常幅度、同期变化与基线', '剩余读数或预算，哪些对照也计入', '现在是否值得复测', '先决定是否消耗预算，逐项计算对照成本。比较竞争解释，列出不同结果和无法区分的结果，写明可比基线、排除边界与停止条件。未被采纳的备选与有人支持的异议分列，后者须指明发言者。'],
      ['Observed change, baseline and simultaneous changes', 'Budget including controls', 'Is another measurement worthwhile?', 'Decide whether to spend the budget, counting every control. Compare rivals, expected outcomes, ambiguous outcomes, prerequisites and stopping rules.'],
    ],
    'target-go-nogo': [
      ['候选、目标人群、方向和现有证据', '本次决策阶段、未解决的反例与风险', '立项判断与解除条件', '区分项目材料、公开依据和缺口。未核实的正向判断要写成待回答的问题，不能把资料缺失写成已有结果。按人群匹配、因果方向、安全性逐项说明风险与解除条件。只补齐一项时重新检查其余条件。缺失不等于否定证据。暂缓属于模板核查建议，不代表用户做出了决定。'],
      ['Candidate, population, direction and evidence', 'Decision stage, counterevidence and remaining risks', 'Decision and release criteria', 'Separate project material, public support and gaps. Check population, causal direction and safety separately, including partial resolution. Missing evidence is not proof of harm.'],
    ],
  }[id]
  if (!row) return null
  const [material, limit, title, guidance] = row[en ? 1 : 0]
  return { material, limit, title, guidance }
}

export function scenarioPrompt(id, draft = {}, en = false) {
  const brief = scenarioBrief(id, en)
  if (!brief) return ''
  const unknown = en ? 'Unknown' : '未知'
  const suppliedOnly = draft.search !== true
  return [
    en ? 'Use the four built-in seats for ' + id + '. Confirm with me before the independent first round.' :
      '使用科研场景 ' + id + '，请先让我确认四个内置席位，再开始首轮独立审阅。',
    suppliedOnly ? (en ? 'Use only the supplied material. No external search.' : '仅使用所给材料，不调用外部检索。') :
      (en ? 'Allow public searches. Never search with private excerpts.' : '可检索公开资料。不得把私有原文作为检索词。'),
    brief.material + ' · ' + (draft.material?.trim() || unknown),
    brief.limit + ' · ' + (draft.limit?.trim() || unknown),
    brief.guidance,
  ].join('\n')
}

// A registry identifier can confirm the study record. A pivotal outcome needs
// its own directly checked source and population, even for a completed study.
function registryOnly(ev) {
  const src = String(ev?.source || '').trim()
  return /(?:\bNCT\d{8}\b|\bclinicaltrials\.gov\b)/iu.test(src) &&
    !/(?:\b10\.\d{4,9}\/\S+|\bPMID\s*:?\s*\d{5,})/iu.test(src)
}

function tplPublicRecord(ev) {
  const src = String(ev?.source || '').trim()
  // An attachment is still local evidence even when it quotes a DOI.
  return !/^(?:anchor:|file:|\/|[A-Z]:[\\/]|内部|私有|材料|\[)/iu.test(src) &&
    /(?:https?:\/\/[^/\s]+\/\S+|\b10\.\d{4,9}\/\S+|\bPMID\s*:?\s*\d{5,}|\bNCT\d{8}\b)/iu.test(src)
}

export function materialCheck(ev) {
  return /^(?:anchor:|\[[a-z\d._-]+\]$|file:|\/|[A-Z]:[\\/]|~\/|内部|私有|所给材料)/iu.test(String(ev?.source || '').trim())
}

export function onlyAbstract(ev) {
  return /(?:仅(?:见|据|有|获取|核对|提取).{0,5}摘要|正文未(?:完整)?提取|未(?:能)?(?:获取|取得|核对).{0,4}全文|abstract only|snippet only)/iu.test(ev?.note || '')
}

export function revisionLabel(item, en = false) {
  if (item?.userWording) return en ? 'User wording · references show context only' : '用户指定措辞 · 引用仅供追溯'
  return item?.revised ? (en ? 'Revised after review' : '审阅后修订') : ''
}

export function evidenceLabel(ev, en = false) {
  if (ev.status === 'verified' && registryOnly(ev)) return en ? 'Registry record only' : '仅核对注册记录'
  if (ev.status === 'verified' && onlyAbstract(ev)) return en ? 'Abstract only' : '仅核对摘要'
  if (ev.status === 'verified' && materialCheck(ev)) return en ? 'Checked against supplied material' : '仅核对材料'
  return tplFactStatusLabel(ev.status, en)
}

export function targetGate(ledger = {}) {
  const evidence = ledger.evidence || []
  const critical = evidence.filter(e => e.decisionCritical !== false)
  const gaps = critical.filter(e => e.status !== 'verified' || !tplPublicRecord(e) || registryOnly(e) || onlyAbstract(e) ||
    e.populationMatch !== 'exact' || !['rct-systematic-review', 'guideline-label', 'cohort-rwe'].includes(e.evidenceTier))
  const unresolved = (ledger.cruxes || []).some(c => !['settled','dropped'].includes(c.status))
  const missing = ['population','direction','safety'].filter(domain =>
    !critical.some(e => e.decisionDomain === domain && !gaps.includes(e)))
  const hold = missing.length > 0 || Boolean(gaps.length) || unresolved || evidence.some(e => e.status === 'disputed')
  return { hold, gaps, critical, missing }
}

export function scenarioDecision(projection, report, en = false) {
  const id = resolveEffectiveTemplateId(projection, report)
  const brief = scenarioBrief(id, en)
  if (!brief) return null
  const sections = report?.sections || {}
  const hold = id === 'target-go-nogo' && targetGate(tplCollectLedger(projection)).hold
  const decision = (sections.recommendation?.[0]?.text || sections.agreements?.[0]?.text || '').trim()
  const text = hold ? (en ? 'Template check · Hold. Review outstanding evidence before advancing.' : '模板核查建议暂缓推进。关键依据或争议尚未解决，补齐单项后仍需逐项复查。') :
    decision || (en ? 'No decision recorded yet.' : '尚未记录明确判断。')
  const first = sections.recommendation?.[0] || sections.agreements?.[0]
  const origin = !hold && revisionLabel(first,en)
  return { title: brief.title, text:origin ? origin + ' · ' + text : text }
}

function tplReference(ref, speakers, evidence, cruxes, en) {
  const sp = /^r(\d+)-(.+)$/u.exec(ref)
  if (sp && speakers.has(sp[2])) return (en ? 'Round ' + sp[1] : '第' + sp[1] + '轮') + ' · ' + speakers.get(sp[2])
  if (ref === 'user') return en ? 'Your input' : '你的补充'
  const record = evidence.get(tplNormalizeCheckId(ref.replace(/^check:/u,'')))
  if (record) return record.tag
  const index = cruxes.findIndex(c => ref === 'crux:' + c.id)
  return index >= 0 ? (en ? 'Issue ' : '问题 ') + (index+1) + ' · ' + tplCleanCell(cruxes[index].question, 68) : (en ? 'Unresolved reference' : '引用待核对')
}

export function buildTemplateWorksheetMarkdown(projection, templateIdInput = '', isEnglish = false, { internal = false } = {}) {
  const templateId = normalizeTemplateId(templateIdInput) || resolveEffectiveTemplateId(projection, projection?.report)
  const tpl = getScientificTemplate(templateId)
  if (!tpl) return ''
  const isEn = Boolean(isEnglish)
  const pack = isEn ? tpl.en : tpl.zh
  const rounds = Array.isArray(projection?.rounds) ? projection.rounds : []
  const boards = Array.isArray(projection?.boards) ? projection.boards : []
  const latestBoard = boards.at(-1) || null
  const ledger = tplCollectLedger(projection)
  const activeCruxes = ledger.cruxes.filter(c => c && c.status !== 'dropped')
  const evidence = ledger.evidence
  const blindSpots = ledger.blindSpots
  const evidencePack = tplCollectEvidencePack(projection)
  const knownAnchors = new Set(evidencePack.map(item => item.id))
  const speakerNames = tplSpeakerNameMap(projection)
  const report = projection?.report || null

  const evByKey = new Map()
  evidence.forEach((ev, idx) => {
    const tag = `[S${idx + 1}]`
    const enriched = { ...ev, tag }
    if (ev.id) evByKey.set(tplNormalizeCheckId(ev.id), enriched)
    if (ev.key) evByKey.set(tplNormalizeCheckId(ev.key), enriched)
    if (ev.anchor) evByKey.set(ev.anchor, enriched)
  })

  const statusLine = report?.synthesisMode === 'deterministic_fallback'
    ? (report?.status === 'confirmed'
      ? (isEn ? 'Worksheet confirmed · full narrative unavailable' : '工作表已确认，完整执笔稿未生成')
      : (isEn ? 'Worksheet draft · full narrative unavailable' : '工作表草稿，完整执笔稿未生成'))
    : report?.status === 'confirmed'
    ? (isEn ? `Confirmed (Round ${report.round})` : `已定稿（第 ${report.round} 轮）`)
    : report?.status === 'draft'
      ? (isEn ? `Draft (Round ${report.round}, pending confirmation)` : `草稿（第 ${report.round} 轮，待确认）`)
      : (isEn ? `In-progress snapshot (Round ${rounds.at(-1)?.round || 0}, not finalized)` : `阶段快照（第 ${rounds.at(-1)?.round || 0} 轮，尚未定稿）`)

  const lines = [
    `# ${projection?.topic || pack.name} · ${pack.worksheetTitle}`,
    '',
    `> ${isEn ? 'Template' : '科研模板'}: ${pack.name} · ${isEn ? 'Status' : '状态'}: ${statusLine}${report?.reviewVersion ? ' · v' + report.reviewVersion : ''}`,
    `> ${isEn ? 'Audit boundary: Generated from AI functional audit seats and recorded session evidence. Not co-authored by human experts and not a substitute for primary experimental, clinical, or investment sign-off.' : '审计边界声明：本工作表由 AI 职能审计席位与本会话留痕证据整理生成，不代表真实人类专家联合署名，亦不替代一手实验、临床或投资决策签字。'}`,
    '',
  ]

  const access = projection?.gates?.retrievalDisabled ? (isEn ? 'Disabled' : '关闭')
    : projection?.gates?.retrievalDisabled === false ? (isEn ? 'Permitted' : '允许') : (isEn ? 'Not recorded' : '未记录')
  lines.push('> ' + (isEn ? 'External retrieval at export · ' : '导出时检索设置 · ') + access, '')
  const edits = Object.values(report?.sections || {}).flat().filter(i => i?.revised)
  if (edits.length) lines.push(isEn ? '> Revised items reflect editorial choices. References provide context, not endorsements.' : '> 修订内容反映审阅取舍，所引发言仅提供背景。原始立场见首轮发言与分歧表。', '')
  if (tpl.id === 'target-go-nogo') {
    const verifiedCount = evidence.filter(e => e.status === 'verified' && materialCheck(e)).length
    const publicContext = evidence.filter(e => !materialCheck(e) && tplPublicRecord(e) && (!e.decisionDomain || e.decisionCritical === false))
    const abstracts = publicContext.filter(onlyAbstract).length
    const disputedCount = evidence.filter(e => e.status === 'disputed').length
    const unverifiedCount = evidence.filter(e => e.status === 'unverified').length
    const extrapCount = evidence.filter(e => formatEvidenceQualification(e,isEn).startsWith('⚠')).length
    const openCruxCount = activeCruxes.filter(c => c.status !== 'settled').length
    // Unclassified records, including legacy projections, cannot silently clear a gate.
    const { critical, gaps, hold, missing } = targetGate(ledger)
    const gateStatus = hold
      ? (isEn ? 'Hold (Pending verification / unresolved counter-evidence)' : 'Hold（暂缓：存在未决分歧、反例或关键证据缺口）')
      : (isEn ? 'Decision-ready (Review Go/No-Go recommendation and gates below)' : '可进入 Go/No-Go 人工复核，不代表已经批准推进')
    lines.push(
      isEn ? '## 1. Decision Gate Summary' : '## 一、立项判断与证据缺口',
      '',
      `- **${isEn ? 'Template evidence check' : '模板核查建议'}**：${gateStatus}`,
      ...(hold ? [
        ...(critical.length === 0 || gaps.length ? [
          (isEn ? '- To proceed, verify pivotal claims with directly matched evidence and record tier, population and source. ' :
            '- 解除暂缓需逐项补齐与目标人群直接匹配的关键依据，标注证据等级、人群匹配及出处。') +
            gaps.map(ev => '[S' + (evidence.indexOf(ev) + 1) + ']').join(' '),
        ] : []),
        ...(disputedCount || openCruxCount ? [isEn ? '- Resolve open disagreements and disputed findings.' : '- 逐项处理未决分歧和有争议的反例。'] : []),
      ] : []),
      ...(projection?.gates?.retrievalDisabled ? [] : [`- **${isEn ? 'Suggested databases, not proof of retrieval' : '可供后续查询的数据库，未必已检索'}**：${tpl.recommendedSources.join(' / ')}`]),
      ...(missing.length ? [(isEn ? '- Not independently cleared · ' : '- 尚缺独立依据的项目 · ') +
        missing.map(k => isEn ? k : ({population:'目标人群',direction:'因果方向',safety:'安全性'})[k]).join(' / ')] : []),
      ...(hold ? [isEn ? '- Reassess population, causal direction and safety separately. A match on one does not clear the others.' : '- 人群匹配、因果方向和安全性需分别核查。只补齐其中一项，不能解除其他风险。'] : []),
      `- **${isEn ? 'Pivotal project claims with public locators' : '有公开出处且标清用途的项目关键主张'}** · ${evidence.filter(e => e.status === 'verified' && tplPublicRecord(e) && !onlyAbstract(e) && !registryOnly(e) && e.decisionDomain && e.decisionCritical !== false).length}`,
      isEn ? `- Checked against supplied materials · ${verifiedCount}. Public background · ${publicContext.length} (abstract only · ${abstracts}).`
        : `- 材料原文核对 ${verifiedCount} 条。公开背景资料 ${publicContext.length} 条，其中仅核对摘要 ${abstracts} 条。`,
      isEn ? `- Open discussion issues · ${openCruxCount}. Disputed claims · ${disputedCount}. Unverified claims · ${unverifiedCount}. Applicability warnings · ${extrapCount}.`
        : `- 尚未解决的讨论问题 ${openCruxCount} 项。核查中有争议的主张 ${disputedCount} 条，未核实主张 ${unverifiedCount} 条，适用性警示 ${extrapCount} 条。核对缺口描述不代表缺口已解除。`,
      '',
    )
  }

  const sections = report?.sections || {}
  const keys = tpl.id === 'rebuttal-stress-test'
    ? [['recommendation','可直接使用的回复与正文','Reply and replacement wording'], ['actions','限期内的最小核查','Minimum checks'], ['conditions','使用前提与查不清时的退路','Conditions and fallback'], ['risks','仍需披露的风险','Risks'], ['validation','提交前复核','Before submission']]
    : tpl.id === 'anomaly-triage'
      ? [['agreements','现在是否值得复测，依据是什么','Measurement decision'], ['mechanisms','可能的解释与反例','Competing explanations'], ['discriminators','预算、预期读数与排除边界','Budget, outcomes and limits'], ['openQuestions','停止条件与未决问题','When to stop']]
      : [['recommendation','阶段建议','Recommendation'], ['risks','反例与风险','Counterevidence'], ['conditions','逐项解除条件','Release criteria'], ['actions','优先补齐的材料','Evidence requests'], ['validation','复核要求','Review criteria']]
  const extra = Object.keys(sections).filter(k => !keys.some(([key]) => key === k) && sections[k]?.length)
  const labels = { disagreements:'未决分歧', agreements:'共识', recommendation:'建议', conditions:'适用条件', validation:'后续核查', actions:'行动', risks:'风险', mechanisms:'解释', discriminators:'区分依据', openQuestions:'待答问题' }
  for (const key of extra) keys.push([key,labels[key] || '补充',key])
  for (const [key,zh,en] of keys) {
    const items = sections[key] || []
    if (!items.length && report && !['recommendation','agreements'].includes(key)) continue
    lines.push('### ' + (isEn ? en : zh), '')
    if (!items.length) lines.push(isEn ? 'Not recorded. Confirm before use.' : '本轮未记录，使用前需确认。')
    for (const item of items) {
      const refs = [...new Set((item.refs || []).map(ref => tplReference(ref, speakerNames, evByKey, activeCruxes, isEn)))]
      if (item.userWording) {
        lines.push('**' + revisionLabel(item, isEn) + '**', '')
        if (refs.length) refs.unshift(isEn ? 'Context only, no endorsement' : '下列发言仅作背景，不代表赞同')
      }
      if (item.revised && !item.userWording) refs.unshift(revisionLabel(item,isEn))
      lines.push(item.text, '', ...(refs.length ? ['> ' + refs.join(' · '), ''] : []))
    }
    lines.push('')
  }

  const first = rounds[0]
  const seats = first?.panel?.length ? first.panel : projection?.roster || []
  if (seats.length) {
    const delivered = (first?.statements || []).filter(s => s.status === 'ok')
    const count = seats.filter(seat => delivered.some(s => s.id === seat.id)).length
    lines.push('## ' + (isEn ? 'First round responses' : '首轮发言') + ' · ' + count + '/' + seats.length, '')
    for (const seat of seats) {
      const s = first?.statements?.find(st => st.id === seat.id)
      const route = s?.model || (isEn ? 'Session model' : '会话模型')
      const content = s?.status === 'ok' ? (s.tldr || s.body || '').trim() : (s ? (isEn ? 'Failed' : '未成功发言') : (isEn ? 'No record' : '无记录'))
      lines.push('- **' + seat.name + '** · ' + (s?.status === 'ok' ? route + ' · ' : '') + tplCleanCell(content, 360))
    }
    lines.push('')
  }

  // Main matrix table per template (strictly sourced from projection data, zero fabricated columns)
  const matrixHeading = tpl.id === 'rebuttal-stress-test'
    ? (isEn ? '## 1. Rebuttal Focus & Minimal-Action Matrix' : '## 一、返修焦点与最小验证动作矩阵')
    : tpl.id === 'anomaly-triage'
      ? (isEn ? '## 1. Competing Hypotheses & Triage Matrix' : '## 一、竞争性假设与排查矩阵')
      : (isEn ? '## 2. Target Diligence Evidence & Gate Matrix' : '## 二、靶点立项证据与门禁矩阵')
  lines.push(matrixHeading, '')

  if (activeCruxes.length > 0) {
    if (tpl.id === 'rebuttal-stress-test') {
      lines.push(
        isEn
          ? '| Focus & Anchors | Category & Status | Competing Arguments | Verification / Minimal Action | Linked Evidence & Qualifications |'
          : '| 审稿焦点与材料锚点 | 类别与状态 | 核心争议要点 | 最小验证 / 应对动作 | 关联依据与外推警示 |',
        '| --- | --- | --- | --- | --- |',
      )
    } else if (tpl.id === 'anomaly-triage') {
      lines.push(
        isEn
          ? '| Hypothesis / Anomaly Focus | Category & Status | Rival Positions | Discriminating Test / Resolution | Linked Evidence & Qualifications |'
          : '| 异常 / 假设焦点 | 异常类别与状态 | 竞争解释与立场 | 判决实验 / 阶段结论 | 关联依据与外推警示 |',
        '| --- | --- | --- | --- | --- |',
      )
    } else {
      lines.push(
        isEn
          ? '| Diligence Dimension / Focus | Category & Status | Pro / Con Positions | Go/No-Go Gate or Resolution | Public Evidence & Extrapolation Warning |'
          : '| 立项维度 / 核心焦点 | 类别与状态 | 正反论证摘要 | Go/No-Go 门禁 / 阶段结论 | 公开证据与外推警示 |',
        '| --- | --- | --- | --- | --- |',
      )
    }

    for (const c of activeCruxes) {
      const linkedEvs = (c.evidence || [])
        .map(eid => evByKey.get(tplNormalizeCheckId(eid)) || evByKey.get(eid))
        .filter(Boolean)
      const anchorBag = new Set([
        ...tplExtractAnchorsFromText(c.question, knownAnchors),
        ...tplExtractAnchorsFromText(c.settleBy, knownAnchors),
        ...tplExtractAnchorsFromText(c.resolution, knownAnchors),
      ])
      for (const ev of linkedEvs) {
        for (const aid of tplExtractAnchorsFromText(ev.source, knownAnchors)) anchorBag.add(aid)
      }
      // A citation in a report item tied to this crux is a traceable material mention,
      // never independent verification and never implied merely by attaching a pack.
      const references = Object.values(sections).flat().filter(item => c.id && item.refs?.includes('crux:' + c.id))
      for (const row of [...(c.positions || []), ...references]) {
        const tokens = new Set((row.text || '').toUpperCase().match(/[A-Z0-9_]+(?:[.-][A-Z0-9_]+)*/gu) || [])
        for (const id of knownAnchors) if (tokens.has(id.toUpperCase())) anchorBag.add(id)
      }
      const already = tplExtractAnchorsFromText(c.question, knownAnchors)
      const suffix = [...anchorBag].filter(a => !already.includes(a)).map(a => ' [' + a + ']').join('')
      const colFocus = tplCleanCell((activeCruxes.indexOf(c) + 1) + '. ' + c.question + suffix, 300)
      const colCat = tplCleanCell(`${tplCategoryLabel(c.category, isEn)} · ${tplStatusLabel(c.status, isEn)}`, 48)
      const colPos = tplCleanCell(
        (c.positions || [])
          .slice(0, 4)
          .map(p => `${p.speakerId === 'user' ? (isEn ? 'You' : '你') : (speakerNames.get(p.speakerId) || p.speakerId)}: ${p.text}`)
          .join(isEn ? '; ' : '；') || (isEn ? 'No separate positions recorded. See first round.' : '未单列各席立场，见首轮发言'),
        1200,
      )
      const cleanSettle = tplSanitizeSettleBy(c.settleBy, latestBoard)
      const colAction = tplCleanCell(
        c.resolution || cleanSettle || (isEn ? 'No separate criterion recorded. See the action above.' : '本项未单列判据，行动选择见上方建议'),
        700,
      )
      const colEv = tplCleanCell(
        linkedEvs.map((ev) => {
          const qual = formatEvidenceQualification(ev, isEn)
          return `${ev.tag} ${evidenceLabel(ev, isEn)}${qual ? ` (${qual})` : ''}`
        }).join(isEn ? '; ' : '；') || (anchorBag.size
          ? (isEn ? 'Referenced material only · ' : '仅引用材料 · ') + [...anchorBag].join(' / ')
          : (isEn ? 'No direct source. Treat as discussion only.' : '未绑定直接依据，仅作讨论意见')),
        150,
      )
      lines.push(`| ${colFocus} | ${colCat} | ${colPos} | ${colAction} | ${colEv} |`)
    }
    lines.push('')
  } else {
    lines.push(isEn ? '_No structured focus items recorded yet; see evidence and action sections below._' : '_暂未记录结构化焦点条目，请参见下方核查依据与行动建议。_', '')
  }

  const checkText = ev => ev.status === 'unverified'
    ? (isEn ? 'Claim to verify, not a finding · ' : '待查说法，尚无定论 · ') + ev.claim : ev.claim
  // Full evidence ledger (prevents unlinked factChecks from being dropped)
  if (evidence.length > 0) {
    lines.push(
      isEn ? '## Claim checks and evidence limits' : '## 全量核查依据与外推边界清单',
      '',
      isEn
        ? '| ID | Status | Claim | Evidence Tier & Match | Source |'
        : '| 编号 | 核实状态 | 核查主张 | 证据等级与人群/物种匹配 | 来源 |',
      '| --- | --- | --- | --- | --- |',
    )
    evidence.forEach((ev, idx) => {
      const qual = formatEvidenceQualification(ev, isEn) || (isEn ? 'Not specified' : '未标注')
      lines.push(
        `| S${idx + 1} | ${tplCleanCell(evidenceLabel(ev, isEn), 36)} | ${tplCleanCell(checkText(ev), 600)} | ${tplCleanCell(qual, 60)} | ${tplCleanCell(tplSource(ev.source, internal) || (isEn ? 'None' : '无'), 1200)} |`,
      )
    })
    lines.push('')
  }

  if (!evidence.length && report) lines.push(isEn ? '> No separate claim checks recorded. Material mentions below are not independent verification.' : '> 本轮未单列事实核查。下方材料索引只记录输入，尚缺独立核对。', '')

  // Counter-evidence / unverified red flags
  const pending = tpl.id === 'target-go-nogo' ? new Set(targetGate(ledger).gaps) : new Set()
  const redFlags = evidence.filter(ev => ev.status !== 'verified' || pending.has(ev) || (hasEvidenceExtrapolationWarning(ev) && formatEvidenceQualification(ev, isEn)))
  if (redFlags.length > 0 || blindSpots.length > 0) {
    lines.push(isEn ? '## Counter-Evidence, Unverified Claims & Blind Spots' : '## 关键反例、待核查内容与盲区', '')
    for (const ev of redFlags) {
      const qual = formatEvidenceQualification(ev, isEn)
      lines.push(`- [S${evidence.indexOf(ev)+1}] [${evidenceLabel(ev, isEn)}${qual ? ` · ${qual}` : ''}] ${checkText(ev)}${ev.note ? ` — ${ev.note}` : ''}`)
    }
    for (const bs of blindSpots) {
      if (bs?.text) lines.push(`- [${isEn ? 'Blind spot' : '未展开盲区'}] ${bs.text}`)
    }
    lines.push('')
  }

  // Attached evidencePack anchor index
  if (evidencePack.length > 0) {
    lines.push(isEn ? '## Attached Evidence Anchors' : '## 本次提供的材料索引', '')
    for (const item of evidencePack) {
      const label = tplCleanCell(item.label || item.title || '', 120)
      const source = tplSource(item.source, internal)
      const scope = Array.isArray(item.seats) ? item.seats.map(id => speakerNames.get(id) || id).join(' / ') : (isEn ? 'All seats' : '全部席位')
      lines.push('- `[' + item.id + ']`' + (label ? ' **' + label + '**' : '') + (source ? ' (' + source + ')' : '') + ' · ' + (isEn ? 'Assigned to ' : '分发范围为') + scope)
    }
    lines.push('')
  }

  return tplShareText(lines.join('\n').trim() + '\n', internal)
}
