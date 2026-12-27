import { useMemo, useState } from 'react';
import { AlertTriangle, Car, Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { formatMoney } from '../../domain/currency';
import { createId } from '../../domain/id';
import { splitEqually } from '../../domain/money';
import type { CabExpense, Friend, Outing, OutingCalculation } from '../../domain/types';
import { AmountInput } from '../AmountInput';
import { ModalSheet } from '../ModalSheet';

interface CabsTabProps {
  outing: Outing;
  friends: Friend[];
  calc: OutingCalculation;
  onUpdateOuting: (updater: (prev: Outing) => Outing) => void;
  onNotify: (msg: string) => void;
}

const CAB_PRESETS = ['Uber going', 'Auto back', 'Cab home', 'Parking / Valet'];

export function CabsTab({ outing, friends, calc, onUpdateOuting, onNotify }: CabsTabProps) {
  const friendsById = useMemo(() => new Map(friends.map((f) => [f.id, f])), [friends]);
  const currency = outing.currency ?? 'INR';

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CabExpense | null>(null);
  const [title, setTitle] = useState('');
  const [amountPaise, setAmountPaise] = useState(0);
  const [payerId, setPayerId] = useState(outing.payerId);
  const [attendeeIds, setAttendeeIds] = useState<string[]>([]);
  const [showOtherSquad, setShowOtherSquad] = useState(false);
  const [error, setError] = useState('');

  const nonOutingFriends = useMemo(
    () => friends.filter((f) => !outing.attendeeIds.includes(f.id)),
    [friends, outing.attendeeIds],
  );

  const openAdd = () => {
    setEditing(null);
    setTitle('');
    setAmountPaise(0);
    setPayerId(outing.payerId);
    setAttendeeIds([...outing.attendeeIds]);
    setShowOtherSquad(false);
    setError('');
    setModalOpen(true);
  };

  const openEdit = (cab: CabExpense) => {
    setEditing(cab);
    setTitle(cab.title);
    setAmountPaise(cab.amountPaise);
    setPayerId(cab.payerId || outing.payerId);
    setAttendeeIds([...cab.attendeeIds]);
    setShowOtherSquad(cab.attendeeIds.some((id) => !outing.attendeeIds.includes(id)));
    setError('');
    setModalOpen(true);
  };

  const previewShares = useMemo(
    () => splitEqually(amountPaise, attendeeIds),
    [amountPaise, attendeeIds],
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Enter a description (e.g. Auto back).');
      return;
    }
    if (amountPaise <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    if (attendeeIds.length === 0) {
      setError('Check at least one person who shared this expense.');
      return;
    }

    const next: CabExpense = {
      id: editing?.id ?? createId('c'),
      title: trimmed,
      amountPaise,
      attendeeIds,
      payerId: payerId || outing.payerId,
    };

    onUpdateOuting((prev) => ({
      ...prev,
      cabExpenses: editing
        ? prev.cabExpenses.map((c) => (c.id === editing.id ? next : c))
        : [...prev.cabExpenses, next],
    }));

    setModalOpen(false);
    onNotify(editing ? `Updated ${trimmed}` : `Added ${trimmed}`);
  };

  const togglePerson = (id: string) => {
    setAttendeeIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
    if (error) setError('');
  };

  const cabBreakdownMap = useMemo(
    () => new Map(calc.cabBreakdowns.map((b) => [b.cabId, b])),
    [calc.cabBreakdowns],
  );

  return (
    <div className="space-y-4 pb-6">
      {/* Separation notice */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/80 px-3.5 py-3 text-xs leading-relaxed text-amber-950">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <span>
          Cabs & misc expenses have independent attendee checkboxes and are <strong>never</strong> mixed into the food GST/discount multiplier.
        </span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between px-0.5">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
            Cabs & Misc ({outing.cabExpenses.length})
          </h3>
          <p className="text-xs font-semibold tabular-nums text-stone-800">
            Total {formatMoney(calc.cabTotalPaise, currency, { showDecimals: 'always' })}
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-teal-800 active:scale-[0.98]"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2.6} />
          Add Cab / Misc
        </button>
      </div>

      {calc.warnings
        .filter((w) => w.code === 'unallocated_cab')
        .map((w, idx) => (
          <div
            key={`${w.code}-${idx}`}
            className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{w.message}</span>
          </div>
        ))}

      {outing.cabExpenses.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D8CFC3] bg-white/70 px-6 py-9 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
            <Car className="h-6 w-6" />
          </div>
          <h4 className="mt-3 text-sm font-bold text-stone-800">No cab or misc expenses</h4>
          <p className="mt-1 text-xs text-stone-500">
            Add Uber rides, autos, parking, or tips shared by only a subset of friends.
          </p>
          <button
            type="button"
            onClick={openAdd}
            className="mt-4 inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-xs font-bold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Cab / Misc
          </button>
        </div>
      ) : (
        <ul className="space-y-3">
          {outing.cabExpenses.map((cab) => {
            const breakdown = cabBreakdownMap.get(cab.id);
            const payerName = friendsById.get(cab.payerId || outing.payerId)?.name ?? 'Unknown';

            return (
              <li
                key={cab.id}
                className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                        <Car className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <h4 className="truncate text-sm font-bold text-stone-900">{cab.title}</h4>
                        <p className="text-[11px] text-stone-500">
                          Paid by <strong className="text-stone-700">{payerName}</strong> ·{' '}
                          {cab.attendeeIds.length} {cab.attendeeIds.length === 1 ? 'person' : 'people'}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="mr-1 text-base font-extrabold tabular-nums text-stone-900">
                      {formatMoney(cab.amountPaise, currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEdit(cab)}
                      aria-label={`Edit ${cab.title}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-900"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateOuting((prev) => ({
                          ...prev,
                          cabExpenses: prev.cabExpenses.filter((c) => c.id !== cab.id),
                        }))
                      }
                      aria-label={`Delete ${cab.title}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Rider splits */}
                {breakdown && breakdown.recipientIds.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-stone-100 pt-2.5">
                    {breakdown.recipientIds.map((id) => (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-stone-700"
                      >
                        {friendsById.get(id)?.name ?? 'Unknown'}{' '}
                        <span className="font-bold text-stone-900">
                          {formatMoney(breakdown.sharesPaise[id] ?? 0, currency)}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Cab / Misc modal */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Cab / Misc Expense' : 'Add Cab / Misc Expense'}
        subtitle="Split equally only across the people you check below."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="cab-title" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Expense Title
            </label>
            <input
              id="cab-title"
              type="text"
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError('');
              }}
              placeholder="e.g. Uber to Indiranagar"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
            <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
              {CAB_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTitle(preset)}
                  className="shrink-0 rounded-full border border-stone-200 bg-stone-100 px-2.5 py-1 text-[11px] font-semibold text-stone-700 hover:bg-teal-50 hover:text-teal-900"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="cab-amount" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Total Amount
              </label>
              <AmountInput
                id="cab-amount"
                currency={currency}
                ariaLabel="Cab or misc amount"
                valuePaise={amountPaise}
                onChangePaise={(paise) => {
                  setAmountPaise(paise);
                  if (error) setError('');
                }}
              />
            </div>

            <div>
              <label htmlFor="cab-payer" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Who Paid?
              </label>
              <select
                id="cab-payer"
                value={payerId}
                onChange={(e) => setPayerId(e.target.value)}
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
              >
                {friends.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                Who Shared This? ({attendeeIds.length})
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAttendeeIds([...outing.attendeeIds])}
                  className="text-xs font-bold text-teal-700 hover:underline"
                >
                  Outing group
                </button>
                <button
                  type="button"
                  onClick={() => setAttendeeIds([])}
                  className="text-xs font-semibold text-stone-500 hover:underline"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {outing.attendeeIds.map((id) => {
                const friend = friendsById.get(id);
                const checked = attendeeIds.includes(id);
                const share = previewShares[id] ?? 0;
                return (
                  <label
                    key={id}
                    className={`flex min-h-[46px] cursor-pointer items-center justify-between gap-1.5 rounded-xl border px-3 py-2 transition ${
                      checked
                        ? 'border-amber-500 bg-amber-50 text-amber-950'
                        : 'border-[#E6DFD5] bg-white text-stone-600'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePerson(id)}
                        className="h-4 w-4 rounded accent-amber-600"
                      />
                      <span className="truncate text-xs font-bold">{friend?.name ?? 'Unknown'}</span>
                    </span>
                    {checked && amountPaise > 0 && (
                      <span className="shrink-0 text-[11px] font-bold tabular-nums text-amber-900">
                        {formatMoney(share, currency)}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>

            {nonOutingFriends.length > 0 && (
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => setShowOtherSquad((v) => !v)}
                  className="text-xs font-semibold text-stone-500 hover:text-stone-800"
                >
                  {showOtherSquad ? 'Hide other squad members' : `+ Add squad member who only shared this cab (${nonOutingFriends.length})`}
                </button>
                {showOtherSquad && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {nonOutingFriends.map((friend) => {
                      const checked = attendeeIds.includes(friend.id);
                      const share = previewShares[friend.id] ?? 0;
                      return (
                        <label
                          key={friend.id}
                          className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-1.5 rounded-xl border px-3 py-2 ${
                            checked
                              ? 'border-amber-500 bg-amber-50 text-amber-950'
                              : 'border-dashed border-stone-300 bg-stone-50 text-stone-600'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePerson(friend.id)}
                              className="h-4 w-4 rounded accent-amber-600"
                            />
                            <span className="truncate text-xs font-bold">{friend.name}</span>
                          </span>
                          {checked && amountPaise > 0 && (
                            <span className="shrink-0 text-[11px] font-bold tabular-nums text-amber-900">
                              {formatMoney(share, currency)}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && <p className="text-xs font-semibold text-red-600">{error}</p>}

          <button
            type="submit"
            className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800"
          >
            {editing ? 'Save Expense' : 'Add Cab / Misc'}
          </button>
        </form>
      </ModalSheet>
    </div>
  );
}
