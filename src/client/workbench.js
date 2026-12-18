    function ScenarioStarter({ inputActions, sessionId, en, t, onToast }) {
      const [selected, select] = React.useState('');
      const [drafts, setDrafts] = React.useState({});
      const template = getScientificTemplate(selected);
      const brief = scenarioBrief(selected, en);
      const draft = drafts[selected] || {};
      const edit = (key, value) => setDrafts(prev => ({ ...prev, [selected]: { ...prev[selected], [key]: value } }));
      const field = (key, label, rows) => h('label', { className: 'iprs-scenario-field' }, label,
        h('textarea', { rows, value: draft[key] || '', placeholder: en ? 'Unknown is OK' : '不确定的地方可以留空',
          onChange: event => edit(key, event.target.value) }));
      return h('div', { className: 'iprs-tpl-section' },
        h('div', { className: 'iprs-tpl-heading' }, t('emptyTemplatesHeading')),
        SCIENTIFIC_TEMPLATES.map(tpl => {
          const pack = en ? tpl.en : tpl.zh;
          return h('button', {
            key: tpl.id, type: 'button', className: 'iprs-tpl-btn',
            'aria-pressed': selected === tpl.id,
            onClick: () => select(selected === tpl.id ? '' : tpl.id),
          }, h('span', { className: 'iprs-tpl-btn-title' }, pack.name),
          !selected || tpl.id === selected ? h('span', { className: 'iprs-tpl-btn-desc' }, pack.summary) : null);
        }),
        !template ? null : h('div', { className: 'iprs-scenario' },
          field('material', brief.material, 3), field('limit', brief.limit, 2),
          !draft.material?.trim() || !draft.limit?.trim() ? h('div', { className: 'iprs-tpl-btn-desc', role:'status' },
            (en ? 'Still missing · ' : '尚未提供 · ') + [!draft.material?.trim() && brief.material, !draft.limit?.trim() && brief.limit].filter(Boolean).join(' / '),
            en ? '. Supply at least one field.' : '。至少填写一项，其余按未知处理。') : null,
          h('label', { className: 'iprs-tpl-btn-desc' },
            h('input', { type: 'checkbox', checked: !!draft.search, onChange: e => edit('search', e.target.checked) }),
            en ? 'Allow public searches' : '允许检索公开资料'),
          h('div', { className: 'iprs-tpl-btn-desc' }, en ?
            'Your host model will see this material. All four AI seats read it unless scoped. Shared conclusions can quote it. Review before sending.' :
            '材料会交给宿主模型，默认四席都能看到。可以在发送前指定哪些席位看原文，讨论结论仍可能引用材料。'),
          h('details', null, h('summary', null, en ? 'Preview four AI seats' : '查看默认接收材料的四个 AI 席位'),
            (en ? template.en : template.zh).speakers.map(s => h('p', { key:s.id }, h('b', null, s.name), ' · ', s.stance))),
          h('button', { className: 'iprs-foot-btn', type: 'button', disabled: !draft.material?.trim() && !draft.limit?.trim(), onClick: () =>
            dispatchSteerText(inputActions, scenarioPrompt(selected, draft, en),
              ({ prefilled, copied }) => onToast(prefilled ? t('toastPrefilled') : copied ? t('toastCopiedPrompt') : t('copyFailed'))) },
            en ? 'Insert into chat for review' : '填入对话框，发送前可修改')));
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

      const focusSnap = useFocusStore();
      const [liveState, setLiveState] = React.useState(null);
      const [activeView, setActiveView] = React.useState(() => {
        if (navParams?.view) return navParams.view;
        if (navParams?.tab === 'stream') return 'timeline';
        if (navParams?.tab === 'insights' || navParams?.tab === 'checks') return 'ledger';
        return derivePhase(projection, Boolean(props.liveSnapshot)).defaultView;
      });
      const [userPinned, setUserPinned] = React.useState(Boolean(navParams?.view || navParams?.tab));
      const [roundFilter, setRoundFilter] = React.useState(
        typeof navParams?.round === 'number' ? navParams.round : 'all',
      );
      const [speechTarget, setSpeechTarget] = React.useState(null);
      const [activeSheet, setActiveSheet] = React.useState('');
      const [toastMsg, setToastMsg] = React.useState('');

      const rpcRef = React.useRef(null);
      const toastTimerRef = React.useRef(null);
      const moreMenuRef = React.useRef(null);
      React.useEffect(() => () => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      }, []);
      React.useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined;
        const onPointerDown = (ev) => {
          const el = moreMenuRef.current;
          if (el?.open && ev?.target && !el.contains(ev.target)) el.open = false;
        };
        const onKeyDown = (ev) => {
          const el = moreMenuRef.current;
          if (el?.open && ev?.key === 'Escape') el.open = false;
        };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
          document.removeEventListener('pointerdown', onPointerDown);
          document.removeEventListener('keydown', onKeyDown);
        };
      }, []);
      rpcRef.current = props.connection && props.connection.rpc && typeof props.connection.rpc.call === 'function'
        ? props.connection.rpc
        : null;
      const hasRpc = rpcRef.current !== null;

      React.useEffect(() => {
        setLiveState(null);
        if (!hasRpc || !sessionId || !tabVisible) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        const abortNow = () => {
          cancelled = true;
          controller.abort();
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('pagehide', abortNow);
          window.addEventListener('beforeunload', abortNow);
        }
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
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('pagehide', abortNow);
            window.removeEventListener('beforeunload', abortNow);
          }
        };
      }, [sessionId, hasRpc, tabVisible]);

      const rounds = Array.isArray(projection.rounds) ? projection.rounds : EMPTY_LIST;
      const boards = Array.isArray(projection.boards) ? projection.boards : EMPTY_LIST;
      const roster = Array.isArray(projection.roster) ? projection.roster : [];
      const ledger = React.useMemo(() => ensureClientLedger(projection), [projection]);

      const sessionLive = liveState?.sessionId === sessionId ? liveState.snapshot : null;
      const effectiveLive = props.liveSnapshot || sessionLive;
      const roundNumbers = rounds.map(r => r.round);
      const isLiveActive = Boolean(effectiveLive && !roundNumbers.includes(effectiveLive.round)
        && (effectiveLive.activeSpeakerId || (Array.isArray(effectiveLive.statements) && effectiveLive.statements.length > 0)));

      const phaseInfo = React.useMemo(
        () => derivePhase(projection, isLiveActive),
        [projection, isLiveActive],
      );
      const prevPhaseRef = React.useRef(phaseInfo.phase);

      React.useEffect(() => {
        if (phaseInfo.phase !== prevPhaseRef.current) {
          prevPhaseRef.current = phaseInfo.phase;
          setUserPinned(false);
          setActiveView(phaseInfo.defaultView);
        } else if (!userPinned && activeView !== phaseInfo.defaultView) {
          setActiveView(phaseInfo.defaultView);
        }
      }, [phaseInfo.phase, phaseInfo.defaultView, userPinned]);

      React.useEffect(() => {
        if (!navParams) return;
        if (navParams.view) {
          setActiveView(navParams.view);
          setUserPinned(true);
        } else if (navParams.tab === 'stream') {
          setActiveView('timeline');
          setUserPinned(true);
        } else if (navParams.tab === 'insights' || navParams.tab === 'checks') {
          setActiveView('ledger');
          setUserPinned(true);
        }
        if (typeof navParams.round === 'number') setRoundFilter(navParams.round);
        else if (navParams.tab === 'stream' && navParams.round === undefined) setRoundFilter('all');
        if (navParams.expandGraph) setActiveSheet('graph');
      }, [navRevision, navParams?.view, navParams?.tab, navParams?.round, navParams?.speakerId, navParams?.cruxId, navParams?.expandGraph]);

      React.useEffect(() => {
        if (!focusSnap?.ts || (focusSnap.sessionId && sessionId && focusSnap.sessionId !== sessionId)) return;
        if (focusSnap.view && focusSnap.origin?.startsWith('left-')) {
          setActiveView(focusSnap.view);
          setUserPinned(true);
        }
      }, [focusSnap?.ts, focusSnap?.view, focusSnap?.origin, focusSnap?.sessionId, sessionId]);

      const { accentMap, speakerNameById } = React.useMemo(
        () => buildAccentMap(roster, rounds, effectiveLive?.statements),
        [roster, rounds, effectiveLive?.statements],
      );

      const showToast = (msg) => {
        if (!msg) return;
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToastMsg(msg);
        toastTimerRef.current = setTimeout(() => {
          toastTimerRef.current = null;
          setToastMsg(prev => (prev === msg ? '' : prev));
        }, 2400);
      };

      const topicTitle = projection.topic || effectiveLive?.topic || t('tabTitle');
      const style = h('style', null, CSS);

      const [guestSeat, setGuestSeat] = React.useState(1);
      const [guestRoute, setGuestRoute] = React.useState('');
      const choices = projection.gates?.scixModels || [];
      const isEnUi = t('reportLang') === 'en';
      if (rounds.length === 0 && !isLiveActive) {
        return h('aside', { className: 'iprs-wb' }, style,
          h('div', { className: 'iprs-empty' },
            h('div', { className: 'iprs-empty-title' }, t('emptyTitle')),
            h('div', { className: 'iprs-empty-desc' }, t('emptyDesc')),
            h(ScenarioStarter, { key: sessionId, sessionId, inputActions: props.inputActions, en: isEnUi, t, onToast: showToast }),
            choices.length ? h('div', { className: 'iprs-report-confirm-bar' },
              h('select', { value: guestSeat, onChange: e => setGuestSeat(Number(e.target.value)), 'aria-label': t('chooseSeat', { n: guestSeat }) },
                [1, 2, 3, 4, 5].map(n => h('option', { key: n, value: n }, t('chooseSeat', { n })))),
              h('select', { value: choices.includes(guestRoute) ? guestRoute : '', onChange: e => setGuestRoute(e.target.value), 'aria-label': t('chooseModel'), style: { maxWidth: '100%' } },
                h('option', { value: '' }, t('chooseModel')),
                choices.map(m => h('option', { key: m, value: m }, m))),
              h('button', { type: 'button', className: 'iprs-foot-btn', disabled: !choices.includes(guestRoute),
                onClick: () => dispatchSteerText(props.inputActions, t('pinSeat', { n: guestSeat, model: guestRoute }),
                  ({ prefilled, copied }) => showToast(prefilled ? t('toastPrefilled') : copied ? t('toastCopiedPrompt') : t('copyFailed')))
              }, t('chooseModel')),
              h('div', { className: 'iprs-empty-desc' }, t('pinHint'))) : null),
          toastMsg ? h('div', { className: 'iprs-toast', role: 'status' }, toastMsg) : null);
      }

      const metrics = resolveMetrics({ ...projection, topic: topicTitle, rounds, boards });
      const reportProjection = { ...projection, topic: topicTitle, rounds, boards };
      const safeTopic = topicTitle.toWellFormed().replace(/[<>:"/\\|?*%#\p{Cc}\p{Cf}]/gu, '_')
        .replace(/^[.\s]+|[.\s]+$/gu, '');
      const nameBase = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(safeTopic) ? '_' + safeTopic : safeTopic;
      const fileBase = Array.from(nameBase || 'roundtable').slice(0, 48).join('');
      const archiveName = `${fileBase}-archive.html`;
      const isExploreReport = (projection.report?.questionType || projection.questionType) === 'explore';
      const reportFileSuffix = isExploreReport ? 'insight' : 'action';
      const latestGraph = boards.at(-1);

      const closeMoreMenu = () => {
        if (moreMenuRef.current) moreMenuRef.current.open = false;
      };
      const doExport = (filename, contentsOrBuilder, type) => {
        closeMoreMenu();
        try {
          const contents = typeof contentsOrBuilder === 'function' ? contentsOrBuilder() : contentsOrBuilder;
          downloadReport(filename, contents, type);
        } catch {
          showToast(t('reportDownloadFailed'));
        }
      };
      const activeTemplateId = resolveEffectiveTemplateId(reportProjection, projection.report);
      const activeTemplate = getScientificTemplate(activeTemplateId);
      const activeTemplatePack = activeTemplate ? (isEnUi ? activeTemplate.en : activeTemplate.zh) : null;
      const canExportWorksheet = Boolean(activeTemplate && hasTemplateWorksheetData(reportProjection, projection.report));
      const handleExportWorksheet = () => {
        if (!activeTemplate || !canExportWorksheet) return;
        doExport(
          `${fileBase}-${activeTemplate.worksheetSuffix}.md`,
          () => templateWorksheetReport(reportProjection, t),
          'text/markdown;charset=utf-8',
        );
      };

      const switchManualView = (view) => {
        setActiveView(view);
        setUserPinned(true);
        publishFocus({
          sessionId,
          view,
          round: rounds.at(-1)?.round || null,
          turnKey: '',
          cruxId: '',
          checkId: '',
          origin: 'topbar',
        });
      };

      const goalProgress = projection.goalProgress && Number.isInteger(projection.goalProgress.maxGoalRounds) && projection.goalProgress.maxGoalRounds >= 1
        ? projection.goalProgress
        : null;
      const latestRoundNum = rounds.at(-1)?.round || 0;
      const liveDone = Array.isArray(effectiveLive?.statements) ? effectiveLive.statements.length : 0;
      const liveTotal = effectiveLive?.roster?.length || roster.length || Math.max(liveDone + (effectiveLive?.activeSpeakerId ? 1 : 0), 3);

      const handleOpenSpeech = (roundNum, speakerId, cruxId = '') => {
        setSpeechTarget({ round: roundNum, speakerId, cruxId });
      };

      const handleJumpToCrux = (cruxId, checkId = '') => {
        setActiveView('ledger');
        setUserPinned(true);
        setSpeechTarget(null);
        publishFocus({
          sessionId,
          view: 'ledger',
          round: latestRoundNum || null,
          turnKey: '',
          cruxId: cruxId || '',
          checkId: checkId || '',
          origin: 'right-jump',
        });
      };

      const exportMenuItems = [
        h('button', {
          key: 'exp-arch',
          type: 'button',
          className: 'iprs-menu-item',
          onClick: () => doExport(archiveName, archiveReport(reportProjection, t), 'text/html;charset=utf-8'),
        }, t('reportArchiveDownload')),
        projection.report
          ? h('button', {
              key: 'exp-rep',
              type: 'button',
              className: 'iprs-menu-item',
              onClick: () => doExport(`${fileBase}-${reportFileSuffix}.html`, actionReport(reportProjection, archiveName, t), 'text/html;charset=utf-8'),
            }, `${t(isExploreReport ? 'reportInsightDownload' : 'reportActionDownload')} · ${t(projection.report.status === 'confirmed' ? 'reportConfirmed' : 'reportDraft')}`)
          : null,
        rounds.length > 0
          ? h('button', {
              key: 'exp-md',
              type: 'button',
              className: 'iprs-menu-item',
              onClick: () => doExport(`${fileBase}-research.md`, researchMarkdownReport(reportProjection, t), 'text/markdown;charset=utf-8'),
            }, t('reportMdDownload'))
          : null,
        latestGraph?.graphNodes?.length
          ? h('button', {
              key: 'exp-svg',
              type: 'button',
              className: 'iprs-menu-item',
              onClick: () => doExport(`${fileBase}-graph.svg`, reportGraphSvg(latestGraph, t), 'image/svg+xml'),
            }, t('reportSvgDownload'))
          : null,
        latestGraph
          ? h('button', {
              key: 'exp-json',
              type: 'button',
              className: 'iprs-menu-item',
              onClick: () => doExport(`${fileBase}-graph.json`, JSON.stringify({
                schemaVersion: 1, topic: topicTitle, archive: archiveName, metrics,
                rounds: boards.map(board => ({
                  round: board.round, graph: board.graph, nodes: board.graphNodes, edges: board.graphEdges,
                  refs: Object.fromEntries((board.graphNodes || []).map(node => [node.id,
                    rounds.filter(r => r.round <= board.round).flatMap(r => r.statements
                      .filter(s => s.status === 'ok' && node.speakers?.includes(s.id))
                      .map(s => `r${r.round}-${s.id}`))])),
                })),
              }, null, 2), 'application/json'),
            }, t('reportJsonDownload'))
          : null,
        canExportWorksheet && activeTemplatePack
          ? h('button', {
              key: 'exp-worksheet',
              type: 'button',
              className: 'iprs-menu-item',
              onClick: handleExportWorksheet,
            }, activeTemplatePack.exportLabel)
          : null,
      ];

      return h('aside', { className: 'iprs-wb' }, style,
        h('header', { className: 'iprs-topbar' },
          h('div', { className: 'iprs-topbar-status' },
            isLiveActive
              ? h(React.Fragment, null,
                  h('span', { className: 'iprs-live-dot' }),
                  h('span', { className: 'iprs-phase-txt is-live' },
                    t('liveHeaderStatus', { round: effectiveLive?.round || latestRoundNum + 1, done: liveDone, total: liveTotal })))
              : h(React.Fragment, null,
                  rounds.length > 0
                    ? h('div', { className: 'iprs-round-ticks', 'aria-label': t('round', { n: latestRoundNum }) },
                        rounds.slice(-6).map(r => h('span', { key: r.round, className: 'iprs-round-tick' })))
                    : null,
                  h('span', { className: 'iprs-phase-txt' },
                    phaseInfo.phase === 'replay'
                      ? t('phaseReplay', { n: latestRoundNum })
                      : (boards.length > 0
                          ? t('phaseBetween', { n: latestRoundNum })
                          : t('round', { n: latestRoundNum }))),
                  phaseInfo.phase === 'between' && boards.length > 0 && !goalProgress && boards.at(-1)?.round === latestRoundNum && !(projection.gates?.scixThrough > latestRoundNum)
                    ? h('span', { className: 'iprs-phase-att' }, `· ${t('waitingDecision')}`)
                    : null),
            projection.questionType === 'explore' || projection.questionType === 'execute'
              ? h('span', { className: 'iprs-tag', 'data-tone': projection.questionType === 'explore' ? 'business' : 'done' }, t(`questionType.${projection.questionType}`))
              : null,
            goalProgress
              ? h('span', {
                  className: 'iprs-tag',
                  'data-goal-progress': `${goalProgress.currentRound}/${goalProgress.maxGoalRounds}`,
                  'data-tone': goalProgress.phase === 'blocked' ? 'error' : (goalProgress.phase === 'paused' ? 'warn' : (goalProgress.phase === 'complete' ? 'success' : 'business')),
                  title: goalProgress.objective || undefined,
                }, t(`goalProgress.${goalProgress.phase || 'active'}`, { current: goalProgress.currentRound, max: goalProgress.maxGoalRounds }))
              : null),
          h('div', { className: 'iprs-view-seg', role: 'tablist', 'aria-label': t('viewSwitchLabel') },
            h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': String(activeView === 'ledger'),
              className: 'iprs-view-btn',
              onClick: () => switchManualView('ledger'),
            }, t('viewLedger')),
            h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': String(activeView === 'timeline'),
              className: 'iprs-view-btn',
              onClick: () => switchManualView('timeline'),
            }, t('viewTimeline')),
            h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': String(activeView === 'report'),
              className: 'iprs-view-btn',
              onClick: () => switchManualView('report'),
            },
            t('viewReport'),
            projection.report?.status === 'draft' ? h('span', { className: 'iprs-tab-dot', 'aria-hidden': 'true' }) : null)),
          h('div', { className: 'iprs-topbar-more' },
            h('details', { className: 'iprs-more-details', ref: moreMenuRef },
              h('summary', {
                className: 'iprs-more-btn',
                'aria-label': t('moreMenuLabel'),
              }, iconSvg('more', 16)),
              h('div', { className: 'iprs-popover-menu' },
                h('button', {
                  type: 'button',
                  className: 'iprs-menu-item',
                  onClick: () => { closeMoreMenu(); setActiveSheet('graph'); },
                }, t('knowledgeGraph')),
                h('button', {
                  type: 'button',
                  className: 'iprs-menu-item',
                  onClick: () => { closeMoreMenu(); setActiveSheet('dossiers'); },
                }, t('rosterTitle')),
                h('button', {
                  type: 'button',
                  className: 'iprs-menu-item',
                  onClick: () => { closeMoreMenu(); setActiveSheet('metrics'); },
                }, t('metricsTitle')),
                h('div', { className: 'iprs-menu-sep' }),
                exportMenuItems)))),

        h(RoundtableStage, {
          inputActions: props.inputActions,
          projection,
          ledger,
          roster,
          rounds,
          boards,
          isLiveActive,
          effectiveLive,
          activeView,
          accentMap,
          speakerNameById,
          onOpenSpeech: handleOpenSpeech,
          onJumpToCrux: handleJumpToCrux,
          onToast: showToast,
          t,
        }),

        activeView === 'ledger'
          ? h(LedgerView, {
              inputActions: props.inputActions,
              sessionId,
              projection,
              ledger,
              phaseInfo,
              focusSnap,
              accentMap,
              speakerNameById,
              roster,
              metrics,
              showCollapsedMetaDefault: navParams?.tab === 'checks',
              onOpenSpeech: handleOpenSpeech,
              onOpenReportView: () => switchManualView('report'),
              onOpenGraph: () => setActiveSheet('graph'),
              onToast: showToast,
              t,
            })
          : activeView === 'timeline'
            ? h(TimelineView, {
                sessionId,
                projection,
                ledger,
                isLiveActive,
                effectiveLive,
                roundFilter,
                setRoundFilter,
                focusSnap,
                accentMap,
                speakerNameById,
                onOpenSpeech: handleOpenSpeech,
                onJumpToCrux: handleJumpToCrux,
                onOpenDossiers: () => setActiveSheet('dossiers'),
                t,
              })
            : h(ReportView, {
                inputActions: props.inputActions,
                projection,
                ledger,
                accentMap,
                speakerNameById,
                onBackToLedger: () => switchManualView('ledger'),
                onOpenSpeech: handleOpenSpeech,
                onJumpToCrux: handleJumpToCrux,
                onExportAction: () => {
                  if (projection.report) {
                    doExport(`${fileBase}-${reportFileSuffix}.html`, actionReport(reportProjection, archiveName, t), 'text/html;charset=utf-8');
                  } else {
                    doExport(archiveName, archiveReport(reportProjection, t), 'text/html;charset=utf-8');
                  }
                },
                onExportMarkdown: () => {
                  doExport(`${fileBase}-research.md`, () => researchMarkdownReport(reportProjection, t), 'text/markdown;charset=utf-8');
                },
                onExportWorksheet: canExportWorksheet ? handleExportWorksheet : undefined,
                worksheetExportLabel: activeTemplatePack?.exportShortLabel || t('exportWorksheetShort'),
                onToast: showToast,
                t,
              }),

        toastMsg ? h('div', { className: 'iprs-toast', role: 'status' }, toastMsg) : null,

        h(SpeechSheet, {
          target: speechTarget,
          projection,
          ledger,
          accentMap,
          speakerNameById,
          onSelectTarget: next => setSpeechTarget(next),
          onJumpToCrux: handleJumpToCrux,
          onClose: () => setSpeechTarget(null),
          t,
        }),
        h(DossierSheet, {
          open: activeSheet === 'dossiers',
          roster,
          accentMap,
          onClose: () => setActiveSheet(''),
          t,
        }),
        h(MetricsSheet, {
          open: activeSheet === 'metrics',
          metrics,
          onClose: () => setActiveSheet(''),
          t,
        }),
        h(GraphSheet, {
          open: activeSheet === 'graph',
          boards,
          accentMap,
          speakerNameById,
          onFilterSpeaker: (roundNum, spId) => {
            setActiveSheet('');
            setSpeechTarget({ round: roundNum, speakerId: spId });
          },
          onClose: () => setActiveSheet(''),
          t,
        }));
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        const getConnection = () => progressConnection(ctx);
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
                getSidebarRight()?.openTab?.(TAB_KIND, { params: { round, view: 'ledger' } });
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
        }, RoundDiffCard));

        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: REPORT_TOOL,
          locale: NS,
          inject: () => ({ connection: getConnection(), sidebarRight: getSidebarRight() }),
        }, ReportCard));
      },
    };
