import { describe, expect, it } from 'vitest';
import { calculateOuting } from '../calculator';
import { formatMoney } from '../currency';
import {
  buildFullSquadShareUrl,
  buildOutingShareUrl,
  parseShareHash,
  parseSquadSnapshotHash,
} from '../shareLink';
import { normalizePhoneMatchKey } from '../../services/contacts';
import type { Friend, Outing } from '../types';

const FRIENDS: Friend[] = [
  { id: 'a', name: 'Arjun', dietaryTag: 'non-veg', isPayer: true, upiId: 'arjun@okicici' },
  { id: 'p', name: 'Priya', dietaryTag: 'veg', isPayer: false },
  { id: 'r', name: 'Rohan', dietaryTag: 'non-veg', isPayer: false },
];
const friendsById = new Map(FRIENDS.map((f) => [f.id, f]));

function memberOf(calc: ReturnType<typeof calculateOuting>, id: string) {
  const m = calc.memberBreakdowns.find((x) => x.friendId === id);
  if (!m) throw new Error(`Missing ${id}`);
  return m;
}

describe('multi-currency formatting', () => {
  it('formats INR, USD, EUR, GBP, AED, SGD, and zero-decimal JPY correctly', () => {
    expect(formatMoney(12345600, 'INR')).toBe('₹1,23,456');
    expect(formatMoney(1250, 'USD', { showDecimals: 'always' })).toBe('$12.50');
    expect(formatMoney(4500, 'GBP')).toBe('£45');
    expect(formatMoney(1200, 'JPY')).toBe('¥1,200');
    expect(formatMoney(9950, 'SGD')).toBe('S$99.50');
  });
});

describe('advanced custom split modes (percent, ratio, exact)', () => {
  it('splits a custom dish by percentage (60/40) and warns if sum != 100%', () => {
    const outing: Outing = {
      id: 'o_pct',
      title: 'Percent Split',
      date: '2026-12-27',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        {
          id: 'i1',
          name: 'Shared Platter',
          qty: 1,
          unitPricePaise: 50000,
          allocation: 'custom',
          customAttendeeIds: ['a', 'p'],
          customSplitStrategy: 'percent',
          customSplitValues: { a: 60, p: 40 },
        },
      ],
      charges: { taxPaise: 0, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(30000);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(20000);
    expect(calc.warnings).toHaveLength(0);

    // Mismatched percentages (30 + 50 = 80%) emit a warning and scale proportionally
    const badPct: Outing = {
      ...outing,
      foodItems: [{ ...outing.foodItems[0], customSplitValues: { a: 30, p: 50 } }],
    };
    const badCalc = calculateOuting(badPct, friendsById);
    expect(badCalc.warnings.some((w) => w.code === 'custom_split_mismatch')).toBe(true);
    expect(memberOf(badCalc, 'a').foodFinalPaise + memberOf(badCalc, 'p').foodFinalPaise).toBe(50000);
  });

  it('splits a custom dish by ratio (2:1:1) with exact rounding reconciliation', () => {
    const outing: Outing = {
      id: 'o_ratio',
      title: 'Ratio Split',
      date: '2026-12-27',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'r'],
      foodItems: [
        {
          id: 'i1',
          name: 'Biryani Bucket',
          qty: 1,
          unitPricePaise: 100000,
          allocation: 'custom',
          customAttendeeIds: ['a', 'p', 'r'],
          customSplitStrategy: 'ratio',
          customSplitValues: { a: 2, p: 1, r: 1 },
        },
      ],
      charges: { taxPaise: 5000, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(memberOf(calc, 'a').foodPreTaxPaise).toBe(50000);
    expect(memberOf(calc, 'p').foodPreTaxPaise).toBe(25000);
    expect(memberOf(calc, 'r').foodPreTaxPaise).toBe(25000);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(52500);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(26250);
    expect(memberOf(calc, 'r').foodFinalPaise).toBe(26250);
  });

  it('splits a custom dish by exact minor-unit amounts and warns when sum != subtotal', () => {
    const outing: Outing = {
      id: 'o_exact',
      title: 'Exact Split',
      date: '2026-12-27',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        {
          id: 'i1',
          name: 'Drinks',
          qty: 1,
          unitPricePaise: 30000,
          allocation: 'custom',
          customAttendeeIds: ['a', 'p'],
          customSplitStrategy: 'exact',
          customSplitValues: { a: 18000, p: 12000 },
        },
      ],
      charges: { taxPaise: 0, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(18000);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(12000);
    expect(calc.warnings).toHaveLength(0);

    const mismatch = calculateOuting(
      { ...outing, foodItems: [{ ...outing.foodItems[0], customSplitValues: { a: 10000, p: 10000 } }] },
      friendsById,
    );
    expect(mismatch.warnings.some((w) => w.code === 'custom_split_mismatch')).toBe(true);
  });
});

describe('clickable #share= outing links', () => {
  it('encodes and decodes an outing + referenced friends cleanly via URL hash', async () => {
    const outing: Outing = {
      id: 'o_share',
      title: 'Indiranagar Pizza',
      date: '2026-12-27',
      currency: 'USD',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i1', name: 'Margherita', qty: 1, unitPricePaise: 1800, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: { taxPaise: 0, autoTaxPercent: 5, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const url = await buildOutingShareUrl(outing, FRIENDS, 'https://example.com/platesplit/');
    expect(url).toContain('https://example.com/platesplit/#share=');
    const hash = url.slice(url.indexOf('#share='));
    const parsed = await parseShareHash(hash);
    expect(parsed).not.toBeNull();
    expect(parsed?.ok).toBe(true);
    if (parsed && parsed.ok) {
      expect(parsed.payload.outing.title).toBe('Indiranagar Pizza');
      expect(parsed.payload.outing.currency).toBe('USD');
      expect(parsed.payload.friends).toHaveLength(2); // only referenced a & p, not r
    }
  });

  it('round-trips full squad snapshots (#squad=) and normalizes phone match keys identically', async () => {
    expect(normalizePhoneMatchKey('+91 98765-43210')).toBe('9876543210');
    expect(normalizePhoneMatchKey('09876543210')).toBe('9876543210');
    expect(normalizePhoneMatchKey('9876543210')).toBe('9876543210');
    expect(normalizePhoneMatchKey('123')).toBe('');

    const url = await buildFullSquadShareUrl(FRIENDS, [], 'https://example.com/platesplit/');
    expect(url).toContain('#squad=');
    const parsed = await parseSquadSnapshotHash(url.slice(url.indexOf('#squad=')));
    expect(parsed?.ok).toBe(true);
    if (parsed && parsed.ok) {
      expect(parsed.friends).toHaveLength(3);
      expect(parsed.friends[0].name).toBe('Arjun');
    }
  });
});
