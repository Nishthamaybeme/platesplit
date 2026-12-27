import { useState } from 'react';
import { CreditCard, Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import { createId } from '../domain/id';
import type { DietaryTag, Friend, Outing } from '../domain/types';
import { AvatarBadge, DietDot } from './DietBadge';
import { ModalSheet } from './ModalSheet';

interface SquadViewProps {
  friends: Friend[];
  outings: Outing[];
  onSaveFriend: (friend: Friend) => void;
  onDeleteFriend: (friendId: string) => void;
  onNotify: (msg: string) => void;
}

export function SquadView({
  friends,
  outings,
  onSaveFriend,
  onDeleteFriend,
  onNotify,
}: SquadViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Friend | null>(null);
  const [name, setName] = useState('');
  const [dietaryTag, setDietaryTag] = useState<DietaryTag>('veg');
  const [isPayer, setIsPayer] = useState(false);
  const [upiId, setUpiId] = useState('');
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const vegCount = friends.filter((f) => f.dietaryTag === 'veg').length;
  const nonVegCount = friends.length - vegCount;
  const payerCount = friends.filter((f) => f.isPayer).length;

  const openAdd = () => {
    setEditing(null);
    setName('');
    setDietaryTag('veg');
    setIsPayer(friends.length === 0);
    setUpiId('');
    setError('');
    setModalOpen(true);
  };

  const openEdit = (friend: Friend) => {
    setEditing(friend);
    setName(friend.name);
    setDietaryTag(friend.dietaryTag);
    setIsPayer(friend.isPayer);
    setUpiId(friend.upiId ?? '');
    setError('');
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a name for your friend.');
      return;
    }
    const cleanUpi = upiId.trim();
    onSaveFriend({
      id: editing?.id ?? createId('f'),
      name: trimmed,
      dietaryTag,
      isPayer,
      ...(cleanUpi ? { upiId: cleanUpi } : {}),
    });
    setModalOpen(false);
    onNotify(editing ? `Updated ${trimmed}` : `Added ${trimmed} to squad`);
  };

  const outingUsageCount = (friendId: string) =>
    outings.filter(
      (o) =>
        o.attendeeIds.includes(friendId) ||
        o.payerId === friendId ||
        o.cabExpenses.some((c) => c.attendeeIds.includes(friendId) || c.payerId === friendId),
    ).length;

  return (
    <div className="space-y-4 pb-6">
      {/* Header stats card */}
      <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-stone-400">
              Squad Roster
            </p>
            <h2 className="mt-0.5 text-2xl font-extrabold tracking-tight text-stone-900">
              {friends.length} {friends.length === 1 ? 'Friend' : 'Friends'}
            </h2>
          </div>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            Add Friend
          </button>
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
      </div>

      {/* Empty state */}
      {friends.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D8CFC3] bg-white/70 px-6 py-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <UserPlus className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-stone-900">No squad members yet</h3>
          <p className="mt-1 text-sm text-stone-500">
            Add friends with their default Veg/Non-Veg preference and optional UPI ID.
          </p>
          <button
            type="button"
            onClick={openAdd}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white transition hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            Add First Friend
          </button>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {friends.map((friend) => {
            const usedIn = outingUsageCount(friend.id);
            const isConfirming = confirmDeleteId === friend.id;
            return (
              <li
                key={friend.id}
                className="rounded-2xl border border-[#E6DFD5] bg-white p-3.5 shadow-[0_1px_6px_rgba(28,25,23,0.03)] transition"
              >
                <div className="flex items-center gap-3">
                  <AvatarBadge name={friend.name} seed={friend.id} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-stone-900">
                        {friend.name}
                      </span>
                      <DietDot tag={friend.dietaryTag} size="xs" />
                      {friend.isPayer && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                          <CreditCard className="h-2.5 w-2.5" />
                          Payer
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-stone-500">
                      {friend.upiId ? friend.upiId : 'No UPI ID saved'}
                      {usedIn > 0 ? ` · ${usedIn} ${usedIn === 1 ? 'outing' : 'outings'}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(friend)}
                      aria-label={`Edit ${friend.name}`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(isConfirming ? null : friend.id)}
                      aria-label={`Delete ${friend.name}`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-stone-400 transition hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {isConfirming && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2">
                    <p className="text-xs font-medium text-red-900">
                      {usedIn > 0
                        ? `Used in ${usedIn} outing(s). Remove anyway?`
                        : `Remove ${friend.name} from squad?`}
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

      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Friend' : 'Add Friend'}
        subtitle="Default dietary tag can be overridden per outing if needed."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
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
              placeholder="e.g. Meera"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 placeholder:text-stone-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
            {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
          </div>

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

          <button
            type="submit"
            className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.99]"
          >
            {editing ? 'Save Changes' : 'Add to Squad'}
          </button>
        </form>
      </ModalSheet>
    </div>
  );
}
