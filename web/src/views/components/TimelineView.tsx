import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import type { Column, Row, TimelineConfig, TimelineZoom } from '@lensiq/shared';
import { api } from '../../api';
import { useIsDesktop } from '../../hooks';
import { useOtherDatabaseRows } from '../../useDatabaseRows';
import { MARKER_DEFAULT, ZOOM_LEVELS, axisTicks, buildTimeline, chartWidth, stepZoom, zoomLabel, type OverlayInput, type TimelineBar, type TimelineMarker } from '../timeline';

const AXIS_H = 28;
const SUB_H = 24;
const BAR_H = 18;
const LANE_PAD = 4;
/** Distance between the centers of markers that share a spot (stacked or side by side). */
const MARKER_STEP = 12;

interface Props {
  databaseId: string;
  columns: Column[];
  rows: Row[];
  config: TimelineConfig;
  onOpenRow: (rowId: string) => void;
  compact?: boolean;
  /** Saves a new zoom level (#82); without it (dashboard tiles) the zoom buttons are hidden. */
  onZoom?: (zoom: TimelineZoom) => void;
}

interface Tip {
  x: number;
  y: number;
  /** Shown under the target (when it's near the top of the screen). */
  below: boolean;
  content: ReactNode;
  pinned: boolean;
}

/**
 * Width of an element, kept up to date. A callback ref, so it follows the element when it first appears.
 * @returns The callback ref, the width in pixels, and the element.
 */
function useWidth(): [(el: HTMLDivElement | null) => void, number, HTMLDivElement | null] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width, el];
}

/**
 * Timeline (#69): one bar per row over time, grouped into lanes, with point
 * markers from other databases. Lane names stay on the left and the axis on
 * top while the chart scrolls; hover or tap shows details, and clicking a
 * bar opens its row.
 */
