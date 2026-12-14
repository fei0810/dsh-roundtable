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

      if (rounds.length === 0 && !isLiveActive) {
        return h('aside', { className: 'iprs-wb' }, style,
          h('div', { className: 'iprs-empty' },
            h('div', { className: 'iprs-empty-title' }, t('emptyTitle')),
            h('div', { className: 'iprs-empty-desc' }, t('emptyDesc'))));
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
      const doExport = (filename, contents, type) => {
        closeMoreMenu();
        try {
          downloadReport(filename, contents, type);
        } catch {
          showToast(t('reportDownloadFailed'));
        }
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
      const liveTotal = roster.length || Math.max(liveDone + (effectiveLive?.activeSpeakerId ? 1 : 0), 3);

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
                  phaseInfo.phase === 'between' && boards.length > 0 && !goalProgress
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
                  doExport(`${fileBase}-research.md`, researchMarkdownReport(reportProjection, t), 'text/markdown;charset=utf-8');
                },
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