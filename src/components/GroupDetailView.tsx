import { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Lock,
  LogOut,
  MessageCircle,
  ReceiptText,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import type { CurrencyCode } from '../domain/currency';
import type { CumulativeBalances, Friend, Outing } from '../domain/types';
import { buildInviteMessage, buildWhatsAppInviteUrl } from '../services/contacts';
import { buildRoomInviteUrl, type SyncRoomInfo } from '../services/supabaseSync';
import { BalancesView } from './BalancesView';
import { OutingsListView } from './OutingsListView';
import { SquadView } from './SquadView';

export type GroupSubTab = 'outings' | 'balances' | 'members';

interface GroupDetailViewProps {
  groupName: string;
  activeRoom: SyncRoomInfo | null;
  syncStatus: 'idle' | 'syncing' | 'live' | 'error';
  subTab: GroupSubTab;
  onChangeSubTab: (tab: GroupSubTab) => void;
  friends: Friend[];
  outings: Outing[];
  balances: CumulativeBalances;
  defaultCurrency: CurrencyCode;
  currentUserEmail?: string;
  isSampleData: boolean;
  onSelectOuting: (outingId: string) => void;
  onCreateOuting: (outing: Outing) => void;
  onClearSample: () => void;
  onMarkPairSettled: (contributions: Array<{ outingId: string; transferKey: string }>) => void;
  onSaveFriend: (friend: Friend) => void;
  onDeleteFriend: (friendId: string) => void;
  onDeleteGroup?: () => Promise<void>;
  onLeaveGroup?: () => Promise<void>;
  onGoToAccount: () => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

export function GroupDetailView({
  groupName,
  activeRoom,
  syncStatus,
  subTab,
  onChangeSubTab,
  friends,
  outings,
  balances,
  defaultCurrency,
  currentUserEmail,
  isSampleData,
  onSelectOuting,
  onCreateOuting,
  onClearSample,
  onMarkPairSettled,
  onSaveFriend,
  onDeleteFriend,
  onDeleteGroup,
  onLeaveGroup,
  onGoToAccount,
  onCopyText,
  onNotify,
}: GroupDetailViewProps) {
  const [confirmAction, setConfirmAction] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const inviteUrl = activeRoom
    ? buildRoomInviteUrl(activeRoom.inviteCode)
    : typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : '';

  return (
    <div className="space-y-3.5">
      {/* Compact private group status & quick invite strip */}
      <div className="rounded-2xl border border-[#E6DFD5] bg-white px-3.5 py-2.5 shadow-[0_1px_6px_rgba(28,25,23,0.03)]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
              {activeRoom ? (
                <>
                  <Check className="h-2.5 w-2.5" />
                  {syncStatus === 'syncing' ? 'Syncing' : 'Live'}
                </>
              ) : (
                'Offline'
              )}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-stone-500">
              <Lock className="h-3 w-3" />
              {groupName}
            </span>
          </div>

          {activeRoom && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => onCopyText(activeRoom.inviteCode, 'Room code copied')}
                className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2 py-1 font-mono text-[11px] font-extrabold text-stone-700 hover:bg-stone-200"
                title="Copy room code"
              >
                {activeRoom.inviteCode}
                <Copy className="h-2.5 w-2.5" />
              </button>
              <a
                href={buildWhatsAppInviteUrl(
                  buildInviteMessage({
                    roomCode: activeRoom.inviteCode,
                    inviteUrl,
                  }),
                )}
                target="_blank"
                rel="noreferrer"
                aria-label="Invite via WhatsApp"
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-700 text-white hover:bg-emerald-800"
              >
                <MessageCircle className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onClick={() => onCopyText(inviteUrl, 'Group invite link copied!')}
                aria-label="Copy group invite link"
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmAction((v) => !v)}
                aria-label={activeRoom.isOwner ? 'Delete group' : 'Leave group'}
                title={activeRoom.isOwner ? 'Delete group' : 'Leave group'}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-stone-400 transition hover:bg-red-50 hover:text-red-700"
              >
                {activeRoom.isOwner ? (
                  <Trash2 className="h-3.5 w-3.5" />
                ) : (
                  <LogOut className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          )}
        </div>

        {activeRoom && confirmAction && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2">
            <span className="text-xs font-bold text-red-900">
              {activeRoom.isOwner ? 'Delete group for everyone?' : 'Leave this group?'}
            </span>
            <div className="flex shrink-0 gap-1.5">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmAction(false)}
                className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  const fn = activeRoom.isOwner ? onDeleteGroup : onLeaveGroup;
                  if (!fn) return;
                  setActionBusy(true);
                  void fn().finally(() => {
                    setActionBusy(false);
                    setConfirmAction(false);
                  });
                }}
                className="rounded-lg bg-red-700 px-2.5 py-1 text-xs font-bold text-white disabled:opacity-50"
              >
                {activeRoom.isOwner ? 'Delete' : 'Leave'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Segmented in-group tabs: Outings | Balances | Members */}
      <div
        role="tablist"
        aria-label="Group sections"
        className="grid grid-cols-3 gap-1 rounded-2xl border border-[#E6DFD5] bg-stone-100/90 p-1"
      >
        {(
          [
            { id: 'outings', label: 'Outings', Icon: ReceiptText, badge: outings.length },
            { id: 'balances', label: 'Balances', Icon: Wallet, badge: balances.netPairs.length },
            { id: 'members', label: 'Members', Icon: Users, badge: friends.length },
          ] as Array<{ id: GroupSubTab; label: string; Icon: typeof ReceiptText; badge: number }>
        ).map(({ id, label, Icon, badge }) => {
          const active = subTab === id;
          return (
            <button
              key={id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => onChangeSubTab(id)}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition ${
                active
                  ? 'bg-white text-teal-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                    id === 'balances'
                      ? 'bg-amber-100 text-amber-900'
                      : active
                        ? 'bg-teal-100 text-teal-800'
                        : 'bg-stone-200 text-stone-600'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {subTab === 'outings' && (
        <OutingsListView
          friends={friends}
          outings={outings}
          balances={balances}
          defaultCurrency={defaultCurrency}
          isSampleData={isSampleData}
          onSelectOuting={onSelectOuting}
          onCreateOuting={onCreateOuting}
          onClearSample={onClearSample}
          onGoToSquad={() => onChangeSubTab('members')}
        />
      )}

      {subTab === 'balances' && (
        <BalancesView
          friends={friends}
          outings={outings}
          defaultCurrency={defaultCurrency}
          balances={balances}
          onMarkPairSettled={onMarkPairSettled}
          onOpenOuting={onSelectOuting}
          onCopyText={onCopyText}
          onNotify={onNotify}
        />
      )}

      {subTab === 'members' && (
        <SquadView
          friends={friends}
          outings={outings}
          activeRoomId={activeRoom?.id ?? null}
          activeRoomCode={activeRoom?.inviteCode ?? null}
          inviteUrl={inviteUrl}
          currentUserEmail={currentUserEmail}
          isSampleData={isSampleData}
          onGoToSync={onGoToAccount}
          onSaveFriend={onSaveFriend}
          onDeleteFriend={onDeleteFriend}
          onCopyText={onCopyText}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
