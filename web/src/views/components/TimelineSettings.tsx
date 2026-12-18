import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Column, Row, TimelineConfig, TimelineMarkerStyle, TimelineOverlay, TimelineMarkerOverlap, TimelineZoom } from '@lensiq/shared';
import { api } from '../../api';
import { Field, Popover, SelectField, Toggle, fieldClass, smallButton } from '../../components/ui';
import { useOtherDatabaseRows } from '../../useDatabaseRows';
import { columnKind } from '../query';
import { ZOOM_LEVELS } from '../timeline';
import { FilterList } from './FilterMenu';

let seq = 0;
const newId = () => `o${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * The latest value, including changes made since the last render. Settings
 * save through the query cache, which re-renders a moment later; several
 * quick changes in a row must each build on the one before, not on the
 * value from the last render.
 */
function useLatest<T>(value: T): { get: () => T; set: (next: T) => void } {
  const ref = useRef({ rendered: value, current: value });
  if (ref.current.rendered !== value) ref.current = { rendered: value, current: value };
  return { get: () => ref.current.current, set: (next: T) => void (ref.current.current = next) };
}

/** Columns usable as a position on the axis: numbers and dates, including number or date formulas and rollups. */
export function positionColumns(columns: Column[], rows: Row[]): Column[] {
  return columns.filter((c) => {
    const k = columnKind(c, rows);
    if (k === 'number' || k === 'date') return true;
    // A rollup "show original" of numbers or dates comes as a list: look at its first value.
    if (c.type !== 'rollup') return false;
    return rows.some((r) => {
      const v = r.cells[c.id];
      return v?.kind === 'list' && v.value.some((x) => (x.kind === 'number' && x.value !== null) || (x.kind === 'date' && x.value));
    });
  });
}

/** Columns that can name lanes: relations, selects, statuses, multi-selects, text and rollups. */
const laneColumns = (columns: Column[]) => columns.filter((c) => ['relation', 'select', 'status', 'multi_select', 'rich_text', 'rollup', 'formula'].includes(c.type));

/** Columns that can color bars: selects and statuses (option colors) or text holding hex colors. */
const colorColumns = (columns: Column[]) => columns.filter((c) => ['select', 'status', 'rich_text', 'formula', 'rollup'].includes(c.type));

/** A number input that saves numbers and blank (as null), and ignores anything else until it's a number. */
function NumberField({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  return (
    <Field label={label}>
      <input
        type="number"
        inputMode="decimal"
        className={fieldClass}
        value={text}
        placeholder="Fit to data"
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim() === '') onChange(null);
          else if (Number.isFinite(Number(e.target.value))) onChange(Number(e.target.value));
        }}
      />
    </Field>
  );
}

/** Timeline (#69): where bars start and end, lanes, labels, colors, markers and the axis range. */
export function TimelineSettings({ columns, rows, config, onChange }: { columns: Column[]; rows: Row[]; config: TimelineConfig; onChange: (c: TimelineConfig) => void }) {
  const latest = useLatest(config);
  const set = (patch: Partial<TimelineConfig> | ((c: TimelineConfig) => Partial<TimelineConfig>)) => {
    const current = latest.get();
    const next = { ...current, ...(typeof patch === 'function' ? patch(current) : patch) };
    latest.set(next);
    onChange(next);
  };
  const positions = positionColumns(columns, rows);
  const numbers = columns.filter((c) => columnKind(c, rows) === 'number' || (c.type === 'rollup' && positions.includes(c)));
  const startKind = (() => {
    const c = columns.find((x) => x.id === config.start);
    return c ? columnKind(c, rows) : null;
  })();
  const labels = new Set(config.label ?? []);
  const yearRange = startKind === 'date' || (config.numberScale ?? 'whole') === 'whole';
  const textColumns = columns.filter((c) => c.type !== 'relation' && c.type !== 'files' && c.type !== 'unsupported');
  const options = (list: Column[], none: string) => [{ value: '', label: none }, ...list.map((c) => ({ value: c.id, label: c.name }))];

  return (
    <Popover label="Timeline settings">
      {() => (
        <div className="grid grid-cols-2 gap-3" aria-label="Timeline settings">
          <SelectField label="Start" value={config.start} options={options(positions, positions.length ? 'Choose a property' : 'No number or date properties')} onChange={(start) => set({ start })} />
          <SelectField label="End" value={config.end} options={options(positions, 'None')} onChange={(end) => set({ end })} />
          {config.end && <p className="col-span-2 -mt-2 text-xs text-slate-500">A blank end means ongoing: the bar runs to now.</p>}
          {startKind !== 'date' && (
            <div className="col-span-2">
              <SelectField
                label="Numbers are"
                value={config.numberScale ?? 'whole'}
                options={[
                  { value: 'whole', label: 'Whole years (end year included)' },
                  { value: 'decimal', label: 'Decimals (exact values)' },
                ]}
                onChange={(numberScale) => set({ numberScale: numberScale ?? 'whole' })}
              />
            </div>
          )}
          <SelectField label="Lanes by" value={config.laneBy} options={options(laneColumns(columns), 'One lane per row')} onChange={(laneBy) => set({ laneBy })} />
          <SelectField label="Lane order" value={config.laneOrder} options={options(numbers, 'By name')} onChange={(laneOrder) => set({ laneOrder })} />
          <SelectField label="Bar color" value={config.color} options={options(colorColumns(columns), 'Palette')} onChange={(color) => set({ color })} />
          <SelectField label="Marker at start" value={config.marker} options={options(textColumns.filter((c) => c.type !== 'title'), 'None')} onChange={(marker) => set({ marker })} />
          <div className="col-span-2">
            <SelectField
              label="Zoom"
              value={String(config.zoom ?? 1)}
              options={ZOOM_LEVELS.map((z) => ({ value: String(z), label: z === 1 ? 'Fit to width' : `${z}× wider (scrolls sideways)` }))}
              onChange={(v) => set({ zoom: (Number(v) || 1) as TimelineZoom })}
            />
          </div>
          <NumberField label={yearRange ? 'From year' : 'From'} value={config.range?.from ?? null} onChange={(from) => set((c) => ({ range: { from, to: c.range?.to ?? null } }))} />
          <NumberField label={yearRange ? 'To year (included)' : 'To'} value={config.range?.to ?? null} onChange={(to) => set((c) => ({ range: { from: c.range?.from ?? null, to } }))} />
          <div className="col-span-2">
            <p className="mb-1 text-xs font-medium text-slate-500">Bar label (empty: the title)</p>
            {textColumns.map((c) => (
              <Toggle
                key={c.id}
                label={c.name}
                checked={labels.has(c.id)}
                onChange={(on) => set((cur) => ({ label: on ? [...(cur.label ?? []), c.id] : (cur.label ?? []).filter((id) => id !== c.id) }))}
              />
            ))}
          </div>
          <p className="col-span-2 text-xs text-slate-500">Bar colors come from a select's option colors or a text property holding hex colors like #1D428A.</p>
        </div>
      )}
    </Popover>
  );
}

const STYLE_LABEL: Record<TimelineMarkerStyle | '', string> = { '': 'Not used', filled: 'Filled marker', hollow: 'Hollow marker' };

/** Overlays (#69): point markers from other databases, placed on lanes through relation columns. */
export function OverlaySettings({ databaseId, config, onChange }: { databaseId: string; config: TimelineConfig; onChange: (c: TimelineConfig) => void }) {
  const overlays = config.overlays ?? [];
  const databases = useQuery({ queryKey: ['databases'], queryFn: api.listDatabases });
  const latest = useLatest(config);
  const setOverlays = (update: (list: TimelineOverlay[]) => TimelineOverlay[]) => {
    const current = latest.get();
    const next = { ...current, overlays: update(current.overlays ?? []) };
    latest.set(next);
    onChange(next);
  };
  const setOverlap = (markerOverlap: TimelineMarkerOverlap) => {
    const next = { ...latest.get(), markerOverlap };
    latest.set(next);
    onChange(next);
  };
  const add = () => {
    const other = databases.data?.find((d) => d.id !== databaseId) ?? databases.data?.[0];
    if (!other) return;
    setOverlays((list) => [...list, { id: newId(), databaseId: other.id, at: null, lanes: [], label: [], colorBy: null, filters: [], filterMode: 'and' }]);
  };
  return (
    <Popover label={overlays.length ? `Overlays (${overlays.length})` : 'Overlays'} active={overlays.length > 0}>
      {() => (
        <div className="space-y-3" aria-label="Overlays">
          {overlays.length === 0 && <p className="text-slate-500">Overlays add markers from another database, such as games on each team's lane, through its relation properties.</p>}
          {overlays.length > 0 && (
            <SelectField
              label="Markers at the same spot"
              value={config.markerOverlap ?? 'stack'}
              options={[
                { value: 'stack', label: 'Stacked' },
                { value: 'side', label: 'Side by side' },
                { value: 'group', label: 'Grouped (one marker lists them all)' },
              ]}
              onChange={(v) => setOverlap((v ?? 'stack') as TimelineMarkerOverlap)}
            />
          )}
          {overlays.map((o, i) => (
            <OverlayEditor
              key={o.id}
              index={i}
              overlay={o}
              databases={databases.data ?? []}
              onChange={(update) => setOverlays((list) => list.map((x) => (x.id === o.id ? update(x) : x)))}
              onRemove={() => setOverlays((list) => list.filter((x) => x.id !== o.id))}
            />
          ))}
          {overlays.length < 10 && (
            <button type="button" className={smallButton} onClick={add} disabled={!databases.data?.length}>
              + Add overlay
            </button>
          )}
        </div>
      )}
    </Popover>
  );
}

function OverlayEditor({
  index,
  overlay,
  databases,
  onChange,
  onRemove,
}: {
  index: number;
  overlay: TimelineOverlay;
  databases: { id: string; name: string }[];
  /** Changes are functions of the overlay's latest value, so quick changes in a row all count. */
  onChange: (update: (o: TimelineOverlay) => TimelineOverlay) => void;
  onRemove: () => void;
}) {
  const [query] = useOtherDatabaseRows([overlay.databaseId]);
  const columns = query?.data?.database.schema.columns ?? [];
  const rows = query?.data?.rows ?? [];
  const set = (patch: Partial<TimelineOverlay> | ((o: TimelineOverlay) => Partial<TimelineOverlay>)) =>
    onChange((o) => ({ ...o, ...(typeof patch === 'function' ? patch(o) : patch) }));
  const styleOf = (columnId: string) => overlay.lanes.find((l) => l.columnId === columnId)?.style ?? '';
  const setStyle = (columnId: string, style: TimelineMarkerStyle | '') =>
    set((o) => {
      const rest = o.lanes.filter((l) => l.columnId !== columnId);
      return { lanes: style ? [...rest, { columnId, style }] : rest };
    });
  const known = databases.some((d) => d.id === overlay.databaseId);
  const labels = new Set(overlay.label);

  return (
    <fieldset className="space-y-2 rounded-md border border-slate-200 p-2 dark:border-slate-700">
      <legend className="px-1 text-xs font-medium text-slate-500">Overlay {index + 1}</legend>
      <SelectField
        label="Database"
        value={overlay.databaseId}
        options={[...(known ? [] : [{ value: overlay.databaseId, label: 'Not connected' }]), ...databases.map((d) => ({ value: d.id, label: d.name }))]}
        onChange={(databaseId) => databaseId && databaseId !== overlay.databaseId && set({ databaseId, at: null, lanes: [], label: [], colorBy: null, filters: [] })}
      />
      {query?.isPending && <p className="text-xs text-slate-500">Loading…</p>}
      {query?.isError && <p className="text-xs text-red-700 dark:text-red-400">{query.error.message}</p>}
      {query?.data && (
        <>
          <SelectField label="Position" value={overlay.at} options={[{ value: '', label: 'Choose a number or date' }, ...positionColumns(columns, rows).map((c) => ({ value: c.id, label: c.name }))]} onChange={(at) => set({ at })} />
          <div>
            <p className="mb-1 text-xs font-medium text-slate-500">Lanes (relations to the lane database)</p>
            {columns.filter((c) => ['relation', 'select', 'status', 'multi_select', 'rich_text'].includes(c.type)).map((c) => (
              <label key={c.id} className="flex min-h-9 items-center justify-between gap-2">
                <span>{c.name}</span>
                <select aria-label={`${c.name} marker`} className={`${fieldClass} w-40`} value={styleOf(c.id)} onChange={(e) => setStyle(c.id, e.target.value as TimelineMarkerStyle | '')}>
                  {(['', 'filled', 'hollow'] as const).map((s) => (
                    <option key={s} value={s}>
                      {STYLE_LABEL[s]}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <SelectField label="Marker color" value={overlay.colorBy} options={[{ value: '', label: 'Default' }, ...columns.filter((c) => c.type === 'select' || c.type === 'status').map((c) => ({ value: c.id, label: c.name }))]} onChange={(colorBy) => set({ colorBy })} />
          <div>
            <p className="mb-1 text-xs font-medium text-slate-500">Details (empty: the title)</p>
            {columns.filter((c) => c.type !== 'relation' && c.type !== 'files' && c.type !== 'unsupported').map((c) => (
              <Toggle key={c.id} label={c.name} checked={labels.has(c.id)} onChange={(on) => set((o) => ({ label: on ? [...o.label, c.id] : o.label.filter((id) => id !== c.id) }))} />
            ))}
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-500">Only rows that match</p>
            <FilterList columns={columns} rows={rows} filters={overlay.filters} filterMode={overlay.filterMode} onChange={(filters, filterMode) => set({ filters, filterMode })} empty="Every row is shown." />
          </div>
        </>
      )}
      <button type="button" className={`${smallButton} text-red-700 dark:text-red-400`} onClick={onRemove}>
        Remove overlay
      </button>
    </fieldset>
  );
}
