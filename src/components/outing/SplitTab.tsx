import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
} from 'lucide-react';
import { formatMoney } from '../../domain/currency';
import { buildOutingShareUrl } from '../../domain/shareLink';
import type { Friend, Outing, OutingCalculation } from '../../domain/types';
import { buildUpiPayUri, formatOutingWhatsAppSummary } from '../../domain/whatsapp';
import type { ReminderParams } from '../../services/reminders';
import { AvatarBadge, DietDot } from '../DietBadge';
import { ReminderModal } from '../ReminderModal';

interface SplitTabProps {
  outing: Outing;
  friends: Friend[];
  calc: OutingCalculation;
  onTogglePaid: (transferKey: string) => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

export function SplitTab({
  outing,
  friends,
  calc,
  onTogglePaid,
  onCopyText,
  onNotify,
}: SplitTabProps) {
  const [showPreview, setShowPreview] = useState(false);
  const [sharingLink, setSharingLink] = useState(false);
  const [reminder, setReminder] = useState<ReminderParams | null>(null);
  const friendsById = useMemo(() => new Map(friends.map((f) => [f.id, f])), [friends]);
  const currency = outing.currency ?? 'INR';

  const whatsAppSummary = useMemo(
    () => formatOutingWhatsAppSummary(outing, calc, friendsById),
    [outing, calc, friendsById],
  );

  const handleShareLink = async () => {
    setSharingLink(true);
    try {
      const url = await buildOutingShareUrl(outing, friends);
      onCopyText(url, 'Clickable share link copied!');
    } finally {
      setSharingLink(false);
    }
  };

  const foodSumPaise = calc.memberBreakdowns.reduce((sum, m) => sum + m.foodFinalPaise, 0);
  const foodPayerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of outing.foodItems) {
      const pid = item.payerId || outing.payerId;
      if (pid) ids.add(pid);
    }
    if (ids.size === 0 && calc.payerId) ids.add(calc.payerId);
    return ids;
  }, [outing.foodItems, outing.payerId, calc.payerId]);

  return (
    <div className="space-y-4 pb-6">
      {/* Warnings */}
      {calc.warnings.length > 0 && (
        <div className="space-y-2">
          {calc.warnings.map((w, idx) => (
            <div
              key={`${w.code}-${idx}`}
              className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>{w.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* WhatsApp share & clickable link */}
      <div className="space-y-2 rounded-2xl border border-[#E6DFD5] bg-white p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onCopyText(whatsAppSummary, 'Outing WhatsApp summary copied')}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800 active:scale-[0.98]"
          >
            <MessageCircle className="h-4 w-4 shrink-0" />
            WhatsApp Summary
          </button>
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className="min-h-[44px] rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-bold text-stone-700 transition hover:bg-stone-100"
          >
            {showPreview ? 'Hide' : 'Preview'}
          </button>
        </div>
        <button
          type="button"
          disabled={sharingLink}
          onClick={() => void handleShareLink()}
          className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 text-xs font-bold text-teal-900 transition hover:bg-teal-100 disabled:opacity-60"
        >
          <Link2 className="h-3.5 w-3.5" />
          {sharingLink ? 'Creating share link…' : 'Copy One-Way Share Link (#share)'}
        </button>
        {showPreview && (
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-stone-200 bg-stone-50 p-3 font-mono text-[11px] leading-relaxed text-stone-700">
            {whatsAppSummary}
          </pre>
        )}
      </div>

      {/* Receipt summary */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
          Receipt Audit
        </h3>

        <div className="mt-3 space-y-1.5 text-sm">
          <Row label="Food items subtotal" value={formatMoney(calc.foodSubtotalPaise, currency, { showDecimals: 'always' })} />
          {calc.appliedVegDiscountPaise > 0 && (
            <Row
              label="Veg-only discount"
              value={`-${formatMoney(calc.appliedVegDiscountPaise, currency, { showDecimals: 'always' })}`}
              tone="green"
            />
          )}
          {calc.appliedNonVegDiscountPaise > 0 && (
            <Row
              label="Non-Veg-only discount"
              value={`-${formatMoney(calc.appliedNonVegDiscountPaise, currency, { showDecimals: 'always' })}`}
              tone="green"
            />
          )}
          <div className="receipt-divider my-2" />
          <Row
            label="Eligible food subtotal"
            value={formatMoney(calc.eligibleFoodSubtotalPaise, currency, { showDecimals: 'always' })}
            bold
          />
          {calc.taxPaise > 0 && (
            <Row
              label={
                calc.hasPerItemGst
                  ? 'GST / Tax (per item)'
                  : calc.autoTaxPercent !== null
                    ? `GST / Tax (${calc.autoTaxPercent}%)`
                    : 'GST / Tax'
              }
              value={`+${formatMoney(calc.taxPaise, currency, { showDecimals: 'always' })}`}
            />
          )}
          {calc.totalFeesPaise > 0 && (
            <Row
              label="Delivery / Service / Pkg"
              value={`+${formatMoney(calc.totalFeesPaise, currency, { showDecimals: 'always' })}`}
            />
          )}
          {calc.wholeBillDiscountPaise > 0 && (
            <Row
              label="Whole-bill discount"
              value={`-${formatMoney(calc.wholeBillDiscountPaise, currency, { showDecimals: 'always' })}`}
              tone="green"
            />
          )}
          {calc.hasFinalPaidOverride && calc.roundingOverrideDeltaPaise !== 0 && (
            <Row
              label="Actual paid rounding adj"
              value={formatMoney(calc.roundingOverrideDeltaPaise, currency, { showDecimals: 'always', signed: true })}
            />
          )}
          <div className="receipt-divider my-2" />
          <Row
            label={`Final food paid (×${calc.multiplier.toFixed(4)})`}
            value={formatMoney(calc.finalFoodPayablePaise, currency, { showDecimals: 'always' })}
            bold
          />
          <p className="text-right text-[10px] font-medium tabular-nums text-stone-400">
            Reconciled sum of member shares: {formatMoney(foodSumPaise, currency, { showDecimals: 'always' })}
            {foodSumPaise === calc.finalFoodPayablePaise ? ' (exact ✓)' : ''}
          </p>

          {calc.cabTotalPaise > 0 && (
            <>
              <div className="receipt-divider my-2" />
              <Row
                label="Cabs & Misc (separate)"
                value={formatMoney(calc.cabTotalPaise, currency, { showDecimals: 'always' })}
              />
            </>
          )}

          <div className="mt-2 flex items-baseline justify-between rounded-xl bg-teal-50 px-3 py-2.5">
            <span className="text-xs font-bold uppercase tracking-wider text-teal-900">
              Grand Total
            </span>
            <span className="text-lg font-extrabold tabular-nums text-teal-950">
              {formatMoney(calc.grandTotalPaise, currency, { showDecimals: 'always' })}
            </span>
          </div>
        </div>
      </section>

      {/* Settlements / Mark Paid toggles */}
      {calc.transfers.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="px-1 text-xs font-bold uppercase tracking-wider text-stone-500">
            Settlements (Tap to Mark Paid)
          </h3>
          <ul className="space-y-2.5">
            {calc.transfers.map((transfer) => {
              const debtor = friendsById.get(transfer.debtorId);
              const creditor = friendsById.get(transfer.creditorId);
              const formattedAmt = formatMoney(transfer.amountPaise, currency, { showDecimals: 'always' });
              const upiUri =
                currency === 'INR' && creditor?.upiId
                  ? buildUpiPayUri(creditor.upiId, creditor.name, transfer.amountPaise, outing.title)
                  : null;

              return (
                <li
                  key={transfer.key}
                  className={`rounded-2xl border p-3.5 transition ${
                    transfer.isPaid
                      ? 'border-green-200 bg-green-50/70'
                      : 'border-[#E6DFD5] bg-white shadow-[0_1px_6px_rgba(28,25,23,0.03)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 text-sm">
                      <span className={`truncate font-bold ${transfer.isPaid ? 'text-green-900 line-through opacity-75' : 'text-stone-900'}`}>
                        {debtor?.name ?? 'Unknown'}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      <span className={`truncate font-bold ${transfer.isPaid ? 'text-green-900 opacity-75' : 'text-teal-800'}`}>
                        {creditor?.name ?? 'Unknown'}
                      </span>
                    </div>
                    <span className={`shrink-0 text-base font-extrabold tabular-nums ${transfer.isPaid ? 'text-green-800' : 'text-stone-900'}`}>
                      {formattedAmt}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onTogglePaid(transfer.key)}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition active:scale-[0.98] ${
                        transfer.isPaid
                          ? 'bg-green-700 text-white hover:bg-green-800'
                          : 'border border-teal-600 bg-white text-teal-800 hover:bg-teal-50'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                      {transfer.isPaid ? 'Paid' : 'Mark Paid'}
                    </button>

                    {!transfer.isPaid && (
                      <button
                        type="button"
                        onClick={() =>
                          setReminder({
                            debtorName: debtor?.name ?? 'Friend',
                            creditorName: creditor?.name ?? 'Payer',
                            amountFormatted: formatMoney(transfer.amountPaise, currency),
                            upiId: currency === 'INR' ? creditor?.upiId : undefined,
                            outingTitle: outing.title,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-bold text-amber-900 transition hover:bg-amber-100"
                      >
                        <Bell className="h-3 w-3" />
                        Remind
                      </button>
                    )}

                    {!transfer.isPaid && currency === 'INR' && creditor?.upiId && (
                      <>
                        <button
                          type="button"
                          onClick={() => onCopyText(creditor.upiId!, `Copied ${creditor.name}'s UPI ID`)}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#DFD7CC] bg-stone-50 px-2.5 text-[11px] font-semibold text-stone-700"
                        >
                          <Copy className="h-3 w-3" />
                          {creditor.upiId}
                        </button>
                        {upiUri && (
                          <a
                            href={upiUri}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 px-2.5 text-[11px] font-bold text-teal-800"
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
        </section>
      )}

      {/* Per-person breakdown */}
      <section className="space-y-2.5">
        <h3 className="px-1 text-xs font-bold uppercase tracking-wider text-stone-500">
          Per-Person Breakdown
        </h3>

        <ul className="space-y-2.5">
          {calc.memberBreakdowns.map((member) => {
            const isFoodPayer = foodPayerIds.has(member.friendId);
            return (
              <li
                key={member.friendId}
                className="rounded-2xl border border-[#E6DFD5] bg-white p-3.5 shadow-[0_1px_6px_rgba(28,25,23,0.03)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AvatarBadge name={member.name} seed={member.friendId} size="sm" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-stone-900">
                          {member.name}
                        </span>
                        <DietDot tag={member.dietaryTag} size="xs" />
                        {isFoodPayer && (
                          <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                            Food Payer
                          </span>
                        )}
                        {!member.isOutingAttendee && !isFoodPayer && (
                          <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            Cab only
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 text-base font-extrabold tabular-nums text-stone-900">
                    {formatMoney(member.totalSharePaise, currency, { showDecimals: 'always' })}
                  </span>
                </div>

                <div className="mt-2.5 space-y-1 border-t border-stone-100 pt-2 text-xs text-stone-600">
                  {member.isOutingAttendee && (
                    <>
                      <Row label="Food pre-tax" value={formatMoney(member.foodPreTaxPaise, currency, { showDecimals: 'always' })} />
                      {member.specificDiscountPaise > 0 && (
                        <Row
                          label="Category discount"
                          value={`-${formatMoney(member.specificDiscountPaise, currency, { showDecimals: 'always' })}`}
                          tone="green"
                        />
                      )}
                      <Row
                        label="Tax, fees & bill disc."
                        value={formatMoney(member.foodAdjustmentPaise, currency, { showDecimals: 'always', signed: true })}
                      />
                      <Row
                        label="Final food share"
                        value={formatMoney(member.foodFinalPaise, currency, { showDecimals: 'always' })}
                        bold
                      />
                    </>
                  )}
                  {member.cabDetails.map((cab) => (
                    <Row
                      key={cab.cabId}
                      label={`Cab: ${cab.title}`}
                      value={formatMoney(cab.amountPaise, currency, { showDecimals: 'always' })}
                    />
                  ))}
                  {member.paidFrontedPaise > 0 && (
                    <Row
                      label="Total paid"
                      value={formatMoney(member.paidFrontedPaise, currency, { showDecimals: 'always' })}
                      tone="green"
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <ReminderModal
        open={reminder !== null}
        reminder={reminder}
        onClose={() => setReminder(null)}
        onNotify={onNotify}
      />
    </div>
  );
}

function Row({
  label,
  value,
  bold = false,
  tone = 'default',
}: {
  label: string;
  value: string;
  bold?: boolean;
  tone?: 'default' | 'green';
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className={bold ? 'font-bold text-stone-900' : 'text-stone-600'}>{label}</span>
      <span
        className={`tabular-nums ${
          tone === 'green'
            ? 'font-bold text-green-700'
            : bold
              ? 'font-bold text-stone-900'
              : 'font-medium text-stone-800'
        }`}
      >
        {value}
      </span>
    </div>
  );
}