export function TimelineView({ databaseId, columns, rows, config, onOpenRow, compact, onZoom }: Props) {
  const isDesktop = useIsDesktop();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [scrollRef, width, scrollEl] = useWidth();
  /** Where the middle of the visible chart was (0..1 of its width) before a zoom, to keep it there after. */
  const zoomAnchor = useRef<number | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  const laneColumn = columns.find((c) => c.id === config.laneBy);
  const titles = useQuery({
    queryKey: ['relations', databaseId, laneColumn?.id],
    queryFn: () => api.relationOptions(databaseId, laneColumn!.id),
    enabled: laneColumn?.type === 'relation',
    staleTime: 5 * 60_000,
  });
  const overlayList = config.overlays ?? [];
  const overlayQueries = useOtherDatabaseRows(overlayList.map((o) => o.databaseId));
  const overlayInputs: OverlayInput[] = [];
  const missingOverlays: string[] = [];
  overlayList.forEach((overlay, i) => {
    const q = overlayQueries[i];
    if (q?.data) overlayInputs.push({ overlay, columns: q.data.database.schema.columns, rows: q.data.rows });
    else if (q?.isError) missingOverlays.push(overlay.id);
  });
  const overlayKey = overlayQueries.map((q) => q.dataUpdatedAt).join(',');
  /** Each overlay's database name and whether it marks more than one relation (then markers name their role). */
  const overlayInfo = new Map(overlayInputs.map((o) => [o.overlay.id, { name: overlayQueries[overlayList.indexOf(o.overlay)]?.data?.database.name ?? 'Overlay', roles: o.overlay.lanes.length > 1 }]));

  const laneTitles = useMemo(() => new Map((titles.data?.options ?? []).map((o) => [o.id, o.title])), [titles.data]);
  const model = useMemo(
    () => buildTimeline({ rows, columns, config, laneTitles, overlays: overlayInputs }),
    // overlayInputs is rebuilt every render; overlayKey says when its data changed.
    [rows, columns, config, laneTitles, overlayKey],
  );

  // Close a pinned tip on Escape or a click elsewhere.
  useEffect(() => {
    if (!tip?.pinned) return;
    const close = (e: Event) => {
      if (e instanceof globalThis.KeyboardEvent && e.key !== 'Escape') return;
      if (e.type === 'pointerdown' && (e.target as Element).closest?.('[data-timeline-marker]')) return;
      setTip(null);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
    };
  }, [tip?.pinned]);

  // After a zoom (#82), scroll so the spot that was in the middle stays in the middle.
  useLayoutEffect(() => {
    const ratio = zoomAnchor.current;
    if (!scrollEl || ratio === null) return;
    zoomAnchor.current = null;
    scrollEl.scrollLeft = Math.max(0, ratio * scrollEl.scrollWidth - scrollEl.clientWidth / 2);
  }, [config.zoom, scrollEl]);

  const startColumn = columns.find((c) => c.id === config.start);
  if (!startColumn) {
    return (
      <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-500 dark:border-slate-700">
        Choose a start property in <strong>Timeline settings</strong>.
      </p>
    );
  }

  const labelW = isDesktop ? 168 : 104;
  const domain = model.domain;
  const span = domain ? domain.to - domain.from : 1;
  const available = Math.max(200, (width || 800) - labelW - 2);
  // Short year ranges (a roadmap) get room for month ticks; long ones (a century) at least a few pixels a year.
  const zoom = config.zoom ?? 1;
  const chartW = chartWidth({ available, span, yearAxis: model.yearAxis, zoom });
  const x = (v: number) => (domain ? ((v - domain.from) / span) * chartW : 0);
  // A bar's box, clipped to the axis where a range cuts through it. Only the minimum
  // width of a point bar is nudged inward, so one at the axis end stays visible.
  const barBox = (b: { from: number; to: number }) => {
    const x1 = Math.max(0, x(b.from));
    const x2 = Math.min(chartW, x(b.to));
    const w = Math.max(3, x2 - x1 - 1);
    return { bx: Math.max(0, Math.min(x1, chartW - w)), bw: w };
  };
  const ticks = domain ? axisTicks(domain, model.yearAxis, Math.max(2, Math.floor(chartW / 64))) : [];
  // Stacked markers can reach past their sub-row: a lane grows above or below to keep them inside.
  const stacked = (config.markerOverlap ?? 'stack') === 'stack';
  const laneTops: number[] = [];
  const laneHeights: number[] = [];
  const laneExtraTop: number[] = [];
  let bodyH = 0;
  for (const lane of model.lanes) {
    let top = 0;
    let bottom = 0;
    if (stacked) {
      for (const m of lane.markers) {
        const reach = ((m.stackSize - 1) / 2) * MARKER_STEP + 7; // the outermost marker's halo
        top = Math.max(top, reach - (LANE_PAD + m.sub * SUB_H + SUB_H / 2));
        bottom = Math.max(bottom, reach - ((lane.rows - m.sub - 1) * SUB_H + SUB_H / 2 + LANE_PAD));
      }
    }
    const height = lane.rows * SUB_H + LANE_PAD * 2 + Math.ceil(top) + Math.ceil(bottom);
    laneTops.push(bodyH);
    laneExtraTop.push(Math.ceil(top));
    laneHeights.push(height);
    bodyH += height;
  }
  const rowY = (laneIndex: number, sub: number) => laneTops[laneIndex]! + laneExtraTop[laneIndex]! + LANE_PAD + sub * SUB_H + (SUB_H - BAR_H) / 2;

  const showTip = (el: Element, content: ReactNode, pinned = false) => {
    const r = el.getBoundingClientRect();
    const below = r.top < 90;
    setTip({ x: r.left + Math.min(r.width, 240) / 2, y: below ? r.bottom : r.top, below, content, pinned });
  };
  const hideTip = () => setTip((t) => (t?.pinned ? t : null));
  const activate = (e: KeyboardEvent, run: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      run();
    }
  };

  const barTip = (b: TimelineBar, laneTitle: string) => (
    <>
      <span className="block font-semibold">{b.label}</span>
      <span className="block">{b.span}</span>
      {laneColumn && <span className="block text-slate-300">{laneTitle}</span>}
      {b.marker && <span className="block">◆ {b.marker}</span>}
    </>
  );
  const markerTip = (m: TimelineMarker) => (
    <>
      <span className="block font-semibold">{m.label}</span>
      <span className="block">
        {[m.atText, overlayInfo.get(m.overlayId)?.roles ? m.role : null, m.colorName].filter(Boolean).join(' · ')}
      </span>
    </>
  );
  const groupTip = (members: TimelineMarker[]) => (
    <>
      <span className="block text-slate-300">
        {members.length} events · {members[0]!.atText}
      </span>
      {members.map((m) => (
        <span key={`${m.overlayId}:${m.row.id}:${m.role}`} className="mt-1 block">
          <span className="block font-semibold">{m.label}</span>
          {(overlayInfo.get(m.overlayId)?.roles || m.colorName) && (
            <span className="block">{[overlayInfo.get(m.overlayId)?.roles ? m.role : null, m.colorName].filter(Boolean).join(' · ')}</span>
          )}
        </span>
      ))}
    </>
  );
  const overlap = config.markerOverlap ?? 'stack';

  // Legend: each overlay relation's marker style (● Winner, ○ Loser, or the overlay's name),
  // each marker color in use (● Launch), and the bar start marker.
  const legend: { key: string; style: 'filled' | 'hollow' | 'marker' | 'color'; label: string; color?: string }[] = [];
  const seenLegend = new Set<string>();
  const addLegend = (entry: (typeof legend)[number]) => {
    if (seenLegend.has(entry.key)) return;
    seenLegend.add(entry.key);
    legend.push(entry);
  };
  const markers = model.lanes.flatMap((l) => l.markers);
  for (const m of markers) {
    const info = overlayInfo.get(m.overlayId);
    addLegend({ key: `${m.overlayId}:${m.role}:${m.style}`, style: m.style, label: info?.roles ? m.role : (info?.name ?? m.role) });
  }
  for (const m of markers) if (m.colorName) addLegend({ key: `color:${m.color}:${m.colorName}`, style: 'color', label: m.colorName, color: m.color });
  if (model.lanes.some((l) => l.bars.some((b) => b.marker))) {
    addLegend({ key: 'marker', style: 'marker', label: columns.find((c) => c.id === config.marker)?.name ?? 'Marker' });
  }

  const empty = model.lanes.length === 0;

  /**
   * Zooms one level in or out and saves it (#82), remembering the middle of the view.
   * @param by 1 to zoom in, -1 to zoom out.
   */
  const zoomBy = (by: 1 | -1) => {
    const next = stepZoom(config.zoom, by);
    if (next === zoom || !onZoom) return;
    if (scrollEl && scrollEl.scrollWidth > 0) zoomAnchor.current = (scrollEl.scrollLeft + scrollEl.clientWidth / 2) / scrollEl.scrollWidth;
    onZoom(next);
  };
  const zoomButton =
    'flex min-h-11 min-w-11 items-center justify-center rounded-md border border-slate-300 text-base text-slate-700 hover:bg-slate-100 disabled:opacity-40 md:min-h-8 md:min-w-8 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800';

  return (
    <div className={`flex flex-col gap-2 ${compact ? 'md:min-h-0 md:flex-1' : ''}`} data-testid="timeline">
      {onZoom && !empty && (
        <div className="flex items-center gap-1 self-end" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" className={zoomButton} disabled={zoom === ZOOM_LEVELS[0]} onClick={() => zoomBy(-1)}>
            −
          </button>
          <span className="min-w-10 text-center text-sm text-slate-600 tabular-nums dark:text-slate-300" data-testid="timeline-zoom">
            {zoomLabel(zoom)}
          </span>
          <button type="button" aria-label="Zoom in" className={zoomButton} disabled={zoom === ZOOM_LEVELS.at(-1)} onClick={() => zoomBy(1)}>
            +
          </button>
        </div>
      )}
      <div
        ref={scrollRef}
        data-testid="timeline-scroll"
        className={`timeline-scroll overflow-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${compact ? 'max-h-[60vh] md:max-h-none md:min-h-0' : 'max-h-[75vh]'}`}
      >
        {empty ? (
          <p className="p-8 text-center text-sm text-slate-500">{rows.length === 0 ? 'No rows to show.' : 'Nothing to show in this range.'}</p>
        ) : (
          <div style={{ width: labelW + chartW }} className="relative">
            {/* Axis: sticks to the top while the lanes scroll. */}
            <div className="sticky top-0 z-20 flex bg-white dark:bg-slate-900" style={{ height: AXIS_H }}>
              <div className="sticky left-0 z-30 shrink-0 border-r border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" style={{ width: labelW }} />
              <svg width={chartW} height={AXIS_H} className="shrink-0 border-b border-slate-200 dark:border-slate-800" aria-hidden>
                {ticks.map((t) => (
                  <g key={t.at} transform={`translate(${x(t.at)},0)`}>
                    <line y1={AXIS_H - 6} y2={AXIS_H} stroke="var(--chart-axis)" />
                    <text y={AXIS_H - 10} x={3} fontSize={11} fill="var(--chart-axis)">
                      {t.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
            <div className="flex">
              {/* Lane names: stick to the left while the chart scrolls sideways. */}
              <ul className="sticky left-0 z-10 shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" style={{ width: labelW }} aria-label="Lanes">
                {model.lanes.map((lane, li) => (
                  <li
                    key={lane.key}
                    title={lane.title}
                    className="flex items-center truncate border-b border-slate-100 px-2 text-xs font-medium dark:border-slate-800"
                    style={{ height: laneHeights[li] }}
                  >
                    <span className="truncate">{lane.title}</span>
                  </li>
                ))}
              </ul>
              <svg width={chartW} height={bodyH} className="shrink-0" role="group" aria-label={`Timeline by ${startColumn.name}`}>
                <defs>
                  {model.lanes.flatMap((lane, li) =>
                    lane.bars.map((b, bi) => (
                      <clipPath key={`${lane.key}-${bi}`} id={`${uid}-c${li}-${bi}`}>
                        <rect x={barBox(b).bx} y={rowY(li, b.sub)} width={Math.max(0, barBox(b).bw - 1)} height={BAR_H} />
                      </clipPath>
                    )),
                  )}
                </defs>
                {ticks.map((t) => (
                  <line key={t.at} x1={x(t.at)} x2={x(t.at)} y1={0} y2={bodyH} stroke="var(--chart-grid)" />
                ))}
                {model.lanes.map((lane, li) => (
                  <line key={lane.key} x1={0} x2={chartW} y1={laneTops[li]! + laneHeights[li]! - 0.5} y2={laneTops[li]! + laneHeights[li]! - 0.5} stroke="var(--chart-grid)" />
                ))}
                {model.lanes.flatMap((lane, li) =>
                  lane.bars.map((b, bi) => {
                    const { bx, bw } = barBox(b);
                    const by = rowY(li, b.sub);
                    return (
                      <g
                        key={`${lane.key}:${b.row.id}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${b.label}, ${b.span}${laneColumn ? `, ${lane.title}` : ''}`}
                        data-testid="timeline-bar"
                        className="cursor-pointer outline-none focus-visible:[&>rect]:stroke-sky-500 focus-visible:[&>rect]:stroke-2"
                        onClick={() => onOpenRow(b.row.id)}
                        onKeyDown={(e) => activate(e, () => onOpenRow(b.row.id))}
                        onMouseEnter={(e) => showTip(e.currentTarget, barTip(b, lane.title))}
                        onMouseLeave={hideTip}
                        onFocus={(e) => showTip(e.currentTarget, barTip(b, lane.title))}
                        onBlur={hideTip}
                      >
                        <rect x={bx} y={by} width={bw} height={BAR_H} rx={3} fill={b.color} />
                        {bw > 24 && (
                          <text x={bx + 4} y={by + BAR_H / 2} dominantBaseline="central" fontSize={11} fill={b.textColor} clipPath={`url(#${uid}-c${li}-${bi})`} pointerEvents="none">
                            {b.label}
                          </text>
                        )}
                        {b.marker && (
                          <path d={`M${bx} ${by - 3} l4 4 l-4 4 l-4 -4 z`} fill="var(--chart-total)" stroke="var(--chart-surface)" strokeWidth={1} data-testid="timeline-change-marker">
                            <title>{b.marker}</title>
                          </path>
                        )}
                      </g>
                    );
                  }),
                )}
                {model.lanes.flatMap((lane, li) => {
                  // Markers at the same spot: stacked, side by side, or one grouped marker listing them all.
                  const spots = new Map<string, TimelineMarker[]>();
                  for (const m of lane.markers) spots.set(`${m.at}:${m.sub}`, [...(spots.get(`${m.at}:${m.sub}`) ?? []), m]);
                  return lane.markers.map((m, mi) => {
                    if (overlap === 'group' && m.stackIndex > 0) return null;
                    const members = overlap === 'group' ? spots.get(`${m.at}:${m.sub}`)! : [m];
                    const shared = m.stackSize > 1 && overlap !== 'group';
                    const shift = shared ? (m.stackIndex - (m.stackSize - 1) / 2) * MARKER_STEP : 0;
                    // Side by side: the whole group moves inward at the axis ends, keeping its spacing.
                    const half = ((m.stackSize - 1) / 2) * MARKER_STEP + 7;
                    const center = overlap === 'side' && shared && chartW > 2 * half ? Math.min(Math.max(x(m.at), half), chartW - half) : x(m.at);
                    const cx = center + (overlap === 'side' ? shift : 0);
                    const cy = rowY(li, m.sub) + BAR_H / 2 + (overlap === 'stack' ? shift : 0);
                    const content = members.length > 1 ? groupTip(members) : markerTip(m);
                    const label =
                      members.length > 1
                        ? `${members.length} events at ${m.atText}: ${members.map((g) => g.label).join('; ')}: ${lane.title}`
                        : `${m.label}, ${m.atText}, ${m.role}: ${lane.title}`;
                    const open = () => showTip(document.querySelector(`[data-marker-id="${uid}-${li}-${mi}"]`) ?? document.body, content, true);
                    return (
                      <g
                        key={`${lane.key}:${m.overlayId}:${m.row.id}:${m.style}:${m.role}`}
                        role="button"
                        tabIndex={0}
                        aria-label={label}
                        data-timeline-marker
                        data-marker-id={`${uid}-${li}-${mi}`}
                        data-testid="timeline-marker"
                        data-style={m.style}
                        className="cursor-pointer outline-none"
                        onClick={open}
                        onKeyDown={(e) => activate(e, open)}
                        onMouseEnter={(e) => showTip(e.currentTarget, content)}
                        onMouseLeave={hideTip}
                        onFocus={(e) => showTip(e.currentTarget, content)}
                        onBlur={hideTip}
                      >
                        {/* A larger invisible target makes small markers easy to tap; markers sharing a spot keep to their own. */}
                        <circle cx={cx} cy={cy} r={shared ? MARKER_STEP / 2 : 11} fill="transparent" />
                        {/* A light halo and a dark rim keep markers visible on any bar color. */}
                        <circle cx={cx} cy={cy} r={7} fill="var(--chart-surface)" stroke="var(--chart-total)" strokeWidth={1} />
                        <circle
                          cx={cx}
                          cy={cy}
                          r={4.5}
                          fill={m.style === 'filled' ? m.color : 'var(--chart-surface)'}
                          stroke={m.color === MARKER_DEFAULT ? 'var(--chart-total)' : m.color}
                          strokeWidth={m.style === 'filled' ? 0 : 2}
                        />
                        {members.length > 1 && (
                          <g pointerEvents="none">
                            <circle cx={cx + 7} cy={cy - 7} r={6} fill="var(--chart-total)" stroke="var(--chart-surface)" strokeWidth={1} />
                            <text x={cx + 7} y={cy - 7} textAnchor="middle" dominantBaseline="central" fontSize={9} fontWeight={600} fill="var(--chart-surface)">
                              {members.length}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  });
                })}
              </svg>
            </div>
          </div>
        )}
      </div>

      {legend.length > 0 && (
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300" aria-label="Timeline legend">
          {legend.map((l) => (
            <li key={l.key} className="flex items-center gap-1.5">
              <svg width={12} height={12} aria-hidden>
                {l.style === 'marker' ? (
                  <path d="M6 1 l5 5 l-5 5 l-5 -5 z" fill="var(--chart-total)" />
                ) : l.style === 'color' ? (
                  <rect x={1} y={1} width={10} height={10} rx={2} fill={l.color} />
                ) : (
                  <circle cx={6} cy={6} r={4.5} fill={l.style === 'filled' ? 'var(--chart-total)' : 'var(--chart-surface)'} stroke="var(--chart-total)" strokeWidth={1.5} />
                )}
              </svg>
              {l.label}
            </li>
          ))}
        </ul>
      )}
      {model.noStart > 0 && (
        <p className="text-xs text-slate-500">
          {model.noStart} {model.noStart === 1 ? 'row has' : 'rows have'} no {startColumn.name}.
        </p>
      )}
      {missingOverlays.length > 0 && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {missingOverlays.length === 1 ? 'An overlay’s database isn’t' : `${missingOverlays.length} overlays’ databases aren’t`} connected to LensIQ, so those markers are hidden.
        </p>
      )}

      {tip &&
        createPortal(
          <div
            role="tooltip"
            data-testid="timeline-tip"
            className={`pointer-events-none fixed z-50 max-w-60 -translate-x-1/2 rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow-lg dark:bg-slate-700 ${tip.below ? '' : '-translate-y-full'}`}
            style={{ left: Math.max(130, Math.min(tip.x, window.innerWidth - 130)), top: tip.below ? tip.y + 6 : tip.y - 6 }}
          >
            {tip.content}
          </div>,
          document.body,
        )}
    </div>
  );
}
