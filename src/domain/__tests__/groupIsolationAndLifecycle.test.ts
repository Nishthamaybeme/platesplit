import { describe, expect, it } from 'vitest';
import { calculateCumulativeBalances } from '../balances';
import { getAvailableAllocationModes } from '../calculator';
import type { Friend, Outing } from '../types';

function makeOuting(
  id: string,
  title: string,
  payerId: string,
  attendeeIds: string[],
  amountPaise: number,
): Outing {
  return {
    id,
    title,
    date: '2026-12-30',
    payerId,
    attendeeIds,
    foodItems: [
      {
        id: `${id}_i1`,
        name: 'Bill',
        qty: 1,
        unitPricePaise: amountPaise,
        allocation: 'all',
        customAttendeeIds: [],
      },
    ],
    charges: {
      taxPaise: 0,
      deliveryFeePaise: 0,
      serviceFeePaise: 0,
      packagingFeePaise: 0,
      discounts: [],
    },
    cabExpenses: [],
    paidTransferKeys: {},
  };
}

describe('4-group isolation & independent per-group balances', () => {
  const me: Friend = { id: 'u_a', name: 'A', dietaryTag: 'veg', isPayer: true, isMe: true };
  const b: Friend = { id: 'u_b', name: 'B', dietaryTag: 'veg', isPayer: false };
  const c: Friend = { id: 'u_c', name: 'C', dietaryTag: 'non-veg', isPayer: false };
  const d: Friend = { id: 'u_d', name: 'D', dietaryTag: 'veg', isPayer: false };
  const e: Friend = { id: 'u_e', name: 'E', dietaryTag: 'veg', isPayer: false };

  it('keeps balances strictly isolated across 4 separate groups even when members overlap', () => {
    // Group 1: 4-person group (A, B, C, D) with 2 outings of different attendance
    const group1Friends = [me, b, c, d];
    const group1Outings = [
      makeOuting('g1_o1', 'Dinner', 'u_a', ['u_a', 'u_b', 'u_c', 'u_d'], 80000), // ₹200 each; B,C,D owe A ₹200
      makeOuting('g1_o2', 'Cab Snacks', 'u_b', ['u_a', 'u_b'], 20000), // ₹100 each; A owes B ₹100
    ];
    const g1Bal = calculateCumulativeBalances(group1Outings, group1Friends);

    // Group 2: Separate 2-person private group (A, B only — must NOT bleed into Group 1!)
    const group2Friends = [me, b];
    const group2Outings = [
      makeOuting('g2_o1', 'Private Coffee', 'u_b', ['u_a', 'u_b'], 50000), // A owes B ₹250
    ];
    const g2Bal = calculateCumulativeBalances(group2Outings, group2Friends);

    // Group 3: 3-person group (A, C, E) — all-veg? No, mixed diet with C
    const group3Friends = [me, c, e];
    const group3Outings = [
      makeOuting('g3_o1', 'Roadtrip', 'u_a', ['u_a', 'u_c', 'u_e'], 90000), // C,E owe A ₹300
    ];
    const g3Bal = calculateCumulativeBalances(group3Outings, group3Friends);

    // Group 4: 2-person all-veg group (A, E)
    const group4Friends = [me, e];
    const group4Outings = [
      makeOuting('g4_o1', 'Juice', 'u_a', ['u_a', 'u_e'], 10000), // E owes A ₹50
    ];
    const g4Bal = calculateCumulativeBalances(group4Outings, group4Friends);

    // Verify Group 1 B->A is ₹100 (₹200 - ₹100), completely unaffected by Group 2's ₹250!
    const g1BA = g1Bal.netPairs.find((p) => p.debtorId === 'u_b' && p.creditorId === 'u_a');
    expect(g1BA?.netAmountPaise).toBe(10000);
    expect(g1Bal.friendSummaries.map((s) => s.friendId).sort()).toEqual(['u_a', 'u_b', 'u_c', 'u_d']);

    // Verify Group 2 contains ONLY A & B, A owes B ₹250
    expect(g2Bal.netPairs).toHaveLength(1);
    expect(g2Bal.netPairs[0]).toMatchObject({
      debtorId: 'u_a',
      creditorId: 'u_b',
      netAmountPaise: 25000,
    });
    expect(g2Bal.friendSummaries.map((s) => s.friendId).sort()).toEqual(['u_a', 'u_b']);

    // Verify Group 3 contains ONLY A, C, E and shows mixed diet buttons
    expect(g3Bal.friendSummaries.map((s) => s.friendId).sort()).toEqual(['u_a', 'u_c', 'u_e']);
    expect(getAvailableAllocationModes(2, 1)).toEqual(['veg', 'non-veg', 'all', 'custom']);

    // Verify Group 4 (all-veg) hides Veg/Non-Veg buttons and shows only Split Equally + Custom
    expect(getAvailableAllocationModes(2, 0)).toEqual(['all', 'custom']);
    expect(g4Bal.netPairs[0]).toMatchObject({
      debtorId: 'u_e',
      creditorId: 'u_a',
      netAmountPaise: 5000,
    });
  });
});
