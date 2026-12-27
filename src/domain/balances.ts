import { calculateOuting } from './calculator';
import type {
  CumulativeBalances,
  Friend,
  FriendBalanceSummary,
  NetBalancePair,
  Outing,
  OutingCalculation,
  TransferContribution,
} from './types';

function canonicalPairKey(a: string, b: string): [string, string, string] {
  const sorted = [a, b].sort();
  return [sorted[0], sorted[1], `${sorted[0]}||${sorted[1]}`];
}

/**
 * Computes cumulative net balances across all outings, respecting each outing's Mark Paid toggles.
 * Opposite unpaid debts between the same two people across outings are netted together cleanly.
 */
export function calculateCumulativeBalances(
  outings: Outing[],
  friends: Friend[],
): CumulativeBalances {
  const friendsById = new Map(friends.map((friend) => [friend.id, friend]));
  const outingCalculations: Record<string, OutingCalculation> = {};

  interface PairAccumulator {
    firstId: string;
    secondId: string;
    /** Positive means firstId owes secondId; negative means secondId owes firstId. */
    signedPaise: number;
    contributions: TransferContribution[];
  }

  const pairMap = new Map<string, PairAccumulator>();
  const summaryMap = new Map<string, FriendBalanceSummary>();

  const ensureSummary = (friendId: string): FriendBalanceSummary => {
    let summary = summaryMap.get(friendId);
    if (!summary) {
      const friend = friendsById.get(friendId);
      summary = {
        friendId,
        name: friend?.name ?? 'Unknown',
        dietaryTag: friend?.dietaryTag ?? 'veg',
        upiId: friend?.upiId,
        totalOwedUnpaidPaise: 0,
        totalReceivableUnpaidPaise: 0,
        netUnpaidPaise: 0,
        totalSettledPaidPaise: 0,
        totalShareAcrossOutingsPaise: 0,
        outingsCount: 0,
      };
      summaryMap.set(friendId, summary);
    }
    return summary;
  };

  for (const friend of friends) {
    ensureSummary(friend.id);
  }

  let totalGroupSpendPaise = 0;
  let totalSettledPaise = 0;

  for (const outing of outings) {
    const calc = calculateOuting(outing, friendsById);
    outingCalculations[outing.id] = calc;
    totalGroupSpendPaise += calc.grandTotalPaise;

    for (const member of calc.memberBreakdowns) {
      const summary = ensureSummary(member.friendId);
      summary.totalShareAcrossOutingsPaise += member.totalSharePaise;
      if (member.isOutingAttendee || member.cabSharePaise > 0) {
        summary.outingsCount += 1;
      }
    }

    for (const transfer of calc.transfers) {
      if (transfer.isPaid) {
        totalSettledPaise += transfer.amountPaise;
        ensureSummary(transfer.debtorId).totalSettledPaidPaise += transfer.amountPaise;
        continue;
      }

      const [firstId, secondId, key] = canonicalPairKey(transfer.debtorId, transfer.creditorId);
      let acc = pairMap.get(key);
      if (!acc) {
        acc = { firstId, secondId, signedPaise: 0, contributions: [] };
        pairMap.set(key, acc);
      }

      const direction = transfer.debtorId === firstId ? 1 : -1;
      acc.signedPaise += direction * transfer.amountPaise;
      acc.contributions.push({
        outingId: outing.id,
        outingTitle: outing.title,
        outingDate: outing.date,
        signedAmountPaise: direction * transfer.amountPaise,
        transferKey: transfer.key,
      });
    }
  }

  const netPairs: NetBalancePair[] = [];
  let totalUnpaidPaise = 0;

  for (const acc of pairMap.values()) {
    if (acc.signedPaise === 0) continue;

    const firstOwesSecond = acc.signedPaise > 0;
    const debtorId = firstOwesSecond ? acc.firstId : acc.secondId;
    const creditorId = firstOwesSecond ? acc.secondId : acc.firstId;
    const netAmountPaise = Math.abs(acc.signedPaise);

    // Normalize contribution signs so positive always means debtorId owes creditorId
    const contributions = acc.contributions.map((c) => ({
      ...c,
      signedAmountPaise: firstOwesSecond ? c.signedAmountPaise : -c.signedAmountPaise,
    }));

    netPairs.push({
      debtorId,
      creditorId,
      netAmountPaise,
      contributions,
    });

    totalUnpaidPaise += netAmountPaise;
    ensureSummary(debtorId).totalOwedUnpaidPaise += netAmountPaise;
    ensureSummary(creditorId).totalReceivableUnpaidPaise += netAmountPaise;
  }

  netPairs.sort((a, b) => b.netAmountPaise - a.netAmountPaise);

  const friendSummaries = Array.from(summaryMap.values()).map((summary) => ({
    ...summary,
    netUnpaidPaise: summary.totalReceivableUnpaidPaise - summary.totalOwedUnpaidPaise,
  }));

  return {
    netPairs,
    friendSummaries,
    outingCalculations,
    totalGroupSpendPaise,
    totalUnpaidPaise,
    totalSettledPaise,
  };
}
