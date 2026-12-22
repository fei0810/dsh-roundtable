    function joinReportClauses(head, tail) {
      const hStr = String(head || '').trim();
      const tStr = String(tail || '').trim();
      if (!hStr) return tStr;
      if (!tStr) return hStr;
      if (/[？。！；：:,.;!?]$/u.test(hStr)) {
        return /[\u4e00-\u9fff]/u.test(hStr + tStr) ? `${hStr}${tStr}` : `${hStr} ${tStr}`;
      }
      return /[\u4e00-\u9fff]/u.test(hStr + tStr) ? `${hStr}：${tStr}` : `${hStr} ${tStr}`;
    }

    function synthesizeReportPreview(projection, ledger) {
      const isExplore = projection?.questionType !== 'execute';
      const cruxes = Array.isArray(ledger?.cruxes) ? ledger.cruxes : [];
      const active = cruxes.filter(c => c.status === 'open' || c.status === 'converging');
      const settled = cruxes.filter(c => c.status === 'settled');
      const evidenceById = new Map((ledger?.evidence || []).map(ev => [ev.id || ev.key, ev]));

      const refsForCrux = (c) => {
        const refs = (c.positions || [])
          .filter(p => p.speakerId !== 'user' && Number.isInteger(p.round))
          .map(p => `r${p.round}-${p.speakerId}`);
        for (const eid of c.evidence || []) {
          const ev = evidenceById.get(normalizeClientCheckId(eid));
          if (ev?.anchor) refs.push(ev.anchor);
        }
        return [...new Set([`crux:${c.id}`, ...refs])];
      };

      if (isExplore) {
        return {
          status: 'preview',
          questionType: 'explore',
          sections: {
            agreements: settled.map(c => ({
              text: joinReportClauses(c.question, c.resolution),
              refs: refsForCrux(c),
            })),
            mechanisms: active.map(c => ({
              text: `${c.question}${(c.positions || []).length ? `（${c.positions.map(p => `${p.text}`).slice(0, 2).join('；')}）` : ''}`,
              refs: refsForCrux(c),
            })),
            discriminators: active.filter(c => c.settleBy).map(c => ({
              text: c.settleBy,
              refs: refsForCrux(c),
            })),
            openQuestions: [
              ...(ledger?.blindSpots || []).map(b => ({ text: b.text, refs: [] })),
              ...active.map(c => ({ text: c.question, refs: [`crux:${c.id}`] })),
            ],
          },
        };
      }
      const latestBoard = projection?.boards?.at(-1);
      return {
        status: 'preview',
        questionType: 'execute',
        sections: {
          recommendation: settled.length > 0
            ? settled.map(c => ({ text: joinReportClauses(c.question, c.resolution), refs: refsForCrux(c) }))
            : (latestBoard?.synthesis ? [{ text: latestBoard.synthesis, refs: [] }] : []),
          actions: active.filter(c => c.settleBy).map(c => ({ text: c.settleBy, refs: refsForCrux(c) })),
          disagreements: active.map(c => ({ text: c.question, refs: refsForCrux(c) })),
        },
      };
    }

    function ReportView({
      inputActions,
      projection,
      ledger,
      accentMap,
      speakerNameById,
      onBackToLedger,
      onOpenSpeech,
      onJumpToCrux,
      onExportAction,
      onExportMarkdown,
      onExportWorksheet,
      worksheetExportLabel,
      onToast,
      t,
    }) {
      const [reportMode, setReportMode] = React.useState('deep');
      const [showPreview, setShowPreview] = React.useState(false);
      const saved = projection?.report;
      const report = saved || synthesizeReportPreview(projection, ledger);
      const previewHtml = React.useMemo(
        () => (showPreview ? combinedHtmlReport({ ...projection, report: saved || report }, t) : ''),
        [showPreview, projection, saved, report, t],
      );
      const isExplore = (report.questionType || projection?.questionType) !== 'execute';
      const sectionOrder = isExplore
        ? ['agreements', 'mechanisms', 'discriminators', 'openQuestions']
        : ['recommendation', 'actions', 'risks', 'conditions', 'agreements', 'disagreements', 'validation'];

      const rounds = Array.isArray(projection?.rounds) ? projection.rounds : [];
      const boards = Array.isArray(projection?.boards) ? projection.boards : [];
      const speechCount = rounds.reduce((n, r) => n + (r.statements || []).filter(s => s.status === 'ok').length, 0);
      const evidenceList = Array.isArray(ledger?.evidence) ? ledger.evidence : [];
      const coverage = resolveMetrics(projection).factCheckCoverage;
      const authors = resolveReportAuthors(projection, report, t);
      const suppressCoAuthors = resolveSuppressCoAuthors(projection, report);
      const isEnReport = t('reportLang') === 'en';
      const decision = saved && scenarioDecision({ ...projection, ledger }, saved, isEnReport);
      const deepMd = resolveDeepReportMarkdown(projection, report, authors, t);
      const cruxById = new Map((ledger?.cruxes || []).map(c => [c.id, c]));
      const checkByRef = new Map();
      for (const b of boards) {
        (b.factChecks || []).forEach((fc, idx) => {
          const anchor = `check-r${b.round}-${idx + 1}`;
          const entry = { ...fc, round: b.round, anchor };
          checkByRef.set(anchor, entry);
          const rawId = typeof fc.id === 'string' ? fc.id.trim() : '';
          if (rawId) checkByRef.set(rawId, entry);
          const nid = normalizeClientCheckId(rawId);
          if (nid) {
            checkByRef.set(nid, entry);
            checkByRef.set(`check:${nid}`, entry);
          }
        });
      }

      const renderRefChip = (ref, idx) => {
        const spMatch = /^r(\d+)-([a-z0-9_-]+)$/iu.exec(ref);
        if (spMatch) {
          const rNum = Number(spMatch[1]);
          const spId = spMatch[2];
          const spName = speakerNameById.get(spId) || spId;
          return h('button', {
            key: `ref-${idx}`,
            type: 'button',
            className: 'iprs-ref-chip',
            onClick: () => onOpenSpeech?.(rNum, spId),
          }, `${spName} · ${t('roundShort', { n: rNum })}`);
        }
        if (ref.startsWith('crux:')) {
          const cid = ref.slice(5);
          const crux = cruxById.get(cid);
          return h('button', {
            key: `ref-${idx}`,
            type: 'button',
            className: 'iprs-ref-chip',
            onClick: () => onJumpToCrux?.(cid),
          }, crux ? t('cruxBadge', { code: crux.code || '?' }) : cid);
        }
        const fc = checkByRef.get(ref) || checkByRef.get(normalizeClientCheckId(ref.replace(/^check:/u, '')));
        if (fc) {
          const chip = sourceChip(fc.source);
          const hasExtrap = hasEvidenceExtrapolationWarning(fc);
          const prefix = fc.status === 'verified' ? (hasExtrap ? '⚠ ' : '✓ ') : '';
          return h('button', {
            key: `ref-${idx}`,
            type: 'button',
            className: `iprs-ref-chip ${fc.status === 'verified' && !hasExtrap ? 'is-ok' : ''}`,
            onClick: () => onJumpToCrux?.('', normalizeClientCheckId(fc.id || '') || fc.anchor || ref),
          }, `${prefix}${chip.label || ref}`);
        }
        return h('span', { key: `ref-${idx}`, className: 'iprs-ref-chip' }, ref);
      };

      const requestEditItem = (sectionTitle, itemNum, text) => {
        const prompt = t('promptEditReportItem', { section: sectionTitle, n: itemNum, excerpt: text.slice(0, 48) });
        dispatchSteerText(inputActions, prompt, ({ prefilled, copied }) => {
          onToast?.(prefilled ? t('toastPrefilledEdit') : (copied ? t('toastCopiedEdit') : t('copyFailed')));
        });
      };

      return h('div', { className: 'iprs-report-view' },
        h('div', { className: `iprs-report-banner ${saved?.status === 'confirmed' ? 'is-confirmed' : 'is-draft'}` },
          saved?.status === 'confirmed'
            ? t('reportBannerConfirmed')
            : (saved?.status === 'draft' ? t('reportBannerDraft') : t('reportBannerPreview'))),
        report?.synthesisMode === 'deterministic_fallback' || report?.reusedDraft
          ? h('div', { className: 'iprs-report-banner is-draft' }, reportNotice(report, t))
          : null,

        h('div', { className: 'iprs-wb-body iprs-report-body' },
          h('header', { className: 'iprs-report-head' },
            h('div', { className: 'iprs-report-kicker-row' },
              h('div', { className: 'iprs-report-kicker' },
                `${t(isExplore ? 'reportInsight' : 'reportAction')} · ${t(!saved ? 'reportPreview' : saved.status === 'confirmed' ? 'reportConfirmed' : 'reportDraft')}`),
              h('div', { className: 'iprs-seg', role: 'group' },
                h('button', {
                  type: 'button',
                  className: 'iprs-seg-btn',
                  'aria-pressed': String(reportMode === 'deep'),
                  onClick: () => setReportMode('deep'),
                }, t('reportModeDeep')),
                h('button', {
                  type: 'button',
                  className: 'iprs-seg-btn',
                  'aria-pressed': String(reportMode === 'brief'),
                  onClick: () => setReportMode('brief'),
                }, t('reportModeBrief')))),
            h('h1', { className: 'iprs-serif-h1' }, projection?.topic || t('tabTitle')),
            h('div', { className: 'iprs-report-sub' },
              t('reportMetaLine', { rounds: rounds.length, speeches: speechCount, verified: coverage.verifiedClaims, total: coverage.totalClaims, locatable: coverage.locatableVerified, sources: coverage.uniqueSources }))),

          decision ? h('section', { className: 'iprs-report-sec' },
            h('div', { className: 'iprs-sec-label' }, decision.title),
            h('div', { className: 'iprs-audit-scope-note' }, decision.text)) : null,
          suppressCoAuthors
            ? h('section', { className: 'iprs-authors-card' },
                h('div', { className: 'iprs-sec-label' }, t('reportAuditScopeTitle')),
                h('div', { className: 'iprs-audit-scope-note' }, t('reportAuditScopeDisclaimer')))
            : (authors.length > 0
              ? h('section', { className: 'iprs-authors-card' },
                  h('div', { className: 'iprs-sec-label' }, t('reportAuthorsTitle')),
                  h('div', { className: 'iprs-authors-grid' },
                    authors.map((a, aIdx) => {
                      const acc = seatAccentFor(accentMap, a.id, aIdx);
                      return h('div', { key: `auth-${a.id}-${aIdx}`, className: 'iprs-author-chip', style: { '--iprs-accent': acc } },
                        h('span', { className: 'iprs-mini-badge' }, a.kind === 'user' ? t('youLabel') : monogramOf(a.name)),
                        h('div', { className: 'iprs-author-meta' },
                          h('div', { className: 'iprs-author-name' },
                            h('b', null, a.name),
                            a.model ? h('span', { className: 'iprs-model-txt' }, shortModelName(a.model)) : null),
                          a.role ? h('div', { className: 'iprs-author-role' }, a.role) : null));
                    })))
              : null),

          reportMode === 'deep' && deepMd
            ? h('section', { className: 'iprs-report-sec iprs-deep-wrap' },
                h('div', { className: 'iprs-sec-label' }, t('reportDeepHeading')),
                h('div', { className: 'iprs-deep-md' },
                  h(RichBody, { text: deepMd, t })))
            : null,

          reportMode === 'deep' && sectionOrder.some(k => Array.isArray(report.sections?.[k]) && report.sections[k].length > 0)
            ? h('div', { className: 'iprs-report-divider-label' }, t('reportKeyPointsHeading'))
            : null,

          sectionOrder.map((secKey) => {
            const items = report.sections?.[secKey];
            if (!Array.isArray(items) || items.length === 0) return null;
            const secTitle = t(`reportSection.${secKey}`);
            return h('section', { key: secKey, className: 'iprs-report-sec' },
              h('div', { className: 'iprs-sec-label' }, secTitle),
              h('div', { className: 'iprs-report-items' },
                items.map((item, idx) => h('div', { key: `${secKey}-${idx}`, className: 'iprs-report-item' },
                  h('div', { className: 'iprs-report-num' }, String(idx + 1).padStart(2, '0')),
                  h('div', { className: 'iprs-report-item-main' },
                    item.revised ? h('small', null, revisionLabel(item,isEnReport)) : null,
                    h('div', { className: 'iprs-report-item-text' }, item.text),
                    h('div', { className: 'iprs-report-item-foot' },
                      h('div', { className: 'iprs-report-refs' },
                        (item.refs || []).map((r, rIdx) => renderRefChip(r, rIdx))),
                      report.status !== 'confirmed'
                        ? h('button', {
                            type: 'button',
                            className: 'iprs-edit-item-btn',
                            onClick: () => requestEditItem(secTitle, idx + 1, item.text),
                          }, t('editItemShort'))
                        : null))))));
          }),

          reportMode === 'deep' && (evidenceList.length > 0 || authors.some(a => a.kind === 'panelist' && a.dossier))
            ? h('section', { className: 'iprs-report-sec iprs-bib-sec' },
                h('div', { className: 'iprs-sec-label' }, t('reportSourcesHeading')),
                evidenceList.length > 0
                  ? h('div', { className: 'iprs-bib-list' },
                      evidenceList.map((ev, evIdx) => {
                        const chip = sourceChip(ev.source);
                        const hasExtrap = hasEvidenceExtrapolationWarning(ev);
                        const qual = formatEvidenceQualification(ev, isEnReport);
                        return h('div', { key: ev.key || `bib-${evIdx}`, className: 'iprs-bib-row' },
                          h('span', { className: 'iprs-bib-idx' }, `[S${evIdx + 1}]`),
                          h('div', { className: 'iprs-bib-main' },
                            h('div', { className: 'iprs-bib-head' },
                              h('span', { className: 'iprs-tag', 'data-tone': hasExtrap && ev.status === 'verified' ? 'warn' : factToneOf(ev.status) }, evidenceLabel(ev, isEnReport)),
                              qual ? h('span', { className: 'iprs-tag', 'data-tone': hasExtrap ? 'warn' : 'muted' }, qual) : null,
                              h('span', { className: 'iprs-bib-claim' }, ev.claim)),
                            ev.note ? h('div', { className: 'iprs-bib-note' }, ev.note) : null,
                            ev.source
                              ? (chip.href
                                  ? h('a', { className: 'iprs-fact-src iprs-bib-link', href: chip.href, target: '_blank', rel: 'noopener noreferrer' }, ev.source)
                                  : h('div', { className: 'iprs-bib-note' }, ev.source))
                              : null));
                      }))
                  : null,
                authors.some(a => a.kind === 'panelist' && a.dossier)
                  ? h('details', { className: 'iprs-ledger-meta-details' },
                      h('summary', null, t(suppressCoAuthors ? 'reportAuditDossierHeading' : 'reportDossierBibHeading')),
                      h('div', { className: 'iprs-ledger' },
                        authors.filter(a => a.kind === 'panelist' && a.dossier).map((a, dIdx) =>
                          h('div', { key: `dos-${a.id}-${dIdx}`, className: 'iprs-ledger-row' },
                            h('div', { className: 'iprs-tldr-name' }, a.name),
                            h('div', { className: 'iprs-roster-dossier-body' }, a.dossier)))))
                  : null)
            : null,

          saved?.status === 'draft'
            ? h('div', { className: 'iprs-report-confirm-bar' },
                retryWriterControl(saved, inputActions, onToast, t),
                h('button', {
                  type: 'button',
                  className: 'iprs-foot-btn is-primary',
                  onClick: () => {
                    dispatchSteerText(inputActions, confirmPrompt(saved, t), ({ prefilled, copied }) => {
                      onToast?.(prefilled ? t('toastPrefilledConfirm') : (copied ? t('toastCopiedConfirm') : t('copyFailed')));
                    });
                  },
                }, t('confirmReportAction')),
                h('button', {
                  type: 'button',
                  className: 'iprs-foot-btn',
                  'aria-pressed': String(showPreview),
                  onClick: () => setShowPreview(v => !v),
                }, t(showPreview ? 'reportPreviewCloseBtn' : 'reportPreviewHtmlBtn')),
                h('button', {
                  type: 'button',
                  className: 'iprs-foot-btn',
                  onClick: () => onExportAction?.(),
                }, t('reportCombinedDownload')),
                onExportMarkdown
                  ? h('button', {
                      type: 'button',
                      className: 'iprs-foot-btn',
                      onClick: () => onExportMarkdown(),
                    }, t('reportCombinedMdDownload'))
                  : null)
            : h('div', { className: 'iprs-report-confirm-bar' },
                h('button', {
                  type: 'button',
                  className: 'iprs-foot-btn',
                  'aria-pressed': String(showPreview),
                  onClick: () => setShowPreview(v => !v),
                }, t(showPreview ? 'reportPreviewCloseBtn' : 'reportPreviewHtmlBtn')),
                onExportAction
                  ? h('button', {
                      type: 'button',
                      className: 'iprs-foot-btn',
                      onClick: () => onExportAction(),
                    }, t('reportCombinedDownload'))
                  : null,
                onExportMarkdown
                  ? h('button', {
                      type: 'button',
                      className: 'iprs-foot-btn',
                      onClick: () => onExportMarkdown(),
                    }, t('reportCombinedMdDownload'))
                  : null,
                !saved && onExportWorksheet
                  ? h('button', {
                      type: 'button',
                      className: 'iprs-foot-btn',
                      onClick: () => onExportWorksheet(),
                    }, worksheetExportLabel || t('exportWorksheetShort'))
                  : null),

          showPreview && previewHtml
            ? h('div', { className: 'iprs-preview-wrap' },
                h('iframe', {
                  className: 'iprs-preview-frame',
                  sandbox: '',
                  referrerPolicy: 'no-referrer',
                  title: t('reportPreviewTitle'),
                  srcDoc: previewHtml,
                }))
            : null));
    }
