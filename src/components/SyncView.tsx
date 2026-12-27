import { useEffect, useState } from 'react';
import {
  Bell,
  Cloud,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mail,
  MessageCircle,
  Plus,
  RefreshCw,
  Share2,
  Users,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import {
  buildInviteMessage,
  buildWhatsAppInviteUrl,
  shareInviteViaSheet,
} from '../services/contacts';
import {
  buildRoomInviteUrl,
  createSyncRoom,
  getSupabaseConfig,
  joinSyncRoomByCode,
  pullRoomState,
  saveActiveRoom,
  saveSupabaseConfig,
  sendMagicLinkSignIn,
  signOutSupabase,
  type SyncRoomInfo,
} from '../services/supabaseSync';
import { triggerBrowserPaymentNotification } from '../services/reminders';
import type { PlateSplitState } from '../domain/types';

interface SyncViewProps {
  state: PlateSplitState;
  user: User | null;
  activeRoom: SyncRoomInfo | null;
  pendingInviteCode: string;
  syncStatus: 'idle' | 'syncing' | 'live' | 'error';
  onUserChange: (user: User | null) => void;
  onActiveRoomChange: (room: SyncRoomInfo | null) => void;
  onClearPendingInviteCode: () => void;
  onApplyRemoteState: (next: PlateSplitState) => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
  onConfigChanged: () => void;
}

export function SyncView({
  state,
  user,
  activeRoom,
  pendingInviteCode,
  syncStatus,
  onUserChange,
  onActiveRoomChange,
  onClearPendingInviteCode,
  onApplyRemoteState,
  onCopyText,
  onNotify,
  onConfigChanged,
}: SyncViewProps) {
  const envConfigured = Boolean(
    (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() &&
      (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim(),
  );
  const existingCfg = getSupabaseConfig();

  const [showConfig, setShowConfig] = useState(!existingCfg);
  const [urlDraft, setUrlDraft] = useState(existingCfg?.url ?? '');
  const [keyDraft, setKeyDraft] = useState(existingCfg?.anonKey ?? '');

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [roomName, setRoomName] = useState('');
  const [inviteInput, setInviteInput] = useState(pendingInviteCode);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );

  useEffect(() => {
    if (pendingInviteCode) {
      setInviteInput(pendingInviteCode);
    }
  }, [pendingInviteCode]);

  const handleSaveConfig = () => {
    if (!urlDraft.trim() || !keyDraft.trim()) {
      saveSupabaseConfig(null);
      setFeedback({ ok: true, text: 'Supabase connection cleared — running local-only.' });
      setShowConfig(false);
      onConfigChanged();
      return;
    }
    if (!urlDraft.trim().startsWith('https://')) {
      setFeedback({ ok: false, text: 'Project URL should start with https://' });
      return;
    }
    saveSupabaseConfig({ url: urlDraft.trim(), anonKey: keyDraft.trim() });
    setFeedback({ ok: true, text: 'Supabase connected! Sign in below to create or join rooms.' });
    setShowConfig(false);
    onConfigChanged();
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setFeedback(null);
    const res = await sendMagicLinkSignIn(email);
    setFeedback({ ok: res.ok, text: res.message });
    setBusy(false);
  };

  const handleSignOut = async () => {
    setBusy(true);
    await signOutSupabase();
    onUserChange(null);
    onActiveRoomChange(null);
    setFeedback({ ok: true, text: 'Signed out. Your local data is still safely saved on this device.' });
    setBusy(false);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await createSyncRoom(roomName || 'My Squad', displayName, state);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      onActiveRoomChange(res.room);
      setRoomName('');
      onNotify(`Room "${res.room.name}" created!`);
      setFeedback({
        ok: true,
        text: `Room ready! Share code ${res.room.inviteCode} or the invite link with your friends.`,
      });
    }
    setBusy(false);
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inviteInput.trim().toUpperCase();
    if (!cleaned) return;
    setBusy(true);
    setFeedback(null);
    const res = await joinSyncRoomByCode(cleaned, displayName);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      onActiveRoomChange(res.room);
      onClearPendingInviteCode();
      if (res.state) {
        onApplyRemoteState(res.state);
      }
      onNotify(`Joined "${res.room.name}"`);
      setFeedback({ ok: true, text: `Joined room "${res.room.name}" — live updates are now active.` });
    }
    setBusy(false);
  };

  const handlePullNow = async () => {
    if (!activeRoom) return;
    setBusy(true);
    const remote = await pullRoomState(activeRoom.id);
    if (remote) {
      onApplyRemoteState(remote);
      onNotify('Synced latest room bills');
    } else {
      setFeedback({ ok: false, text: 'Could not pull room state right now.' });
    }
    setBusy(false);
  };

  const handleLeaveRoom = () => {
    saveActiveRoom(null);
    onActiveRoomChange(null);
    onNotify('Left live room (local copy kept)');
  };

  const handleTestNotification = async () => {
    const res = await triggerBrowserPaymentNotification({
      debtorName: 'Sample Friend',
      creditorName: 'You',
      amountFormatted: '₹250',
      outingTitle: 'PlateSplit Notifications Active',
    });
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPerm(Notification.permission);
    }
    setFeedback({ ok: res.ok, text: res.message });
  };

  const configured = Boolean(existingCfg);

  return (
    <div className="space-y-4 pb-6">
      {/* Status Banner */}
      <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                activeRoom
                  ? 'bg-emerald-50 text-emerald-700'
                  : configured
                    ? 'bg-teal-50 text-teal-700'
                    : 'bg-stone-100 text-stone-500'
              }`}
            >
              <Cloud className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-bold text-stone-900">
                  {activeRoom ? `Live Room: ${activeRoom.name}` : configured ? 'Supabase Connected' : 'Local-Only Mode'}
                </h2>
                {activeRoom && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      syncStatus === 'live'
                        ? 'bg-emerald-100 text-emerald-800'
                        : syncStatus === 'syncing'
                          ? 'bg-teal-100 text-teal-800'
                          : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {syncStatus === 'live' ? 'Live' : syncStatus === 'syncing' ? 'Syncing' : 'Ready'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-stone-500">
                {activeRoom
                  ? `Invite code ${activeRoom.inviteCode} · edits sync in real time`
                  : configured
                    ? user
                      ? `Signed in as ${user.email}`
                      : 'Sign in with email magic link to sync rooms'
                    : 'Connect a free Supabase project for live sync, login, cloud photos & no-key AI OCR.'}
              </p>
            </div>
          </div>

          {!envConfigured && (
            <button
              type="button"
              onClick={() => setShowConfig((v) => !v)}
              aria-label="Configure Supabase project"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E6DFD5] bg-stone-50 text-stone-600 hover:bg-stone-100"
            >
              <KeyRound className="h-4 w-4" />
            </button>
          )}
        </div>

        {pendingInviteCode && !activeRoom && (
          <div className="mt-3 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900">
            Invite link detected: room code <span className="font-mono font-bold">{pendingInviteCode}</span>. Sign in below to join!
          </div>
        )}
      </div>

      {/* Config panel */}
      {showConfig && !envConfigured && (
        <section className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50/60 p-4">
          <div>
            <h3 className="text-sm font-bold text-teal-950">Connect Your Free Supabase Project</h3>
            <p className="mt-1 text-xs leading-relaxed text-teal-900/80">
              Free tier needs no credit card (500 MB DB, 50,000 MAU). Run the SQL file{' '}
              <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-[10px] text-teal-950 dark:bg-[#151a18] dark:text-teal-200">
                supabase/migrations/20261227_platesplit_init.sql
              </code>{' '}
              in your project&apos;s SQL Editor, then paste your URL &amp; Publishable Key below.
            </p>
          </div>
          <div className="space-y-2">
            <div>
              <label htmlFor="sb-url" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-teal-900">
                Supabase Project URL
              </label>
              <input
                id="sb-url"
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="https://your-project.supabase.co"
                className="w-full rounded-xl border border-teal-300 bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="sb-key" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-teal-900">
                Publishable / Anon Key
              </label>
              <input
                id="sb-key"
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder="sb_publishable_... or eyJ..."
                className="w-full rounded-xl border border-teal-300 bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSaveConfig}
              className="min-h-[42px] flex-1 rounded-xl bg-teal-700 text-xs font-bold text-white hover:bg-teal-800"
            >
              {urlDraft.trim() && keyDraft.trim() ? 'Save Connection' : 'Use Local-Only'}
            </button>
            {configured && (
              <button
                type="button"
                onClick={() => setShowConfig(false)}
                className="min-h-[42px] rounded-xl bg-white px-3 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            )}
          </div>
        </section>
      )}

      {envConfigured && (
        <p className="px-1 text-[11px] font-semibold text-teal-800">
          Pre-configured via build environment variables.
        </p>
      )}

      {/* Auth Section */}
      {configured && !user && (
        <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-teal-700" />
            <h3 className="text-sm font-bold text-stone-900">Sign In (Email Magic Link)</h3>
          </div>
          <p className="mt-1 text-xs text-stone-500">
            No password needed. We send a one-tap login link to your email so only room members can view or edit your squad bills.
          </p>
          <form onSubmit={(e) => void handleMagicLink(e)} className="mt-3 space-y-2.5">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !email.trim()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
              Send Magic Link
            </button>
          </form>
        </section>
      )}

      {/* Signed-in Account + Rooms */}
      {configured && user && (
        <>
          <section className="flex items-center justify-between gap-2 rounded-2xl border border-[#E6DFD5] bg-white px-4 py-3 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-400">Account</p>
              <p className="truncate text-sm font-bold text-stone-900">{user.email}</p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSignOut()}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-bold text-stone-700 hover:bg-stone-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </section>

          {activeRoom ? (
            <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                    Active Invite Code
                  </p>
                  <p className="font-mono text-2xl font-extrabold tracking-widest text-emerald-950">
                    {activeRoom.inviteCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onCopyText(activeRoom.inviteCode, 'Room code copied')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-bold text-emerald-900 shadow-xs"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy Code
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onCopyText(buildRoomInviteUrl(activeRoom.inviteCode), 'Invite link copied!')
                  }
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Copy Invite Link
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePullNow()}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-900"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                  Sync Now
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <a
                  href={buildWhatsAppInviteUrl(
                    buildInviteMessage({
                      roomCode: activeRoom.inviteCode,
                      inviteUrl: buildRoomInviteUrl(activeRoom.inviteCode),
                    }),
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-50"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp Invite
                </a>
                <button
                  type="button"
                  onClick={() => {
                    const url = buildRoomInviteUrl(activeRoom.inviteCode);
                    const text = buildInviteMessage({ roomCode: activeRoom.inviteCode, inviteUrl: url });
                    void shareInviteViaSheet({
                      title: `Join ${activeRoom.name} on PlateSplit`,
                      text,
                      url,
                    }).then((r) => {
                      if (r === 'unsupported') onCopyText(url, 'Invite link copied!');
                    });
                  }}
                  className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-50"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Share to Contacts
                </button>
              </div>
              <button
                type="button"
                onClick={handleLeaveRoom}
                className="w-full rounded-xl border border-red-200 bg-white py-2 text-xs font-bold text-red-700 hover:bg-red-50"
              >
                Leave Room (Keep Local Copy)
              </button>
            </section>
          ) : (
            <div className="space-y-3">
              <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
                <label htmlFor="sync-display-name" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Your Display Name
                </label>
                <input
                  id="sync-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Nishtha"
                  className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
                <div className="flex items-center gap-2">
                  <Plus className="h-4 w-4 text-teal-700" />
                  <h3 className="text-sm font-bold text-stone-900">Create Shared Squad Room</h3>
                </div>
                <p className="mt-0.5 text-xs text-stone-500">
                  Uploads your current squad &amp; outings to a private room with an invite link.
                </p>
                <form onSubmit={(e) => void handleCreateRoom(e)} className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="e.g. Flatmates 2026"
                    className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-white px-3 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[42px] shrink-0 rounded-xl bg-teal-700 px-4 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    Create
                  </button>
                </form>
              </section>

              <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-teal-700" />
                  <h3 className="text-sm font-bold text-stone-900">Join Room with Code</h3>
                </div>
                <form onSubmit={(e) => void handleJoinRoom(e)} className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value.toUpperCase())}
                    placeholder="6-CHAR CODE"
                    maxLength={10}
                    className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-white px-3 py-2 font-mono text-sm font-bold uppercase tracking-wider text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || inviteInput.trim().length < 4}
                    className="min-h-[42px] shrink-0 rounded-xl bg-teal-700 px-4 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    Join
                  </button>
                </form>
              </section>
            </div>
          )}
        </>
      )}

      {/* Payment Reminders & Push Notifications */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-teal-700" />
          <h3 className="text-sm font-bold text-stone-900">Payment Reminders &amp; Notifications</h3>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-stone-500">
          Every unpaid balance has a <strong>Remind</strong> button for WhatsApp, Calendar (.ics), and device notifications. Permission status:{' '}
          <strong className="capitalize text-stone-700">{notifPerm}</strong>.
        </p>
        <button
          type="button"
          onClick={() => void handleTestNotification()}
          className="mt-3 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#DFD7CC] bg-stone-50 text-xs font-bold text-stone-800 hover:bg-stone-100"
        >
          <Bell className="h-3.5 w-3.5" />
          Enable &amp; Test Notification
        </button>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
            feedback.ok
              ? 'border-green-200 bg-green-50 text-green-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
