import type { DietaryTag, Friend, PlateSplitState } from './types';

export interface ConnectedRoomMember {
  userId: string;
  displayName: string;
  email?: string;
  role: 'owner' | 'member';
  dietaryTag: DietaryTag;
  upiId?: string;
  joinedAt: string;
}

/**
 * Pure merge helper keeping connected Supabase room_members synchronized into Squad `friends[]`.
 * - Never duplicates an already-linked member.
 * - Matches legacy/manual friends by email so existing outing references stay intact.
 * - Always recomputes `isMe` locally for `currentUserId` (fixes the shared `f_me` collision bug!).
 */
export function mergeRoomMembersIntoFriends(
  existingFriends: Friend[],
  members: ConnectedRoomMember[],
  currentUserId: string,
): { friends: Friend[]; changed: boolean } {
  let changed = false;
  const next: Friend[] = existingFriends.map((f) => ({ ...f }));
  const matchedIndices = new Set<number>();

  for (const member of members) {
    const memberEmail = member.email?.trim().toLowerCase() || '';
    const stableId = `u_${member.userId}`;

    // 1. Match by linked userId or stable ID
    let idx = next.findIndex((f) => f.userId === member.userId || f.id === stableId);

    // 2. Otherwise match unlinked friend by verified email
    if (idx === -1 && memberEmail) {
      idx = next.findIndex(
        (f, i) =>
          !matchedIndices.has(i) &&
          !f.userId &&
          (f.email ?? '').trim().toLowerCase() === memberEmail,
      );
    }

    // 3. Otherwise link current viewer's local legacy `f_me` placeholder (if unlinked)
    if (idx === -1 && member.userId === currentUserId) {
      idx = next.findIndex(
        (f, i) => !matchedIndices.has(i) && !f.userId && f.id === 'f_me',
      );
    }

    if (idx !== -1) {
      matchedIndices.add(idx);
      const cur = next[idx];
      const nextName =
        !cur.name || cur.name === 'You' ? member.displayName : cur.name;
      const shouldBeMe = member.userId === currentUserId;
      const nextEmail = member.email ?? cur.email;
      const nextUpi = member.upiId ?? cur.upiId;
      const nextDiet = member.dietaryTag ?? cur.dietaryTag;
      if (
        cur.userId !== member.userId ||
        cur.isGuest ||
        cur.name !== nextName ||
        cur.dietaryTag !== nextDiet ||
        Boolean(cur.isMe) !== shouldBeMe ||
        cur.email !== nextEmail ||
        cur.upiId !== nextUpi
      ) {
        next[idx] = {
          ...cur,
          userId: member.userId,
          name: nextName,
          dietaryTag: nextDiet,
          isMe: shouldBeMe ? true : undefined,
          ...(nextEmail ? { email: nextEmail } : {}),
          ...(nextUpi ? { upiId: nextUpi } : {}),
        };
        delete next[idx].isGuest;
        if (!shouldBeMe) delete next[idx].isMe;
        changed = true;
      }
    } else {
      const shouldBeMe = member.userId === currentUserId;
      next.push({
        id: stableId,
        userId: member.userId,
        name: member.displayName || member.email?.split('@')[0] || 'Member',
        dietaryTag: member.dietaryTag,
        isPayer: member.role === 'owner',
        ...(shouldBeMe ? { isMe: true } : {}),
        ...(member.email ? { email: member.email } : {}),
        ...(member.upiId ? { upiId: member.upiId } : {}),
      });
      matchedIndices.add(next.length - 1);
      changed = true;
    }
  }

  // Ensure no other friend accidentally carries `isMe: true` from legacy shared JSON
  for (let i = 0; i < next.length; i += 1) {
    const f = next[i];
    const shouldBeMe = Boolean(f.userId && f.userId === currentUserId);
    if (Boolean(f.isMe) !== shouldBeMe) {
      if (shouldBeMe) {
        next[i] = { ...f, isMe: true };
      } else {
        const copy = { ...f };
        delete copy.isMe;
        next[i] = copy;
      }
      changed = true;
    }
  }

  return { friends: next, changed };
}

