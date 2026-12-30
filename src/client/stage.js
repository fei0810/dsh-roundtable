    const STAGE_MODES = [
      { id: 'free', shortKey: 'stageModeShortFree', descKey: 'stageModeDescFree' },
      { id: 'steelman', shortKey: 'stageModeShortSteelman', descKey: 'stageModeDescSteelman' },
      { id: 'assumptions', shortKey: 'stageModeShortAssumptions', descKey: 'stageModeDescAssumptions' },
      { id: 'stress', shortKey: 'stageModeShortStress', descKey: 'stageModeDescStress' },
      { id: 'so-what', shortKey: 'stageModeShortSoWhat', descKey: 'stageModeDescSoWhat' },
    ];

    const STAGE_ANGLES = {
      1: [270],
      2: [220, 320],
      3: [200, 270, 340],
      4: [186, 242, 298, 354],
      5: [182, 229, 270, 311, 358],
    };

    function shortSeatName(name) {
      const cleaned = String(name || '').trim();
      const chars = Array.from(cleaned);
      if (chars.length <= 5) return cleaned;
      const words = cleaned.split(/\s+/u).filter(Boolean);
      if (words.length >= 2) {
        const last = words[words.length - 1];
        if (last.length <= 8) return last;
      }
      const cjkCount = chars.filter(ch => /[\u4e00-\u9fff]/u.test(ch)).length;
      if (cjkCount >= 3) return chars.slice(0, 4).join('') + '…';
      return chars.length <= 8 ? cleaned : chars.slice(0, 7).join('') + '…';
    }

    function measureTextPx(text) {
      let width = 0;
      for (const ch of Array.from(String(text || ''))) {
        width += /[\u2e80-\u9fff\uff00-\uffef]/u.test(ch) ? 12.2 : 7.0;
      }
      return width;
    }

    function rectsOverlap(a, b, pad = 6) {
      return !(
        a.x + a.w / 2 + pad <= b.x - b.w / 2 ||
        b.x + b.w / 2 + pad <= a.x - a.w / 2 ||
        a.y + a.h / 2 + pad <= b.y - b.h / 2 ||
        b.y + b.h / 2 + pad <= a.y - a.h / 2
      );
    }

    function pointInsideRect(px, py, rect, margin = 7) {
      return (
        px >= rect.x - rect.w / 2 - margin &&
        px <= rect.x + rect.w / 2 + margin &&
        py >= rect.y - rect.h / 2 - margin &&
        py <= rect.y + rect.h / 2 + margin
      );
    }

    /**
     * Pure pixel-space solver for the tabletop nameplate arena.
     * Guarantees non-overlapping cards, bounds containment in [0, width],
     * and visible edge mic beacons inside the felt surface.
     */
    function solveStageLayout(rawWidth, seats, userLabel = '你 · 围观席') {
      const width = Math.max(196, Math.min(520, Math.round(Number(rawWidth) || 380)));
      const ultraNarrow = width < 240;
      const veryNarrow = width < 280;
      const isNarrow = width < 350;
      const list = Array.isArray(seats) ? seats.slice(0, 5) : [];
      const cardH = isNarrow ? 34 : 36;
      const minW = ultraNarrow ? 44 : (veryNarrow ? 54 : (isNarrow ? 64 : 74));
      const maxW = ultraNarrow ? 56 : (veryNarrow ? 70 : (isNarrow ? 86 : 108));

      const cardDims = list.map((seat) => {
        const label = shortSeatName(seat?.name || seat?.id || '');
        const w = Math.max(minW, Math.min(maxW, Math.ceil(measureTextPx(label) + (isNarrow ? 18 : 26))));
        return { w, h: cardH };
      });
      const avgMaxW = cardDims.length > 0 ? Math.max(...cardDims.map(d => d.w)) : maxW;
      const userW = Math.max(ultraNarrow ? 72 : (veryNarrow ? 84 : (isNarrow ? 94 : 104)), Math.min(134, Math.ceil(measureTextPx(userLabel) + 22)));

      const cx = width / 2;
      const rx = Math.max(44, Math.min(134, (width - avgMaxW * 1.14) / 2));
      const ry = Math.max(34, Math.min(54, rx * 0.46));
      let cy = ry + cardH + 20;

      const angles = STAGE_ANGLES[list.length] || STAGE_ANGLES[5];
      const cards = list.map((seat, idx) => {
        const deg = angles[idx] ?? 270;
        const rad = (deg * Math.PI) / 180;
        const { w, h } = cardDims[idx];
        const orbitX = rx + w * 0.34;
        const orbitY = ry + h * 0.68;
        let x = cx + orbitX * Math.cos(rad);
        let y = cy + orbitY * Math.sin(rad);
        x = Math.max(w / 2 + 2, Math.min(width - w / 2 - 2, x));
        return { id: seat.id, idx, deg, w, h, x, y };
      });

      // Push upper card upward if any two guest cards get too close horizontally/vertically
      for (let pass = 0; pass < 6; pass += 1) {
        let moved = false;
        for (let i = 0; i < cards.length; i += 1) {
          for (let j = i + 1; j < cards.length; j += 1) {
            if (rectsOverlap(cards[i], cards[j], isNarrow ? 4 : 6)) {
              const upper = cards[i].y <= cards[j].y ? cards[i] : cards[j];
              upper.y -= 6;
              moved = true;
            }
          }
        }
        if (!moved) break;
      }

      // Normalize vertical origin so highest card sits cleanly at top >= 6px
      const minTop = cards.length > 0 ? Math.min(...cards.map(c => c.y - c.h / 2)) : 6;
      const shiftY = 6 - minTop;
      cy += shiftY;
      for (const c of cards) c.y += shiftY;

      const userCard = {
        id: 'user',
        deg: 90,
        w: userW,
        h: cardH,
        x: cx,
        y: cy + ry + cardH * 0.56 + 6,
      };

      const allCards = [...cards, userCard];
      const placeBeacon = (deg) => {
        const rad = (deg * Math.PI) / 180;
        let t = 0.84;
        for (let step = 0; step < 12; step += 1) {
          const bx = cx + rx * t * Math.cos(rad);
          const by = cy + ry * t * Math.sin(rad);
          const blocked = allCards.some(c => pointInsideRect(bx, by, c, isNarrow ? 5 : 7));
          if (!blocked) return { x: Math.round(bx), y: Math.round(by) };
          t -= 0.045;
        }
        return {
          x: Math.round(cx + rx * 0.45 * Math.cos(rad)),
          y: Math.round(cy + ry * 0.45 * Math.sin(rad)),
        };
      };

      const beacons = {};
      for (const c of cards) beacons[c.id] = placeBeacon(c.deg);
      beacons.user = {
        x: Math.round(cx),
        y: Math.round(Math.min(cy + ry * 0.80, userCard.y - userCard.h / 2 - 8)),
      };

      const height = Math.ceil(userCard.y + userCard.h / 2 + 6);
      return {
        width,
        height,
        isNarrow,
        cx: Math.round(cx),
        cy: Math.round(cy),
        rx: Math.round(rx),
        ry: Math.round(ry),
        cards,
        userCard,
        beacons,
      };
    }

    function stageIcon(kind) {
      const common = { width: 12, height: 12, viewBox: '0 0 16 16', className: 'iprs-stage-ico', 'aria-hidden': 'true' };
      if (kind === 'duel') {
        return h('svg', { ...common, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M2 5h10M9 2l3 3-3 3M14 11H4M7 8l-3 3 3 3' }));
      }
      if (kind === 'mic') {
        return h('svg', { ...common, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('rect', { x: 5.5, y: 2, width: 5, height: 8, rx: 2.5 }),
          h('path', { d: 'M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5M6 14.5h4' }));
      }
      if (kind === 'oppose') {
        return h('svg', { ...common, fill: 'currentColor' },
          h('path', { d: 'M9.2 1.5L3.8 8.8h4L6.8 14.5l5.4-7.3h-4l1-5.7z' }));
      }
      if (kind === 'concede' || kind === 'cycle') {
        return h('svg', { ...common, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M13 7A5 5 0 1 0 11.7 11.2' }),
          h('path', { d: 'M13 3.5V7h-3.5' }));
      }
      return h('svg', { ...common, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M6.5 4.5L3 8l3.5 3.5' }),
        h('path', { d: 'M3 8h6.5a3.5 3.5 0 0 1 3.5 3.5v1' }));
    }

    function deriveStageChords({ roundObj, liveObj, isLiveTarget, seats, ledger, accentMap, t }) {
      const chords = [];
      const seen = new Set();
      const seatById = new Map(seats.map(s => [s.id, s]));
      const cruxById = new Map((ledger?.cruxes || []).map(c => [c.id, c]));
      const roundNum = isLiveTarget ? (liveObj?.round || 1) : (roundObj?.round || 1);
      const roundEffects = ledger?.effectsByRound?.[roundNum] || [];
      const statements = isLiveTarget
        ? (Array.isArray(liveObj?.statements) ? liveObj.statements : [])
        : (Array.isArray(roundObj?.statements) ? roundObj.statements : []);

      const pushChord = (fromId, toId, kind, snippet, cruxId = '') => {
        if (!fromId || !toId || fromId === toId) return;
        if (!seatById.has(fromId)) return;
        if (toId !== 'user' && !seatById.has(toId)) return;
        const stableKey = `r${roundNum}:${fromId}->${toId}:${kind}`;
        if (seen.has(stableKey)) return;
        seen.add(stableKey);
        chords.push({
          key: stableKey,
          round: roundNum,
          fromId,
          toId,
          kind,
          snippet: String(snippet || '').trim(),
          cruxId,
          accent: seatAccentFor(accentMap, fromId, 0),
        });
      };

      for (const st of statements) {
        if (!st || (st.status && st.status !== 'ok')) continue;
        const turnKey = `r${roundNum}-${st.id}`;
        const speechEffects = roundEffects.filter(ef => ef.ref === turnKey);
        const parsed = parseExchanges(st, roundObj, seats, speechEffects, cruxById, t);

        for (const ex of parsed) {
          if (ex.targetId) {
            pushChord(st.id, ex.targetId, ex.kindCode || 'respond', ex.snippet || st.tldr || '');
          }
        }
        if (Array.isArray(st.replyTo)) {
          const kind = st.interactionKind === 'oppose' || st.interactionKind === 'concede'
            ? st.interactionKind
            : 'respond';
          for (const targetId of st.replyTo) {
            pushChord(st.id, targetId, kind, st.tldr || '');
          }
        }
      }

      const liveStates = isLiveTarget && liveObj?.speakerStates && typeof liveObj.speakerStates === 'object'
        ? liveObj.speakerStates
        : null;
      if (liveStates) {
        for (const [sid, stInfo] of Object.entries(liveStates)) {
          if (!stInfo || !Array.isArray(stInfo.replyTo) || stInfo.replyTo.length === 0) continue;
          const kind = stInfo.interactionKind === 'oppose' || stInfo.interactionKind === 'concede'
            ? stInfo.interactionKind
            : 'respond';
          for (const targetId of stInfo.replyTo) {
            pushChord(sid, targetId, kind, '');
          }
        }
      }

      return chords;
    }

    function chordVisualSpec(chord, t) {
      if (chord.kind === 'oppose') {
        return {
          stroke: 'var(--dsw-alias-state-error-primary)',
          dashed: true,
          badge: t('stageStatusOppose'),
          tone: 'error',
        };
      }
      if (chord.kind === 'concede') {
        return {
          stroke: 'var(--dsw-alias-state-success-primary)',
          dashed: false,
          badge: t('stageStatusConcede'),
          tone: 'success',
        };
      }
      return {
        stroke: 'var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary))',
        dashed: false,
        badge: chord.toId === 'user' ? t('stageStatusReplyUser') : t('stageBubbleReply'),
        tone: 'business',
      };
    }

    function compactSeatModel(modelStr) {
      const s = String(modelStr || '').trim();
      if (!s) return '';
      if (/deepseek/i.test(s)) return 'DeepSeek';
      if (/claude/i.test(s)) return 'Claude';
      if (/gemini/i.test(s)) return 'Gemini';
      if (/gpt/i.test(s)) return 'GPT';
      if (/qwen/i.test(s)) return 'Qwen';
      if (/kimi|moonshot/i.test(s)) return 'Kimi';
      if (/grok/i.test(s)) return 'Grok';
      const short = shortModelName(s);
      return short.length <= 9 ? short : short.slice(0, 8) + '…';
    }

    function stageChordPath(a, b, cx, cy, ry = 46, curveBias = 0) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const segLen = Math.hypot(vx, vy) || 1;
      const distToCenter = Math.abs(vx * (a.y - cy) - (a.x - cx) * vy) / segLen;
      if (distToCenter < 24) {
        // Arc smoothly around the center Host Hub so chords never strike through the Host text
        const archDir = my > cy + 8 ? 1 : -1;
        const archLift = Math.max(36, Math.round(ry * 0.94));
        const qx = mx + (curveBias * 0.6);
        const qy = cy + archDir * archLift + curveBias;
        return `M ${a.x} ${a.y} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${b.x} ${b.y}`;
      }
      const dx = cx - mx;
      const dy = cy - my;
      const len = Math.hypot(dx, dy) || 1;
      const pull = Math.min(18, Math.max(7, len * 0.30)) + curveBias;
      const qx = mx + (dx / len) * pull;
      const qy = my + (dy / len) * pull;
      return `M ${a.x} ${a.y} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${b.x} ${b.y}`;
    }

    function RoundtableStage({
      inputActions, messages,
      projection,
      ledger,
      roster,
      rounds,
      boards,
      isLiveActive,
      effectiveLive,
      activeView,
      autoCollapsed,
      accentMap,
      speakerNameById,
      onOpenSpeech,
      onJumpToCrux,
      onToast,
      t,
    }) {
      const [collapsedPref, setCollapsedPref] = React.useState(null);
      const [selectedRound, setSelectedRound] = React.useState(null);
      const [spotlightId, setSpotlightId] = React.useState('');
      const [selectedChordKey, setSelectedChordKey] = React.useState('');
      const [pairMode, setPairMode] = React.useState(false);
      const [pairIds, setPairIds] = React.useState([]);
      const [selectedMode, setSelectedMode] = React.useState(() => {
        const lastMode = rounds.at(-1)?.mode || effectiveLive?.mode || 'free';
        return STAGE_MODES.some(m => m.id === lastMode) ? lastMode : 'free';
      });
      const [steerText, setSteerText] = React.useState('');
      const [filledNotice, setFilledNotice] = React.useState({ text: '', tone: 'is-ok' });
      const [arenaWidth, setArenaWidth] = React.useState(380);
      const arenaRef = React.useRef(null);
      const inputRef = React.useRef(null);
      const cometPathIdRef = React.useRef(`iprs-live-${Math.random().toString(36).slice(2, 8)}`);
      const svgUidRef = React.useRef(`iprs-svg-${Math.random().toString(36).slice(2, 8)}`);
      const svgUid = svgUidRef.current;

      const isCollapsed = collapsedPref !== null ? collapsedPref : (activeView === 'report' || Boolean(autoCollapsed));

      React.useEffect(() => {
        if (isCollapsed) return undefined;
        const el = arenaRef.current;
        if (!el) return undefined;
        const measure = () => {
          const w = el.clientWidth || el.getBoundingClientRect?.().width;
          if (w) setArenaWidth(prev => (Math.abs(w - prev) > 2 ? Math.round(w) : prev));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
      }, [isCollapsed]);
      const roundNums = rounds.map(r => r.round);
      const liveRoundNum = isLiveActive ? (effectiveLive?.round || (roundNums.at(-1) || 0) + 1) : null;
      const latestAvailableRound = liveRoundNum || roundNums.at(-1) || 1;
      const displayRound = selectedRound !== null && (roundNums.includes(selectedRound) || selectedRound === liveRoundNum)
        ? selectedRound
        : latestAvailableRound;
      const isViewingLive = Boolean(isLiveActive && displayRound === liveRoundNum);
      const roundObj = rounds.find(r => r.round === displayRound) || null;

      const stmtList = isViewingLive
        ? (Array.isArray(effectiveLive?.statements) ? effectiveLive.statements : [])
        : (Array.isArray(roundObj?.statements) ? roundObj.statements : []);
      const stmtById = new Map(stmtList.map(s => [s.id, s]));

      const rawSeats = isViewingLive && Array.isArray(effectiveLive?.roster) && effectiveLive.roster.length > 0
        ? effectiveLive.roster
        : (Array.isArray(roundObj?.panel) && roundObj.panel.length > 0
            ? roundObj.panel
            : (Array.isArray(roster) && roster.length > 0
                ? roster
                : stmtList));
      const seatsKey = rawSeats.slice(0, 5).map(item => `${item.id}:${item.name || ''}:${item.model || item.actualModel || ''}`).join('|');
      const seats = React.useMemo(() => rawSeats.slice(0, 5).map((item, idx) => {
        const stmt = stmtById.get(item.id);
        const resolvedModel = item.actualModel
          || item.model
          || (item.assignedProvider && item.assignedModel ? `${item.assignedProvider}/${item.assignedModel}` : '')
          || stmt?.model
          || (stmt?.assignedProvider && stmt?.assignedModel ? `${stmt.assignedProvider}/${stmt.assignedModel}` : '');
        return {
          id: item.id,
          name: item.name || speakerNameById.get(item.id) || item.id,
          stance: item.stance || '',
          model: resolvedModel,
          seatIndex: typeof item.seatIndex === 'number' ? item.seatIndex : idx,
        };
      }), [seatsKey, stmtList, speakerNameById]);

      const chords = React.useMemo(() => deriveStageChords({
        roundObj,
        liveObj: effectiveLive,
        isLiveTarget: isViewingLive,
        seats,
        ledger,
        accentMap,
        t,
      }), [roundObj, effectiveLive, isViewingLive, seats, ledger, accentMap, t]);

      const shiftedIds = new Set();
      for (const c of ledger?.cruxes || []) {
        for (const hStep of c.history || []) {
          if (hStep.round !== displayRound) continue;
          for (const pos of hStep.positions || []) {
            if (pos.move === 'shifted' || pos.move === 'conceded') shiftedIds.add(pos.speakerId);
          }
        }
      }

      const repliedToUserCount = chords.filter(c => c.toId === 'user').length;
      const userLine = `${t('youLabel')} · ${t('stageViewerRole')}`;
      const layout = React.useMemo(() => solveStageLayout(arenaWidth, seats, userLine), [arenaWidth, seats, userLine]);

      const chordList = spotlightId
        ? chords.filter(c => c.fromId === spotlightId || c.toId === spotlightId)
        : chords;
      const activeChord = chordList.find(c => c.key === selectedChordKey)
        || chordList[chordList.length - 1]
        || null;
      const activeChordIdx = activeChord ? chordList.findIndex(c => c.key === activeChord.key) : -1;

      const pairKeySet = new Set(chords.map(c => `${c.fromId}->${c.toId}`));
      const dimLimit = layout.isNarrow ? 6 : 8;
      const showDimChords = !pairMode && chordList.length <= dimLimit;

      const leadCrux = (ledger?.cruxes || []).find(c => c.status === 'open' || c.status === 'converging') || (ledger?.cruxes || [])[0] || null;
      const activeSpeakerId = isViewingLive ? (effectiveLive?.activeSpeakerId || '') : '';
      const activeSpeakingSet = new Set();
      if (isViewingLive) {
        if (activeSpeakerId) activeSpeakingSet.add(activeSpeakerId);
        const stObj = effectiveLive?.speakerStates;
        if (stObj && typeof stObj === 'object') {
          for (const [sid, info] of Object.entries(stObj)) {
            if (info?.phase === 'speaking' || info?.phase === 'fallback') activeSpeakingSet.add(sid);
          }
        }
      }
      const isParallelWave = Boolean(isViewingLive && (activeSpeakingSet.size > 1 || (effectiveLive?.mode === 'blind-audit' && activeSpeakingSet.size >= 1)));
      const hostCoordinating = Boolean(isViewingLive && activeSpeakingSet.size === 0);

      let liveArc = null;
      if (isViewingLive && activeSpeakerId && activeSpeakingSet.size === 1 && effectiveLive?.mode !== 'blind-audit') {
        const doneList = Array.isArray(effectiveLive?.statements) ? effectiveLive.statements : [];
        const prevId = doneList.length > 0 ? doneList[doneList.length - 1].id : 'host';
        const fromPt = prevId === 'host' ? { x: layout.cx, y: layout.cy } : layout.beacons[prevId];
        const toPt = layout.beacons[activeSpeakerId];
        if (fromPt && toPt && prevId !== activeSpeakerId) {
          liveArc = { fromPt, toPt, accent: seatAccentFor(accentMap, activeSpeakerId, 0) };
        }
      }

      const spotlightSeat = spotlightId ? seats.find(s => s.id === spotlightId) || null : null;
      const spotlightStmt = spotlightId
        ? (isViewingLive
            ? (effectiveLive?.statements || []).find(s => s.id === spotlightId)
            : (roundObj?.statements || []).find(s => s.id === spotlightId))
        : null;
      const spotlightLiveState = spotlightId && isViewingLive ? effectiveLive?.speakerStates?.[spotlightId] : null;
      const spotlightChords = spotlightId ? chords.filter(c => c.fromId === spotlightId) : [];

      const buildModeSuffix = () => {
        if (selectedMode === 'free') return '';
        return t('stageModeSuffix', { mode: t(`mode.${selectedMode}`) });
      };

      const composePrompt = () => {
        const note = steerText.trim();
        if (pairMode && pairIds.length === 2) {
          const s1 = seats.find(s => s.id === pairIds[0]);
          const s2 = seats.find(s => s.id === pairIds[1]);
          if (!s1 || !s2) return '';
          const focusTitle = leadCrux?.question || projection?.topic || '';
          return note
            ? t('stagePromptPairNote', { a: s1.name, b: s2.name, focus: focusTitle, note, modeSuffix: buildModeSuffix() })
            : t('stagePromptPair', { a: s1.name, b: s2.name, focus: focusTitle, modeSuffix: buildModeSuffix() });
        }
        if (spotlightSeat) {
          return note
            ? t('stagePromptPassMicNote', { who: spotlightSeat.name, note, modeSuffix: buildModeSuffix() })
            : t('stagePromptPassMic', { who: spotlightSeat.name, modeSuffix: buildModeSuffix() });
        }
        if (note) return `${note}${buildModeSuffix()}`;
        if (selectedMode !== 'free') return t('stagePromptModeOnly', { mode: t(`mode.${selectedMode}`) });
        return '';
      };

      const dispatchStagePrompt = (text) => {
        if (!text || !text.trim()) return;
        dispatchSteerText(inputActions, text.trim(), ({ prefilled, copied }) => {
          setFilledNotice({
            text: prefilled
              ? t('stageFilledNotice')
              : (copied ? t('stageCopiedNotice') : t('stageCopyFailedNotice')),
            tone: prefilled ? 'is-ok' : (copied ? 'is-info' : 'is-warn'),
          });
          onToast?.(prefilled ? t('toastPrefilled') : (copied ? t('toastCopiedPrompt') : t('copyFailed')));
        });
      };

      const handleSendQuickSteer = async (e) => {
        e?.preventDefault?.();
        const prompt = composePrompt();
        if (!prompt || messages?.pending) return;
        if (messages?.send) {
          const status = await messages.send(prompt);
          if (status !== 'sent') {
            setFilledNotice({ text: t('sideFailed'), tone: 'is-warn' });
            return;
          }
          setSteerText('');
          setSelectedMode('free');
          setSpotlightId('');
          setFilledNotice({ text: t('sideSent'), tone: 'is-ok' });
        } else dispatchStagePrompt(prompt);
        if (pairMode && pairIds.length === 2) {
          setPairMode(false);
          setPairIds([]);
        }
      };

      const onSeatClick = (seatId) => {
        setFilledNotice({ text: '', tone: 'is-ok' });
        if (seatId === 'user') {
          setSpotlightId('');
          setPairMode(false);
          setPairIds([]);
          inputRef.current?.focus?.();
          return;
        }
        if (pairMode) {
          setSpotlightId('');
          setPairIds((prev) => {
            if (prev.includes(seatId)) return prev.filter(x => x !== seatId);
            if (prev.length >= 2) return [prev[1], seatId];
            return [...prev, seatId];
          });
          return;
        }
        setSpotlightId(prev => (prev === seatId ? '' : seatId));
        setSelectedChordKey('');
      };

      const miniStageSummary = isLiveActive
        ? (isParallelWave
            ? `${t('roundShort', { n: liveRoundNum })} · ${t('stageParallelWave')} (${activeSpeakingSet.size})`
            : t('stageMiniLive', {
                round: liveRoundNum,
                who: effectiveLive?.activeSpeakerName || effectiveLive?.activeSpeakerId || t('stageHostLabel'),
              }))
        : t('stageMiniIdle', {
            seats: seats.length,
            round: displayRound,
          });

      // Collapsed 40px Mini Strip
      if (isCollapsed) {
        return h('section', { className: 'iprs-stage is-collapsed', 'aria-label': t('stageLabel') },
          h('div', { className: 'iprs-stage-minibar' },
            h('div', { className: 'iprs-stage-minidots', 'aria-hidden': 'true' },
              seats.map((seat, idx) => {
                const acc = seatAccentFor(accentMap, seat.id, idx);
                const isSpeak = activeSpeakingSet.has(seat.id);
                const badgeChar = Array.from(shortSeatName(seat.name))[0] || '?';
                return h('span', {
                  key: `md-${seat.id}`,
                  className: `iprs-mini-chip${isSpeak ? ' is-active' : ''}`,
                  style: { '--iprs-accent': acc },
                }, badgeChar);
              })),
            h('span', { className: 'iprs-stage-mini-txt' }, miniStageSummary),
            h('button', {
              type: 'button',
              className: 'iprs-stage-toggle',
              'aria-expanded': 'false',
              onClick: () => setCollapsedPref(false),
            }, t('stageExpand'))));
      }

      const roundTabs = [...roundNums];
      if (liveRoundNum && !roundTabs.includes(liveRoundNum)) roundTabs.push(liveRoundNum);

      // Compute compact seat subline & status class
      const describeSeatState = (seat) => {
        const liveSt = isViewingLive ? effectiveLive?.speakerStates?.[seat.id] : null;
        const isSpeaking = activeSpeakingSet.has(seat.id) || liveSt?.phase === 'speaking';
        const isFallbackLive = Boolean(liveSt?.phase === 'fallback');
        const usedFallback = Boolean(liveSt?.usedFallback || (roundObj?.statements || []).some(s => s.id === seat.id && s.usedFallback));
        const outChords = chords.filter(c => c.fromId === seat.id);
        const latestOut = outChords[outChords.length - 1] || null;
        const isWaiting = Boolean(isViewingLive && !isSpeaking && !liveSt?.phase && !(effectiveLive?.statements || []).some(s => s.id === seat.id));

        if (isSpeaking) return { text: t('stageStatusSpeaking'), cls: 'is-speaking', isSpeaking: true, isFallback: isFallbackLive || usedFallback };
        if (isFallbackLive) return { text: t('stageStatusFallback'), cls: 'is-fallback', isSpeaking: false, isFallback: true };
        if (latestOut?.kind === 'oppose') return { text: t('stageStatusOppose'), cls: 'is-oppose', isSpeaking: false, isFallback: usedFallback };
        if (latestOut?.kind === 'concede') return { text: t('stageStatusConcede'), cls: 'is-concede', isSpeaking: false, isFallback: usedFallback };
        if (latestOut?.toId === 'user') return { text: t('stageStatusReplyUser'), cls: 'is-reply-user', isSpeaking: false, isFallback: usedFallback };
        if (usedFallback) return { text: t('stageStatusUsedFallback'), cls: 'is-fallback', isSpeaking: false, isFallback: true };
        if (isWaiting) return { text: t('stageStatusWaiting'), cls: 'is-waiting', isSpeaking: false, isFallback: false };
        if (seat.model) return { text: compactSeatModel(seat.model), cls: 'is-model', isSpeaking: false, isFallback: false };
        if (stmtById.get(seat.id)?.status === 'ok') return { text: t('stageStatusDone'), cls: 'is-model', isSpeaking: false, isFallback: false };
        return { text: '', cls: '', isSpeaking: false, isFallback: false };
      };

      const activeModeObj = STAGE_MODES.find(m => m.id === selectedMode) || STAGE_MODES[0];
      const previewPrompt = composePrompt();
      const canFill = Boolean(previewPrompt);
      const fallbackActiveSeat = isViewingLive
        ? seats.find(s => effectiveLive?.speakerStates?.[s.id]?.phase === 'fallback')
        : null;

      return h('section', { className: 'iprs-stage', 'aria-label': t('stageLabel') },
        // 1. Header: round replay switcher + duel mode + collapse
        h('div', { className: 'iprs-stage-head' },
          h('div', { className: 'iprs-stage-rounds', role: 'group', 'aria-label': t('stageReplayLabel') },
            roundTabs.map((rn) => {
              const isLiveTab = rn === liveRoundNum;
              const isSelected = rn === displayRound;
              return h('button', {
                key: `sr-${rn}`,
                type: 'button',
                className: `iprs-stage-rbtn${isSelected ? ' is-active' : ''}${isLiveTab ? ' is-live' : ''}`,
                'aria-pressed': String(isSelected),
                onClick: () => {
                  setSelectedRound(rn);
                  setSelectedChordKey('');
                  setSpotlightId('');
                },
              },
              isLiveTab ? h('span', { className: 'iprs-live-pip', 'aria-hidden': 'true' }) : null,
              isLiveTab ? `${t('roundShort', { n: rn })} · ${t('liveBadge')}` : t('roundShort', { n: rn }));
            })),
          h('div', { className: 'iprs-stage-head-acts' },
            isParallelWave
              ? h('span', { className: 'iprs-stage-wave-pill' }, t('stageParallelWave'))
              : null,
            seats.length >= 2
              ? h('button', {
                  type: 'button',
                  className: `iprs-stage-pairbtn${pairMode ? ' is-on' : ''}`,
                  'aria-pressed': String(pairMode),
                  onClick: () => {
                    setSpotlightId('');
                    setPairMode(prev => !prev);
                    setPairIds([]);
                    setFilledNotice({ text: '', tone: 'is-ok' });
                  },
                },
                stageIcon('duel'),
                h('span', null, pairMode ? `${pairIds.length}/2` : t('stagePairBtn')))
              : null,
            h('button', {
              type: 'button',
              className: 'iprs-stage-toggle',
              'aria-expanded': 'true',
              onClick: () => setCollapsedPref(true),
            }, t('stageCollapse')))),

        // 2. Pixel-Solved Architectural Roundtable + Nameplate Arena (SVG + HTML share exact canvas box)
        h('div', {
          ref: arenaRef,
          className: `iprs-stage-arena${layout.isNarrow ? ' is-narrow' : ''}`,
        },
        h('div', {
          className: 'iprs-stage-canvas',
          style: { width: `${layout.width}px`, height: `${layout.height}px` },
        },
        h('svg', {
          viewBox: `0 0 ${layout.width} ${layout.height}`,
          className: 'iprs-stage-svg',
          'aria-hidden': 'true',
        },
        h('defs', null,
          h('radialGradient', { id: `${svgUid}-tbl-grad`, cx: '50%', cy: '40%', r: '64%' },
            h('stop', { offset: '0%', stopColor: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base))' }),
            h('stop', { offset: '100%', stopColor: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base))' })),
          h('marker', { id: `${svgUid}-term-oppose`, viewBox: '0 0 8 10', refX: '5', refY: '5', markerWidth: '6', markerHeight: '7', orient: 'auto' },
            h('path', { d: 'M5 1.5v7', stroke: 'var(--dsw-alias-state-error-primary)', strokeWidth: 2, strokeLinecap: 'round' })),
          h('marker', { id: `${svgUid}-term-concede`, viewBox: '0 0 8 8', refX: '4', refY: '4', markerWidth: '5.5', markerHeight: '5.5', orient: 'auto' },
            h('circle', { cx: 4, cy: 4, r: 2.8, fill: 'var(--dsw-alias-state-success-primary)' })),
          h('marker', { id: `${svgUid}-term-respond`, viewBox: '0 0 10 10', refX: '7', refY: '5', markerWidth: '5.5', markerHeight: '5.5', orient: 'auto' },
            h('path', { d: 'M1.5 2L8 5L1.5 8Z', fill: 'var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary))' })),
          h('marker', { id: `${svgUid}-term-pair`, viewBox: '0 0 10 10', refX: '7', refY: '5', markerWidth: '5.5', markerHeight: '5.5', orient: 'auto-start-reverse' },
            h('path', { d: 'M1.5 2L8 5L1.5 8Z', fill: 'var(--dsw-alias-state-warn-primary)' }))),

        // Four-layer beveled architectural table
        h('ellipse', { cx: layout.cx, cy: layout.cy + 12, rx: layout.rx + 4, ry: layout.ry + 2, className: 'iprs-tbl-shadow' }),
        h('ellipse', { cx: layout.cx, cy: layout.cy + 6, rx: layout.rx, ry: layout.ry, className: 'iprs-tbl-bevel' }),
        h('ellipse', { cx: layout.cx, cy: layout.cy, rx: layout.rx, ry: layout.ry, className: 'iprs-tbl-top', style: { fill: `url(#${svgUid}-tbl-grad)` } }),
        h('ellipse', { cx: layout.cx, cy: layout.cy, rx: Math.max(40, layout.rx - 14), ry: Math.max(22, layout.ry - 9), className: 'iprs-tbl-inlay' }),

        // Dim background chords rendered behind the center Host Hub
        !pairMode
          ? chordList.map((chord) => {
              const b1 = layout.beacons[chord.fromId];
              const b2 = layout.beacons[chord.toId];
              if (!b1 || !b2) return null;
              const isFocus = activeChord && chord.key === activeChord.key;
              if (isFocus || !showDimChords) return null;
              const spec = chordVisualSpec(chord, t);
              const hasReverse = pairKeySet.has(`${chord.toId}->${chord.fromId}`);
              const bias = hasReverse ? (chord.fromId < chord.toId ? 7 : -7) : 0;
              const d = stageChordPath(b1, b2, layout.cx, layout.cy, layout.ry, bias);
              return h('path', {
                key: chord.key,
                d,
                fill: 'none',
                stroke: spec.stroke,
                strokeWidth: 1.1,
                strokeDasharray: spec.dashed ? '5 3.5' : undefined,
                opacity: 0.25,
                className: 'iprs-chord-path',
              });
            })
          : null,

        // Plan A Center Host Coordinating Hub (sits cleanly over dim lines)
        h('g', { className: `iprs-host-hub${hostCoordinating ? ' is-host-active' : ''}` },
          h('circle', { cx: layout.cx, cy: layout.cy, r: layout.isNarrow ? 15 : 17, className: 'iprs-host-ring' }),
          h('text', { x: layout.cx, y: layout.cy - 4, className: 'iprs-host-label' }, t('stageHostLabel')),
          h('text', { x: layout.cx, y: layout.cy + 7, className: 'iprs-host-round' }, `R${displayRound}`)),

        // Live handoff arc + comet
        liveArc
          ? h('g', { className: 'iprs-live-handoff' },
              h('path', {
                id: cometPathIdRef.current,
                d: stageChordPath(liveArc.fromPt, liveArc.toPt, layout.cx, layout.cy, layout.ry, 4),
                fill: 'none',
                stroke: liveArc.accent,
                strokeWidth: 1.8,
                strokeDasharray: '4 4',
              }),
              h('circle', { r: 3.5, fill: liveArc.accent, className: 'iprs-live-comet' },
                h('animateMotion', { dur: '0.8s', repeatCount: '1', fill: 'freeze' },
                  h('mpath', { href: `#${cometPathIdRef.current}` }))))
          : null,

        // Duel rope when 2 seats selected in pairMode
        pairMode && pairIds.length === 2 && layout.beacons[pairIds[0]] && layout.beacons[pairIds[1]]
          ? (() => {
              const p1 = layout.beacons[pairIds[0]];
              const p2 = layout.beacons[pairIds[1]];
              return h('path', {
                d: stageChordPath(p1, p2, layout.cx, layout.cy, layout.ry, 2),
                fill: 'none',
                stroke: 'var(--dsw-alias-state-warn-primary)',
                strokeWidth: 2.2,
                strokeDasharray: '5 3.5',
                markerStart: `url(#${svgUid}-term-pair)`,
                markerEnd: `url(#${svgUid}-term-pair)`,
              });
            })()
          : null,

        // Active focused chord raised with halo
        !pairMode && activeChord
          ? (() => {
              const b1 = layout.beacons[activeChord.fromId];
              const b2 = layout.beacons[activeChord.toId];
              if (!b1 || !b2) return null;
              const spec = chordVisualSpec(activeChord, t);
              const markerId = spec.tone === 'error' ? `${svgUid}-term-oppose` : (spec.tone === 'success' ? `${svgUid}-term-concede` : `${svgUid}-term-respond`);
              const hasReverse = pairKeySet.has(`${activeChord.toId}->${activeChord.fromId}`);
              const bias = hasReverse ? (activeChord.fromId < activeChord.toId ? 7 : -7) : 0;
              const d = stageChordPath(b1, b2, layout.cx, layout.cy, layout.ry, bias);

              return h('g', { key: `${activeChord.key}-focus` },
                h('path', {
                  d,
                  fill: 'none',
                  stroke: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base))',
                  strokeWidth: 5.5,
                  strokeLinecap: 'round',
                  opacity: 0.78,
                }),
                h('path', {
                  d,
                  fill: 'none',
                  stroke: spec.stroke,
                  strokeWidth: 2.2,
                  strokeDasharray: spec.dashed ? '5 3.5' : undefined,
                  markerEnd: `url(#${markerId})`,
                  className: `iprs-chord-path is-focus${spec.dashed ? ' is-flowing' : ''}`,
                }));
            })()
          : null,

        // Felt edge mic beacons
        layout.cards.map((card) => {
          const seat = seats[card.idx];
          const b = layout.beacons[seat.id];
          if (!b) return null;
          const acc = seatAccentFor(accentMap, seat.id, card.idx);
          const isSpeak = activeSpeakingSet.has(seat.id);
          const isSpot = spotlightId === seat.id;
          const isRel = activeChord && (activeChord.fromId === seat.id || activeChord.toId === seat.id);
          const ledFill = isSpeak
            ? 'var(--dsw-alias-state-success-primary)'
            : (isSpot || isRel ? acc : 'var(--dsw-alias-label-tertiary)');
          return h('g', { key: `bc-${seat.id}` },
            isSpeak
              ? h('circle', { cx: b.x, cy: b.y, r: 6.5, className: 'iprs-beacon-pulse', style: { stroke: ledFill } })
              : null,
            h('circle', { cx: b.x, cy: b.y, r: 4.5, className: 'iprs-beacon-housing' }),
            h('circle', { cx: b.x, cy: b.y, r: isSpeak ? 3.2 : (isSpot ? 3.0 : 2.2), fill: ledFill }));
        }),
        h('g', null,
          h('circle', { cx: layout.beacons.user.x, cy: layout.beacons.user.y, r: 4.3, className: 'iprs-beacon-housing' }),
          h('circle', { cx: layout.beacons.user.x, cy: layout.beacons.user.y, r: repliedToUserCount > 0 ? 2.9 : 2.2, fill: 'var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary))' }))),

        // Guest Two-Line Nameplate Cards
        layout.cards.map((card) => {
          const seat = seats[card.idx];
          const acc = seatAccentFor(accentMap, seat.id, card.idx);
          const st = describeSeatState(seat);
          const isSpotlit = spotlightId === seat.id;
          const isPaired = pairIds.includes(seat.id);
          const pairRank = pairIds.indexOf(seat.id);
          const isShifted = shiftedIds.has(seat.id);
          const isDim = (spotlightId && !isSpotlit) || (pairMode && pairIds.length === 2 && !isPaired);

          const cls = [
            'iprs-seat-card',
            st.isSpeaking ? 'is-speaking' : '',
            st.isFallback ? 'is-fallback' : '',
            isSpotlit ? 'is-spotlit' : '',
            isPaired ? 'is-paired' : '',
            isDim ? 'is-dim' : '',
          ].filter(Boolean).join(' ');

          return h('button', {
            key: `seat-${seat.id}`,
            type: 'button',
            className: cls,
            'aria-pressed': String(isSpotlit || isPaired),
            'aria-label': `${seat.name}${st.text ? ` · ${st.text}` : ''}${seat.stance ? ` · ${seat.stance}` : ''}`,
            title: seat.model ? `${seat.name} · ${shortModelName(seat.model)}` : seat.name,
            style: {
              left: `${card.x}px`,
              top: `${card.y}px`,
              width: `${card.w}px`,
              height: `${card.h}px`,
              '--iprs-accent': acc,
            },
            onClick: () => onSeatClick(seat.id),
          },
          h('span', { className: 'iprs-card-bar', 'aria-hidden': 'true' }),
          h('span', { className: 'iprs-card-body' },
            h('span', { className: 'iprs-card-top' },
              h('span', { className: 'iprs-card-name' }, shortSeatName(seat.name)),
              st.isSpeaking
                ? h('span', { className: 'iprs-eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'))
                : null),
            st.text
              ? h('span', { className: `iprs-card-sub ${st.cls}` }, st.text)
              : null),
          isShifted
            ? h('span', { className: 'iprs-seat-pin is-shift', title: t('stageShiftHint') }, '↻')
            : null,
          st.isFallback
            ? h('span', { className: 'iprs-seat-pin is-fallback', title: t('modelFallback') }, '⇄')
            : null,
          isPaired
            ? h('span', { className: 'iprs-seat-pin is-pair' }, String(pairRank + 1))
            : null);
        }),

        // 6 o'clock Viewer Seat (You)
        h('button', {
          type: 'button',
          className: `iprs-seat-card is-user${repliedToUserCount > 0 ? ' has-replies' : ''}`,
          title: t('stageYouTitle'),
          style: {
            left: `${layout.userCard.x}px`,
            top: `${layout.userCard.y}px`,
            width: `${layout.userCard.w}px`,
            height: `${layout.userCard.h}px`,
          },
          onClick: () => onSeatClick('user'),
        },
        h('span', { className: 'iprs-user-led', 'aria-hidden': 'true' }),
        h('span', { className: 'iprs-card-body' },
          h('span', { className: 'iprs-card-top' },
            h('span', { className: 'iprs-card-name' }, userLine)),
          h('span', { className: `iprs-card-sub${repliedToUserCount > 0 ? ' is-reply-user' : ''}` },
            repliedToUserCount > 0 ? t('stageYouReplied', { n: repliedToUserCount }) : t('stageYouPrompt')))))),

        // 3. Apron Region Below Table: Pair Hint / Spotlight Card / Exchange Caption
        pairMode
          ? h('div', { className: 'iprs-apron is-pair' },
              h('div', { className: 'iprs-apron-row' },
                h('div', { className: 'iprs-apron-main' },
                  h('span', { className: 'iprs-apron-pair' }, t('stagePairHeader')),
                  h('span', { className: 'iprs-apron-quote' }, t('stagePairHint', { count: pairIds.length }))),
                h('button', {
                  type: 'button',
                  className: 'iprs-apron-btn',
                  onClick: () => { setPairMode(false); setPairIds([]); },
                }, t('stageCancel'))))
          : spotlightSeat
            ? h('div', { className: 'iprs-apron is-spot', style: { '--iprs-accent': seatAccentFor(accentMap, spotlightSeat.id, 0) } },
                h('div', { className: 'iprs-apron-row' },
                  h('div', { className: 'iprs-apron-main' },
                    h('div', { className: 'iprs-apron-meta' },
                      h('span', { className: 'iprs-spot-dot' }),
                      h('strong', { className: 'iprs-apron-pair' }, spotlightSeat.name),
                      spotlightSeat.model
                        ? h('span', { className: 'iprs-apron-model' }, shortModelName(spotlightSeat.model))
                        : null,
                      spotlightLiveState?.usedFallback || spotlightStmt?.usedFallback
                        ? h('span', { className: 'iprs-rel-pill is-warn' }, t('stageStatusUsedFallback'))
                        : null),
                    h('p', { className: 'iprs-apron-quote' },
                      spotlightStmt?.tldr || spotlightSeat.stance || spotlightChords[0]?.snippet || '')),
                  h('button', {
                    type: 'button',
                    className: 'iprs-apron-btn',
                    onClick: () => setSpotlightId(''),
                  }, t('stageBackLive'))),
                h('div', { className: 'iprs-spot-actions' },
                  h('button', {
                    type: 'button',
                    className: 'iprs-mini-btn is-primary',
                    onClick: () => {
                      const prompt = composePrompt();
                      if (prompt) messages?.send ? messages.review(prompt) : dispatchStagePrompt(prompt);
                      inputRef.current?.focus?.();
                    },
                  }, stageIcon('mic'), h('span', null, t('stagePassMic'))),
                  seats.length >= 2
                    ? h('button', {
                        type: 'button',
                        className: 'iprs-mini-btn',
                        onClick: () => {
                          setSpotlightId('');
                          setPairMode(true);
                          setPairIds([spotlightSeat.id]);
                        },
                      }, stageIcon('duel'), h('span', null, t('stagePullPair')))
                    : null,
                  h('button', {
                    type: 'button',
                    className: 'iprs-mini-btn',
                    onClick: () => onOpenSpeech?.(displayRound, spotlightSeat.id, ''),
                  }, t('stageViewSpeech'))))
            : h('div', { className: 'iprs-apron', 'aria-live': 'polite' },
                activeChord
                  ? (() => {
                      const fromName = shortSeatName(speakerNameById.get(activeChord.fromId) || activeChord.fromId);
                      const toName = activeChord.toId === 'user'
                        ? t('youLabel')
                        : shortSeatName(speakerNameById.get(activeChord.toId) || activeChord.toId);
                      const spec = chordVisualSpec(activeChord, t);
                      return h('div', { className: 'iprs-apron-row' },
                        h('div', { className: 'iprs-apron-main' },
                          h('div', { className: 'iprs-apron-meta' },
                            h('span', { className: `iprs-rel-pill is-${spec.tone}` },
                              stageIcon(activeChord.kind === 'oppose' ? 'oppose' : (activeChord.kind === 'concede' ? 'concede' : 'respond')),
                              h('span', null, spec.badge)),
                            h('span', { className: 'iprs-apron-pair' }, `${fromName} → ${toName}`)),
                          activeChord.snippet
                            ? h('p', { className: 'iprs-apron-quote' }, activeChord.snippet)
                            : null),
                        h('div', { className: 'iprs-apron-side' },
                          chordList.length > 1
                            ? h('button', {
                                type: 'button',
                                className: 'iprs-apron-btn',
                                title: t('stageNextClash'),
                                onClick: () => {
                                  const next = chordList[(activeChordIdx + 1) % chordList.length];
                                  if (next) setSelectedChordKey(next.key);
                                },
                              },
                              stageIcon('cycle'),
                              h('span', null, `${activeChordIdx + 1}/${chordList.length}`))
                            : null,
                          h('button', {
                            type: 'button',
                            className: 'iprs-apron-link',
                            onClick: () => onOpenSpeech?.(activeChord.round, activeChord.fromId, activeChord.cruxId || ''),
                          }, t('stageViewSpeech'))));
                    })()
                  : h('div', { className: 'iprs-apron-empty' },
                      isParallelWave
                        ? `${t('stageParallelWave')} (${activeSpeakingSet.size})`
                        : (fallbackActiveSeat
                            ? t('stageCapFallback', { who: fallbackActiveSeat.name })
                            : (activeSpeakerId
                                ? t('stageCapSpeaking', { who: speakerNameById.get(activeSpeakerId) || effectiveLive?.activeSpeakerName || activeSpeakerId })
                                : t('stageCapEmpty'))))),

        // 4. Bottom Console: Explicit Section Label + Single-Row 5-Equal-Key Rail + Target Tag + Input + Honest Preview
        h('div', { className: `iprs-console${layout.isNarrow ? ' is-narrow' : ''}` },
          h('div', { className: 'iprs-console-head' }, t('stageModesLabel')),
          h('div', { className: 'iprs-mode-rail', role: 'group', 'aria-label': t('stageModesLabel') },
            STAGE_MODES.map(m => h('button', {
              key: m.id,
              type: 'button',
              className: `iprs-mode-key${selectedMode === m.id ? ' is-active' : ''}`,
              'aria-pressed': String(selectedMode === m.id),
              title: t(m.descKey),
              onClick: () => {
                setSelectedMode(m.id);
                setFilledNotice({ text: '', tone: 'is-ok' });
              },
            }, t(m.shortKey)))),
          h('div', { className: 'iprs-mode-desc' }, t(activeModeObj.descKey)),

          h('form', { className: 'iprs-console-form', onSubmit: handleSendQuickSteer },
            pairMode && pairIds.length === 2
              ? h('span', { className: 'iprs-target-chip is-pair' },
                  `${shortSeatName(speakerNameById.get(pairIds[0]) || pairIds[0])} ⇄ ${shortSeatName(speakerNameById.get(pairIds[1]) || pairIds[1])}`)
              : spotlightSeat
                ? h('span', { className: 'iprs-target-chip' }, `@${shortSeatName(spotlightSeat.name)}`)
                : null,
            h('input', {
              ref: inputRef,
              type: 'text',
              className: 'iprs-console-input',
              value: steerText,
              disabled: messages?.pending,
              placeholder: pairMode
                ? (pairIds.length === 2 ? t('stagePairInputReady') : t('stagePairInputPick'))
                : (spotlightSeat ? t('stageInputSpot', { who: spotlightSeat.name }) : t('stageInputDefault')),
              onChange: (e) => {
                setSteerText(e.target.value);
                setFilledNotice({ text: '', tone: 'is-ok' });
              },
            }),
            h('button', {
              type: 'submit',
              className: 'iprs-console-send',
              disabled: !canFill || messages?.pending,
            }, t(messages?.pending ? 'sideSending' : messages?.send ? 'sideSend' : 'stageInsertBtn'))),

          messages?.send && previewPrompt ? h('button', {
            type: 'button', className: 'iprs-stage-insert', disabled: messages.pending,
            onClick: () => dispatchStagePrompt(previewPrompt),
          }, t('stageInsertBtn')) : null,
          filledNotice.text
            ? h('div', { className: `iprs-console-feedback ${filledNotice.tone}` }, filledNotice.text)
            : previewPrompt
              ? h('div', { className: 'iprs-console-feedback' },
                  h('span', { className: 'iprs-preview-lead' }, t(messages?.send ? 'sidePreview' : 'stagePreviewLead')),
                  previewPrompt)
              : null));
    }
