import { useMemo, useState } from 'react';
import { Calendar, Car, CheckCircle2, ChevronRight, Plus, ReceiptText, Sparkles } from 'lucide-react';
import { CURRENCY_LIST, formatMoney, type CurrencyCode } from '../domain/currency';
import { createId } from '../domain/id';
import type { CumulativeBalances, Friend, Outing } from '../domain/types';
import { AvatarBadge, DietDot } from './DietBadge';
import { ModalSheet } from './ModalSheet';

interface OutingsListViewProps {
  friends: Friend[];
  outings: Outing[];
  balances: CumulativeBalances;
  defaultCurrency: CurrencyCode;
  isSampleData: boolean;
  onSelectOuting: (outingId: string) => void;
  onCreateOuting: (outing: Outing) => void;
  onClearSample: () => void;
  onGoToSquad: () => void;
}

function formatFriendlyDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function OutingsListView({
  friends,
  outings,
  balances,
  defaultCurrency,
  isSampleData,
  onSelectOuting,
  onCreateOuting,
  onClearSample,
  onGoToSquad,
}: OutingsListViewProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [currency, setCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [payerId, setPayerId] = useState('');
  const [attendeeIds, setAttendeeIds] = useState<string[]>([]);
  const [error, setError] = useState('');

  const friendsById = useMemo(() => new Map(friends.map((f) => [f.id, f])), [friends]);

  const sortedFriends = useMemo(
    () =>
      [...friends].sort(
        (a, b) =>
          Number(Boolean(b.isMe)) - Number(Boolean(a.isMe)) ||
          Number(b.isPayer) - Number(a.isPayer) ||
          a.name.localeCompare(b.name),
      ),
    [friends],
  );

  const sortedOutings = useMemo(
    () => [...outings].sort((a, b) => b.date.localeCompare(a.date)),
    [outings],
  );

  const mixedCurrencies = useMemo(() => {
    const set = new Set<CurrencyCode>(outings.map((o) => o.currency ?? 'INR'));
    return set.size > 1;
  }, [outings]);
  const summaryCurrency: CurrencyCode =
    outings.length === 1 ? (outings[0].currency ?? 'INR') : defaultCurrency;

  const openCreateModal = () => {
    const defaultPayer = sortedFriends[0]?.id ?? '';
    setTitle('');
    setDate(new Date().toISOString().slice(0, 10));
    setCurrency(defaultCurrency);
    setPayerId(defaultPayer);
    setAttendeeIds(friends.map((f) => f.id));
    setError('');
    setCreateOpen(true);
  };

  const toggleAttendee = (id: string) => {
    setAttendeeIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Give this outing a title (e.g. Saturday Pizza Night).');
      return;
    }
    if (attendeeIds.length === 0) {
      setError('Select at least one attendee.');
      return;
    }
    const chosenPayer = payerId || attendeeIds[0];
    const outing: Outing = {
      id: createId('o'),
      title: trimmed,
      date: date || new Date().toISOString().slice(0, 10),
      currency,
      payerId: chosenPayer,
      attendeeIds,
      foodItems: [],
      charges: {
        taxPaise: 0,
        autoTaxPercent: 5,
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };
    onCreateOuting(outing);
    setCreateOpen(false);
  };

  return (
    <div className="space-y-4 pb-6">
      {isSampleData && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-teal-200 bg-teal-50/90 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-teal-900">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-teal-700" />
            <span className="truncate">Viewing sample squad & outings</span>
          </div>
          <button
            type="button"
            onClick={onClearSample}
            className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-teal-800 shadow-xs transition hover:bg-teal-100"
          >
            Start fresh
          </button>
        </div>
      )}

      {/* Hero summary strip */}
      <div className="overflow-hidden rounded-2xl bg-gradient-to-br from-teal-700 to-teal-900 p-4 text-white shadow-[0_8px_24px_rgba(15,118,110,0.22)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-200">
              Total Group Spend
            </p>
            <p className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums">
              {mixedCurrencies ? 'Multi-currency' : formatMoney(balances.totalGroupSpendPaise, summaryCurrency)}
            </p>
            {mixedCurrencies && (
              <p className="mt-0.5 text-[11px] font-medium text-teal-100">
                Totals shown per outing currency
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-white px-3.5 text-sm font-bold text-teal-900 shadow-sm transition hover:bg-teal-50 active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.6} />
            New Outing
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 divide-x divide-white/15 rounded-xl bg-white/10 py-2.5 text-center backdrop-blur-xs">
          <div className="px-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-teal-100">Outings</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums">{outings.length}</p>
          </div>
          <div className="px-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-teal-100">Pending</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums">
              {mixedCurrencies ? 'Mixed' : formatMoney(balances.totalUnpaidPaise, summaryCurrency)}
            </p>
          </div>
          <div className="px-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-teal-100">Settled</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums">
              {mixedCurrencies ? 'Mixed' : formatMoney(balances.totalSettledPaise, summaryCurrency)}
            </p>
          </div>
        </div>
      </div>

      {/* Outings list */}
      {sortedOutings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D8CFC3] bg-white/75 px-6 py-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <ReceiptText className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-stone-900">No outings yet</h3>
          <p className="mt-1 text-sm text-stone-500">
            {friends.length === 0
              ? 'Start by adding your friends in Squad, then create your first dinner or brunch bill.'
              : friends.length === 1 && friends[0].isMe
                ? 'You are in the squad! Add at least one friend to split bills with.'
                : 'Create an outing to split bills equally, by item, by Veg/Non-Veg, or with separate cabs.'}
          </p>
          <button
            type="button"
            onClick={friends.length === 0 || (friends.length === 1 && friends[0].isMe) ? onGoToSquad : openCreateModal}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white transition hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            {friends.length === 0 || (friends.length === 1 && friends[0].isMe) ? 'Add Squad First' : 'Create First Outing'}
          </button>
        </div>
      ) : (
        <ul className="space-y-3">
          {sortedOutings.map((outing) => {
            const calc = balances.outingCalculations[outing.id];
            const oCur = outing.currency ?? 'INR';
            const payer = friendsById.get(outing.payerId);
            const unpaidTransfers = calc.transfers.filter((t) => !t.isPaid).length;
            const visibleAttendees = outing.attendeeIds.slice(0, 5);
            const extraCount = Math.max(0, outing.attendeeIds.length - visibleAttendees.length);

            return (
              <li key={outing.id}>
                <button
                  type="button"
                  onClick={() => onSelectOuting(outing.id)}
                  className="group w-full rounded-2xl border border-[#E6DFD5] bg-white p-4 text-left shadow-[0_2px_10px_rgba(28,25,23,0.04)] transition hover:border-teal-300 hover:shadow-[0_6px_20px_rgba(15,118,110,0.08)] active:scale-[0.99]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-[15px] font-bold text-stone-900 group-hover:text-teal-900">
                        {outing.title}
                      </h3>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-stone-500">
                        <Calendar className="h-3 w-3 shrink-0" />
                        <span>{formatFriendlyDate(outing.date)}</span>
                        <span>·</span>
                        <span className="truncate">Paid by {payer?.name ?? 'Unknown'}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="text-base font-extrabold tabular-nums text-stone-900">
                        {formatMoney(calc.grandTotalPaise, oCur)}
                      </span>
                      <ChevronRight className="h-4 w-4 text-stone-400 transition group-hover:translate-x-0.5 group-hover:text-teal-700" />
                    </div>
                  </div>

                  {/* Chips row */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-lg bg-stone-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-stone-700">
                      Food {formatMoney(calc.finalFoodPayablePaise, oCur)}
                    </span>
                    {calc.eligibleFoodSubtotalPaise > 0 && (
                      <span className="rounded-lg bg-teal-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-teal-800">
                        ×{calc.multiplier.toFixed(3)}
                      </span>
                    )}
                    {calc.cabTotalPaise > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-900">
                        <Car className="h-3 w-3" />
                        {outing.cabExpenses.length} {outing.cabExpenses.length === 1 ? 'cab' : 'cabs'} · {formatMoney(calc.cabTotalPaise, oCur)}
                      </span>
                    )}
                  </div>

                  {/* Footer row: avatars + settled status */}
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-stone-100 pt-2.5">
                    <div className="flex items-center gap-2">
                      <div className="flex -space-x-2">
                        {visibleAttendees.map((id) => (
                          <AvatarBadge
                            key={id}
                            name={friendsById.get(id)?.name ?? '?'}
                            seed={id}
                            size="xs"
                            className="ring-2 ring-white"
                          />
                        ))}
                        {extraCount > 0 && (
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-stone-200 bg-stone-100 text-[10px] font-bold text-stone-600 ring-2 ring-white">
                            +{extraCount}
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-medium text-stone-500">
                        {outing.attendeeIds.length} attended
                      </span>
                    </div>

                    {calc.transfers.length === 0 ? (
                      <span className="text-[11px] font-medium text-stone-400">Draft bill</span>
                    ) : unpaidTransfers === 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2.5 py-0.5 text-[11px] font-bold text-green-800">
                        <CheckCircle2 className="h-3 w-3" />
                        All settled
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                        {unpaidTransfers} unpaid
                      </span>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Create outing sheet */}
      <ModalSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Outing"
        subtitle="Pick who attended this outing — you can change this anytime."
      >
        {friends.length === 0 ? (
          <div className="space-y-4 py-2 text-center">
            <p className="text-sm text-stone-600">
              Add at least one friend to your Squad before creating an outing.
            </p>
            <button
              type="button"
              onClick={() => {
                setCreateOpen(false);
                onGoToSquad();
              }}
              className="min-h-[46px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white"
            >
              Go to Squad Roster
            </button>
          </div>
        ) : (
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label htmlFor="outing-title" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Outing Title
              </label>
              <input
                id="outing-title"
                type="text"
                autoFocus
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError('');
                }}
                placeholder="e.g. Saturday HSR Dinner"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="outing-date" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                  Date
                </label>
                <input
                  id="outing-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                />
              </div>

              <div>
                <label htmlFor="outing-payer" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                  Bill Payer
                </label>
                <select
                  id="outing-payer"
                  value={payerId}
                  onChange={(e) => setPayerId(e.target.value)}
                  className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                >
                  {sortedFriends.map((friend) => (
                    <option key={friend.id} value={friend.id}>
                      {friend.name}{friend.isPayer ? ' (Payer)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="outing-currency" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Currency
              </label>
              <select
                id="outing-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              >
                {CURRENCY_LIST.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Who Attended? ({attendeeIds.length}/{friends.length})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAttendeeIds(friends.map((f) => f.id))}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttendeeIds([])}
                    className="text-xs font-semibold text-stone-500 hover:underline"
                  >
                    None
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {friends.map((friend) => {
                  const checked = attendeeIds.includes(friend.id);
                  return (
                    <label
                      key={friend.id}
                      className={`flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 transition ${
                        checked
                          ? 'border-teal-600 bg-teal-50/70 text-teal-950'
                          : 'border-[#E6DFD5] bg-white text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          toggleAttendee(friend.id);
                          if (error) setError('');
                        }}
                        className="h-4 w-4 rounded accent-teal-700"
                      />
                      <span className="truncate text-sm font-semibold">{friend.name}</span>
                      <DietDot tag={friend.dietaryTag} size="xs" />
                    </label>
                  );
                })}
              </div>
            </div>

            {error && <p className="text-xs font-semibold text-red-600">{error}</p>}

            <button
              type="submit"
              className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.99]"
            >
              Create Outing & Add Items
            </button>
          </form>
        )}
      </ModalSheet>
    </div>
  );
}
