    /** Exact 1:1 SVG + HTML layout supporting 1 col (<340px), 2 col (340-619px), and 3 col (>=620px). */
    function computeGraphLayout(nodes, edges, width) {
      const safeW = Math.max(220, width);
      const maxCols = safeW < 340 ? 1 : (safeW < 620 ? 2 : 3);
      const byId = new Map(nodes.map(n => [n.id, n]));

      const incoming = new Map();
      for (const n of nodes) incoming.set(n.id, []);
      for (const e of edges) {
        if (!byId.has(e.from) || !byId.has(e.to) || e.kind === 'clashes' || e.from === e.to) continue;
        incoming.get(e.to).push(e.from);
      }

      const layerOf = new Map();
      const visiting = new Set();
      function depth(id) {
        if (layerOf.has(id)) return layerOf.get(id);
        if (visiting.has(id)) return 1;
        visiting.add(id);
        const n = byId.get(id);
        if (n?.kind === 'question' || n?.kind === 'assumption') {
          visiting.delete(id);
          layerOf.set(id, 0);
          return 0;
        }
        const preds = incoming.get(id) || [];
        let d = preds.length === 0 ? 1 : Math.max(...preds.map(p => depth(p) + 1));
        if ((n?.kind === 'synthesis' || n?.kind === 'tension') && d < 2) d = 2;
        visiting.delete(id);
        layerOf.set(id, d);
        return d;
      }
      for (const n of nodes) depth(n.id);

      const maxBaseTier = Math.max(1, ...[...layerOf.values()]);
      for (const n of nodes) {
        if (n.kind === 'synthesis') layerOf.set(n.id, maxBaseTier);
      }

      const rawTiers = new Map();
      for (const n of nodes) {
        const t = layerOf.get(n.id) ?? 0;
        if (!rawTiers.has(t)) rawTiers.set(t, []);
        rawTiers.get(t).push(n);
      }
      const rows = [];
      for (const t of [...rawTiers.keys()].sort((a, b) => a - b)) {
        const list = rawTiers.get(t);
        for (let i = 0; i < list.length; i += maxCols) {
          rows.push(list.slice(i, i + maxCols));
        }
      }

      const tempRowOf = new Map();
      rows.forEach((row, rIdx) => row.forEach((n, cIdx) => tempRowOf.set(n.id, { rIdx, cIdx })));
      const hasSameRowSkipClash = edges.some((e) => {
        if (e.kind !== 'clashes') return false;
        const a = tempRowOf.get(e.from);
        const b = tempRowOf.get(e.to);
        return a && b && a.rIdx === b.rIdx && Math.abs(a.cIdx - b.cIdx) >= 2;
      });
      const hasMultiRowSkipEdge = edges.some((e) => {
        const a = tempRowOf.get(e.from);
        const b = tempRowOf.get(e.to);
        return a && b && Math.abs(a.rIdx - b.rIdx) >= 2;
      });

      const padLeft = hasMultiRowSkipEdge ? 30 : (safeW >= 620 ? 28 : (safeW < 340 ? 12 : 16));
      const padRight = safeW >= 620 ? 28 : (safeW < 340 ? 12 : 16);
      const padYTop = hasSameRowSkipClash ? 42 : 20;
      const padYBot = 22;
      const gapX = safeW >= 620 ? 24 : 14;
      const gapY = safeW < 340 ? 38 : 44;
      const nodeH = 74;
      const availW = safeW - padLeft - padRight;
      const positions = new Map();

      let curY = padYTop;
      rows.forEach((row, rowIdx) => {
        const count = row.length;
        const maxSingleW = maxCols === 1
          ? availW
          : (count === 1
            ? Math.min(safeW >= 620 ? 290 : 252, availW)
            : Math.max(120, Math.floor((availW - gapX * (count - 1)) / count)));
        const nodeW = count === 1 ? Math.min(safeW >= 620 ? 290 : availW, availW) : Math.min(maxSingleW, safeW >= 620 ? 245 : 196);
        const totalRowW = count * nodeW + Math.max(0, count - 1) * gapX;
        const startX = padLeft + (availW - totalRowW) / 2;
        const cy = curY + nodeH / 2;
        row.forEach((n, colIdx) => {
          const cx = startX + colIdx * (nodeW + gapX) + nodeW / 2;
          positions.set(n.id, { cx, cy, w: nodeW, h: nodeH, rowIdx, colIdx, rowLen: count });
        });
        curY += nodeH + gapY;
      });

      const totalH = Math.max(170, curY - gapY + padYBot);
      return { width: safeW, height: totalH, positions, gutterLeft: Math.max(12, Math.floor(padLeft / 2)), gapY };
    }

    function boxesIntersectCorridor(positions, fromBox, toBox, minY, maxY, x1, x2) {
      const bandMin = Math.min(x1, x2) - 18;
      const bandMax = Math.max(x1, x2) + 18;
      for (const box of positions.values()) {
        if (box === fromBox || box === toBox) continue;
        if (box.cy <= minY || box.cy >= maxY) continue;
        const bLeft = box.cx - box.w / 2;
        const bRight = box.cx + box.w / 2;
        if (bRight >= bandMin && bLeft <= bandMax) return true;
      }
      return false;
    }

    /** Obstacle-avoiding spline routing + overhead arches for non-adjacent same-row clashes. */
    function edgePathInfo(fromBox, toBox, edgeKind, layout) {
      if (edgeKind === 'clashes' && fromBox.rowIdx === toBox.rowIdx) {
        const left = fromBox.cx <= toBox.cx ? fromBox : toBox;
        const right = fromBox.cx <= toBox.cx ? toBox : fromBox;
        if (Math.abs(left.colIdx - right.colIdx) >= 2) {
          const yTop = left.cy - left.h / 2;
          const archY = Math.max(8, yTop - 30);
          return {
            d: `M ${left.cx} ${yTop} C ${left.cx} ${archY}, ${right.cx} ${archY}, ${right.cx} ${yTop}`,
            midX: (left.cx + right.cx) / 2,
            midY: archY + 8,
          };
        }
        const x1 = left.cx + left.w / 2;
        const x2 = right.cx - right.w / 2;
        const y = left.cy;
        const midX = (x1 + x2) / 2;
        return {
          d: `M ${x1} ${y} C ${midX} ${y - 12}, ${midX} ${y - 12}, ${x2} ${y}`,
          midX,
          midY: y - 14,
        };
      }

      const goingDown = toBox.cy >= fromBox.cy;
      const x1 = fromBox.cx;
      const y1 = goingDown ? fromBox.cy + fromBox.h / 2 : fromBox.cy - fromBox.h / 2;
      const x2 = toBox.cx;
      const y2 = goingDown ? toBox.cy - toBox.h / 2 : toBox.cy + toBox.h / 2;
      const minY = Math.min(fromBox.cy, toBox.cy);
      const maxY = Math.max(fromBox.cy, toBox.cy);

      const blocked = Math.abs(fromBox.rowIdx - toBox.rowIdx) >= 2
        || boxesIntersectCorridor(layout.positions, fromBox, toBox, minY, maxY, x1, x2);

      if (blocked) {
        const gx = layout.gutterLeft || 14;
        const entryGapY = goingDown ? (y2 - (layout.gapY || 40) * 0.45) : (y2 + (layout.gapY || 40) * 0.45);
        const labelX = Math.max(48, Math.min(layout.width - 48, (gx + x2) / 2));
        return {
          d: `M ${x1} ${y1} C ${gx} ${y1 + (goingDown ? 18 : -18)}, ${gx} ${entryGapY}, ${x2} ${y2}`,
          midX: labelX,
          midY: entryGapY,
        };
      }

      const dy = Math.max(22, Math.abs(y2 - y1) * 0.52);
      const c1y = goingDown ? y1 + dy : y1 - dy;
      const c2y = goingDown ? y2 - dy : y2 + dy;
      return {
        d: `M ${x1} ${y1} C ${x1} ${c1y}, ${x2} ${c2y}, ${x2} ${y2}`,
        midX: (x1 + x2) / 2,
        midY: (y1 + y2) / 2,
      };
    }

    function edgeStrokeColor(kind) {
      if (kind === 'clashes') return 'var(--dsw-alias-state-warn-primary)';
      if (kind === 'shifts') return 'var(--dsw-alias-state-done-primary,var(--dsw-alias-state-success-primary))';
      if (kind === 'supports') return 'var(--dsw-alias-state-success-primary)';
      return 'color-mix(in srgb, var(--dsw-alias-label-secondary) 72%, transparent)';
    }

    function placeEdgeLabels(edges, paths, layout) {
      const occupied = [...layout.positions.values()].map(({ cx, cy, w, h }) => ({
        left: cx - w / 2 - 3, right: cx + w / 2 + 3, top: cy - h / 2 - 3, bottom: cy + h / 2 + 3,
      }));
      const placements = new Map();
      const order = edges.map((edge, index) => ({ edge, index }))
        .sort((a, b) => Number(b.edge.kind === 'clashes') - Number(a.edge.kind === 'clashes'));
      for (const { edge, index } of order) {
        const path = paths[index];
        if (!path || !edge.label) continue;
        const width = Math.min(154, Array.from(edge.label).length * 10 + 14);
        const halfWidth = width / 2;
        const offsets = [0, -21, 21, -42, 42, -63, 63];
        const clampX = x => Math.max(halfWidth + 4, Math.min(layout.width - halfWidth - 4, x));
        const xs = [path.midX, path.midX - halfWidth - 8, path.midX + halfWidth + 8].map(clampX);
        const candidates = offsets.flatMap(offset => xs.map(x => ({ x, y: path.midY + offset })));
        const fit = candidates.find(({ x, y }) => {
          if (y < 12 || y > layout.height - 12) return false;
          return !occupied.some(box => x + halfWidth + 2 > box.left && x - halfWidth - 2 < box.right
            && y + 11 > box.top && y - 11 < box.bottom);
        });
        // The inspector still exposes every relationship when the canvas has no space for its label.
        if (!fit) continue;
        placements.set(index, { ...fit, width });
        occupied.push({ left: fit.x - halfWidth, right: fit.x + halfWidth, top: fit.y - 9, bottom: fit.y + 9 });
      }
      return placements;
    }

    function graphViewport(frame, { zoom, width, height, viewportRef, dragRef, t }) {
      return h('div', {
        ref: viewportRef,
        className: 'iprs-graph-viewport',
        tabIndex: 0,
        role: 'region',
        'aria-label': t('knowledgeGraph'),
        onPointerDown: (ev) => {
          if (ev.pointerType !== 'mouse' || ev.button !== 0 || ev.target.closest('button')) return;
          const el = ev.currentTarget;
          if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
          dragRef.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, left: el.scrollLeft, top: el.scrollTop };
        },
        onPointerMove: (ev) => {
          const drag = dragRef.current;
          if (!drag || drag.id !== ev.pointerId || ev.buttons !== 1) return;
          const dx = ev.clientX - drag.x;
          const dy = ev.clientY - drag.y;
          if (Math.abs(dx) + Math.abs(dy) < 4) return;
          const el = ev.currentTarget;
          if (!el.hasPointerCapture(ev.pointerId)) el.setPointerCapture(ev.pointerId);
          el.scrollLeft = drag.left - dx;
          el.scrollTop = drag.top - dy;
        },
        onPointerUp: () => { dragRef.current = null; },
        onPointerCancel: () => { dragRef.current = null; },
      }, h('div', { className: 'iprs-graph-stage', style: { width: width * zoom + 'px', height: height * zoom + 'px' } }, frame));
    }

    function DialecticalGraph({ nodes, edges, accentMap, speakerNameById, onFilterSpeaker, t, wide }) {
      const containerRef = React.useRef(null);
      const viewportRef = React.useRef(null);
      const dragRef = React.useRef(null);
      const svgUidRef = React.useRef(`iprs-g-${Math.random().toString(36).slice(2, 8)}`);
      const [zoomPercent, setZoomPercent] = React.useState(100);
      const [width, setWidth] = React.useState(wide ? 860 : 396);
      const [hoveredId, setHoveredId] = React.useState('');
      const [selectedId, setSelectedId] = React.useState('');

      React.useEffect(() => {
        if (selectedId && !nodes.some(n => n.id === selectedId)) setSelectedId('');
        if (hoveredId && !nodes.some(n => n.id === hoveredId)) setHoveredId('');
      }, [nodes, selectedId, hoveredId]);

      React.useEffect(() => {
        const el = wide ? viewportRef.current : containerRef.current;
        if (!el || typeof ResizeObserver !== 'function') return undefined;
        const measure = () => {
          const w = el.clientWidth;
          if (w >= 200) setWidth(w);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
      }, [wide]);

      const defaultFocusId = React.useMemo(() => {
        const target = nodes.find(n => n.kind === 'synthesis') || nodes.find(n => n.kind === 'tension') || nodes[0];
        return target ? target.id : '';
      }, [nodes]);

      const activeId = hoveredId || selectedId;
      const inspectedNode = nodes.find(n => n.id === (selectedId || hoveredId || defaultFocusId)) || null;
      const nodeById = React.useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);

      const connectedSet = React.useMemo(() => {
        if (!activeId) return null;
        const set = new Set([activeId]);
        for (const e of edges) {
          if (e.from === activeId) set.add(e.to);
          if (e.to === activeId) set.add(e.from);
        }
        return set;
      }, [activeId, edges]);

      const layout = React.useMemo(
        () => computeGraphLayout(nodes, edges, width),
        [nodes, edges, width],
      );
      const paths = React.useMemo(() => edges.map(edge => {
        const from = layout.positions.get(edge.from);
        const to = layout.positions.get(edge.to);
        return from && to ? edgePathInfo(from, to, edge.kind, layout) : null;
      }), [edges, layout]);
      const edgeLabels = React.useMemo(() => placeEdgeLabels(edges, paths, layout), [edges, paths, layout]);

      const inspectedEdges = React.useMemo(() => {
        if (!inspectedNode) return [];
        return edges.filter(e => e.from === inspectedNode.id || e.to === inspectedNode.id);
      }, [inspectedNode, edges]);

      const markerSuffix = svgUidRef.current;

      const zoom = zoomPercent / 100;
      const frame = h('div', {
          ref: containerRef,
          className: 'iprs-graph-frame',
          style: wide ? { width: layout.width + 'px', height: layout.height + 'px', transform: `scale(${zoom})` } : { height: layout.height + 'px' },
          onClick: () => setSelectedId(''),
        },
        h('svg', {
          className: 'iprs-graph-svg',
          width: layout.width,
          height: layout.height,
          viewBox: `0 0 ${layout.width} ${layout.height}`,
          style: { width: layout.width + 'px', height: layout.height + 'px' },
        },
        h('defs', null,
          ['shifts', 'supports', 'derives'].map(k =>
            h('marker', {
              key: k,
              id: `iprs-arr-${markerSuffix}-${k}`,
              viewBox: '0 0 10 10',
              refX: '8.5',
              refY: '5',
              markerWidth: '5.5',
              markerHeight: '5.5',
              orient: 'auto-start-reverse',
            }, h('path', { d: 'M 0 1.5 L 8.5 5 L 0 8.5 z', fill: edgeStrokeColor(k) }))),
          h('marker', {
            id: `iprs-clash-dot-${markerSuffix}`,
            viewBox: '0 0 8 8',
            refX: '4',
            refY: '4',
            markerWidth: '5',
            markerHeight: '5',
          }, h('circle', { cx: '4', cy: '4', r: '3', fill: edgeStrokeColor('clashes') }))),
        edges.map((e, i) => {
          const path = paths[i];
          if (!path) return null;
          const isLinked = !activeId || e.from === activeId || e.to === activeId;
          const dash = e.kind === 'clashes' ? '5 4' : (e.kind === 'shifts' ? '3 3' : undefined);
          const isClash = e.kind === 'clashes';
          return h('path', {
            key: `edge-${i}`,
            d: path.d,
            fill: 'none',
            stroke: edgeStrokeColor(e.kind),
            strokeWidth: activeId && isLinked ? 2 : 1.5,
            strokeDasharray: dash,
            opacity: activeId ? (isLinked ? 0.96 : 0.2) : 0.88,
            markerStart: isClash ? `url(#iprs-clash-dot-${markerSuffix})` : undefined,
            markerEnd: isClash ? `url(#iprs-clash-dot-${markerSuffix})` : `url(#iprs-arr-${markerSuffix}-${e.kind})`,
          });
        })),
        h('div', { className: 'iprs-graph-nodes' },
          edges.map((e, i) => {
            const label = edgeLabels.get(i);
            const isLinked = !activeId || e.from === activeId || e.to === activeId;
            if (!label || !isLinked) return null;
            return h('span', {
              key: `elabel-${i}`,
              className: 'iprs-edge-pill',
              'data-kind': e.kind,
              style: { left: label.x + 'px', top: label.y + 'px', width: label.width + 'px' },
              title: e.label,
            }, e.label);
          }),
          nodes.map((node, i) => {
            const box = layout.positions.get(node.id);
            if (!box) return null;
            const primarySp = Array.isArray(node.speakers) && node.speakers.length > 0 ? node.speakers[0] : '';
            const accent = seatAccentFor(accentMap, primarySp, i);
            const isSelected = selectedId === node.id;
            const isDimmed = Boolean(connectedSet && !connectedSet.has(node.id));
            return h('button', {
              key: node.id,
              type: 'button',
              className: 'iprs-gnode',
              'data-kind': node.kind,
              'data-selected': String(isSelected),
              'data-dimmed': String(isDimmed),
              style: {
                left: box.cx + 'px',
                top: box.cy + 'px',
                width: box.w + 'px',
                height: box.h + 'px',
                '--iprs-accent': accent,
              },
              onMouseEnter: () => setHoveredId(node.id),
              onMouseLeave: () => setHoveredId(''),
              onClick: (ev) => {
                ev.stopPropagation();
                setSelectedId(prev => (prev === node.id ? '' : node.id));
              },
            },
            h('div', { className: 'iprs-gnode-top' },
              h('span', { className: 'iprs-gnode-kind' }, t(`nodeKind.${node.kind || 'position'}`)),
              node.status && node.status !== 'steady'
                ? h('span', { className: 'iprs-gnode-status', 'data-status': node.status }, t(`nodeStatus.${node.status}`))
                : null),
            h('div', { className: 'iprs-gnode-label', title: node.label }, node.label),
            h('div', { className: 'iprs-gnode-foot' },
              (node.speakers || []).slice(0, 3).map(spId => {
                const spName = speakerNameById.get(spId) || spId;
                const spAcc = seatAccentFor(accentMap, spId, i);
                return h('span', {
                  key: spId,
                  className: 'iprs-gnode-avatar',
                  style: { '--iprs-accent': spAcc },
                  title: spName,
                }, monogramOf(spName));
              })));
          })));

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        wide ? h('div', { className: 'iprs-zoom-controls', role: 'group', 'aria-label': t('graphZoom') },
          h('button', {
            type: 'button', className: 'iprs-link-btn', 'aria-label': t('zoomOut'),
            'aria-disabled': zoomPercent === 75,
            onClick: () => setZoomPercent(percent => Math.max(75, percent - 25)),
          }, '−'),
          h('button', {
            type: 'button', className: 'iprs-link-btn', title: t('zoomReset'),
            'aria-label': `${t('zoomReset')} · ${zoomPercent}%`,
            onClick: () => {
              setZoomPercent(100);
              viewportRef.current?.scrollTo(0, 0);
            },
          }, `${zoomPercent}%`),
          h('button', {
            type: 'button', className: 'iprs-link-btn', 'aria-label': t('zoomIn'),
            'aria-disabled': zoomPercent === 200,
            onClick: () => setZoomPercent(percent => Math.min(200, percent + 25)),
          }, '+')) : null,
        wide ? graphViewport(frame, { zoom, width: layout.width, height: layout.height, viewportRef, dragRef, t }) : frame,

        h('div', { className: 'iprs-graph-legend' },
          h('div', { className: 'iprs-legend-items' },
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'derives' }), t('edgeKind.derives')),
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'supports' }), t('edgeKind.supports')),
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'clashes' }), t('edgeKind.clashes')),
            h('span', { className: 'iprs-legend-item' }, h('span', { className: 'iprs-legend-line', 'data-kind': 'shifts' }), t('edgeKind.shifts'))),
          !selectedId && !hoveredId ? h('span', { className: 'iprs-hint-muted' }, t('inspectorDefaultHint')) : null),

        inspectedNode
          ? h('div', { className: 'iprs-inspector' },
              h('div', { className: 'iprs-inspector-head' },
                h('span', { className: 'iprs-inspector-title' }, inspectedNode.label),
                h('span', { className: 'iprs-tag', 'data-tone': inspectedNode.kind === 'tension' ? 'warn' : (inspectedNode.kind === 'synthesis' ? 'done' : 'neutral') },
                  t(`nodeKind.${inspectedNode.kind || 'position'}`))),
              inspectedNode.detail
                ? h('p', { className: 'iprs-inspector-detail' }, inspectedNode.detail)
                : null,
              inspectedEdges.length > 0
                ? h('div', { className: 'iprs-inspector-rels' },
                    inspectedEdges.map((e, idx) => {
                      const otherId = e.from === inspectedNode.id ? e.to : e.from;
                      const otherLabel = nodeById.get(otherId)?.label || otherId;
                      const sym = e.kind === 'clashes' ? '⇄' : (e.from === inspectedNode.id ? '→' : '←');
                      return h('div', { key: 'rel-' + idx },
                        `${sym} ${t(`edgeKind.${e.kind}`)}${e.label ? ` (${e.label})` : ''}: ${otherLabel}`);
                    }))
                : null,
              Array.isArray(inspectedNode.speakers) && inspectedNode.speakers.length > 0
                ? h('div', { className: 'iprs-inspector-links' },
                    inspectedNode.speakers.map((spId, idx) => {
                      const spName = speakerNameById.get(spId) || spId;
                      const acc = seatAccentFor(accentMap, spId, idx);
                      return h('button', {
                        key: spId,
                        type: 'button',
                        className: 'iprs-link-btn',
                        style: { '--iprs-accent': acc },
                        onClick: () => onFilterSpeaker(spId),
                      }, `${spName} · ${t('filterBySpeaker')}`);
                    }))
                : null)
          : null);
    }
