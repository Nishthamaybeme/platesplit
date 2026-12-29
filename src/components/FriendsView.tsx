import { useMemo, useState } from 'react';
import {
  Bell,
  ChevronRight,
  ExternalLink,
  Loader2,
  Lock,
  Plus,
  Search,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatMoney } from '../domain/currency';
import type {
  PersonalFriendBalance,
  PersonalFriendsLedger,
} from '../domain/friendsLedger';
import type { DietaryTag } from '../domain/types';
import { buildUpiPayUri } from '../domain/whatsapp';
import type { ReminderParams } from '../services/reminders';
import { AvatarBadge, DietDot } from './DietBadge';
import { ModalSheet } from './ModalSheet';
import { ReminderModal } from './ReminderModal';

type FriendFilter = 'all' | 'owes_you' | 'you_owe' | 'settled';

interface FriendsViewProps {
  isSignedIn: boolean;
  ledger: PersonalFriendsLedger;
  busy: boolean;
  onOpenRoomById: (roomId: string) => void;
  onAddPersonalFriend: (params: {
    name: string;
    dietaryTag: DietaryTag;
    isGuest: boolean;
    guestNote?: string;
    email?: string;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function FriendsView({
  isSignedIn,
  ledger,
  busy,
  onOpenRoomById,
  onAddPersonalFriend,
  onNotify,
}: FriendsViewProps) {
  const [filter, setFilter] = useState<FriendFilter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<PersonalFriendBalance | null>(null);
  const [reminder, setReminder] = useState<ReminderParams | null>(null);

  // Add standalone/guest friend sheet (creates a private 1-on-1 group)
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDiet, setNewDiet] = useState<DietaryTag>('veg');
  const [newIsGuest, setNewIsGuest] = useState(true);
  const [newNote, setNewNote] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [addError, setAddError] = useState('');

  const filteredFriends = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ledger.friends.filter((f) => {
      if (q && !f.name.toLowerCase().includes(q) && !(f.guestNote ?? '').toLowerCase().includes(q)) {
        return false;
      }
      if (filter === 'owes_you') return f.netPaise > 0;
      if (filter === 'you_owe') return f.netPaise < 0;
      if (filter === 'settled') return f.netPaise === 0;
      return true;
    });
  }, [ledger.friends, filter, query]);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setAddError('Enter a name.');
      return;
    }
    setAddError('');
    await onAddPersonalFriend({
      name: trimmed,
      dietaryTag: newDiet,
      isGuest: newIsGuest,
      guestNote: newNote.trim() || undefined,
      email: !newIsGuest && newEmail.trim() ? newEmail.trim() : undefined,
    });
    setNewName('');
    setNewNote('');
    setNewEmail('');
    setNewIsGuest(true);
    setNewDiet('veg');
    setAddOpen(false);
  };

  const c = ledger.primaryCurrency;

  return (
    <div className="space-y-4 pb-6">
      {/* Private summary hero */}
      <div className="overflow-hidden rounded-2xl bg-gradient-to-br from-teal-700 to-teal-900 p-4 text-white shadow-[0_8px_24px_rgba(15,118,110,0.22)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-teal-200">
              <Lock className="h-3 w-3" />
              Private To You Only
            </p>
            <p className="mt-1 text-2xl font-extrabold tracking-tight tabular-nums">
              {ledger.mixedCurrencies
                ? 'Multi-currency'
                : ledger.netOverallPaise === 0
                  ? 'All settled'
                  : ledger.netOverallPaise > 0
                    ? `+${formatMoney(ledger.netOverallPaise, c)}`
                    : `-${formatMoney(Math.abs(ledger.netOverallPaise), c)}`}
            </p>
            <p className="mt-0.5 text-[11px] font-medium text-teal-100/90">
              Only shows what <strong>you</strong> owe or are owed across your groups.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setAddError('');
              setAddOpen(true);
            }}
            className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-bold text-teal-900 shadow-sm transition hover:bg-teal-50 active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.6} />
            Add Friend
          </button>
        </div>

        <div className="mt-3.5 grid grid-cols-2 divide-x divide-white/15 rounded-xl bg-white/10 py-2 text-center backdrop-blur-xs">
          <div className="px-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-teal-100">
              You are owed
            </p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-emerald-200">
              {ledger.mixedCurrencies ? 'Mixed' : formatMoney(ledger.totalYouAreOwedPaise, c)}
            </p>
          </div>
          <div className="px-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-teal-100">
              You owe
            </p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-amber-200">
              {ledger.mixedCurrencies ? 'Mixed' : formatMoney(ledger.totalYouOwePaise, c)}
            </p>
          </div>
        </div>
      </div>

      {/* Search & filter */}
      {ledger.friends.length > 0 && (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search friends or guests…"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white py-2.5 pl-9 pr-3 text-sm font-medium text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-4 gap-1 rounded-xl border border-[#E6DFD5] bg-stone-100 p-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'owes_you', label: 'Owes you' },
                { id: 'you_owe', label: 'You owe' },
                { id: 'settled', label: 'Settled' },
              ] as Array<{ id: FriendFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`min-h-[32px] rounded-lg px-1 text-[11px] font-bold transition ${
                  filter === opt.id
                    ? 'bg-white text-teal-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Friends list */}
      {filteredFriends.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D8CFC3] bg-white/75 px-6 py-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <Users className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-stone-900">
            {ledger.friends.length === 0 ? 'No friends yet' : 'No matching friends'}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-stone-500">
            {ledger.friends.length === 0
              ? 'Add a friend (or a Guest/Dummy who hasn’t installed the app yet) to start splitting privately.'
              : 'Try clearing the search or filter.'}
          </p>
          {ledger.friends.length === 0 && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="mt-4 inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800"
            >
              <Plus className="h-4 w-4" />
              Add Friend / Guest
            </button>
          )}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filteredFriends.map((friend) => (
            <li key={friend.key}>
              <button
                type="button"
                onClick={() => setSelected(friend)}
                className="flex w-full items-center gap-3 rounded-2xl border border-[#E6DFD5] bg-white p-3.5 text-left shadow-[0_1px_6px_rgba(28,25,23,0.03)] transition hover:border-teal-400 active:scale-[0.99]"
              >
                <AvatarBadge name={friend.name} seed={friend.key} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-bold text-stone-900">
                      {friend.name}
                    </span>
                    <DietDot tag={friend.dietaryTag} size="xs" />
                    {friend.isSynced ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                        <UserCheck className="h-2.5 w-2.5" />
                        Synced
                      </span>
                    ) : friend.isGuest ? (
                      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                        Guest
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-stone-500">
                    {friend.guestNote ? `${friend.guestNote} · ` : ''}
                    {friend.groupBreakdowns.length}{' '}
                    {friend.groupBreakdowns.length === 1 ? 'shared group' : 'shared groups'}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1 text-right">
                  <div>
                    {friend.netPaise === 0 ? (
                      <p className="text-xs font-bold text-stone-400">settled up</p>
                    ) : friend.netPaise > 0 ? (
                      <>
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-green-700">
                          owes you
                        </p>
                        <p className="text-sm font-extrabold tabular-nums text-green-700">
                          {formatMoney(friend.netPaise, friend.currency)}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                          you owe
                        </p>
                        <p className="text-sm font-extrabold tabular-nums text-amber-800">
                          {formatMoney(Math.abs(friend.netPaise), friend.currency)}
                        </p>
                      </>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 text-stone-300" />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Privacy reassurance footnote */}
      <p className="flex items-start gap-1.5 px-1 text-[11px] leading-relaxed text-stone-500">
        <Lock className="mt-0.5 h-3 w-3 shrink-0 text-stone-400" />
        <span>
          Strictly private: you only see people and balances from groups <strong>you</strong> are in. Others never see your Friends list or third-party debts.
        </span>
      </p>

      {/* Friend breakdown modal */}
      <ModalSheet
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected?.name ?? 'Friend'}
        subtitle={
          selected
            ? selected.netPaise === 0
              ? 'All settled up between you two'
              : selected.netPaise > 0
                ? `${selected.name} owes you ${formatMoney(selected.netPaise, selected.currency)}`
                : `You owe ${selected.name} ${formatMoney(Math.abs(selected.netPaise), selected.currency)}`
            : ''
        }
      >
        {selected && (
          <div className="space-y-3.5">
            {selected.isGuest && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-950">
                Added as a <strong>Guest / Dummy</strong> (no app needed). You can still invite them anytime inside the group&apos;s Members tab.
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Shared Groups With You ({selected.groupBreakdowns.length})
              </p>
              {selected.groupBreakdowns.map((g) => (
                <button
                  key={g.roomId}
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    onOpenRoomById(g.roomId);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#E6DFD5] bg-stone-50 px-3 py-2.5 text-left text-xs transition hover:bg-stone-100"
                >
                  <div className="min-w-0">
                    <p className="truncate font-bold text-stone-900">{g.roomName}</p>
                    <p className="text-[10px] text-stone-500">Tap to open group</p>
                  </div>
                  <span
                    className={`shrink-0 font-extrabold tabular-nums ${
                      g.netPaise > 0
                        ? 'text-green-700'
                        : g.netPaise < 0
                          ? 'text-amber-800'
                          : 'text-stone-400'
                    }`}
                  >
                    {g.netPaise === 0
                      ? 'settled'
                      : g.netPaise > 0
                        ? `owes ${formatMoney(g.netPaise, g.currency)}`
                        : `you owe ${formatMoney(Math.abs(g.netPaise), g.currency)}`}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              {selected.netPaise > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setReminder({
                      debtorName: selected.name,
                      creditorName: 'You',
                      amountFormatted: formatMoney(selected.netPaise, selected.currency),
                      upiId: selected.currency === 'INR' ? undefined : undefined,
                    });
                  }}
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-bold text-amber-900 hover:bg-amber-100"
                >
                  <Bell className="h-3.5 w-3.5" />
                  Send Reminder
                </button>
              )}
              {selected.netPaise < 0 && selected.currency === 'INR' && selected.upiId && (
                <a
                  href={buildUpiPayUri(
                    selected.upiId,
                    selected.name,
                    Math.abs(selected.netPaise),
                    'PlateSplit settle',
                  )}
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 text-xs font-bold text-white hover:bg-teal-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Pay UPI ({selected.upiId})
                </a>
              )}
            </div>
          </div>
        )}
      </ModalSheet>

      {/* Add personal friend / guest modal */}
      <ModalSheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Friend"
        subtitle={
          isSignedIn
            ? 'Creates a private 1-on-1 group only you can see (and invite them later if you want).'
            : 'Adds this friend or guest to your group on this device.'
        }
      >
        <form onSubmit={(e) => void handleAddSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E6DFD5] bg-stone-100 p-1">
            <button
              type="button"
              onClick={() => setNewIsGuest(true)}
              className={`min-h-[34px] rounded-lg text-xs font-bold transition ${
                newIsGuest ? 'bg-white text-amber-900 shadow-xs' : 'text-stone-600'
              }`}
            >
              Guest / Dummy
            </button>
            <button
              type="button"
              onClick={() => setNewIsGuest(false)}
              className={`min-h-[34px] rounded-lg text-xs font-bold transition ${
                !newIsGuest ? 'bg-white text-teal-900 shadow-xs' : 'text-stone-600'
              }`}
            >
              Invite via Email
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-stone-500">
            {newIsGuest
              ? 'No app install or sign-in needed — perfect for friends who haven’t joined yet or a +1 guest.'
              : 'Enter their Gmail so PlateSplit links them automatically when they sign in.'}
          </p>

          <div>
            <label htmlFor="pf-name" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Name
            </label>
            <input
              id="pf-name"
              type="text"
              autoFocus
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                if (addError) setAddError('');
              }}
              placeholder={newIsGuest ? "e.g. Rohan (+1)" : 'e.g. Rohan'}
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
            />
            {addError && <p className="mt-1 text-xs font-semibold text-red-600">{addError}</p>}
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Default Diet
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(['veg', 'non-veg'] as DietaryTag[]).map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setNewDiet(tag)}
                  className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-sm font-bold ${
                    newDiet === tag
                      ? tag === 'veg'
                        ? 'border-green-600 bg-green-50 text-green-900'
                        : 'border-red-600 bg-red-50 text-red-900'
                      : 'border-[#DFD7CC] bg-white text-stone-600'
                  }`}
                >
                  <DietDot tag={tag} size="sm" />
                  {tag === 'veg' ? 'Veg' : 'Non-Veg'}
                </button>
              ))}
            </div>
          </div>

          {newIsGuest ? (
            <div>
              <label htmlFor="pf-note" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Note <span className="font-medium normal-case text-stone-400">(optional)</span>
              </label>
              <input
                id="pf-note"
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="e.g. Friend's +1, not on app yet"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-medium text-stone-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="pf-email" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
                Friend&apos;s Gmail
              </label>
              <input
                id="pf-email"
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="friend@gmail.com"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-medium text-stone-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {newIsGuest ? 'Add Guest / Dummy' : 'Add & Save Invite'}
          </button>
        </form>
      </ModalSheet>

      <ReminderModal
        open={reminder !== null}
        reminder={reminder}
        onClose={() => setReminder(null)}
        onNotify={onNotify}
      />
    </div>
  );
}
