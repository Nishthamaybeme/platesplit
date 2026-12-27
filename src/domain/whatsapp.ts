import { formatMoney, type CurrencyCode } from './currency';
import type { CumulativeBalances, Friend, Outing, OutingCalculation } from './types';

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
  const currency = outing.currency ?? 'INR';
  const payer = friendsById.get(calc.payerId);
  const lines: string[] = [];

  lines.push(`*${outing.title}* — ${formatMoney(calc.grandTotalPaise, currency)}`);

  const upiCreditors = new Set<string>();
  const pendingTransfers = calc.transfers.filter((t) => !t.isPaid);
  const paidTransfers = calc.transfers.filter((t) => t.isPaid);

  if (calc.transfers.length === 0) {
    lines.push('All settled up!');
  } else {
    for (const transfer of pendingTransfers) {
      const debtor = friendsById.get(transfer.debtorId)?.name ?? 'Unknown';
      const creditorFriend = friendsById.get(transfer.creditorId);
      const creditor = creditorFriend?.name ?? 'Unknown';
      lines.push(`• ${debtor} owes ${creditor} *${formatMoney(transfer.amountPaise, currency)}*`);
      if (currency === 'INR' && creditorFriend?.upiId) upiCreditors.add(creditorFriend.id);
    }
    for (const transfer of paidTransfers) {
      const debtor = friendsById.get(transfer.debtorId)?.name ?? 'Unknown';
      const creditor = friendsById.get(transfer.creditorId)?.name ?? 'Unknown';
      lines.push(`• ${debtor} → ${creditor} ${formatMoney(transfer.amountPaise, currency)} ✅ Paid`);
    }
  }

  if (currency === 'INR' && pendingTransfers.length > 0 && upiCreditors.size === 0 && payer?.upiId) {
    upiCreditors.add(payer.id);
  }

  if (upiCreditors.size > 0) {
    lines.push('');
    for (const id of upiCreditors) {
      const friend = friendsById.get(id);
      if (friend?.upiId) {
        lines.push(`UPI (${friend.name}): \`${friend.upiId}\``);
      }
    }
  }

  return lines.join('\n');
}

export function formatBalancesWhatsAppSummary(
  balances: CumulativeBalances,
  friendsById: Map<string, Friend>,
  currency: CurrencyCode = 'INR',
): string {
  const lines: string[] = [];

  if (balances.netPairs.length === 0) {
    lines.push('*PlateSplit · Balances*');
    lines.push('All settled up!');
    return lines.join('\n');
  }

  lines.push(`*PlateSplit · Balances* (Pending: *${formatMoney(balances.totalUnpaidPaise, currency)}*)`);

  const upiCreditors = new Set<string>();
  for (const pair of balances.netPairs) {
    const debtor = friendsById.get(pair.debtorId)?.name ?? 'Unknown';
    const creditorFriend = friendsById.get(pair.creditorId);
    const creditor = creditorFriend?.name ?? 'Unknown';
    lines.push(`• ${debtor} owes ${creditor} *${formatMoney(pair.netAmountPaise, currency)}*`);
    if (currency === 'INR' && creditorFriend?.upiId) upiCreditors.add(creditorFriend.id);
  }

  if (upiCreditors.size > 0) {
    lines.push('');
    for (const id of upiCreditors) {
      const friend = friendsById.get(id);
      if (friend?.upiId) {
        lines.push(`UPI (${friend.name}): \`${friend.upiId}\``);
      }
    }
  }

  return lines.join('\n');
}
