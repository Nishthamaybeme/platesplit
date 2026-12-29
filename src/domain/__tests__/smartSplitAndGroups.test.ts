import { describe, expect, it } from 'vitest';
import { calculateCumulativeBalances } from '../balances';
import { getAvailableAllocationModes, hasMixedDiet } from '../calculator';
import type { Friend, Outing } from '../types';

const BANGALORE_BUDDIES: Friend[] = [
  { id: 'f1', name: 'Asha', dietaryTag: 'veg', isPayer: true },
  { id: 'f2', name: 'Bala', dietaryTag: 'veg', isPayer: false },
  { id: 'f3', name: 'Charan', dietaryTag: 'veg', isPayer: false },
  { id: 'f4', name: 'Divya', dietaryTag: 'non-veg', isPayer: false },
  { id: 'f5', name: 'Eshan', dietaryTag: 'non-veg', isPayer: false },
];

describe('smart allocation modes based on attendee diet mix', () => {
  it('hides Veg and Non-Veg buttons when all attendees are Veg', () => {
    expect(hasMixedDiet(2, 0)).toBe(false);
    expect(getAvailableAllocationModes(2, 0)).toEqual(['all', 'custom']);
  });

  it('hides Veg and Non-Veg buttons when all attendees are Non-Veg', () => {
    expect(hasMixedDiet(0, 3)).toBe(false);
    expect(getAvailableAllocationModes(0, 3)).toEqual(['all', 'custom']);
  });

  it('hides Veg and Non-Veg buttons when there are no attendees yet', () => {
    expect(getAvailableAllocationModes(0, 0)).toEqual(['all', 'custom']);
  });

  it('shows Veg, Non-Veg, Split Equally, and Custom when attendees are mixed', () => {
    expect(hasMixedDiet(2, 1)).toBe(true);
    expect(getAvailableAllocationModes(2, 1)).toEqual(['veg', 'non-veg', 'all', 'custom']);
  });

  it('keeps an existing legacy veg/non-veg tag visible while editing an older item', () => {
    expect(getAvailableAllocationModes(2, 0, 'veg')).toEqual(['all', 'veg', 'custom']);
    expect(getAvailableAllocationModes(0, 2, 'non-veg')).toEqual(['all', 'non-veg', 'custom']);
  });
});

describe('Splitwise group variable attendance & cancelled balances', () => {
  it('nets opposite balances across two outings with different subsets of a 5-person group', () => {
    // Outing 1: 3 of 5 friends went (Asha, Bala, Charan) — Asha paid ₹900 (₹300 each, Bala owes Asha ₹300, Charan owes Asha ₹300)
    const outing1: Outing = {
      id: 'o1',
      title: 'Friday Lunch',
      date: '2026-12-28',
      payerId: 'f1',
      attendeeIds: ['f1', 'f2', 'f3'],
      foodItems: [
        {
          id: 'i1',
          name: 'Thali Combo',
          qty: 1,
          unitPricePaise: 90000,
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

    // Outing 2: 2 of 5 friends went (Asha, Bala) — Bala paid ₹400 (₹200 each, Asha owes Bala ₹200)
    const outing2: Outing = {
      id: 'o2',
      title: 'Saturday Coffee',
      date: '2026-12-29',
      payerId: 'f2',
      attendeeIds: ['f1', 'f2'],
      foodItems: [
        {
          id: 'i2',
          name: 'Cold Coffee',
          qty: 2,
          unitPricePaise: 20000,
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

    const balances = calculateCumulativeBalances([outing1, outing2], BANGALORE_BUDDIES);

    // Opposite Asha↔Bala debts cancel: Bala owed Asha ₹300, Asha owed Bala ₹200 → Bala owes Asha ₹100
    const abPair = balances.netPairs.find(
      (p) =>
        (p.debtorId === 'f2' && p.creditorId === 'f1') ||
        (p.debtorId === 'f1' && p.creditorId === 'f2'),
    );
    expect(abPair).toBeDefined();
    expect(abPair?.debtorId).toBe('f2');
    expect(abPair?.creditorId).toBe('f1');
    expect(abPair?.netAmountPaise).toBe(10000);
    expect(abPair?.contributions).toHaveLength(2);

    // Charan still owes Asha ₹300
    const caPair = balances.netPairs.find(
      (p) => p.debtorId === 'f3' && p.creditorId === 'f1',
    );
    expect(caPair?.netAmountPaise).toBe(30000);

    // Divya & Eshan did not attend either outing, so they owe nothing
    expect(balances.netPairs.some((p) => p.debtorId === 'f4' || p.debtorId === 'f5')).toBe(false);
    expect(balances.totalUnpaidPaise).toBe(40000);
  });
});
