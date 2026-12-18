/**
 * The chart toolbar's Break out menu (#81): split some x categories into
 * separate bars by conditions, e.g. Submitted into "This week", "Last week"
 * and "Older", shown next to the other categories on the same chart.
 */
import type { ChartBreakout, ChartBreakoutPart, Column, Row } from '@lensiq/shared';
import { Field, Popover, fieldClass, smallButton } from '../../components/ui';
import { breakoutChoices } from '../chart';
import { FilterList, newFilter } from './FilterMenu';

/** Most break-outs per chart and parts per break-out; the API enforces the same. */
export const MAX_BREAKOUTS = 10;
export const MAX_PARTS = 8;

let seq = 0;
/**
 * A new unique ID for a break-out or part.
 * @returns The ID.
 */
const newId = () => `b${Date.now().toString(36)}${(seq++).toString(36)}`;

interface Props {
  /** The x-axis column; null when none is chosen. */
  xColumn: Column | null;
  columns: Column[];
  rows: Row[];
  breakouts: ChartBreakout[];
  onChange: (breakouts: ChartBreakout[]) => void;
}

/**
 * Break out menu: a list of break-outs, each with the categories it splits
 * and its parts (a name and conditions, tried in order).
 * @param props.xColumn The chart's x-axis column.
 * @param props.columns The database's columns (for conditions).
 * @param props.rows The database's rows (for condition values and text categories).
 * @param props.breakouts The saved break-outs.
 * @param props.onChange Called with the new list; the caller saves the view.
 * @returns The toolbar button and its menu.
 */
export function BreakoutMenu({ xColumn, columns, rows, breakouts, onChange }: Props) {
  const choices = xColumn ? breakoutChoices(xColumn, rows) : [];
  const label = breakouts.length ? `Break out (${breakouts.length})` : 'Break out';

  /**
   * Replaces one break-out.
   * @param i Its index.
   * @param patch The fields to change.
   */
  const set = (i: number, patch: Partial<ChartBreakout>) => onChange(breakouts.map((b, j) => (j === i ? { ...b, ...patch } : b)));

  /**
   * A new part with one starting condition.
   * @param n How many parts the break-out has already, for its default name.
   * @returns The part.
   */
  const newPart = (n: number): ChartBreakoutPart => {
    const f = newFilter(columns, rows);
    return { id: newId(), name: `Part ${n + 1}`, filters: f ? [f] : [], filterMode: 'and' };
  };

  return (
    <Popover label={label} active={breakouts.length > 0}>
      {() => (
        <div className="space-y-3" aria-label="Break-outs">
          {(!xColumn || choices.length === 0) && (
            <p className="text-slate-500">
              Choose a non-date property for the x-axis to break its categories out.
              {breakouts.length > 0 ? ' Saved break-outs do nothing on this axis; remove them below if you no longer need them.' : ''}
            </p>
          )}
          {(xColumn && choices.length > 0) || breakouts.length > 0 ? (
            <>
              {breakouts.length === 0 && (
                <p className="text-slate-500">
                  Split a category into separate bars, like Submitted into “This week”, “Last week” and “Older”. The other categories stay as they are.
                </p>
              )}
              {breakouts.map((b, i) => {
                const chosen = new Set(b.categories);
                /**
                 * Replaces one part of this break-out.
                 * @param k The part's index.
                 * @param patch The fields to change.
                 */
                const setPart = (k: number, patch: Partial<ChartBreakoutPart>) => set(i, { parts: b.parts.map((p, j) => (j === k ? { ...p, ...patch } : p)) });
                /**
                 * Moves a part up or down.
                 * @param k The part's index.
                 * @param by -1 for up, 1 for down.
                 */
                const movePart = (k: number, by: number) => {
                  const parts = [...b.parts];
                  const [p] = parts.splice(k, 1);
                  parts.splice(k + by, 0, p!);
                  set(i, { parts });
                };
                return (
                  <fieldset key={b.id} className="space-y-2 rounded-md border border-slate-200 p-2 dark:border-slate-700" aria-label={`Break-out ${i + 1}`}>
                    <legend className="sr-only">Break-out {i + 1}</legend>
                    {/* Not a <Field>: that is a <label>, and a label around these checkboxes' own labels would undo each click. */}
                    {xColumn && choices.length > 0 && (
                    <div>
                      <p className="mb-1 text-xs font-medium text-slate-500">Split these {xColumn.name} values</p>
                      <div className="max-h-40 space-y-0.5 overflow-auto" role="group" aria-label="Categories to split">
                        {choices.map((c) => (
                          <label key={c.key} className="flex min-h-8 items-center gap-2">
                            <input
                              type="checkbox"
                              className="accent-sky-600"
                              checked={chosen.has(c.key)}
                              onChange={(e) => set(i, { categories: e.target.checked ? [...b.categories, c.key] : b.categories.filter((k) => k !== c.key) })}
                            />
                            {c.label}
                          </label>
                        ))}
                      </div>
                    </div>
                    )}
                    <p className="text-xs text-slate-500">Each row goes into the first part it matches. A part with no conditions takes the rest; rows left over show as “other”.</p>
                    {b.parts.map((p, k) => (
                      <fieldset key={p.id} className="space-y-2 rounded-md bg-slate-50 p-2 dark:bg-slate-800/60" aria-label={`Part ${k + 1}`}>
                        <legend className="sr-only">Part {k + 1}</legend>
                        <Field label="Part name">
                          <input aria-label="Part name" className={fieldClass} value={p.name} maxLength={60} onChange={(e) => setPart(k, { name: e.target.value })} />
                        </Field>
                        <FilterList
                          columns={columns}
                          rows={rows}
                          filters={p.filters}
                          filterMode={p.filterMode}
                          onChange={(filters, filterMode) => setPart(k, { filters, filterMode })}
                          empty="No conditions: this part takes every row that's left."
                          matchLabel="Put rows here that match"
                          addLabel="+ Add condition"
                          noun="condition"
                        />
                        <div className="flex justify-end gap-1">
                          <button type="button" aria-label="Move part up" className={smallButton} disabled={k === 0} onClick={() => movePart(k, -1)}>
                            ↑
                          </button>
                          <button type="button" aria-label="Move part down" className={smallButton} disabled={k === b.parts.length - 1} onClick={() => movePart(k, 1)}>
                            ↓
                          </button>
                          <button type="button" className={`${smallButton} text-red-700 dark:text-red-400`} onClick={() => set(i, { parts: b.parts.filter((_, j) => j !== k) })}>
                            Remove part
                          </button>
                        </div>
                      </fieldset>
                    ))}
                    <div className="flex justify-between gap-1">
                      <button type="button" className={smallButton} disabled={b.parts.length >= MAX_PARTS} onClick={() => set(i, { parts: [...b.parts, newPart(b.parts.length)] })}>
                        + Add part
                      </button>
                      <button type="button" className={`${smallButton} text-red-700 dark:text-red-400`} onClick={() => onChange(breakouts.filter((_, j) => j !== i))}>
                        Remove break-out
                      </button>
                    </div>
                  </fieldset>
                );
              })}
              {xColumn && choices.length > 0 && (
              <button
                type="button"
                className={smallButton}
                disabled={breakouts.length >= MAX_BREAKOUTS}
                onClick={() => onChange([...breakouts, { id: newId(), categories: [], parts: [newPart(0)] }])}
              >
                + Add break-out
              </button>
              )}
            </>
          ) : null}
        </div>
      )}
    </Popover>
  );
}
