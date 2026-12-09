/**
 * Web half of `@insightpaper/dsh-roundtable-sidebar` — Editorial Academic Workbench:
 * - Left main chat (`tool.call.toolview`): accessible `RoundAnchorCard` briefings and
 *   architectural `BoardSyncCard` synthesis/error strips linking cleanly to the Right Sidebar.
 * - Session header (`conversation.session.header.utilities`): ambient `Board · R{n}` trigger.
 * - Right Sidebar (`sidebar.right.pane.tab` + `tab.title`):
 *   1) Transcripts (`交锋实录`): visibility/session-scoped live streaming + round switcher + Avatar Filter Dock.
 *   2) Insights & Graph (`立场与图谱`): Round Evolution Stepper + obstacle-avoiding 1:1 SVG/HTML
 *      Dialectical Knowledge Graph (with body-portaled accessible Lightbox modal) + Axis-aware
 *      Tension Polarity Spectrum + Full Markdown Digest export.
 *   3) Checks & Roster (`核查与阵容`): Latest-wins Fact-Check Ledger with audit trail + accurate model routing.
 */
window.__ModuleLoader__.load({
  id: '@insightpaper/dsh-roundtable-sidebar',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    let ReactDOM = null;
    try {
      ReactDOM = require('react-dom');
    } catch {
      ReactDOM = (typeof window !== 'undefined' && window.ReactDOM) ? window.ReactDOM : null;
    }
    let Primitives = null;
    try {
      Primitives = require('@deepseek-ai/dsh-client-ui-primitives');
    } catch {
      Primitives = null;
    }

    const ROUND_TOOL = 'roundtable_sidebar_round';
    const BOARD_TOOL = 'roundtable_sidebar_board';
    const ROUND_META_KIND = 'insightpaper-roundtable-sidebar/round';
    const BOARD_META_KIND = 'insightpaper-roundtable-sidebar/board';
    const PROJECTION_KEY = 'insightpaperRoundtableSidebar';
    const TAB_ID = '@insightpaper/dsh-roundtable-sidebar/workbench';
    const TAB_KIND = 'roundtableWorkbench';
    const NS = 'insightpaper-roundtable-sidebar';
    const RPC_CHANNEL = '/insightpaper-roundtable-sidebar';
    const NOOP_HOOK = () => undefined;
    const EMPTY_LIST = Object.freeze([]);

    function permanentWatchError(error) {
      // DSH wraps HTTP failures in an Error message rather than exposing a Response.
      return /\bHTTP 4(?!08\b|29\b)\d{2}\b/u.test(error?.message || '');
    }

    const SEAT_ACCENTS = [
      'var(--dsw-alias-state-business-primary)',
      'var(--dsw-alias-state-warn-primary)',
      'var(--dsw-alias-state-success-primary)',
      'var(--dsw-alias-state-done-primary)',
      'var(--dsw-alias-state-error-secondary, var(--dsw-alias-state-error-primary))',
    ];

    const en = {
      tabTitle: 'Roundtable',
      tabTitleRound: 'Roundtable · R{n}',
      guideTitle: 'Roundtable Workbench',
      guideDesc: 'Inspect live full speeches, dialectical knowledge graphs, stance trajectories, and empirical fact-checks.',
      headerPill: 'Board · R{n}',
      round: 'Round {n}',
      roundShort: 'R{n}',
      roundPending: 'Round',
      speakersCount: '{n} panelists',
      progressCount: '{done}/{total} spoken',
      gathering: 'Convening panelists…',
      thinking: 'Formulating response…',
      preparing: 'Preparing roundtable…',
      absent: 'did not speak this round',
      failed: 'The round did not complete',
      boardFailed: 'Board sync failed — inspect fields below',
      openSidebar: 'Full debate ↗',
      openLiveSidebar: 'Watch live ↗',
      openInsights: 'View graph →',
      boardSynced: 'Round {n} graph & stances archived',
      boardCounts: '{stances} stances · {checks} checks',
      tabStream: 'Transcripts',
      tabInsights: 'Insights & Graph',
      tabChecks: 'Checks & Roster',
      liveBadge: 'Live',
      allRounds: 'All',
      allSpeakers: 'All',
      fullView: 'Full',
      tldrView: 'TL;DR only',
      expandTurn: 'Expand',
      collapseTurn: 'Collapse',
      copyTurn: 'Copy',
      copiedTurn: 'Copied',
      copyFailed: 'Copy failed',
      copyGraph: 'Copy ASCII',
      copyLegacyGraph: 'Copy graph text',
      legacyGraph: 'Archived graph text',
      copiedGraph: 'Copied',
      copyDigest: 'Copy digest',
      "reportLang": "en",
      "reportExport": "Export",
      "reportArchive": "Complete archive",
      "reportAction": "Action report",
      "reportArchiveDownload": "Download complete archive (HTML)",
      "reportActionDownload": "Download action report (HTML)",
      "reportSvgDownload": "Download latest graph (SVG)",
      "reportJsonDownload": "Download graph history (JSON)",
      "reportDownloadFailed": "Download failed. Please retry.",
      "reportPending": "The action report will be available after you choose to wrap up and the moderator saves a draft.",
      "reportDraft": "Draft for your review",
      "reportConfirmed": "Confirmed",
      "reportEvidence": "Evidence for the recommendations",
      "reportEvidenceArchive": "Open the corresponding record in the complete archive",
      "reportOverview": "Discussion overview",
      "reportCount": "{rounds} rounds · {speeches} guest statements",
      "reportPanel": "Opening and guest roster",
      "reportSimulated": "Guest remarks are AI simulations of the perspectives listed below.",
      "reportOpeningStance": "Opening stance",
      "reportStanceHistory": "How positions changed",
      "reportUserInput": "Your contribution (verbatim)",
      "reportClosingInput": "Your closing contribution (verbatim)",
      "reportDirection": "Agreed direction",
      "reportRosterDecision": "Roster decision",
      "reportNextQuestion": "Proposed next question",
      "reportOriginal": "Original Markdown",
      "reportUnavailable": "No record available.",
      "reportBoardPending": "This round has no saved board yet.",
      "reportModelUnknown": "Moderator model",
      "reportLatestGraph": "Latest saved graph",
      "reportSection.recommendation": "Moderator recommendation",
      "reportSection.actions": "How to run it",
      "reportSection.agreements": "Where the panel agreed",
      "reportSection.disagreements": "Disagreements that still matter",
      "reportSection.validation": "What to validate next",
      copiedDigest: 'Digest copied',
      expandGraphBtn: 'Expand ⤢',
      closeModal: 'Close ✕',
      graphZoom: 'Graph zoom',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      zoomReset: 'Reset zoom',
      viewModeGraph: 'Graph',
      viewModeAscii: 'ASCII',
      inspectorDefaultHint: 'Click any node to inspect details, edges & speakers',
      inspectorRelations: 'Connected relations',
      filterBySpeaker: 'Jump to speech →',
      emptyFilteredTitle: 'No matching speeches in this view',
      emptyFilteredAction: 'Show all rounds',
      coreContradiction: 'Core contradiction',
      driftDelta: 'Shifted {delta} pts from R{prev}',
      unpositionedLabel: 'Unpositioned:',
      blindSpots: 'Shared blind spots',
      knowledgeGraph: 'Dialectical knowledge graph',
      stanceMatrix: 'Stance evolution ledger',
      nextQuestion: 'Next guiding question',
      factChecksTitle: 'Empirical fact-check ledger',
      rosterTitle: 'Panelists & model routing',
      rosterFailed: 'failed this round',
      codeLabel: 'Code',
      copyCode: 'Copy code',
      copiedCode: 'Copied',
      wrapCode: 'Wrap lines',
      unwrapCode: 'Unwrap lines',
      footnotes: 'Footnotes',
      emptyTitle: 'Roundtable Workbench Ready',
      emptyDesc: 'Start a round in chat to stream full speeches, dialectical graphs, and fact-checks here.',
      noBoardYet: 'Moderator synthesis, dialectical graph, and stance spectrum appear once `roundtable_sidebar_board` syncs.',
      noFactChecks: 'No empirical claims flagged for verification yet.',
      'nodeKind.question': 'Inquiry',
      'nodeKind.assumption': 'Shared premise',
      'nodeKind.position': 'Position',
      'nodeKind.tension': 'Fault line',
      'nodeKind.synthesis': 'Synthesis',
      'nodeStatus.new': 'New',
      'nodeStatus.shifted': 'Shifted',
      'nodeStatus.steady': 'Core',
      'edgeKind.clashes': 'Clashes',
      'edgeKind.supports': 'Supports',
      'edgeKind.derives': 'Leads to',
      'edgeKind.shifts': 'Shifts toward',
      'shift.new': 'New',
      'shift.unchanged': 'Steady',
      'shift.refined': 'Refined',
      'shift.shifted': 'Shifted',
      'shift.conceded': 'Conceded',
      'fact.verified': 'Verified',
      'fact.disputed': 'Disputed',
      'fact.unverified': 'Unverified',
      'mode.free': 'Free debate',
      'mode.steelman': 'Steelman',
      'mode.assumptions': 'Hidden assumptions',
      'mode.stress': 'Stress test',
      'mode.so-what': 'Ground in practice',
      modelFallback: 'moderator fallback',
    };

    const zh = {
      tabTitle: '圆桌看板',
      tabTitleRound: '圆桌 · 第{n}轮',
      guideTitle: '圆桌讨论工作台',
      guideDesc: '在右侧独立浏览嘉宾完整发言流、交互式辩证知识图谱、立场光谱与事实核查账本。',
      headerPill: '圆桌看板 · R{n}',
      round: '第 {n} 轮',
      roundShort: 'R{n}',
      roundPending: '圆桌进行中',
      speakersCount: '{n} 位嘉宾',
      progressCount: '已发言 {done}/{total}',
      gathering: '嘉宾正在依次入席发言…',
      thinking: '正在回应并组织论点…',
      preparing: '正在准备本轮圆桌…',
      absent: '本轮未能发言',
      failed: '本轮讨论未能完成',
      boardFailed: '看板同步校验失败，请修正参数后仅重试看板提交',
      openSidebar: '侧栏全文 ↗',
      openLiveSidebar: '侧栏实时追踪 ↗',
      openInsights: '查看图谱 →',
      boardSynced: '第 {n} 轮图谱与立场已归档',
      boardCounts: '{stances} 项立场追踪 · {checks} 条事实核查',
      tabStream: '交锋实录',
      tabInsights: '立场与图谱',
      tabChecks: '核查与阵容',
      liveBadge: '实时交锋中',
      allRounds: '全部',
      allSpeakers: '全部嘉宾',
      fullView: '显示全文',
      tldrView: '仅看 TL;DR',
      expandTurn: '展开',
      collapseTurn: '收起',
      copyTurn: '复制',
      copiedTurn: '已复制',
      copyFailed: '复制失败',
      copyGraph: '复制 ASCII',
      copyLegacyGraph: '复制图谱文本',
      legacyGraph: '旧版图谱文本',
      copiedGraph: '已复制',
      copyDigest: '复制纪要',
      "reportLang": "zh",
      "reportExport": "导出",
      "reportArchive": "完整档案",
      "reportAction": "行动报告",
      "reportArchiveDownload": "下载完整档案（HTML）",
      "reportActionDownload": "下载行动报告（HTML）",
      "reportSvgDownload": "下载最新图谱（SVG）",
      "reportJsonDownload": "下载历轮图谱（JSON）",
      "reportDownloadFailed": "下载失败，请重试。",
      "reportPending": "用户选择收官后，主持人会生成行动报告草稿。",
      "reportDraft": "草稿 · 待确认",
      "reportConfirmed": "已确认",
      "reportEvidence": "建议所依据的发言与核查",
      "reportEvidenceArchive": "在完整档案中查看对应记录",
      "reportOverview": "讨论概览",
      "reportCount": "{rounds} 轮 · {speeches} 次嘉宾发言",
      "reportPanel": "开场与嘉宾阵容",
      "reportSimulated": "以下嘉宾发言由 AI 模拟对应人物或角色的视角。",
      "reportOpeningStance": "初始立场",
      "reportStanceHistory": "立场如何变化",
      "reportUserInput": "你的发言（原话）",
      "reportClosingInput": "你的收官发言（原话）",
      "reportDirection": "确认的讨论方向",
      "reportRosterDecision": "用户的阵容决定",
      "reportNextQuestion": "下一轮建议议题",
      "reportOriginal": "发言原始 Markdown",
      "reportUnavailable": "暂无保存记录。",
      "reportBoardPending": "本轮看板尚未归档。",
      "reportModelUnknown": "主持人模型",
      "reportLatestGraph": "最新归档图谱",
      "reportSection.recommendation": "主持人建议",
      "reportSection.actions": "如何执行",
      "reportSection.agreements": "嘉宾共识",
      "reportSection.disagreements": "仍影响决策的分歧",
      "reportSection.validation": "下一步验证",
      copiedDigest: '已复制纪要',
      expandGraphBtn: '放大 ⤢',
      closeModal: '关闭 ✕',
      graphZoom: '图谱缩放',
      zoomIn: '放大图谱',
      zoomOut: '缩小图谱',
      zoomReset: '重置图谱缩放',
      viewModeGraph: '图谱',
      viewModeAscii: 'ASCII',
      inspectorDefaultHint: '点击图谱节点查看论据、关联边与发言跳转',
      inspectorRelations: '关联关系',
      filterBySpeaker: '跳转原发言 →',
      emptyFilteredTitle: '当前筛选轮次暂无该嘉宾发言',
      emptyFilteredAction: '查看全部轮次',
      coreContradiction: '本轮核心矛盾',
      driftDelta: '较 R{prev} 移动 {delta} 格',
      unpositionedLabel: '未定位：',
      blindSpots: '全员共性盲点',
      knowledgeGraph: '辩证演化知识图谱',
      stanceMatrix: '立场变化明细',
      nextQuestion: '下一轮追问方向',
      factChecksTitle: '经验事实核查账本',
      rosterTitle: '圆桌阵容与模型路由',
      rosterFailed: '最近一轮未发言',
      codeLabel: '代码',
      copyCode: '复制代码',
      copiedCode: '已复制',
      wrapCode: '自动换行',
      unwrapCode: '取消换行',
      footnotes: '脚注',
      emptyTitle: '圆桌工作台已就绪',
      emptyDesc: '在左侧对话发起“圆桌讨论”后，完整发言、辩证图谱与核查账本将在此实时同步。',
      noBoardYet: '本轮嘉宾发言结束后，主持人洞察与辩证知识图谱将自动同步至此。',
      noFactChecks: '本轮暂未标记需外部核查的事实陈述。',
      'nodeKind.question': '核心发问',
      'nodeKind.assumption': '隐含前提',
      'nodeKind.position': '阵营立场',
      'nodeKind.tension': '结构张力',
      'nodeKind.synthesis': '演化合题',
      'nodeStatus.new': '新增',
      'nodeStatus.shifted': '已偏移',
      'nodeStatus.steady': '基石',
      'edgeKind.clashes': '核心冲突',
      'edgeKind.supports': '支撑',
      'edgeKind.derives': '推演至',
      'edgeKind.shifts': '收敛 / 迁移',
      'shift.new': '新入席',
      'shift.unchanged': '维持原判',
      'shift.refined': '补充细化',
      'shift.shifted': '立场偏移',
      'shift.conceded': '让步重构',
      'fact.verified': '已核实',
      'fact.disputed': '存疑 / 反例',
      'fact.unverified': '待查证',
      'mode.free': '自由辩论',
      'mode.steelman': '最强复述对决',
      'mode.assumptions': '挖掘隐藏假设',
      'mode.stress': '压力测试',
      'mode.so-what': '落地建议',
      modelFallback: '已回退主持人模型',
    };

    const CSS = `
@keyframes iprs-enter{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
@keyframes iprs-ring{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--iprs-accent) 28%,transparent)}60%{box-shadow:0 0 0 5px color-mix(in srgb,var(--iprs-accent) 0%,transparent)}}
@keyframes iprs-pulse-dot{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.85)}}
@keyframes iprs-skel{0%,100%{opacity:.4}50%{opacity:.86}}
@keyframes iprs-shimmer{0%{background-position:120% 0}100%{background-position:-120% 0}}
@media(prefers-reduced-motion:reduce){
  .iprs-turn,.iprs-mini-badge,.iprs-live-dot,.iprs-skel-line,.iprs-shimmer-text{animation:none!important;transition:none!important}
}

.iprs-anchor{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:12px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,inherit);margin:4px 0}
.iprs-anchor-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.iprs-meta-line{display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.iprs-live-dot{width:7px;height:7px;border-radius:999px;background:var(--dsw-alias-state-success-primary);animation:iprs-pulse-dot 1.5s ease-in-out infinite;flex:none}
.iprs-question-sm{font-size:14px;font-weight:600;line-height:1.45;color:var(--dsw-alias-label-primary);letter-spacing:-0.01em}
.iprs-link-btn{appearance:none;display:inline-flex;align-items:center;gap:4px;border:0.5px solid color-mix(in srgb,var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary)) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary)) 6%,var(--dsw-alias-bg-layer-1,transparent));color:var(--dsw-alias-label-primary);border-radius:7px;padding:4px 10px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;white-space:nowrap;transition:background-color 160ms cubic-bezier(0.22,1,0.36,1),border-color 160ms cubic-bezier(0.22,1,0.36,1),transform 120ms ease}
.iprs-link-btn:active{transform:scale(0.98)}
.iprs-link-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
@media(hover:hover){.iprs-link-btn:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary)) 12%,var(--dsw-alias-bg-layer-1,transparent));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary)) 45%,transparent)}}

.iprs-tldr-list{display:flex;flex-direction:column;border-top:0.5px solid var(--dsw-alias-border-l1)}
.iprs-tldr-row{appearance:none;border:none;border-bottom:0.5px solid var(--dsw-alias-border-l1);background:transparent;width:100%;text-align:left;font-family:inherit;display:flex;align-items:flex-start;gap:9px;padding:7px 6px;cursor:pointer;transition:background-color 140ms ease}
.iprs-tldr-row:last-child{border-bottom:none;padding-bottom:2px}
.iprs-tldr-row:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-1px;border-radius:6px}
@media(hover:hover){.iprs-tldr-row:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent));border-radius:6px}}
.iprs-mini-badge{width:20px;height:20px;border-radius:999px;corner-shape:round;flex:none;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--iprs-accent) 12%,transparent);border:1px solid color-mix(in srgb,var(--iprs-accent) 42%,transparent);margin-top:1px}
.iprs-mini-badge[data-speaking="true"]{animation:iprs-ring 1.6s ease-out infinite}
.iprs-tldr-text{flex:1;min-width:0;font-size:12.5px;line-height:1.52;color:var(--dsw-alias-label-secondary)}
.iprs-tldr-name{font-weight:600;color:var(--dsw-alias-label-primary);margin-right:6px}
.iprs-tag{display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;corner-shape:round;color:var(--dsw-alias-label-primary);font-size:10.5px;font-weight:600;line-height:1.4;margin-right:6px;white-space:nowrap}
.iprs-tag[data-tone="business"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent)}
.iprs-tag[data-tone="error"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.iprs-tag[data-tone="success"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.iprs-tag[data-tone="done"]{background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 12%,transparent)}
.iprs-tag[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}
.iprs-tag[data-tone="neutral"]{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent))}

.iprs-board-strip{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:9px 12px;border-radius:8px;border:0.5px solid var(--dsw-alias-border-l2);border-left:2px solid var(--dsw-alias-state-done-primary);background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 5%,var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base)));margin:2px 0;font-family:var(--dsw-font-family,inherit)}
.iprs-board-strip[data-tone="error"]{border-left-color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base)))}
.iprs-board-strip-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.iprs-board-strip-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.iprs-board-strip-counts{font-size:11.5px;font-weight:500;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.iprs-board-strip-sub{font-size:12px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.iprs-header-pill{appearance:none;display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;corner-shape:round;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-primary);font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;white-space:nowrap;font-variant-numeric:tabular-nums;transition:background-color 140ms ease}
@media(hover:hover){.iprs-header-pill:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent))}}

.iprs-wb{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,inherit);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base))}
.iprs-wb-head{flex:none;display:flex;flex-direction:column;gap:10px;padding:12px 14px 11px;border-bottom:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base))}
.iprs-wb-title-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.iprs-wb-topic{font-size:14.5px;font-weight:650;line-height:1.38;letter-spacing:-0.015em;color:var(--dsw-alias-label-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.iprs-wb-count{flex:none;display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:500;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;padding-top:2px;white-space:nowrap}
.iprs-wb-count[data-live="true"]{font-weight:600}
.iprs-report-menu { margin-top: 6px; }
.iprs-report-menu > summary { width: fit-content; cursor: pointer; }
.iprs-report-options { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 0; }
.iprs-report-options > small { flex-basis: 100%; color: var(--dsw-alias-label-secondary); }
.iprs-wb-tabs{display:flex;align-items:center;gap:2px;padding:3px;border-radius:9px;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border:0.5px solid var(--dsw-alias-border-l2)}
.iprs-wb-tab{appearance:none;flex:1;border:0.5px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;padding:5px 6px;border-radius:7px;cursor:pointer;font-family:inherit;white-space:nowrap;transition:color 140ms ease,background-color 140ms ease}
.iprs-wb-tab:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-1px}
.iprs-wb-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base)));border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent)}
@media(hover:hover){.iprs-wb-tab[aria-selected="false"]:hover{color:var(--dsw-alias-label-primary)}}

.iprs-wb-body{flex:1;min-height:0;overflow-y:auto;padding:14px 14px 28px;display:flex;flex-direction:column;gap:16px}

.iprs-filter-dock{display:flex;flex-direction:column;gap:9px;padding-bottom:12px;border-bottom:0.5px solid var(--dsw-alias-border-l1)}
.iprs-filter-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.iprs-seg{display:inline-flex;align-items:center;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border:0.5px solid var(--dsw-alias-border-l2);gap:2px}
.iprs-filter-row .iprs-seg[role="group"]{min-width:0;flex-wrap:wrap}
.iprs-seg-btn{appearance:none;border:0.5px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11.5px;font-weight:600;padding:3px 8px;border-radius:6px;cursor:pointer;font-family:inherit;font-variant-numeric:tabular-nums;white-space:nowrap}
.iprs-seg-btn[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base)));border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.iprs-avatar-dock{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.iprs-avatar-filter{appearance:none;display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 6px;border-radius:999px;corner-shape:round;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-secondary);font-size:11.5px;font-weight:500;cursor:pointer;font-family:inherit;transition:background-color 140ms ease,border-color 140ms ease,color 140ms ease}
.iprs-avatar-filter[aria-pressed="true"]{color:var(--dsw-alias-label-primary);font-weight:600;padding:0 9px 0 4px;border-color:color-mix(in srgb,var(--iprs-accent,var(--dsw-alias-brand-primary)) 55%,transparent);background:color-mix(in srgb,var(--iprs-accent,var(--dsw-alias-brand-primary)) 12%,transparent)}
.iprs-avatar-dot{width:18px;height:18px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:9.5px;font-weight:700;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--iprs-accent) 14%,transparent)}

.iprs-round-section{display:flex;flex-direction:column;gap:8px;padding-bottom:14px;border-bottom:0.5px solid var(--dsw-alias-border-l1)}
.iprs-round-section:last-child{border-bottom:none;padding-bottom:0}
.iprs-round-head{display:flex;flex-direction:column;gap:3px;padding:2px 0 6px}
.iprs-round-q{font-size:13.5px;font-weight:600;line-height:1.45;color:var(--dsw-alias-label-primary)}
.iprs-turn{position:relative;display:grid;grid-template-columns:26px 1fr;column-gap:10px;padding:5px 2px;border-radius:8px;animation:iprs-enter 180ms ease-out both;outline:none}
.iprs-turn:focus{box-shadow:0 0 0 2px color-mix(in srgb,var(--iprs-accent) 32%,transparent)}
.iprs-rail{display:flex;flex-direction:column;align-items:center;padding-top:2px}
.iprs-avatar{width:24px;height:24px;border-radius:999px;corner-shape:round;display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:700;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--iprs-accent) 12%,transparent);border:1.5px solid color-mix(in srgb,var(--iprs-accent) 45%,transparent);flex:none}
.iprs-avatar[data-speaking="true"]{animation:iprs-ring 1.6s ease-out infinite}
.iprs-stem{width:1px;flex:1;margin-top:5px;min-height:10px;background:var(--dsw-alias-border-l1)}
.iprs-turn-main{min-width:0;display:flex;flex-direction:column;gap:5px}
.iprs-turn-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
.iprs-turn-id{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.iprs-speaker-name{font-size:13.5px;font-weight:650;color:var(--dsw-alias-label-primary)}
.iprs-model-txt{font-size:11px;color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono,ui-monospace,monospace);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.iprs-turn-actions{display:inline-flex;align-items:center;gap:2px;opacity:0.78;transition:opacity 140ms ease}
.iprs-turn:hover .iprs-turn-actions,.iprs-turn:focus-within .iprs-turn-actions{opacity:1}
.iprs-icon-btn{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11.5px;font-weight:550;padding:2px 7px;border-radius:6px;cursor:pointer;font-family:inherit;white-space:nowrap}
@media(hover:hover){.iprs-icon-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent))}}
.iprs-speech{font-size:13.5px;line-height:1.68;color:var(--dsw-alias-label-primary);word-break:break-word}
.iprs-speech p{margin:0 0 11px}
.iprs-speech p:last-child{margin-bottom:0}
.iprs-speech strong{font-weight:700}
.iprs-speech ul,.iprs-speech ol{margin:4px 0 11px;padding-left:18px}
.iprs-speech li+li{margin-top:4px}
.iprs-speech blockquote{margin:6px 0;padding:4px 10px;border-left:2px solid var(--iprs-accent);background:color-mix(in srgb,var(--iprs-accent) 5%,transparent);border-radius:0 6px 6px 0}
.iprs-tldr-box{font-size:12.5px;line-height:1.52;color:var(--dsw-alias-label-secondary);padding:5px 10px;border-left:2px solid color-mix(in srgb,var(--iprs-accent) 60%,transparent);background:color-mix(in srgb,var(--iprs-accent) 4%,transparent);border-radius:0 6px 6px 0}
.iprs-tldr-box strong{font-size:10.5px;letter-spacing:.04em;text-transform:uppercase;color:var(--iprs-accent);margin-right:6px}
.iprs-skel-stack{display:flex;flex-direction:column;gap:6px;padding:2px 0 6px}
.iprs-skel-line{height:9px;border-radius:5px;background:var(--dsw-alias-bg-skeleton,color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent));animation:iprs-skel 1.4s ease-in-out infinite}
.iprs-shimmer-text{display:inline-block;font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-secondary);background:linear-gradient(90deg,var(--dsw-alias-label-secondary) 0%,var(--dsw-alias-label-primary) 50%,var(--dsw-alias-label-secondary) 100%);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:iprs-shimmer 1.8s linear infinite}

.iprs-stepper-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.iprs-stepper{display:flex;align-items:center;gap:0;flex-wrap:wrap}
.iprs-step-item{display:inline-flex;align-items:center}
.iprs-step-btn{appearance:none;display:inline-flex;align-items:center;gap:6px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-secondary);border-radius:999px;corner-shape:round;padding:4px 10px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;font-variant-numeric:tabular-nums;transition:border-color 140ms ease,color 140ms ease,background-color 140ms ease}
.iprs-step-btn[aria-current="step"]{border-color:color-mix(in srgb,var(--dsw-alias-state-done-primary) 55%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 11%,var(--dsw-alias-bg-layer-1,transparent));color:var(--dsw-alias-label-primary)}
.iprs-step-line{width:18px;height:1px;background:var(--dsw-alias-border-l2)}

.iprs-section-block{display:flex;flex-direction:column;gap:10px;padding-bottom:16px;border-bottom:0.5px solid var(--dsw-alias-border-l1)}
.iprs-section-block:last-child{border-bottom:none;padding-bottom:0}
.iprs-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.iprs-section-title{font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary);letter-spacing:-0.01em}
.iprs-toolbar{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap}

.iprs-contradiction-headline{font-size:13.5px;font-weight:600;line-height:1.55;color:var(--dsw-alias-label-primary);padding:10px 12px;border-radius:8px;border-left:2.5px solid var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 6%,var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base)))}
.iprs-spectrum{display:flex;flex-direction:column;gap:8px;padding:11px 11px 9px;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base))}
.iprs-spec-poles{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary);line-height:1.35}
.iprs-spec-pole-right{text-align:right}
.iprs-spec-track-wrap{position:relative;width:100%}
.iprs-spec-rail{position:relative;height:2px;background:var(--dsw-alias-border-l2);margin:0 12px;border-radius:2px}
.iprs-spec-mid{position:absolute;left:50%;top:-3px;width:1px;height:8px;background:var(--dsw-alias-border-l3)}
.iprs-spec-lane{position:relative;height:32px;margin:0 12px}
.iprs-spec-ghost{position:absolute;top:50%;width:9px;height:9px;border-radius:999px;transform:translate(-50%,-50%);border:1.5px dashed var(--iprs-accent);opacity:.6;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));pointer-events:none}
.iprs-spec-drift{position:absolute;top:50%;height:1.5px;transform:translateY(-50%);background:color-mix(in srgb,var(--iprs-accent) 60%,transparent);pointer-events:none}
.iprs-spec-pin{appearance:none;box-sizing:border-box;position:absolute;top:50%;transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 7px 0 3px;border-radius:999px;border:1px solid color-mix(in srgb,var(--iprs-accent) 55%,transparent);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font-size:11px;font-weight:600;cursor:pointer;font-family:inherit;white-space:nowrap;box-shadow:0 1px 3px color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);transition:transform 140ms cubic-bezier(0.22,1,0.36,1);z-index:2}
@media(hover:hover){.iprs-spec-pin:hover{transform:translate(-50%,-56%) scale(1.04);z-index:4}}
.iprs-spec-pin-badge{width:17px;height:17px;flex:none;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--iprs-accent) 14%,transparent)}
.iprs-spec-pin-name{min-width:0;overflow:hidden;text-overflow:ellipsis}
.iprs-spec-anchor{position:absolute;top:calc(50% - 12px);width:6px;height:6px;border-radius:50%;background:var(--iprs-accent);transform:translate(-50%,-50%);pointer-events:none;z-index:3}
.iprs-spec-unpos{font-size:11px;color:var(--dsw-alias-label-secondary);padding-top:2px}

.iprs-graph-frame{position:relative;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l2);background-color:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));background-image:radial-gradient(color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent) 1px,transparent 1px);background-size:18px 18px;overflow:hidden}
.iprs-zoom-controls{display:flex;justify-content:flex-end;gap:6px}
.iprs-zoom-controls .iprs-link-btn[aria-disabled="true"]{cursor:default}
.iprs-graph-viewport{max-height:min(66dvh,640px);overflow:auto;overscroll-behavior:contain;cursor:grab}
.iprs-graph-viewport:active{cursor:grabbing;user-select:none}
.iprs-graph-viewport:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.iprs-graph-stage{position:relative;overflow:hidden}
.iprs-graph-stage .iprs-graph-frame{box-sizing:border-box;transform-origin:top left}
.iprs-graph-svg{display:block;pointer-events:none}
.iprs-graph-nodes{position:absolute;inset:0;pointer-events:none}
.iprs-gnode{appearance:none;pointer-events:auto;position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;justify-content:space-between;gap:4px;padding:7px 9px;border-radius:9px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer;font-family:inherit;box-shadow:0 1px 3px color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);transition:border-color 150ms cubic-bezier(0.22,1,0.36,1),box-shadow 150ms cubic-bezier(0.22,1,0.36,1),opacity 150ms ease}
.iprs-gnode:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.iprs-gnode[data-kind="position"]{border-left:2.5px solid var(--iprs-accent,var(--dsw-alias-state-business-primary))}
.iprs-gnode[data-kind="tension"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 50%,transparent);border-left:2.5px solid var(--dsw-alias-state-warn-primary)}
.iprs-gnode[data-kind="synthesis"]{border-color:color-mix(in srgb,var(--dsw-alias-state-done-primary) 50%,transparent);border-left:2.5px solid var(--dsw-alias-state-done-primary)}
.iprs-gnode[data-kind="question"],.iprs-gnode[data-kind="assumption"]{border-top:2px solid var(--dsw-alias-label-secondary)}
.iprs-gnode[data-selected="true"]{border-color:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary));box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent),0 4px 12px color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent);z-index:5}
.iprs-gnode[data-dimmed="true"]{border-color:var(--dsw-alias-border-l2)}
.iprs-gnode-top{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%}
.iprs-gnode-kind{font-size:10px;font-weight:600;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.iprs-gnode-status{font-size:9.5px;font-weight:650;padding:0 5px;border-radius:999px;color:var(--dsw-alias-label-primary);line-height:1.5;white-space:nowrap}
.iprs-gnode-status[data-status="new"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 13%,transparent)}
.iprs-gnode-status[data-status="shifted"]{background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 13%,transparent)}
.iprs-gnode-label{font-size:12px;font-weight:650;line-height:1.32;color:var(--dsw-alias-label-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.iprs-gnode-foot{display:flex;align-items:center;justify-content:flex-end;gap:3px;min-height:14px}
.iprs-gnode-avatar{width:15px;height:15px;border-radius:999px;font-size:8px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--iprs-accent) 14%,transparent);border:0.5px solid color-mix(in srgb,var(--iprs-accent) 45%,transparent)}
.iprs-edge-pill{box-sizing:border-box;height:18px;line-height:15px;overflow:hidden;text-overflow:ellipsis;text-align:center;font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-secondary);white-space:nowrap;transform:translate(-50%,-50%);position:absolute;pointer-events:none;box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);z-index:4}
.iprs-edge-pill[data-kind="clashes"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,transparent)}
.iprs-edge-pill[data-kind="shifts"]{border-color:color-mix(in srgb,var(--dsw-alias-state-done-primary) 42%,transparent)}
.iprs-edge-pill[data-kind="supports"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 42%,transparent)}

.iprs-inspector{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:9px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));animation:iprs-enter 160ms ease-out}
.iprs-inspector-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.iprs-inspector-title{font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary)}
.iprs-inspector-detail{font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);margin:0}
.iprs-inspector-rels{display:flex;flex-direction:column;gap:3px;padding-top:4px;border-top:0.5px solid var(--dsw-alias-border-l1);font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.iprs-inspector-links{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.iprs-inspector-links .iprs-link-btn{max-width:100%;min-width:0;white-space:normal;overflow-wrap:anywhere;text-align:left}
.iprs-hint-muted{font-size:11.5px;color:var(--dsw-alias-label-secondary)}

.iprs-graph-legend{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.iprs-legend-items{display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap}
.iprs-legend-item{display:inline-flex;align-items:center;gap:4px}
.iprs-legend-line{width:15px;height:0;border-top:1.75px solid color-mix(in srgb,var(--dsw-alias-label-secondary) 72%,transparent)}
.iprs-legend-line[data-kind="supports"]{border-color:var(--dsw-alias-state-success-primary)}
.iprs-legend-line[data-kind="clashes"]{border-top-style:dashed;border-color:var(--dsw-alias-state-warn-primary)}
.iprs-legend-line[data-kind="shifts"]{border-top-style:dashed;border-color:var(--dsw-alias-state-done-primary)}

.iprs-graph-pre{margin:0;min-width:0;max-width:100%;box-sizing:border-box;font-variant-ligatures:none;padding:12px;border-radius:9px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-primary);overflow-x:auto;white-space:pre}

.iprs-modal-backdrop{position:fixed;inset:0;z-index:9999;background:color-mix(in srgb,var(--dsw-alias-bg-base) 72%,transparent);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:20px;font-family:var(--dsw-font-family,inherit)}
.iprs-modal-sheet{width:min(92vw,920px);max-height:90dvh;overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding:18px 20px;border-radius:14px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));box-shadow:0 20px 50px color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);color:var(--dsw-alias-label-primary)}

.iprs-ledger{display:flex;flex-direction:column}
.iprs-ledger-row{display:flex;flex-direction:column;gap:4px;padding:9px 0;border-bottom:0.5px solid var(--dsw-alias-border-l1)}
.iprs-ledger-row:first-child{padding-top:2px}
.iprs-ledger-row:last-child{border-bottom:none;padding-bottom:0}
.iprs-ledger-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.iprs-ledger-desc{font-size:12.5px;line-height:1.52;color:var(--dsw-alias-label-secondary)}
.iprs-ledger-delta{font-size:12px;line-height:1.45;color:var(--dsw-alias-label-primary);padding-left:8px;border-left:2px solid var(--dsw-alias-state-done-primary);margin-top:2px}
.iprs-audit-trail{font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.iprs-bullet-list{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:6px;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary)}
.iprs-fact-claim{font-size:13px;font-weight:600;line-height:1.45;color:var(--dsw-alias-label-primary)}
.iprs-fact-note{font-size:12.5px;line-height:1.52;color:var(--dsw-alias-label-secondary)}
.iprs-fact-sources{font-size:11.5px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere}
.iprs-fact-src{color:var(--dsw-alias-label-primary);text-underline-offset:2px}
.iprs-next-q{font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary);padding:9px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border:0.5px solid var(--dsw-alias-border-l2)}

.iprs-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:8px;padding:42px 20px;color:var(--dsw-alias-label-secondary)}
.iprs-empty-title{font-size:14.5px;font-weight:650;color:var(--dsw-alias-label-primary)}
.iprs-empty-desc{font-size:12.5px;line-height:1.55;max-width:290px}
`;

    function isReactComponent(c) {
      return typeof c === 'function' || (c !== null && typeof c === 'object' && c.$$typeof !== undefined);
    }

    function parseArgs(raw) {
      if (typeof raw !== 'string' || raw === '') return null;
      try {
        const value = JSON.parse(raw);
        return value !== null && typeof value === 'object' ? value : null;
      } catch {
        return null;
      }
    }

    function extractMeta(block, kind) {
      if (!block || block.isError) return null;
      const m = block.meta;
      if (m !== null && typeof m === 'object' && m.kind === kind) return m;
      return null;
    }

    function resultText(block) {
      if (!block || !Array.isArray(block.output)) return '';
      return block.output.filter(p => p && p.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n');
    }

    function hashString(str) {
      let hash = 2166136261;
      for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      return hash >>> 0;
    }

    /** Deterministic speaker accent map consistent across Left Anchor Card & Right Sidebar regardless of rotation. */
    function buildAccentMap(roster, rounds, liveStatements) {
      const aMap = new Map();
      const nMap = new Map();
      if (Array.isArray(roster)) {
        roster.forEach((r, idx) => {
          if (!r || !r.id) return;
          const seat = typeof r.seatIndex === 'number' ? r.seatIndex : idx;
          aMap.set(r.id, SEAT_ACCENTS[seat % SEAT_ACCENTS.length]);
          if (r.name) nMap.set(r.id, r.name);
        });
      }
      if (Array.isArray(rounds)) {
        for (const rnd of rounds) {
          for (const st of rnd.statements || []) {
            if (!st || !st.id) continue;
            if (!aMap.has(st.id)) aMap.set(st.id, SEAT_ACCENTS[aMap.size % SEAT_ACCENTS.length]);
            if (st.name && !nMap.has(st.id)) nMap.set(st.id, st.name);
          }
        }
      }
      if (Array.isArray(liveStatements)) {
        for (const st of liveStatements) {
          if (!st || !st.id) continue;
          if (!aMap.has(st.id)) aMap.set(st.id, SEAT_ACCENTS[hashString(st.id) % SEAT_ACCENTS.length]);
          if (st.name && !nMap.has(st.id)) nMap.set(st.id, st.name);
        }
      }
      return { accentMap: aMap, speakerNameById: nMap };
    }

    function seatAccentFor(accentMap, speakerId, fallbackIndex) {
      if (speakerId && accentMap && accentMap.has(speakerId)) return accentMap.get(speakerId);
      if (speakerId) return SEAT_ACCENTS[hashString(speakerId) % SEAT_ACCENTS.length];
      return SEAT_ACCENTS[fallbackIndex % SEAT_ACCENTS.length];
    }

    function monogramOf(name) {
      if (typeof name !== 'string' || name.trim() === '') return '?';
      const cleaned = name.trim();
      const first = cleaned[0];
      if (/[\u4e00-\u9fff]/u.test(first)) return first;
      const parts = cleaned.split(/\s+/u).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
      return cleaned.slice(0, 2).toUpperCase();
    }

    function actionToneOf(action) {
      const a = typeof action === 'string' ? action.trim().toLowerCase() : '';
      if (!a) return 'neutral';
      if (/质疑|反驳|challenge|rebut|object/u.test(a)) return 'error';
      if (/让步|收敛|concede|agree/u.test(a)) return 'success';
      if (/重构|破局|reframe|pivot|synthesize/u.test(a)) return 'done';
      if (/钢人|steelman|构建|共建|build|extend/u.test(a)) return 'warn';
      if (/论证|argue|propose|defend/u.test(a)) return 'business';
      return 'neutral';
    }

    function shiftToneOf(shift) {
      if (shift === 'shifted' || shift === 'conceded') return 'done';
      if (shift === 'refined') return 'warn';
      if (shift === 'new') return 'business';
      return 'neutral';
    }

    function factToneOf(status) {
      if (status === 'verified') return 'success';
      if (status === 'disputed') return 'error';
      return 'warn';
    }

    function shortModelName(modelStr) {
      if (typeof modelStr !== 'string' || modelStr === '') return '';
      const slash = modelStr.lastIndexOf('/');
      return slash >= 0 ? modelStr.slice(slash + 1) : modelStr;
    }

    function snippetTldr(statement) {
      if (statement.tldr && statement.tldr.trim() !== '') return statement.tldr.trim();
      if (statement.body && statement.body.trim() !== '') {
        const clean = statement.body.replace(/\s+/gu, ' ').trim();
        return clean.length > 110 ? clean.slice(0, 108) + '…' : clean;
      }
      return '';
    }

    function copyText(text, onDone) {
      if (typeof text !== 'string' || text === '') {
        onDone(false);
        return;
      }
      const fallbackCopy = () => {
        try {
          if (typeof document === 'undefined') { onDone(false); return; }
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand && document.execCommand('copy');
          document.body.removeChild(ta);
          onDone(Boolean(ok));
        } catch {
          onDone(false);
        }
      };
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(() => onDone(true)).catch(fallbackCopy);
      } else {
        fallbackCopy();
      }
    }

    function markdownLabels(t) {
      return {
        code: {
          copyLabel: t('copyCode'),
          copiedLabel: t('copiedCode'),
          toolbarLabels: {
            codeLabel: t('codeLabel'),
            wrapLabel: t('wrapCode'),
            unwrapLabel: t('unwrapCode'),
          },
        },
        footnotes: t('footnotes'),
      };
    }

    function renderInlineText(text) {
      if (typeof text !== 'string' || text === '') return text;
      const parts = [];
      const tokenRe = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/gu;
      let last = 0;
      let match;
      let key = 0;
      while ((match = tokenRe.exec(text)) !== null) {
        if (match.index > last) parts.push(text.slice(last, match.index));
        const tok = match[0];
        if (tok.startsWith('**')) parts.push(h('strong', { key: 'i' + key++ }, tok.slice(2, -2)));
        else if (tok.startsWith('`')) parts.push(h('code', { key: 'i' + key++ }, tok.slice(1, -1)));
        else parts.push(h('em', { key: 'i' + key++ }, tok.slice(1, -1)));
        last = match.index + tok.length;
      }
      if (last === 0) return text;
      if (last < text.length) parts.push(text.slice(last));
      return parts;
    }

    function FallbackMarkdown({ text }) {
      const blocks = String(text || '').split(/\n{2,}/u).map(b => b.trim()).filter(Boolean);
      return h(React.Fragment, null, blocks.map((block, idx) => {
        const lines = block.split('\n');
        if (lines.every(l => /^\s*[-*•]\s+/u.test(l))) {
          return h('ul', { key: 'b' + idx }, lines.map((l, li) =>
            h('li', { key: li }, renderInlineText(l.replace(/^\s*[-*•]\s+/u, '')))));
        }
        if (lines.every(l => /^\s*>\s?/u.test(l))) {
          return h('blockquote', { key: 'b' + idx },
            lines.map((l, li) => h('p', { key: li }, renderInlineText(l.replace(/^\s*>\s?/u, '')))));
        }
        return h('p', { key: 'b' + idx }, renderInlineText(lines.join(' ')));
      }));
    }

    function RichBody({ text, t }) {
      const labels = React.useMemo(() => markdownLabels(t), [t]);
      if (Primitives && isReactComponent(Primitives.MarkdownText)) {
        return h(Primitives.MarkdownText, {
          text,
          labels,
          variant: 'body',
          omitHtml: true,
        });
      }
      return h(FallbackMarkdown, { text });
    }

    function ShimmerLabel({ text }) {
      if (Primitives && isReactComponent(Primitives.TextShimmer)) {
        return h('span', { className: 'iprs-shimmer-text' }, h(Primitives.TextShimmer, { active: true }, text));
      }
      return h('span', { className: 'iprs-shimmer-text' }, text);
    }

    function useElapsedSeconds(active) {
      const [sec, setSec] = React.useState(0);
      React.useEffect(() => {
        if (!active) return undefined;
        const start = Date.now();
        setSec(0);
        const timer = setInterval(() => {
          setSec(Math.floor((Date.now() - start) / 1000));
        }, 1000);
        return () => clearInterval(timer);
      }, [active]);
      return sec;
    }

    /** Exact 1:1 SVG + HTML layout supporting 1 col (<340px), 2 col (340-619px), and 3 col (>=620px). */
    function computeGraphLayout(nodes, edges, width) {
      const safeW = Math.max(220, width);
      const maxCols = safeW < 340 ? 1 : (safeW < 620 ? 2 : 3);
      const byId = new Map(nodes.map(n => [n.id, n]));

      const incoming = new Map();
      for (const n of nodes) incoming.set(n.id, []);
      for (const e of edges) {
        if (!byId.has(e.from) || !byId.has(e.to) || e.kind === 'clashes' || e.from === e.to) continue;
        incoming.get(e.to).push(e.from);
      }

      const layerOf = new Map();
      const visiting = new Set();
      function depth(id) {
        if (layerOf.has(id)) return layerOf.get(id);
        if (visiting.has(id)) return 1;
        visiting.add(id);
        const n = byId.get(id);
        if (n?.kind === 'question' || n?.kind === 'assumption') {
          visiting.delete(id);
          layerOf.set(id, 0);
          return 0;
        }
        const preds = incoming.get(id) || [];
        let d = preds.length === 0 ? 1 : Math.max(...preds.map(p => depth(p) + 1));
        if ((n?.kind === 'synthesis' || n?.kind === 'tension') && d < 2) d = 2;
        visiting.delete(id);
        layerOf.set(id, d);
        return d;
      }
      for (const n of nodes) depth(n.id);

      const maxBaseTier = Math.max(1, ...[...layerOf.values()]);
      for (const n of nodes) {
        if (n.kind === 'synthesis') layerOf.set(n.id, maxBaseTier);
      }

      const rawTiers = new Map();
      for (const n of nodes) {
        const t = layerOf.get(n.id) ?? 0;
        if (!rawTiers.has(t)) rawTiers.set(t, []);
        rawTiers.get(t).push(n);
      }
      const rows = [];
      for (const t of [...rawTiers.keys()].sort((a, b) => a - b)) {
        const list = rawTiers.get(t);
        for (let i = 0; i < list.length; i += maxCols) {
          rows.push(list.slice(i, i + maxCols));
        }
      }

      const tempRowOf = new Map();
      rows.forEach((row, rIdx) => row.forEach((n, cIdx) => tempRowOf.set(n.id, { rIdx, cIdx })));
      const hasSameRowSkipClash = edges.some((e) => {
        if (e.kind !== 'clashes') return false;
        const a = tempRowOf.get(e.from);
        const b = tempRowOf.get(e.to);
        return a && b && a.rIdx === b.rIdx && Math.abs(a.cIdx - b.cIdx) >= 2;
      });
      const hasMultiRowSkipEdge = edges.some((e) => {
        const a = tempRowOf.get(e.from);
        const b = tempRowOf.get(e.to);
        return a && b && Math.abs(a.rIdx - b.rIdx) >= 2;
      });

      const padLeft = hasMultiRowSkipEdge ? 30 : (safeW >= 620 ? 28 : (safeW < 340 ? 12 : 16));
      const padRight = safeW >= 620 ? 28 : (safeW < 340 ? 12 : 16);
      const padYTop = hasSameRowSkipClash ? 42 : 20;
      const padYBot = 22;
      const gapX = safeW >= 620 ? 24 : 14;
      const gapY = safeW < 340 ? 38 : 44;
      const nodeH = 74;
      const availW = safeW - padLeft - padRight;
      const positions = new Map();

      let curY = padYTop;
      rows.forEach((row, rowIdx) => {
        const count = row.length;
        const maxSingleW = maxCols === 1
          ? availW
          : (count === 1
            ? Math.min(safeW >= 620 ? 290 : 252, availW)
            : Math.max(120, Math.floor((availW - gapX * (count - 1)) / count)));
        const nodeW = count === 1 ? Math.min(safeW >= 620 ? 290 : availW, availW) : Math.min(maxSingleW, safeW >= 620 ? 245 : 196);
        const totalRowW = count * nodeW + Math.max(0, count - 1) * gapX;
        const startX = padLeft + (availW - totalRowW) / 2;
        const cy = curY + nodeH / 2;
        row.forEach((n, colIdx) => {
          const cx = startX + colIdx * (nodeW + gapX) + nodeW / 2;
          positions.set(n.id, { cx, cy, w: nodeW, h: nodeH, rowIdx, colIdx, rowLen: count });
        });
        curY += nodeH + gapY;
      });

      const totalH = Math.max(170, curY - gapY + padYBot);
      return { width: safeW, height: totalH, positions, gutterLeft: Math.max(12, Math.floor(padLeft / 2)), gapY };
    }

    function boxesIntersectCorridor(positions, fromBox, toBox, minY, maxY, x1, x2) {
      const bandMin = Math.min(x1, x2) - 18;
      const bandMax = Math.max(x1, x2) + 18;
      for (const box of positions.values()) {
        if (box === fromBox || box === toBox) continue;
        if (box.cy <= minY || box.cy >= maxY) continue;
        const bLeft = box.cx - box.w / 2;
        const bRight = box.cx + box.w / 2;
        if (bRight >= bandMin && bLeft <= bandMax) return true;
      }
      return false;
    }

    /** Obstacle-avoiding spline routing + overhead arches for non-adjacent same-row clashes. */
    function edgePathInfo(fromBox, toBox, edgeKind, layout) {
      if (edgeKind === 'clashes' && fromBox.rowIdx === toBox.rowIdx) {
        const left = fromBox.cx <= toBox.cx ? fromBox : toBox;
        const right = fromBox.cx <= toBox.cx ? toBox : fromBox;
        if (Math.abs(left.colIdx - right.colIdx) >= 2) {
          const yTop = left.cy - left.h / 2;
          const archY = Math.max(8, yTop - 30);
          return {
            d: `M ${left.cx} ${yTop} C ${left.cx} ${archY}, ${right.cx} ${archY}, ${right.cx} ${yTop}`,
            midX: (left.cx + right.cx) / 2,
            midY: archY + 8,
          };
        }
        const x1 = left.cx + left.w / 2;
        const x2 = right.cx - right.w / 2;
        const y = left.cy;
        const midX = (x1 + x2) / 2;
        return {
          d: `M ${x1} ${y} C ${midX} ${y - 12}, ${midX} ${y - 12}, ${x2} ${y}`,
          midX,
          midY: y - 14,
        };
      }

      const goingDown = toBox.cy >= fromBox.cy;
      const x1 = fromBox.cx;
      const y1 = goingDown ? fromBox.cy + fromBox.h / 2 : fromBox.cy - fromBox.h / 2;
      const x2 = toBox.cx;
      const y2 = goingDown ? toBox.cy - toBox.h / 2 : toBox.cy + toBox.h / 2;
      const minY = Math.min(fromBox.cy, toBox.cy);
      const maxY = Math.max(fromBox.cy, toBox.cy);

      const blocked = Math.abs(fromBox.rowIdx - toBox.rowIdx) >= 2
        || boxesIntersectCorridor(layout.positions, fromBox, toBox, minY, maxY, x1, x2);

      if (blocked) {
        const gx = layout.gutterLeft || 14;
        const entryGapY = goingDown ? (y2 - (layout.gapY || 40) * 0.45) : (y2 + (layout.gapY || 40) * 0.45);
        const labelX = Math.max(48, Math.min(layout.width - 48, (gx + x2) / 2));
        return {
          d: `M ${x1} ${y1} C ${gx} ${y1 + (goingDown ? 18 : -18)}, ${gx} ${entryGapY}, ${x2} ${y2}`,
          midX: labelX,
          midY: entryGapY,
        };
      }

      const dy = Math.max(22, Math.abs(y2 - y1) * 0.52);
      const c1y = goingDown ? y1 + dy : y1 - dy;
      const c2y = goingDown ? y2 - dy : y2 + dy;
      return {
        d: `M ${x1} ${y1} C ${x1} ${c1y}, ${x2} ${c2y}, ${x2} ${y2}`,
        midX: (x1 + x2) / 2,
        midY: (y1 + y2) / 2,
      };
    }

    function edgeStrokeColor(kind) {
      if (kind === 'clashes') return 'var(--dsw-alias-state-warn-primary)';
      if (kind === 'shifts') return 'var(--dsw-alias-state-done-primary)';
      if (kind === 'supports') return 'var(--dsw-alias-state-success-primary)';
      return 'color-mix(in srgb, var(--dsw-alias-label-secondary) 72%, transparent)';
    }

    function placeEdgeLabels(edges, paths, layout) {
      const occupied = [...layout.positions.values()].map(({ cx, cy, w, h }) => ({
        left: cx - w / 2 - 3, right: cx + w / 2 + 3, top: cy - h / 2 - 3, bottom: cy + h / 2 + 3,
      }));
      const placements = new Map();
      const order = edges.map((edge, index) => ({ edge, index }))
        .sort((a, b) => Number(b.edge.kind === 'clashes') - Number(a.edge.kind === 'clashes'));
      for (const { edge, index } of order) {
        const path = paths[index];
        if (!path || !edge.label) continue;
        const width = Math.min(154, Array.from(edge.label).length * 10 + 14);
        const halfWidth = width / 2;
        const offsets = [0, -21, 21, -42, 42, -63, 63];
        const clampX = x => Math.max(halfWidth + 4, Math.min(layout.width - halfWidth - 4, x));
        const xs = [path.midX, path.midX - halfWidth - 8, path.midX + halfWidth + 8].map(clampX);
        const candidates = offsets.flatMap(offset => xs.map(x => ({ x, y: path.midY + offset })));
        const fit = candidates.find(({ x, y }) => {
          if (y < 12 || y > layout.height - 12) return false;
          return !occupied.some(box => x + halfWidth + 2 > box.left && x - halfWidth - 2 < box.right
            && y + 11 > box.top && y - 11 < box.bottom);
        });
        // The inspector still exposes every relationship when the canvas has no space for its label.
        if (!fit) continue;
        placements.set(index, { ...fit, width });
        occupied.push({ left: fit.x - halfWidth, right: fit.x + halfWidth, top: fit.y - 9, bottom: fit.y + 9 });
      }
      return placements;
    }

    function graphViewport(frame, { zoom, width, height, viewportRef, dragRef, t }) {
      return h('div', {
        ref: viewportRef,
        className: 'iprs-graph-viewport',
        tabIndex: 0,
        role: 'region',
        'aria-label': t('knowledgeGraph'),
        onPointerDown: (ev) => {
          if (ev.pointerType !== 'mouse' || ev.button !== 0 || ev.target.closest('button')) return;
          const el = ev.currentTarget;
          if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
          dragRef.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, left: el.scrollLeft, top: el.scrollTop };
        },
        onPointerMove: (ev) => {
          const drag = dragRef.current;
          if (!drag || drag.id !== ev.pointerId || ev.buttons !== 1) return;
          const dx = ev.clientX - drag.x;
          const dy = ev.clientY - drag.y;
          if (Math.abs(dx) + Math.abs(dy) < 4) return;
          const el = ev.currentTarget;
          if (!el.hasPointerCapture(ev.pointerId)) el.setPointerCapture(ev.pointerId);
          el.scrollLeft = drag.left - dx;
          el.scrollTop = drag.top - dy;
        },
        onPointerUp: () => { dragRef.current = null; },
        onPointerCancel: () => { dragRef.current = null; },
      }, h('div', { className: 'iprs-graph-stage', style: { width: width * zoom + 'px', height: height * zoom + 'px' } }, frame));
    }

    function DialecticalGraph({ nodes, edges, accentMap, speakerNameById, onFilterSpeaker, t, wide }) {
      const containerRef = React.useRef(null);
      const viewportRef = React.useRef(null);
      const dragRef = React.useRef(null);
      const [zoomPercent, setZoomPercent] = React.useState(100);
      const [width, setWidth] = React.useState(wide ? 860 : 396);
      const [hoveredId, setHoveredId] = React.useState('');
      const [selectedId, setSelectedId] = React.useState('');

      React.useEffect(() => {
        if (selectedId && !nodes.some(n => n.id === selectedId)) setSelectedId('');
        if (hoveredId && !nodes.some(n => n.id === hoveredId)) setHoveredId('');
      }, [nodes, selectedId, hoveredId]);

      React.useEffect(() => {
        const el = wide ? viewportRef.current : containerRef.current;
        if (!el || typeof ResizeObserver !== 'function') return undefined;
        const measure = () => {
          const w = el.clientWidth;
          if (w >= 200) setWidth(w);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
      }, [wide]);

      const defaultFocusId = React.useMemo(() => {
        const target = nodes.find(n => n.kind === 'synthesis') || nodes.find(n => n.kind === 'tension') || nodes[0];
        return target ? target.id : '';
      }, [nodes]);

      const activeId = hoveredId || selectedId;
      const inspectedNode = nodes.find(n => n.id === (selectedId || hoveredId || defaultFocusId)) || null;
      const nodeById = React.useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);

      const connectedSet = React.useMemo(() => {
        if (!activeId) return null;
        const set = new Set([activeId]);
        for (const e of edges) {
          if (e.from === activeId) set.add(e.to);
          if (e.to === activeId) set.add(e.from);
        }
        return set;
      }, [activeId, edges]);

      const layout = React.useMemo(
        () => computeGraphLayout(nodes, edges, width),
        [nodes, edges, width],
      );
      const paths = React.useMemo(() => edges.map(edge => {
        const from = layout.positions.get(edge.from);
        const to = layout.positions.get(edge.to);
        return from && to ? edgePathInfo(from, to, edge.kind, layout) : null;
      }), [edges, layout]);
      const edgeLabels = React.useMemo(() => placeEdgeLabels(edges, paths, layout), [edges, paths, layout]);

      const inspectedEdges = React.useMemo(() => {
        if (!inspectedNode) return [];
        return edges.filter(e => e.from === inspectedNode.id || e.to === inspectedNode.id);
      }, [inspectedNode, edges]);

      const markerSuffix = wide ? 'wide' : 'pane';

      const zoom = zoomPercent / 100;
      const frame = h('div', {
          ref: containerRef,
          className: 'iprs-graph-frame',
          style: wide ? { width: layout.width + 'px', height: layout.height + 'px', transform: `scale(${zoom})` } : { height: layout.height + 'px' },
          onClick: () => setSelectedId(''),
        },
        h('svg', {
          className: 'iprs-graph-svg',
          width: layout.width,
          height: layout.height,
          viewBox: `0 0 ${layout.width} ${layout.height}`,
          style: { width: layout.width + 'px', height: layout.height + 'px' },
        },
        h('defs', null,
          ['shifts', 'supports', 'derives'].map(k =>
            h('marker', {
              key: k,
              id: `iprs-arr-${markerSuffix}-${k}`,
              viewBox: '0 0 10 10',
              refX: '8.5',
              refY: '5',
              markerWidth: '5.5',
              markerHeight: '5.5',
              orient: 'auto-start-reverse',
            }, h('path', { d: 'M 0 1.5 L 8.5 5 L 0 8.5 z', fill: edgeStrokeColor(k) }))),
          h('marker', {
            id: `iprs-clash-dot-${markerSuffix}`,
            viewBox: '0 0 8 8',
            refX: '4',
            refY: '4',
            markerWidth: '5',
            markerHeight: '5',
          }, h('circle', { cx: '4', cy: '4', r: '3', fill: edgeStrokeColor('clashes') }))),
        edges.map((e, i) => {
          const path = paths[i];
          if (!path) return null;
          const isLinked = !activeId || e.from === activeId || e.to === activeId;
          const dash = e.kind === 'clashes' ? '5 4' : (e.kind === 'shifts' ? '3 3' : undefined);
          const isClash = e.kind === 'clashes';
          return h('path', {
            key: `edge-${i}`,
            d: path.d,
            fill: 'none',
            stroke: edgeStrokeColor(e.kind),
            strokeWidth: activeId && isLinked ? 2 : 1.5,
            strokeDasharray: dash,
            opacity: activeId ? (isLinked ? 0.96 : 0.2) : 0.88,
            markerStart: isClash ? `url(#iprs-clash-dot-${markerSuffix})` : undefined,
            markerEnd: isClash ? `url(#iprs-clash-dot-${markerSuffix})` : `url(#iprs-arr-${markerSuffix}-${e.kind})`,
          });
        })),
        h('div', { className: 'iprs-graph-nodes' },
          edges.map((e, i) => {
            const label = edgeLabels.get(i);
            const isLinked = !activeId || e.from === activeId || e.to === activeId;
            if (!label || !isLinked) return null;
            return h('span', {
              key: `elabel-${i}`,
              className: 'iprs-edge-pill',
              'data-kind': e.kind,
              style: { left: label.x + 'px', top: label.y + 'px', width: label.width + 'px' },
              title: e.label,
            }, e.label);
          }),
          nodes.map((node, i) => {
            const box = layout.positions.get(node.id);
            if (!box) return null;
            const primarySp = Array.isArray(node.speakers) && node.speakers.length > 0 ? node.speakers[0] : '';
            const accent = seatAccentFor(accentMap, primarySp, i);
            const isSelected = selectedId === node.id;
            const isDimmed = Boolean(connectedSet && !connectedSet.has(node.id));
            return h('button', {
              key: node.id,
              type: 'button',
              className: 'iprs-gnode',
              'data-kind': node.kind,
              'data-selected': String(isSelected),
              'data-dimmed': String(isDimmed),
              style: {
                left: box.cx + 'px',
                top: box.cy + 'px',
                width: box.w + 'px',
                height: box.h + 'px',
                '--iprs-accent': accent,
              },
              onMouseEnter: () => setHoveredId(node.id),
              onMouseLeave: () => setHoveredId(''),
              onClick: (ev) => {
                ev.stopPropagation();
                setSelectedId(prev => (prev === node.id ? '' : node.id));
              },
            },
            h('div', { className: 'iprs-gnode-top' },
              h('span', { className: 'iprs-gnode-kind' }, t(`nodeKind.${node.kind || 'position'}`)),
              node.status && node.status !== 'steady'
                ? h('span', { className: 'iprs-gnode-status', 'data-status': node.status }, t(`nodeStatus.${node.status}`))
                : null),
            h('div', { className: 'iprs-gnode-label', title: node.label }, node.label),
            h('div', { className: 'iprs-gnode-foot' },
              (node.speakers || []).slice(0, 3).map(spId => {
                const spName = speakerNameById.get(spId) || spId;
                const spAcc = seatAccentFor(accentMap, spId, i);
                return h('span', {
                  key: spId,
                  className: 'iprs-gnode-avatar',
                  style: { '--iprs-accent': spAcc },
                  title: spName,
                }, monogramOf(spName));
              })));
          })));

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        wide ? h('div', { className: 'iprs-zoom-controls', role: 'group', 'aria-label': t('graphZoom') },
          h('button', {
            type: 'button', className: 'iprs-link-btn', 'aria-label': t('zoomOut'),
            'aria-disabled': zoomPercent === 75,
            onClick: () => setZoomPercent(percent => Math.max(75, percent - 25)),
          }, '−'),
          h('button', {
            type: 'button', className: 'iprs-link-btn', title: t('zoomReset'),
            'aria-label': `${t('zoomReset')} · ${zoomPercent}%`,
            onClick: () => {
              setZoomPercent(100);
              viewportRef.current?.scrollTo(0, 0);
            },
          }, `${zoomPercent}%`),
          h('button', {
            type: 'button', className: 'iprs-link-btn', 'aria-label': t('zoomIn'),
            'aria-disabled': zoomPercent === 200,
            onClick: () => setZoomPercent(percent => Math.min(200, percent + 25)),
          }, '+')) : null,
        wide ? graphViewport(frame, { zoom, width: layout.width, height: layout.height, viewportRef, dragRef, t }) : frame,

        h('div', { className: 'iprs-graph-legend' },
          h('div', { className: 'iprs-legend-items' },
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'derives' }), t('edgeKind.derives')),
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'supports' }), t('edgeKind.supports')),
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'clashes' }), t('edgeKind.clashes')),
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'shifts' }), t('edgeKind.shifts'))),
          !selectedId && !hoveredId ? h('span', { className: 'iprs-hint-muted' }, t('inspectorDefaultHint')) : null),

        inspectedNode
          ? h('div', { className: 'iprs-inspector' },
              h('div', { className: 'iprs-inspector-head' },
                h('span', { className: 'iprs-inspector-title' }, inspectedNode.label),
                h('span', { className: 'iprs-tag', 'data-tone': inspectedNode.kind === 'tension' ? 'warn' : (inspectedNode.kind === 'synthesis' ? 'done' : 'neutral') },
                  t(`nodeKind.${inspectedNode.kind || 'position'}`))),
              inspectedNode.detail
                ? h('p', { className: 'iprs-inspector-detail' }, inspectedNode.detail)
                : null,
              inspectedEdges.length > 0
                ? h('div', { className: 'iprs-inspector-rels' },
                    inspectedEdges.map((e, idx) => {
                      const otherId = e.from === inspectedNode.id ? e.to : e.from;
                      const otherLabel = nodeById.get(otherId)?.label || otherId;
                      const sym = e.kind === 'clashes' ? '⇄' : (e.from === inspectedNode.id ? '→' : '←');
                      return h('div', { key: 'rel-' + idx },
                        `${sym} ${t(`edgeKind.${e.kind}`)}${e.label ? ` (${e.label})` : ''}: ${otherLabel}`);
                    }))
                : null,
              Array.isArray(inspectedNode.speakers) && inspectedNode.speakers.length > 0
                ? h('div', { className: 'iprs-inspector-links' },
                    inspectedNode.speakers.map((spId, idx) => {
                      const spName = speakerNameById.get(spId) || spId;
                      const acc = seatAccentFor(accentMap, spId, idx);
                      return h('button', {
                        key: spId,
                        type: 'button',
                        className: 'iprs-link-btn',
                        style: { '--iprs-accent': acc },
                        onClick: () => onFilterSpeaker(spId),
                      }, `${spName} · ${t('filterBySpeaker')}`);
                    }))
                : null)
          : null);
    }

    function canonicalAxisId(axis) {
      if (!axis) return '';
      if (typeof axis.id === 'string' && axis.id !== '') return axis.id;
      return `${axis.left || ''}::${axis.right || ''}`;
    }

    /** Pixel-measured Bipolar Tension Spectrum — strictly aligns drift only across identical axis & explicit coordinates. */
    function StanceSpectrum({ board, prevBoard, accentMap, onSelectSpeaker, t }) {
      const railRef = React.useRef(null);
      const [trackPx, setTrackPx] = React.useState(340);

      React.useEffect(() => {
        const el = railRef.current;
        if (!el || typeof ResizeObserver !== 'function') return undefined;
        const measure = () => {
          const w = Math.round(el.getBoundingClientRect().width);
          if (w >= 140) setTrackPx(w);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
      }, []);

      const stances = Array.isArray(board.stances) ? board.stances : [];
      const positioned = stances.filter(s => typeof s.position === 'number' && Number.isFinite(s.position));
      const unpositioned = stances.filter(s => typeof s.position !== 'number' || !Number.isFinite(s.position));
      if (!board.tensionAxis && positioned.length === 0) return null;

      const curAxis = canonicalAxisId(board.tensionAxis);
      const prevAxis = prevBoard ? canonicalAxisId(prevBoard.tensionAxis) : '';
      const sameAxis = Boolean(curAxis !== '' && prevAxis !== '' && curAxis === prevAxis);

      const prevPosBySpeaker = new Map();
      if (sameAxis && prevBoard && Array.isArray(prevBoard.stances)) {
        for (const ps of prevBoard.stances) {
          if (typeof ps.position === 'number' && Number.isFinite(ps.position)) {
            prevPosBySpeaker.set(ps.id || ps.name, ps.position);
          }
        }
      }

      const placed = positioned.map((s, idx) => {
        const rawPos = Math.max(0, Math.min(100, Math.round(s.position)));
        const visualPos = Math.max(8, Math.min(92, rawPos));
        const key = s.id || s.name;
        const rawPrev = prevPosBySpeaker.get(key);
        const visualPrev = typeof rawPrev === 'number' ? Math.max(8, Math.min(92, Math.round(rawPrev))) : undefined;
        const shortName = s.name.split(/[\s（(]+/u)[0] || s.name;
        const pinWidth = Math.min(trackPx, 34 + Array.from(shortName).reduce(
          (width, char) => width + (char.charCodeAt(0) > 127 ? 12 : 9), 0,
        ));
        const pointPx = (visualPos / 100) * trackPx;
        const centerPx = Math.max(pinWidth / 2, Math.min(trackPx - pinWidth / 2, pointPx));
        return {
          ...s,
          shortName,
          rawPos,
          pos: visualPos,
          rawPrev,
          prevPos: visualPrev,
          pinWidth,
          pointPx,
          centerPx,
          accent: seatAccentFor(accentMap, s.id, idx),
        };
      });

      // Pixel-width collision-free vertical lane assignment
      const laneRightEdge = [];
      const laneOfKey = new Map();
      const sorted = [...placed].sort((a, b) => (a.centerPx - a.pinWidth / 2) - (b.centerPx - b.pinWidth / 2));
      for (const item of sorted) {
        const leftPx = item.centerPx - item.pinWidth / 2;
        const rightPx = item.centerPx + item.pinWidth / 2;
        let assigned = 0;
        while (true) {
          const occupiedEnd = laneRightEdge[assigned];
          if (occupiedEnd === undefined || leftPx >= occupiedEnd + 8) {
            laneRightEdge[assigned] = rightPx;
            laneOfKey.set(item.id || item.name, assigned);
            break;
          }
          assigned += 1;
        }
      }
      const laneCount = Math.max(1, laneRightEdge.length);
      const itemLanes = [];
      for (let i = 0; i < laneCount; i++) {
        itemLanes.push(placed.filter(p => laneOfKey.get(p.id || p.name) === i));
      }

      return h('div', { className: 'iprs-spectrum' },
        board.tensionAxis
          ? h('div', { className: 'iprs-spec-poles' },
              h('span', null, `◄ ${board.tensionAxis.left}`),
              h('span', { className: 'iprs-spec-pole-right' }, `${board.tensionAxis.right} ►`))
          : null,
        h('div', { className: 'iprs-spec-track-wrap' },
          h('div', { ref: railRef, className: 'iprs-spec-rail' }, h('div', { className: 'iprs-spec-mid' })),
          itemLanes.map((laneItems, laneIdx) =>
            h('div', { key: 'lane-' + laneIdx, className: 'iprs-spec-lane' },
              laneItems.map(item => {
                const moved = item.rawPrev !== undefined && Math.abs(item.rawPos - item.rawPrev) >= 4;
                const driftMin = moved ? Math.min(item.pos, item.prevPos) : 0;
                const driftW = moved ? Math.abs(item.pos - item.prevPos) : 0;
                const driftTitle = moved
                  ? `${item.name}: ${t('driftDelta', { delta: Math.abs(item.rawPos - item.rawPrev), prev: prevBoard.round })}`
                  : `${item.name}: ${item.stance}`;
                return h(React.Fragment, { key: item.id || item.name },
                  moved
                    ? h('span', {
                        className: 'iprs-spec-drift',
                        style: { left: driftMin + '%', width: driftW + '%', '--iprs-accent': item.accent },
                      })
                    : null,
                  moved
                    ? h('span', {
                        className: 'iprs-spec-ghost',
                        style: { left: item.prevPos + '%', '--iprs-accent': item.accent },
                      })
                    : null,
                  Math.abs(item.pointPx - item.centerPx) > 4
                    ? h('span', {
                        className: 'iprs-spec-anchor', 'aria-hidden': 'true',
                        style: { left: item.pos + '%', '--iprs-accent': item.accent },
                      })
                    : null,
                  h('button', {
                    type: 'button',
                    className: 'iprs-spec-pin',
                    title: driftTitle,
                    'aria-label': `${item.name} · ${item.rawPos}/100`,
                    style: { left: item.centerPx + 'px', width: item.pinWidth + 'px', '--iprs-accent': item.accent },
                    onClick: () => item.id && onSelectSpeaker(item.id),
                  },
                  h('span', { className: 'iprs-spec-pin-badge' }, monogramOf(item.name)),
                  h('span', { className: 'iprs-spec-pin-name' }, item.shortName)));
              })))),
        unpositioned.length > 0
          ? h('div', { className: 'iprs-spec-unpos' },
              `${t('unpositionedLabel')} ${unpositioned.map(s => s.name).join(' · ')}`)
          : null);
    }

    function StatementRow({ statement, accent, isLast, isLive, t, collapsed, onToggleTurn, turnRef, turnKey }) {
      const [copyState, setCopyState] = React.useState('idle');
      const isOk = statement.status === 'ok';
      const hasTldr = typeof statement.tldr === 'string' && statement.tldr.trim() !== '';
      const hasFallback = isOk && statement.assignedProvider !== '' && statement.model === '';
      const displayModel = isOk
        ? (statement.model !== '' ? shortModelName(statement.model) : (hasFallback ? t('modelFallback') : ''))
        : '';

      const onCopy = () => {
        const text = `【${statement.name}】${statement.action ? `【${statement.action}】` : ''}\n${statement.body}${hasTldr ? `\nTL;DR: ${statement.tldr}` : ''}`;
        copyText(text, (ok) => {
          setCopyState(ok ? 'copied' : 'error');
          setTimeout(() => setCopyState('idle'), 1600);
        });
      };

      const copyLabel = copyState === 'copied'
        ? t('copiedTurn')
        : (copyState === 'error' ? t('copyFailed') : t('copyTurn'));

      return h('article', {
        ref: turnRef,
        tabIndex: -1,
        className: 'iprs-turn',
        style: { '--iprs-accent': accent },
        'data-speaker': statement.id,
        'data-turn-key': turnKey,
      },
      h('div', { className: 'iprs-rail' },
        h('div', { className: 'iprs-avatar', title: statement.name }, monogramOf(statement.name)),
        isLast ? null : h('div', { className: 'iprs-stem' })),
      h('div', { className: 'iprs-turn-main' },
        h('div', { className: 'iprs-turn-head' },
          h('div', { className: 'iprs-turn-id' },
            h('span', { className: 'iprs-speaker-name' }, statement.name),
            statement.action
              ? h('span', { className: 'iprs-tag', 'data-tone': actionToneOf(statement.action) }, statement.action)
              : null,
            displayModel
              ? h('span', { className: 'iprs-model-txt', title: statement.model || displayModel }, displayModel)
              : null),
          isOk
            ? h('div', { className: 'iprs-turn-actions' },
                !isLive && onToggleTurn && hasTldr
                  ? h('button', { type: 'button', className: 'iprs-icon-btn', onClick: onToggleTurn }, collapsed ? t('expandTurn') : t('collapseTurn'))
                  : null,
                h('button', {
                  type: 'button',
                  className: 'iprs-icon-btn',
                  'data-tone': copyState === 'error' ? 'error' : undefined,
                  onClick: onCopy,
                }, copyLabel))
            : null),
        isOk
          ? (collapsed && hasTldr
              ? h('div', { className: 'iprs-tldr-box' }, h('strong', null, 'TL;DR'), statement.tldr)
              : h(React.Fragment, null,
                  h('div', { className: 'iprs-speech' }, h(RichBody, { text: statement.body, t })),
                  hasTldr ? h('div', { className: 'iprs-tldr-box' }, h('strong', null, 'TL;DR'), statement.tldr) : null))
          : h('div', { className: 'iprs-tldr-box' }, `${t('absent')}${statement.body ? `: ${statement.body}` : ''}`)));
    }

    function ThinkingRow({ speaker, accent, t }) {
      const sec = useElapsedSeconds(true);
      return h('article', {
        className: 'iprs-turn',
        style: { '--iprs-accent': accent },
        'data-speaker': speaker.id,
      },
      h('div', { className: 'iprs-rail' },
        h('div', { className: 'iprs-avatar', 'data-speaking': 'true' }, monogramOf(speaker.name))),
      h('div', { className: 'iprs-turn-main' },
        h('div', { className: 'iprs-turn-head' },
          h('div', { className: 'iprs-turn-id' },
            h('span', { className: 'iprs-speaker-name' }, speaker.name),
            h(ShimmerLabel, { text: `${t('thinking')} ${sec}s` }))),
        h('div', { className: 'iprs-skel-stack' },
          h('div', { className: 'iprs-skel-line', style: { width: '92%' } }),
          h('div', { className: 'iprs-skel-line', style: { width: '76%' } }),
          h('div', { className: 'iprs-skel-line', style: { width: '54%' } }))));
    }

    function RoundAnchorCard(props) {
      const projHook = typeof props.useProjection === 'function' ? props.useProjection : NOOP_HOOK;
      const projection = projHook(PROJECTION_KEY) || props.projection;

      const [liveUpdate, setLiveUpdate] = React.useState(null);
      const rpcRef = React.useRef(null);
      rpcRef.current = props.connection && props.connection.rpc && typeof props.connection.rpc.call === 'function'
        ? props.connection.rpc
        : null;
      const srRef = React.useRef(null);
      srRef.current = props.sidebarRight || null;
      const autoOpenedRef = React.useRef('');
      const hasRpc = rpcRef.current !== null;
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
      const callId = props.callId;
      const live = liveUpdate?.sessionId === sessionId && liveUpdate.callId === callId
        ? liveUpdate.snapshot : null;

      React.useEffect(() => {
        if (props.phase !== 'start' || !props.callId) return undefined;
        if (autoOpenedRef.current?.sessionId !== sessionId || autoOpenedRef.current?.callId !== callId) {
          autoOpenedRef.current = { sessionId, callId };
          const sr = srRef.current;
          try {
            if (sr && typeof sr.openTab === 'function') {
              const mounted = sr.mounted && typeof sr.mounted.getSnapshot === 'function'
                ? sr.mounted.getSnapshot()
                : true;
              if (mounted) sr.openTab(TAB_KIND, { params: { tab: 'stream', liveCallId: props.callId } });
            }
          } catch {}
        }
        if (!hasRpc) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        (async () => {
          let revision = 0;
          while (!cancelled && !controller.signal.aborted) {
            const rpc = rpcRef.current;
            if (!rpc || typeof rpc.call !== 'function') break;
            const prevRev = revision;
            const startedAt = Date.now();
            try {
              const res = await rpc.call(RPC_CHANNEL, 'watch', { sessionId, callId: props.callId, revision }, controller.signal);
              if (cancelled || controller.signal.aborted) break;
              if (!res || res.ok !== true) {
                if (res?.error?.code === 'roundtable-sidebar/forbidden'
                    || res?.error?.code === 'roundtable-sidebar/invalid-request') break;
                await new Promise(resolve => setTimeout(resolve, 750));
                continue;
              }
              const value = res.value;
              if (value?.snapshot) setLiveUpdate({ sessionId, callId, snapshot: value.snapshot });
              if (value && typeof value.revision === 'number') revision = value.revision;
              if (value && (value.state === 'settled' || (value.state === undefined && value.active === false))) break;
              if (Date.now() - startedAt < 250 && revision <= prevRev) {
                await new Promise(resolve => setTimeout(resolve, 750));
              }
            } catch (error) {
              if (cancelled || controller.signal.aborted || permanentWatchError(error)) break;
              await new Promise(resolve => setTimeout(resolve, 750));
            }
          }
        })();
        return () => {
          cancelled = true;
          controller.abort();
        };
      }, [props.phase, props.callId, sessionId, hasRpc]);

      const t = props.t;
      const style = h('style', null, CSS);
      const { accentMap } = React.useMemo(
        () => buildAccentMap(projection?.roster, projection?.rounds, null),
        [projection?.roster, projection?.rounds],
      );

      const openWorkbench = (params) => {
        try {
          srRef.current?.openTab?.(TAB_KIND, { params });
        } catch {}
      };

      if (props.phase === 'preparing') {
        return h('section', { className: 'iprs-anchor', 'data-tool': ROUND_TOOL }, style,
          h('div', { className: 'iprs-meta-line' }, t('preparing')));
      }

      if (props.phase === 'start') {
        const args = parseArgs(props.block?.argsRaw) ?? {};
        const speakers = Array.isArray(args.speakers)
          ? args.speakers.filter(s => s && typeof s.name === 'string')
          : [];
        const liveStatements = live && Array.isArray(live.statements) ? live.statements : [];
        const byId = new Map(liveStatements.map(s => [s.id, s]));
        const activeId = live && typeof live.activeSpeakerId === 'string' ? live.activeSpeakerId : '';
        const mode = (live && live.mode) || args.mode || 'free';
        const roundLabel = live && typeof live.round === 'number'
          ? t('round', { n: live.round })
          : t('roundPending');

        return h('section', { className: 'iprs-anchor', 'data-tool': ROUND_TOOL }, style,
          h('div', { className: 'iprs-anchor-head' },
            h('div', { className: 'iprs-meta-line' },
              h('span', { className: 'iprs-live-dot' }),
              h('span', null, `${t('liveBadge')} · ${roundLabel} · ${t(`mode.${mode}`)}${speakers.length > 0 ? ` · ${t('progressCount', { done: liveStatements.length, total: speakers.length })}` : ''}`)),
            h('button', {
              type: 'button',
              className: 'iprs-link-btn',
              onClick: () => openWorkbench({ tab: 'stream', round: live?.round }),
            }, t('openLiveSidebar'))),
          (live?.question || args.question)
            ? h('div', { className: 'iprs-question-sm' }, live?.question || args.question)
            : null,
          speakers.length > 0
            ? h('div', { className: 'iprs-tldr-list' },
                speakers.map((s, i) => {
                  const st = byId.get(s.id);
                  const accent = seatAccentFor(accentMap, s.id, i);
                  const speaking = !st && activeId !== '' && s.id === activeId;
                  return h('button', {
                    key: (s.id || 's') + ':' + i,
                    type: 'button',
                    className: 'iprs-tldr-row',
                    style: { '--iprs-accent': accent },
                    onClick: () => openWorkbench({ tab: 'stream', round: live?.round, speakerId: s.id }),
                  },
                  h('span', { className: 'iprs-mini-badge', 'data-speaking': speaking ? 'true' : undefined }, monogramOf(s.name)),
                  h('div', { className: 'iprs-tldr-text' },
                    h('span', { className: 'iprs-tldr-name' }, s.name),
                    st && st.action ? h('span', { className: 'iprs-tag', 'data-tone': actionToneOf(st.action) }, st.action) : null,
                    st
                      ? (st.status === 'ok' ? snippetTldr(st) : t('absent'))
                      : (speaking ? h(ShimmerLabel, { text: t('thinking') }) : s.stance)));
                }))
            : h('div', { className: 'iprs-tldr-text' }, h(ShimmerLabel, { text: t('gathering') })));
      }

      const meta = extractMeta(props.block, ROUND_META_KIND);
      if (meta === null) {
        const args = parseArgs(props.block?.call?.argsRaw) ?? {};
        return h('section', { className: 'iprs-anchor', 'data-tool': ROUND_TOOL }, style,
          h('div', { className: 'iprs-meta-line' },
            `${props.block?.isError ? t('failed') : t('roundPending')}${args.mode ? ` · ${t(`mode.${args.mode}`)}` : ''}`),
          h('div', { className: 'iprs-tldr-text' }, resultText(props.block)));
      }

      return h('section', { className: 'iprs-anchor', 'data-tool': ROUND_TOOL }, style,
        h('div', { className: 'iprs-anchor-head' },
          h('div', { className: 'iprs-meta-line' },
            `${t('round', { n: meta.round })} · ${t(`mode.${meta.mode}`)} · ${t('speakersCount', { n: meta.statements.length })}`),
          h('button', {
            type: 'button',
            className: 'iprs-link-btn',
            onClick: () => openWorkbench({ round: meta.round, tab: 'stream' }),
          }, t('openSidebar'))),
        meta.question ? h('div', { className: 'iprs-question-sm' }, meta.question) : null,
        h('div', { className: 'iprs-tldr-list' },
          meta.statements.map((st, i) => {
            const accent = seatAccentFor(accentMap, st.id, i);
            return h('button', {
              key: (st.id || 's') + ':' + i,
              type: 'button',
              className: 'iprs-tldr-row',
              style: { '--iprs-accent': accent },
              onClick: () => openWorkbench({ round: meta.round, tab: 'stream', speakerId: st.id }),
            },
            h('span', { className: 'iprs-mini-badge' }, monogramOf(st.name)),
            h('div', { className: 'iprs-tldr-text' },
              h('span', { className: 'iprs-tldr-name' }, st.name),
              st.action ? h('span', { className: 'iprs-tag', 'data-tone': actionToneOf(st.action) }, st.action) : null,
              st.status === 'ok' ? snippetTldr(st) : t('absent')));
          })));
    }

    function BoardSyncCard(props) {
      const srRef = React.useRef(null);
      srRef.current = props.sidebarRight || null;
      const t = props.t;
      const style = h('style', null, CSS);
      const openInsights = (round) => {
        try {
          srRef.current?.openTab?.(TAB_KIND, { params: { round, tab: 'insights' } });
        } catch {}
      };
      if (props.phase === 'preparing' || props.phase === 'start') {
        return h('section', { className: 'iprs-board-strip', 'data-tool': BOARD_TOOL }, style,
          h('span', { className: 'iprs-board-strip-title' }, t('preparing')));
      }
      const meta = extractMeta(props.block, BOARD_META_KIND);
      if (meta === null) {
        return h('section', { className: 'iprs-board-strip', 'data-tool': BOARD_TOOL, 'data-tone': 'error' }, style,
          h('div', { className: 'iprs-board-strip-info' },
            h('span', { className: 'iprs-board-strip-title' }, t('boardFailed')),
            resultText(props.block)
              ? h('span', { className: 'iprs-board-strip-sub' }, resultText(props.block))
              : null));
      }
      return h('section', { className: 'iprs-board-strip', 'data-tool': BOARD_TOOL }, style,
        h('div', { className: 'iprs-board-strip-info' },
          h('span', { className: 'iprs-board-strip-title' },
            h('span', null, t('boardSynced', { n: meta.round })),
            h('span', { className: 'iprs-board-strip-counts' }, t('boardCounts', {
              stances: Array.isArray(meta.stances) ? meta.stances.length : 0,
              checks: Array.isArray(meta.factChecks) ? meta.factChecks.length : 0,
            }))),
          meta.coreContradiction
            ? h('span', { className: 'iprs-board-strip-sub' }, meta.coreContradiction)
            : null),
        h('button', {
          type: 'button',
          className: 'iprs-link-btn',
          onClick: () => openInsights(meta.round),
        }, t('openInsights')));
    }

    function HeaderBoardButton(props) {
      const projHook = typeof props.useProjection === 'function' ? props.useProjection : NOOP_HOOK;
      const projection = projHook(PROJECTION_KEY) || props.projection;
      const rounds = projection && Array.isArray(projection.rounds) ? projection.rounds : [];
      if (rounds.length === 0) return null;
      const latestRound = rounds[rounds.length - 1]?.round || rounds.length;
      const style = h('style', null, CSS);
      return h(React.Fragment, null,
        style,
        h('button', {
          type: 'button',
          className: 'iprs-header-pill',
          onClick: () => props.openBoard?.(latestRound),
        }, props.t('headerPill', { n: latestRound })));
    }

    function WorkbenchTitle(props) {
      const projHook = typeof props.useProjection === 'function' ? props.useProjection : NOOP_HOOK;
      const projection = projHook(PROJECTION_KEY) || props.projection;
      const rounds = projection && Array.isArray(projection.rounds) ? projection.rounds : [];
      const latestRound = rounds.length > 0 ? (rounds[rounds.length - 1]?.round || rounds.length) : 0;
      return h('span', null, latestRound > 0 ? props.t('tabTitleRound', { n: latestRound }) : props.t('tabTitle'));
    }

    const reportEscape = value => String(value ?? '').replace(/[&<>"']/gu,
      char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

    function reportLink(label, href) {
      return `<a href="${reportEscape(href)}">${reportEscape(label)}</a>`;
    }

    function reportExternalLink(label, href) {
      const url = URL.canParse(href) ? new URL(href) : null;
      if (url?.protocol !== 'http:' && url?.protocol !== 'https:') return reportEscape(label);
      return `<a href="${reportEscape(url.href)}" rel="noopener noreferrer" referrerpolicy="no-referrer">${reportEscape(label)}</a>`;
    }

    function sourceUrl(text) {
      let href = text.replace(/[.,;:!?。，；！？）\]]+$/u, '');
      while (href.endsWith(')') && href.split(')').length > href.split('(').length) {
        href = href.slice(0, -1);
      }
      return href;
    }

    function reportInline(text) {
      const token = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/(?:(?![,;]https?:\/\/)[^\s<>，；、。])+)/gu;
      let end = 0;
      let html = '';
      for (const match of text.matchAll(token)) {
        html += reportEscape(text.slice(end, match.index));
        const part = match[0];
        if (part[0] === '`') html += `<code>${reportEscape(part.slice(1, -1))}</code>`;
        else if (part.startsWith('**')) html += `<strong>${reportEscape(part.slice(2, -2))}</strong>`;
        else if (part[0] === '*') html += `<em>${reportEscape(part.slice(1, -1))}</em>`;
        else if (part[0] === '[') {
          const split = part.lastIndexOf('](');
          html += reportExternalLink(part.slice(1, split), part.slice(split + 2, -1));
        } else {
          const url = sourceUrl(part);
          html += reportExternalLink(url, url) + reportEscape(part.slice(url.length));
        }
        end = match.index + part.length;
      }
      return html + reportEscape(text.slice(end));
    }

    function reportMarkdown(text) {
      return String(text ?? '').split(/^```[^\n]*\n([\s\S]*?)^```[ \t]*(?=\r?$)/gmu)
        .map((part, index) => {
          if (index % 2) return `<pre><code>${reportEscape(part)}</code></pre>`;
          return part.split(/\r?\n\s*\r?\n/u).filter(block => block.trim()).map(block => {
            const lines = block.trim().split(/\r?\n/u);
            const heading = lines.length === 1 && /^#{1,6}\s+(.+)$/u.exec(lines[0]);
            if (heading) return `<h5>${reportInline(heading[1])}</h5>`;
            for (const [pattern, tag] of [[/^\s*[-*+]\s+/u, 'ul'], [/^\s*\d+[.)]\s+/u, 'ol']]) {
              if (lines.every(line => pattern.test(line))) {
                return `<${tag}>${lines.map(line => `<li>${reportInline(line.replace(pattern, ''))}</li>`).join('')}</${tag}>`;
              }
            }
            return `<p>${lines.map(reportInline).join('<br>')}</p>`;
          }).join('');
        }).join('');
    }

    function reportGraphSvg(board, t) {
      const nodes = board?.graphNodes || [];
      const edges = board?.graphEdges || [];
      if (!nodes.length) return '';
      const layout = computeGraphLayout(nodes, edges, 900);
      const colors = { supports: 'seagreen', clashes: 'firebrick', derives: 'slategray', shifts: 'royalblue' };
      const paths = edges.map(edge => {
        const from = layout.positions.get(edge.from);
        const to = layout.positions.get(edge.to);
        return from && to ? edgePathInfo(from, to, edge.kind, layout) : null;
      });
      const labels = placeEdgeLabels(edges, paths, layout);
      const legend = Object.keys(colors).map((kind, index) =>
        `<text x="${28 + index * 210}" y="${layout.height + 20}" fill="${colors[kind]}">${reportEscape(t(`edgeKind.${kind}`))}</text>`).join('');
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height + 42}" width="${layout.width}" height="${layout.height + 42}" role="img" aria-label="${reportEscape(t('knowledgeGraph'))}" font-family="system-ui, sans-serif" font-size="14">
        <defs>${Object.entries(colors).map(([kind, color]) => `<marker id="arrow-${board.round}-${kind}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="${color}"/></marker>`).join('')}</defs>
        <rect width="100%" height="100%" fill="white"/>
        ${edges.map((edge, i) => paths[i] ? `<path d="${paths[i].d}" fill="none" stroke="${colors[edge.kind] || 'slategray'}" stroke-width="2"${edge.kind === 'clashes' ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#arrow-${board.round}-${Object.hasOwn(colors, edge.kind) ? edge.kind : 'derives'})"><title>${reportEscape(edge.label || t(`edgeKind.${edge.kind}`))}</title></path>` : '').join('')}
        ${nodes.map(node => {
          const { cx, cy, w, h } = layout.positions.get(node.id);
          const chars = Array.from(node.label);
          const lines = [];
          while (chars.length) lines.push(chars.splice(0, Math.floor((w - 18) / 15)).join(''));
          return `<g><title>${reportEscape([node.label, node.detail].filter(Boolean).join(' · '))}</title><rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="9" fill="whitesmoke" stroke="slategray"/>
          <text x="${cx}" y="${cy + 5 - (Math.min(3, lines.length) - 1) * 9}" text-anchor="middle" fill="black" font-weight="600">${lines.slice(0, 3).map((line, i) => `<tspan x="${cx}" dy="${i ? 18 : 0}">${reportEscape(line)}${i === 2 && lines.length > 3 ? '…' : ''}</tspan>`).join('')}</text></g>`;
        }).join('')}
        ${edges.map((edge, i) => {
          const label = labels.get(i);
          if (!label) return '';
          const chars = Array.from(edge.label);
          const max = Math.floor((label.width - 8) / 12);
          const visible = chars.length > max ? chars.slice(0, max).join('') + '…' : edge.label;
          return `<g><title>${reportEscape(edge.label)}</title><rect x="${label.x - label.width / 2}" y="${label.y - 9}" width="${label.width}" height="18" rx="8" fill="white" stroke="gainsboro"/><text x="${label.x}" y="${label.y + 4}" fill="black" text-anchor="middle" font-size="11">${reportEscape(visible)}</text></g>`;
        }).join('')}${legend}</svg>`;
    }

    function reportDocument(title, content, t) {
      return `<!doctype html><html lang="${reportEscape(t('reportLang'))}"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
        <title>${reportEscape(title)}</title><style>
        body{font:16px/1.65 system-ui,sans-serif;color:black;background:white;max-width:60rem;padding:clamp(1rem,4vw,3rem);margin:auto;overflow-wrap:anywhere}
        h1,h2,h3,h4{line-height:1.27} h2{border-bottom:1px solid gainsboro;padding-bottom:.35rem;margin-top:2rem}
        p,ul,ol{margin:.65rem 0 1rem} nav,article,aside,details,.round{padding:.75rem 1rem;border:1px solid gainsboro;border-radius:8px;margin:1rem 0}
        blockquote{white-space:pre-wrap;margin:.5rem 0;padding-inline-start:.75rem;border-inline-start:2px solid gainsboro}
        small{color:dimgray} a{color:darkblue;text-underline-offset:.18em} summary{cursor:pointer;font-weight:600}
        svg{display:block;max-width:100%;height:auto} pre{white-space:pre-wrap;background:whitesmoke;padding:.65rem}
        nav a{display:inline-block;margin-inline-end:1rem} .meta{color:dimgray} :target{outline:2px solid darkblue;outline-offset:.25rem}
        @media print{body{padding:0} h2,h3,h4,summary{break-after:avoid} svg{break-inside:avoid}}
        </style><main><h1>${reportEscape(title)}</h1>${content}</main></html>`;
    }

    function archiveReport(projection, t) {
      const { topic, rounds, boards } = projection;
      const boardFor = new Map(boards.map(board => [board.round, board]));
      const latest = boards.at(-1);
      const heading = (key, id) => `<h2 id="${id}">${reportEscape(t(key))}</h2>`;
      const sections = [['reportPanel', 'panel'], ['reportStanceHistory', 'stances'], ['tabStream', 'rounds'], ['knowledgeGraph', 'graph'], ['factChecksTitle', 'checks']];
      const roundsNav = rounds.map(r => reportLink(t('round', { n: r.round }), `#r${r.round}`)).join(' ');
      const nav = `<nav>${sections.map(([key, id]) => reportLink(t(key), '#' + id)).join(' ')}<div>${roundsNav}</div></nav>`;
      const seats = new Map();
      for (const r of rounds) {
        for (const s of r.panel || r.statements) if (!seats.has(s.id)) seats.set(s.id, { ...s, round: r.round });
      }
      const panel = heading('reportPanel', 'panel') + `<p class="meta">${reportEscape(t('reportSimulated'))}</p>` +
        [...seats.values()].map(s => `<article><h3>${reportEscape(s.name)}</h3>${reportMarkdown(s.introduction || '')}
        ${reportMarkdown(s.stance)}${reportLink(t('round', { n: s.round }), `#r${s.round}-${s.id}`)}</article>`).join('');
      const stanceHistory = heading('reportStanceHistory', 'stances') + [...seats.values()].map(seat => {
        const entries = boards.flatMap(board => (board.stances || []).filter(s => s.id ? s.id === seat.id : s.name === seat.name)
          .map(s => {
            const speechRound = rounds.find(r => r.round === board.round);
            const suffix = speechRound?.statements.some(st => st.id === seat.id) ? '-' + seat.id : '';
            return `<li>${reportLink(t('round', { n: board.round }), `#r${board.round}${suffix}`)} · ${reportEscape(t(`shift.${s.shift || 'unchanged'}`))}
              ${Number.isFinite(s.position) && board.tensionAxis ? `<small>(${s.position}/100 · ${reportEscape(board.tensionAxis.left)} ↔ ${reportEscape(board.tensionAxis.right)})</small>` : ''}
              ${reportMarkdown(s.stance)}${reportMarkdown(s.delta)}</li>`;
          }));
        const ending = [...boards].reverse().flatMap(board => board.stances || [])
          .find(s => s.id ? s.id === seat.id : s.name === seat.name);
        return `<details><summary>${reportEscape(seat.name)}${ending ? ' · ' + reportEscape(ending.stance) : ''}</summary>
          <p><strong>${reportEscape(t('reportOpeningStance'))}</strong> ${reportEscape(seat.stance)}</p>
          ${entries.length ? `<ol>${entries.join('')}</ol>` : `<p>${reportEscape(t('reportUnavailable'))}</p>`}</details>`;
      }).join('');
      const speeches = heading('tabStream', 'rounds') + rounds.map(r => {
        const board = boardFor.get(r.round);
        const context = r.context || {};
        return `<section class="round" id="r${r.round}"><h3>${reportEscape(t('round', { n: r.round }))} · ${reportEscape(r.question)}</h3>
          ${context.rosterDecision ? `<h4>${reportEscape(t('reportRosterDecision'))}</h4>${reportMarkdown(context.rosterDecision)}` : ''}
          ${context.direction ? `<h4>${reportEscape(t('reportDirection'))}</h4>${reportMarkdown(context.direction)}` : ''}
          ${context.userInput ? `<aside><strong>${reportEscape(t('reportUserInput'))}</strong><blockquote>${reportEscape(context.userInput)}</blockquote></aside>` : ''}
          ${board ? `${reportMarkdown(board.synthesis)}${reportMarkdown(board.coreContradiction)}
            ${board.blindSpots?.length ? `<h4>${reportEscape(t('blindSpots'))}</h4>${board.blindSpots.map(reportMarkdown).join('')}` : ''}
            ${board.nextQuestion ? `<h4>${reportEscape(t('reportNextQuestion'))}</h4>${reportMarkdown(board.nextQuestion)}` : ''}
            ${reportLink(t('knowledgeGraph'), `#graph-r${r.round}`)}` : `<p class="meta">${reportEscape(t('reportBoardPending'))}</p>`}
          ${r.statements.map(s => {
            const model = s.model || (s.status === 'failed' ? t('rosterFailed') : (s.assignedProvider ? t('modelFallback') : t('reportModelUnknown')));
            return `<article id="r${r.round}-${reportEscape(s.id)}"><h4>${reportEscape(s.name)} <small>${reportEscape(s.action)}</small></h4>
              <p class="meta">${reportEscape(model)}</p>${s.tldr ? `<strong>${reportEscape(s.tldr)}</strong>` : ''}${reportMarkdown(s.body)}
              ${s.body ? `<details><summary>${reportEscape(t('reportOriginal'))}</summary><pre>${reportEscape(s.body)}</pre></details>` : ''}</article>`;
          }).join('')}</section>`;
      }).join('') + (projection.report?.userInput ? `<aside><strong>${reportEscape(t('reportClosingInput'))}</strong><blockquote>${reportEscape(projection.report.userInput)}</blockquote></aside>` : '');
      const graphs = heading('knowledgeGraph', 'graph') + (latest ? [latest, ...boards.slice(0, -1)].map(board => {
        const svg = reportGraphSvg(board, t);
        const byId = new Map((board.graphNodes || []).map(node => [node.id, node]));
        return `<details id="graph-r${board.round}"${board === latest ? ' open' : ''}><summary>${reportEscape(t('round', { n: board.round }))}${board === latest ? ' · ' + reportEscape(t('reportLatestGraph')) : ''}</summary>
          ${svg || `<pre>${reportEscape(board.graph)}</pre>`}
          ${[...byId.values()].map(node => `<p><strong>${reportEscape(node.label)}</strong> ${reportEscape(node.detail)}</p>`).join('')}
          ${(board.graphEdges || []).map(edge => `<p>${reportEscape(byId.get(edge.from)?.label)} → ${reportEscape(byId.get(edge.to)?.label)} · ${reportEscape(t(`edgeKind.${edge.kind}`))} ${reportEscape(edge.label)}</p>`).join('')}</details>`;
      }).join('') : `<p>${reportEscape(t('reportUnavailable'))}</p>`);
      const ledger = new Map();
      for (const b of boards) {
        (b.factChecks || []).forEach((fc, i) => {
          const key = fc.id || fc.claim.trim();
          if (!ledger.has(key)) ledger.set(key, []);
          ledger.get(key).push({ ...fc, round: b.round, anchor: `check-r${b.round}-${i + 1}` });
        });
      }
      const checks = heading('factChecksTitle', 'checks') + ([...ledger.values()].map(revisions => {
        const last = revisions.at(-1);
        return `<article><h3>${reportEscape(last.claim)}</h3><p><strong>${reportEscape(t(`fact.${last.status}`))}</strong>
          · ${reportLink(t('round', { n: last.round }), '#' + last.anchor)}</p>
          ${revisions.map(fc => `<section id="${fc.anchor}"><h4>${reportEscape(t('round', { n: fc.round }))} · ${reportEscape(t(`fact.${fc.status}`))}</h4>
            ${reportMarkdown(fc.claim)}${reportMarkdown(fc.note)}${reportMarkdown(fc.source)}</section>`).join('')}</article>`;
      }).join('') || `<p>${reportEscape(t('reportUnavailable'))}</p>`);
      const overview = heading('reportOverview', 'overview') +
        `<p class="meta">${reportEscape(t('reportCount', {
          rounds: rounds.length,
          speeches: rounds.reduce((n, r) => n + r.statements.filter(s => s.status === 'ok').length, 0),
        }))}</p>` + (latest ? reportMarkdown(latest.synthesis) + reportMarkdown(latest.coreContradiction) : '');
      return reportDocument(`${topic} · ${t('reportArchive')}`, nav + overview + panel + stanceHistory + speeches + graphs + checks, t);
    }

    function actionReport(projection, archiveName, t) {
      const { report, topic } = projection;
      const board = projection.boards.at(-1);
      const nodes = (board.graphNodes || []).filter(node => report.graphNodeIds.includes(node.id));
      const edges = (board.graphEdges || []).filter(edge => nodes.some(node => node.id === edge.from) && nodes.some(node => node.id === edge.to));
      const graph = nodes.length ? reportGraphSvg({ ...board, graphNodes: nodes, graphEdges: edges }, t) : '';
      const sections = Object.entries(report.sections).filter(([, items]) => items.length);
      const references = [...new Set(sections.flatMap(([, items]) => items.flatMap(item => item.refs)))];
      const evidence = new Map();
      for (const round of projection.rounds) {
        for (const speech of round.statements) {
          const ref = `r${round.round}-${speech.id}`;
          if (references.includes(ref)) {
            evidence.set(ref, `<h3>${reportEscape(speech.name)} · ${reportEscape(t('round', { n: round.round }))}</h3>
              ${reportMarkdown(speech.tldr || speech.body.split(/\n{2,}/u)[0])}`);
          }
        }
      }
      for (const b of projection.boards) {
        (b.factChecks || []).forEach((check, index) => {
          const ref = `check-r${b.round}-${index + 1}`;
          if (references.includes(ref)) {
            evidence.set(ref, `<h3>${reportEscape(check.claim)}</h3>
              <p>${reportEscape(t('round', { n: b.round }))} · ${reportEscape(t(`fact.${check.status}`))}</p>
              ${reportMarkdown(check.note)}${reportMarkdown(check.source)}`);
          }
        });
      }
      const renderedSections = sections.map(([key, items]) =>
        `<section><h2>${reportEscape(t(`reportSection.${key}`))}</h2><ol>${items.map(item => `<li>${reportMarkdown(item.text)}
          ${item.refs.length ? `<small>${item.refs.map(ref => reportLink(ref, '#evidence-' + ref)).join(' · ')}</small>` : ''}</li>`).join('')}</ol></section>`).join('');
      const citations = references.length ? `<h2>${reportEscape(t('reportEvidence'))}</h2>` + references.map(ref =>
        `<article id="evidence-${reportEscape(ref)}">${evidence.get(ref) || ''}
          ${reportLink(t('reportEvidenceArchive'), encodeURIComponent(archiveName) + '#' + ref)}</article>`).join('') : '';
      const status = t(report.status === 'confirmed' ? 'reportConfirmed' : 'reportDraft');
      return reportDocument(`${topic} · ${t('reportAction')}`,
        `<p class="meta">${reportEscape(status)} · ${reportEscape(t('round', { n: report.round }))} · ${reportLink(t('reportArchive'), encodeURIComponent(archiveName))}</p>` +
        renderedSections + (graph ? `<h2>${reportEscape(t('knowledgeGraph'))}</h2>${graph}` : '') + citations, t);
    }

    function downloadReport(filename, contents, type) {
      const url = URL.createObjectURL(new Blob([contents], { type }));
      const a = document.createElement('a');
      try {
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }

    function buildDigestMarkdown({ topicTitle, board, factChecks, t }) {
      const lines = [`# ${topicTitle} — ${t('round', { n: board.round })}`];
      lines.push('', `## ${t('coreContradiction')}`, board.coreContradiction);
      if (board.synthesis) lines.push('', board.synthesis);
      if (Array.isArray(board.stances) && board.stances.length > 0) {
        lines.push('', `## ${t('stanceMatrix')}`);
        for (const s of board.stances) {
          lines.push(`- **${s.name}** (${t(`shift.${s.shift || 'unchanged'}`)}): ${s.stance}${s.delta ? ` — ${s.delta}` : ''}`);
        }
      }
      if (Array.isArray(board.graphEdges) && board.graphEdges.length > 0) {
        const byId = new Map((board.graphNodes || []).map(n => [n.id, n.label]));
        lines.push('', `## ${t('knowledgeGraph')}`);
        for (const e of board.graphEdges) {
          lines.push(`- ${byId.get(e.from) || e.from} --[${t(`edgeKind.${e.kind}`)}${e.label ? ': ' + e.label : ''}]--> ${byId.get(e.to) || e.to}`);
        }
      }
      if (Array.isArray(board.blindSpots) && board.blindSpots.length > 0) {
        lines.push('', `## ${t('blindSpots')}`);
        for (const b of board.blindSpots) lines.push(`- ${b}`);
      }
      if (factChecks.length > 0) {
        lines.push('', `## ${t('factChecksTitle')}`);
        for (const fc of factChecks) {
          lines.push(`- [${t(`fact.${fc.status}`)}] ${fc.claim}${fc.note ? ` — ${fc.note}` : ''}${fc.source ? ` (${fc.source})` : ''}`);
        }
      }
      return lines.join('\n');
    }

    /** Latest-wins empirical fact-check aggregation with multi-round audit trail. */
    function foldFactChecks(boards) {
      const map = new Map();
      for (const b of boards) {
        for (const fc of b.factChecks || []) {
          if (!fc?.claim) continue;
          const key = (typeof fc.id === 'string' && fc.id !== '') ? fc.id : fc.claim.trim();
          const prev = map.get(key);
          const history = prev ? [...prev.history] : [];
          if (!prev || prev.status !== fc.status || prev.round !== b.round) {
            history.push({ round: b.round, status: fc.status });
          }
          map.set(key, {
            ...fc,
            key,
            round: b.round,
            note: fc.note || prev?.note || '',
            source: fc.source || (fc.status === 'disputed' ? '' : prev?.source || ''),
            history,
          });
        }
      }
      return [...map.values()];
    }

    function renderFactSources(source) {
      const children = [];
      let offset = 0;
      const urls = /https?:\/\/(?:(?![;,]https?:\/\/)[^\s<>"'，；、。])+/giu;
      for (const match of source.matchAll(urls)) {
        const href = sourceUrl(match[0]);
        if (!URL.canParse(href)) continue;
        children.push(source.slice(offset, match.index));
        children.push(h('a', {
          key: match.index, className: 'iprs-fact-src', href, target: '_blank', rel: 'noopener noreferrer',
        }, href));
        offset = match.index + href.length;
      }
      children.push(source.slice(offset));
      return h('div', { className: 'iprs-fact-sources' }, children);
    }

    function WorkbenchTab(props) {
      const t = props.t;
      const projHook = typeof props.useProjection === 'function' ? props.useProjection : NOOP_HOOK;
      const tabInfoHook = typeof props.useTabInfo === 'function' ? props.useTabInfo : NOOP_HOOK;
      const projection = projHook(PROJECTION_KEY) || props.projection || { topic: '', roster: [], rounds: [], boards: [] };
      const tabInfo = tabInfoHook();

      const navParams = tabInfo?.tab?.navigation?.params;
      const navRevision = tabInfo?.tab?.navigation?.revision;
      const tabVisible = tabInfo?.tab?.visible !== false;
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';

      const [activeTab, setActiveTab] = React.useState(navParams?.tab || 'stream');
      const [roundFilter, setRoundFilter] = React.useState(
        typeof navParams?.round === 'number' ? navParams.round : 'all',
      );
      const [speakerFilter, setSpeakerFilter] = React.useState(
        typeof navParams?.speakerId === 'string' && navParams.speakerId ? navParams.speakerId : 'all',
      );
      const [compactStream, setCompactStream] = React.useState(false);
      const [turnOverrides, setTurnOverrides] = React.useState({});
      const [insightRound, setInsightRound] = React.useState(
        typeof navParams?.round === 'number' ? navParams.round : null,
      );
      const [graphView, setGraphView] = React.useState('graph');
      const [expandedGraph, setExpandedGraph] = React.useState(Boolean(navParams?.expandGraph));
      const [graphCopyState, setGraphCopyState] = React.useState('idle');
      const [reportError, setReportError] = React.useState(false);
      const [digestCopyState, setDigestCopyState] = React.useState('idle');
      const [liveState, setLiveState] = React.useState(null);
      const [pendingFocusTurn, setPendingFocusTurn] = React.useState('');

      const expandTriggerRef = React.useRef(null);
      const closeModalRef = React.useRef(null);
      const modalSheetRef = React.useRef(null);
      const turnNodeMapRef = React.useRef(new Map());
      const prevExpandedRef = React.useRef(false);

      React.useEffect(() => {
        if (!navParams) return;
        if (navParams.tab) setActiveTab(navParams.tab);
        if (typeof navParams.round === 'number') {
          setRoundFilter(navParams.round);
          setInsightRound(navParams.round);
        } else if (navParams.tab === 'stream' && navParams.round === undefined) {
          setRoundFilter('all');
        }
        if (typeof navParams.speakerId === 'string' && navParams.speakerId) {
          setSpeakerFilter(navParams.speakerId);
          setPendingFocusTurn(navParams.speakerId);
        } else if (navParams.tab && navParams.speakerId === undefined) {
          setSpeakerFilter('all');
        }
        if (navParams.expandGraph !== undefined) {
          setExpandedGraph(Boolean(navParams.expandGraph));
        }
      }, [navRevision, navParams?.tab, navParams?.round, navParams?.speakerId, navParams?.expandGraph]);

      // Modal focus management + Tab trap + Escape
      React.useEffect(() => {
        if (expandedGraph && !prevExpandedRef.current) {
          setTimeout(() => closeModalRef.current?.focus(), 0);
        } else if (!expandedGraph && prevExpandedRef.current) {
          setTimeout(() => expandTriggerRef.current?.focus(), 0);
        }
        prevExpandedRef.current = expandedGraph;
        if (!expandedGraph || typeof window === 'undefined') return undefined;
        const onKey = (ev) => {
          if (ev.key === 'Escape') {
            ev.stopPropagation();
            setExpandedGraph(false);
            return;
          }
          if (ev.key === 'Tab' && modalSheetRef.current) {
            const focusables = modalSheetRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (ev.shiftKey && document.activeElement === first) {
              ev.preventDefault();
              last.focus();
            } else if (!ev.shiftKey && document.activeElement === last) {
              ev.preventDefault();
              first.focus();
            }
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [expandedGraph]);

      // Scroll/focus jumped speaker turn
      React.useEffect(() => {
        if (!pendingFocusTurn || activeTab !== 'stream') return;
        for (const [key, node] of turnNodeMapRef.current.entries()) {
          if (key.includes(`:${pendingFocusTurn}`) && node && typeof node.focus === 'function') {
            node.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
            node.focus();
            setPendingFocusTurn('');
            break;
          }
        }
      }, [pendingFocusTurn, activeTab, roundFilter, speakerFilter]);

      const rpcRef = React.useRef(null);
      rpcRef.current = props.connection && props.connection.rpc && typeof props.connection.rpc.call === 'function'
        ? props.connection.rpc
        : null;
      const hasRpc = rpcRef.current !== null;

      React.useEffect(() => {
        setLiveState(null);
        if (!hasRpc || !sessionId || !tabVisible) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        (async () => {
          let revision = 0;
          while (!cancelled && !controller.signal.aborted) {
            const rpc = rpcRef.current;
            if (!rpc || typeof rpc.call !== 'function') break;
            const prevRev = revision;
            const startedAt = Date.now();
            try {
              const res = await rpc.call(RPC_CHANNEL, 'watch', { sessionId, revision }, controller.signal);
              if (cancelled || controller.signal.aborted) break;
              if (!res || res.ok !== true) {
                if (res?.error?.code === 'roundtable-sidebar/forbidden'
                    || res?.error?.code === 'roundtable-sidebar/invalid-request') break;
                await new Promise(resolve => setTimeout(resolve, 900));
                continue;
              }
              const value = res.value;
              if (value) {
                const active = value.state === 'active' || (value.state === undefined && value.active);
                setLiveState(active && value.snapshot ? { sessionId, snapshot: value.snapshot } : null);
                if (typeof value.revision === 'number') revision = value.revision;
              }
              if (Date.now() - startedAt < 250 && revision <= prevRev) {
                await new Promise(resolve => setTimeout(resolve, 900));
              }
            } catch (error) {
              if (cancelled || controller.signal.aborted || permanentWatchError(error)) break;
              await new Promise(resolve => setTimeout(resolve, 900));
            }
          }
        })();
        return () => {
          cancelled = true;
          controller.abort();
        };
      }, [sessionId, hasRpc, tabVisible]);

      const rounds = Array.isArray(projection.rounds) ? projection.rounds : EMPTY_LIST;
      const boards = Array.isArray(projection.boards) ? projection.boards : EMPTY_LIST;
      const allFactChecks = React.useMemo(() => foldFactChecks(boards), [boards]);
      const roster = Array.isArray(projection.roster) ? projection.roster : [];

      const sessionLive = liveState?.sessionId === sessionId ? liveState.snapshot : null;
      const effectiveLive = props.liveSnapshot || sessionLive;
      const roundNumbers = rounds.map(r => r.round);
      const isLiveActive = Boolean(effectiveLive && !roundNumbers.includes(effectiveLive.round)
        && (effectiveLive.activeSpeakerId || (Array.isArray(effectiveLive.statements) && effectiveLive.statements.length > 0)));
      if (isLiveActive && Number.isInteger(effectiveLive.round) && effectiveLive.round > 0) {
        roundNumbers.push(effectiveLive.round);
      }

      const { accentMap, speakerNameById } = React.useMemo(
        () => buildAccentMap(roster, rounds, effectiveLive?.statements),
        [roster, rounds, effectiveLive?.statements],
      );

      const style = h('style', null, CSS);
      const topicTitle = projection.topic || effectiveLive?.topic || t('tabTitle');

      if (rounds.length === 0 && !isLiveActive) {
        return h('aside', { className: 'iprs-wb' }, style,
          h('div', { className: 'iprs-empty' },
            h('div', { className: 'iprs-empty-title' }, t('emptyTitle')),
            h('div', { className: 'iprs-empty-desc' }, t('emptyDesc'))));
      }

      const speakerPills = roster.length > 0
        ? roster
        : (rounds[0]?.statements || []).map(s => ({ id: s.id, name: s.name }));

      const visibleRounds = roundFilter === 'all'
        ? rounds
        : rounds.filter(r => r.round === roundFilter);
      const showLiveRound = isLiveActive && (roundFilter === 'all' || roundFilter === effectiveLive.round);

      const hasFilteredStatements = visibleRounds.some(r =>
        (r.statements || []).some(s => speakerFilter === 'all' || s.id === speakerFilter));

      const latestBoardRound = boards.length > 0 ? boards[boards.length - 1].round : null;
      const selectedBoardRound = insightRound && boards.some(b => b.round === insightRound)
        ? insightRound
        : latestBoardRound;
      const activeBoardIndex = boards.findIndex(b => b.round === selectedBoardRound);
      const activeBoard = activeBoardIndex >= 0 ? boards[activeBoardIndex] : null;
      const prevBoard = activeBoardIndex > 0 ? boards[activeBoardIndex - 1] : null;

      const resolveSpeakerRound = (speakerId, preferredRound) => {
        const upTo = rounds
          .filter(r => typeof preferredRound !== 'number' || r.round <= preferredRound)
          .reverse();
        const found = upTo.find(r => (r.statements || []).some(s => s.id === speakerId));
        return found ? found.round : 'all';
      };

      const jumpToSpeakerTranscript = (speakerId, preferredRound) => {
        setActiveTab('stream');
        setExpandedGraph(false);
        setRoundFilter(speakerId ? resolveSpeakerRound(speakerId, preferredRound) : (preferredRound || 'all'));
        setSpeakerFilter(speakerId || 'all');
        setPendingFocusTurn(speakerId || '');
      };

      const hasStructuredGraph = Boolean(activeBoard && Array.isArray(activeBoard.graphNodes) && activeBoard.graphNodes.length >= 2);
      const tabOrder = ['stream', 'insights', 'checks'];
      const onTabKeyDown = (ev, currentTab) => {
        const idx = tabOrder.indexOf(currentTab);
        let nextIdx = -1;
        if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabOrder.length;
        else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabOrder.length) % tabOrder.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = tabOrder.length - 1;
        if (nextIdx >= 0) {
          ev.preventDefault();
          setActiveTab(tabOrder[nextIdx]);
        }
      };

      const reportProjection = { ...projection, topic: topicTitle, rounds, boards };
      const safeTopic = topicTitle.toWellFormed().replace(/[<>:"/\\|?*%#\p{Cc}\p{Cf}]/gu, '_')
        .replace(/^[.\s]+|[.\s]+$/gu, '');
      const nameBase = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(safeTopic) ? '_' + safeTopic : safeTopic;
      const fileBase = Array.from(nameBase || 'roundtable').slice(0, 48).join('');
      const archiveName = `${fileBase}-archive.html`;
      const latestGraph = boards.at(-1);
      const exportFile = (filename, build, type) => {
        try {
          downloadReport(filename, build(), type);
          setReportError(false);
        } catch {
          setReportError(true);
        }
      };
      const exportButton = (label, onClick) => h('button', {
        type: 'button', className: 'iprs-link-btn', onClick,
      }, label);
      const reportMenu = rounds.length ? h('details', { className: 'iprs-report-menu', key: sessionId },
        h('summary', { className: 'iprs-link-btn' }, t('reportExport')),
        h('div', { className: 'iprs-report-options' },
          exportButton(t('reportArchiveDownload'), () => exportFile(archiveName, () => archiveReport(reportProjection, t), 'text/html;charset=utf-8')),
          projection.report
            ? exportButton(`${t('reportActionDownload')} · ${t(projection.report.status === 'confirmed' ? 'reportConfirmed' : 'reportDraft')}`,
                () => exportFile(`${fileBase}-action.html`, () => actionReport(reportProjection, archiveName, t), 'text/html;charset=utf-8'))
            : h('small', null, t('reportPending')),
          latestGraph?.graphNodes?.length
            ? exportButton(t('reportSvgDownload'), () => exportFile(`${fileBase}-graph.svg`, () => reportGraphSvg(latestGraph, t), 'image/svg+xml'))
            : null,
          latestGraph
            ? exportButton(t('reportJsonDownload'), () => exportFile(`${fileBase}-graph.json`, () => JSON.stringify({
                schemaVersion: 1, topic: topicTitle, archive: archiveName,
                rounds: boards.map(board => ({
                  round: board.round, graph: board.graph, nodes: board.graphNodes, edges: board.graphEdges,
                  refs: Object.fromEntries((board.graphNodes || []).map(node => [node.id,
                    rounds.filter(r => r.round <= board.round).flatMap(r => r.statements
                      .filter(s => s.status === 'ok' && node.speakers?.includes(s.id))
                      .map(s => `r${r.round}-${s.id}`))])),
                })),
              }, null, 2), 'application/json'))
            : null,
          reportError ? h('small', { role: 'status' }, t('reportDownloadFailed')) : null)) : null;

      const modalNode = expandedGraph && hasStructuredGraph
        ? h('div', {
            className: 'iprs-modal-backdrop',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'iprs-modal-title',
            onClick: () => setExpandedGraph(false),
          },
          h('div', {
            ref: modalSheetRef,
            className: 'iprs-modal-sheet',
            onClick: e => e.stopPropagation(),
          },
          h('div', { className: 'iprs-section-head' },
            h('span', { id: 'iprs-modal-title', className: 'iprs-wb-topic' }, `${topicTitle} · ${t('round', { n: activeBoard.round })} ${t('knowledgeGraph')}`),
            h('button', {
              ref: closeModalRef,
              type: 'button',
              className: 'iprs-link-btn',
              onClick: () => setExpandedGraph(false),
            }, t('closeModal'))),
          h(DialecticalGraph, {
            nodes: activeBoard.graphNodes,
            edges: activeBoard.graphEdges || [],
            accentMap,
            speakerNameById,
            onFilterSpeaker: spId => jumpToSpeakerTranscript(spId, activeBoard.round),
            t,
            wide: true,
          })))
        : null;

      return h('aside', { className: 'iprs-wb' }, style,
        h('header', { className: 'iprs-wb-head' },
          h('div', { className: 'iprs-wb-title-row' },
            h('div', { className: 'iprs-wb-topic', title: topicTitle }, topicTitle),
            h('span', { className: 'iprs-wb-count', 'data-live': isLiveActive ? 'true' : undefined },
              isLiveActive ? h('span', { className: 'iprs-live-dot' }) : null,
              isLiveActive
                ? t('liveBadge')
                : `${rounds.length}R · ${t('speakersCount', { n: speakerPills.length })}`)),
          reportMenu,
          h('div', { className: 'iprs-wb-tabs', role: 'tablist' },
            tabOrder.map(tabId =>
              h('button', {
                key: tabId,
                id: `iprs-tab-${tabId}`,
                type: 'button',
                role: 'tab',
                className: 'iprs-wb-tab',
                'aria-selected': String(activeTab === tabId),
                'aria-controls': `iprs-panel-${tabId}`,
                tabIndex: activeTab === tabId ? 0 : -1,
                onKeyDown: ev => onTabKeyDown(ev, tabId),
                onClick: () => setActiveTab(tabId),
              }, t(tabId === 'stream' ? 'tabStream' : tabId === 'insights' ? 'tabInsights' : 'tabChecks'))))),

        activeTab === 'stream'
          ? h('div', {
              id: 'iprs-panel-stream',
              role: 'tabpanel',
              'aria-labelledby': 'iprs-tab-stream',
              className: 'iprs-wb-body',
            },
            h('div', { className: 'iprs-filter-dock' },
              h('div', { className: 'iprs-filter-row' },
                h('div', { className: 'iprs-seg', role: 'group' },
                  h('button', {
                    type: 'button',
                    className: 'iprs-seg-btn',
                    'aria-pressed': String(roundFilter === 'all'),
                    onClick: () => setRoundFilter('all'),
                  }, t('allRounds')),
                  roundNumbers.map(round => h('button', {
                    key: round,
                    type: 'button',
                    className: 'iprs-seg-btn',
                    'aria-pressed': String(roundFilter === round),
                    onClick: () => setRoundFilter(round),
                  }, t('roundShort', { n: round })))),
                h('button', {
                  type: 'button',
                  className: 'iprs-seg-btn',
                  style: { border: '0.5px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2,transparent)' },
                  'aria-pressed': String(compactStream),
                  onClick: () => {
                    setCompactStream(prev => !prev);
                    setTurnOverrides({});
                  },
                }, compactStream ? t('fullView') : t('tldrView'))),
              speakerPills.length > 1
                ? h('div', { className: 'iprs-avatar-dock' },
                    h('button', {
                      type: 'button',
                      className: 'iprs-avatar-filter',
                      'aria-pressed': String(speakerFilter === 'all'),
                      onClick: () => setSpeakerFilter('all'),
                    }, t('allSpeakers')),
                    speakerPills.map((sp, i) => {
                      const accent = seatAccentFor(accentMap, sp.id, i);
                      const active = speakerFilter === sp.id;
                      return h('button', {
                        key: sp.id,
                        type: 'button',
                        className: 'iprs-avatar-filter',
                        style: { '--iprs-accent': accent },
                        'aria-pressed': String(active),
                        title: sp.name,
                        onClick: () => setSpeakerFilter(prev => prev === sp.id ? 'all' : sp.id),
                      },
                      h('span', { className: 'iprs-avatar-dot' }, monogramOf(sp.name)),
                      active || speakerPills.length <= 4 ? h('span', null, sp.name.split(/\s+/u)[0]) : null);
                    }))
                : null),

            visibleRounds.map(r => {
              const stList = speakerFilter === 'all'
                ? r.statements
                : r.statements.filter(s => s.id === speakerFilter);
              if (stList.length === 0) return null;
              return h('section', { key: 'rnd-' + r.round, className: 'iprs-round-section' },
                h('div', { className: 'iprs-round-head' },
                  h('div', { className: 'iprs-meta-line' }, `${t('round', { n: r.round })} · ${t(`mode.${r.mode}`)} · ${t('speakersCount', { n: stList.length })}`),
                  r.question ? h('div', { className: 'iprs-round-q' }, r.question) : null),
                stList.map((st, idx) => {
                  const turnKey = `r${r.round}:${st.id}`;
                  const hasOv = Object.prototype.hasOwnProperty.call(turnOverrides, turnKey);
                  const collapsed = hasOv ? turnOverrides[turnKey] : compactStream;
                  return h(StatementRow, {
                    key: turnKey,
                    turnKey,
                    turnRef: (el) => {
                      if (el) turnNodeMapRef.current.set(turnKey, el);
                      else turnNodeMapRef.current.delete(turnKey);
                    },
                    statement: st,
                    accent: seatAccentFor(accentMap, st.id, idx),
                    isLast: idx === stList.length - 1,
                    isLive: false,
                    t,
                    collapsed,
                    onToggleTurn: () => setTurnOverrides(prev => ({ ...prev, [turnKey]: !collapsed })),
                  });
                }));
            }),

            !hasFilteredStatements && !showLiveRound
              ? h('div', { className: 'iprs-empty' },
                  h('div', { className: 'iprs-empty-title' }, t('emptyFilteredTitle')),
                  h('button', {
                    type: 'button',
                    className: 'iprs-link-btn',
                    onClick: () => { setRoundFilter('all'); setSpeakerFilter('all'); },
                  }, t('emptyFilteredAction')))
              : null,

            showLiveRound
              ? h('section', { key: 'rnd-live', className: 'iprs-round-section' },
                  h('div', { className: 'iprs-round-head' },
                    h('div', { className: 'iprs-meta-line' },
                      h('span', { className: 'iprs-live-dot' }),
                      h('span', null, `${t('liveBadge')} · ${effectiveLive.round ? t('round', { n: effectiveLive.round }) : t('roundPending')} · ${t(`mode.${effectiveLive.mode || 'free'}`)}`)),
                    effectiveLive.question ? h('div', { className: 'iprs-round-q' }, effectiveLive.question) : null),
                  (effectiveLive.statements || [])
                    .filter(st => speakerFilter === 'all' || st.id === speakerFilter)
                    .map((st, idx, arr) => h(StatementRow, {
                      key: 'live-' + st.id,
                      turnKey: 'live:' + st.id,
                      statement: st,
                      accent: seatAccentFor(accentMap, st.id, idx),
                      isLast: !effectiveLive.activeSpeakerId && idx === arr.length - 1,
                      isLive: true,
                      t,
                      collapsed: false,
                    })),
                  effectiveLive.activeSpeakerId && (speakerFilter === 'all' || speakerFilter === effectiveLive.activeSpeakerId)
                    ? h(ThinkingRow, {
                        speaker: speakerPills.find(sp => sp.id === effectiveLive.activeSpeakerId)
                          || { id: effectiveLive.activeSpeakerId, name: effectiveLive.activeSpeakerName || effectiveLive.activeSpeakerId },
                        accent: seatAccentFor(accentMap, effectiveLive.activeSpeakerId, 0),
                        t,
                      })
                    : null)
              : null)

          : activeTab === 'insights'
            ? h('div', {
                id: 'iprs-panel-insights',
                role: 'tabpanel',
                'aria-labelledby': 'iprs-tab-insights',
                className: 'iprs-wb-body',
              },
              boards.length > 0 && activeBoard
                ? h(React.Fragment, null,
                    h('div', { className: 'iprs-stepper-row' },
                      boards.length > 1
                        ? h('div', { className: 'iprs-stepper' },
                            boards.map((b, idx) => h('div', { key: b.round, className: 'iprs-step-item' },
                              idx > 0 ? h('span', { className: 'iprs-step-line' }) : null,
                              h('button', {
                                type: 'button',
                                className: 'iprs-step-btn',
                                'aria-current': selectedBoardRound === b.round ? 'step' : undefined,
                                onClick: () => setInsightRound(b.round),
                              }, t('round', { n: b.round })))))
                        : h('span', null),
                      h('button', {
                        type: 'button',
                        className: 'iprs-icon-btn',
                        'data-tone': digestCopyState === 'error' ? 'error' : undefined,
                        onClick: () => copyText(
                          buildDigestMarkdown({ topicTitle, board: activeBoard, factChecks: allFactChecks, t }),
                          (ok) => {
                            setDigestCopyState(ok ? 'copied' : 'error');
                            setTimeout(() => setDigestCopyState('idle'), 1600);
                          },
                        ),
                      }, digestCopyState === 'copied' ? t('copiedDigest') : (digestCopyState === 'error' ? t('copyFailed') : t('copyDigest')))),

                    h('section', { className: 'iprs-section-block' },
                      h('div', { className: 'iprs-section-head' },
                        h('span', { className: 'iprs-section-title' }, t('coreContradiction'))),
                      h('div', { className: 'iprs-contradiction-headline' }, activeBoard.coreContradiction),
                      h(StanceSpectrum, {
                        board: activeBoard,
                        prevBoard,
                        accentMap,
                        onSelectSpeaker: spId => jumpToSpeakerTranscript(spId, activeBoard.round),
                        t,
                      })),

                    h('section', { className: 'iprs-section-block' },
                      h('div', { className: 'iprs-section-head' },
                        h('span', { className: 'iprs-section-title' }, t('knowledgeGraph')),
                        h('div', { className: 'iprs-toolbar' },
                          hasStructuredGraph
                            ? h('div', { className: 'iprs-seg', role: 'group' },
                                h('button', {
                                  type: 'button',
                                  className: 'iprs-seg-btn',
                                  'aria-pressed': String(graphView === 'graph'),
                                  onClick: () => setGraphView('graph'),
                                }, t('viewModeGraph')),
                                h('button', {
                                  type: 'button',
                                  className: 'iprs-seg-btn',
                                  'aria-pressed': String(graphView === 'ascii'),
                                  onClick: () => setGraphView('ascii'),
                                }, t('viewModeAscii')))
                            : null,
                          !hasStructuredGraph || graphView === 'ascii'
                            ? h('button', {
                                type: 'button',
                                className: 'iprs-icon-btn',
                                'data-tone': graphCopyState === 'error' ? 'error' : undefined,
                                onClick: () => copyText(activeBoard.graph, (ok) => {
                                  setGraphCopyState(ok ? 'copied' : 'error');
                                  setTimeout(() => setGraphCopyState('idle'), 1500);
                                }),
                              }, graphCopyState === 'copied' ? t('copiedGraph') : (graphCopyState === 'error' ? t('copyFailed') : t(hasStructuredGraph ? 'copyGraph' : 'copyLegacyGraph')))
                            : h('button', {
                                ref: expandTriggerRef,
                                type: 'button',
                                className: 'iprs-icon-btn',
                                onClick: () => setExpandedGraph(true),
                              }, t('expandGraphBtn')))),
                      hasStructuredGraph && graphView === 'graph'
                        ? h(DialecticalGraph, {
                            nodes: activeBoard.graphNodes,
                            edges: activeBoard.graphEdges || [],
                            accentMap,
                            speakerNameById,
                            onFilterSpeaker: spId => jumpToSpeakerTranscript(spId, activeBoard.round),
                            t,
                            wide: false,
                          })
                        : h('pre', { className: 'iprs-graph-pre', tabIndex: 0, 'aria-label': t(hasStructuredGraph ? 'viewModeAscii' : 'legacyGraph') }, activeBoard.graph)),

                    Array.isArray(activeBoard.stances) && activeBoard.stances.length > 0
                      ? h('section', { className: 'iprs-section-block' },
                          h('div', { className: 'iprs-section-head' },
                            h('span', { className: 'iprs-section-title' }, t('stanceMatrix'))),
                          h('div', { className: 'iprs-ledger' },
                            activeBoard.stances.map((st, idx) => {
                              const acc = seatAccentFor(accentMap, st.id, idx);
                              return h('div', { key: idx, className: 'iprs-ledger-row', style: { '--iprs-accent': acc } },
                                h('div', { className: 'iprs-ledger-top' },
                                  h('span', { className: 'iprs-tldr-name' }, st.name),
                                  h('span', { className: 'iprs-tag', 'data-tone': shiftToneOf(st.shift) },
                                    t(`shift.${st.shift || 'unchanged'}`))),
                                h('div', { className: 'iprs-ledger-desc' }, st.stance),
                                st.delta ? h('div', { className: 'iprs-ledger-delta' }, st.delta) : null);
                            })))
                      : null,

                    Array.isArray(activeBoard.blindSpots) && activeBoard.blindSpots.length > 0
                      ? h('section', { className: 'iprs-section-block' },
                          h('div', { className: 'iprs-section-head' },
                            h('span', { className: 'iprs-section-title' }, t('blindSpots'))),
                          h('ul', { className: 'iprs-bullet-list' },
                            activeBoard.blindSpots.map((bs, idx) => h('li', { key: idx }, bs))))
                      : null,

                    activeBoard.nextQuestion
                      ? h('section', { className: 'iprs-section-block' },
                          h('div', { className: 'iprs-section-head' },
                            h('span', { className: 'iprs-section-title' }, t('nextQuestion'))),
                          h('div', { className: 'iprs-next-q' }, activeBoard.nextQuestion))
                      : null)
                : h('div', { className: 'iprs-empty' },
                    h('div', { className: 'iprs-empty-desc' }, t('noBoardYet'))))

            : h('div', {
                id: 'iprs-panel-checks',
                role: 'tabpanel',
                'aria-labelledby': 'iprs-tab-checks',
                className: 'iprs-wb-body',
              },
              h('section', { className: 'iprs-section-block' },
                h('div', { className: 'iprs-section-head' },
                  h('span', { className: 'iprs-section-title' }, t('factChecksTitle'))),
                allFactChecks.length > 0
                  ? h('div', { className: 'iprs-ledger' },
                      allFactChecks.map((fc, idx) => {
                        const distinctStatuses = Array.isArray(fc.history) ? new Set(fc.history.map(hItem => hItem.status)) : null;
                        const auditText = Array.isArray(fc.history) && fc.history.length > 1 && distinctStatuses && distinctStatuses.size > 1
                          ? fc.history.map(hItem => `${t('roundShort', { n: hItem.round })} ${t(`fact.${hItem.status}`)}`).join(' → ')
                          : t('roundShort', { n: fc.round });
                        return h('div', { key: fc.key || idx, className: 'iprs-ledger-row' },
                          h('div', { className: 'iprs-ledger-top' },
                            h('span', { className: 'iprs-tag', 'data-tone': factToneOf(fc.status) }, t(`fact.${fc.status}`)),
                            h('span', { className: 'iprs-audit-trail' }, auditText)),
                          h('div', { className: 'iprs-fact-claim' }, fc.claim),
                          fc.note ? h('div', { className: 'iprs-fact-note' }, fc.note) : null,
                          fc.source ? renderFactSources(fc.source) : null);
                      }))
                  : h('div', { className: 'iprs-ledger-desc' }, t('noFactChecks'))),
              h('section', { className: 'iprs-section-block' },
                h('div', { className: 'iprs-section-head' },
                  h('span', { className: 'iprs-section-title' }, t('rosterTitle'))),
                h('div', { className: 'iprs-ledger' },
                  speakerPills.map((sp, i) => {
                    const accent = seatAccentFor(accentMap, sp.id, i);
                    const planned = sp.assignedRoute || (sp.assignedProvider ? `${sp.assignedProvider}/${sp.assignedModel}` : '');
                    const actual = sp.actualModel || sp.model || '';
                    let routeDisplay = shortModelName(actual || planned);
                    if (sp.lastStatus === 'failed') {
                      routeDisplay = `${planned ? shortModelName(planned) + ' · ' : ''}${t('rosterFailed')}`;
                    } else if (sp.usedFallback || (sp.assignedProvider && !actual)) {
                      routeDisplay = `${planned ? shortModelName(planned) + ' → ' : ''}${t('modelFallback')}`;
                    }
                    return h('div', { key: sp.id, className: 'iprs-ledger-row', style: { '--iprs-accent': accent } },
                      h('div', { className: 'iprs-ledger-top' },
                        h('div', { className: 'iprs-turn-id' },
                          h('span', { className: 'iprs-mini-badge' }, monogramOf(sp.name)),
                          h('span', { className: 'iprs-tldr-name' }, sp.name)),
                        routeDisplay ? h('span', { className: 'iprs-model-txt', title: planned || actual }, routeDisplay) : null),
                      sp.stance ? h('div', { className: 'iprs-ledger-desc' }, sp.stance) : null);
                  })))),

        modalNode && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined'
          ? ReactDOM.createPortal(modalNode, document.body)
          : modalNode);
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        const getConnection = () => (typeof ctx.get === 'function' ? ctx.get('connection') : ctx.connection);
        const getSidebarRight = () => (typeof ctx.get === 'function' ? ctx.get('sidebarRight') : ctx.sidebarRight);
        const t = typeof ctx.locale?.bind === 'function'
          ? ctx.locale.bind(NS)
          : (key => zh[key] || en[key] || key);

        ctx.effect(() => {
          const disposers = [ctx.locale.register(NS, 'en', en), ctx.locale.register(NS, 'zh', zh)];
          return () => { for (const dispose of disposers) dispose(); };
        }, 'roundtable-sidebar: dictionaries');

        if (ctx.sidebarRightTabs && typeof ctx.sidebarRightTabs.register === 'function') {
          ctx.effect(() => ctx.sidebarRightTabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            priority: 'extension',
            keepMounted: true,
            title: () => t('tabTitle'),
            guide: [{
              id: 'roundtable-sidebar-workbench',
              order: 25,
              title: () => t('guideTitle'),
              description: () => t('guideDesc'),
            }],
          }), 'roundtable-sidebar: workbench tab type');
        }

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
          inject: () => ({ connection: getConnection(), sidebarRight: getSidebarRight() }),
        }, WorkbenchTab));

        ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: TAB_ID,
          locale: NS,
        }, WorkbenchTitle));

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'roundtable-sidebar-board',
          order: -4,
          locale: NS,
          inject: () => ({
            openBoard: (round) => {
              try {
                getSidebarRight()?.openTab?.(TAB_KIND, { params: { round, tab: 'stream' } });
              } catch {}
            },
          }),
        }, HeaderBoardButton));

        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: ROUND_TOOL,
          locale: NS,
          inject: () => ({ connection: getConnection(), sidebarRight: getSidebarRight() }),
        }, RoundAnchorCard));

        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: BOARD_TOOL,
          locale: NS,
          inject: () => ({ sidebarRight: getSidebarRight() }),
        }, BoardSyncCard));
      },
    };
  },
});
