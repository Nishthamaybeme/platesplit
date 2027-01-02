import { describe, expect, it } from 'vitest';
import { calculateCumulativeBalances } from '../balances';
import { calculateOuting, makeTransferKey } from '../calculator';
import { apportionByWeights, formatINR, rupeesToPaise, splitEqually } from '../money';
import { createSampleState } from '../sampleData';
import { exportBackupJson, parseAndValidateBackupJson } from '../storage';
import type { Friend, Outing } from '../types';
import { formatBalancesWhatsAppSummary, formatOutingWhatsAppSummary } from '../whatsapp';

const FRIENDS: Friend[] = [
  { id: 'a', name: 'Arjun', dietaryTag: 'non-veg', isPayer: true, upiId: 'arjun@okicici' },
  { id: 'p', name: 'Priya', dietaryTag: 'veg', isPayer: false, upiId: 'priya@okhdfc' },
  { id: 'r', name: 'Rohan', dietaryTag: 'non-veg', isPayer: false },
  { id: 'n', name: 'Ananya', dietaryTag: 'veg', isPayer: false },
  { id: 'k', name: 'Kabir', dietaryTag: 'non-veg', isPayer: true },
];

const friendsById = new Map(FRIENDS.map((f) => [f.id, f]));

function memberOf(calc: ReturnType<typeof calculateOuting>, id: string) {
  const member = calc.memberBreakdowns.find((m) => m.friendId === id);
  if (!member) throw new Error(`Missing member breakdown for ${id}`);
  return member;
}

describe('money helpers', () => {
  it('parses rupees strings without floating-point drift', () => {
    expect(rupeesToPaise('1,234.56')).toBe(123456);
    expect(rupeesToPaise('0.1')).toBe(10);
    expect(rupeesToPaise('99.995')).toBe(10000);
    expect(rupeesToPaise('₹ 450')).toBe(45000);
    expect(rupeesToPaise('')).toBe(0);
    expect(rupeesToPaise('abc')).toBe(0);
  });

  it('formats INR with Indian grouping and auto/always paise', () => {
    expect(formatINR(12345600)).toBe('₹1,23,456');
    expect(formatINR(12345650)).toBe('₹1,23,456.50');
    expect(formatINR(45000, { showPaise: 'always' })).toBe('₹450.00');
    expect(formatINR(-2500, { showPaise: 'auto' })).toBe('-₹25');
    expect(formatINR(2500, { signed: true })).toBe('+₹25');
  });

  it('reconciles equal split remainders deterministically', () => {
    const shares = splitEqually(10000, ['a', 'b', 'c']);
    expect(shares).toEqual({ a: 3334, b: 3333, c: 3333 });
    expect(shares.a + shares.b + shares.c).toBe(10000);
  });

  it('uses largest remainder method for weighted apportionment', () => {
    // 100 paise weighted 1:1:1 -> 34, 33, 33
    const equal = apportionByWeights(100, [
      { id: 'x', weight: 1 },
      { id: 'y', weight: 1 },
      { id: 'z', weight: 1 },
    ]);
    expect(Object.values(equal).reduce((s, v) => s + v, 0)).toBe(100);

    // 101 paise weighted 1:2:5 -> exact 12.625, 25.25, 63.125 -> remainders .625, .25, .125
    // floors: 12, 25, 63 (sum 100, rem 1) -> goes to first (0.625)
    const weighted = apportionByWeights(101, [
      { id: 'x', weight: 1 },
      { id: 'y', weight: 2 },
      { id: 'z', weight: 5 },
    ]);
    expect(weighted).toEqual({ x: 13, y: 25, z: 63 });
  });
});

