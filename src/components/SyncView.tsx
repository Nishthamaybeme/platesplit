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
  Phone,
  Plus,
  RefreshCw,
  Share2,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import {
  acceptRoomInvite,
  buildRoomInviteUrl,
  createSyncRoom,
  getSupabaseConfig,
  joinSyncRoomByCode,
  pullRoomState,
  saveActiveRoom,
  saveRoomInviteForFriend,
  saveSupabaseConfig,
  sendMagicLinkSignIn,
  signOutSupabase,
  upsertMyProfile,
  verifyEmailOtpCode,
  type PendingRoomInvite,
  type RoomPreview,
  type SyncRoomInfo,
  type UserProfile,
} from '../services/supabaseSync';
import {
  buildInviteMessage,
  buildWhatsAppInviteUrl,
  shareInviteViaSheet,
} from '../services/contacts';
import { triggerBrowserPaymentNotification } from '../services/reminders';
import type { PlateSplitState } from '../domain/types';

interface SyncViewProps {
  state: PlateSplitState;
  user: User | null;
  profile: UserProfile | null;
  myRooms: SyncRoomInfo[];
  pendingInvites: PendingRoomInvite[];
  pendingRoomPreview: RoomPreview | null;
  activeRoom: SyncRoomInfo | null;
  pendingInviteCode: string;
  syncStatus: 'idle' | 'syncing' | 'live' | 'error';
  onUserChange: (user: User | null) => void;
  onProfileChange: (profile: UserProfile | null) => void;
  onActiveRoomChange: (room: SyncRoomInfo | null) => void;
  onInstantPhoneConnect: (data: { name: string; phone: string; dietaryTag: 'veg' | 'non-veg' }) => Promise<void>;
  anonymousDisabledHint?: boolean;
  onRefreshAccountData: () => Promise<void>;
  onClearPendingInviteCode: () => void;
  onApplyRemoteState: (next: PlateSplitState) => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
  onConfigChanged: () => void;
}

