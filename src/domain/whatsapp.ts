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

const DIVIDER = '──────────';

function formatCabSplitSummary(
  cab: OutingCalculation['cabBreakdowns'][number],
  friendsById: Map<string, Friend>,
): string {
  if (cab.recipientIds.length === 0) return '  No riders selected';
  const amounts = cab.recipientIds.map((id) => cab.sharesPaise[id] ?? 0);
  const allEqual = amounts.every((amt) => amt === amounts[0]);
  const names = cab.recipientIds.map((id) => friendsById.get(id)?.name ?? 'Unknown');

  if (allEqual) {
    return `  ${names.join(', ')} → ${formatINR(amounts[0])} each`;
  }
  return `  ${cab.recipientIds
    .map((_, i) => `${names[i]} ${formatINR(amounts[i])}`)
    .join(', ')}`;
}

export function formatOutingWhatsAppSummary(
  outing: Outing,
  calc: OutingCalculation,
  friendsById: Map<string, Friend>,
): string {
  const payer = friendsById.get(calc.payerId);
  const payerName = payer?.name ?? 'Unknown';
  const lines: string[] = [];

  lines.push(`🍽️ *${outing.title}*`);
  lines.push(
    `📅 ${formatShortDate(outing.date)}  •  ${calc.attendeeIds.length} attended  •  Paid by ${payerName}`,
  );
  lines.push(`💰 *Grand Total: ${formatINR(calc.grandTotalPaise)}*`);

  // Put actionable "Who Pays Whom" + UPI right near the top for WhatsApp readability
  const upiCreditors = new Set<string>();
  if (calc.transfers.length > 0) {
    lines.push('');
    lines.push(DIVIDER);
    lines.push('💸 *Who Pays Whom*');
    for (const transfer of calc.transfers) {
      const debtor = friendsById.get(transfer.debtorId)?.name ?? 'Unknown';
      const creditorFriend = friendsById.get(transfer.creditorId);
      const creditor = creditorFriend?.name ?? 'Unknown';
      if (transfer.isPaid) {
        lines.push(`✅ ${debtor} → ${creditor}: *${formatINR(transfer.amountPaise)}* _(Paid)_`);
      } else {
        lines.push(`⏳ ${debtor} → ${creditor}: *${formatINR(transfer.amountPaise)}*`);
        if (creditorFriend?.upiId) upiCreditors.add(creditorFriend.id);
      }
    }
  } else if (payer?.upiId) {
    upiCreditors.add(payer.id);
  }

  if (upiCreditors.size === 0 && payer?.upiId) {
    upiCreditors.add(payer.id);
  }

  if (upiCreditors.size > 0) {
    lines.push('');
    lines.push('📲 *UPI IDs*');
    for (const id of upiCreditors) {
      const friend = friendsById.get(id);
      if (friend?.upiId) {
        lines.push(`• ${friend.name}: \`${friend.upiId}\``);
      }
    }
  }

  lines.push('');
  lines.push(DIVIDER);
  lines.push('🧾 *Food Bill*');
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
  if (calc.deliveryFeePaise > 0) {
    lines.push(`Delivery fee: +${formatINR(calc.deliveryFeePaise)}`);
  }
  if (calc.serviceFeePaise > 0) {
    lines.push(`Service fee: +${formatINR(calc.serviceFeePaise)}`);
  }
  if (calc.packagingFeePaise > 0) {
    lines.push(`Packaging fee: +${formatINR(calc.packagingFeePaise)}`);
  }
  if (calc.hasFinalPaidOverride && calc.roundingOverrideDeltaPaise !== 0) {
    lines.push(`Bill rounding adj: ${formatINR(calc.roundingOverrideDeltaPaise, { signed: true })}`);
  }
  lines.push(
    `*Final Food Paid: ${formatINR(calc.finalFoodPayablePaise)}* _(×${calc.multiplier.toFixed(3)})_`,
  );

  if (calc.cabBreakdowns.length > 0) {
    lines.push('');
    lines.push(DIVIDER);
    lines.push('🚗 *Cabs & Misc* _(split separately)_');
    for (const cab of calc.cabBreakdowns) {
      const cabPayer = friendsById.get(cab.payerId)?.name ?? payerName;
      lines.push(`• *${cab.title}* — ${formatINR(cab.amountPaise)} _(paid by ${cabPayer})_`);
      lines.push(formatCabSplitSummary(cab, friendsById));
    }
  }

  const activeMembers = calc.memberBreakdowns.filter((m) => m.totalSharePaise > 0);
  if (activeMembers.length > 0) {
    lines.push('');
    lines.push(DIVIDER);
    lines.push('👥 *Per-Person Share*');
    for (const member of activeMembers) {
      const icon = member.dietaryTag === 'veg' ? '🟢' : '🔴';
      lines.push(`${icon} ${member.name}: *${formatINR(member.totalSharePaise)}*`);
      if (member.foodFinalPaise > 0 && member.cabSharePaise > 0) {
        lines.push(`   Food ${formatINR(member.foodFinalPaise)} + Cab ${formatINR(member.cabSharePaise)}`);
      } else if (member.cabSharePaise > 0) {
        lines.push(`   Cab only: ${formatINR(member.cabSharePaise)}`);
      }
    }
  }

  lines.push('');
  lines.push('_Split via PlateSplit_');

  return lines.join('\n');
}

export function formatBalancesWhatsAppSummary(
  balances: CumulativeBalances,
  friendsById: Map<string, Friend>,
): string {
  const lines: string[] = [];
  lines.push('💸 *PlateSplit · Cumulative Balances*');

  if (balances.netPairs.length === 0) {
    lines.push('All settled up! 🎉 No pending balances.');
    lines.push('');
    lines.push('_Split via PlateSplit_');
    return lines.join('\n');
  }

  lines.push(
    `Total pending: *${formatINR(balances.totalUnpaidPaise)}*  •  ${balances.netPairs.length} pending`,
  );

  // Group balances by creditor so each payer's total & UPI ID appear once
  const byCreditor = new Map<string, typeof balances.netPairs>();
  for (const pair of balances.netPairs) {
    const list = byCreditor.get(pair.creditorId) ?? [];
    list.push(pair);
    byCreditor.set(pair.creditorId, list);
  }

  for (const [creditorId, pairs] of byCreditor.entries()) {
    const creditorFriend = friendsById.get(creditorId);
    const creditorName = creditorFriend?.name ?? 'Unknown';
    const totalOwed = pairs.reduce((sum, p) => sum + p.netAmountPaise, 0);

    lines.push('');
    lines.push(DIVIDER);
    lines.push(`*${creditorName} is owed ${formatINR(totalOwed)}*`);
    if (creditorFriend?.upiId) {
      lines.push(`📲 UPI: \`${creditorFriend.upiId}\``);
    }

    for (const pair of pairs) {
      const debtorName = friendsById.get(pair.debtorId)?.name ?? 'Unknown';
      lines.push(`• ${debtorName} owes *${formatINR(pair.netAmountPaise)}*`);
      if (pair.contributions.length > 0) {
        for (const c of pair.contributions) {
          const amt = formatINR(c.signedAmountPaise, { signed: pair.contributions.length > 1 });
          lines.push(`   ↳ ${c.outingTitle} (${amt})`);
        }
      }
    }
  }

  lines.push('');
  lines.push('_Split via PlateSplit_');

  return lines.join('\n');
}
