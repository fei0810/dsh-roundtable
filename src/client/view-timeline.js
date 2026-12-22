    function TimelineView({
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
      onOpenSpeech,
      onJumpToCrux,
      onOpenDossiers,
      onUserScrollCollapse,
      t,
    }) {
      const [speakerFilter, setSpeakerFilter] = React.useState('all');
      const [conclusionsOnly, setConclusionsOnly] = React.useState(false);
      const [expandPriorInLive, setExpandPriorInLive] = React.useState(false);
      const [pinnedFollow, setPinnedFollow] = React.useState(true);
      const bodyRef = React.useRef(null);
      const userScrolledRef = React.useRef(false);
      const turnRefs = React.useRef(new Map());

      const rounds = Array.isArray(projection?.rounds) ? projection.rounds : [];
      const boards = Array.isArray(projection?.boards) ? projection.boards : [];
      const roster = Array.isArray(projection?.roster) ? projection.roster : [];
      const cruxes = Array.isArray(ledger?.cruxes) ? ledger.cruxes : [];
      const cruxById = new Map(cruxes.map(c => [c.id, c]));
      const evidenceList = Array.isArray(ledger?.evidence) ? ledger.evidence : [];
      const evidenceById = new Map();
      for (const ev of evidenceList) {
        if (ev.id) evidenceById.set(normalizeClientCheckId(ev.id), ev);
        if (ev.key) evidenceById.set(normalizeClientCheckId(ev.key), ev);
        if (ev.anchor) evidenceById.set(ev.anchor, ev);
      }
      const boardByRound = new Map(boards.map(b => [b.round, b]));
      const diffByRound = new Map((ledger?.roundDiffs || []).map(d => [d.round, d]));
      const effectsByRound = ledger?.effectsByRound || {};

      const speakerPills = roster.length > 0
        ? roster
        : (rounds[0]?.statements || []).map(s => ({ id: s.id, name: s.name }));

      const sameFocusSession = !focusSnap?.sessionId || !sessionId || focusSnap.sessionId === sessionId;

      React.useEffect(() => {
        if (!sameFocusSession || (!focusSnap?.turnKey && !focusSnap?.round)) return;
        const targetKey = focusSnap.turnKey;
        if (targetKey && turnRefs.current.has(targetKey)) {
          userScrolledRef.current = false;
          const el = turnRefs.current.get(targetKey);
          el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        }
      }, [sameFocusSession, focusSnap?.ts, focusSnap?.turnKey, focusSnap?.round]);

      React.useEffect(() => {
        if (!isLiveActive || !pinnedFollow || !bodyRef.current) return;
        userScrolledRef.current = false;
        const el = bodyRef.current;
        el.scrollTop = el.scrollHeight;
      }, [isLiveActive, pinnedFollow, effectiveLive?.statements?.length, effectiveLive?.activeSpeakerId]);

      const markUserScroll = () => {
        userScrolledRef.current = true;
      };

      const onScrollContainer = () => {
        const el = bodyRef.current;
        if (!el) return;
        if (userScrolledRef.current && typeof onUserScrollCollapse === 'function') {
          if (el.scrollTop > 72) onUserScrollCollapse(true);
          else if (el.scrollTop < 16) onUserScrollCollapse(false);
        }
        if (!isLiveActive) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (distanceFromBottom > 52 && pinnedFollow) setPinnedFollow(false);
        else if (distanceFromBottom <= 24 && !pinnedFollow) setPinnedFollow(true);
      };

      const resolveCheckId = (cruxTarget) => {
        if (cruxById.has(cruxTarget) || String(cruxTarget || '').startsWith('blind:')) return '';
        const raw = String(cruxTarget || '').replace(/^check:/u, '');
        return normalizeClientCheckId(raw) || raw;
      };

      const renderEffectLabel = (ef) => {
        const c = cruxById.get(ef.crux);
        if (c) return `${t(`effectKind.${ef.kind}`)} · ${t('cruxBadge', { code: c.code })}`;
        if (String(ef.crux || '').startsWith('blind:')) return `${t(`effectKind.${ef.kind}`)} · ${t('blindSpotTag')}`;
        const rawCheck = String(ef.crux || '').replace(/^check:/u, '');
        const ev = evidenceById.get(normalizeClientCheckId(rawCheck)) || evidenceById.get(rawCheck);
        if (ev?.claim) {
          const chars = Array.from(String(ev.claim).trim());
          const shortClaim = chars.length > 14 ? chars.slice(0, 13).join('') + '…' : chars.join('');
          return `${t(`effectKind.${ef.kind}`)} · ${shortClaim}`;
        }
        return /^[a-z0-9_-]+$/iu.test(rawCheck)
          ? t(`effectKind.${ef.kind}`)
          : `${t(`effectKind.${ef.kind}`)} · ${rawCheck}`;
      };

      const renderRoundDiffLine = (diff, round) => {
        if (!diff) return '';
        const codeList = ids => ids.map(id => cruxById.get(id)?.code).filter(Boolean).map(code => t('cruxBadge', { code }));
        const parts = [];
        if (diff.raised?.length) parts.push(`${t('diffRaised')} ${codeList(diff.raised).join('、')}`);
        if (diff.moved?.length) parts.push(`${t('diffMoved')} ${codeList(diff.moved).join('、')}`);
        if (diff.converged?.length) parts.push(`${t('diffConverged')} ${codeList(diff.converged).join('、')}`);
        if (diff.settled?.length) parts.push(`${t('diffSettled')} ${codeList(diff.settled).join('、')}`);
        if (diff.newEvidence?.length) parts.push(`${t('diffNewEvidence')} ${diff.newEvidence.length}`);
        return parts.join('；');
      };

      const roundNumbers = rounds.map(r => r.round);
      if (isLiveActive && Number.isInteger(effectiveLive?.round) && effectiveLive.round > 0 && !roundNumbers.includes(effectiveLive.round)) {
        roundNumbers.push(effectiveLive.round);
      }
      const rosterById = new Map(roster.map(r => [r.id, r]));
      const activeRoundFilter = roundFilter === undefined ? 'all' : roundFilter;
      const latestLedgerLead = cruxes.find(c => c.lastMovedRound === boards.at(-1)?.round) || cruxes[0];
      const showCollapsedPrior = isLiveActive && activeRoundFilter === 'all' && rounds.length >= 2 && !expandPriorInLive;
      const filteredByRound = activeRoundFilter === 'all' ? rounds : rounds.filter(r => r.round === activeRoundFilter);
      const visibleRounds = showCollapsedPrior ? [] : filteredByRound;
      const showLiveBlock = Boolean(isLiveActive && effectiveLive && (activeRoundFilter === 'all' || activeRoundFilter === effectiveLive.round));
      const priorSpeechCount = rounds.reduce((n, r) => n + (r.statements || []).filter(s => s.status === 'ok').length, 0);
      const priorUserCount = rounds.reduce((n, r) => n + (r.context?.userInput?.trim() ? 1 : 0), 0);

      const effectTargetsCrux = (cruxTarget) => Boolean(cruxById.has(cruxTarget) || evidenceById.has(resolveCheckId(cruxTarget)));

      const distinctHeadlineOf = (st, thesis) => {
        if (conclusionsOnly) return thesis || '';
        const cleanTldr = String(st.tldr || '').trim();
        if (!cleanTldr) return '';
        const bodyTrim = String(st.body || '').trim();
        const firstPara = (bodyTrim.split(/\n\s*\n/u)[0] || '').replace(/^\*\*(.+)\*\*$/u, '$1').trim();
        if (cleanTldr === firstPara || bodyTrim.replace(/^\*\*/u, '').startsWith(cleanTldr)) return '';
        return cleanTldr;
      };

      return h('div', { className: 'iprs-timeline-wrap' },
        isLiveActive && latestLedgerLead
          ? h('button', {
              type: 'button',
              className: 'iprs-live-banner',
              onClick: () => onJumpToCrux?.(latestLedgerLead.id),
            },
            h('span', { className: 'iprs-live-banner-badge' }, t('viewLedger')),
            h('span', { className: 'iprs-live-banner-text' },
              `${t('cruxBadge', { code: latestLedgerLead.code || 'A' })} ${latestLedgerLead.question}`),
            iconSvg('chev-right', 14))
          : null,

        h('div', { className: 'iprs-tl-filterbar' },
          h('div', { className: 'iprs-tl-chips' },
            roundNumbers.length > 1 && setRoundFilter
              ? h('div', { className: 'iprs-seg', role: 'group' },
                  h('button', {
                    type: 'button',
                    className: 'iprs-seg-btn',
                    'aria-pressed': String(activeRoundFilter === 'all'),
                    onClick: () => setRoundFilter('all'),
                  }, t('allRounds')),
                  roundNumbers.map(rn => h('button', {
                    key: `rf-${rn}`,
                    type: 'button',
                    className: 'iprs-seg-btn',
                    'aria-pressed': String(activeRoundFilter === rn),
                    onClick: () => setRoundFilter(rn),
                  }, t('roundShort', { n: rn }))))
              : h('button', {
                  type: 'button',
                  className: `iprs-filter-pill${speakerFilter === 'all' ? ' is-active' : ''}`,
                  onClick: () => setSpeakerFilter('all'),
                }, t('allRounds')),
            h('button', {
              type: 'button',
              className: `iprs-filter-pill is-user${speakerFilter === 'user' ? ' is-active' : ''}`,
              onClick: () => setSpeakerFilter(prev => (prev === 'user' ? 'all' : 'user')),
            }, t('youLabel')),
            speakerPills.map((sp, i) => {
              const acc = seatAccentFor(accentMap, sp.id, i);
              const active = speakerFilter === sp.id;
              return h('button', {
                key: sp.id,
                type: 'button',
                className: `iprs-avatar-pill${active ? ' is-active' : ''}`,
                style: { '--iprs-accent': acc },
                title: sp.name,
                onClick: () => setSpeakerFilter(prev => (prev === sp.id ? 'all' : sp.id)),
              }, monogramOf(sp.name));
            })),
          h('button', {
            type: 'button',
            className: `iprs-toggle-btn${conclusionsOnly ? ' is-active' : ''}`,
            'aria-pressed': String(conclusionsOnly),
            onClick: () => setConclusionsOnly(v => !v),
          }, t('conclusionsOnly'))),

        h('div', {
          ref: bodyRef,
          className: 'iprs-wb-body iprs-tl-body',
          onWheel: markUserScroll,
          onTouchMove: markUserScroll,
          onScroll: onScrollContainer,
        },
          showCollapsedPrior
            ? h('button', {
                type: 'button',
                className: 'iprs-prior-collapse',
                onClick: () => setExpandPriorInLive(true),
              },
              h('span', { className: 'iprs-prior-rounds' }, rounds.map(r => t('roundShort', { n: r.round })).join('、')),
              h('span', { className: 'iprs-prior-meta' }, t('priorSummary', { speeches: priorSpeechCount, userInputs: priorUserCount })),
              h('span', { className: 'iprs-flex-spacer' }),
              h('span', { className: 'iprs-prior-act' }, t('expandTurn')))
            : null,

          !showCollapsedPrior && speakerPills.length > 0 && speakerFilter === 'all'
            ? h('button', {
                type: 'button',
                className: 'iprs-opening-card',
                onClick: () => onOpenDossiers?.(),
              },
              h('span', { className: 'iprs-opening-head' }, t('openingInvited', { n: speakerPills.length })),
              h('div', { className: 'iprs-opening-roster' },
                speakerPills.map((sp, i) => h('span', {
                  key: sp.id,
                  className: 'iprs-opening-seat',
                  style: { '--iprs-accent': seatAccentFor(accentMap, sp.id, i) },
                },
                h('b', { className: 'iprs-opening-name' }, sp.name),
                sp.stance ? h('span', { className: 'iprs-opening-stance' }, `· ${sp.stance.slice(0, 26)}${sp.stance.length > 26 ? '…' : ''}`) : null))))
            : null,

          visibleRounds.map((rnd) => {
            const board = boardByRound.get(rnd.round);
            const diff = diffByRound.get(rnd.round);
            const roundEffects = Array.isArray(effectsByRound[rnd.round]) ? effectsByRound[rnd.round] : [];
            const userRaisedCrux = cruxes.find(c => c.raisedBy === 'user' && c.firstRound === rnd.round);
            const hasUserInput = Boolean(rnd.context?.userInput && rnd.context.userInput.trim() !== '');
            const filteredStatements = (rnd.statements || []).filter((st) => {
              if (speakerFilter === 'all') return true;
              if (speakerFilter === 'user') return /(?:【你】|【You】|你的|反例|预算)/iu.test(st.body || '');
              return st.id === speakerFilter;
            });
            const showUserCard = hasUserInput && (speakerFilter === 'all' || speakerFilter === 'user');
            if (!showUserCard && filteredStatements.length === 0) return null;

            const diffLine = renderRoundDiffLine(diff, rnd.round);

            return h('section', { key: `tl-r-${rnd.round}`, className: 'iprs-tl-round' },
              h('div', { className: 'iprs-tl-round-divider' },
                h('span', { className: 'iprs-tl-round-label' },
                  `${t('round', { n: rnd.round })} · ${t(`mode.${rnd.mode || 'free'}`)}${showUserCard ? ` · ${t('triggeredByUser')}` : ''}`)),

              showUserCard
                ? h('div', { className: 'iprs-user-interjection' },
                    h('div', { className: 'iprs-user-int-head' },
                      h('span', { className: 'iprs-user-badge' }, t('youLabel')),
                      h('span', { className: 'iprs-user-int-sub' }, t('userInterjectionRound', { n: rnd.round }))),
                    h('div', { className: 'iprs-user-int-text' }, rnd.context.userInput),
                    userRaisedCrux
                      ? h('button', {
                          type: 'button',
                          className: 'iprs-user-int-crux',
                          onClick: () => onJumpToCrux?.(userRaisedCrux.id),
                        }, `${t('ledgerLabel')}：${t('raisedCruxShort', { code: userRaisedCrux.code, question: userRaisedCrux.question })}`)
                      : null)
                : null,

              rnd.question
                ? h('div', { className: 'iprs-tl-question' }, rnd.question)
                : null,

              filteredStatements.map((st, idx) => {
                const turnKey = `r${rnd.round}-${st.id}`;
                const acc = seatAccentFor(accentMap, st.id, idx);
                const speechEffects = roundEffects.filter(ef => ef.ref === turnKey);
                const { thesis } = extractThesisAndPreview(st);
                const headline = distinctHeadlineOf(st, thesis);
                const exchanges = parseExchanges(st, rnd, roster, speechEffects, cruxById, t);
                const isFocused = sameFocusSession && focusSnap?.turnKey === turnKey;
                const replyTargets = exchanges.map(ex => ex.target).filter(Boolean).slice(0, 2);
                const panelSeat = Array.isArray(rnd.panel) ? rnd.panel.find(p => p.id === st.id) : null;
                const speakerDossier = panelSeat?.dossier || rosterById.get(st.id)?.dossier || '';

                return h('article', {
                  key: turnKey,
                  ref: (node) => {
                    if (node) turnRefs.current.set(turnKey, node);
                    else turnRefs.current.delete(turnKey);
                  },
                  className: 'iprs-tl-speech',
                  'data-focused': isFocused ? 'true' : undefined,
                  style: { '--iprs-accent': acc },
                },
                h('div', { className: 'iprs-tl-rail' },
                  h('span', { className: 'iprs-tl-avatar' }, monogramOf(st.name)),
                  h('span', { className: 'iprs-tl-stem' })),
                h('div', { className: 'iprs-tl-main' },
                  h('div', { className: 'iprs-tl-shead' },
                    h('span', { className: 'iprs-tl-sname' }, st.name),
                    st.action ? h('span', { className: 'iprs-tag', 'data-tone': actionToneOf(st.action) }, st.action) : null,
                    replyTargets.length > 0 ? h('span', { className: 'iprs-tl-replying' }, `${t('respondingTo')} ${replyTargets.join('、')}`) : null,
                    isFocused ? h('span', { className: 'iprs-focus-pill' }, t('focusedFromLeft')) : null),
                  speakerDossier
                    ? h('details', { className: 'iprs-roster-dossier iprs-tl-dossier' },
                        h('summary', null, t('speakerDossier')),
                        h('div', { className: 'iprs-roster-dossier-body' }, speakerDossier))
                    : null,
                  st.status !== 'ok'
                    ? h('div', { className: 'iprs-tl-absent' }, `${t('absent')}${st.body ? `：${st.body}` : ''}`)
                    : h(React.Fragment, null,
                        headline ? h('div', { className: 'iprs-tl-thesis' }, headline) : null,
                        exchanges.length > 0
                          ? h('div', { className: 'iprs-exchange-list' },
                              exchanges.map((ex, eIdx) => h('div', { key: eIdx, className: 'iprs-exchange-row' },
                                h('span', { className: 'iprs-exchange-tag' }, `↩ ${ex.kind} · ${ex.target}`),
                                ex.snippet ? h('span', { className: 'iprs-exchange-snip' }, ex.snippet) : null)))
                          : null,
                        !conclusionsOnly && st.body
                          ? h('div', { className: 'iprs-speech' }, h(RichBody, { text: st.body, t }))
                          : null,
                        speechEffects.length > 0
                          ? h('div', { className: 'iprs-tl-foot' },
                              speechEffects.map((ef, efIdx) => h('button', {
                                key: efIdx,
                                type: 'button',
                                className: 'iprs-effect-chip',
                                onClick: () => {
                                  if (cruxById.has(ef.crux)) onJumpToCrux?.(ef.crux);
                                  else {
                                    const cid = resolveCheckId(ef.crux);
                                    if (cid && evidenceById.has(cid)) onJumpToCrux?.('', cid);
                                  }
                                },
                              }, renderEffectLabel(ef))))
                          : null)));
              }),

              board && speakerFilter === 'all'
                ? h('div', { className: 'iprs-mod-summary' },
                    h('div', { className: 'iprs-mod-head' }, t('moderatorSummary')),
                    h('div', { className: 'iprs-mod-text' }, board.synthesis),
                    diffLine ? h('div', { className: 'iprs-mod-diff' }, `${t('ledgerLabel')}：${diffLine}`) : null)
                : null);
          }),

          showLiveBlock
            ? h('section', { className: 'iprs-tl-round is-live' },
                h('div', { className: 'iprs-tl-round-divider' },
                  h('span', { className: 'iprs-live-dot' }),
                  h('span', { className: 'iprs-tl-round-label' },
                    `${t('round', { n: effectiveLive.round || rounds.length + 1 })} · ${t(`mode.${effectiveLive.mode || 'free'}`)} · ${t('liveBadge')}`)),
                effectiveLive.question ? h('div', { className: 'iprs-tl-question' }, effectiveLive.question) : null,
                (effectiveLive.statements || []).map((st, idx) => {
                  const acc = seatAccentFor(accentMap, st.id, idx);
                  const { thesis } = extractThesisAndPreview(st);
                  const headline = distinctHeadlineOf(st, thesis);
                  return h('article', {
                    key: `live-${st.id}`,
                    className: 'iprs-tl-speech',
                    style: { '--iprs-accent': acc },
                  },
                  h('div', { className: 'iprs-tl-rail' },
                    h('span', { className: 'iprs-tl-avatar' }, monogramOf(st.name)),
                    h('span', { className: 'iprs-tl-stem' })),
                  h('div', { className: 'iprs-tl-main' },
                    h('div', { className: 'iprs-tl-shead' },
                      h('span', { className: 'iprs-tl-sname' }, st.name),
                      st.action ? h('span', { className: 'iprs-tag', 'data-tone': actionToneOf(st.action) }, st.action) : null),
                    headline ? h('div', { className: 'iprs-tl-thesis' }, headline) : null,
                    !conclusionsOnly && st.body ? h('div', { className: 'iprs-speech' }, h(RichBody, { text: st.body, t })) : null));
                }),
                effectiveLive.activeSpeakerId
                  ? h('article', {
                      className: 'iprs-tl-speech is-speaking',
                      style: { '--iprs-accent': seatAccentFor(accentMap, effectiveLive.activeSpeakerId, 0) },
                    },
                    h('div', { className: 'iprs-tl-rail' },
                      h('span', { className: 'iprs-tl-avatar is-speaking' }, monogramOf(effectiveLive.activeSpeakerName || effectiveLive.activeSpeakerId))),
                    h('div', { className: 'iprs-tl-main' },
                      h('div', { className: 'iprs-tl-shead' },
                        h('span', { className: 'iprs-tl-sname' }, effectiveLive.activeSpeakerName || effectiveLive.activeSpeakerId),
                        h(ElapsedBadge, {
                          active: Boolean(isLiveActive && effectiveLive?.activeSpeakerId),
                          format: sec => h('span', { className: 'iprs-speaking-sec' }, h(ShimmerLabel, { text: `${t('speakingNow')} · ${sec}s` })),
                        })),
                      h('div', { className: 'iprs-skel-stack' },
                        h('span', { className: 'iprs-skel-line' }),
                        h('span', { className: 'iprs-skel-line', style: { width: '74%' } }))))
                  : null)
            : null),

        isLiveActive && !pinnedFollow
          ? h('button', {
              type: 'button',
              className: 'iprs-follow-float',
              onClick: () => {
                setPinnedFollow(true);
                userScrolledRef.current = false;
                if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
              },
            }, t('followLiveBtn'))
          : null);
    }