import { describe, expect, it } from 'vitest';
import { calculatePersonalFriendBalances, type RoomSnapshotInput } from '../friendsLedger';
import { mergeRoomMembersIntoFriends } from '../roomSync';
import type { Friend, Outing } from '../types';

function simpleOuting(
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

describe('private per-user Friends ledger & Guest/Dummy members', () => {
  const you: Friend = { id: 'u_me', userId: 'me', name: 'Me', dietaryTag: 'veg', isPayer: true };
  const friendA: Friend = { id: 'u_a', userId: 'a', name: 'Friend A', dietaryTag: 'veg', isPayer: false };
  const friendS: Friend = { id: 'u_s', userId: 's', name: 'Friend S', dietaryTag: 'non-veg', isPayer: false };
  const friendC: Friend = { id: 'u_c', userId: 'c', name: 'Friend C', dietaryTag: 'veg', isPayer: false };
  const guestPlusOne: Friend = {
    id: 'g_1',
    name: 'Friend S Guest',
    dietaryTag: 'veg',
    isPayer: false,
    isGuest: true,
    guestNote: "Friend's +1 (no app)",
  };

  it('shows only direct balances involving the viewer and hides third-party debts', () => {
    const sharedRoom: RoomSnapshotInput = {
      roomId: 'r_shared',
      roomName: 'Agra Trip',
      state: {
        version: 1,
        friends: [you, friendA, friendC, guestPlusOne],
        // Outing 1: Friend A paid ₹800 for all 4 -> Me, C, Guest each owe Friend A ₹200
        // Outing 2: Me paid ₹200 for Me + Guest -> Guest owes Me ₹100
        // Notice: Friend C owes Friend A ₹200, which must NOT appear in MY Friends ledger!
        outings: [
          simpleOuting('o1', 'Dinner', 'u_a', ['u_me', 'u_a', 'u_c', 'g_1'], 80000),
          simpleOuting('o2', 'Tea', 'u_me', ['u_me', 'g_1'], 20000),
        ],
      },
    };

    const myPrivateRoom: RoomSnapshotInput = {
      roomId: 'r_private_2p',
      roomName: 'Coffee 1-on-1',
      state: {
        version: 1,
        friends: [you, friendA],
        // Friend A owes Me ₹500 in this separate 2-person group
        outings: [simpleOuting('o3', 'Coffee', 'u_me', ['u_me', 'u_a'], 100000)],
      },
    };

    // MY Friends tab (I am in both r_shared and r_private_2p)
    const myLedger = calculatePersonalFriendBalances([sharedRoom, myPrivateRoom], { userId: 'me' });
    const myRowA = myLedger.friends.find((f) => f.userId === 'a')!;
    const myRowC = myLedger.friends.find((f) => f.userId === 'c')!;
    const myRowGuest = myLedger.friends.find((f) => f.name === 'Friend S Guest')!;

    // Friend A owes me ₹500 in r_private_2p - ₹200 I owe Friend A in r_shared = +₹300 net!
    expect(myRowA.netPaise).toBe(30000);
    expect(myRowA.groupBreakdowns).toHaveLength(2);
    // Friend C and I owe each other ₹0 (Friend C's ₹200 debt to Friend A is hidden!)
    expect(myRowC.netPaise).toBe(0);
    // Guest owes me ₹100 and is clearly flagged as Guest
    expect(myRowGuest.isGuest).toBe(true);
    expect(myRowGuest.netPaise).toBe(10000);
    // Never includes Friend S (not in any of my groups)
    expect(myLedger.friends.some((f) => f.userId === 's')).toBe(false);

    // Friend A's separate group with Friend S (I am NOT a member, so RLS only gives this to A)
    const friendAPrivateRoom: RoomSnapshotInput = {
      roomId: 'r_a_and_s',
      roomName: 'A & S',
      state: {
        version: 1,
        friends: [friendA, friendS],
        outings: [simpleOuting('o4', 'Lunch', 'u_s', ['u_a', 'u_s'], 60000)],
      },
    };

    // Friend A's Friends tab sees Me, C, Guest, AND Friend S — totally private to A!
    const ledgerA = calculatePersonalFriendBalances(
      [sharedRoom, myPrivateRoom, friendAPrivateRoom],
      { userId: 'a' },
    );
    expect(ledgerA.friends.find((f) => f.userId === 'me')?.netPaise).toBe(-30000);
    expect(ledgerA.friends.find((f) => f.userId === 's')?.netPaise).toBe(-30000);

    // Friend C's Friends tab (RLS only gives Friend C `sharedRoom`!)
    const ledgerC = calculatePersonalFriendBalances([sharedRoom], { userId: 'c' });
    expect(ledgerC.friends.find((f) => f.userId === 'me')?.netPaise).toBe(0);
    expect(ledgerC.friends.find((f) => f.userId === 'a')?.netPaise).toBe(-20000);
    expect(ledgerC.friends.some((f) => f.userId === 's')).toBe(false);
    // Zero trace of r_private_2p inside Friend C's ledger!
    expect(
      ledgerC.friends.flatMap((f) => f.groupBreakdowns).some((g) => g.roomId === 'r_private_2p'),
    ).toBe(false);
  });

  it('sums same-direction debts across groups (Bangalore ₹200 + Agra ₹300 = ₹500) while keeping groups isolated', () => {
    const bangalore: RoomSnapshotInput = {
      roomId: 'r_blr',
      roomName: 'Bangalore',
      state: {
        version: 1,
        friends: [you, friendA, friendC],
        outings: [simpleOuting('ob1', 'Dinner', 'u_a', ['u_me', 'u_a'], 40000)], // You owe A ₹200
      },
    };
    const agra: RoomSnapshotInput = {
      roomId: 'r_agr',
      roomName: 'Agra',
      state: {
        version: 1,
        friends: [you, friendA, friendS],
        outings: [simpleOuting('oa1', 'Cab', 'u_a', ['u_me', 'u_a'], 60000)], // You owe A ₹300
      },
    };

    const myLedger = calculatePersonalFriendBalances([bangalore, agra], { userId: 'me' });
    const rowA = myLedger.friends.find((f) => f.userId === 'a')!;
    expect(rowA.netPaise).toBe(-50000); // You owe ₹500 total!
    expect(rowA.groupBreakdowns.map((g) => ({ name: g.roomName, net: g.netPaise }))).toEqual([
      { name: 'Bangalore', net: -20000 },
      { name: 'Agra', net: -30000 },
    ]);
    expect(myLedger.totalYouOwePaise).toBe(50000);

    // Friend C (in Bangalore only) never sees Agra or ₹300!
    const ledgerC = calculatePersonalFriendBalances([bangalore], { userId: 'c' });
    expect(
      ledgerC.friends.flatMap((f) => f.groupBreakdowns).some((g) => g.roomId === 'r_agr'),
    ).toBe(false);
    expect(ledgerC.friends.some((f) => f.userId === 's')).toBe(false);
  });

  it('upgrades a Guest/Dummy member seamlessly when they later join with verified email', () => {
    const guestWithEmail: Friend = {
      id: 'g_abhinav',
      name: 'Friend X',
      dietaryTag: 'veg',
      isPayer: false,
      isGuest: true,
      email: 'friendx@example.com',
    };
    const merged = mergeRoomMembersIntoFriends(
      [you, guestWithEmail],
      [
        {
          userId: 'x_real',
          displayName: 'Friend X',
          email: 'friendx@example.com',
          role: 'member',
          dietaryTag: 'veg',
          joinedAt: '2026-12-30T00:00:00Z',
        },
      ],
      'me',
    );
    const updated = merged.friends.find((f) => f.id === 'g_abhinav')!;
    expect(updated.userId).toBe('x_real');
    expect(updated.isGuest).toBeUndefined();
    expect(merged.changed).toBe(true);
  });
});
