import { describe, expect, it } from 'vitest';
import { calculateOuting } from '../calculator';
import type { Friend, Outing } from '../types';

const FRIENDS: Friend[] = [
  { id: 'a', name: 'Asha', dietaryTag: 'veg', isPayer: true },
  { id: 'b', name: 'Bala', dietaryTag: 'veg', isPayer: false },
  { id: 'c', name: 'Priya', dietaryTag: 'veg', isPayer: false },
];
const friendsById = new Map(FRIENDS.map((f) => [f.id, f]));

describe('multiple food payers per outing (per-item payerId)', () => {
  it('nets main bill payer A and single-item payer B accurately', () => {
    const outing: Outing = {
      id: 'o_movie',
      title: 'Movie',
      date: '2026-12-29',
      payerId: 'a',
      attendeeIds: ['a', 'b'],
      foodItems: [
        {
          id: 'i_tickets',
          name: 'Movie Tickets',
          qty: 2,
          unitPricePaise: 50000, // ₹1,000 paid by A (bill payer)
          allocation: 'all',
          customAttendeeIds: [],
        },
        {
          id: 'i_popcorn',
          name: 'Popcorn',
          qty: 1,
          unitPricePaise: 30000, // ₹300 paid by B
          allocation: 'all',
          customAttendeeIds: [],
          payerId: 'b',
        },
      ],
      charges: { taxPaise: 0, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    const a = calc.memberBreakdowns.find((m) => m.friendId === 'a')!;
    const b = calc.memberBreakdowns.find((m) => m.friendId === 'b')!;

    expect(a.paidFrontedPaise).toBe(100000);
    expect(b.paidFrontedPaise).toBe(30000);
    expect(a.totalSharePaise).toBe(65000);
    expect(b.totalSharePaise).toBe(65000);
    expect(a.netPaise).toBe(35000);
    expect(b.netPaise).toBe(-35000);
    expect(calc.transfers).toHaveLength(1);
    expect(calc.transfers[0]).toMatchObject({ debtorId: 'b', creditorId: 'a', amountPaise: 35000 });
  });

  it('reconciles 5% GST and separate cabs across 3 people with zero drift', () => {
    const outing: Outing = {
      id: 'o_multi_gst',
      title: 'Dinner + Drinks',
      date: '2026-12-29',
      payerId: 'a',
      attendeeIds: ['a', 'b', 'c'],
      foodItems: [
        {
          id: 'i_main',
          name: 'Main Course',
          qty: 1,
          unitPricePaise: 100000,
          allocation: 'all',
          customAttendeeIds: [],
        },
        {
          id: 'i_dessert',
          name: 'Dessert',
          qty: 1,
          unitPricePaise: 30000,
          allocation: 'all',
          customAttendeeIds: [],
          payerId: 'b',
        },
      ],
      charges: { taxPaise: 0, autoTaxPercent: 5, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [
        { id: 'c1', title: 'Auto', amountPaise: 12000, attendeeIds: ['a', 'b', 'c'], payerId: 'c' },
      ],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    const totalPaid = calc.memberBreakdowns.reduce((s, m) => s + m.paidFrontedPaise, 0);
    const totalShare = calc.memberBreakdowns.reduce((s, m) => s + m.totalSharePaise, 0);
    const totalNet = calc.memberBreakdowns.reduce((s, m) => s + m.netPaise, 0);

    expect(totalPaid).toBe(calc.grandTotalPaise);
    expect(totalShare).toBe(calc.grandTotalPaise);
    expect(totalNet).toBe(0);
    // Check that transfers match every member's net balance exactly
    const netFromTransfers = new Map<string, number>();
    for (const t of calc.transfers) {
      netFromTransfers.set(t.creditorId, (netFromTransfers.get(t.creditorId) ?? 0) + t.amountPaise);
      netFromTransfers.set(t.debtorId, (netFromTransfers.get(t.debtorId) ?? 0) - t.amountPaise);
    }
    for (const m of calc.memberBreakdowns) {
      expect(netFromTransfers.get(m.friendId) ?? 0).toBe(m.netPaise);
    }
  });
});
