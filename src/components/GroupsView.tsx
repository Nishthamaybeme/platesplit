import { useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { formatMoney, type CurrencyCode } from '../domain/currency';
import type { CumulativeBalances, Friend, Outing } from '../domain/types';
import type {
  PendingRoomInvite,
  RoomCardSummary,
  SyncRoomInfo,
} from '../services/supabaseSync';
import { AvatarBadge } from './DietBadge';
import { ModalSheet } from './ModalSheet';

interface GroupsViewProps {
  isSignedIn: boolean;
  googleEnabled: boolean | null;
  myRooms: SyncRoomInfo[];
  roomSummaries: Record<string, RoomCardSummary>;
  pendingInvites: PendingRoomInvite[];
  activeRoomId: string | null;
  localFriends: Friend[];
  localOutings: Outing[];
  localBalances: CumulativeBalances;
  defaultCurrency: CurrencyCode;
  isSampleData: boolean;
  busy: boolean;
  onSignInGoogle: () => void;
  onOpenRoom: (room: SyncRoomInfo) => void;
  onOpenLocalGroup: () => void;
  onCreateGroup: (name: string, includeCurrentLocalData: boolean) => Promise<void>;
  onDeleteGroup: (room: SyncRoomInfo) => Promise<void>;
  onLeaveGroup: (room: SyncRoomInfo) => Promise<void>;
  onJoinByCode: (code: string) => Promise<boolean>;
  onAcceptInvite: (invite: PendingRoomInvite) => Promise<void>;
  onClearSample: () => void;
}

export function GroupsView({
  isSignedIn,
  googleEnabled,
  myRooms,
  roomSummaries,
  pendingInvites,
  activeRoomId,
  localFriends,
  localOutings,
  localBalances,
  defaultCurrency,
  isSampleData,
  busy,
  onSignInGoogle,
  onOpenRoom,
  onOpenLocalGroup,
  onCreateGroup,
  onDeleteGroup,
  onLeaveGroup,
  onJoinByCode,
  onAcceptInvite,
  onClearSample,
}: GroupsViewProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [includeLocal, setIncludeLocal] = useState(false);
  const [createError, setCreateError] = useState('');

  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [confirmRoom, setConfirmRoom] = useState<SyncRoomInfo | null>(null);

  const canOfferLocalMigration =
    isSignedIn && myRooms.length === 0 && !isSampleData && (localOutings.length > 0 || localFriends.length > 1);

  const openCreateModal = () => {
    setGroupName('');
    setIncludeLocal(false);
    setCreateError('');
    setCreateOpen(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = groupName.trim();
    if (!trimmed) {
      setCreateError('Give your group a name (e.g. Bangalore Buddies, Agra).');
      return;
    }
    setCreateError('');
    await onCreateGroup(trimmed, canOfferLocalMigration && includeLocal);
    setCreateOpen(false);
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) {
      setJoinError('Enter the invite code from your friend.');
      return;
    }
    setJoinError('');
    const ok = await onJoinByCode(code);
    if (ok) {
      setJoinCode('');
      setJoinOpen(false);
    } else {
      setJoinError('Room code not found. Double-check the link or code.');
    }
  };

  const localMixedCurrencies =
    new Set(localOutings.map((o) => o.currency ?? 'INR')).size > 1;
  const localCurrency: CurrencyCode =
    localOutings.length === 1 ? (localOutings[0].currency ?? 'INR') : defaultCurrency;

  return (
    <div className="space-y-4 pb-6">
      {/* Hero header */}
      <div className="overflow-hidden rounded-2xl bg-gradient-to-br from-teal-700 to-teal-900 p-4 text-white shadow-[0_8px_24px_rgba(15,118,110,0.22)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-teal-200">
              <Lock className="h-3 w-3" />
              {isSignedIn ? 'Private Synced Groups' : 'Groups'}
            </p>
            <p className="mt-1 text-2xl font-extrabold tracking-tight">
              {isSignedIn
                ? `${myRooms.length} ${myRooms.length === 1 ? 'Group' : 'Groups'}`
                : 'Your Squad'}
            </p>
            <p className="mt-0.5 text-[11px] font-medium text-teal-100/90">
              Each group stays strictly private to its own members.
            </p>
          </div>
          {isSignedIn && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-white px-3.5 text-sm font-bold text-teal-900 shadow-sm transition hover:bg-teal-50 active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" strokeWidth={2.6} />
              New Group
            </button>
          )}
        </div>

        {isSignedIn && (
          <div className="mt-3.5 flex gap-2">
            <button
              type="button"
              onClick={() => {
                setJoinCode('');
                setJoinError('');
                setJoinOpen(true);
              }}
              className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-bold text-white backdrop-blur-xs transition hover:bg-white/25"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Join with Room Code
            </button>
          </div>
        )}
      </div>

      {/* Pending invites */}
      {isSignedIn && pendingInvites.length > 0 && (
        <section className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
            Pending Group Invites ({pendingInvites.length})
          </p>
          {pendingInvites.map((inv) => (
            <div
              key={inv.inviteId}
              className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2.5 shadow-xs"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-stone-900">{inv.roomName}</p>
                <p className="truncate text-[11px] text-stone-500">
                  Invited by {inv.inviterName}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onAcceptInvite(inv)}
                className="shrink-0 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Join
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Signed-in: Splitwise-style group cards */}
      {isSignedIn ? (
        myRooms.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D8CFC3] bg-white/75 px-6 py-9 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
              <Users className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-base font-bold text-stone-900">No groups yet</h3>
            <p className="mt-1 text-xs leading-relaxed text-stone-500">
              Create a group like <strong>Bangalore Buddies</strong> or <strong>Agra</strong>, invite friends on WhatsApp, and add outings inside it.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-teal-700 px-5 text-sm font-bold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" />
                Create First Group
              </button>
              <button
                type="button"
                onClick={() => {
                  setJoinCode('');
                  setJoinError('');
                  setJoinOpen(true);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#DFD7CC] bg-white px-4 text-sm font-bold text-stone-700 hover:bg-stone-50"
              >
                Join Code
              </button>
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {myRooms.map((room) => {
              const summary = roomSummaries[room.id];
              const isSelected = activeRoomId === room.id;
              const memberCount = room.memberCount ?? summary?.friendCount ?? 1;
              const outingCount = summary?.outingCount ?? 0;

              return (
                <li
                  key={room.id}
                  className={`group rounded-2xl border bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)] transition hover:border-teal-400 hover:shadow-[0_6px_20px_rgba(15,118,110,0.09)] ${
                    isSelected ? 'border-teal-400' : 'border-[#E6DFD5]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenRoom(room)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      <AvatarBadge name={room.name} seed={room.id} size="lg" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate text-[16px] font-extrabold text-stone-900 group-hover:text-teal-900">
                            {room.name}
                          </h3>
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            <Lock className="h-2.5 w-2.5" />
                            Private
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs font-medium text-stone-500">
                          {memberCount} {memberCount === 1 ? 'member' : 'members'} · {outingCount}{' '}
                          {outingCount === 1 ? 'outing' : 'outings'} ·{' '}
                          <span className="font-mono font-bold text-stone-600">
                            {room.inviteCode}
                          </span>
                        </p>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRoom(room)}
                        aria-label={room.isOwner ? `Delete ${room.name}` : `Leave ${room.name}`}
                        title={room.isOwner ? 'Delete group' : 'Leave group'}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 transition hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                      >
                        {room.isOwner ? (
                          <Trash2 className="h-4 w-4" />
                        ) : (
                          <LogOut className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenRoom(room)}
                        aria-label={`Open ${room.name}`}
                        className="flex h-8 w-6 items-center justify-center text-stone-400 transition group-hover:translate-x-0.5 group-hover:text-teal-700"
                      >
                        <ChevronRight className="h-5 w-5" />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenRoom(room)}
                    className="mt-3 flex w-full items-center justify-between gap-2 border-t border-stone-100 pt-2.5 text-left"
                  >
                    <div className="min-w-0">
                      {summary ? (
                        summary.outingCount === 0 ? (
                          <span className="text-xs font-medium text-stone-400">
                            Tap to add members &amp; outings
                          </span>
                        ) : (
                          <span className="text-xs font-bold tabular-nums text-stone-700">
                            Spend{' '}
                            {summary.mixedCurrencies
                              ? 'Multi-currency'
                              : formatMoney(summary.totalSpendPaise, summary.currency)}
                          </span>
                        )
                      ) : (
                        <span className="text-xs font-medium text-stone-400">Tap to open</span>
                      )}
                    </div>

                    {summary && summary.outingCount > 0 ? (
                      summary.unpaidPairsCount === 0 ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-50 px-2.5 py-0.5 text-[11px] font-bold text-green-800">
                          <CheckCircle2 className="h-3 w-3" />
                          All settled
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
                          {summary.mixedCurrencies
                            ? `${summary.unpaidPairsCount} pending`
                            : `${formatMoney(summary.unpaidTotalPaise, summary.currency)} pending`}
                        </span>
                      )
                    ) : (
                      <span className="shrink-0 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                        Live
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : (
        /* Offline / not signed in view */
        <div className="space-y-3">
          {isSampleData && (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-teal-200 bg-teal-50/90 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-teal-900">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                <span className="truncate">Viewing sample group &amp; outings</span>
              </div>
              <button
                type="button"
                onClick={onClearSample}
                className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-teal-800 shadow-xs transition hover:bg-teal-100"
              >
                Start fresh
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenLocalGroup}
            className="group w-full rounded-2xl border border-[#E6DFD5] bg-white p-4 text-left shadow-[0_2px_10px_rgba(28,25,23,0.04)] transition hover:border-teal-400 active:scale-[0.99]"
          >
            <div className="flex items-center gap-3">
              <AvatarBadge name={isSampleData ? 'Sample Squad' : 'My Group'} seed="local" size="lg" />
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-[16px] font-extrabold text-stone-900">
                  {isSampleData ? 'Sample Squad' : 'My Group (This Device)'}
                </h3>
                <p className="mt-0.5 text-xs font-medium text-stone-500">
                  {localFriends.length} {localFriends.length === 1 ? 'member' : 'members'} ·{' '}
                  {localOutings.length} {localOutings.length === 1 ? 'outing' : 'outings'} · Offline
                </p>
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-stone-400 group-hover:text-teal-700" />
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2.5 text-xs">
              <span className="font-bold tabular-nums text-stone-700">
                Spend{' '}
                {localMixedCurrencies
                  ? 'Multi-currency'
                  : formatMoney(localBalances.totalGroupSpendPaise, localCurrency)}
              </span>
              <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-bold text-stone-600">
                Tap to open
              </span>
            </div>
          </button>

          <div className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50/60 p-4">
            <div>
              <h3 className="text-sm font-extrabold text-teal-950">
                Create multiple private groups like Splitwise
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-teal-900/80">
                Sign in with Google to make separate groups (like <strong>Bangalore Buddies</strong> and <strong>Agra</strong>). Friends in one group can never see your other groups.
              </p>
            </div>
            {googleEnabled !== false && (
              <button
                type="button"
                disabled={busy}
                onClick={onSignInGoogle}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Continue with Google
              </button>
            )}
          </div>
        </div>
      )}

      {/* Create New Group Modal */}
      <ModalSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create New Group"
        subtitle="Only people you invite to this group can see its members, outings & balances."
      >
        <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-4">
          <div>
            <label htmlFor="new-group-name" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Group Name
            </label>
            <input
              id="new-group-name"
              type="text"
              autoFocus
              value={groupName}
              onChange={(e) => {
                setGroupName(e.target.value);
                if (createError) setCreateError('');
              }}
              placeholder="e.g. Bangalore Buddies, Agra Trip"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
            {createError && <p className="mt-1 text-xs font-semibold text-red-600">{createError}</p>}
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-[11px] font-medium text-emerald-950">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
            <span>
              Strictly private: starts fresh with just you so members &amp; bills from your other groups are never copied or visible here.
            </span>
          </div>

          {canOfferLocalMigration && (
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-stone-700">
              <input
                type="checkbox"
                checked={includeLocal}
                onChange={(e) => setIncludeLocal(e.target.checked)}
                className="h-4 w-4 rounded accent-teal-700"
              />
              Move my current offline friends &amp; outings into this group
            </label>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Create Private Group
          </button>
        </form>
      </ModalSheet>

      {/* Join with Code Modal */}
      <ModalSheet
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        title="Join a Group"
        subtitle="Enter the 6-letter Room Code shared by your friend on WhatsApp."
      >
        <form onSubmit={(e) => void handleJoinSubmit(e)} className="space-y-4">
          <input
            type="text"
            autoFocus
            value={joinCode}
            onChange={(e) => {
              setJoinCode(e.target.value.toUpperCase());
              if (joinError) setJoinError('');
            }}
            maxLength={10}
            placeholder="e.g. 7TKX7A"
            className="w-full rounded-xl border border-[#DFD7CC] bg-white px-4 py-3 text-center font-mono text-xl font-extrabold uppercase tracking-widest text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />
          {joinError && <p className="text-xs font-semibold text-red-600">{joinError}</p>}
          <button
            type="submit"
            disabled={busy || joinCode.trim().length < 4}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 text-sm font-bold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Join Group
          </button>
        </form>
      </ModalSheet>

      {/* Delete / Leave confirmation modal */}
      <ModalSheet
        open={confirmRoom !== null}
        onClose={() => setConfirmRoom(null)}
        title={confirmRoom?.isOwner ? `Delete "${confirmRoom.name}"?` : `Leave "${confirmRoom?.name ?? ''}"?`}
        subtitle={
          confirmRoom?.isOwner
            ? 'This permanently removes this group, its outings, balances, invites, and receipt photos for all members. Your other groups are not affected.'
            : 'This removes the group from your phone only. Other members keep the group and its outings intact.'
        }
      >
        {confirmRoom && (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmRoom(null)}
              className="min-h-[46px] flex-1 rounded-xl border border-[#DFD7CC] bg-white text-sm font-semibold text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const target = confirmRoom;
                void (target.isOwner ? onDeleteGroup(target) : onLeaveGroup(target)).then(() => {
                  setConfirmRoom(null);
                });
              }}
              className="flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-700 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {confirmRoom.isOwner ? 'Delete Group' : 'Leave Group'}
            </button>
          </div>
        )}
      </ModalSheet>
    </div>
  );
}
