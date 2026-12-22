    function CruxAxisTrack({ crux, latestRound, speakerNameById, accentMap, t }) {
      if (!crux.axis || !Array.isArray(crux.positions)) return null;
      const positioned = crux.positions.filter(p => typeof p.position === 'number' && Number.isFinite(p.position));
      const unpositioned = crux.positions.filter(p => !(typeof p.position === 'number' && Number.isFinite(p.position)));
      const history = Array.isArray(crux.history) ? crux.history : [];
      const axisChanged = Boolean(crux.axisChanged || history.some(hStep => hStep && hStep.axisChanged));
      if (positioned.length === 0 && !axisChanged) return null;

      // Collect earliest prior-round coordinate per speaker for readable drift comparison.
      const prevPosBySpeaker = new Map();
      if (!axisChanged && history.length > 1) {
        const latestHistoryRound = history[history.length - 1]?.round;
        for (const hStep of history) {
          if (hStep.round >= latestHistoryRound) continue;
          for (const hp of hStep.positions || []) {
            if (typeof hp.position === 'number' && Number.isFinite(hp.position) && !prevPosBySpeaker.has(hp.speakerId)) {
              prevPosBySpeaker.set(hp.speakerId, { position: hp.position, round: hStep.round });
            }
          }
        }
      }

      const nameOf = id => speakerNameById.get(id) || (id === 'user' ? t('youLabel') : id);
      const clampPct = val => Math.max(5, Math.min(95, Math.round(val)));
      const shortPole = (s) => {
        const chars = Array.from(String(s || '').trim());
        return chars.length > 12 ? chars.slice(0, 11).join('') + '…' : chars.join('');
      };
      const maxRoundSeen = Math.max(latestRound || 1, crux.lastMovedRound || 1);

      return h('div', { className: 'iprs-crux-spectrum' },
        h('div', { className: 'iprs-spectrum-poles' },
          h('span', { className: 'iprs-spectrum-pole' }, `← ${crux.axis.left}`),
          h('span', { className: 'iprs-spectrum-midlabel' }, t('spectrumMid')),
          h('span', { className: 'iprs-spectrum-pole is-right' }, `${crux.axis.right} →`)),
        axisChanged
          ? h('div', { className: 'iprs-spectrum-axis-note' }, t('spectrumAxisChanged'))
          : null,
        h('div', { className: 'iprs-spectrum-lanes' },
          positioned.map((pos, idx) => {
            const cur = clampPct(pos.position);
            const curRound = pos.round || crux.lastMovedRound || maxRoundSeen;
            const prevInfo = axisChanged ? null : prevPosBySpeaker.get(pos.speakerId);
            const hasShift = Boolean(!axisChanged && prevInfo && Math.abs(prevInfo.position - pos.position) >= 4);
            const prev = prevInfo ? clampPct(prevInfo.position) : cur;
            const acc = seatAccentFor(accentMap, pos.speakerId, idx);
            const spName = nameOf(pos.speakerId);

            let deltaText = '';
            if (hasShift) {
              const targetPole = pos.position > prevInfo.position ? shortPole(crux.axis.right) : shortPole(crux.axis.left);
              deltaText = t('spectrumLeanToward', { from: prevInfo.round, to: curRound, pole: targetPole });
            } else if (prevInfo) {
              deltaText = t('spectrumHeld');
            } else if (maxRoundSeen > 1 && curRound > 1) {
              deltaText = t('spectrumNewAt', { round: curRound });
            }

            const span = Math.abs(cur - prev);
            const midPct = (cur + prev) / 2;

            return h('div', {
              key: `lane-${pos.speakerId}`,
              className: 'iprs-spectrum-lane',
              style: { '--iprs-accent': acc },
            },
            h('div', { className: 'iprs-spectrum-lane-head' },
              h('span', { className: 'iprs-spectrum-speaker' },
                h('span', { className: 'iprs-spectrum-dot-mini' }),
                h('span', { className: 'iprs-spectrum-name' }, spName)),
              deltaText
                ? h('span', { className: `iprs-spectrum-delta${hasShift ? ' is-shifted' : ''}` }, deltaText)
                : null),
            h('div', { className: 'iprs-spectrum-bar', title: `${spName}: ${pos.text}` },
              h('span', { className: 'iprs-spectrum-rail' }),
              h('span', { className: 'iprs-spectrum-tick', 'aria-hidden': 'true' }),
              hasShift
                ? h(React.Fragment, null,
                    h('span', {
                      className: 'iprs-spectrum-connector',
                      style: { left: `${Math.min(cur, prev)}%`, width: `${span}%` },
                    }),
                    h('span', {
                      className: 'iprs-spectrum-node is-prev',
                      style: { left: `${prev}%` },
                      title: `${spName} · ${t('roundShort', { n: prevInfo.round })}`,
                    }),
                    span >= 12
                      ? h('span', {
                          className: 'iprs-spectrum-arrow',
                          style: { left: `${midPct}%` },
                          'aria-hidden': 'true',
                        }, cur > prev ? '▸' : '◂')
                      : null)
                : null,
              h('span', {
                className: `iprs-spectrum-node is-cur${hasShift ? ' is-shifted' : ''}`,
                style: { left: `${cur}%` },
                title: `${spName} · ${t('roundShort', { n: curRound })}: ${pos.text}`,
              })));
          })),
        unpositioned.length > 0
          ? h('div', { className: 'iprs-spectrum-unpositioned' },
              `${t('spectrumUnpositioned')}${unpositioned.map(p => nameOf(p.speakerId)).join(' / ')}`)
          : null);
    }

    function LedgerView({
      inputActions,
      sessionId,
      projection,
      ledger,
      phaseInfo,
      focusSnap,
      accentMap,
      speakerNameById,
      roster,
      metrics,
      showCollapsedMetaDefault,
      onOpenSpeech,
      onOpenReportView,
      onOpenGraph,
      onToast,
      t,
    }) {
      const [steerOpenCrux, setSteerOpenCrux] = React.useState('');
      const [counterDraft, setCounterDraft] = React.useState('');
      const rootRef = React.useRef(null);
      const boards = Array.isArray(projection?.boards) ? projection.boards : [];
      const rounds = Array.isArray(projection?.rounds) ? projection.rounds : [];
      const topicTitle = projection?.topic || t('tabTitle');
      const cruxes = Array.isArray(ledger?.cruxes) ? ledger.cruxes : [];
      const isLegacy = boards.length > 0 && cruxes.length === 0;

      const settledCruxes = cruxes.filter(c => c.status === 'settled');
      const convergingCruxes = cruxes.filter(c => c.status === 'converging');
      const openCruxes = cruxes.filter(c => c.status === 'open');
      const activeCruxes = [...openCruxes, ...convergingCruxes]
        .sort((a, b) => ((b.lastMovedRound || 0) - (a.lastMovedRound || 0)) || ((b.history?.length || 0) - (a.history?.length || 0)));

      const evidenceList = Array.isArray(ledger?.evidence) ? ledger.evidence : [];
      const attentionEvidence = evidenceList.filter(ev => ev.status !== 'verified' && (!ev.cruxIds || ev.cruxIds.length === 0));
      const otherEvidence = evidenceList.filter(ev => !(ev.status !== 'verified' && (!ev.cruxIds || ev.cruxIds.length === 0)));
      const evidenceById = new Map(evidenceList.map(ev => [ev.id || ev.key, ev]));

      const nameOf = (id) => {
        if (id === 'user') return t('youLabel');
        if (id === 'moderator') return t('moderatorLabel');
        return speakerNameById.get(id) || id;
      };

      const latestRound = rounds.at(-1)?.round || boards.at(-1)?.round || 0;
      const sameFocusSession = !focusSnap?.sessionId || !sessionId || focusSnap.sessionId === sessionId;
      const focusedCruxId = sameFocusSession ? (focusSnap?.cruxId || '') : '';
      const focusedCheckId = sameFocusSession ? (focusSnap?.checkId || '') : '';
      const focusedCheckNorm = normalizeClientCheckId(focusedCheckId.replace(/^check:/u, ''));
      const isCheckFocused = (ev) => Boolean(focusedCheckId && (
        focusedCheckId === ev.key
        || focusedCheckId === ev.id
        || focusedCheckId === ev.anchor
        || (focusedCheckNorm && (ev.id === focusedCheckNorm || ev.key === focusedCheckNorm))
        || (Array.isArray(ev.history) && ev.history.some(hItem => hItem.anchor === focusedCheckId))
      ));

      React.useEffect(() => {
        if (!focusedCruxId && !focusedCheckId) return;
        const el = rootRef.current?.querySelector?.('[data-focused="true"]');
        el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      }, [focusSnap?.ts, focusedCruxId, focusedCheckId]);

      const triggerSteer = (promptText) => {
        dispatchSteerText(inputActions, promptText, ({ prefilled, copied }) => {
          onToast?.(prefilled ? t('toastPrefilled') : (copied ? t('toastCopiedPrompt') : t('copyFailed')));
        });
      };

      const renderFactSources = (source) => {
        const children = [];
        let offset = 0;
        const urls = /https?:\/\/(?:(?![;,]https?:\/\/)[^\s<>"'`，；、。（）【】「」『』《》：])+/giu;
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
      };

      const footerMetaBlock = (roster?.length > 0 || metrics)
        ? h('details', { className: 'iprs-ledger-meta-details', open: showCollapsedMetaDefault || undefined },
            h('summary', null, `${t('rosterTitle')} · ${t('metricsTitle')}`),
            Array.isArray(roster) && roster.length > 0
              ? h('div', { className: 'iprs-ledger' },
                  roster.map((sp, i) => h('div', { key: sp.id, className: 'iprs-ledger-row', style: { '--iprs-accent': seatAccentFor(accentMap, sp.id, i) } },
                    h('div', { className: 'iprs-ledger-top' },
                      h('div', { className: 'iprs-turn-id' },
                        h('span', { className: 'iprs-mini-badge' }, monogramOf(sp.name)),
                        h('span', { className: 'iprs-tldr-name' }, sp.name)),
                      sp.model || sp.assignedRoute ? h('span', { className: 'iprs-model-txt' }, shortModelName(sp.actualModel || sp.model || sp.assignedRoute)) : null),
                    sp.dossier
                      ? h('details', { className: 'iprs-roster-dossier' },
                          h('summary', null, t('speakerDossier')),
                          h('div', { className: 'iprs-roster-dossier-body' }, sp.dossier))
                      : null)))
              : null,
            metrics ? h(MetricsGrid, { metrics, t }) : null)
        : null;

      if (isLegacy) {
        return h('div', { ref: rootRef, className: 'iprs-wb-body iprs-ledger-body' },
          h('header', { className: 'iprs-ledger-head' },
            h('h1', { className: 'iprs-serif-h1' }, topicTitle),
            h('p', { className: 'iprs-ledger-summary' }, t('legacyLedgerNotice'))),
          h('section', { className: 'iprs-ledger-sec' },
            h('div', { className: 'iprs-sec-label' }, t('coreContradiction')),
            boards.map(b => h('article', { key: `legacy-${b.round}`, className: 'iprs-crux-card' },
              h('div', { className: 'iprs-crux-top' },
                h('span', { className: 'iprs-crux-code' }, t('round', { n: b.round })),
                h('span', { className: 'iprs-crux-origin' }, b.tensionAxis ? `${b.tensionAxis.left} ↔ ${b.tensionAxis.right}` : '')),
              h('h2', { className: 'iprs-serif-h2' }, b.coreContradiction),
              b.synthesis ? h('p', { className: 'iprs-crux-summary' }, b.synthesis) : null))),
          otherEvidence.length > 0 || attentionEvidence.length > 0
            ? h('section', { className: 'iprs-ledger-sec' },
                h('div', { className: 'iprs-sec-label' }, t('ledgerEvidence')),
                evidenceList.map(ev => h('div', { key: ev.key, className: 'iprs-ev-row' },
                  h('span', { className: 'iprs-tag', 'data-tone': factToneOf(ev.status) }, t(`fact.${ev.status}`)),
                  h('div', { className: 'iprs-ev-body' },
                    h('span', { className: 'iprs-ev-claim' }, ev.claim),
                    ev.source ? renderFactSources(ev.source) : null))))
            : null,
          footerMetaBlock);
      }

      const leadCrux = activeCruxes[0];
      const summaryLead = leadCrux
        ? t('ledgerSummaryActive', {
            rounds: latestRound,
            total: cruxes.filter(c => c.status !== 'dropped').length,
            settled: settledCruxes.length,
            lead: leadCrux.question,
          })
        : !boards.length ? t('pendingBoard') : t('ledgerSummarySettled', { rounds: latestRound, settled: settledCruxes.length });

      const hasVisualGraph = boards.some(b => Array.isArray(b.graphNodes) && b.graphNodes.length >= 2);

      return h('div', { ref: rootRef, className: 'iprs-wb-body iprs-ledger-body' },
        h('header', { className: 'iprs-ledger-head' },
          h('h1', { className: 'iprs-serif-h1' }, topicTitle),
          h('p', { className: 'iprs-ledger-summary' }, summaryLead),
          boards.at(-1)?.scixPlan && boards.at(-1).round === latestRound && !projection.report
            ? projection.gates?.scixAuto
              ? h('span', { className: 'iprs-tag' }, t('planActive', { n: projection.gates.scixThrough }))
              : h('div', { className: 'iprs-report-confirm-bar' },
                  [1, 2, 3, 4].map(extra => h('button', {
                    type: 'button', key: extra, className: 'iprs-foot-btn',
                    onClick: () => triggerSteer(t('planApprove', { n: latestRound + extra })),
                  }, t('planLabel', { n: latestRound + extra }))))
            : null,
          cruxes.length > 0 || hasVisualGraph
            ? h('div', { className: 'iprs-overview-bar' },
                cruxes.length > 0
                  ? h('div', { className: 'iprs-status-pills' },
                      h('span', { className: 'iprs-stat-pill is-settled' }, `${t('cruxCountSettled')} ${settledCruxes.length}`),
                      h('span', { className: 'iprs-stat-pill is-converging' }, `${t('cruxCountConverging')} ${convergingCruxes.length}`),
                      h('span', { className: 'iprs-stat-pill is-open' }, `${t('cruxCountOpen')} ${openCruxes.length}`))
                  : h('span', { className: 'iprs-flex-spacer' }),
                hasVisualGraph
                  ? h('button', {
                      type: 'button',
                      className: 'iprs-graph-btn',
                      onClick: () => onOpenGraph?.(),
                    }, `${t('viewGraphBtn')} ↗`)
                  : null)
            : null),

        activeCruxes.length > 0
          ? h('section', { className: 'iprs-ledger-sec' },
              h('div', { className: 'iprs-sec-label' }, t('ledgerStillDebating')),
              activeCruxes.map((crux, idx) => {
                const isLead = idx === 0;
                const isFocused = focusedCruxId === crux.id;
                const positions = Array.isArray(crux.positions) ? crux.positions : [];
                const userSpokeOnCrux = positions.some(p => p.speakerId === 'user') || crux.raisedBy === 'user';
                const statusWord = crux.status === 'converging' ? t('cruxStatus.converging') : t('cruxStatus.open');
                const heatWord = crux.lastMovedRound === latestRound
                  ? (crux.firstRound === latestRound ? t('cruxNewThisRound') : t('cruxMovedThisRound'))
                  : '';
                const verifiedPremises = (crux.evidence || [])
                  .map(eid => evidenceById.get(normalizeClientCheckId(eid)))
                  .filter(ev => ev && ev.status === 'verified');
                const showCounterBox = steerOpenCrux === crux.id;

                return h('article', {
                  key: crux.id,
                  className: `iprs-crux-card${isLead ? ' is-lead' : ''}`,
                  'data-focused': isFocused ? 'true' : undefined,
                  'data-crux-id': crux.id,
                },
                h('div', { className: 'iprs-crux-top' },
                  h('span', { className: 'iprs-crux-code' }, t('cruxBadge', { code: crux.code || '?' })),
                  h('span', null, [
                    crux.category ? t(`cruxCategory.${crux.category}`) : '',
                    statusWord,
                    heatWord,
                  ].filter(Boolean).join(' · ')),
                  isFocused ? h('span', { className: 'iprs-focus-pill' }, t('focusedFromLeft')) : null,
                  h('span', { className: 'iprs-flex-spacer' }),
                  crux.raisedBy === 'user'
                    ? h('span', { className: 'iprs-user-pill' }, t('raisedByUser'))
                    : h('span', null, `${t('roundShort', { n: crux.firstRound || 1 })}${t('reportLang') === 'en' ? ' ' : ''}${t('startedAtRound')}`)),
                h('h2', { className: 'iprs-serif-h2' }, crux.question),

                crux.axis
                  ? h(CruxAxisTrack, { crux, latestRound, speakerNameById, accentMap, t })
                  : null,

                positions.length > 0
                  ? h('div', { className: 'iprs-pos-list' },
                      positions.map((pos) => {
                        const spName = nameOf(pos.speakerId);
                        const acc = seatAccentFor(accentMap, pos.speakerId, 0);
                        const speechRound = pos.round || crux.lastMovedRound || latestRound;
                        const canOpenSpeech = pos.speakerId !== 'user';
                        return h('button', {
                          key: `${crux.id}-${pos.speakerId}`,
                          type: 'button',
                          className: 'iprs-pos-row',
                          style: { '--iprs-accent': acc },
                          onClick: () => canOpenSpeech && onOpenSpeech?.(speechRound, pos.speakerId, crux.id),
                        },
                        h('span', { className: 'iprs-pos-mono' }, monogramOf(spName)),
                        h('span', { className: 'iprs-pos-main' },
                          h('span', { className: 'iprs-pos-text' }, pos.text),
                          h('span', { className: 'iprs-pos-meta' },
                            `${spName} · ${t('roundShort', { n: speechRound })} · ${t(`posMove.${pos.move || 'new'}`)}${canOpenSpeech ? ` · ${t('readOriginalShort')}` : ''}`)));
                      }))
                  : null,

                crux.settleBy
                  ? h('div', { className: 'iprs-settle-box' },
                      h('div', { className: 'iprs-settle-title' }, t('howToSettle')),
                      h('div', { className: 'iprs-settle-text' }, crux.settleBy),
                      verifiedPremises.length > 0
                        ? h('div', { className: 'iprs-premise-list' },
                            verifiedPremises.map((ev) => {
                              const hasExtrap = hasEvidenceExtrapolationWarning(ev);
                              const qual = formatEvidenceQualification(ev, t('reportLang') === 'en');
                              return h('div', { key: ev.key, className: `iprs-premise-chip${hasExtrap ? ' is-warn' : ''}` },
                                iconSvg(hasExtrap ? 'warn' : 'check', 12),
                                h('span', null, `${t('verifiedPremisePrefix')}：${ev.claim}${qual ? ` (${qual})` : ''}`));
                            }))
                        : null)
                  : null,

                phaseInfo.phase === 'between' && !userSpokeOnCrux
                  ? h('div', { className: 'iprs-user-action-box' },
                      h('div', { className: 'iprs-user-action-q' }, t('userNotSpokenPrompt')),
                      h('div', { className: 'iprs-user-action-btns' },
                        positions.slice(0, 2).map((pos) => {
                          const spName = nameOf(pos.speakerId);
                          return h('button', {
                            key: `side-${pos.speakerId}`,
                            type: 'button',
                            className: 'iprs-pill-btn is-primary',
                            onClick: () => triggerSteer(t('promptTakeSide', { code: crux.code, question: crux.question, who: spName, stance: pos.text })),
                          }, t('actionTakeSideWith', { who: spName }));
                        }),
                        h('button', {
                          type: 'button',
                          className: 'iprs-pill-btn',
                          onClick: () => setSteerOpenCrux(prev => (prev === crux.id ? '' : crux.id)),
                        }, t('actionCounterexample')),
                        h('button', {
                          type: 'button',
                          className: 'iprs-pill-btn',
                          onClick: () => triggerSteer(t('promptFocusCrux', { code: crux.code, question: crux.question })),
                        }, t('actionFocusNext'))),
                      showCounterBox
                        ? h('div', { className: 'iprs-inline-composer' },
                            h('textarea', {
                              className: 'iprs-inline-ta',
                              rows: 2,
                              value: counterDraft,
                              placeholder: t('counterPlaceholder'),
                              onChange: ev => setCounterDraft(ev.target.value),
                            }),
                            h('div', { className: 'iprs-inline-actions' },
                              h('button', {
                                type: 'button',
                                className: 'iprs-pill-btn is-primary',
                                onClick: () => {
                                  const txt = counterDraft.trim() || t('promptCounterFallback', { code: crux.code, question: crux.question });
                                  triggerSteer(t('promptSubmitCounter', { code: crux.code, text: txt }));
                                  setSteerOpenCrux('');
                                  setCounterDraft('');
                                },
                              }, t('sendOrCopy')),
                              h('button', {
                                type: 'button',
                                className: 'iprs-pill-btn',
                                onClick: () => setSteerOpenCrux(''),
                              }, t('cancel'))))
                        : null)
                  : null);
              }))
          : null,

        settledCruxes.length > 0
          ? h('section', { className: 'iprs-ledger-sec' },
              h('div', { className: 'iprs-sec-label' }, t('ledgerSettled')),
              h('div', { className: 'iprs-settled-list' },
                settledCruxes.map((crux) => {
                  const firstPos = (crux.positions || []).find(p => p.speakerId !== 'user');
                  const targetRound = crux.lastMovedRound || firstPos?.round || latestRound;
                  const targetSpeaker = firstPos?.speakerId || '';
                  const isFocused = focusedCruxId === crux.id;
                  return h('button', {
                    key: crux.id,
                    type: 'button',
                    className: 'iprs-settled-row',
                    'data-focused': isFocused ? 'true' : undefined,
                    onClick: () => targetSpeaker && onOpenSpeech?.(targetRound, targetSpeaker, crux.id),
                  },
                  h('span', { className: 'iprs-settled-ico' }, iconSvg('check-circle', 16)),
                  h('span', { className: 'iprs-settled-main' },
                    h('span', { className: 'iprs-settled-q' },
                      `${t('cruxBadge', { code: crux.code || '?' })} · ${crux.question}`,
                      crux.raisedBy === 'user' ? h('span', { className: 'iprs-user-pill' }, t('raisedByUser')) : null),
                    crux.resolution ? h('span', { className: 'iprs-settled-res' }, crux.resolution) : null));
                })))
          : null,

        Array.isArray(ledger?.blindSpots) && ledger.blindSpots.length > 0
          ? h('section', { className: 'iprs-ledger-sec' },
              h('div', { className: 'iprs-sec-label' }, t('ledgerBlindSpots')),
              h('div', { className: 'iprs-blind-list' },
                ledger.blindSpots.map(bs => h('div', { key: bs.id, className: 'iprs-blind-card' },
                  h('span', { className: 'iprs-blind-text' }, bs.text),
                  h('button', {
                    type: 'button',
                    className: 'iprs-pill-btn',
                    onClick: () => triggerSteer(t('promptPromoteBlindSpot', { text: bs.text })),
                  }, t('promoteBlindSpot'))))))
          : null,

        evidenceList.length > 0
          ? h('section', { className: 'iprs-ledger-sec' },
              h('div', { className: 'iprs-sec-label' }, t('ledgerEvidence')),
              attentionEvidence.map((ev) => {
                const isFocused = isCheckFocused(ev);
                const histText = Array.isArray(ev.history) && ev.history.length > 1
                  ? ev.history.map(hItem => `${t('roundShort', { n: hItem.round })} · ${t(`fact.${hItem.status}`)}`).join(' → ')
                  : `${t('roundShort', { n: ev.latestRound })} · ${t(`fact.${ev.status}`)}`;
                return h('div', {
                  key: ev.key,
                  className: 'iprs-warn-card',
                  'data-focused': isFocused ? 'true' : undefined,
                },
                h('div', { className: 'iprs-warn-head' },
                  iconSvg('warn', 14),
                  h('span', null, `${t('needsAttention')} · ${t(`fact.${ev.status}`)}`),
                  h('span', { className: 'iprs-flex-spacer' }),
                  h('span', { className: 'iprs-warn-hist' }, histText)),
                h('div', { className: 'iprs-warn-claim' }, ev.claim),
                ev.note ? h('div', { className: 'iprs-warn-note' }, ev.note) : null);
              }),
              otherEvidence.length > 0
                ? h('div', { className: 'iprs-ev-list' },
                    otherEvidence.map((ev) => {
                      const chip = sourceChip(ev.source);
                      const isVerified = ev.status === 'verified';
                      const hasExtrapolation = ev.populationMatch === 'species-extrapolation'
                        || ev.populationMatch === 'subgroup-extrapolation'
                        || ev.evidenceTier === 'preclinical-case';
                      const isFocused = isCheckFocused(ev);
                      const tierTags = [
                        ev.evidenceTier ? t(`evidenceTier.${ev.evidenceTier}`) : '',
                        ev.populationMatch ? t(`populationMatch.${ev.populationMatch}`) : '',
                      ].filter(Boolean).join(' · ');
                      const cruxHint = [
                        Array.isArray(ev.cruxCodes) && ev.cruxCodes.length > 0
                          ? `${t('supportsCrux')} ${ev.cruxCodes.map(c => t('cruxBadge', { code: c })).join('、')}`
                          : t('roundShort', { n: ev.latestRound }),
                        tierTags,
                      ].filter(Boolean).join(' · ');
                      return h('div', {
                        key: ev.key,
                        className: 'iprs-ev-row',
                        'data-focused': isFocused ? 'true' : undefined,
                      },
                      h('span', { className: `iprs-ev-dot ${isVerified && !hasExtrapolation ? 'is-ok' : 'is-warn'}` },
                        isVerified && !hasExtrapolation ? iconSvg('check', 12) : iconSvg('warn', 12)),
                      h('div', { className: 'iprs-ev-body' },
                        h('div', { className: 'iprs-ev-claim' }, ev.claim),
                        h('div', { className: 'iprs-ev-meta' },
                          chip.label
                            ? (chip.href
                                ? h('a', {
                                    className: 'iprs-source-chip',
                                    href: chip.href,
                                    target: '_blank',
                                    rel: 'noopener noreferrer',
                                    title: chip.title,
                                  }, `${chip.label} ↗`)
                                : h('span', { className: 'iprs-source-chip', title: chip.title }, chip.label))
                            : null,
                          h('span', null, cruxHint)),
                        ev.source
                          ? h('details', { className: 'iprs-source-details' },
                              h('summary', null, t('rawSourceLabel')),
                              renderFactSources(ev.source))
                          : null));
                    }))
                : null)
          : null,

        h('footer', { className: 'iprs-ledger-foot' },
          h('div', { className: 'iprs-ledger-foot-note' }, t('ledgerFooterNote')),
          h('button', {
            type: 'button',
            className: 'iprs-foot-btn',
            onClick: () => onOpenReportView?.(),
          }, t('openReportView')),
          footerMetaBlock));
    }
