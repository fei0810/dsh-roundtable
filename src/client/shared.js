    const React = require('react');
    const h = React.createElement;
    function reportNotice(report, t) {
      const reason = report?.fallbackReason;
      const parts = [];
      const sec = report?.writerTimeoutMs ? Math.ceil(report.writerTimeoutMs / 1000) : 0;
      if (report?.synthesisMode === 'deterministic_fallback') {
        if (reason === 'writer_timeout' && sec) parts.push(t('writerTimeout', { sec }));
        else {
          const label = { writer_attribution:'writerAttribution', moderator_attribution:'writerAttribution', writer_low_quality:'writerQuality', writer_unavailable:'writerUnavailable', writer_error:'writerError' }[reason];
          parts.push(t(label || 'reportFallbackNotice'));
          if (sec) parts.push(t('writerLimit', { sec }));
        }
      }
      if (report?.reusedDraft) parts.push(t('reusedDraft'));
      return parts.join(' ');
    }

    function retryWriterControl(report, inputActions, toast, t) {
      if (report?.status !== 'draft' || report.synthesisMode !== 'deterministic_fallback') return null;
      return h('button', {
        type:'button', className:'iprs-foot-btn',
        onClick: () => dispatchSteerText(inputActions, t('retryWriterPrompt', { n: report.reviewVersion || 1 }),
          ({ prefilled, copied }) => toast?.(t(prefilled ? 'toastPrefilled' : copied ? 'toastCopiedPrompt' : 'copyFailed'))),
      }, t('retryWriter'));
    }

    function confirmPrompt(report, t) {
      return t('promptConfirmReport') + (report?.reviewVersion ? '【v' + report.reviewVersion + '】' : '');
    }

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
    const REPORT_TOOL = 'roundtable_sidebar_report';
    const ROUND_META_KIND = 'insightpaper-roundtable-sidebar/round';
    const BOARD_META_KIND = 'insightpaper-roundtable-sidebar/board';
    const REPORT_META_KIND = 'insightpaper-roundtable-sidebar/report';
    const PROJECTION_KEY = 'insightpaperRoundtableSidebar';
    const TAB_ID = '@insightpaper/dsh-roundtable-sidebar/workbench';
    const TAB_KIND = 'roundtableWorkbench';
    const NS = 'insightpaper-roundtable-sidebar';
    const RPC_CHANNEL = '/insightpaper-roundtable-sidebar';
    const NOOP_HOOK = () => undefined;
    const EMPTY_LIST = Object.freeze([]);

    const injectedStyleRoots = typeof WeakSet === 'function' ? new WeakSet() : null;

    function ensureRootStyle(targetNode) {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
      const rootNode = typeof targetNode?.getRootNode === 'function' ? targetNode.getRootNode() : document;
      const host = rootNode && rootNode.nodeType === 11 ? rootNode : document.head;
      if (!host) return false;
      if (injectedStyleRoots?.has(host)) return true;
      if (typeof host.querySelector === 'function' && host.querySelector('style[data-iprs="1"]')) {
        injectedStyleRoots?.add(host);
        return true;
      }
      if (typeof host.appendChild !== 'function') return false;
      const el = document.createElement('style');
      el.setAttribute('data-iprs', '1');
      el.textContent = CSS;
      host.appendChild(el);
      injectedStyleRoots?.add(host);
      return true;
    }

    function useRootStyle(rootRef) {
      const canInject = typeof document !== 'undefined' && typeof document.createElement === 'function' && Boolean(document.head);
      if (canInject && !rootRef) {
        ensureRootStyle(null);
      }
      React.useEffect(() => {
        if (!canInject) return undefined;
        ensureRootStyle(rootRef?.current || null);
        return undefined;
      }, [canInject, rootRef]);
      return canInject ? null : h('style', null, CSS);
    }

    function useWatchPoller({
      enabled,
      rpcRef,
      payload,
      intervalMs = 900,
      acceptSnapshot,
      stopWhenSettled = false,
      listenUnload = false,
      deps = [],
      onSnapshot,
      onReset,
    }) {
      React.useEffect(() => {
        if (typeof onReset === 'function') onReset();
        if (!enabled) return undefined;
        const controller = new AbortController();
        let cancelled = false;
        const abortNow = () => {
          cancelled = true;
          controller.abort();
        };
        if (listenUnload && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('pagehide', abortNow);
          window.addEventListener('beforeunload', abortNow);
        }
        (async () => {
          let revision = 0;
          while (!cancelled && !controller.signal.aborted) {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
              await new Promise((resolve) => {
                const onVis = () => {
                  if (document.visibilityState !== 'hidden' || controller.signal.aborted) {
                    document.removeEventListener('visibilitychange', onVis);
                    controller.signal.removeEventListener('abort', onVis);
                    resolve();
                  }
                };
                document.addEventListener('visibilitychange', onVis);
                controller.signal.addEventListener('abort', onVis, { once: true });
              });
              if (cancelled || controller.signal.aborted) break;
            }
            const rpc = rpcRef.current;
            if (!rpc || typeof rpc.call !== 'function') break;
            const prevRev = revision;
            const startedAt = Date.now();
            try {
              const res = await rpc.call(RPC_CHANNEL, 'watch', { ...payload, revision }, controller.signal);
              if (cancelled || controller.signal.aborted) break;
              if (!res || res.ok !== true) {
                if (res?.error?.code === 'roundtable-sidebar/forbidden'
                    || res?.error?.code === 'roundtable-sidebar/invalid-request') break;
                await new Promise(resolve => setTimeout(resolve, intervalMs));
                continue;
              }
              const value = res.value;
              if (value) {
                const snap = value.snapshot;
                const accepted = !snap || typeof acceptSnapshot !== 'function' || acceptSnapshot(snap);
                if (accepted) onSnapshot?.(value);
                if (typeof value.revision === 'number' && accepted) revision = value.revision;
                if (stopWhenSettled && (value.state === 'settled' || (value.state === undefined && value.active === false))) break;
              }
              if (Date.now() - startedAt < 250 && revision <= prevRev) {
                await new Promise(resolve => setTimeout(resolve, intervalMs));
              }
            } catch (error) {
              if (cancelled || controller.signal.aborted || permanentWatchError(error)) break;
              await new Promise(resolve => setTimeout(resolve, intervalMs));
            }
          }
        })();
        return () => {
          cancelled = true;
          controller.abort();
          if (listenUnload && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('pagehide', abortNow);
            window.removeEventListener('beforeunload', abortNow);
          }
        };
      }, deps);
    }

    // SciX exposes the same watch response through its authenticated HTTP bridge.
    function progressConnection(ctx) {
      const service = name => {
        try { return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]; } catch { return undefined; }
      };
      if (!service('scix') && !service('forge')) return service('connection');
      return { rpc: {
        async call(_path, _method, payload, signal) {
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(payload)) {
            if (value !== undefined && value !== '') params.set(key, String(value));
          }
          const res = await fetch('/insightpaper-roundtable-sidebar/api/watch?' + params, { signal });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        },
      } };
    }

    function permanentWatchError(error) {
      return /\bHTTP 4(?!08\b|29\b)\d{2}\b/u.test(error?.message || '');
    }

    // Muted seat accents blending category/status hue with label-secondary so only avatar strokes and initials carry color.
    const SEAT_ACCENTS = [
      'color-mix(in srgb, var(--dsw-alias-state-business-primary) 72%, var(--dsw-alias-label-secondary))',
      'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 72%, var(--dsw-alias-label-secondary))',
      'color-mix(in srgb, var(--dsw-alias-state-success-primary) 72%, var(--dsw-alias-label-secondary))',
      'color-mix(in srgb, var(--dsw-alias-state-done-primary,var(--dsw-alias-state-success-primary)) 72%, var(--dsw-alias-label-secondary))',
      'color-mix(in srgb, var(--dsw-alias-state-error-primary) 68%, var(--dsw-alias-label-secondary))',
    ];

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

    function seatAccentFor(accentMap, speakerId, fallbackIndex = 0) {
      if (speakerId === 'user') return 'var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary))';
      if (speakerId === 'moderator') return 'var(--dsw-alias-label-secondary)';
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
      if (/质疑|反驳|追问|challenge|rebut|object|probe/u.test(a)) return 'error';
      if (/让步|收敛|认同|concede|agree/u.test(a)) return 'success';
      if (/重构|破局|reframe|pivot|synthesize/u.test(a)) return 'done';
      if (/换位|钢人|steelman|restate|构建|共建|补充|build|extend|supplement/u.test(a)) return 'warn';
      if (/论证|argue|propose|defend/u.test(a)) return 'business';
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

    function formatDurationMs(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
      if (ms < 1000) return `${Math.round(ms)}ms`;
      const sec = ms / 1000;
      return sec >= 10 ? `${Math.round(sec)}s` : `${sec.toFixed(1)}s`;
    }

    function formatMetricRate(metric, numKey, denKey, t) {
      if (!metric || metric.rate === null || metric.rate === undefined) return t('metricNa');
      const pct = Math.round(metric.rate * 100);
      return `${pct}% (${metric[numKey]}/${metric[denKey]})`;
    }

    function resolveMetrics(projection) {
      if (projection?.metrics?.factCheckCoverage?.uniqueSources !== undefined) {
        return projection.metrics;
      }
      return computeRoundtableMetrics({
        rounds: Array.isArray(projection?.rounds) ? projection.rounds : [],
        boards: Array.isArray(projection?.boards) ? projection.boards : [],
        report: projection?.report,
        telemetry: projection?.telemetry,
      });
    }

    function snippetTldr(statement) {
      if (statement.tldr && statement.tldr.trim() !== '') return statement.tldr.trim();
      if (statement.body && statement.body.trim() !== '') {
        const clean = statement.body.replace(/\s+/gu, ' ').trim();
        return clean.length > 110 ? clean.slice(0, 108) + '…' : clean;
      }
      return '';
    }

    function extractThesisAndPreview(statement) {
      const body = String(statement?.body || '').trim();
      const paragraphs = body.split(/\n\s*\n/u).map(p => p.trim()).filter(Boolean);
      const tldr = typeof statement?.tldr === 'string' ? statement.tldr.trim() : '';
      let thesis = tldr;
      let restParagraphs = paragraphs;
      if (paragraphs.length > 0) {
        const firstClean = paragraphs[0].replace(/^\*\*(.+)\*\*$/u, '$1').trim();
        if (/^\*\*[^*\n]+\*\*$/u.test(paragraphs[0])) {
          thesis = firstClean;
          restParagraphs = paragraphs.slice(1);
        } else if (!thesis) {
          thesis = firstClean.length > 120 ? firstClean.slice(0, 118) + '…' : firstClean;
        }
      }
      const previewText = restParagraphs.join(' ').replace(/\*\*/gu, '').replace(/\s+/gu, ' ').trim();
      return { thesis, previewText, paragraphCount: paragraphs.length };
    }

    function parseExchanges(statement, roundObj, roster, effectsForSpeech, cruxById, t) {
      const rows = [];
      const seenLabels = new Set();
      const body = String(statement?.body || '');
      const hasUserInput = Boolean(roundObj?.context?.userInput && roundObj.context.userInput.trim() !== '');
      const peers = Array.isArray(roster) ? roster.filter(p => p && p.id && p.id !== statement.id) : [];

      const findQuoteSnippet = (targetTokens) => {
        const lines = body.split(/\n+/u).map(l => l.trim()).filter(Boolean);
        for (const line of lines) {
          if (targetTokens.some(tok => line.toLowerCase().includes(tok.toLowerCase()))) {
            const explicit = /^(?:先)?(?:回(?:应)?|反驳|驳|赞同|同意|让步于?|追问|针对)\s*[^：:]{1,20}[：:]\s*(.+)$/u.exec(line);
            const raw = (explicit ? explicit[1] : line).replace(/\*\*/gu, '').trim();
            return raw.length > 68 ? raw.slice(0, 66) + '…' : raw;
          }
        }
        return '';
      };

      for (const ef of effectsForSpeech || []) {
        const c = cruxById?.get(ef.crux);
        if (ef.kind === 'concede' || ef.kind === 'settle') {
          const target = ef.crux === 'user-counterexample' ? t('youLabel') : (c ? `${t('cruxBadge', { code: c.code })}` : '');
          const kindLabel = ef.kind === 'concede' ? t('exchangeConcede') : t('exchangeSettle');
          const key = `${kindLabel}:${target}`;
          if (target && !seenLabels.has(key)) {
            seenLabels.add(key);
            rows.push({ kind: kindLabel, target, snippet: c?.resolution || c?.question || '' });
          }
        }
      }

      if (hasUserInput && /(?:【你】|【You】|你的|用户的|你方|反例|预算上限)/iu.test(body)) {
        const key = `${t('exchangeReply')}:${t('youLabel')}`;
        if (!seenLabels.has(key)) {
          seenLabels.add(key);
          const snippet = findQuoteSnippet(['【你】', '【You】', '反例', '预算']) || statement.tldr || '';
          rows.push({ kind: t('exchangeReply'), target: t('youLabel'), targetId: 'user', kindCode: 'respond', snippet });
        }
      }

      for (const peer of peers) {
        const escapedName = peer.name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
        const prefixRe = new RegExp(`(?:^|\\n)\\s*(?:[-*>•]\\s*)?(?:先)?(?:(反驳|质疑|挑战|驳|反对|异议|rebut|challenge|object|disagree|同意|赞同|认同|让步于?|采纳|concede|agree|endorse|accept|回应|回复|respond|reply|针对)\\s*(?:to\\s+)?${escapedName}|${escapedName}[^\\n]{0,8}[：:])`, 'iu');
        const m = prefixRe.exec(body);
        if (m) {
          const verb = m[1] || '';
          const isOppose = /反驳|质疑|挑战|驳|反对|异议|rebut|challenge|object|disagree/iu.test(verb);
          const isConcede = /让步|同意|赞同|认同|采纳|concede|agree|endorse|accept/iu.test(verb);
          const kind = isOppose
            ? t('exchangeOppose')
            : (isConcede ? t('exchangeConcede') : t('exchangeReply'));
          const kindCode = isOppose ? 'oppose' : (isConcede ? 'concede' : 'respond');
          const key = `${kind}:${peer.name}`;
          if (!seenLabels.has(key)) {
            seenLabels.add(key);
            const snippet = findQuoteSnippet([peer.name]);
            rows.push({ kind, kindCode, target: peer.name, targetId: peer.id, snippet });
          }
        } else if (body.includes(peer.name) && rows.length < 3) {
          const key = `mention:${peer.name}`;
          if (!seenLabels.has(key)) {
            seenLabels.add(key);
            const snippet = findQuoteSnippet([peer.name]);
            if (snippet) rows.push({ kind: t('exchangeReply'), kindCode: 'respond', target: peer.name, targetId: peer.id, snippet });
          }
        }
      }
      return rows.slice(0, 3);
    }

    function normalizeClientCheckId(id) {
      return typeof id === 'string' ? id.trim().replace(/^fc-r\d+-/u, '') : '';
    }

    function ensureClientLedger(projection) {
      if (projection && projection.ledger && Array.isArray(projection.ledger.cruxes)) {
        return projection.ledger;
      }
      const boards = Array.isArray(projection?.boards) ? projection.boards : [];
      const cruxes = [];
      const roundDiffs = [];
      const effectsByRound = {};
      const byId = new Map();
      for (const b of boards) {
        const diff = { round: b.round, raised: [], moved: [], converged: [], settled: [], reopened: [], dropped: [], newEvidence: [] };
        for (const p of b.cruxes || []) {
          const prev = byId.get(p.id);
          const posMap = new Map((prev?.positions || []).map(x => [x.speakerId, x]));
          for (const pos of p.positions || []) posMap.set(pos.speakerId, pos);
          const moved = (p.positions || []).some(x => x.move === 'shifted' || x.move === 'conceded');
          const next = {
            ...(prev || {}),
            ...p,
            code: prev?.code || String.fromCharCode(65 + cruxes.length),
            positions: [...posMap.values()],
            history: [...(prev?.history || []), { round: b.round, status: p.status || prev?.status, positions: p.positions || [] }],
            firstRound: prev?.firstRound ?? b.round,
            lastMovedRound: moved || !prev || prev.status !== p.status ? b.round : prev.lastMovedRound,
          };
          if (!prev) {
            cruxes.push(next);
            diff.raised.push(p.id);
          } else {
            const idx = cruxes.findIndex(c => c.id === p.id);
            if (idx >= 0) cruxes[idx] = next;
            if (prev.status !== next.status) {
              const bucket = { converging: 'converged', settled: 'settled', open: 'reopened', dropped: 'dropped' }[next.status];
              if (bucket) diff[bucket].push(p.id);
            } else if (moved) diff.moved.push(p.id);
          }
          byId.set(p.id, next);
        }
        effectsByRound[b.round] = Array.isArray(b.effects) ? b.effects : [];
        roundDiffs.push(diff);
      }
      const evMap = new Map();
      for (const b of boards) {
        (b.factChecks || []).forEach((fc, idx) => {
          if (!fc?.claim) return;
          const nid = normalizeClientCheckId(fc.id || '');
          const normClaim = String(fc.claim || '').trim().toLowerCase().replace(/\s+/gu, ' ');
          const existingUnIded = !nid
            ? [...evMap.values()].find(item => !item.id && String(item.claim || '').trim().toLowerCase().replace(/\s+/gu, ' ') === normClaim)
            : null;
          const key = nid || existingUnIded?.key || `check-r${b.round}-${idx + 1}`;
          const prev = evMap.get(key);
          const hist = prev ? [...prev.history] : [];
          const anchor = `check-r${b.round}-${idx + 1}`;
          if (!prev || prev.status !== fc.status || prev.latestRound !== b.round) {
            hist.push({
              round: b.round,
              status: fc.status,
              note: fc.note || '',
              source: fc.source || '',
              ...(fc.evidenceTier ? { evidenceTier: fc.evidenceTier } : {}),
              ...(fc.populationMatch ? { populationMatch: fc.populationMatch } : {}),
              anchor,
            });
          }
          evMap.set(key, {
            id: nid,
            key,
            claim: fc.claim,
            status: fc.status,
            note: fc.note || prev?.note || '',
            source: fc.source || (fc.status === 'disputed' ? '' : prev?.source || ''),
            ...(fc.evidenceTier ? { evidenceTier: fc.evidenceTier } : {}),
            ...(fc.populationMatch ? { populationMatch: fc.populationMatch } : {}),
            firstRound: prev?.firstRound ?? b.round,
            latestRound: b.round,
            rounds: prev ? [...new Set([...prev.rounds, b.round])] : [b.round],
            anchor,
            history: hist,
            cruxIds: [],
            cruxCodes: [],
            citedBy: [],
          });
        });
      }
      for (const c of cruxes) {
        for (const evId of c.evidence || []) {
          const item = evMap.get(normalizeClientCheckId(evId));
          if (item && !item.cruxIds.includes(c.id)) {
            item.cruxIds.push(c.id);
            item.cruxCodes.push(c.code);
          }
        }
      }
      const latestBoard = boards.at(-1);
      const blindSpots = (latestBoard?.blindSpots || []).map((text, idx) => ({
        index: idx + 1,
        id: `blind:${idx + 1}`,
        text,
        round: latestBoard.round,
      }));
      return {
        cruxes,
        evidence: [...evMap.values()],
        blindSpots,
        roundDiffs,
        effectsByRound,
      };
    }

    function derivePhase(projection, isLiveActive) {
      if (isLiveActive) return { phase: 'live', defaultView: 'timeline' };
      const boards = Array.isArray(projection?.boards) ? projection.boards : [];
      const ledger = ensureClientLedger(projection);
      const isLegacy = boards.length > 0 && (!ledger.cruxes || ledger.cruxes.length === 0);
      if (projection?.report?.status === 'draft') return { phase: 'review', defaultView: 'report' };
      if (projection?.report?.status === 'confirmed') return { phase: 'replay', defaultView: isLegacy ? 'timeline' : 'ledger' };
      if (boards.length > 0) return { phase: 'between', defaultView: isLegacy ? 'timeline' : 'ledger' };
      return { phase: 'between', defaultView: 'timeline' };
    }

    function sourceUrl(text) {
      let href = String(text || '').replace(/[.,;:!?。，；！？）\]]+$/u, '');
      while (href.endsWith(')') && href.split(')').length > href.split('(').length) {
        href = href.slice(0, -1);
      }
      return href;
    }

    function sourceChip(source) {
      const raw = String(source || '').trim();
      if (!raw) return { label: '', href: '', title: '' };
      const urlMatch = /https?:\/\/[^\s<>，；、。）\]]+/iu.exec(raw);
      const href = urlMatch && URL.canParse(sourceUrl(urlMatch[0])) ? sourceUrl(urlMatch[0]) : '';
      const pmid = /(?:pubmed\.ncbi\.nlm\.nih\.gov\/|cauthor_id=|pmid:\s*)(\d{5,9})/iu.exec(raw);
      if (pmid) return { label: `PMID ${pmid[1]}`, href: href || `https://pubmed.ncbi.nlm.nih.gov/${pmid[1]}/`, title: raw };
      const pmc = /\b(PMC\d{5,9})\b/iu.exec(raw);
      if (pmc) return { label: pmc[1].toUpperCase(), href: href || `https://pmc.ncbi.nlm.nih.gov/articles/${pmc[1].toUpperCase()}/`, title: raw };
      const doi = /(?:doi\.org\/|doi:\s*)(10\.\d{4,9}\/[^\s,;，；]+)/iu.exec(raw);
      if (doi) return { label: `DOI ${doi[1].slice(0, 22)}${doi[1].length > 22 ? '…' : ''}`, href: href || `https://doi.org/${doi[1]}`, title: raw };
      const arxiv = /(?:arxiv\.org\/abs\/|arxiv:\s*)(\d{4}\.\d{4,5}(?:v\d+)?)/iu.exec(raw);
      if (arxiv) return { label: `arXiv ${arxiv[1]}`, href: href || `https://arxiv.org/abs/${arxiv[1]}`, title: raw };
      const nct = /\b(NCT\d{8})\b/iu.exec(raw);
      if (nct) return { label: nct[1].toUpperCase(), href: href || `https://clinicaltrials.gov/study/${nct[1].toUpperCase()}`, title: raw };
      const chembl = /\b(CHEMBL\d{2,10})\b/iu.exec(raw);
      if (chembl) return { label: chembl[1].toUpperCase(), href: href || `https://www.ebi.ac.uk/chembl/compound_report_card/${chembl[1].toUpperCase()}/`, title: raw };
      const ensg = /\b(ENSG\d{11})\b/iu.exec(raw);
      if (ensg) return { label: ensg[1].toUpperCase(), href: href || `https://platform.opentargets.org/target/${ensg[1].toUpperCase()}`, title: raw };
      const clinvar = /\b((?:VCV|RCV)\d{6,12}(?:\.\d+)?)\b/iu.exec(raw);
      if (clinvar) return { label: clinvar[1].toUpperCase(), href: href || `https://www.ncbi.nlm.nih.gov/clinvar/variation/${clinvar[1].toUpperCase()}/`, title: raw };
      const anchor = /\banchor:\s*([A-Za-z][A-Za-z0-9._-]{1,31})\b/iu.exec(raw);
      if (anchor) return { label: `[${anchor[1]}]`, href: '', title: raw };
      if (href) {
        try {
          const u = new URL(href);
          return { label: u.hostname.replace(/^www\./u, ''), href, title: raw };
        } catch {}
      }
      const clean = raw.length > 26 ? raw.slice(0, 24) + '…' : raw;
      return { label: clean, href: '', title: raw };
    }

    // Module-level focus store linking Left Chat cards <-> Right Sidebar targets.
    const focusState = {
      sessionId: '',
      view: '',
      round: null,
      turnKey: '',
      cruxId: '',
      checkId: '',
      origin: '',
      ts: 0,
    };
    const focusListeners = new Set();

    function publishFocus(patch) {
      Object.assign(focusState, patch, { ts: Date.now() });
      for (const listener of focusListeners) {
        try { listener({ ...focusState }); } catch {}
      }
    }

    function useFocusStore() {
      const [snap, setSnap] = React.useState(() => ({ ...focusState }));
      React.useEffect(() => {
        const onUpdate = (next) => setSnap(next);
        focusListeners.add(onUpdate);
        return () => focusListeners.delete(onUpdate);
      }, []);
      return snap;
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

    function dispatchSteerText(inputActions, text, onFeedback) {
      const cleanText = String(text || '').trim();
      const normWs = value => String(value || '').replace(/\s+/gu, ' ').trim();
      const targetNormLines = cleanText.split(/\r?\n/u).map(normWs).filter(Boolean);
      const hasTargetText = (value) => {
        if (targetNormLines.length === 0) return true;
        const valLines = String(value || '').split(/\r?\n/u).map(normWs);
        if (targetNormLines.length === 1) return valLines.some(l => l === targetNormLines[0]);
        for (let i = 0; i <= valLines.length - targetNormLines.length; i += 1) {
          let ok = true;
          for (let j = 0; j < targetNormLines.length; j += 1) {
            if (valLines[i + j] !== targetNormLines[j]) {
              ok = false;
              break;
            }
          }
          if (ok) return true;
        }
        return false;
      };
      const finish = (prefilled) => {
        copyText(cleanText, (copied) => {
          onFeedback?.({ prefilled: Boolean(prefilled), copied });
        });
      };
      // Prefer the session-bound composer. Never search the page if this session rejects insertion.
      if (inputActions && cleanText) {
        try {
          const span = inputActions.captureInsertion();
          const result = inputActions.insertText(cleanText, span);
          Promise.resolve(result).then(ok => finish(ok !== false), () => finish(false));
        } catch {
          finish(false);
        }
        return;
      }
      const isVisibleTarget = (el) => {
        if (!el || el.closest?.('.iprs-wb')) return false;
        const rect = el.getBoundingClientRect?.();
        return Boolean(rect && rect.width > 120 && rect.height > 20);
      };
      try {
        if (typeof document !== 'undefined' && cleanText) {
          const dshComposer = [...document.querySelectorAll('[data-composer-input]')].filter(isVisibleTarget);
          const textareas = [...document.querySelectorAll('textarea')].filter(el => !el.disabled && !el.readOnly && isVisibleTarget(el));
          const genericEditables = [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""], [role="textbox"][contenteditable]')].filter(isVisibleTarget);
          const ta = dshComposer.find(el => el.tagName === 'TEXTAREA') || (dshComposer.length === 0 ? textareas[0] : null);
          if (ta && !ta.disabled && !ta.readOnly) {
            const existing = String(ta.value || '').trim();
            if (hasTargetText(existing)) {
              ta.focus?.();
              finish(true);
              return;
            }
            const nextVal = existing ? `${existing}\n${cleanText}` : cleanText;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(ta, nextVal);
            else ta.value = nextVal;
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            ta.focus?.();
            finish(hasTargetText(ta.value));
            return;
          }
          const ce = dshComposer.find(el => el.isContentEditable || el.getAttribute?.('contenteditable') !== null) || genericEditables[0];
          if (ce) {
            const existing = String(ce.textContent || '').trim();
            if (hasTargetText(existing)) {
              ce.focus?.();
              finish(true);
              return;
            }
            const payload = existing ? `\n${cleanText}` : cleanText;
            ce.focus?.();
            try {
              const range = document.createRange();
              let lastText = null;
              if (existing && typeof document.createTreeWalker === 'function') {
                const walker = document.createTreeWalker(ce, typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4);
                let node = null;
                while ((node = walker.nextNode())) {
                  if (node.nodeValue !== null) lastText = node;
                }
              }
              if (lastText) {
                range.setStart(lastText, lastText.length);
                range.collapse(true);
              } else {
                range.selectNodeContents(ce);
                range.collapse(false);
              }
              const sel = window.getSelection?.();
              sel?.removeAllRanges?.();
              sel?.addRange?.(range);
              try { document.dispatchEvent?.(new Event('selectionchange')); } catch {}
            } catch {}
            const tryInsertText = (textToInsert) => {
              let execOk = false;
              try { execOk = Boolean(document.execCommand?.('insertText', false, textToInsert)); } catch {}
              if (!execOk) {
                try {
                  ce.dispatchEvent(new InputEvent('beforeinput', {
                    inputType: 'insertText',
                    data: textToInsert,
                    bubbles: true,
                    cancelable: true,
                  }));
                } catch {}
              }
              return execOk;
            };
            const tryPasteText = (textToPaste) => {
              try {
                if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
                  const dt = new DataTransfer();
                  dt.setData('text/plain', textToPaste);
                  return ce.dispatchEvent(new ClipboardEvent('paste', {
                    clipboardData: dt,
                    bubbles: true,
                    cancelable: true,
                  }));
                }
              } catch {}
              return false;
            };
            setTimeout(() => {
              tryInsertText(payload);
              // Rich-text editors (e.g. Lexical in DSH 0.3) commit DOM asynchronously after insertText.
              setTimeout(() => {
                let ok = hasTargetText(ce.textContent);
                if (!ok) tryPasteText(payload);
                setTimeout(() => {
                  ok = hasTargetText(ce.textContent);
                  finish(ok);
                }, 50);
              }, 60);
            }, 25);
            return;
          }
        }
      } catch {}
      finish(false);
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

    function splitMarkdownTableRow(line) {
      let trimmed = line.trim();
      if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
      if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
      return trimmed.split('|').map(cell => cell.trim());
    }

    function isMarkdownTableSeparator(line) {
      const cells = splitMarkdownTableRow(line);
      return cells.length >= 2 && cells.every(c => /^:?-{2,}:?$/u.test(c));
    }

    function FallbackMarkdown({ text }) {
      const blocks = String(text || '').split(/\n{2,}/u).map(b => b.trim()).filter(Boolean);
      return h(React.Fragment, null, blocks.map((block, idx) => {
        const lines = block.split('\n');
        const headingMatch = lines.length === 1 && /^(#{1,6})\s+(.+)$/u.exec(lines[0].trim());
        if (headingMatch) {
          const level = Math.min(headingMatch[1].length + 1, 5);
          return h(`h${level}`, { key: 'b' + idx, className: 'iprs-deep-h' }, renderInlineText(headingMatch[2].trim()));
        }
        if (lines.length === 1 && /^[-*_]{3,}$/u.test(lines[0].trim())) {
          return h('hr', { key: 'b' + idx });
        }
        if (lines.length >= 2 && lines[0].includes('|') && isMarkdownTableSeparator(lines[1])) {
          const headers = splitMarkdownTableRow(lines[0]);
          const bodyRows = lines.slice(2).filter(l => l.includes('|')).map(splitMarkdownTableRow);
          return h('div', { key: 'b' + idx, className: 'iprs-md-table-wrap' },
            h('table', { className: 'iprs-md-table' },
              h('thead', null, h('tr', null, headers.map((cell, ci) => h('th', { key: ci }, renderInlineText(cell))))),
              h('tbody', null, bodyRows.map((row, ri) =>
                h('tr', { key: ri }, headers.map((_, ci) => h('td', { key: ci }, renderInlineText(row[ci] || ''))))))));
        }
        if (lines.every(l => /^\s*[-*•]\s+/u.test(l))) {
          return h('ul', { key: 'b' + idx }, lines.map((l, li) =>
            h('li', { key: li }, renderInlineText(l.replace(/^\s*[-*•]\s+/u, '')))));
        }
        if (lines.every(l => /^\s*\d+[.)]\s+/u.test(l))) {
          return h('ol', { key: 'b' + idx }, lines.map((l, li) =>
            h('li', { key: li }, renderInlineText(l.replace(/^\s*\d+[.)]\s+/u, '')))));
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

    function useElapsedSeconds(active, startedAt) {
      const origin = typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt > 0 ? startedAt : 0;
      const [sec, setSec] = React.useState(() => (active && origin ? Math.max(0, Math.floor((Date.now() - origin) / 1000)) : 0));
      React.useEffect(() => {
        if (!active) return undefined;
        const start = origin || Date.now();
        setSec(Math.max(0, Math.floor((Date.now() - start) / 1000)));
        const timer = setInterval(() => {
          setSec(Math.max(0, Math.floor((Date.now() - start) / 1000)));
        }, 1000);
        return () => clearInterval(timer);
      }, [active, origin]);
      return sec;
    }

    function ElapsedBadge({ active, startedAt, format }) {
      const sec = useElapsedSeconds(active, startedAt);
      return format(sec);
    }

    function iconSvg(kind, size = 16) {
      if (kind === 'more') {
        return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('circle', { cx: 3.5, cy: 8, r: 1.2, fill: 'currentColor' }),
          h('circle', { cx: 8, cy: 8, r: 1.2, fill: 'currentColor' }),
          h('circle', { cx: 12.5, cy: 8, r: 1.2, fill: 'currentColor' }));
      }
      if (kind === 'check-circle') {
        return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('circle', { cx: 8, cy: 8, r: 6.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { d: 'M5.2 8.2l2 2 3.6-4.2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }));
      }
      if (kind === 'check') {
        return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('path', { d: 'M3.5 8.5l3 3 6-7', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }));
      }
      if (kind === 'warn') {
        return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('circle', { cx: 8, cy: 8, r: 6.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { d: 'M8 4.8v4.1 M8 11.1v.4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }));
      }
      if (kind === 'doc') {
        return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('path', { d: 'M4 1.5h5.5L13 5v9.5H4z M9 1.5V5.5h4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round' }));
      }
      if (kind === 'back') {
        return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('path', { d: 'M10 3.5L5.5 8 10 12.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }));
      }
      if (kind === 'chev-right') {
        return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('path', { d: 'M6 3.5L10.5 8 6 12.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }));
      }
      return null;
    }
