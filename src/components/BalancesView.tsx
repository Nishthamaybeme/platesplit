import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  MessageCircle,
} from 'lucide-react';
import { formatMoney, type CurrencyCode } from '../domain/currency';
import type { CumulativeBalances, Friend, Outing } from '../domain/types';
import { buildUpiPayUri, formatBalancesWhatsAppSummary } from '../domain/whatsapp';
import type { ReminderParams } from '../services/reminders';
import { AvatarBadge, DietDot } from './DietBadge';
import { ReminderModal } from './ReminderModal';

interface BalancesViewProps {
  friends: Friend[];
  outings: Outing[];
  defaultCurrency: CurrencyCode;
  balances: CumulativeBalances;
  onMarkPairSettled: (contributions: Array<{ outingId: string; transferKey: string }>) => void;
  onOpenOuting: (outingId: string) => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

export function BalancesView({
  friends,
  outings,
  defaultCurrency,
  balances,
  onMarkPairSettled,
  onOpenOuting,
  onCopyText,
  onNotify,
}: BalancesViewProps) {
  const [showPreview, setShowPreview] = useState(false);
  const [reminder, setReminder] = useState<ReminderParams | null>(null);
  const friendsById = useMemo(() => new Map(friends.map((f) => [f.id, f])), [friends]);

  const currenciesUsed = useMemo(
    () => Array.from(new Set<CurrencyCode>(outings.map((o) => o.currency ?? 'INR'))),
    [outings],
  );
  const mixedCurrencies = currenciesUsed.length > 1;
  const displayCurrency: CurrencyCode =
    currenciesUsed.length === 1 ? currenciesUsed[0] : defaultCurrency;

  const whatsAppText = useMemo(
    () => formatBalancesWhatsAppSummary(balances, friendsById, displayCurrency),
    [balances, friendsById, displayCurrency],
  );

  const sortedSummaries = useMemo(
    () => [...balances.friendSummaries].sort((a, b) => b.netUnpaidPaise - a.netUnpaidPaise),
    [balances.friendSummaries],
  );

  return (
    <div className="space-y-4 pb-6">
      {mixedCurrencies && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <span>
            Outings use multiple currencies ({currenciesUsed.join(', ')}). Open individual outings for exact currency splits — FX conversion isn&apos;t applied automatically.
          </span>
        </div>
      )}

      {/* KPI summary */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Pending</p>
          <p className="mt-1 text-base font-extrabold tabular-nums text-amber-950">
            {mixedCurrencies ? 'Mixed' : formatMoney(balances.totalUnpaidPaise, displayCurrency)}
          </p>
        </div>
        <div className="rounded-2xl border border-green-200 bg-green-50 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-green-800">Settled</p>
          <p className="mt-1 text-base font-extrabold tabular-nums text-green-950">
            {mixedCurrencies ? 'Mixed' : formatMoney(balances.totalSettledPaise, displayCurrency)}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E6DFD5] bg-white p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">All Spend</p>
          <p className="mt-1 text-base font-extrabold tabular-nums text-stone-900">
            {mixedCurrencies ? 'Mixed' : formatMoney(balances.totalGroupSpendPaise, displayCurrency)}
          </p>
        </div>
      </div>

      {/* WhatsApp share bar */}
      <div className="rounded-2xl border border-[#E6DFD5] bg-white p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onCopyText(whatsAppText, 'WhatsApp balances copied')}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800 active:scale-[0.98]"
          >
            <MessageCircle className="h-4 w-4" />
            Copy WhatsApp Summary
          </button>
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className="min-h-[44px] rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-bold text-stone-700 transition hover:bg-stone-100"
          >
            {showPreview ? 'Hide' : 'Preview'}
          </button>
        </div>
        {showPreview && (
          <pre className="mt-3 max-h-60 overflow-auto whitespace-pre-wrap rounded-xl border border-stone-200 bg-stone-50 p-3 font-mono text-[11px] leading-relaxed text-stone-700">
            {whatsAppText}
          </pre>
        )}
      </div>

      {/* Net pending settlements */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-stone-500">
            Who Owes Whom (Net Unpaid)
          </h2>
          <span className="text-xs font-medium text-stone-400">
            {balances.netPairs.length} pending
          </span>
        </div>

        {balances.netPairs.length === 0 ? (
          <div className="rounded-2xl border border-green-200 bg-green-50/70 px-6 py-8 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-green-700" />
            <h3 className="mt-2.5 text-base font-bold text-green-950">All settled up!</h3>
            <p className="mt-1 text-xs text-green-800">
              No pending balances across any outing.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {balances.netPairs.map((pair) => {
              const debtor = friendsById.get(pair.debtorId);
              const creditor = friendsById.get(pair.creditorId);
              const upiUri =
                displayCurrency === 'INR' && creditor?.upiId
                  ? buildUpiPayUri(creditor.upiId, creditor.name, pair.netAmountPaise, 'PlateSplit balance')
                  : null;

              return (
                <li
                  key={`${pair.debtorId}::${pair.creditorId}`}
                  className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <AvatarBadge name={debtor?.name ?? '?'} seed={pair.debtorId} size="sm" />
                      <span className="truncate text-sm font-bold text-stone-900">
                        {debtor?.name ?? 'Unknown'}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      <span className="truncate text-sm font-bold text-teal-800">
                        {creditor?.name ?? 'Unknown'}
                      </span>
                    </div>
                    <span className="shrink-0 text-lg font-extrabold tabular-nums text-stone-900">
                      {formatMoney(pair.netAmountPaise, displayCurrency)}
                    </span>
                  </div>

                  {/* Contributing outings */}
                  <div className="mt-3 space-y-1.5 border-t border-stone-100 pt-2.5">
                    {pair.contributions.map((c) => (
                      <button
                        key={`${c.outingId}-${c.transferKey}`}
                        type="button"
                        onClick={() => onOpenOuting(c.outingId)}
                        className="flex w-full items-center justify-between rounded-lg bg-stone-50 px-2.5 py-1.5 text-left text-xs transition hover:bg-stone-100"
                      >
                        <span className="truncate font-medium text-stone-600">
                          {c.outingTitle}
                        </span>
                        <span
                          className={`ml-2 shrink-0 font-bold tabular-nums ${
                            c.signedAmountPaise < 0 ? 'text-green-700' : 'text-stone-800'
                          }`}
                        >
                          {formatMoney(c.signedAmountPaise, displayCurrency, { signed: pair.contributions.length > 1 })}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Actions: Mark Paid + UPI */}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onMarkPairSettled(pair.contributions)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-teal-700 px-3 text-xs font-bold text-white transition hover:bg-teal-800 active:scale-[0.98]"
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                      Mark Paid
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setReminder({
                          debtorName: debtor?.name ?? 'Friend',
                          creditorName: creditor?.name ?? 'Payer',
                          amountFormatted: formatMoney(pair.netAmountPaise, displayCurrency),
                          upiId: displayCurrency === 'INR' ? creditor?.upiId : undefined,
                        })
                      }
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-bold text-amber-900 transition hover:bg-amber-100"
                    >
                      <Bell className="h-3.5 w-3.5" />
                      Remind
                    </button>

                    {displayCurrency === 'INR' && creditor?.upiId && (
                      <>
                        <button
                          type="button"
                          onClick={() => onCopyText(creditor.upiId!, `Copied ${creditor.name}'s UPI ID`)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-semibold text-stone-700 transition hover:bg-stone-100"
                        >
                          <Copy className="h-3 w-3" />
                          {creditor.upiId}
                        </button>
                        {upiUri && (
                          <a
                            href={upiUri}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 px-3 text-xs font-bold text-teal-800 transition hover:bg-teal-100"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Pay UPI
                          </a>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Cumulative per-friend summary */}
      {sortedSummaries.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-stone-500">
            Cumulative Member Summary
          </h2>
          <ul className="divide-y divide-stone-100 overflow-hidden rounded-2xl border border-[#E6DFD5] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            {sortedSummaries.map((member) => {
              const isCardPayer = friendsById.get(member.friendId)?.isPayer;
              return (
                <li key={member.friendId} className="flex items-center gap-3 px-4 py-3">
                  <AvatarBadge name={member.name} seed={member.friendId} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-stone-900">
                        {member.name}
                      </span>
                      <DietDot tag={member.dietaryTag} size="xs" />
                      {isCardPayer && (
                        <CreditCard className="h-3 w-3 text-teal-700" aria-label="Card payer" />
                      )}
                    </div>
                    <p className="text-[11px] text-stone-500 tabular-nums">
                      {member.outingsCount} {member.outingsCount === 1 ? 'outing' : 'outings'} · Share {formatMoney(member.totalShareAcrossOutingsPaise, displayCurrency)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={`text-sm font-extrabold tabular-nums ${
                        member.netUnpaidPaise > 0
                          ? 'text-green-700'
                          : member.netUnpaidPaise < 0
                            ? 'text-amber-800'
                            : 'text-stone-400'
                      }`}
                    >
                      {member.netUnpaidPaise === 0
                        ? formatMoney(0, displayCurrency)
                        : formatMoney(member.netUnpaidPaise, displayCurrency, { signed: true })}
                    </p>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                      {member.netUnpaidPaise > 0
                        ? 'gets back'
                        : member.netUnpaidPaise < 0
                          ? 'owes'
                          : 'even'}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <ReminderModal
        open={reminder !== null}
        reminder={reminder}
        onClose={() => setReminder(null)}
        onNotify={onNotify}
      />
    </div>
  );
}
