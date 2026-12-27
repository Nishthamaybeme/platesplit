import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { formatMoney, type CurrencyCode } from '../domain/currency';
import { apportionByWeights, splitEqually } from '../domain/money';
import type { CustomSplitStrategy, Friend } from '../domain/types';
import { AmountInput } from './AmountInput';
import { AvatarBadge, DietDot } from './DietBadge';
import { ModalSheet } from './ModalSheet';

interface CustomAttendeesModalProps {
  open: boolean;
  itemName: string;
  attendeeIds: string[];
  friendsById: Map<string, Friend>;
  initialSelectedIds: string[];
  initialStrategy?: CustomSplitStrategy;
  initialValues?: Record<string, number>;
  lineSubtotalPaise?: number;
  currency?: CurrencyCode;
  onClose: () => void;
  onConfirm: (
    selectedIds: string[],
    strategy: CustomSplitStrategy,
    values: Record<string, number>,
  ) => void;
}

const STRATEGIES: Array<{ id: CustomSplitStrategy; label: string }> = [
  { id: 'equal', label: 'Equal' },
  { id: 'percent', label: '%' },
  { id: 'ratio', label: 'Ratio' },
  { id: 'exact', label: 'Exact' },
];

/**
 * Popup picker opened when selecting "Custom" on a food item.
 * Supports Equal, Percentage (%), Ratio weights (e.g. 2:1:1), and Exact amounts.
 */
