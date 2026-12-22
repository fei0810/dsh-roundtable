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

    function buildBibliographyModel(projection) {
      const ledger = ensureClientLedger(projection);
      const items = Array.isArray(ledger?.evidence) ? ledger.evidence : [];
      const tagMap = new Map();
      const byRef = new Map();
      items.forEach((ev, idx) => {
        const tag = `[S${idx + 1}]`;
        const domId = `bib-s${idx + 1}`;
        const entry = { ev, index: idx + 1, tag, domId };
        if (ev.id) {
          const nid = normalizeClientCheckId(ev.id);
          if (nid) {
            tagMap.set(nid, tag);
            tagMap.set(`check:${nid}`, tag);
            byRef.set(nid, entry);
            byRef.set(`check:${nid}`, entry);
          }
          tagMap.set(ev.id, tag);
          byRef.set(ev.id, entry);
        }
        if (ev.key) {
          const nk = normalizeClientCheckId(ev.key);
          if (nk) {
            tagMap.set(nk, tag);
            byRef.set(nk, entry);
          }
          tagMap.set(ev.key, tag);
          byRef.set(ev.key, entry);
        }
        if (ev.anchor) {
          tagMap.set(ev.anchor, tag);
          byRef.set(ev.anchor, entry);
        }
        for (const hStep of ev.history || []) {
          if (hStep?.anchor) {
            tagMap.set(hStep.anchor, tag);
            byRef.set(hStep.anchor, entry);
          }
        }
      });
      return { ledger, items, tagMap, byRef };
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
            const heading = lines.length === 1 && /^(#{1,6})\s+(.+)$/u.exec(lines[0]);
            if (heading) {
              const lvl = Math.min(heading[1].length + 1, 5);
              return `<h${lvl}>${reportInline(heading[2])}</h${lvl}>`;
            }
            if (lines.length === 1 && /^[-*_]{3,}$/u.test(lines[0].trim())) {
              return '<hr>';
            }
            if (lines.length >= 2 && lines[0].includes('|') && isMarkdownTableSeparator(lines[1])) {
              const headers = splitMarkdownTableRow(lines[0]);
              const bodyRows = lines.slice(2).filter(l => l.includes('|')).map(splitMarkdownTableRow);
              return `<div class="table-wrap"><table><thead><tr>${headers.map(hCell => `<th>${reportInline(hCell)}</th>`).join('')}</tr></thead><tbody>${bodyRows.map(row => `<tr>${headers.map((_, ci) => `<td>${reportInline(row[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
            }
            if (lines.every(line => /^\s*>\s?/u.test(line))) {
              return `<blockquote>${lines.map(l => reportInline(l.replace(/^\s*>\s?/u, ''))).join('<br>')}</blockquote>`;
            }
            for (const [pattern, tag] of [[/^\s*[-*+]\s+/u, 'ul'], [/^\s*\d+[.)]\s+/u, 'ol']]) {
              if (lines.every(line => pattern.test(line))) {
                return `<${tag}>${lines.map(line => `<li>${reportInline(line.replace(pattern, ''))}</li>`).join('')}</${tag}>`;
              }
            }
            return `<p>${lines.map(reportInline).join('<br>')}</p>`;
          }).join('');
        }).join('');
    }

    function reportGraphSvg(board, t, idPrefix = '') {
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
      const markerBase = `${idPrefix}arrow-${board.round}`;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height + 42}" width="${layout.width}" height="${layout.height + 42}" role="img" aria-label="${reportEscape(t('knowledgeGraph'))}" font-family="system-ui, sans-serif" font-size="14">
        <defs>${Object.entries(colors).map(([kind, color]) => `<marker id="${markerBase}-${kind}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="${color}"/></marker>`).join('')}</defs>
        <rect width="100%" height="100%" fill="white"/>
        ${edges.map((edge, i) => paths[i] ? `<path d="${paths[i].d}" fill="none" stroke="${colors[edge.kind] || 'slategray'}" stroke-width="2"${edge.kind === 'clashes' ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#${markerBase}-${Object.hasOwn(colors, edge.kind) ? edge.kind : 'derives'})"><title>${reportEscape(edge.label || t(`edgeKind.${edge.kind}`))}</title></path>` : '').join('')}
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
        h3{margin-top:1.35rem} .table-wrap{overflow-x:auto;margin:.9rem 0} table{border-collapse:collapse;width:100%;font-size:.93rem}
        th,td{border:1px solid gainsboro;padding:.45rem .65rem;text-align:left;vertical-align:top} th{background:whitesmoke;font-weight:600}
        .authors{display:grid;grid-template-columns:repeat(auto-fit,minmax(13.5rem,1fr));gap:.65rem;margin:1rem 0}
        .author-card{padding:.65rem .8rem;border:1px solid gainsboro;border-radius:8px;background:snow}
        .author-card h4{margin:0 0 .2rem;font-size:.98rem} .author-card small{display:block;margin-bottom:.3rem}
        hr{border:0;border-top:1px solid gainsboro;margin:1.5rem 0}
        p,ul,ol{margin:.65rem 0 1rem} nav,article,aside,details,.round{padding:.75rem 1rem;border:1px solid gainsboro;border-radius:8px;margin:1rem 0}
        blockquote{white-space:pre-wrap;margin:.5rem 0;padding-inline-start:.75rem;border-inline-start:2px solid gainsboro}
        small{color:dimgray} a{color:darkblue;text-underline-offset:.18em} summary{cursor:pointer;font-weight:600}
        svg{display:block;max-width:100%;height:auto} pre{white-space:pre-wrap;background:whitesmoke;padding:.65rem}
        nav a{display:inline-block;margin-inline-end:1rem} .meta{color:dimgray} :target{outline:2px solid darkblue;outline-offset:.25rem}
        .appendix-fold{margin-top:2rem;border:1px solid gainsboro;border-radius:10px;padding:.75rem 1rem} .appendix-fold>summary{font-size:1.1rem}
        @media print{body{padding:0} h2,h3,h4,summary{break-after:avoid} svg{break-inside:avoid}}
        </style><main><h1>${reportEscape(title)}</h1>${content}</main></html>`;
    }

    function archiveReport(projection, t) {
      const { topic, rounds, boards } = projection;
      const metrics = resolveMetrics(projection);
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
        ${reportMarkdown(s.stance)}${s.dossier ? `<details><summary>${reportEscape(t('speakerDossier'))}</summary>${reportMarkdown(s.dossier)}</details>` : ''}${reportLink(t('round', { n: s.round }), `#r${s.round}-${s.id}`)}</article>`).join('');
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
          ${reportContribution(context.userInput) ? `<aside><strong>${reportEscape(t('reportUserInput'))}</strong><blockquote>${reportEscape(reportContribution(context.userInput))}</blockquote></aside>` : ''}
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
      }).join('') + (reportContribution(projection.report?.userInput) ? `<aside><strong>${reportEscape(t('reportClosingInput'))}</strong><blockquote>${reportEscape(reportContribution(projection.report.userInput))}</blockquote></aside>` : '');
      const graphs = heading('knowledgeGraph', 'graph') + (latest ? [latest, ...boards.slice(0, -1)].map(board => {
        const svg = reportGraphSvg(board, t);
        const byId = new Map((board.graphNodes || []).map(node => [node.id, node]));
        return `<details id="graph-r${board.round}"${board === latest ? ' open' : ''}><summary>${reportEscape(t('round', { n: board.round }))}${board === latest ? ' · ' + reportEscape(t('reportLatestGraph')) : ''}</summary>
          ${svg || `<pre>${reportEscape(board.graph)}</pre>`}
          ${[...byId.values()].map(node => `<p><strong>${reportEscape(node.label)}</strong> ${reportEscape(node.detail)}</p>`).join('')}
          ${(board.graphEdges || []).map(edge => `<p>${reportEscape(byId.get(edge.from)?.label || edge.from)} → ${reportEscape(byId.get(edge.to)?.label || edge.to)} · ${reportEscape(t(`edgeKind.${edge.kind}`))} ${reportEscape(edge.label)}</p>`).join('')}</details>`;
      }).join('') : `<p>${reportEscape(t('reportUnavailable'))}</p>`);
      const ledger = new Map();
      for (const b of boards) {
        (b.factChecks || []).forEach((fc, i) => {
          const nid = normalizeClientCheckId(fc.id || '');
          const normClaim = String(fc.claim || '').trim().toLowerCase().replace(/\s+/gu, ' ');
          const key = nid ? `id:${nid}` : `claim:${normClaim}`;
          if (!ledger.has(key)) ledger.set(key, { nid, revisions: [] });
          ledger.get(key).revisions.push({ ...fc, round: b.round, anchor: `check-r${b.round}-${i + 1}` });
        });
      }
      const checks = heading('factChecksTitle', 'checks') + ([...ledger.values()].map(({ nid, revisions }) => {
        const last = revisions.at(-1);
        const articleAttr = nid ? ` id="check-${reportEscape(nid)}"` : '';
        const lastQual = formatEvidenceQualification(last, t('reportLang') === 'en');
        return `<article${articleAttr}><h3>${reportEscape(last.claim)}</h3><p><strong>${reportEscape(t(`fact.${last.status}`))}</strong>${lastQual ? ` · <span>${reportEscape(lastQual)}</span>` : ''}
          · ${reportLink(t('round', { n: last.round }), '#' + last.anchor)}</p>
          ${revisions.map((fc) => {
            const fcQual = formatEvidenceQualification(fc, t('reportLang') === 'en');
            return `<section id="${fc.anchor}"><h4>${reportEscape(t('round', { n: fc.round }))} · ${reportEscape(t(`fact.${fc.status}`))}${fcQual ? ` · ${reportEscape(fcQual)}` : ''}</h4>
            ${reportMarkdown(fc.claim)}${reportMarkdown(fc.note)}${reportMarkdown(fc.source)}</section>`;
          }).join('')}</article>`;
      }).join('') || `<p>${reportEscape(t('reportUnavailable'))}</p>`);
      const metricRows = [
        [t('metricClashRate'), formatMetricRate(metrics.clashRate, 'clashedStatements', 'eligibleStatements', t)],
        [t('metricUserParticipation'), formatMetricRate(metrics.userParticipationRate, 'roundsWithUserInput', 'totalRounds', t)],
        [t('metricUserResponse'), formatMetricRate(metrics.userResponseRate, 'respondedRounds', 'roundsWithUserInput', t)],
        [t('metricBoardRetry'), formatMetricRate(metrics.boardRetryRate, 'failures', 'calls', t)],
        [t('metricGuestFallback'), formatMetricRate(metrics.guestFallbackRate, 'fallbackStatements', 'totalStatements', t)],
        [t('metricRoundDuration'), formatDurationMs(metrics.roundTiming?.avgRoundDurationMs) || t('metricNa')],
        [t('metricVerifiedShare'), formatMetricRate({ ...metrics?.factCheckCoverage, rate: metrics?.factCheckCoverage?.verifiedRate }, 'verifiedClaims', 'totalClaims', t)],
        [t('metricUniqueSources'), String(metrics?.factCheckCoverage?.uniqueSources ?? 0)],
        [t('metricFactCoverage'), formatMetricRate({ ...metrics.factCheckCoverage, rate: metrics.factCheckCoverage?.locatableRate ?? null }, 'locatableVerified', 'verifiedClaims', t)],
        [t('metricSearchGrounded'), formatMetricRate({ ...metrics.factCheckCoverage, rate: metrics.factCheckCoverage?.searchGroundedRate ?? null }, 'searchGroundedVerified', 'verifiedClaims', t)],
        [t('metricGoalInterrupt'), formatMetricRate(metrics.goalInterruptionRate, 'goalsInterrupted', 'goalsCreated', t)],
      ];
      const metricsBox = `<details id="metrics"><summary>${reportEscape(t('metricsTitle'))}</summary><ul>${metricRows.map(([k, v]) => `<li><strong>${reportEscape(k)}</strong>: ${reportEscape(v)}</li>`).join('')}</ul></details>`;
      const overviewType = projection.questionType ? ` · ${t(`questionType.${projection.questionType}`)}` : '';
      const overview = heading('reportOverview', 'overview') +
        `<p class="meta">${reportEscape(t('reportCount', {
          rounds: rounds.length,
          speeches: rounds.reduce((n, r) => n + r.statements.filter(s => s.status === 'ok').length, 0),
        }) + overviewType)}</p>` + (latest ? reportMarkdown(latest.synthesis) + reportMarkdown(latest.coreContradiction) : '') + metricsBox;
      const cruxLedger = ensureClientLedger(projection);
      const cruxSection = cruxLedger.cruxes?.length > 0
        ? `<h2 id="cruxes">${reportEscape(t('ledgerStillDebating'))} / ${reportEscape(t('ledgerSettled'))}</h2>` + cruxLedger.cruxes.map(c =>
            `<article id="crux-${reportEscape(c.id)}"><h3>${reportEscape(t('cruxBadge', { code: c.code || '?' }))} · ${reportEscape(c.question)}</h3>
              <p class="meta">${reportEscape(t(`cruxStatus.${c.status === 'converging' ? 'converging' : (c.status === 'settled' ? 'settled' : 'open')}`))} · ${reportEscape(t('roundShort', { n: c.firstRound }))}</p>
              ${c.resolution ? reportMarkdown(c.resolution) : ''}${c.settleBy ? `<p><strong>${reportEscape(t('howToSettle'))}:</strong> ${reportEscape(c.settleBy)}</p>` : ''}</article>`).join('')
        : '';
      return reportDocument(`${topic} · ${t('reportArchive')}`, nav + overview + cruxSection + panel + stanceHistory + speeches + graphs + checks, t);
    }

    function resolveReportAuthors(projection, report, t) {
      if (Array.isArray(report?.authors) && report.authors.length > 0) {
        return report.authors.flatMap(author => {
          if (author.kind !== 'user') return [author];
          const dossier = reportContributorNotes(projection?.rounds, report.userInput);
          return dossier ? [{ ...author, dossier }] : [];
        });
      }
      const rounds = Array.isArray(projection?.rounds) ? projection.rounds : [];
      const seats = new Map();
      if (Array.isArray(projection?.roster) && projection.roster.length > 0) {
        for (const r of projection.roster) {
          seats.set(r.id, {
            id: r.id,
            name: r.name,
            role: r.introduction || r.stance || t('reportAuthorPanelRole'),
            model: r.actualModel || r.assignedRoute || '',
            dossier: r.dossier || '',
            kind: 'panelist',
          });
        }
      } else {
        for (const r of rounds) {
          for (const st of r.panel || r.statements || []) {
            if (!st?.id) continue;
            const prev = seats.get(st.id);
            seats.set(st.id, {
              id: st.id,
              name: st.name || prev?.name || st.id,
              role: st.introduction || st.stance || prev?.role || t('reportAuthorPanelRole'),
              model: st.model || prev?.model || '',
              dossier: st.dossier || prev?.dossier || '',
              kind: 'panelist',
            });
          }
        }
      }
      const list = [...seats.values()];
      const userNotes = reportContributorNotes(rounds, report?.userInput);
      if (userNotes) {
        list.push({
          id: 'user',
          name: t('youLabel'),
          role: t('reportAuthorUserRole'),
          model: '',
          dossier: userNotes,
          kind: 'user',
        });
      }
      return list;
    }

    function resolveDeepReportMarkdown(projection, report, authors, t) {
      if (typeof report?.deepMarkdown === 'string' && report.deepMarkdown.trim() !== '') {
        return report.deepMarkdown.trim();
      }
      const isEn = t('reportLang') === 'en';
      const rounds = Array.isArray(projection?.rounds) ? projection.rounds : [];
      const boards = Array.isArray(projection?.boards) ? projection.boards : [];
      const ledger = ensureClientLedger(projection);
      const cruxes = Array.isArray(ledger?.cruxes) ? ledger.cruxes : [];
      const evidence = Array.isArray(ledger?.evidence) ? ledger.evidence : [];
      const latestBoard = boards.at(-1);
      const isExplore = (report?.questionType || projection?.questionType) !== 'execute';
      const speakerNameById = new Map(authors.map(a => [a.id, a.name]));
      const tagMap = new Map();
      evidence.forEach((ev, idx) => {
        const tag = `[S${idx + 1}]`;
        if (ev.id) tagMap.set(normalizeClientCheckId(ev.id), tag);
        if (ev.key) tagMap.set(normalizeClientCheckId(ev.key), tag);
        if (ev.anchor) tagMap.set(ev.anchor, tag);
      });
      const citeLabel = (ref) => {
        const sp = /^r(\d+)-([a-z0-9_-]+)$/iu.exec(ref || '');
        if (sp) return `${speakerNameById.get(sp[2]) || sp[2]} · ${t('roundShort', { n: Number(sp[1]) })}`;
        const nk = normalizeClientCheckId(String(ref || '').replace(/^check:/u, ''));
        return tagMap.get(ref) || tagMap.get(nk) || '';
      };

      const out = [];
      out.push(isEn ? '## 1. Executive Synthesis' : '## 一、核心结论与总体判断', '');
      const leadItems = isExplore ? report?.sections?.agreements : report?.sections?.recommendation;
      if (Array.isArray(leadItems) && leadItems.length > 0) {
        leadItems.forEach((item) => {
          const tags = (item.refs || []).map(citeLabel).filter(Boolean);
          out.push(`- ${item.text}${tags.length ? `（${tags.join('，')}）` : ''}`);
        });
        out.push('');
      }
      if (latestBoard?.synthesis) out.push(latestBoard.synthesis, '');
      if (latestBoard?.coreContradiction) {
        out.push(`**${t('coreContradiction')}**：${latestBoard.coreContradiction}`, '');
      }

      if (cruxes.length > 0) {
        out.push(isEn ? '## 2. Focus-by-Focus Analysis' : '## 二、核心焦点深度研判', '');
        cruxes.filter(c => c.status !== 'dropped').forEach((c, idx) => {
          out.push(`### ${idx + 1}. ${c.question}`, '');
          for (const pos of c.positions || []) {
            const who = speakerNameById.get(pos.speakerId) || (pos.speakerId === 'user' ? t('youLabel') : pos.speakerId);
            out.push(`- **${who}**${pos.round ? `（${t('roundShort', { n: pos.round })}）` : ''}：${pos.text}`);
          }
          if (c.resolution) out.push('', `**${t('cruxStatus.settled')}**：${c.resolution}`);
          if (c.settleBy) out.push('', `**${t('howToSettle')}**：${c.settleBy}`);
          out.push('');
        });
      } else if (rounds.length > 0) {
        out.push(isEn ? '## 2. Argument Synthesis Across Rounds' : '## 二、各方核心论证梳理', '');
        for (const r of rounds) {
          out.push(`### ${t('round', { n: r.round })}：${r.question}`, '');
          for (const st of (r.statements || []).filter(s => s.status === 'ok')) {
            out.push(`- **${st.name}**：${st.tldr || st.body.split(/\n{2,}/u)[0] || ''}`);
          }
          out.push('');
        }
      }

      if (cruxes.length > 0) {
        out.push(
          isEn ? '## 3. Comparative Evidence Matrix' : '## 三、观点、依据与验证条件对比',
          '',
          isEn ? '| Focus | Positions | Verified sources | Verification |' : '| 核心焦点 | 主要立场 | 核实依据 | 检验条件与结论 |',
          '| --- | --- | --- | --- |',
        );
        for (const c of cruxes.filter(x => x.status !== 'dropped').slice(0, 8)) {
          const posText = (c.positions || []).slice(0, 3).map(p => `${speakerNameById.get(p.speakerId) || p.speakerId}: ${p.text}`).join('；') || '—';
          const evText = (c.evidence || []).map(eid => citeLabel(eid) || eid).filter(Boolean).join('、') || (isEn ? 'Pending' : '待补充');
          const verText = c.resolution || c.settleBy || '—';
          const clean = s => String(s || '').replace(/\|/gu, '｜').replace(/\s+/gu, ' ').trim();
          out.push(`| ${clean(c.question)} | ${clean(posText)} | ${clean(evText)} | ${clean(verText)} |`);
        }
        out.push('');
      }
      return out.join('\n').trim();
    }

    function combinedHtmlReport(projection, t) {
      const rounds = Array.isArray(projection?.rounds) ? projection.rounds : [];
      const boards = Array.isArray(projection?.boards) ? projection.boards : [];
      const report = projection?.report || null;
      const topic = projection?.topic || t('tabTitle');
      const isEn = t('reportLang') === 'en';
      const isExplore = ((report?.questionType || projection?.questionType) !== 'execute');
      const bib = buildBibliographyModel(projection);
      const ledger = bib.ledger;
      const metrics = resolveMetrics(projection);
      const boardFor = new Map(boards.map(b => [b.round, b]));
      const latest = boards.at(-1);
      const usedIds = new Set();
      const claimId = (raw) => {
        const clean = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '-');
        if (!clean || usedIds.has(clean)) return '';
        usedIds.add(clean);
        return clean;
      };
      const idAttr = (raw) => {
        const id = claimId(raw);
        return id ? ` id="${reportEscape(id)}"` : '';
      };

      const sectionOrder = isExplore
        ? ['agreements', 'mechanisms', 'discriminators', 'openQuestions']
        : ['recommendation', 'actions', 'risks', 'conditions', 'agreements', 'disagreements', 'validation'];
      const authors = resolveReportAuthors(projection, report, t);
      const suppressCoAuthors = resolveSuppressCoAuthors(projection, report);
      const deepMd = report ? resolveDeepReportMarkdown(projection, report, authors, t) : '';
      const decision = report ? scenarioDecision(projection, report, isEn) : null;

      let topGraphSvg = '';
      if (latest?.graphNodes?.length) {
        const filterIds = Array.isArray(report?.graphNodeIds) ? report.graphNodeIds : [];
        const picked = filterIds.length > 0
          ? latest.graphNodes.filter(n => filterIds.includes(n.id))
          : [];
        const gNodes = picked.length >= 2 ? picked : latest.graphNodes;
        const gNodeIds = new Set(gNodes.map(n => n.id));
        const gEdges = (latest.graphEdges || []).filter(e => gNodeIds.has(e.from) && gNodeIds.has(e.to));
        topGraphSvg = reportGraphSvg({ ...latest, graphNodes: gNodes, graphEdges: gEdges }, t, 'top-');
      }

      const topParts = [];
      const navEntries = [];
      if (report) {
        const status = t(report.status === 'confirmed' ? 'reportConfirmed' : 'reportDraft');
        const fallbackNote = report.synthesisMode === 'deterministic_fallback'
          ? `<p class="meta">${reportEscape(reportNotice(report, t))}</p>`
          : '';
        topParts.push(`<p class="meta">${reportEscape(status)} · ${reportEscape(t('round', { n: report.round || rounds.length || 1 }))} · ${reportEscape(t('reportMetaLine', {
          rounds: rounds.length,
          speeches: rounds.reduce((n, r) => n + (r.statements || []).filter(s => s.status === 'ok').length, 0),
          verified: metrics.factCheckCoverage.verifiedClaims,
          total: metrics.factCheckCoverage.totalClaims,
          locatable: metrics.factCheckCoverage.locatableVerified,
          sources: metrics.factCheckCoverage.uniqueSources,
        }))}</p>${fallbackNote}`);
      }
      if (decision) {
        topParts.push(`<section><h2>${reportEscape(decision.title)}</h2>${reportMarkdown(decision.text)}</section>`);
      }
      if (suppressCoAuthors) {
        const secId = claimId('audit-scope');
        if (secId) navEntries.push([t('reportAuditScopeTitle'), `#${secId}`]);
        topParts.push(`<section${secId ? ` id="${secId}"` : ''}><h2>${reportEscape(t('reportAuditScopeTitle'))}</h2><p class="meta">${reportEscape(t('reportAuditScopeDisclaimer'))}</p>${authors.length > 0 ? `<ul>${authors.map(a => `<li><strong>${reportEscape(a.name)}</strong>${a.role ? ` — ${reportEscape(String(a.role).replace(/[。.]+$/u, ''))}` : ''}${a.model ? ` <small>(${reportEscape(shortModelName(a.model))})</small>` : ''}</li>`).join('')}</ul>` : ''}</section>`);
      } else if (authors.length > 0) {
        const secId = claimId('authors');
        if (secId) navEntries.push([t('reportAuthorsTitle'), `#${secId}`]);
        topParts.push(`<section${secId ? ` id="${secId}"` : ''}><h2>${reportEscape(t('reportAuthorsTitle'))}</h2><div class="authors">${authors.map((a) => {
          const cleanRole = String(a.role || '').replace(/[。.]+$/u, '');
          const metaLine = [cleanRole, a.model ? shortModelName(a.model) : ''].filter(Boolean).join(' · ');
          return `<article class="author-card"><h4>${reportEscape(a.name)}</h4>${metaLine ? `<small>${reportEscape(metaLine)}</small>` : ''}${a.dossier ? reportMarkdown(a.dossier) : ''}</article>`;
        }).join('')}</div></section>`);
      }
      if (deepMd) {
        const secId = claimId('deep-research');
        if (secId) navEntries.push([t('reportDeepHeading'), `#${secId}`]);
        topParts.push(`<section${secId ? ` id="${secId}"` : ''}><h2>${reportEscape(t('reportDeepHeading'))}</h2>${reportMarkdown(deepMd)}</section>`);
      }

      const sections = report
        ? sectionOrder.filter(k => Array.isArray(report.sections?.[k]) && report.sections[k].length > 0).map(k => [k, report.sections[k]])
        : [];
      const refTargetMap = new Map();
      const checkLedger = new Map();
      for (const b of boards) {
        (b.factChecks || []).forEach((fc, i) => {
          const rawId = typeof fc.id === 'string' ? fc.id.trim() : '';
          const nid = normalizeClientCheckId(rawId);
          const normClaim = String(fc.claim || '').trim().toLowerCase().replace(/\s+/gu, ' ');
          const key = nid ? `id:${nid}` : `claim:${normClaim}`;
          if (!checkLedger.has(key)) checkLedger.set(key, { nid, revisions: [] });
          const anchor = `check-r${b.round}-${i + 1}`;
          checkLedger.get(key).revisions.push({ ...fc, round: b.round, anchor });
        });
      }
      const checkDomByKey = new Map();
      const checkRevIdMap = new Map();
      const preReserved = new Set();
      const reserveRefId = (raw) => {
        const clean = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '-');
        if (!clean || usedIds.has(clean) || preReserved.has(clean)) return '';
        preReserved.add(clean);
        return clean;
      };
      // Pre-build deterministic anchor map so section links point straight into the single-file appendix.
      const cruxDomById = new Map();
      for (const c of ledger.cruxes || []) {
        const id = reserveRefId(`crux-${c.id}`);
        if (id) {
          cruxDomById.set(c.id, id);
          refTargetMap.set(`crux:${c.id}`, id);
        }
      }
      for (const r of rounds) {
        for (const s of r.statements || []) {
          const spDom = reserveRefId(`r${r.round}-${s.id}`);
          if (spDom) refTargetMap.set(`r${r.round}-${s.id}`, spDom);
        }
      }
      for (const [key, { nid, revisions }] of checkLedger.entries()) {
        const artId = nid ? reserveRefId(`check-${nid}`) : '';
        if (artId) checkDomByKey.set(key, artId);
        for (const rev of revisions) {
          const revId = reserveRefId(rev.anchor);
          if (revId) {
            checkRevIdMap.set(rev.anchor, revId);
            refTargetMap.set(rev.anchor, revId);
          }
          const rawId = typeof rev.id === 'string' ? rev.id.trim() : '';
          const fallbackTarget = artId || revId;
          if (fallbackTarget) {
            if (rawId && !refTargetMap.has(rawId)) refTargetMap.set(rawId, fallbackTarget);
            if (nid) {
              if (!refTargetMap.has(nid)) refTargetMap.set(nid, fallbackTarget);
              if (!refTargetMap.has(`check:${nid}`)) refTargetMap.set(`check:${nid}`, fallbackTarget);
            }
          }
        }
      }
      // Mark pre-reserved IDs as used once appendix emits them.
      for (const pid of preReserved) usedIds.add(pid);

      if (sections.length > 0) {
        const secId = claimId('keypoints');
        if (secId) navEntries.push([t('reportKeyPointsHeading'), `#${secId}`]);
        const renderedSections = sections.map(([key, items]) =>
          `<section><h3>${reportEscape(t(`reportSection.${key}`))}</h3><ol>${items.map(item => `<li>${item.revised ? `<small>${reportEscape(revisionLabel(item, isEn))}</small> ` : ''}${reportMarkdown(item.text)}${Array.isArray(item.refs) && item.refs.length ? `<small>${item.refs.map((ref) => {
            const targetId = refTargetMap.get(ref) || refTargetMap.get(normalizeClientCheckId(String(ref || '').replace(/^check:/u, '')));
            const bibTag = bib.tagMap.get(ref) || bib.tagMap.get(normalizeClientCheckId(String(ref || '').replace(/^check:/u, '')));
            const label = bibTag ? `${bibTag} ${ref}` : ref;
            return targetId ? reportLink(label, `#${targetId}`) : reportEscape(label);
          }).join(' · ')}</small>` : ''}</li>`).join('')}</ol></section>`).join('');
        topParts.push(`<div${secId ? ` id="${secId}"` : ''}><h2>${reportEscape(t('reportKeyPointsHeading'))}</h2>${renderedSections}</div>`);
      }

      if (topGraphSvg) {
        const secId = claimId('graph');
        if (secId) navEntries.push([t('knowledgeGraph'), `#${secId}`]);
        topParts.push(`<section${secId ? ` id="${secId}"` : ''}><h2>${reportEscape(t('knowledgeGraph'))}</h2>${topGraphSvg}</section>`);
      }

      if (bib.items.length > 0) {
        const secId = claimId('bibliography');
        if (secId) navEntries.push([t('reportVerifiedBibHeading'), `#${secId}`]);
        topParts.push(`<section${secId ? ` id="${secId}"` : ''}><h2>${reportEscape(t('reportVerifiedBibHeading'))}</h2><ol>${bib.items.map((ev, idx) => {
          const qual = formatEvidenceQualification(ev, isEn);
          const checkRef = refTargetMap.get(ev.id) || refTargetMap.get(ev.anchor) || (ev.history?.[0]?.anchor ? refTargetMap.get(ev.history[0].anchor) : '');
          return `<li${idAttr(`bib-s${idx + 1}`)}><strong>[S${idx + 1}] ${reportEscape(evidenceLabel(ev, isEn))}</strong>${qual ? ` <small>[${reportEscape(qual)}]</small>` : ''} — ${reportInline(ev.claim)}${ev.note ? `<br><small>${reportInline(ev.note)}</small>` : ''}${ev.source ? `<br><small>${reportInline(ev.source)}</small>` : ''}${checkRef ? ` · ${reportLink(t('round', { n: ev.latestRound || ev.firstRound || 1 }), `#${checkRef}`)}` : ''}</li>`;
        }).join('')}</ol></section>`);
      }

      const appId = claimId('appendix');
      if (appId) navEntries.push([t('reportFullAppendixHeading'), `#${appId}`]);

      const metricRows = [
        [t('metricClashRate'), formatMetricRate(metrics.clashRate, 'clashedStatements', 'eligibleStatements', t)],
        [t('metricUserParticipation'), formatMetricRate(metrics.userParticipationRate, 'roundsWithUserInput', 'totalRounds', t)],
        [t('metricUserResponse'), formatMetricRate(metrics.userResponseRate, 'respondedRounds', 'roundsWithUserInput', t)],
        [t('metricBoardRetry'), formatMetricRate(metrics.boardRetryRate, 'failures', 'calls', t)],
        [t('metricGuestFallback'), formatMetricRate(metrics.guestFallbackRate, 'fallbackStatements', 'totalStatements', t)],
        [t('metricRoundDuration'), formatDurationMs(metrics.roundTiming?.avgRoundDurationMs) || t('metricNa')],
        [t('metricVerifiedShare'), formatMetricRate({ ...metrics?.factCheckCoverage, rate: metrics?.factCheckCoverage?.verifiedRate }, 'verifiedClaims', 'totalClaims', t)],
        [t('metricUniqueSources'), String(metrics?.factCheckCoverage?.uniqueSources ?? 0)],
        [t('metricFactCoverage'), formatMetricRate({ ...metrics.factCheckCoverage, rate: metrics.factCheckCoverage?.locatableRate ?? null }, 'locatableVerified', 'verifiedClaims', t)],
        [t('metricSearchGrounded'), formatMetricRate({ ...metrics.factCheckCoverage, rate: metrics.factCheckCoverage?.searchGroundedRate ?? null }, 'searchGroundedVerified', 'verifiedClaims', t)],
        [t('metricGoalInterrupt'), formatMetricRate(metrics.goalInterruptionRate, 'goalsInterrupted', 'goalsCreated', t)],
      ];
      const overviewType = projection.questionType ? ` · ${t(`questionType.${projection.questionType}`)}` : '';
      const appOverview = `<h2${idAttr('overview')}>${reportEscape(t('reportOverview'))}</h2>` +
        `<p class="meta">${reportEscape(t('reportCount', {
          rounds: rounds.length,
          speeches: rounds.reduce((n, r) => n + (r.statements || []).filter(s => s.status === 'ok').length, 0),
        }) + overviewType)}</p>` +
        (latest ? reportMarkdown(latest.synthesis) + reportMarkdown(latest.coreContradiction) : '') +
        `<details${idAttr('metrics')}><summary>${reportEscape(t('metricsTitle'))}</summary><ul>${metricRows.map(([k, v]) => `<li><strong>${reportEscape(k)}</strong>: ${reportEscape(v)}</li>`).join('')}</ul></details>`;

      const cruxSection = ledger.cruxes?.length > 0
        ? `<h2${idAttr('cruxes')}>${reportEscape(t('ledgerStillDebating'))} / ${reportEscape(t('ledgerSettled'))}</h2>` + ledger.cruxes.map(c => {
            const cId = cruxDomById.get(c.id);
            return `<article${cId ? ` id="${reportEscape(cId)}"` : ''}><h3>${reportEscape(t('cruxBadge', { code: c.code || '?' }))} · ${reportEscape(c.question)}</h3><p class="meta">${reportEscape(t(`cruxStatus.${c.status === 'converging' ? 'converging' : (c.status === 'settled' ? 'settled' : 'open')}`))} · ${reportEscape(t('roundShort', { n: c.firstRound }))}</p>${c.resolution ? reportMarkdown(c.resolution) : ''}${c.settleBy ? `<p><strong>${reportEscape(t('howToSettle'))}:</strong> ${reportEscape(c.settleBy)}</p>` : ''}</article>`;
          }).join('')
        : '';

      const seats = new Map();
      for (const r of rounds) {
        for (const s of r.panel || r.statements || []) if (!seats.has(s.id)) seats.set(s.id, { ...s, round: r.round });
      }
      const panelHtml = `<h2${idAttr('panel')}>${reportEscape(t('reportPanel'))}</h2><p class="meta">${reportEscape(t('reportSimulated'))}</p>` +
        [...seats.values()].map(s => {
          const spTarget = refTargetMap.get(`r${s.round}-${s.id}`);
          return `<article><h3>${reportEscape(s.name)}</h3>${reportMarkdown(s.introduction || '')}${reportMarkdown(s.stance)}${s.dossier ? `<details><summary>${reportEscape(t('speakerDossier'))}</summary>${reportMarkdown(s.dossier)}</details>` : ''}${spTarget ? reportLink(t('round', { n: s.round }), `#${spTarget}`) : ''}</article>`;
        }).join('');

      const stanceHtml = `<h2${idAttr('stances')}>${reportEscape(t('reportStanceHistory'))}</h2>` + [...seats.values()].map(seat => {
        const entries = boards.flatMap(board => (board.stances || []).filter(s => s.id ? s.id === seat.id : s.name === seat.name)
          .map(s => {
            const spTarget = refTargetMap.get(`r${board.round}-${seat.id}`);
            const rLink = spTarget ? reportLink(t('round', { n: board.round }), `#${spTarget}`) : reportEscape(t('round', { n: board.round }));
            return `<li>${rLink} · ${reportEscape(t(`shift.${s.shift || 'unchanged'}`))}${Number.isFinite(s.position) && board.tensionAxis ? ` <small>(${s.position}/100 · ${reportEscape(board.tensionAxis.left)} ↔ ${reportEscape(board.tensionAxis.right)})</small>` : ''}${reportMarkdown(s.stance)}${reportMarkdown(s.delta)}</li>`;
          }));
        const ending = [...boards].reverse().flatMap(board => board.stances || []).find(s => s.id ? s.id === seat.id : s.name === seat.name);
        return `<details><summary>${reportEscape(seat.name)}${ending ? ' · ' + reportEscape(ending.stance) : ''}</summary><p><strong>${reportEscape(t('reportOpeningStance'))}</strong> ${reportEscape(seat.stance)}</p>${entries.length ? `<ol>${entries.join('')}</ol>` : `<p>${reportEscape(t('reportUnavailable'))}</p>`}</details>`;
      }).join('');

      const priorGraphIds = new Map();
      const priorBoards = boards.slice(0, -1);
      for (const b of priorBoards) {
        const gid = claimId(`graph-r${b.round}`);
        if (gid) priorGraphIds.set(b.round, gid);
      }

      const speechesHtml = `<h2${idAttr('rounds')}>${reportEscape(t('tabStream'))}</h2>` + rounds.map(r => {
        const board = boardFor.get(r.round);
        const context = r.context || {};
        const graphRef = priorGraphIds.get(r.round) || (board && board === latest && topGraphSvg ? 'graph' : '');
        return `<section class="round"${idAttr(`r${r.round}`)}><h3>${reportEscape(t('round', { n: r.round }))} · ${reportEscape(r.question)}</h3>${context.rosterDecision ? `<h4>${reportEscape(t('reportRosterDecision'))}</h4>${reportMarkdown(context.rosterDecision)}` : ''}${context.direction ? `<h4>${reportEscape(t('reportDirection'))}</h4>${reportMarkdown(context.direction)}` : ''}${reportContribution(context.userInput) ? `<aside><strong>${reportEscape(t('reportUserInput'))}</strong><blockquote>${reportEscape(reportContribution(context.userInput))}</blockquote></aside>` : ''}${board ? `${reportMarkdown(board.synthesis)}${reportMarkdown(board.coreContradiction)}${board.blindSpots?.length ? `<h4>${reportEscape(t('blindSpots'))}</h4>${board.blindSpots.map(reportMarkdown).join('')}` : ''}${board.nextQuestion ? `<h4>${reportEscape(t('reportNextQuestion'))}</h4>${reportMarkdown(board.nextQuestion)}` : ''}${graphRef ? reportLink(t('knowledgeGraph'), `#${graphRef}`) : ''}` : `<p class="meta">${reportEscape(t('reportBoardPending'))}</p>`}${(r.statements || []).map(s => {
          const model = s.model || (s.status === 'failed' ? t('rosterFailed') : (s.assignedProvider ? t('modelFallback') : t('reportModelUnknown')));
          const spId = refTargetMap.get(`r${r.round}-${s.id}`);
          return `<article${spId ? ` id="${reportEscape(spId)}"` : ''}><h4>${reportEscape(s.name)} <small>${reportEscape(s.action)}</small></h4><p class="meta">${reportEscape(model)}</p>${s.tldr ? `<strong>${reportEscape(s.tldr)}</strong>` : ''}${reportMarkdown(s.body)}${s.body ? `<details><summary>${reportEscape(t('reportOriginal'))}</summary><pre>${reportEscape(s.body)}</pre></details>` : ''}</article>`;
        }).join('')}</section>`;
      }).join('') + (reportContribution(report?.userInput) ? `<aside><strong>${reportEscape(t('reportClosingInput'))}</strong><blockquote>${reportEscape(reportContribution(report.userInput))}</blockquote></aside>` : '');

      const graphHistHtml = priorBoards.length > 0
        ? `<h2${idAttr('graph-history')}>${reportEscape(t('knowledgeGraph'))} · ${reportEscape(t('reportStanceHistory'))}</h2>` + priorBoards.map(b => {
            const gid = priorGraphIds.get(b.round);
            const svg = reportGraphSvg(b, t, `hist-${b.round}-`);
            return `<details${gid ? ` id="${reportEscape(gid)}"` : ''}><summary>${reportEscape(t('round', { n: b.round }))}</summary>${svg || `<pre>${reportEscape(b.graph || '')}</pre>`}</details>`;
          }).join('')
        : '';

      const checksHtml = `<h2${idAttr('checks')}>${reportEscape(t('factChecksTitle'))}</h2>` + ([...checkLedger.entries()].map(([key, { nid, revisions }]) => {
        const last = revisions.at(-1);
        const artId = checkDomByKey.get(key) || '';
        const lastRevId = checkRevIdMap.get(last.anchor) || '';
        const lastQual = formatEvidenceQualification(last, isEn);
        const bibEntry = bib.byRef.get(nid) || bib.byRef.get(last.anchor);
        return `<article${artId ? ` id="${reportEscape(artId)}"` : ''}><h3>${bibEntry ? `${reportEscape(bibEntry.tag)} ` : ''}${reportEscape(last.claim)}</h3><p><strong>${reportEscape(t(`fact.${last.status}`))}</strong>${lastQual ? ` · <span>${reportEscape(lastQual)}</span>` : ''}${lastRevId ? ` · ${reportLink(t('round', { n: last.round }), `#${lastRevId}`)}` : ''}</p>${revisions.map((fc) => {
          const fcQual = formatEvidenceQualification(fc, isEn);
          const revId = checkRevIdMap.get(fc.anchor) || '';
          return `<section${revId ? ` id="${reportEscape(revId)}"` : ''}><h4>${reportEscape(t('round', { n: fc.round }))} · ${reportEscape(t(`fact.${fc.status}`))}${fcQual ? ` · ${reportEscape(fcQual)}` : ''}</h4>${reportMarkdown(fc.claim)}${reportMarkdown(fc.note)}${reportMarkdown(fc.source)}</section>`;
        }).join('')}</article>`;
      }).join('') || `<p>${reportEscape(t('reportUnavailable'))}</p>`);

      const navHtml = navEntries.length > 0
        ? `<nav>${navEntries.map(([lbl, href]) => reportLink(lbl, href)).join(' ')}</nav>`
        : '';
      const appendixHtml = `<details open${appId ? ` id="${appId}"` : ''} class="appendix-fold"><summary>${reportEscape(t('reportFullAppendixHeading'))}</summary>${appOverview}${cruxSection}${panelHtml}${stanceHtml}${speechesHtml}${graphHistHtml}${checksHtml}</details>`;
      const titleSuffix = report ? t(isExplore ? 'reportInsight' : 'reportAction') : t('reportArchive');
      return reportDocument(`${topic} · ${titleSuffix}`, navHtml + topParts.join('') + appendixHtml, t);
    }

    function actionReport(projection, archiveName, t) {
      if (!archiveName) return combinedHtmlReport(projection, t);
      const { report, topic } = projection;
      const isExplore = (report.questionType || projection.questionType) === 'explore';
      const sectionOrder = isExplore
        ? ['agreements', 'mechanisms', 'discriminators', 'openQuestions']
        : ['recommendation', 'actions', 'risks', 'conditions', 'agreements', 'disagreements', 'validation'];
      const authors = resolveReportAuthors(projection, report, t);
      const deepMd = resolveDeepReportMarkdown(projection, report, authors, t);
      const board = Array.isArray(projection?.boards) ? projection.boards.at(-1) : undefined;
      const nodes = (board?.graphNodes || []).filter(node => (report.graphNodeIds || []).includes(node.id));
      const edges = (board?.graphEdges || []).filter(edge => nodes.some(node => node.id === edge.from) && nodes.some(node => node.id === edge.to));
      const graph = nodes.length ? reportGraphSvg({ ...board, graphNodes: nodes, graphEdges: edges }, t) : '';
      const sections = sectionOrder
        .filter(key => Array.isArray(report.sections?.[key]) && report.sections[key].length > 0)
        .map(key => [key, report.sections[key]]);
      const references = [...new Set(sections.flatMap(([, items]) => items.flatMap(item => item.refs)))];
      const evidence = new Map();
      for (const round of projection.rounds || []) {
        for (const speech of round.statements || []) {
          const ref = `r${round.round}-${speech.id}`;
          if (references.includes(ref)) {
            evidence.set(ref, `<h3>${reportEscape(speech.name)} · ${reportEscape(t('round', { n: round.round }))}</h3>
              ${reportMarkdown(speech.tldr || speech.body.split(/\n{2,}/u)[0])}`);
          }
        }
      }
      const ledger = ensureClientLedger(projection);
      for (const b of projection.boards || []) {
        (b.factChecks || []).forEach((check, index) => {
          const ref = `check-r${b.round}-${index + 1}`;
          const rawId = typeof check.id === 'string' ? check.id.trim() : '';
          const nid = normalizeClientCheckId(rawId);
          const html = `<h3>${reportEscape(check.claim)}</h3>
              <p>${reportEscape(t('round', { n: b.round }))} · ${reportEscape(t(`fact.${check.status}`))}</p>
              ${reportMarkdown(check.note)}${reportMarkdown(check.source)}`;
          const entry = { html, archiveRef: ref };
          if (references.includes(ref)) evidence.set(ref, entry);
          if (rawId && references.includes(rawId)) evidence.set(rawId, entry);
          if (nid && references.includes(nid)) evidence.set(nid, entry);
          if (nid && references.includes(`check:${nid}`)) evidence.set(`check:${nid}`, entry);
        });
      }
      for (const c of ledger.cruxes || []) {
        const ref = `crux:${c.id}`;
        if (references.includes(ref)) {
          evidence.set(ref, {
            html: `<h3>${reportEscape(t('cruxBadge', { code: c.code || '?' }))} · ${reportEscape(c.question)}</h3>
              ${c.resolution ? reportMarkdown(c.resolution) : (c.settleBy ? reportMarkdown(c.settleBy) : '')}`,
            archiveRef: `crux-${c.id}`,
          });
        }
      }
      const refToDomId = new Map();
      const usedDomIds = new Set();
      for (const ref of references) {
        const base = 'evidence-' + ref.replace(/[^a-zA-Z0-9_-]/g, '-');
        let domId = base;
        let suffix = 2;
        while (usedDomIds.has(domId)) {
          domId = `${base}-${suffix}`;
          suffix += 1;
        }
        usedDomIds.add(domId);
        refToDomId.set(ref, domId);
      }
      const isEn = t('reportLang') === 'en';
      const suppressCoAuthors = resolveSuppressCoAuthors(projection, report);
      const authorsHtml = suppressCoAuthors
        ? `<section id="audit-scope"><h2>${reportEscape(t('reportAuditScopeTitle'))}</h2><p class="meta">${reportEscape(t('reportAuditScopeDisclaimer'))}</p>${authors.length > 0 ? `<ul>${authors.map(a => `<li><strong>${reportEscape(a.name)}</strong>${a.role ? ` — ${reportEscape(String(a.role).replace(/[。.]+$/u, ''))}` : ''}${a.model ? ` <small>(${reportEscape(shortModelName(a.model))})</small>` : ''}</li>`).join('')}</ul>` : ''}</section>`
        : (authors.length > 0
          ? `<section id="authors"><h2>${reportEscape(t('reportAuthorsTitle'))}</h2><div class="authors">${authors.map((a) => {
              const cleanRole = String(a.role || '').replace(/[。.]+$/u, '');
              const metaLine = [cleanRole, a.model ? shortModelName(a.model) : ''].filter(Boolean).join(' · ');
              return `<article class="author-card"><h4>${reportEscape(a.name)}</h4>${metaLine ? `<small>${reportEscape(metaLine)}</small>` : ''}${a.dossier ? reportMarkdown(a.dossier) : ''}</article>`;
            }).join('')}</div></section>`
          : '');
      const deepSectionHtml = deepMd
        ? `<section id="deep-research"><h2>${reportEscape(t('reportDeepHeading'))}</h2>${reportMarkdown(deepMd)}</section>`
        : '';
      const renderedSections = sections.map(([key, items]) =>
        `<section><h2>${reportEscape(t(`reportSection.${key}`))}</h2><ol>${items.map(item => `<li>${item.revised ? '<small>' + reportEscape(revisionLabel(item,isEn)) + '</small>' : ''}${reportMarkdown(item.text)}
          ${item.refs.length ? `<small>${item.refs.map(ref => reportLink(ref, '#' + refToDomId.get(ref))).join(' · ')}</small>` : ''}</li>`).join('')}</ol></section>`).join('');
      const bibItems = ledger.evidence || [];
      const bibHtml = bibItems.length > 0
        ? `<section id="bibliography"><h2>${reportEscape(t('reportVerifiedBibHeading'))}</h2><ol>${bibItems.map((ev, idx) => {
            const qual = formatEvidenceQualification(ev, isEn);
            return `<li id="bib-s${idx + 1}"><strong>[S${idx + 1}] ${reportEscape(evidenceLabel(ev, isEn))}</strong>${qual ? ` <small>[${reportEscape(qual)}]</small>` : ''} — ${reportInline(ev.claim)}${ev.note ? `<br><small>${reportInline(ev.note)}</small>` : ''}${ev.source ? `<br><small>${reportInline(ev.source)}</small>` : ''}</li>`;
          }).join('')}</ol></section>`
        : '';
      const citations = references.length ? `<h2 id="provenance">${reportEscape(t(isExplore ? 'reportEvidenceExplore' : 'reportEvidence'))}</h2>` + references.map(ref => {
        const entry = evidence.get(ref);
        const evHtml = typeof entry === 'string' ? entry : (entry?.html || '');
        const archiveRef = typeof entry === 'object' && entry?.archiveRef ? entry.archiveRef : ref;
        const evId = refToDomId.get(ref);
        return `<article id="${reportEscape(evId)}">${evHtml}
          ${reportLink(t('reportEvidenceArchive'), encodeURIComponent(archiveName) + '#' + archiveRef)}</article>`;
      }).join('') : '';
      const status = t(report.status === 'confirmed' ? 'reportConfirmed' : 'reportDraft');
      const titleLabel = t(isExplore ? 'reportInsight' : 'reportAction');
      const navLinks = [
        suppressCoAuthors
          ? reportLink(t('reportAuditScopeTitle'), '#audit-scope')
          : (authors.length ? reportLink(t('reportAuthorsTitle'), '#authors') : ''),
        deepMd ? reportLink(t('reportDeepHeading'), '#deep-research') : '',
        reportLink(t('reportKeyPointsHeading'), '#keypoints'),
        bibItems.length ? reportLink(t('reportVerifiedBibHeading'), '#bibliography') : '',
        references.length ? reportLink(t(isExplore ? 'reportEvidenceExplore' : 'reportEvidence'), '#provenance') : '',
      ].filter(Boolean).join(' ');
      const decision = scenarioDecision(projection, report, t('reportLang') === 'en');
      const fallbackNoteHtml = report.synthesisMode === 'deterministic_fallback'
        ? `<p class="meta">${reportEscape(reportNotice(report, t))}</p>`
        : '';
      return reportDocument(`${topic} · ${titleLabel}`,
        `<p class="meta">${reportEscape(status)} · ${reportEscape(t('round', { n: report.round }))} · ${reportLink(t('reportArchive'), encodeURIComponent(archiveName))}</p>` +
        fallbackNoteHtml +
        (navLinks ? `<nav>${navLinks}</nav>` : '') +
        (decision ? '<section><h2>' + reportEscape(decision.title) + '</h2>' + reportMarkdown(decision.text) + '</section>' : '') +
        authorsHtml + deepSectionHtml +
        `<div id="keypoints"><h2>${reportEscape(t('reportKeyPointsHeading'))}</h2>${renderedSections}</div>` +
        (graph ? `<h2>${reportEscape(t('knowledgeGraph'))}</h2>${graph}` : '') + bibHtml + citations, t);
    }

    function researchMarkdownReport(projection, t) {
      const report = projection?.report || {};
      const topic = projection?.topic || t('tabTitle');
      const isExplore = (report.questionType || projection?.questionType) !== 'execute';
      const authors = resolveReportAuthors(projection, report, t);
      const deepMd = resolveDeepReportMarkdown(projection, report, authors, t);
      const ledger = ensureClientLedger(projection);
      const sectionOrder = isExplore
        ? ['agreements', 'mechanisms', 'discriminators', 'openQuestions']
        : ['recommendation', 'actions', 'risks', 'conditions', 'agreements', 'disagreements', 'validation'];
      const isEn = t('reportLang') === 'en';
      const suppressCoAuthors = resolveSuppressCoAuthors(projection, report);
      const lines = [`# ${topic}`, ''];
      const decision = scenarioDecision(projection, report, isEn);
      lines.push(`> ${t(isExplore ? 'reportInsight' : 'reportAction')} · ${t(report.status === 'confirmed' ? 'reportConfirmed' : 'reportDraft')} · ${t('round', { n: report.round || projection?.rounds?.length || 1 })}`, '');
      if (report.synthesisMode === 'deterministic_fallback') {
        lines.push(`> ${reportNotice(report, t)}`, '');
      }
      if (decision) lines.push('## ' + decision.title, '', decision.text, '');
      if (suppressCoAuthors) {
        lines.push(`## ${t('reportAuditScopeTitle')}`, '', `> ${t('reportAuditScopeDisclaimer')}`, '');
        for (const a of authors) {
          lines.push(`- **${a.name}** — ${a.role}${a.model ? ` (${shortModelName(a.model)})` : ''}`);
        }
        lines.push('');
      } else if (authors.length > 0) {
        lines.push(`## ${t('reportAuthorsTitle')}`, '');
        for (const a of authors) {
          lines.push(`- **${a.name}** — ${a.role}${a.model ? ` (${shortModelName(a.model)})` : ''}`);
          if (a.dossier) lines.push(`  - ${a.dossier.replace(/\n+/gu, ' / ')}`);
        }
        lines.push('');
      }
      if (deepMd) {
        lines.push(deepMd, '');
      }
      const populated = sectionOrder.filter(k => Array.isArray(report.sections?.[k]) && report.sections[k].length > 0);
      if (populated.length > 0) {
        lines.push(`## ${t('reportKeyPointsHeading')}`, '');
        for (const k of populated) {
          lines.push(`### ${t(`reportSection.${k}`)}`, '');
          report.sections[k].forEach((item, i) => {
            lines.push(`${i + 1}. ${item.revised ? '[' + revisionLabel(item,isEn) + '] ' : ''}${item.text}${item.refs?.length ? ` \`[${item.refs.join(', ')}]\`` : ''}`);
          });
          lines.push('');
        }
      }
      if (Array.isArray(ledger?.evidence) && ledger.evidence.length > 0) {
        lines.push(`## ${t('reportVerifiedBibHeading')}`, '');
        ledger.evidence.forEach((ev, idx) => {
          const qual = formatEvidenceQualification(ev, isEn);
          lines.push(`[S${idx + 1}] [${evidenceLabel(ev, isEn)}${qual ? ` · ${qual}` : ''}] ${ev.claim}${ev.note ? ` — ${ev.note}` : ''}${ev.source ? ` (${ev.source})` : ''}`);
        });
        lines.push('');
      }
      return lines.join('\n').trim() + '\n';
    }

    function templateWorksheetReport(projection, t) {
      const tplId = resolveEffectiveTemplateId(projection, projection?.report);
      if (!tplId) return '';
      return buildTemplateWorksheetMarkdown(projection, tplId, t('reportLang') === 'en');
    }

    function combinedMarkdownReport(projection, t) {
      const base = researchMarkdownReport(projection, t).trimEnd();
      const wsRaw = templateWorksheetReport(projection, t).trim();
      if (!wsRaw) return base + '\n';
      const wsClean = wsRaw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/u, '').trim();
      if (!wsClean) return base + '\n';
      return `${base}\n\n---\n\n${wsClean}\n`;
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
