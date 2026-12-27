import { makeTransferKey } from './calculator';
import type { Friend, PlateSplitState } from './types';

export function createMeFriend(email?: string): Friend {
  const cleanEmail = email?.trim() || undefined;
  const derivedName = cleanEmail
    ? cleanEmail
        .split('@')[0]
        .replace(/[._-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
    : 'You';
  return {
    id: 'f_me',
    name: derivedName || 'You',
    dietaryTag: 'veg',
    isPayer: true,
    isMe: true,
    ...(cleanEmail ? { email: cleanEmail } : {}),
  };
}

export function createEmptyState(initialMe?: Friend): PlateSplitState {
  return {
    version: 1,
    friends: initialMe ? [initialMe] : [],
    outings: [],
    isSampleData: false,
  };
}

export function createSampleState(): PlateSplitState {
  return {
    version: 1,
    isSampleData: true,
    friends: [
      { id: 'f_arjun', name: 'Arjun', dietaryTag: 'non-veg', isPayer: true, upiId: 'arjun.k@okicici' },
      { id: 'f_priya', name: 'Priya', dietaryTag: 'veg', isPayer: false, upiId: 'priya.nair@okhdfcbank' },
      { id: 'f_rohan', name: 'Rohan', dietaryTag: 'non-veg', isPayer: false, upiId: 'rohan.m@ybl' },
      { id: 'f_ananya', name: 'Ananya', dietaryTag: 'veg', isPayer: false, upiId: 'ananya.s@okaxis' },
      { id: 'f_kabir', name: 'Kabir', dietaryTag: 'non-veg', isPayer: true, upiId: 'kabir.v@ibl' },
    ],
    outings: [
      {
        id: 'o_koramangala',
        title: 'Friday Koramangala Dinner',
        date: '2026-12-18',
        payerId: 'f_arjun',
        attendeeIds: ['f_arjun', 'f_priya', 'f_rohan', 'f_ananya', 'f_kabir'],
        foodItems: [
          {
            id: 'i_paneer',
            name: 'Paneer Butter Masala',
            qty: 2,
            unitPricePaise: 28000,
            allocation: 'veg',
            customAttendeeIds: [],
          },
          {
            id: 'i_butter_chicken',
            name: 'Butter Chicken',
            qty: 1,
            unitPricePaise: 39000,
            allocation: 'non-veg',
            customAttendeeIds: [],
          },
          {
            id: 'i_biryani',
            name: 'Chicken Biryani Handi',
            qty: 1,
            unitPricePaise: 54000,
            allocation: 'non-veg',
            customAttendeeIds: [],
          },
          {
            id: 'i_naan',
            name: 'Garlic Naan',
            qty: 6,
            unitPricePaise: 6500,
            allocation: 'all',
            customAttendeeIds: [],
          },
          {
            id: 'i_coffee',
            name: 'Filter Coffee',
            qty: 2,
            unitPricePaise: 9500,
            allocation: 'custom',
            customAttendeeIds: ['f_priya', 'f_kabir'],
          },
        ],
        charges: {
          taxPaise: 12550,
          deliveryFeePaise: 4900,
          serviceFeePaise: 0,
          packagingFeePaise: 3500,
          discounts: [
            { id: 'd_veg', label: 'Veg Combo Offer', amountPaise: 10000, scope: 'veg' },
            { id: 'd_card', label: 'Card 10% Instant', amountPaise: 15000, scope: 'all' },
          ],
          finalPaidOverridePaise: null,
        },
        cabExpenses: [
          {
            id: 'c_uber',
            title: 'Uber to Koramangala',
            amountPaise: 24000,
            attendeeIds: ['f_arjun', 'f_priya', 'f_rohan'],
            payerId: 'f_arjun',
          },
          {
            id: 'c_auto',
            title: 'Auto back home',
            amountPaise: 10000,
            attendeeIds: ['f_priya', 'f_ananya', 'f_kabir'],
            payerId: 'f_kabir',
          },
        ],
        paidTransferKeys: {
          [makeTransferKey('f_rohan', 'f_arjun')]: true,
        },
      },
      {
        id: 'o_brunch',
        title: 'Sunday Indiranagar Brunch',
        date: '2026-12-20',
        payerId: 'f_arjun',
        attendeeIds: ['f_arjun', 'f_priya', 'f_ananya'],
        foodItems: [
          {
            id: 'i_dosa',
            name: 'Ghee Podi Dosa',
            qty: 2,
            unitPricePaise: 18000,
            allocation: 'veg',
            customAttendeeIds: [],
          },
          {
            id: 'i_omelette',
            name: 'Masala Egg Croissant',
            qty: 1,
            unitPricePaise: 26000,
            allocation: 'non-veg',
            customAttendeeIds: [],
          },
          {
            id: 'i_juice',
            name: 'Fresh Watermelon Juice',
            qty: 3,
            unitPricePaise: 11000,
            allocation: 'all',
            customAttendeeIds: [],
          },
        ],
        charges: {
          taxPaise: 4750,
          deliveryFeePaise: 0,
          serviceFeePaise: 4500,
          packagingFeePaise: 0,
          discounts: [
            { id: 'd_dineout', label: 'Dineout Flat ₹100', amountPaise: 10000, scope: 'all' },
          ],
          finalPaidOverridePaise: 94300,
        },
        cabExpenses: [
          {
            id: 'c_metro_auto',
            title: 'Auto from Metro',
            amountPaise: 6000,
            attendeeIds: ['f_priya', 'f_ananya'],
            payerId: 'f_arjun',
          },
        ],
        paidTransferKeys: {},
      },
    ],
  };
}
