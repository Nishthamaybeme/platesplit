import { formatINR } from './money';
import type { CumulativeBalances, Friend, Outing, OutingCalculation } from './types';

function formatShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function buildUpiPayUri(upiId: string, name: string, amountPaise: number, note: string): string {
  const params = new URLSearchParams({
    pa: upiId.trim(),
    pn: name.trim(),
    am: (Math.max(0, Math.round(amountPaise)) / 100).toFixed(2),
    cu: 'INR',
    tn: note.slice(0, 50),
  });
  return `upi://pay?${params.toString()}`;
}

export function formatOutingWhatsAppSummary(
  outing: Outing,
  calc: OutingCalculation,
  friendsById: Map<string, Friend>,
): string {
  const payer = friendsById.get(calc.payerId);
  const payerName = payer?.name ?? 'Unknown';
  const lines: string[] = [];

  lines.push(`*${outing.title}*`);
  lines.push(`${formatShortDate(outing.date)} · ${calc.attendeeIds.length} attended · Paid by ${payerName}`);
  lines.push('');

  lines.push('*Food Bill*');
  lines.push(`Items subtotal: ${formatINR(calc.foodSubtotalPaise)}`);
  if (calc.appliedVegDiscountPaise > 0) {
    lines.push(`Veg discount: -${formatINR(calc.appliedVegDiscountPaise)}`);
  }
  if (calc.appliedNonVegDiscountPaise > 0) {
    lines.push(`Non-Veg discount: -${formatINR(calc.appliedNonVegDiscountPaise)}`);
  }
  if (calc.wholeBillDiscountPaise > 0) {
    lines.push(`Bill discount: -${formatINR(calc.wholeBillDiscountPaise)}`);
  }
  if (calc.taxPaise > 0) {
    lines.push(
      `GST / Tax${calc.autoTaxPercent !== null ? ` (${calc.autoTaxPercent}%)` : ''}: +${formatINR(calc.taxPaise)}`,
    );
  }
  if (calc.totalFeesPaise > 0) {
    lines.push(`Fees (del/srv/pkg): +${formatINR(calc.totalFeesPaise)}`);
  }
  if (calc.hasFinalPaidOverride && calc.roundingOverrideDeltaPaise !== 0) {
    lines.push(`Bill rounding adj: ${formatINR(calc.roundingOverrideDeltaPaise, { signed: true })}`);
  }
  lines.push(`Final food paid: *${formatINR(calc.finalFoodPayablePaise)}* (×${calc.multiplier.toFixed(4)})`);

  if (calc.cabBreakdowns.length > 0) {
    lines.push('');
    lines.push('*Cabs & Misc (separate)*');
    for (const cab of calc.cabBreakdowns) {
      const cabPayer = friendsById.get(cab.payerId)?.name ?? payerName;
      const riderNames = cab.recipientIds
        .map((id) => friendsById.get(id)?.name ?? 'Unknown')
        .join(', ');
      lines.push(
        `• ${cab.title}: ${formatINR(cab.amountPaise)} (paid by ${cabPayer}; split: ${riderNames || 'none'})`,
      );
    }
  }

  lines.push('');
  lines.push('*Per-Person Shares*');
  for (const member of calc.memberBreakdowns) {
    if (member.totalSharePaise === 0) continue;
    const tag = member.dietaryTag === 'veg' ? 'Veg' : 'NV';
    const parts: string[] = [];
    if (member.foodFinalPaise > 0) {
      parts.push(`food ${formatINR(member.foodFinalPaise)}`);
    }
    if (member.cabSharePaise > 0) {
      parts.push(`cab ${formatINR(member.cabSharePaise)}`);
    }
    const suffix = parts.length > 1 ? ` (${parts.join(' + ')})` : '';
    lines.push(`• ${member.name} [${tag}]: *${formatINR(member.totalSharePaise)}*${suffix}`);
  }

  if (calc.transfers.length > 0) {
    lines.push('');
    lines.push('*Settlements*');
    for (const transfer of calc.transfers) {
      const debtor = friendsById.get(transfer.debtorId)?.name ?? 'Unknown';
      const creditor = friendsById.get(transfer.creditorId)?.name ?? 'Unknown';
      const status = transfer.isPaid ? '✅ Paid' : '⏳ Due';
      lines.push(`• ${debtor} → ${creditor}: *${formatINR(transfer.amountPaise)}* (${status})`);
    }
  }

  if (payer?.upiId) {
    lines.push('');
    lines.push(`UPI (${payerName}): ${payer.upiId}`);
  }

  lines.push('');
  lines.push(`Grand Total: *${formatINR(calc.grandTotalPaise)}*`);
  lines.push('_Split via PlateSplit_');

  return lines.join('\n');
}

export function formatBalancesWhatsAppSummary(
  balances: CumulativeBalances,
  friendsById: Map<string, Friend>,
): string {
  const lines: string[] = [];
  lines.push('*PlateSplit · Cumulative Balances*');

  if (balances.netPairs.length === 0) {
    lines.push('All settled up! No pending balances.');
    return lines.join('\n');
  }

  lines.push(`Total pending: *${formatINR(balances.totalUnpaidPaise)}*`);
  lines.push('');

  const upiCreditors = new Set<string>();

  for (const pair of balances.netPairs) {
    const debtor = friendsById.get(pair.debtorId)?.name ?? 'Unknown';
    const creditorFriend = friendsById.get(pair.creditorId);
    const creditor = creditorFriend?.name ?? 'Unknown';
    lines.push(`• ${debtor} owes ${creditor}: *${formatINR(pair.netAmountPaise)}*`);
    if (pair.contributions.length > 0) {
      const detail = pair.contributions
        .map((c) => `${c.outingTitle} ${formatINR(c.signedAmountPaise, { signed: pair.contributions.length > 1 })}`)
        .join(', ');
      lines.push(`  (${detail})`);
    }
    if (creditorFriend?.upiId) {
      upiCreditors.add(creditorFriend.id);
    }
  }

  if (upiCreditors.size > 0) {
    lines.push('');
    lines.push('*UPI IDs*');
    for (const id of upiCreditors) {
      const friend = friendsById.get(id);
      if (friend?.upiId) {
        lines.push(`• ${friend.name}: ${friend.upiId}`);
      }
    }
  }

  lines.push('');
  lines.push('_Split via PlateSplit_');

  return lines.join('\n');
}