describe('proportional tax, fees, and whole-bill discount math', () => {
  it('allocates GST, delivery, packaging, and whole-bill discount via Multiplier = FinalPayable / EligibleSubtotal', () => {
    const outing: Outing = {
      id: 'o1',
      title: 'Test Dinner',
      date: '2026-12-10',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'r'], // a=non-veg, p=veg, r=non-veg
      foodItems: [
        { id: 'i1', name: 'Paneer Tikka', qty: 1, unitPricePaise: 30000, allocation: 'veg', customAttendeeIds: [] },
        { id: 'i2', name: 'Chicken Tikka', qty: 1, unitPricePaise: 60000, allocation: 'non-veg', customAttendeeIds: [] },
        { id: 'i3', name: 'Naan', qty: 3, unitPricePaise: 10000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 12000, // ₹120
        deliveryFeePaise: 6000, // ₹60
        serviceFeePaise: 3000, // ₹30
        packagingFeePaise: 3000, // ₹30
        discounts: [{ id: 'd1', label: 'Whole bill', amountPaise: 12000, scope: 'all' }], // -₹120
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    // Pre-tax: p = 300 + 100 = 400, a = 300 + 100 = 400, r = 300 + 100 = 400 -> Total 1200
    // Final = 1200 + 120 + 60 + 30 + 30 - 120 = 1320 -> Multiplier = 1320 / 1200 = 1.1
    const calc = calculateOuting(outing, friendsById);
    expect(calc.foodSubtotalPaise).toBe(120000);
    expect(calc.eligibleFoodSubtotalPaise).toBe(120000);
    expect(calc.finalFoodPayablePaise).toBe(132000);
    expect(calc.multiplier).toBeCloseTo(1.1, 10);

    expect(memberOf(calc, 'p').foodFinalPaise).toBe(44000);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(44000);
    expect(memberOf(calc, 'r').foodFinalPaise).toBe(44000);
    expect(calc.warnings).toHaveLength(0);
  });

  it('scales unequal pre-tax food shares proportionally (never equally for tax/fees)', () => {
    const outing: Outing = {
      id: 'o2',
      title: 'Unequal Bill',
      date: '2026-12-11',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i1', name: 'Salad', qty: 1, unitPricePaise: 20000, allocation: 'veg', customAttendeeIds: [] },
        { id: 'i2', name: 'Steak Platter', qty: 1, unitPricePaise: 80000, allocation: 'non-veg', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 5000,
        deliveryFeePaise: 5000,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    // Final = 1100, eligible = 1000, multiplier = 1.1
    // Priya: 200 * 1.1 = 220 (NOT 250!), Arjun: 800 * 1.1 = 880
    const calc = calculateOuting(outing, friendsById);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(22000);
    expect(memberOf(calc, 'p').foodAdjustmentPaise).toBe(2000);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(88000);
    expect(memberOf(calc, 'a').foodAdjustmentPaise).toBe(8000);
  });
});

describe('custom veg / non-veg discounts and custom item assignments', () => {
  it('applies veg-specific discount only to veg-item recipients before the shared multiplier', () => {
    const outing: Outing = {
      id: 'o3',
      title: 'Veg Offer Night',
      date: '2026-12-12',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'n'], // p=veg, n=veg, a=non-veg
      foodItems: [
        { id: 'i1', name: 'Veg Thali', qty: 2, unitPricePaise: 20000, allocation: 'veg', customAttendeeIds: [] }, // p=200, n=200
        { id: 'i2', name: 'Chicken Roast', qty: 1, unitPricePaise: 40000, allocation: 'non-veg', customAttendeeIds: [] }, // a=400
        { id: 'i3', name: 'Shared Dessert', qty: 1, unitPricePaise: 30000, allocation: 'all', customAttendeeIds: [] }, // 100 each
      ],
      charges: {
        taxPaise: 10000, // 10% on ₹1000 eligible subtotal
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [
          { id: 'd1', label: 'Veg ₹100 Off', amountPaise: 10000, scope: 'veg' },
        ],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    // Pre-tax: p=300, n=300, a=500 (Total 1100)
    // Veg discount ₹100 -> p: -50, n: -50, a: 0
    // Eligible: p=250, n=250, a=500 (Total 1000)
    // Final payable: 1000 + 100 tax = 1100 -> Multiplier = 1100 / 1000 = 1.10
    const calc = calculateOuting(outing, friendsById);
    expect(calc.appliedVegDiscountPaise).toBe(10000);
    expect(calc.eligibleFoodSubtotalPaise).toBe(100000);
    expect(calc.multiplier).toBeCloseTo(1.1, 10);

    expect(memberOf(calc, 'p').vegDiscountPaise).toBe(5000);
    expect(memberOf(calc, 'p').eligibleFoodPaise).toBe(25000);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(27500);

    expect(memberOf(calc, 'n').vegDiscountPaise).toBe(5000);
    expect(memberOf(calc, 'n').foodFinalPaise).toBe(27500);

    expect(memberOf(calc, 'a').vegDiscountPaise).toBe(0);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(55000);
    expect(27500 + 27500 + 55000).toBe(calc.finalFoodPayablePaise);
  });

  it('caps category discount exceeding eligible subtotal and emits a warning', () => {
    const outing: Outing = {
      id: 'o4',
      title: 'Over-discounted Veg',
      date: '2026-12-12',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i1', name: 'Roti', qty: 1, unitPricePaise: 5000, allocation: 'veg', customAttendeeIds: [] },
        { id: 'i2', name: 'Mutton Curry', qty: 1, unitPricePaise: 50000, allocation: 'non-veg', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 2500,
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [{ id: 'd1', label: 'Big Veg Coupon', amountPaise: 10000, scope: 'veg' }],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(calc.appliedVegDiscountPaise).toBe(5000);
    expect(calc.warnings.some((w) => w.code === 'discount_exceeds_eligible')).toBe(true);
    expect(memberOf(calc, 'p').eligibleFoodPaise).toBe(0);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(0);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(52500);
  });

  it('splits custom items only across checked custom attendees inside the outing and flags excluded ones', () => {
    const outing: Outing = {
      id: 'o5',
      title: 'Custom Drinks',
      date: '2026-12-12',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'r'],
      foodItems: [
        {
          id: 'i1',
          name: 'Craft Mocktails',
          qty: 2,
          unitPricePaise: 15000,
          allocation: 'custom',
          customAttendeeIds: ['p', 'r', 'k'], // k is NOT attending outing
        },
      ],
      charges: {
        taxPaise: 0,
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(calc.warnings.some((w) => w.code === 'custom_attendee_outside_outing')).toBe(true);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(15000);
    expect(memberOf(calc, 'r').foodFinalPaise).toBe(15000);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(0);
    expect(calc.memberBreakdowns.some((m) => m.friendId === 'k')).toBe(false);
  });

  it('flags unallocated veg item when no veg attendees are in the outing (no NaN/divide-by-zero)', () => {
    const outing: Outing = {
      id: 'o6',
      title: 'All Non-Veg Crew',
      date: '2026-12-12',
      payerId: 'a',
      attendeeIds: ['a', 'r'],
      foodItems: [
        { id: 'i1', name: 'Paneer', qty: 1, unitPricePaise: 20000, allocation: 'veg', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 1000,
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(calc.warnings.some((w) => w.code === 'unallocated_item')).toBe(true);
    expect(calc.unallocatedFoodPaise).toBe(20000);
    expect(Number.isFinite(calc.multiplier)).toBe(true);
  });

  it('applies non-veg discount alongside veg discount and whole-bill discount accurately', () => {
    const outing: Outing = {
      id: 'o_combo_disc',
      title: 'Combo Offers',
      date: '2026-12-12',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'r'], // p=veg, a=non-veg, r=non-veg
      foodItems: [
        { id: 'i1', name: 'Dal Makhani', qty: 1, unitPricePaise: 30000, allocation: 'veg', customAttendeeIds: [] }, // p=300
        { id: 'i2', name: 'Tandoori Chicken', qty: 1, unitPricePaise: 80000, allocation: 'non-veg', customAttendeeIds: [] }, // a=400, r=400
      ],
      charges: {
        taxPaise: 10000, // +₹100
        deliveryFeePaise: 5000, // +₹50
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [
          { id: 'd_v', label: 'Veg 50', amountPaise: 5000, scope: 'veg' }, // p: 300 -> 250
          { id: 'd_nv', label: 'Non-Veg 100', amountPaise: 10000, scope: 'non-veg' }, // a: 350, r: 350
          { id: 'd_all', label: 'Bank 100', amountPaise: 10000, scope: 'all' }, // -100 whole bill
        ],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    // Eligible: p=250, a=350, r=350 -> total 950
    // Final: 950 + 100 + 50 - 100 = 1000 -> multiplier = 1000/950
    const calc = calculateOuting(outing, friendsById);
    expect(calc.appliedVegDiscountPaise).toBe(5000);
    expect(calc.appliedNonVegDiscountPaise).toBe(10000);
    expect(calc.wholeBillDiscountPaise).toBe(10000);
    expect(calc.eligibleFoodSubtotalPaise).toBe(95000);
    expect(calc.finalFoodPayablePaise).toBe(100000);
    expect(calc.multiplier).toBeCloseTo(100000 / 95000, 10);
    expect(memberOf(calc, 'p').foodFinalPaise + memberOf(calc, 'a').foodFinalPaise + memberOf(calc, 'r').foodFinalPaise).toBe(100000);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(memberOf(calc, 'r').foodFinalPaise);
  });

  it('falls back to veg attendees food share when veg discount is set without veg-tagged items', () => {
    const outing: Outing = {
      id: 'o_fallback',
      title: 'Shared Only',
      date: '2026-12-12',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i1', name: 'Mixed Starter Box', qty: 1, unitPricePaise: 60000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 0,
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [{ id: 'd_v', label: 'Veg Coupon', amountPaise: 5000, scope: 'veg' }],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(calc.warnings.some((w) => w.code === 'discount_fallback_attendees')).toBe(true);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(25000);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(30000);
  });
});

describe('rounding reconciliation', () => {
  it('reconciles fractional paise so member food totals always sum EXACTLY to final payable', () => {
    const outing: Outing = {
      id: 'o_round',
      title: 'Three-Way Rounding Test',
      date: '2026-12-13',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'r'],
      foodItems: [
        { id: 'i1', name: 'Pizza', qty: 1, unitPricePaise: 10000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 500, // 5% GST -> ₹105 -> ₹35 each exact
        deliveryFeePaise: 100, // +₹1 -> ₹106 -> ₹35.3333... each
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    const sum = calc.memberBreakdowns.reduce((acc, m) => acc + m.foodFinalPaise, 0);
    expect(sum).toBe(10600);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(3534);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(3533);
    expect(memberOf(calc, 'r').foodFinalPaise).toBe(3533);
    for (const member of calc.memberBreakdowns) {
      expect(Math.abs(member.roundingDeltaPaise)).toBeLessThan(1);
    }
  });

  it('reconciles actual card paid override through the multiplier', () => {
    const outing: Outing = {
      id: 'o_override',
      title: 'Rounded Restaurant Bill',
      date: '2026-12-14',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'n'],
      foodItems: [
        { id: 'i1', name: 'Meal', qty: 1, unitPricePaise: 100000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 5048, // computed ₹1,050.48
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [],
        finalPaidOverridePaise: 105000, // card charged ₹1,050.00
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(calc.hasFinalPaidOverride).toBe(true);
    expect(calc.computedFinalPayablePaise).toBe(105048);
    expect(calc.finalFoodPayablePaise).toBe(105000);
    expect(calc.roundingOverrideDeltaPaise).toBe(-48);
    expect(calc.multiplier).toBeCloseTo(1.05, 10);
    const sum = calc.memberBreakdowns.reduce((acc, m) => acc + m.foodFinalPaise, 0);
    expect(sum).toBe(105000);
  });

  it('maintains exact sum invariant across arbitrary prime amounts and uneven weights', () => {
    const cases = [
      { weights: [13700, 29300, 41900, 7100, 18100], tax: 7319, fee: 4913, disc: 12317 },
      { weights: [10001, 10001, 10001], tax: 1, fee: 0, disc: 0 },
      { weights: [3333, 6667, 19999], tax: 4231, fee: 1709, disc: 5000 },
    ];

    for (const c of cases) {
      const attendees = c.weights.map((_, i) => FRIENDS[i].id);
      const outing: Outing = {
        id: 'stress',
        title: 'Stress',
        date: '2026-12-15',
        payerId: 'a',
        attendeeIds: attendees,
        foodItems: c.weights.map((w, i) => ({
          id: `i_${i}`,
          name: `Dish ${i}`,
          qty: 1,
          unitPricePaise: w,
          allocation: 'custom' as const,
          customAttendeeIds: [attendees[i]],
        })),
        charges: {
          taxPaise: c.tax,
          deliveryFeePaise: c.fee,
          serviceFeePaise: 0,
          packagingFeePaise: 0,
          discounts: [{ id: 'd', label: 'Off', amountPaise: c.disc, scope: 'all' }],
          finalPaidOverridePaise: null,
        },
        cabExpenses: [],
        paidTransferKeys: {},
      };

      const calc = calculateOuting(outing, friendsById);
      const total = calc.memberBreakdowns.reduce((s, m) => s + m.foodFinalPaise, 0);
      expect(total).toBe(calc.finalFoodPayablePaise);
    }
  });
});

describe('variable-attendance cab & misc math (isolated from food multiplier)', () => {
  it('never mixes cab expenses into the food tax multiplier and supports independent subsets', () => {
    const baseFoodOnly: Outing = {
      id: 'o_cab',
      title: 'Food + 2 Cabs',
      date: '2026-12-16',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'r', 'n', 'k'],
      foodItems: [
        { id: 'i1', name: 'Thalis', qty: 5, unitPricePaise: 20000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 10000,
        deliveryFeePaise: 5000,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [{ id: 'd1', label: 'Promo', amountPaise: 5000, scope: 'all' }],
        finalPaidOverridePaise: null,
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const withCabs: Outing = {
      ...baseFoodOnly,
      cabExpenses: [
        { id: 'c1', title: 'Cab going', amountPaise: 30000, attendeeIds: ['a', 'p'], payerId: 'a' }, // ₹150 each
        { id: 'c2', title: 'Auto back', amountPaise: 10000, attendeeIds: ['p', 'r', 'n'], payerId: 'k' }, // ₹33.34, ₹33.33, ₹33.33
      ],
    };

    const calcFoodOnly = calculateOuting(baseFoodOnly, friendsById);
    const calcWithCabs = calculateOuting(withCabs, friendsById);

    // Food multiplier and every person's final food share must be IDENTICAL
    expect(calcWithCabs.multiplier).toBe(calcFoodOnly.multiplier);
    expect(calcWithCabs.finalFoodPayablePaise).toBe(calcFoodOnly.finalFoodPayablePaise);
    for (const id of ['a', 'p', 'r', 'n', 'k']) {
      expect(memberOf(calcWithCabs, id).foodFinalPaise).toBe(
        memberOf(calcFoodOnly, id).foodFinalPaise,
      );
    }

    // Cab shares verified independently
    expect(memberOf(calcWithCabs, 'a').cabSharePaise).toBe(15000);
    expect(memberOf(calcWithCabs, 'p').cabSharePaise).toBe(15000 + 3334);
    expect(memberOf(calcWithCabs, 'r').cabSharePaise).toBe(3333);
    expect(memberOf(calcWithCabs, 'n').cabSharePaise).toBe(3333);
    expect(memberOf(calcWithCabs, 'k').cabSharePaise).toBe(0);
    expect(calcWithCabs.cabTotalPaise).toBe(40000);
    expect(calcWithCabs.grandTotalPaise).toBe(calcFoodOnly.finalFoodPayablePaise + 40000);

    // Kabir paid ₹100 auto for p/r/n and owes Arjun ₹220 food -> check transfers
    const transferPtoA = calcWithCabs.transfers.find((t) => t.debtorId === 'p' && t.creditorId === 'a');
    const transferPtoK = calcWithCabs.transfers.find((t) => t.debtorId === 'p' && t.creditorId === 'k');
    expect(transferPtoA?.amountPaise).toBe(22000 + 15000);
    expect(transferPtoK?.amountPaise).toBe(3334);
  });

  it('supports cab-only attendees who did not share the food bill', () => {
    const outing: Outing = {
      id: 'o_cab_only',
      title: 'Food + Friend Joined Cab',
      date: '2026-12-16',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i1', name: 'Dinner', qty: 2, unitPricePaise: 25000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: { taxPaise: 5000, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [
        { id: 'c1', title: 'Airport drop', amountPaise: 60000, attendeeIds: ['a', 'k'], payerId: 'a' },
      ],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(memberOf(calc, 'k').isOutingAttendee).toBe(false);
    expect(memberOf(calc, 'k').foodFinalPaise).toBe(0);
    expect(memberOf(calc, 'k').cabSharePaise).toBe(30000);
    expect(memberOf(calc, 'p').cabSharePaise).toBe(0);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(27500);
  });
});

describe('cumulative balances, Mark Paid toggle, netting, WhatsApp & backup JSON', () => {
  it('nets mutual unpaid balances across outings and excludes transfers marked paid', () => {
    const outing1: Outing = {
      id: 'o1',
      title: 'Outing 1',
      date: '2026-12-01',
      payerId: 'a',
      attendeeIds: ['a', 'p', 'r'],
      foodItems: [
        { id: 'i1', name: 'Dinner', qty: 1, unitPricePaise: 90000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: { taxPaise: 0, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [],
      paidTransferKeys: {
        [makeTransferKey('r', 'a')]: true, // Rohan paid ₹300
      },
    };

    const outing2: Outing = {
      id: 'o2',
      title: 'Outing 2',
      date: '2026-12-05',
      payerId: 'p', // Priya paid!
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i2', name: 'Coffee', qty: 1, unitPricePaise: 20000, allocation: 'all', customAttendeeIds: [] },
      ],
      charges: { taxPaise: 0, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    // Outing 1 unpaid: p owes a ₹300 (r->a ₹300 marked paid)
    // Outing 2 unpaid: a owes p ₹100
    // Cumulative net: p owes a ₹200
    const balances = calculateCumulativeBalances([outing1, outing2], FRIENDS);
    expect(balances.totalSettledPaise).toBe(30000);
    expect(balances.totalUnpaidPaise).toBe(20000);
    expect(balances.netPairs).toHaveLength(1);
    expect(balances.netPairs[0].debtorId).toBe('p');
    expect(balances.netPairs[0].creditorId).toBe('a');
    expect(balances.netPairs[0].netAmountPaise).toBe(20000);
    expect(balances.netPairs[0].contributions).toHaveLength(2);
  });

  it('formats WhatsApp summaries and validates JSON backup export/import round-trip', () => {
    const sample = createSampleState();
    const balances = calculateCumulativeBalances(sample.outings, sample.friends);
    const friendsMap = new Map(sample.friends.map((f) => [f.id, f]));

    const outingSummary = formatOutingWhatsAppSummary(
      sample.outings[0],
      balances.outingCalculations[sample.outings[0].id],
      friendsMap,
    );
    expect(outingSummary).toContain('*Friday Koramangala Dinner*');
    expect(outingSummary).toContain('arjun.k@okicici');
    expect(outingSummary).toContain('owes');
    expect(outingSummary).not.toContain('Items subtotal');

    const balancesSummary = formatBalancesWhatsAppSummary(balances, friendsMap);
    expect(balancesSummary).toContain('*PlateSplit · Balances*');
    expect(balancesSummary).toContain('owes');

    const json = exportBackupJson(sample);
    const parsed = parseAndValidateBackupJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.friends).toHaveLength(sample.friends.length);
      expect(parsed.state.outings).toHaveLength(sample.outings.length);
      expect(parsed.state.outings[0].cabExpenses).toHaveLength(2);
    }

    expect(parseAndValidateBackupJson('{not json').ok).toBe(false);
    expect(parseAndValidateBackupJson('{"friends":[]}').ok).toBe(false);
  });

  it('computes dynamic autoTaxPercent (default 5%) live and preserves manual taxPaise when null', () => {
    const outing: Outing = {
      id: 'o_auto_tax',
      title: 'Auto 5% GST',
      date: '2026-12-27',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i1', name: 'Paneer', qty: 1, unitPricePaise: 40000, allocation: 'veg', customAttendeeIds: [] },
        { id: 'i2', name: 'Chicken', qty: 1, unitPricePaise: 60000, allocation: 'non-veg', customAttendeeIds: [] },
      ],
      charges: {
        taxPaise: 0,
        autoTaxPercent: 5,
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [{ id: 'd1', label: 'Veg 100', amountPaise: 10000, scope: 'veg' }],
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    // Eligible = 300 + 600 = 900 -> 5% auto GST = ₹45.00
    const calc = calculateOuting(outing, friendsById);
    expect(calc.autoTaxPercent).toBe(5);
    expect(calc.taxPaise).toBe(4500);
    expect(calc.finalFoodPayablePaise).toBe(94500);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(31500); // 300 * 1.05
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(63000); // 600 * 1.05

    // Manual override (autoTaxPercent: null) uses exact taxPaise
    const manualCalc = calculateOuting(
      { ...outing, charges: { ...outing.charges, autoTaxPercent: null, taxPaise: 8820 } },
      friendsById,
    );
    expect(manualCalc.autoTaxPercent).toBeNull();
    expect(manualCalc.taxPaise).toBe(8820);
  });

  it('supports per-item GST (0% included vs 5% extra) and keeps exact reconciliation', () => {
    const outing: Outing = {
      id: 'o_item_gst',
      title: 'Mixed GST Dinner',
      date: '2027-01-02',
      payerId: 'a',
      attendeeIds: ['a', 'p'],
      foodItems: [
        { id: 'i1', name: 'Paneer Tikka', qty: 1, unitPricePaise: 20000, allocation: 'veg', customAttendeeIds: [], gstPercent: 5 },
        { id: 'i2', name: 'Cold Drink MRP', qty: 1, unitPricePaise: 10000, allocation: 'non-veg', customAttendeeIds: [], gstPercent: 0 },
      ],
      charges: {
        taxPaise: 0,
        autoTaxPercent: 5,
        deliveryFeePaise: 0,
        serviceFeePaise: 0,
        packagingFeePaise: 0,
        discounts: [],
      },
      cabExpenses: [],
      paidTransferKeys: {},
    };

    const calc = calculateOuting(outing, friendsById);
    expect(calc.hasPerItemGst).toBe(true);
    expect(calc.taxPaise).toBe(1000); // Only ₹10 GST on ₹200 Paneer; ₹0 on ₹100 Cold Drink
    expect(calc.finalFoodPayablePaise).toBe(31000);
    expect(memberOf(calc, 'p').foodFinalPaise).toBe(21000);
    expect(memberOf(calc, 'a').foodFinalPaise).toBe(10000);

    // With a ₹30 whole-bill fee -> apportioned 200:100 (₹20 to Priya, ₹10 to Arjun)
    const withFee = calculateOuting(
      { ...outing, charges: { ...outing.charges, deliveryFeePaise: 3000 } },
      friendsById,
    );
    expect(withFee.finalFoodPayablePaise).toBe(34000);
    expect(memberOf(withFee, 'p').foodFinalPaise).toBe(23000);
    expect(memberOf(withFee, 'a').foodFinalPaise).toBe(11000);

    // All items 0% GST overrides default autoTaxPercent: 5
    const allZero = calculateOuting(
      {
        ...outing,
        foodItems: outing.foodItems.map((it) => ({ ...it, gstPercent: 0 })),
      },
      friendsById,
    );
    expect(allZero.taxPaise).toBe(0);
    expect(allZero.finalFoodPayablePaise).toBe(30000);

    // Fixed imported bill tax (autoTaxPercent: null) stays on legacy items while new item uses its own GST
    const importedPlusManual = calculateOuting(
      {
        ...outing,
        foodItems: [
          { id: 'i_old', name: 'Imported Dish', qty: 1, unitPricePaise: 100000, allocation: 'veg', customAttendeeIds: [] },
          { id: 'i_new', name: 'Manual Dessert', qty: 1, unitPricePaise: 10000, allocation: 'non-veg', customAttendeeIds: [], gstPercent: 5 },
        ],
        charges: {
          taxPaise: 5000,
          autoTaxPercent: null,
          deliveryFeePaise: 0,
          serviceFeePaise: 0,
          packagingFeePaise: 0,
          discounts: [],
        },
      },
      friendsById,
    );
    expect(importedPlusManual.taxPaise).toBe(5500);
    expect(memberOf(importedPlusManual, 'p').foodFinalPaise).toBe(105000);
    expect(memberOf(importedPlusManual, 'a').foodFinalPaise).toBe(10500);

    // Backup round-trip preserves gstPercent
    const json = exportBackupJson({ version: 1, friends: FRIENDS, outings: [outing] });
    const parsed = parseAndValidateBackupJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.outings[0].foodItems[0].gstPercent).toBe(5);
      expect(parsed.state.outings[0].foodItems[1].gstPercent).toBe(0);
    }
  });
});
