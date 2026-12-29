import { describe, expect, it } from 'vitest';
import {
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
