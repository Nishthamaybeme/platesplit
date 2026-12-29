import { calculateCumulativeBalances } from './balances';
import type { CurrencyCode } from './currency';
import type { DietaryTag, PlateSplitState } from './types';

export interface RoomSnapshotInput {
  roomId: string;
  roomName: string;
  state: PlateSplitState;
}

export interface FriendGroupBreakdown {
  roomId: string;
  roomName: string;
  currency: CurrencyCode;
  /** Positive = friend owes YOU; negative = YOU owe friend. */
  netPaise: number;
  isGuest: boolean;
}

export interface PersonalFriendBalance {
  key: string;
  name: string;
  dietaryTag: DietaryTag;
  userId?: string;
  email?: string;
  phone?: string;
  upiId?: string;
  guestNote?: string;
  isSynced: boolean;
  isGuest: boolean;
  currency: CurrencyCode;
  mixedCurrencies: boolean;
  /** Strictly YOUR net balance with this friend (+ = owes you, - = you owe). */
  netPaise: number;
  groupBreakdowns: FriendGroupBreakdown[];
}

export interface PersonalFriendsLedger {
  friends: PersonalFriendBalance[];
  totalYouAreOwedPaise: number;
  totalYouOwePaise: number;
  netOverallPaise: number;
  mixedCurrencies: boolean;
  primaryCurrency: CurrencyCode;
}

interface ViewerIdentity {
  userId?: string | null;
  email?: string | null;
}

/**
 * Pure per-user Splitwise Friends ledger.
 *
 * Privacy guarantee:
 * - Only pass room snapshots the viewer is allowed to read (enforced by Supabase RLS).
 * - Only computes direct pairs involving the viewer (`me ↔ friend`).
 * - Debts between two other people (`B ↔ C`) are NEVER included or surfaced here.
 */
export function calculatePersonalFriendBalances(
  snapshots: RoomSnapshotInput[],
  viewer: ViewerIdentity,
): PersonalFriendsLedger {
  const viewerEmail = viewer.email?.trim().toLowerCase() || '';
  const allCurrencies = new Set<CurrencyCode>();
  const friendMap = new Map<
    string,
    {
      key: string;
      name: string;
      dietaryTag: DietaryTag;
      userId?: string;
      email?: string;
      phone?: string;
      upiId?: string;
      guestNote?: string;
      isSynced: boolean;
      isGuest: boolean;
      currencies: Set<CurrencyCode>;
      groupBreakdowns: FriendGroupBreakdown[];
    }
  >();

  for (const snap of snapshots) {
    const { state } = snap;
    const myFriend =
      (viewer.userId ? state.friends.find((f) => f.userId === viewer.userId) : undefined) ??
      (viewerEmail
        ? state.friends.find((f) => (f.email ?? '').trim().toLowerCase() === viewerEmail)
        : undefined) ??
      state.friends.find((f) => f.isMe);

    // If viewer isn't represented in this room's roster, skip safely so we never show
    // balances between two other people.
    if (!myFriend) continue;

    const balances = calculateCumulativeBalances(state.outings, state.friends);
    const roomCurrencies = Array.from(
      new Set<CurrencyCode>(state.outings.map((o) => o.currency ?? 'INR')),
    );
    const roomCurrency: CurrencyCode =
      roomCurrencies.length === 1 ? roomCurrencies[0] : (state.defaultCurrency ?? 'INR');
    if (state.outings.length > 0) {
      for (const c of roomCurrencies) allCurrencies.add(c);
    }

    for (const friend of state.friends) {
      if (friend.id === myFriend.id) continue;

      const emailNorm = (friend.email ?? '').trim().toLowerCase();
      const key = friend.userId
        ? `u:${friend.userId}`
        : emailNorm
          ? `e:${emailNorm}`
          : `n:${friend.name.trim().toLowerCase()}`;

      let netWithFriend = 0;
      for (const pair of balances.netPairs) {
        if (pair.creditorId === myFriend.id && pair.debtorId === friend.id) {
          netWithFriend += pair.netAmountPaise;
        } else if (pair.debtorId === myFriend.id && pair.creditorId === friend.id) {
          netWithFriend -= pair.netAmountPaise;
        }
      }

      const isSynced = Boolean(friend.userId);
      const isGuest = !isSynced && Boolean(friend.isGuest);

      let acc = friendMap.get(key);
      if (!acc) {
        acc = {
          key,
          name: friend.name,
          dietaryTag: friend.dietaryTag,
          userId: friend.userId,
          email: friend.email,
          phone: friend.phone,
          upiId: friend.upiId,
          guestNote: friend.guestNote,
          isSynced,
          isGuest,
          currencies: new Set<CurrencyCode>(),
          groupBreakdowns: [],
        };
        friendMap.set(key, acc);
      } else {
        if (isSynced) {
          acc.isSynced = true;
          acc.isGuest = false;
          acc.userId = friend.userId;
        } else if (!acc.isSynced && !isGuest) {
          acc.isGuest = false;
        }
        if (!acc.email && friend.email) acc.email = friend.email;
        if (!acc.phone && friend.phone) acc.phone = friend.phone;
        if (!acc.upiId && friend.upiId) acc.upiId = friend.upiId;
        if (!acc.guestNote && friend.guestNote) acc.guestNote = friend.guestNote;
      }

      acc.currencies.add(roomCurrency);
      const existingRoom = acc.groupBreakdowns.find((g) => g.roomId === snap.roomId);
      if (existingRoom) {
        existingRoom.netPaise += netWithFriend;
      } else {
        acc.groupBreakdowns.push({
          roomId: snap.roomId,
          roomName: snap.roomName,
          currency: roomCurrency,
          netPaise: netWithFriend,
          isGuest,
        });
      }
    }
  }

  const friends: PersonalFriendBalance[] = Array.from(friendMap.values()).map((acc) => {
    const netPaise = acc.groupBreakdowns.reduce((sum, g) => sum + g.netPaise, 0);
    const currencyList = Array.from(acc.currencies);
    const mixedCurrencies = currencyList.length > 1;
    const currency: CurrencyCode = currencyList[0] ?? 'INR';
    return {
      key: acc.key,
      name: acc.name,
      dietaryTag: acc.dietaryTag,
      userId: acc.userId,
      email: acc.email,
      phone: acc.phone,
      upiId: acc.upiId,
      guestNote: acc.guestNote,
      isSynced: acc.isSynced,
      isGuest: acc.isGuest,
      currency,
      mixedCurrencies,
      netPaise,
      groupBreakdowns: acc.groupBreakdowns,
    };
  });

  friends.sort((a, b) => {
    const absDiff = Math.abs(b.netPaise) - Math.abs(a.netPaise);
    if (absDiff !== 0) return absDiff;
    return a.name.localeCompare(b.name);
  });

  let totalYouAreOwedPaise = 0;
  let totalYouOwePaise = 0;
  for (const f of friends) {
    if (f.netPaise > 0) totalYouAreOwedPaise += f.netPaise;
    else if (f.netPaise < 0) totalYouOwePaise += Math.abs(f.netPaise);
  }

  const allCurrencyList = Array.from(allCurrencies);
  return {
    friends,
    totalYouAreOwedPaise,
    totalYouOwePaise,
    netOverallPaise: totalYouAreOwedPaise - totalYouOwePaise,
    mixedCurrencies: allCurrencyList.length > 1,
    primaryCurrency: allCurrencyList.length === 1 ? allCurrencyList[0] : 'INR',
  };
}