export function SyncView({
  state,
  user,
  profile,
  myRooms,
  pendingInvites,
  pendingRoomPreview,
  activeRoom,
  pendingInviteCode,
  syncStatus,
  onUserChange,
  onProfileChange,
  onActiveRoomChange,
  onInstantPhoneConnect,
  anonymousDisabledHint = false,
  onRefreshAccountData,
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
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [showEmailLogin, setShowEmailLogin] = useState(false);

  const meFriend = state.friends.find((f) => f.isMe);
  const [displayName, setDisplayName] = useState(profile?.displayName ?? meFriend?.name ?? '');
  const [phoneInput, setPhoneInput] = useState(profile?.phoneDigits ?? meFriend?.phone ?? '');
  const [roomName, setRoomName] = useState('');
  const [inviteInput, setInviteInput] = useState(pendingInviteCode);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );

  useEffect(() => {
    if (pendingInviteCode) setInviteInput(pendingInviteCode);
  }, [pendingInviteCode]);

  useEffect(() => {
    if (profile?.displayName) setDisplayName(profile.displayName);
    if (profile?.phoneDigits) setPhoneInput(profile.phoneDigits);
  }, [profile?.displayName, profile?.phoneDigits]);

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
    if (res.ok) setOtpSent(true);
    setFeedback({ ok: res.ok, text: res.ok ? 'Check your email! Tap the sign-in link OR enter the 6-digit code below.' : res.message });
    setBusy(false);
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || otpCode.trim().length < 6) return;
    setBusy(true);
    setFeedback(null);
    const res = await verifyEmailOtpCode(email, otpCode);
    if (res.ok && res.user) {
      onUserChange(res.user);
      setOtpCode('');
      setOtpSent(false);
      onNotify('Signed in!');
    }
    setFeedback({ ok: res.ok, text: res.message });
    setBusy(false);
  };

  const handleSignOut = async () => {
    setBusy(true);
    await signOutSupabase();
    onUserChange(null);
    onProfileChange(null);
    onActiveRoomChange(null);
    setFeedback({ ok: true, text: 'Signed out. Your local data is still safely saved on this device.' });
    setBusy(false);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await upsertMyProfile({
      displayName: displayName.trim() || user?.email?.split('@')[0] || 'Member',
      phone: phoneInput.trim(),
      dietaryTag: meFriend?.dietaryTag ?? 'veg',
      upiId: meFriend?.upiId,
    });
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      onProfileChange(res.profile);
      await onRefreshAccountData();
      onNotify('Profile saved & checked invites!');
      setFeedback({
        ok: true,
        text: 'Profile saved! Any friends who invited your email or phone number will now appear automatically below.',
      });
    }
    setBusy(false);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    // Ensure profile exists before creating room so inviter name shows up nicely
    if (!profile) {
      const pRes = await upsertMyProfile({
        displayName: displayName.trim() || user?.email?.split('@')[0] || 'Member',
        phone: phoneInput.trim(),
        dietaryTag: meFriend?.dietaryTag ?? 'veg',
        upiId: meFriend?.upiId,
      });
      if (pRes.ok) onProfileChange(pRes.profile);
    }

    const res = await createSyncRoom(roomName || 'My Squad', displayName, state);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      // Automatically register pending invites for every friend who already has a phone/email saved!
      await Promise.all(
        state.friends
          .filter((f) => !f.isMe && (f.phone || f.email))
          .map((f) => saveRoomInviteForFriend(res.room.id, f)),
      );
      onActiveRoomChange(res.room);
      setRoomName('');
      await onRefreshAccountData();
      onNotify(`Live room "${res.room.name}" ready!`);
      setFeedback({
        ok: true,
        text: `Live sync ON! Your friends with saved phone/email are auto-invited, or share code ${res.room.inviteCode} on WhatsApp.`,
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
    const res = await joinSyncRoomByCode(cleaned, displayName || profile?.displayName || '');
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      onActiveRoomChange(res.room);
      onClearPendingInviteCode();
      if (res.state) onApplyRemoteState(res.state);
      await onRefreshAccountData();
      onNotify(`Joined "${res.room.name}"`);
      setFeedback({ ok: true, text: `Joined "${res.room.name}" — bills now sync live across devices.` });
    }
    setBusy(false);
  };

  const handleAcceptInvite = async (invite: PendingRoomInvite) => {
    setBusy(true);
    setFeedback(null);
    const res = await acceptRoomInvite(invite.inviteId, displayName || profile?.displayName || '');
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      onActiveRoomChange(res.room);
      if (res.state) onApplyRemoteState(res.state);
      await onRefreshAccountData();
      onNotify(`Joined "${res.room.name}"!`);
      setFeedback({ ok: true, text: `Connected to "${res.room.name}"! Bills now sync live.` });
    }
    setBusy(false);
  };

  const handleSwitchRoom = async (room: SyncRoomInfo) => {
    setBusy(true);
    saveActiveRoom(room);
    onActiveRoomChange(room);
    const remote = await pullRoomState(room.id);
    if (remote) onApplyRemoteState(remote);
    onNotify(`Switched to "${room.name}"`);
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
    onNotify('Disconnected from room (local copy kept)');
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
                      : 'Sign in once with your email so friends auto-match & sync live'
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
          <div className="mt-3 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2.5 text-xs font-semibold text-teal-900">
            {pendingRoomPreview ? (
              <>
                You&apos;re invited to <strong>{pendingRoomPreview.name}</strong> ({pendingRoomPreview.memberCount}{' '}
                {pendingRoomPreview.memberCount === 1 ? 'member' : 'members'}) — code{' '}
                <span className="font-mono font-bold">{pendingInviteCode}</span>. Sign in below to sync live!
              </>
            ) : (
              <>
                Invite link detected: room code <span className="font-mono font-bold">{pendingInviteCode}</span>. Sign in below to join &amp; sync!
              </>
            )}
          </div>
        )}
      </div>

      {/* Config panel */}
      {showConfig && !envConfigured && (
        <section className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50/60 p-4">
          <div>
            <h3 className="text-sm font-bold text-teal-950">Connect Your Free Supabase Project</h3>
            <p className="mt-1 text-xs leading-relaxed text-teal-900/80">
              Free tier needs no credit card (500 MB DB, 50,000 MAU). Run{' '}
              <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-[10px] text-teal-950 dark:bg-[#151a18] dark:text-teal-200">
                supabase/migrations/20261227_platesplit_init.sql
              </code>{' '}
              in SQL Editor, then paste your URL &amp; Publishable Key below.
            </p>
          </div>
          <div className="space-y-2">
            <input
              id="sb-url"
              type="url"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://your-project.supabase.co"
              className="w-full rounded-xl border border-teal-300 bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:border-teal-600 focus:outline-none"
            />
            <input
              id="sb-key"
              type="password"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder="sb_publishable_... or eyJ..."
              className="w-full rounded-xl border border-teal-300 bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:border-teal-600 focus:outline-none"
            />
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

      {/* Instant Phone + Name Connect (no email, no localhost redirects!) */}
      {configured && !user && (
        <div className="space-y-3">
          <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <div className="flex items-center gap-2">
              <Phone className="h-4 w-4 text-teal-700" />
              <h3 className="text-sm font-bold text-stone-900">Connect with Name &amp; Phone</h3>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              No email link, no password, no SMS cost — friends who added your phone number match and sync automatically.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!displayName.trim()) {
                  setFeedback({ ok: false, text: 'Enter your name first.' });
                  return;
                }
                setBusy(true);
                setFeedback(null);
                void onInstantPhoneConnect({
                  name: displayName.trim(),
                  phone: phoneInput.trim(),
                  dietaryTag: meFriend?.dietaryTag ?? 'veg',
                }).finally(() => setBusy(false));
              }}
              className="mt-3 space-y-2.5"
            >
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your Name (e.g. Nishtha)"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
              />
              <input
                type="tel"
                inputMode="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Your Phone (e.g. +91 98765 43210)"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !displayName.trim()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                Connect &amp; Sync Now
              </button>
            </form>

            {anonymousDisabledHint && (
              <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-950">
                <strong>One-time project toggle needed:</strong> Enable{' '}
                <em>Allow anonymous sign-ins</em> in Supabase{' '}
                <a
                  href="https://supabase.com/dashboard/project/quklqwymecaqmrpxqygy/auth/providers"
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold underline"
                >
                  Auth → Providers
                </a>{' '}
                so Name + Phone login works with zero emails.
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <button
              type="button"
              onClick={() => setShowEmailLogin((v) => !v)}
              className="flex w-full items-center justify-between text-left text-xs font-bold text-stone-600 hover:text-stone-900"
            >
              <span className="flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-teal-700" />
                Optional: Sign in with email (backup across devices)
              </span>
              <span>{showEmailLogin ? 'Hide' : 'Show'}</span>
            </button>

            {showEmailLogin && (
              <div className="mt-3 space-y-2.5 border-t border-stone-100 pt-3">
                <form onSubmit={(e) => void handleMagicLink(e)} className="space-y-2.5">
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
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-teal-300 bg-teal-50 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                    {otpSent ? 'Resend Sign-In Email' : 'Send Email Link / Code'}
                  </button>
                </form>

                {otpSent && (
                  <form onSubmit={(e) => void handleVerifyOtp(e)} className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
                      placeholder="6-digit code"
                      className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 py-2 font-mono text-sm font-bold tracking-widest text-stone-900 focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={busy || otpCode.trim().length < 6}
                      className="min-h-[40px] shrink-0 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white disabled:opacity-50"
                    >
                      Verify
                    </button>
                  </form>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Signed-in Account + Profile matching + Pending Invites + Rooms */}
      {configured && user && (
        <>
          <section className="flex items-center justify-between gap-2 rounded-2xl border border-[#E6DFD5] bg-white px-4 py-3 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-400">Signed in</p>
              <p className="truncate text-sm font-bold text-stone-900">
                {profile?.displayName || user.email || 'Connected device'}
                {profile?.phoneDigits ? ` · ${profile.phoneDigits}` : ''}
              </p>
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

          {/* Auto-matched pending invites by phone or email */}
          {pendingInvites.length > 0 && (
            <section className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-700" />
                <h3 className="text-sm font-bold text-amber-950">
                  {pendingInvites.length} Squad Invite{pendingInvites.length === 1 ? '' : 's'} Found!
                </h3>
              </div>
              {pendingInvites.map((inv) => (
                <div
                  key={inv.inviteId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-stone-900">{inv.roomName}</p>
                    <p className="text-[11px] text-stone-500">
                      From {inv.inviterName} · matched your {inv.matchedBy}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAcceptInvite(inv)}
                    className="shrink-0 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800"
                  >
                    Join &amp; Sync
                  </button>
                </div>
              ))}
            </section>
          )}

          {/* Splitwise-style profile matching card (Name + Phone) */}
          <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-teal-700" />
              <h3 className="text-sm font-bold text-stone-900">Your Contact Profile</h3>
            </div>
            <p className="mt-0.5 text-xs text-stone-500">
              Save your phone number so friends who added your number in their Squad connect to you automatically.
            </p>
            <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-3 space-y-2.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your Name"
                  className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                />
                <div className="relative flex items-center">
                  <Phone className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="Your Phone (+91...)"
                    className="w-full rounded-xl border border-[#DFD7CC] bg-white py-2 pl-8 pr-3 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserCheck className="h-3.5 w-3.5" />}
                Save Profile &amp; Check Invites
              </button>
            </form>
          </section>

          {activeRoom ? (
            <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                    Active Live Room · {activeRoom.name}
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
                Disconnect Room (Keep Local Copy)
              </button>
            </section>
          ) : (
            <div className="space-y-3">
              {myRooms.length > 0 && (
                <section className="space-y-2 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
                  <h3 className="text-sm font-bold text-stone-900">Your Existing Rooms</h3>
                  {myRooms.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => void handleSwitchRoom(r)}
                      className="flex w-full items-center justify-between rounded-xl border border-[#E6DFD5] bg-stone-50 px-3 py-2.5 text-left hover:bg-stone-100"
                    >
                      <div>
                        <p className="text-sm font-bold text-stone-900">{r.name}</p>
                        <p className="text-[11px] text-stone-500">
                          Code {r.inviteCode} · {r.memberCount ?? 1} member(s)
                        </p>
                      </div>
                      <span className="text-xs font-bold text-teal-700">Open →</span>
                    </button>
                  ))}
                </section>
              )}

              <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
                <div className="flex items-center gap-2">
                  <Plus className="h-4 w-4 text-teal-700" />
                  <h3 className="text-sm font-bold text-stone-900">Start Live Sync for This Squad</h3>
                </div>
                <p className="mt-0.5 text-xs text-stone-500">
                  Uploads your current friends &amp; outings to a private room and auto-invites friends who have a saved phone or email.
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
                    Turn On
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
