    function DialogSheet({ open, title, subtitle, closeLabel, onClose, wide, footer, children }) {
      const sheetRef = React.useRef(null);
      const closeBtnRef = React.useRef(null);

      React.useEffect(() => {
        if (!open || typeof window === 'undefined') return undefined;
        setTimeout(() => closeBtnRef.current?.focus(), 0);
        const onKey = (ev) => {
          if (ev.key === 'Escape') {
            ev.stopPropagation();
            onClose?.();
            return;
          }
          if (ev.key === 'Tab' && sheetRef.current) {
            const focusables = sheetRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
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
      }, [open, onClose]);

      if (!open) return null;
      const node = h('div', {
        className: 'iprs-sheet-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
        onClick: () => onClose?.(),
      },
      h('div', {
        ref: sheetRef,
        className: `iprs-sheet-panel${wide ? ' is-wide' : ''}`,
        onClick: ev => ev.stopPropagation(),
      },
      h('div', { className: 'iprs-sheet-handle', 'aria-hidden': 'true' }),
      h('div', { className: 'iprs-sheet-head' },
        h('div', { className: 'iprs-sheet-head-info' },
          h('div', { className: 'iprs-sheet-title' }, title),
          subtitle ? h('div', { className: 'iprs-sheet-sub' }, subtitle) : null),
        h('button', {
          ref: closeBtnRef,
          type: 'button',
          className: 'iprs-sheet-close',
          'aria-label': closeLabel || 'Close',
          onClick: () => onClose?.(),
        }, '×')),
      h('div', { className: 'iprs-sheet-body' }, children),
      footer || null));

      if (ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined') {
        return ReactDOM.createPortal(node, document.body);
      }
      return node;
    }

    function SpeechSheet({
      target,
      projection,
      ledger,
      accentMap,
      speakerNameById,
      onSelectTarget,
      onJumpToCrux,
      onClose,
      t,
    }) {
      if (!target) return null;
      const rounds = Array.isArray(projection?.rounds) ? projection.rounds : [];
      const roster = Array.isArray(projection?.roster) ? projection.roster : [];
      const roundObj = rounds.find(r => r.round === target.round) || rounds.at(-1);
      if (!roundObj) return null;
      const statements = Array.isArray(roundObj.statements) ? roundObj.statements : [];
      const spIdx = Math.max(0, statements.findIndex(s => s.id === target.speakerId));
      const speech = statements[spIdx];
      if (!speech) return null;

      const seat = roster.find(r => r.id === speech.id);
      const acc = seatAccentFor(accentMap, speech.id, spIdx);
      const { thesis } = extractThesisAndPreview(speech);
      const cruxes = Array.isArray(ledger?.cruxes) ? ledger.cruxes : [];
      const cruxById = new Map(cruxes.map(c => [c.id, c]));
      const roundEffects = Array.isArray(ledger?.effectsByRound?.[roundObj.round]) ? ledger.effectsByRound[roundObj.round] : [];
      const speechEffects = roundEffects.filter(ef => ef.ref === `r${roundObj.round}-${speech.id}`);
      const exchanges = parseExchanges(speech, roundObj, roster, speechEffects, cruxById, t);

      const moveLines = [];
      for (const ef of speechEffects) {
        const c = cruxById.get(ef.crux);
        if (c) moveLines.push(`${t(`effectKind.${ef.kind}`)} · ${t('cruxBadge', { code: c.code })}（${c.question}）`);
      }
      if (moveLines.length === 0) {
        for (const c of cruxes) {
          const p = (c.positions || []).find(pos => pos.speakerId === speech.id && pos.round === roundObj.round);
          if (p) moveLines.push(`${t('cruxBadge', { code: c.code })} · ${t(`posMove.${p.move || 'new'}`)}：${p.text}`);
        }
      }

      const prevSpeech = spIdx > 0 ? statements[spIdx - 1] : null;
      const nextSpeech = spIdx < statements.length - 1 ? statements[spIdx + 1] : null;

      const bodyText = String(speech.body || '').trim();
      const bodyParas = bodyText.split(/\n\s*\n/u).map(p => p.trim()).filter(Boolean);
      const hasLeadingBoldThesis = bodyParas.length > 1 && /^\*\*[^*\n]+\*\*$/u.test(bodyParas[0]);
      const displayBody = hasLeadingBoldThesis ? bodyParas.slice(1).join('\n\n') : (speech.body || speech.tldr || t('absent'));

      const pagerNode = h('div', { className: 'iprs-sheet-pager' },
        h('button', {
          type: 'button',
          className: 'iprs-pill-btn',
          disabled: !prevSpeech,
          onClick: () => prevSpeech && onSelectTarget?.({ round: roundObj.round, speakerId: prevSpeech.id }),
        }, `← ${prevSpeech ? prevSpeech.name : t('prevSpeaker')}`),
        h('span', { className: 'iprs-pager-mid' }, t('sheetRoundPos', { idx: spIdx + 1, total: statements.length })),
        h('button', {
          type: 'button',
          className: 'iprs-pill-btn',
          disabled: !nextSpeech,
          onClick: () => nextSpeech && onSelectTarget?.({ round: roundObj.round, speakerId: nextSpeech.id }),
        }, `${nextSpeech ? nextSpeech.name : t('nextSpeaker')} →`));

      return h(DialogSheet, {
        open: true,
        title: speech.name,
        subtitle: `${t('round', { n: roundObj.round })}${speech.action ? ` · ${speech.action}` : ''}${seat?.stance ? ` · ${seat.stance.slice(0, 32)}${seat.stance.length > 32 ? '…' : ''}` : ''}`,
        closeLabel: t('closeSheet'),
        footer: pagerNode,
        onClose,
      },
      h('div', { className: 'iprs-speech-sheet', style: { '--iprs-accent': acc } },
        seat?.dossier
          ? h('details', { className: 'iprs-roster-dossier' },
              h('summary', null, t('speakerDossier')),
              h('div', { className: 'iprs-roster-dossier-body' }, seat.dossier))
          : null,

        moveLines.length > 0
          ? h('div', { className: 'iprs-impact-callout' },
              h('div', { className: 'iprs-impact-head' }, t('speechImpactTitle')),
              moveLines.map((line, i) => h('div', { key: i, className: 'iprs-impact-line' }, line)))
          : null,

        thesis ? h('div', { className: 'iprs-serif-h2' }, thesis) : null,

        h('div', { className: 'iprs-speech' },
          h(RichBody, { text: displayBody, t })),

        exchanges.length > 0
          ? h('div', { className: 'iprs-replying-box' },
              h('div', { className: 'iprs-sec-label' }, t('speechRespondingTitle')),
              h('div', { className: 'iprs-replying-chips' },
                exchanges.map((ex, i) => {
                  const hasSpeakerReply = Boolean(ex.targetId && ex.targetId !== 'user' && statements.some(s => s.id === ex.targetId));
                  return hasSpeakerReply
                    ? h('button', {
                        key: i,
                        type: 'button',
                        className: 'iprs-ref-chip',
                        onClick: () => onSelectTarget?.({ round: roundObj.round, speakerId: ex.targetId }),
                      }, `${ex.kind} · ${ex.target}`)
                    : h('span', { key: i, className: 'iprs-ref-chip' }, `${ex.kind} · ${ex.target}`);
                })))
          : null));
    }

    function DossierSheet({ open, roster, accentMap, onClose, t }) {
      return h(DialogSheet, {
        open,
        title: t('rosterTitle'),
        subtitle: t('reportSimulated'),
        closeLabel: t('closeSheet'),
        onClose,
      },
      h('div', { className: 'iprs-ledger' },
        (roster || []).map((sp, i) => {
          const acc = seatAccentFor(accentMap, sp.id, i);
          const planned = sp.assignedRoute || (sp.assignedProvider ? `${sp.assignedProvider}/${sp.assignedModel}` : '');
          const actual = sp.actualModel || sp.model || '';
          let routeDisplay = shortModelName(actual || planned);
          if (sp.lastStatus === 'failed') {
            routeDisplay = `${planned ? shortModelName(planned) + ' · ' : ''}${t('rosterFailed')}`;
          } else if (sp.usedFallback || (sp.assignedProvider && !actual)) {
            routeDisplay = `${planned ? shortModelName(planned) + ' → ' : ''}${t('modelFallback')}`;
          }
          return h('div', { key: sp.id, className: 'iprs-ledger-row', style: { '--iprs-accent': acc } },
            h('div', { className: 'iprs-ledger-top' },
              h('div', { className: 'iprs-turn-id' },
                h('span', { className: 'iprs-mini-badge' }, monogramOf(sp.name)),
                h('span', { className: 'iprs-tldr-name' }, sp.name)),
              routeDisplay ? h('span', { className: 'iprs-model-txt', title: planned || actual }, routeDisplay) : null),
            sp.introduction ? h('div', { className: 'iprs-ledger-desc' }, sp.introduction) : null,
            sp.stance ? h('div', { className: 'iprs-ledger-desc' }, sp.stance) : null,
            sp.dossier
              ? h('details', { className: 'iprs-roster-dossier', open: true },
                  h('summary', null, t('speakerDossier')),
                  h('div', { className: 'iprs-roster-dossier-body' }, sp.dossier))
              : null);
        })));
    }

    function MetricsGrid({ metrics, t }) {
      const avgRound = formatDurationMs(metrics?.roundTiming?.avgRoundDurationMs) || t('metricNa');
      const items = [
        [t('metricClashRate'), formatMetricRate(metrics?.clashRate, 'clashedStatements', 'eligibleStatements', t)],
        [t('metricUserParticipation'), formatMetricRate(metrics?.userParticipationRate, 'roundsWithUserInput', 'totalRounds', t)],
        [t('metricUserResponse'), formatMetricRate(metrics?.userResponseRate, 'respondedRounds', 'roundsWithUserInput', t)],
        [t('metricBoardRetry'), formatMetricRate(metrics?.boardRetryRate, 'failures', 'calls', t)],
        [t('metricGuestFallback'), formatMetricRate(metrics?.guestFallbackRate, 'fallbackStatements', 'totalStatements', t)],
        [t('metricRoundDuration'), avgRound],
        [t('metricVerifiedShare'), formatMetricRate({ ...metrics?.factCheckCoverage, rate: metrics?.factCheckCoverage?.verifiedRate }, 'verifiedClaims', 'totalClaims', t)],
        [t('metricUniqueSources'), String(metrics?.factCheckCoverage?.uniqueSources ?? 0)],
        [t('metricFactCoverage'), formatMetricRate({
          ...metrics?.factCheckCoverage,
          rate: metrics?.factCheckCoverage?.locatableRate ?? null,
        }, 'locatableVerified', 'verifiedClaims', t)],
        [t('metricSearchGrounded'), formatMetricRate({
          ...metrics?.factCheckCoverage,
          rate: metrics?.factCheckCoverage?.searchGroundedRate ?? null,
        }, 'searchGroundedVerified', 'verifiedClaims', t)],
        [t('metricGoalInterrupt'), formatMetricRate(metrics?.goalInterruptionRate, 'goalsInterrupted', 'goalsCreated', t)],
      ];
      return h('div', { className: 'iprs-metrics-grid' },
        items.map(([label, value], idx) => h('div', { key: idx, className: 'iprs-metric-card' },
          h('span', { className: 'iprs-metric-label' }, label),
          h('span', { className: 'iprs-metric-value' }, value))));
    }

    function MetricsSheet({ open, metrics, onClose, t }) {
      return h(DialogSheet, {
        open,
        title: t('metricsTitle'),
        closeLabel: t('closeSheet'),
        onClose,
      }, h(MetricsGrid, { metrics, t }));
    }

    function GraphSheet({
      open,
      boards,
      accentMap,
      speakerNameById,
      onFilterSpeaker,
      onClose,
      t,
    }) {
      const latestRound = boards?.at(-1)?.round || 0;
      const [selectedRound, setSelectedRound] = React.useState(latestRound);
      const [mode, setMode] = React.useState('graph');
      const [copyState, setCopyState] = React.useState('idle');

      React.useEffect(() => {
        if (open) setSelectedRound(boards?.at(-1)?.round || 0);
      }, [open, latestRound]);

      const activeBoard = boards.find(b => b.round === selectedRound) || boards.at(-1);
      const hasGraph = Boolean(activeBoard && Array.isArray(activeBoard.graphNodes) && activeBoard.graphNodes.length >= 2);

      return h(DialogSheet, {
        open,
        wide: true,
        title: t('knowledgeGraph'),
        subtitle: activeBoard ? t('round', { n: activeBoard.round }) : undefined,
        closeLabel: t('closeSheet'),
        onClose,
      },
      activeBoard
        ? h('div', { className: 'iprs-graph-sheet' },
            h('div', { className: 'iprs-stepper-row' },
              h('div', { className: 'iprs-stepper' },
                boards.map((b, idx) => h('div', { key: b.round, className: 'iprs-step-item' },
                  idx > 0 ? h('span', { className: 'iprs-step-line' }) : null,
                  h('button', {
                    type: 'button',
                    className: 'iprs-step-btn',
                    'aria-current': activeBoard.round === b.round ? 'step' : undefined,
                    onClick: () => setSelectedRound(b.round),
                  }, t('roundShort', { n: b.round }))))),
              h('div', { className: 'iprs-toolbar' },
                hasGraph
                  ? h('div', { className: 'iprs-seg', role: 'group' },
                      h('button', {
                        type: 'button',
                        className: 'iprs-seg-btn',
                        'aria-pressed': String(mode === 'graph'),
                        onClick: () => setMode('graph'),
                      }, t('viewModeGraph')),
                      h('button', {
                        type: 'button',
                        className: 'iprs-seg-btn',
                        'aria-pressed': String(mode === 'ascii'),
                        onClick: () => setMode('ascii'),
                      }, t('viewModeAscii')))
                  : null,
                !hasGraph || mode === 'ascii'
                  ? h('button', {
                      type: 'button',
                      className: 'iprs-icon-btn',
                      onClick: () => copyText(activeBoard.graph, (ok) => {
                        setCopyState(ok ? 'copied' : 'error');
                        setTimeout(() => setCopyState('idle'), 1500);
                      }),
                    }, copyState === 'copied' ? t('copiedGraph') : t('copyGraph'))
                  : null)),
            hasGraph && mode === 'graph'
              ? h(DialecticalGraph, {
                  nodes: activeBoard.graphNodes,
                  edges: activeBoard.graphEdges || [],
                  accentMap,
                  speakerNameById,
                  onFilterSpeaker: spId => {
                    onClose?.();
                    onFilterSpeaker?.(activeBoard.round, spId);
                  },
                  t,
                  wide: true,
                })
              : h('pre', { className: 'iprs-graph-pre', tabIndex: 0 }, activeBoard.graph))
        : h('div', { className: 'iprs-empty' }, t('noBoardYet')));
    }
