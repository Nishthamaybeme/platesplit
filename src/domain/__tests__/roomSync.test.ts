import { describe, expect, it } from 'vitest';
import {
  mergeDuplicateFriendInState,
  mergeRoomMembersIntoFriends,
  stripViewerFlagsForRemote,
  type ConnectedRoomMember,
} from '../roomSync';
import type { Friend, PlateSplitState } from '../types';

const MEMBERS: ConnectedRoomMember[] = [
  {
    userId: 'uid_nishtha',
    displayName: 'Nishtha goyal',
    email: 'n@example.com',
    role: 'owner',
    dietaryTag: 'veg',
    joinedAt: '2026-12-29T12:28:00Z',
  },
  {
    userId: 'uid_abhinav',
    displayName: 'Mister Nobody',
    email: 'a@example.com',
    role: 'member',
    dietaryTag: 'non-veg',
    joinedAt: '2026-12-29T12:35:59Z',
  },
];

describe('roomSync — Splitwise-style room member merging', () => {
  it('adds both connected room members when room_state.friends is empty', () => {
    const res = mergeRoomMembersIntoFriends([], MEMBERS, 'uid_nishtha');
    expect(res.changed).toBe(true);
    expect(res.friends).toHaveLength(2);
    expect(res.friends[0].name).toBe('Nishtha goyal');
    expect(res.friends[0].isMe).toBe(true);
    expect(res.friends[1].name).toBe('Mister Nobody');
    expect(res.friends[1].isMe).toBeUndefined();
    expect(res.friends[1].userId).toBe('uid_abhinav');
  });

  it('recomputes isMe per viewer so User B never thinks they are User A', () => {
    const sharedFromUserA: Friend[] = [
      { id: 'u_uid_nishtha', userId: 'uid_nishtha', name: 'Nishtha goyal', dietaryTag: 'veg', isPayer: true, isMe: true },
    ];
    const asUserB = mergeRoomMembersIntoFriends(sharedFromUserA, MEMBERS, 'uid_abhinav');
    expect(asUserB.friends.find((f) => f.userId === 'uid_nishtha')?.isMe).toBeUndefined();
    expect(asUserB.friends.find((f) => f.userId === 'uid_abhinav')?.isMe).toBe(true);
  });

  it('links existing manual friend by email without duplicating or breaking IDs', () => {
    const existing: Friend[] = [
      { id: 'f_me', name: 'Nishtha goyal', email: 'n@example.com', dietaryTag: 'veg', isPayer: true, isMe: true },
      { id: 'f_manual_1', name: 'Abhinav', email: 'a@example.com', dietaryTag: 'veg', isPayer: false },
    ];
    const res = mergeRoomMembersIntoFriends(existing, MEMBERS, 'uid_nishtha');
    expect(res.friends).toHaveLength(2);
    expect(res.friends[0].id).toBe('f_me');
    expect(res.friends[0].userId).toBe('uid_nishtha');
    expect(res.friends[1].id).toBe('f_manual_1');
    expect(res.friends[1].userId).toBe('uid_abhinav');
    expect(res.friends[1].isMe).toBeUndefined();
  });

  it('syncs updated dietaryTag and upiId from profile into room members', () => {
    const existing: Friend[] = [
      { id: 'u_uid_abhinav', userId: 'uid_abhinav', name: 'Friend B', dietaryTag: 'veg', isPayer: false },
    ];
    const updatedMembers: ConnectedRoomMember[] = [
      {
        userId: 'uid_abhinav',
        displayName: 'Friend B',
        email: 'b@example.com',
        role: 'member',
        dietaryTag: 'non-veg',
        upiId: 'friendb@upi',
        joinedAt: '2026-12-29T12:35:59Z',
      },
    ];
    const res = mergeRoomMembersIntoFriends(existing, updatedMembers, 'uid_nishtha');
    const b = res.friends.find((f) => f.userId === 'uid_abhinav')!;
    expect(res.changed).toBe(true);
    expect(b.dietaryTag).toBe('non-veg');
    expect(b.upiId).toBe('friendb@upi');
  });

  it('merges a duplicate guest entry into a joined member across all outings', () => {
    const state: PlateSplitState = {
      version: 1,
      friends: [
        { id: 'u_owner', userId: 'owner', name: 'Owner', dietaryTag: 'non-veg', isPayer: true },
        { id: 'f_dup', name: 'Friend Dup', dietaryTag: 'veg', isPayer: false },
        { id: 'u_real', userId: 'real', name: 'Friend Real', dietaryTag: 'veg', isPayer: false, isMe: true },
      ],
      outings: [
        {
          id: 'o1',
          title: 'Momos',
          date: '2026-12-29',
          payerId: 'u_owner',
          attendeeIds: ['u_owner', 'f_dup'],
          foodItems: [
            {
              id: 'i1',
              name: 'Momos',
              qty: 2,
              unitPricePaise: 10000,
              allocation: 'custom',
              customAttendeeIds: ['u_owner', 'f_dup'],
              customSplitStrategy: 'exact',
              customSplitValues: { u_owner: 10000, f_dup: 10000 },
            },
          ],
          charges: { taxPaise: 0, autoTaxPercent: 5, deliveryFeePaise: 0, serviceFeePaise: 0, packagingFeePaise: 0, discounts: [] },
          cabExpenses: [
            { id: 'c1', title: 'Auto', amountPaise: 6000, attendeeIds: ['u_owner', 'f_dup'], payerId: 'f_dup' },
          ],
          paidTransferKeys: { 'f_dup::u_owner': true },
        },
      ],
    };

    const merged = mergeDuplicateFriendInState(state, 'f_dup', 'u_real');
    expect(merged.friends.map((f) => f.id)).toEqual(['u_owner', 'u_real']);
    expect(merged.outings[0].attendeeIds).toEqual(['u_owner', 'u_real']);
    expect(merged.outings[0].foodItems[0].customAttendeeIds).toEqual(['u_owner', 'u_real']);
    expect(merged.outings[0].foodItems[0].customSplitValues).toEqual({ u_owner: 10000, u_real: 10000 });
    expect(merged.outings[0].cabExpenses[0].payerId).toBe('u_real');
    expect(merged.outings[0].cabExpenses[0].attendeeIds).toEqual(['u_owner', 'u_real']);
    expect(merged.outings[0].paidTransferKeys).toEqual({ 'u_real::u_owner': true });
  });

  it('strips viewer-local isMe flags before pushing state_json to Supabase', () => {
    const local: PlateSplitState = {
      version: 1,
      friends: [
        { id: 'u_1', userId: '1', name: 'Alice', dietaryTag: 'veg', isPayer: true, isMe: true },
      ],
      outings: [],
    };
    const remote = stripViewerFlagsForRemote(local);
    expect(remote.friends[0].isMe).toBeUndefined();
    expect(local.friends[0].isMe).toBe(true);
  });
});
