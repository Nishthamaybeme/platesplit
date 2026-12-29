import { useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  Copy,
  CreditCard,
  Link2,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Share2,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { createId } from '../domain/id';
import { buildFullSquadShareUrl } from '../domain/shareLink';
import type { DietaryTag, Friend, Outing } from '../domain/types';
import {
  buildEmailInviteUrl,
  buildInviteMessage,
  buildWhatsAppInviteUrl,
  shareInviteViaSheet,
} from '../services/contacts';
import { saveRoomInviteForFriend } from '../services/supabaseSync';
import { AvatarBadge, DietDot } from './DietBadge';
import { ModalSheet } from './ModalSheet';

interface SquadViewProps {
  friends: Friend[];
  outings: Outing[];
  activeRoomId?: string | null;
  activeRoomCode?: string | null;
  inviteUrl: string;
  currentUserEmail?: string;
  isSampleData?: boolean;
  onGoToSync: () => void;
  onSaveFriend: (friend: Friend) => void;
  onDeleteFriend: (friendId: string) => void;
  onMergeFriends?: (sourceId: string, targetId: string) => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

export function SquadView({
  friends,
  outings,
  activeRoomId = null,
  activeRoomCode = null,
  inviteUrl,
  currentUserEmail,
  isSampleData = false,
  onGoToSync,
  onSaveFriend,
  onDeleteFriend,
  onMergeFriends,
  onCopyText,
  onNotify,
}: SquadViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Friend | null>(null);
  const [name, setName] = useState('');
  const [dietaryTag, setDietaryTag] = useState<DietaryTag>('veg');
  const [isPayer, setIsPayer] = useState(false);
  const [upiId, setUpiId] = useState('');
  const [email, setEmail] = useState('');
  const [isGuest, setIsGuest] = useState(false);
  const [guestNote, setGuestNote] = useState('');
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [inviteFriend, setInviteFriend] = useState<Friend | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [snapshotBusy, setSnapshotBusy] = useState(false);

  const hasMe = friends.some((f) => f.isMe);
  const vegCount = friends.filter((f) => f.dietaryTag === 'veg').length;
  const nonVegCount = friends.length - vegCount;
  const payerCount = friends.filter((f) => f.isPayer).length;

  const openAddMe = () => {
    const derivedName = currentUserEmail
      ? currentUserEmail
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase())
      : 'You';
    setEditing({
      id: friends.some((f) => f.id === 'f_me') ? createId('f') : 'f_me',
      name: derivedName || 'You',
      dietaryTag: 'veg',
      isPayer: true,
      isMe: true,
      ...(currentUserEmail ? { email: currentUserEmail } : {}),
    });
    setName(derivedName || 'You');
    setDietaryTag('veg');
    setIsPayer(true);
    setUpiId('');
    setEmail(currentUserEmail ?? '');
    setIsGuest(false);
    setGuestNote('');
    setError('');
    setModalOpen(true);
  };

  const openAdd = (asGuest = false) => {
    setEditing(null);
    setName('');
    setDietaryTag('veg');
    setIsPayer(friends.length === 0 && !asGuest);
    setUpiId('');
    setEmail('');
    setIsGuest(asGuest);
    setGuestNote('');
    setError('');
    setModalOpen(true);
  };

  const openEdit = (friend: Friend) => {
    setEditing(friend);
    setName(friend.name);
    setDietaryTag(friend.dietaryTag);
    setIsPayer(friend.isPayer);
    setUpiId(friend.upiId ?? '');
    setEmail(friend.email ?? '');
    setIsGuest(!friend.userId && (Boolean(friend.isGuest) || !friend.email));
    setGuestNote(friend.guestNote ?? '');
    setMergeTargetId('');
    setError('');
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a name.');
      return;
    }
    const cleanUpi = upiId.trim();
    const cleanEmail = isGuest ? '' : email.trim().toLowerCase();
    const cleanGuestNote = guestNote.trim();

    if (!editing?.isMe && !editing?.userId && !isGuest && !cleanEmail) {
      setError('Enter their Gmail to invite them, or switch to Guest / Dummy.');
      return;
    }

    const effectiveGuest = !editing?.isMe && !editing?.userId && isGuest;
    const nextFriend: Friend = {
      id: editing?.id ?? createId(effectiveGuest ? 'g' : 'f'),
      name: trimmed,
      dietaryTag,
      isPayer,
      ...(editing?.isMe ? { isMe: true } : {}),
      ...(editing?.userId ? { userId: editing.userId } : {}),
      ...(effectiveGuest ? { isGuest: true } : {}),
      ...(effectiveGuest && cleanGuestNote ? { guestNote: cleanGuestNote } : {}),
      ...(cleanUpi ? { upiId: cleanUpi } : {}),
      ...(cleanEmail ? { email: cleanEmail } : {}),
    };

    onSaveFriend(nextFriend);
    setModalOpen(false);

    const justAddedEmail =
      !effectiveGuest &&
      Boolean(cleanEmail) &&
      activeRoomCode &&
      (!editing || (!editing.userId && (editing.email ?? '').toLowerCase() !== cleanEmail));

    if (justAddedEmail) {
      // Offer 1-tap Open Gmail / WhatsApp right after saving (or editing in) a Gmail address
      setInviteFriend(nextFriend);
      onNotify(`Invite saved for ${cleanEmail}`);
    } else {
      onNotify(
        editing
          ? `Updated ${trimmed}`
          : effectiveGuest
            ? `Added guest "${trimmed}" (no app needed)`
            : `Added ${trimmed}`,
      );
    }
  };

  const outingUsageCount = (friendId: string) =>
    outings.filter(
      (o) =>
        o.attendeeIds.includes(friendId) ||
        o.payerId === friendId ||
        o.cabExpenses.some((c) => c.attendeeIds.includes(friendId) || c.payerId === friendId),
    ).length;

  const openInviteModal = (friend: Friend) => {
    setInviteFriend(friend);
    if (activeRoomId && friend.email) {
      void saveRoomInviteForFriend(activeRoomId, friend).then((ok) => {
        if (ok) onNotify(`Invite ready for ${friend.email}`);
      });
    }
  };

  const handleSendSnapshot = async (target: 'whatsapp' | 'copy' | 'share', friend?: Friend) => {
    setSnapshotBusy(true);
    try {
      const url = await buildFullSquadShareUrl(friends, outings);
      const greeting = friend ? `Hey ${friend.name}! ` : 'Hey! ';
      const msg = `${greeting}Here is our PlateSplit squad & bills so far:\n${url}\n\nTip: Sign in on the Account tab to keep edits synced across phones!`;
      if (target === 'whatsapp') {
        window.open(buildWhatsAppInviteUrl(msg), '_blank', 'noopener,noreferrer');
        onNotify('Opening WhatsApp');
      } else if (target === 'share') {
        const res = await shareInviteViaSheet({
          title: 'PlateSplit Squad Snapshot',
          text: msg,
          url,
        });
        if (res === 'unsupported') onCopyText(url, 'Squad snapshot link copied!');
      } else {
        onCopyText(url, 'Squad snapshot link copied!');
      }
    } finally {
      setSnapshotBusy(false);
    }
  };

  const inviteMsg = inviteFriend
    ? buildInviteMessage({
        friendName: inviteFriend.name,
        roomCode: activeRoomCode ?? undefined,
        inviteUrl,
      })
    : '';

  const handleNativeShare = async (friend?: Friend) => {
    const text = buildInviteMessage({
      friendName: friend?.name,
      roomCode: activeRoomCode ?? undefined,
      inviteUrl,
    });
    const outcome = await shareInviteViaSheet({
      title: 'Join my PlateSplit group',
      text,
      url: inviteUrl,
    });
    if (outcome === 'unsupported') {
      onCopyText(inviteUrl, 'Invite link copied!');
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Header stats card */}
      <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-stone-400">
              Members
            </p>
            <h2 className="mt-0.5 text-2xl font-extrabold tracking-tight text-stone-900">
              {friends.length} {friends.length === 1 ? 'Person' : 'People'}
            </h2>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
            <button
              type="button"
              onClick={() => openAdd(false)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 text-xs font-bold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.98]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
              Invite Friend
            </button>
            <button
              type="button"
              onClick={() => openAdd(true)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 transition hover:bg-amber-100 active:scale-[0.98]"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Guest / Dummy
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-800">
            <DietDot tag="veg" size="xs" /> {vegCount} Veg
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800">
            <DietDot tag="non-veg" size="xs" /> {nonVegCount} Non-Veg
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">
            <CreditCard className="h-3 w-3" /> {payerCount} {payerCount === 1 ? 'Payer' : 'Payers'}
          </span>
        </div>

        {activeRoomCode ? (
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-stone-100 pt-3">
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 text-xs font-bold text-teal-900 transition hover:bg-teal-100"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share Invite Link
            </button>
            <button
              type="button"
              onClick={() => onCopyText(inviteUrl, 'Group invite link copied!')}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-bold text-stone-800 transition hover:bg-stone-100"
            >
              <Link2 className="h-3.5 w-3.5 text-teal-700" />
              Copy Link
            </button>
          </div>
        ) : (
          <div className="mt-3 border-t border-stone-100 pt-3">
            <button
              type="button"
              onClick={onGoToSync}
              className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 text-xs font-bold text-teal-900 transition hover:bg-teal-100"
            >
              <Cloud className="h-3.5 w-3.5" />
              Sign in with Google to invite friends
            </button>
          </div>
        )}
      </div>

      {/* Prompt to add yourself when existing custom squad has no "You" member */}
      {!hasMe && !isSampleData && friends.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50/80 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-teal-950">You aren&apos;t in this group yet</p>
            <p className="text-[11px] text-teal-800">
              Add yourself so bills split between you and your friends.
            </p>
          </div>
          <button
            type="button"
            onClick={openAddMe}
            className="shrink-0 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800"
          >
            Add Me
          </button>
        </div>
      )}

      {/* Empty state */}
      {friends.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D8CFC3] bg-white/70 px-6 py-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <UserPlus className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-stone-900">No members yet</h3>
          <p className="mt-1 text-sm text-stone-500">
            Invite friends with their <strong>Gmail</strong>, or add a <strong>Guest / Dummy</strong> if someone isn&apos;t on the app yet.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => openAdd(false)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white transition hover:bg-teal-800"
            >
              <Mail className="h-4 w-4" />
              Invite via Gmail
            </button>
            <button
              type="button"
              onClick={() => openAdd(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 text-sm font-semibold text-amber-950 transition hover:bg-amber-100"
            >
              <UserPlus className="h-4 w-4" />
              Add Guest
            </button>
          </div>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {friends.map((friend) => {
            const usedIn = outingUsageCount(friend.id);
            const isConfirming = confirmDeleteId === friend.id;
            const hasPendingEmail = !friend.userId && Boolean(friend.email);
            const isUnlinkedGuest = !friend.userId && !friend.email;

            const subtitle = [
              friend.guestNote || '',
              friend.email && !friend.userId ? friend.email : '',
              friend.upiId || '',
              usedIn > 0 ? `${usedIn} ${usedIn === 1 ? 'outing' : 'outings'}` : '',
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <li
                key={friend.id}
                className="rounded-2xl border border-[#E6DFD5] bg-white p-3.5 shadow-[0_1px_6px_rgba(28,25,23,0.03)] transition"
              >
                <div className="flex items-center gap-2.5">
                  <AvatarBadge name={friend.name} seed={friend.id} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-stone-900">
                        {friend.name}
                      </span>
                      {friend.isMe && (
                        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-900">
                          You
                        </span>
                      )}
                      {friend.userId && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                          Synced
                        </span>
                      )}
                      {hasPendingEmail && (
                        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900">
                          Invited
                        </span>
                      )}
                      {isUnlinkedGuest && !friend.isMe && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                          Guest
                        </span>
                      )}
                      <DietDot tag={friend.dietaryTag} size="xs" />
                      {friend.isPayer && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                          <CreditCard className="h-2.5 w-2.5" />
                          Payer
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-stone-500">
                      {subtitle ||
                        (isUnlinkedGuest && !friend.isMe
                          ? 'Guest name only — add Gmail to connect'
                          : 'No UPI saved')}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {!friend.isMe && !friend.userId && (
                      <button
                        type="button"
                        onClick={() => openInviteModal(friend)}
                        aria-label={`Invite ${friend.name}`}
                        className="flex h-8 items-center gap-1 rounded-lg bg-emerald-50 px-2 text-[11px] font-bold text-emerald-800 transition hover:bg-emerald-100"
                      >
                        {friend.email ? (
                          <Mail className="h-3 w-3" />
                        ) : (
                          <Share2 className="h-3 w-3" />
                        )}
                        {friend.email ? 'Email' : 'Invite'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(friend)}
                      aria-label={`Edit ${friend.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(isConfirming ? null : friend.id)}
                      aria-label={`Delete ${friend.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 transition hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isConfirming && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2">
                    <p className="text-xs font-medium text-red-900">
                      {usedIn > 0
                        ? `Used in ${usedIn} outing(s). Remove anyway?`
                        : `Remove ${friend.name} from group?`}
                    </p>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-stone-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteFriend(friend.id);
                          setConfirmDeleteId(null);
                          onNotify(`Removed ${friend.name}`);
                        }}
                        className="rounded-lg bg-red-700 px-2.5 py-1 text-xs font-semibold text-white"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Add / Edit friend modal */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing?.isMe
            ? 'Your Profile'
            : editing
              ? 'Edit Member'
              : isGuest
                ? 'Add Guest / Dummy'
                : 'Invite Friend'
        }
        subtitle={
          editing?.isMe
            ? 'Set your name, Veg/Non-Veg default, and optional UPI ID.'
            : isGuest
              ? 'Placeholder name only — they won’t sync until you add their Gmail or send an invite link.'
              : 'Enter their Gmail so this group appears automatically when they sign in.'
        }
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {!editing?.isMe && !editing?.userId && (
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E6DFD5] bg-stone-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setIsGuest(false);
                  if (error) setError('');
                }}
                className={`min-h-[34px] rounded-lg text-xs font-bold transition ${
                  !isGuest ? 'bg-white text-teal-900 shadow-xs' : 'text-stone-600'
                }`}
              >
                Invite via Gmail
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsGuest(true);
                  if (error) setError('');
                }}
                className={`min-h-[34px] rounded-lg text-xs font-bold transition ${
                  isGuest ? 'bg-white text-amber-900 shadow-xs' : 'text-stone-600'
                }`}
              >
                Guest / Dummy
              </button>
            </div>
          )}

          <div>
            <label htmlFor="friend-name" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Name
            </label>
            <input
              id="friend-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError('');
              }}
              placeholder={isGuest ? "e.g. Friend's +1" : 'e.g. Meera'}
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>

          {!editing?.isMe && !editing?.userId && !isGuest && (
            <div>
              <label htmlFor="friend-email" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Friend&apos;s Gmail
              </label>
              <input
                id="friend-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError('');
                }}
                placeholder="e.g. friend@gmail.com"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-medium text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
              <p className="mt-1 text-[11px] text-stone-500">
                They&apos;ll see a pending invite on <strong>Groups</strong> as soon as they sign in with this Gmail — plus you can tap <strong>Email</strong> to send the invite link directly.
              </p>
            </div>
          )}

          {!editing?.isMe && !editing?.userId && isGuest && (
            <div>
              <label htmlFor="friend-guest-note" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Note <span className="font-medium normal-case text-stone-400">(optional)</span>
              </label>
              <input
                id="friend-guest-note"
                type="text"
                value={guestNote}
                onChange={(e) => setGuestNote(e.target.value)}
                placeholder="e.g. Not on app yet, or Friend's guest"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-medium text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
          )}

          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Default Dietary Tag
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(['veg', 'non-veg'] as DietaryTag[]).map((tag) => {
                const selected = dietaryTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setDietaryTag(tag)}
                    className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl border text-sm font-bold transition ${
                      selected
                        ? tag === 'veg'
                          ? 'border-green-600 bg-green-50 text-green-900 ring-2 ring-green-600/15'
                          : 'border-red-600 bg-red-50 text-red-900 ring-2 ring-red-600/15'
                        : 'border-[#DFD7CC] bg-white text-stone-600 hover:bg-stone-50'
                    }`}
                  >
                    <DietDot tag={tag} size="sm" />
                    {tag === 'veg' ? 'Veg' : 'Non-Veg'}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6DFD5] bg-white px-3.5 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                <CreditCard className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-bold text-stone-900">Card Payer</p>
                <p className="text-xs text-stone-500">Highlight first when picking bill payer</p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isPayer}
              onChange={(e) => setIsPayer(e.target.checked)}
              className="h-5 w-5 rounded accent-teal-700"
            />
          </label>

          <div>
            <label htmlFor="friend-upi" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              UPI ID <span className="font-medium normal-case text-stone-400">(optional)</span>
            </label>
            <input
              id="friend-upi"
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="e.g. meera@okhdfcbank"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-medium text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>

          {error && <p className="text-xs font-semibold text-red-600">{error}</p>}

          <button
            type="submit"
            className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.99]"
          >
            {editing ? 'Save Changes' : isGuest ? 'Add Guest / Dummy' : 'Save & Send Invite'}
          </button>

          {editing && !editing.userId && onMergeFriends && friends.some((f) => f.id !== editing.id && Boolean(f.userId)) && (
            <div className="space-y-2 border-t border-stone-100 pt-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Duplicate entry? Merge bills into a joined member
              </p>
              <div className="flex gap-2">
                <select
                  aria-label="Merge into member"
                  value={mergeTargetId}
                  onChange={(e) => setMergeTargetId(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-stone-50 px-2.5 py-2 text-xs font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Pick member…</option>
                  {friends
                    .filter((f) => f.id !== editing.id && Boolean(f.userId))
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}{f.isMe ? ' (You)' : ''}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!mergeTargetId}
                  onClick={() => {
                    if (!mergeTargetId) return;
                    const targetName = friends.find((f) => f.id === mergeTargetId)?.name ?? 'member';
                    onMergeFriends(editing.id, mergeTargetId);
                    setModalOpen(false);
                    setMergeTargetId('');
                    onNotify(`Merged "${editing.name}" into ${targetName}`);
                  }}
                  className="shrink-0 rounded-xl bg-amber-700 px-3 text-xs font-bold text-white hover:bg-amber-800 disabled:opacity-45"
                >
                  Merge
                </button>
              </div>
            </div>
          )}
        </form>
      </ModalSheet>

      {/* Invite friend modal (Gmail opens pre-filled share link!) */}
      <ModalSheet
        open={inviteFriend !== null}
        onClose={() => setInviteFriend(null)}
        title={inviteFriend ? `Invite ${inviteFriend.name}` : 'Invite Friend'}
        subtitle={
          activeRoomCode
            ? `Room code ${activeRoomCode}`
            : 'Sign in with Google first to sync across phones.'
        }
      >
        {inviteFriend && activeRoomCode && (
          <div className="space-y-2.5">
            {inviteFriend.email && (
              <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-900">
                Auto-invite saved for <strong>{inviteFriend.email}</strong>. Send them the link below via Gmail or WhatsApp too!
              </p>
            )}

            <a
              href={buildEmailInviteUrl(
                inviteFriend.email ?? '',
                `Join my PlateSplit group (Code ${activeRoomCode})`,
                inviteMsg,
              )}
              onClick={() => onNotify('Opening email app with invite link')}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800"
            >
              <Mail className="h-4 w-4" />
              {inviteFriend.email
                ? `Open Gmail / Email (${inviteFriend.email})`
                : 'Open Gmail / Email with Share Link'}
            </a>

            <a
              href={buildWhatsAppInviteUrl(inviteMsg)}
              target="_blank"
              rel="noreferrer"
              onClick={() => onNotify('Opening WhatsApp invite')}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800"
            >
              <MessageCircle className="h-4 w-4" />
              Send on WhatsApp
            </a>

            <button
              type="button"
              onClick={() => void handleNativeShare(inviteFriend)}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 text-sm font-bold text-teal-900 transition hover:bg-teal-100"
            >
              <Share2 className="h-4 w-4" />
              Share via Other Apps
            </button>

            <button
              type="button"
              onClick={() => onCopyText(inviteUrl, 'Room invite link copied!')}
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[#DFD7CC] bg-stone-50 px-4 text-xs font-bold text-stone-700 hover:bg-stone-100"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Invite Link
            </button>
          </div>
        )}

        {inviteFriend && !activeRoomCode && (
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                Sign in with Google on the <strong>Account</strong> tab first so edits sync automatically across phones.
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setInviteFriend(null);
                onGoToSync();
              }}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800"
            >
              <Cloud className="h-4 w-4" />
              Go to Account
            </button>

            <div className="space-y-2 border-t border-stone-100 pt-2.5">
              <p className="text-[11px] font-semibold text-stone-500">
                Or send a one-time snapshot link:
              </p>
              <button
                type="button"
                disabled={snapshotBusy}
                onClick={() => void handleSendSnapshot('whatsapp', inviteFriend)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <MessageCircle className="h-4 w-4" />
                {snapshotBusy ? 'Packing link…' : 'Send Snapshot on WhatsApp'}
              </button>
            </div>
          </div>
        )}
      </ModalSheet>
    </div>
  );
}
