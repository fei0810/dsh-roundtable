    function RoundAnchorCard(props) {
      const projHook = typeof props.useProjection === 'function' ? props.useProjection : NOOP_HOOK;
      const projection = projHook(PROJECTION_KEY) || props.projection;

      const [liveUpdate, setLiveUpdate] = React.useState(null);
      const [expandedTldr, setExpandedTldr] = React.useState(false);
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
              if (mounted) sr.openTab(TAB_KIND, { params: { view: 'timeline', liveCallId: props.callId } });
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
        publishFocus({
          sessionId,
          view: params.view || 'timeline',
          round: params.round ?? null,
          turnKey: params.speakerId && params.round ? `r${params.round}-${params.speakerId}` : '',
          cruxId: '',
          checkId: '',
          origin: 'left-round',
        });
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
              onClick: () => openWorkbench({ view: 'timeline', round: live?.round }),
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
                    onClick: () => openWorkbench({ view: 'timeline', round: live?.round, speakerId: s.id }),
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

      const boardSyncedForRound = Boolean(projection?.boards?.some(b => b.round === meta.round));
      const compactView = boardSyncedForRound && !expandedTldr;

      return h('section', { className: `iprs-anchor${compactView ? ' is-compact' : ''}`, 'data-tool': ROUND_TOOL }, style,
        h('div', { className: 'iprs-anchor-head' },
          h('div', { className: 'iprs-meta-line' },
            `${t('round', { n: meta.round })} · ${t(`mode.${meta.mode}`)} · ${t('speakersCount', { n: meta.statements.length })}`),
          h('div', { className: 'iprs-toolbar' },
            boardSyncedForRound
              ? h('button', {
                  type: 'button',
                  className: 'iprs-icon-btn',
                  onClick: () => setExpandedTldr(v => !v),
                }, expandedTldr ? t('collapseTurn') : t('expandTurn'))
              : null,
            h('button', {
              type: 'button',
              className: 'iprs-link-btn',
              onClick: () => openWorkbench({ round: meta.round, view: 'timeline' }),
            }, t('openSidebar')))),
        !compactView && meta.question ? h('div', { className: 'iprs-question-sm' }, meta.question) : null,
        !compactView
          ? h('div', { className: 'iprs-tldr-list' },
              meta.statements.map((st, i) => {
                const accent = seatAccentFor(accentMap, st.id, i);
                return h('button', {
                  key: (st.id || 's') + ':' + i,
                  type: 'button',
                  className: 'iprs-tldr-row',
                  style: { '--iprs-accent': accent },
                  onClick: () => openWorkbench({ round: meta.round, view: 'timeline', speakerId: st.id }),
                },
                h('span', { className: 'iprs-mini-badge' }, monogramOf(st.name)),
                h('div', { className: 'iprs-tldr-text' },
                  h('span', { className: 'iprs-tldr-name' }, st.name),
                  st.action ? h('span', { className: 'iprs-tag', 'data-tone': actionToneOf(st.action) }, st.action) : null,
                  st.status === 'ok' ? snippetTldr(st) : t('absent')));
              }))
          : null);
    }

    function RoundDiffCard(props) {
      const projHook = typeof props.useProjection === 'function' ? props.useProjection : NOOP_HOOK;
      const projection = projHook(PROJECTION_KEY) || props.projection;
      const focusSnap = useFocusStore();
      const srRef = React.useRef(null);
      srRef.current = props.sidebarRight || null;
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
      const t = props.t;
      const style = h('style', null, CSS);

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

      const ledger = ensureClientLedger(projection);
      const cruxById = new Map((ledger.cruxes || []).map(c => [c.id, c]));
      const evByKey = new Map((ledger.evidence || []).map(e => [e.id || e.key, e]));
      const roundDiff = (ledger.roundDiffs || []).find(d => d.round === meta.round);
      const speakerNameById = new Map((projection?.roster || []).map(r => [r.id, r.name]));

      const rows = [];
      if (roundDiff) {
        const pushCruxRows = (ids, labelKey) => {
          for (const id of ids || []) {
            const c = cruxById.get(id);
            if (!c) continue;
            const latestPos = (c.positions || []).slice(-1)[0];
            const summary = c.resolution
              ? c.resolution
              : (latestPos ? `${speakerNameById.get(latestPos.speakerId) || t('youLabel')}：${latestPos.text}` : c.question);
            rows.push({
              kind: t(labelKey),
              cruxId: c.id,
              checkId: '',
              badge: t('cruxBadge', { code: c.code || '?' }),
              text: summary,
              tone: labelKey === 'diffSettled' ? 'ok' : '',
            });
          }
        };
        pushCruxRows(roundDiff.settled, 'diffSettled');
        pushCruxRows(roundDiff.converged, 'diffConverged');
        pushCruxRows(roundDiff.moved, 'diffMoved');
        pushCruxRows(roundDiff.raised, 'diffRaised');
        for (const evKey of roundDiff.newEvidence || []) {
          const ev = evByKey.get(evKey);
          if (!ev) continue;
          rows.push({
            kind: t('diffNewEvidence'),
            cruxId: '',
            checkId: ev.id || ev.key,
            badge: ev.status === 'verified' ? t('fact.verified') : t('fact.unverified'),
            text: ev.claim,
            tone: ev.status === 'verified' ? 'ok' : 'warn',
          });
        }
      }

      const jumpToLedger = (cruxId = '', checkId = '') => {
        publishFocus({
          sessionId,
          view: 'ledger',
          round: meta.round,
          turnKey: '',
          cruxId,
          checkId,
          origin: 'left-diff',
        });
        try {
          srRef.current?.openTab?.(TAB_KIND, { params: { view: 'ledger', round: meta.round, cruxId, checkId } });
        } catch {}
      };

      const sameFocusSession = !focusSnap.sessionId || !sessionId || focusSnap.sessionId === sessionId;
      const isWatchingThisRound = sameFocusSession && focusSnap.view !== '' && (focusSnap.round === meta.round || (!focusSnap.round && projection?.rounds?.at(-1)?.round === meta.round));

      if (rows.length === 0) {
        return h('section', { className: 'iprs-diff-card', 'data-tool': BOARD_TOOL }, style,
          h('div', { className: 'iprs-diff-head' },
            h('span', { className: 'iprs-diff-title' }, t('boardSynced', { n: meta.round })),
            h('span', { className: 'iprs-flex-spacer' }),
            h('button', {
              type: 'button',
              className: 'iprs-link-btn',
              onClick: () => jumpToLedger('', ''),
            }, t('openLedgerBtn'))),
          meta.coreContradiction ? h('div', { className: 'iprs-diff-legacy' }, meta.coreContradiction) : null);
      }

      return h('section', { className: 'iprs-diff-card', 'data-tool': BOARD_TOOL }, style,
        h('div', { className: 'iprs-diff-head' },
          h('span', { className: 'iprs-diff-title' }, t('diffCardTitle', { n: meta.round, count: rows.length })),
          h('span', { className: 'iprs-flex-spacer' }),
          isWatchingThisRound
            ? h('span', { className: 'iprs-diff-watching' },
                h('span', { className: 'iprs-diff-watch-dot' }),
                t('sidebarWatching'))
            : h('button', {
                type: 'button',
                className: 'iprs-link-btn',
                onClick: () => jumpToLedger(rows[0]?.cruxId || '', rows[0]?.checkId || ''),
              }, t('openLedgerBtn'))),
        h('div', { className: 'iprs-diff-rows' },
          rows.slice(0, 5).map((r, i) => h('button', {
            key: `drow-${i}`,
            type: 'button',
            className: 'iprs-diff-row',
            onClick: () => jumpToLedger(r.cruxId, r.checkId),
          },
          h('span', { className: 'iprs-diff-kind' }, r.kind),
          h('span', { className: 'iprs-diff-body' },
            h('b', { className: `iprs-diff-badge${r.tone ? ` is-${r.tone}` : ''}` }, r.badge),
            ' ',
            r.text)))));
    }

    function ReportCard(props) {
      const projHook = typeof props.useProjection === 'function' ? props.useProjection : NOOP_HOOK;
      const projection = projHook(PROJECTION_KEY) || props.projection;
      const srRef = React.useRef(null);
      srRef.current = props.sidebarRight || null;
      const rpcRef = React.useRef(null);
      rpcRef.current = props.connection && props.connection.rpc && typeof props.connection.rpc.call === 'function'
        ? props.connection.rpc
        : null;
      const hasRpc = rpcRef.current !== null;
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
      const callId = props.callId;
      const t = props.t;
      const style = h('style', null, CSS);
      const [toastMsg, setToastMsg] = React.useState('');
      const [reportLiveUpdate, setReportLiveUpdate] = React.useState(null);
      const isRunning = props.phase === 'preparing' || props.phase === 'start';

      React.useEffect(() => {
        if (props.phase !== 'start' || !callId || !hasRpc) return undefined;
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
              const res = await rpc.call(RPC_CHANNEL, 'watch', { sessionId, callId, revision }, controller.signal);
              if (cancelled || controller.signal.aborted) break;
              if (!res || res.ok !== true) {
                if (res?.error?.code === 'roundtable-sidebar/forbidden'
                    || res?.error?.code === 'roundtable-sidebar/invalid-request') break;
                await new Promise(resolve => setTimeout(resolve, 750));
                continue;
              }
              const value = res.value;
              if (value?.snapshot?.kind === 'report') {
                setReportLiveUpdate({ sessionId, callId, snapshot: value.snapshot });
              }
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
      }, [props.phase, callId, sessionId, hasRpc]);

      const reportLive = reportLiveUpdate?.sessionId === sessionId && reportLiveUpdate.callId === callId
        ? reportLiveUpdate.snapshot
        : null;
      const elapsedSec = useElapsedSeconds(isRunning, reportLive?.startedAt);

      if (isRunning) {
        const statusText = reportLive?.stage === 'finalizing'
          ? t('reportFinalizing')
          : (elapsedSec > 0 ? t('reportSynthesizingElapsed', { sec: elapsedSec }) : t('reportSynthesizing'));
        return h('section', { className: 'iprs-report-card', 'data-tool': REPORT_TOOL }, style,
          h('span', { className: 'iprs-meta-line' }, statusText));
      }
      const meta = props.block?.isError ? null : (extractMeta(props.block, REPORT_META_KIND) || projection?.report);
      if (!meta) {
        return h('section', { className: 'iprs-report-card', 'data-tool': REPORT_TOOL }, style,
          h('div', { className: 'iprs-meta-line' }, resultText(props.block) || t('reportUnavailable')));
      }

      const ledger = ensureClientLedger(projection);
      const isExplore = (meta.questionType || projection?.questionType) !== 'execute';
      const settledCount = (ledger.cruxes || []).filter(c => c.status === 'settled').length;
      const activeCount = (ledger.cruxes || []).filter(c => c.status === 'open' || c.status === 'converging').length;
      const blindCount = (ledger.blindSpots || []).length;
      const actionsCount = Array.isArray(meta.sections?.actions) ? meta.sections.actions.length : 0;
      const risksCount = Array.isArray(meta.sections?.risks) ? meta.sections.risks.length : 0;
      const recCount = Array.isArray(meta.sections?.recommendation) ? meta.sections.recommendation.length : 0;
      const isConfirmed = meta.status === 'confirmed';
      const historical = !isConfirmed && (meta.reviewVersion || projection?.report?.reviewVersion) &&
        (projection?.report?.status !== 'draft' || projection.report.reviewVersion !== meta.reviewVersion || projection.report.round !== meta.round);

      const openReportInSidebar = () => {
        publishFocus({
          sessionId,
          view: 'report',
          round: meta.round,
          turnKey: '',
          cruxId: '',
          checkId: '',
          origin: 'left-report',
        });
        try {
          srRef.current?.openTab?.(TAB_KIND, { params: { view: 'report', round: meta.round } });
        } catch {}
      };

      const downloadReportHtml = () => {
        try {
          const topic = projection?.topic || 'roundtable';
          const safeTopic = topic.toWellFormed().replace(/[<>:"/\\|?*%#\p{Cc}\p{Cf}]/gu, '_').replace(/^[.\s]+|[.\s]+$/gu, '') || 'roundtable';
          const fileBase = Array.from(safeTopic).slice(0, 48).join('');
          const archiveName = `${fileBase}-archive.html`;
          const reportProj = { ...(projection || {}), boards: Array.isArray(projection?.boards) ? projection.boards : [], topic, report: meta };
          downloadReport(`${fileBase}-${isExplore ? 'insight' : 'action'}.html`, actionReport(reportProj, archiveName, t), 'text/html;charset=utf-8');
        } catch {
          setToastMsg(t('reportDownloadFailed'));
        }
      };

      return h('section', { className: 'iprs-report-card', 'data-tool': REPORT_TOOL }, style,
        h('div', { className: 'iprs-report-card-head' },
          iconSvg('doc', 15),
          h('span', null, `${t(isExplore ? 'reportInsight' : 'reportAction')} · ${t('generatedFromLedger')}`),
          h('span', { className: 'iprs-flex-spacer' }),
          h('span', { className: `iprs-report-status ${isConfirmed ? 'is-ok' : 'is-warn'}` },
            t(isConfirmed ? 'reportConfirmed' : historical ? 'oldDraft' : 'pendingConfirm'))),
        h('div', { className: 'iprs-serif-h2' }, projection?.topic || t('tabTitle')),
        isExplore
          ? h('div', { className: 'iprs-report-stats' },
              h('div', { className: 'iprs-stat-cell' }, h('b', null, String(settledCount)), h('span', null, t('statSettled'))),
              h('div', { className: 'iprs-stat-cell' }, h('b', null, String(activeCount)), h('span', null, t('statActiveDisc'))),
              h('div', { className: 'iprs-stat-cell' }, h('b', null, String(blindCount)), h('span', null, t('statBlindSpots'))))
          : h('div', { className: 'iprs-report-stats' },
              h('div', { className: 'iprs-stat-cell' }, h('b', null, String(recCount)), h('span', null, t('reportSection.recommendation'))),
              h('div', { className: 'iprs-stat-cell' }, h('b', null, String(actionsCount)), h('span', null, t('reportSection.actions'))),
              h('div', { className: 'iprs-stat-cell' }, h('b', null, String(risksCount)), h('span', null, t('reportSection.risks')))),
        h('div', { className: 'iprs-report-card-sub' }, t(historical ? 'reportHistory' : 'reportCardSyncHint')),
        meta.synthesisMode === 'deterministic_fallback' || meta.reusedDraft
          ? h('div', { className: 'iprs-report-card-sub' }, reportNotice(meta, t))
          : null,
        h('div', { className: 'iprs-report-card-btns' },
          h('button', {
            type: 'button',
            className: 'iprs-foot-btn is-primary',
            onClick: openReportInSidebar,
          }, t('readReportSidebar')),
          historical ? null : retryWriterControl(meta, props.inputActions, msg => {
            setToastMsg(msg);
            setTimeout(() => setToastMsg(''), 2000);
          }, t),
          historical ? null : !isConfirmed
            ? h('button', {
                type: 'button',
                className: 'iprs-foot-btn',
                onClick: () => dispatchSteerText(props.inputActions, confirmPrompt(meta, t), ({ prefilled, copied }) => {
                  setToastMsg(prefilled ? t('toastPrefilledConfirm') : (copied ? t('toastCopiedConfirm') : t('copyFailed')));
                  setTimeout(() => setToastMsg(''), 2000);
                }),
              }, t('confirmReportDirect'))
            : h('button', {
                type: 'button',
                className: 'iprs-foot-btn',
                onClick: downloadReportHtml,
              }, t('exportReportHtml')),
          h('button', {
            type: 'button',
            className: 'iprs-foot-btn',
            onClick: () => {
              try {
                const topic = projection?.topic || 'roundtable';
                const safeTopic = topic.toWellFormed().replace(/[<>:"/\\|?*%#\p{Cc}\p{Cf}]/gu, '_').replace(/^[.\s]+|[.\s]+$/gu, '') || 'roundtable';
                const fileBase = Array.from(safeTopic).slice(0, 48).join('');
                downloadReport(`${fileBase}-research.md`, researchMarkdownReport({ ...(projection || {}), topic, report: meta }, t), 'text/markdown;charset=utf-8');
              } catch {
                setToastMsg(t('reportDownloadFailed'));
              }
            },
          }, t('exportReportMd'))),
        toastMsg ? h('div', { className: 'iprs-meta-line' }, toastMsg) : null);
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