export function CustomAttendeesModal({
  open,
  itemName,
  attendeeIds,
  friendsById,
  initialSelectedIds,
  initialStrategy = 'equal',
  initialValues,
  lineSubtotalPaise = 0,
  currency = 'INR',
  onClose,
  onConfirm,
}: CustomAttendeesModalProps) {
  const [selected, setSelected] = useState<string[]>(initialSelectedIds);
  const [strategy, setStrategy] = useState<CustomSplitStrategy>(initialStrategy);
  const [values, setValues] = useState<Record<string, number>>({});

  useEffect(() => {
    if (open) {
      const valid = initialSelectedIds.filter((id) => attendeeIds.includes(id));
      const ids = valid.length > 0 ? valid : [...attendeeIds];
      setSelected(ids);
      setStrategy(initialStrategy);
      if (initialValues && Object.keys(initialValues).length > 0) {
        setValues({ ...initialValues });
      } else {
        setValues({});
      }
    }
  }, [open, initialSelectedIds, attendeeIds, initialStrategy, initialValues]);

  const seedDefaultsForStrategy = (nextStrategy: CustomSplitStrategy, ids: string[]) => {
    if (nextStrategy === 'equal' || ids.length === 0) {
      return {};
    }
    if (nextStrategy === 'percent') {
      const base = Math.floor((10000 / ids.length)) / 100;
      const seeded: Record<string, number> = {};
      let sum = 0;
      ids.forEach((id, idx) => {
        if (idx === ids.length - 1) {
          seeded[id] = Math.round((100 - sum) * 100) / 100;
        } else {
          seeded[id] = base;
          sum += base;
        }
      });
      return seeded;
    }
    if (nextStrategy === 'ratio') {
      const seeded: Record<string, number> = {};
      ids.forEach((id) => {
        seeded[id] = 1;
      });
      return seeded;
    }
    return splitEqually(lineSubtotalPaise, ids);
  };

  const handleSelectStrategy = (next: CustomSplitStrategy) => {
    if (next === strategy) return;
    setStrategy(next);
    if (next !== 'equal') {
      setValues(seedDefaultsForStrategy(next, selected));
    }
  };

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      if (strategy === 'ratio' && !prev.includes(id) && (values[id] ?? 0) <= 0) {
        setValues((v) => ({ ...v, [id]: 1 }));
      }
      return next;
    });
  };

  const totalPercent = useMemo(
    () => selected.reduce((sum, id) => sum + Math.max(0, Number(values[id]) || 0), 0),
    [selected, values],
  );
  const totalExact = useMemo(
    () => selected.reduce((sum, id) => sum + Math.max(0, Math.round(values[id] ?? 0)), 0),
    [selected, values],
  );
  const totalRatio = useMemo(
    () => selected.reduce((sum, id) => sum + Math.max(0, Number(values[id]) || 0), 0),
    [selected, values],
  );

  const previewShares = useMemo(() => {
    if (selected.length === 0 || lineSubtotalPaise <= 0) return {};
    if (strategy === 'equal') return splitEqually(lineSubtotalPaise, selected);
    if (strategy === 'exact') {
      const out: Record<string, number> = {};
      for (const id of selected) out[id] = Math.max(0, Math.round(values[id] ?? 0));
      return out;
    }
    return apportionByWeights(
      lineSubtotalPaise,
      selected.map((id) => ({ id, weight: Math.max(0, Number(values[id]) || 0) })),
    );
  }, [selected, strategy, values, lineSubtotalPaise]);

  const statusText = (() => {
    if (selected.length === 0) return null;
    if (strategy === 'percent') {
      const ok = Math.abs(totalPercent - 100) <= 0.05;
      return {
        ok,
        text: ok
          ? `Total: 100% ✓`
          : `Total: ${totalPercent.toFixed(1)}% (target 100% — calculator will normalize or warn)`,
      };
    }
    if (strategy === 'ratio') {
      return {
        ok: totalRatio > 0,
        text: totalRatio > 0 ? `Total parts: ${totalRatio}` : 'Enter weights > 0 for at least one person',
      };
    }
    if (strategy === 'exact') {
      const diff = totalExact - lineSubtotalPaise;
      const ok = lineSubtotalPaise === 0 || diff === 0;
      return {
        ok,
        text:
          lineSubtotalPaise === 0
            ? `Exact sum: ${formatMoney(totalExact, currency)}`
            : ok
              ? `Exact total matches ${formatMoney(lineSubtotalPaise, currency)} ✓`
              : `Entered ${formatMoney(totalExact, currency)} vs item ${formatMoney(lineSubtotalPaise, currency)} (${formatMoney(diff, currency, { signed: true })})`,
      };
    }
    return null;
  })();

  const handleConfirm = () => {
    const cleanValues: Record<string, number> = {};
    if (strategy !== 'equal') {
      for (const id of selected) {
        const raw = Number(values[id] ?? 0);
        if (raw > 0) {
          cleanValues[id] = strategy === 'exact' ? Math.round(raw) : raw;
        }
      }
    }
    onConfirm(selected, strategy, cleanValues);
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title="Who had this item?"
      subtitle={
        itemName.trim()
          ? `Split "${itemName.trim()}"${lineSubtotalPaise > 0 ? ` (${formatMoney(lineSubtotalPaise, currency)})` : ''}`
          : 'Choose attendees & split mode'
      }
    >
      <div className="space-y-3.5">
        {/* Split strategy switcher */}
        <div className="grid grid-cols-4 gap-1 rounded-xl border border-[#E6DFD5] bg-stone-100 p-1">
          {STRATEGIES.map((s) => {
            const active = strategy === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => handleSelectStrategy(s.id)}
                className={`min-h-[34px] rounded-lg px-2 text-xs font-bold transition ${
                  active
                    ? 'bg-white text-violet-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="font-bold uppercase tracking-wider text-stone-500">
            Selected ({selected.length}/{attendeeIds.length})
          </span>
          <div className="flex gap-3">
            {strategy !== 'equal' && (
              <button
                type="button"
                onClick={() => setValues(seedDefaultsForStrategy(strategy, selected))}
                className="font-bold text-violet-700 hover:underline"
              >
                Split evenly
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelected([...attendeeIds])}
              className="font-bold text-teal-700 hover:underline"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setSelected([])}
              className="font-semibold text-stone-500 hover:underline"
            >
              Clear
            </button>
          </div>
        </div>

        {statusText && (
          <div
            className={`rounded-xl border px-3 py-2 text-[11px] font-semibold ${
              statusText.ok
                ? 'border-green-200 bg-green-50 text-green-900'
                : 'border-amber-200 bg-amber-50 text-amber-950'
            }`}
          >
            {statusText.text}
          </div>
        )}

        {attendeeIds.length === 0 ? (
          <p className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-4 py-6 text-center text-xs text-stone-500">
            No attendees are checked for this outing yet.
          </p>
        ) : (
          <div className="space-y-2">
            {attendeeIds.map((id) => {
              const friend = friendsById.get(id);
              const checked = selected.includes(id);
              const share = previewShares[id] ?? 0;

              return (
                <div
                  key={id}
                  className={`rounded-xl border p-2.5 transition ${
                    checked
                      ? 'border-violet-600 bg-violet-50 text-violet-950'
                      : 'border-[#E6DFD5] bg-white text-stone-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggle(id)}
                    className="flex min-h-[38px] w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <AvatarBadge name={friend?.name ?? '?'} seed={id} size="sm" />
                      <span className="truncate text-sm font-bold">{friend?.name ?? 'Unknown'}</span>
                      {friend && <DietDot tag={friend.dietaryTag} size="xs" />}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {checked && lineSubtotalPaise > 0 && (
                        <span className="text-xs font-extrabold tabular-nums text-violet-900">
                          {formatMoney(share, currency)}
                        </span>
                      )}
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full border transition ${
                          checked
                            ? 'border-violet-700 bg-violet-700 text-white'
                            : 'border-stone-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                    </span>
                  </button>

                  {checked && strategy !== 'equal' && (
                    <div className="mt-2 flex items-center gap-2 pl-10">
                      {strategy === 'exact' ? (
                        <div className="flex-1">
                          <AmountInput
                            currency={currency}
                            ariaLabel={`Exact share for ${friend?.name ?? 'person'}`}
                            valuePaise={Math.max(0, Math.round(values[id] ?? 0))}
                            onChangePaise={(paise) =>
                              setValues((prev) => ({ ...prev, [id]: paise }))
                            }
                            className="py-1.5 text-xs"
                          />
                        </div>
                      ) : (
                        <>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            aria-label={`${strategy === 'percent' ? 'Percent' : 'Ratio'} for ${friend?.name ?? 'person'}`}
                            value={values[id] ?? ''}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value);
                              setValues((prev) => ({
                                ...prev,
                                [id]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                              }));
                            }}
                            placeholder="0"
                            className="w-24 rounded-lg border border-violet-300 bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums text-stone-900 focus:border-violet-600 focus:outline-none"
                          />
                          <span className="text-xs font-bold text-violet-800">
                            {strategy === 'percent' ? '%' : 'part(s)'}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] rounded-xl border border-[#DFD7CC] bg-white px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={handleConfirm}
            className="min-h-[46px] flex-1 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-45"
          >
            Done ({selected.length} · {strategy === 'equal' ? 'Equal' : strategy === 'percent' ? '%' : strategy === 'ratio' ? 'Ratio' : 'Exact'})
          </button>
        </div>
      </div>
    </ModalSheet>
  );
}