/**
 * Strips viewer-local flags (`isMe`) before writing state_json to Supabase so one
 * person's "You" badge never overwrites another member's identity.
 */
export function stripViewerFlagsForRemote(state: PlateSplitState): PlateSplitState {
  return {
    ...state,
    friends: state.friends.map((f) => {
      if (!f.isMe) return f;
      const copy = { ...f };
      delete copy.isMe;
      return copy;
    }),
  };
}

/**
 * Merges a duplicate/unlinked guest friend (`sourceId`) into a real member (`targetId`),
 * rewriting all outing, food item, custom split, cab, payer, and paid transfer references
 * so no bill history or balance is lost.
 */
export function mergeDuplicateFriendInState(
  state: PlateSplitState,
  sourceId: string,
  targetId: string,
): PlateSplitState {
  if (!sourceId || !targetId || sourceId === targetId) return state;
  const source = state.friends.find((f) => f.id === sourceId);
  const target = state.friends.find((f) => f.id === targetId);
  if (!source || !target) return state;

  const remapId = (id: string) => (id === sourceId ? targetId : id);
  const remapUnique = (ids: string[]) => Array.from(new Set(ids.map(remapId)));

  const nextFriends = state.friends
    .filter((f) => f.id !== sourceId)
    .map((f) => {
      if (f.id !== targetId) return f;
      return {
        ...f,
        ...(f.upiId || source.upiId ? { upiId: f.upiId ?? source.upiId } : {}),
        ...(f.phone || source.phone ? { phone: f.phone ?? source.phone } : {}),
        ...(f.email || source.email ? { email: f.email ?? source.email } : {}),
        isPayer: f.isPayer || source.isPayer,
      };
    });

  const nextOutings = state.outings.map((o) => {
    const nextOverrides = o.dietaryOverrides ? { ...o.dietaryOverrides } : undefined;
    if (nextOverrides && sourceId in nextOverrides) {
      if (!(targetId in nextOverrides)) nextOverrides[targetId] = nextOverrides[sourceId];
      delete nextOverrides[sourceId];
    }

    const nextFoodItems = o.foodItems.map((it) => {
      const nextCustomIds = remapUnique(it.customAttendeeIds);
      let nextCustomValues = it.customSplitValues ? { ...it.customSplitValues } : undefined;
      if (nextCustomValues && sourceId in nextCustomValues) {
        nextCustomValues[targetId] =
          (nextCustomValues[targetId] ?? 0) + (nextCustomValues[sourceId] ?? 0);
        delete nextCustomValues[sourceId];
      }
      return {
        ...it,
        ...(it.payerId ? { payerId: remapId(it.payerId) } : {}),
        customAttendeeIds: nextCustomIds,
        ...(nextCustomValues ? { customSplitValues: nextCustomValues } : {}),
      };
    });

    const nextCabs = o.cabExpenses.map((c) => ({
      ...c,
      ...(c.payerId ? { payerId: remapId(c.payerId) } : {}),
      attendeeIds: remapUnique(c.attendeeIds),
    }));

    const nextPaidKeys: Record<string, boolean> = {};
    for (const [key, val] of Object.entries(o.paidTransferKeys)) {
      if (!val) continue;
      const parts = key.split('::');
      if (parts.length === 2) {
        const d = remapId(parts[0]);
        const c = remapId(parts[1]);
        if (d !== c) nextPaidKeys[`${d}::${c}`] = true;
      } else {
        nextPaidKeys[key] = true;
      }
    }

    return {
      ...o,
      payerId: remapId(o.payerId),
      attendeeIds: remapUnique(o.attendeeIds),
      ...(nextOverrides && Object.keys(nextOverrides).length > 0
        ? { dietaryOverrides: nextOverrides }
        : { dietaryOverrides: undefined }),
      foodItems: nextFoodItems,
      cabExpenses: nextCabs,
      paidTransferKeys: nextPaidKeys,
    };
  });

  return {
    ...state,
    isSampleData: false,
    friends: nextFriends,
    outings: nextOutings,
  };
}
