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
  ShieldCheck,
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
  isGoogleProviderEnabled,
  joinSyncRoomByCode,
  pullRoomState,
  saveActiveRoom,
  saveRoomInviteForFriend,
  saveSupabaseConfig,
  sendMagicLinkSignIn,
  signInWithEmailPassword,
  signInWithGoogleOAuth,
  signOutSupabase,
  signUpWithEmailPassword,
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
import { createEmptyState, createMeFriend } from '../domain/sampleData';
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
  const [password, setPassword] = useState('');
  const [authTab, setAuthTab] = useState<'password' | 'magic'>('password');
  const [isSignUp, setIsSignUp] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);

  const meFriend = state.friends.find((f) => f.isMe);
  const [displayName, setDisplayName] = useState(profile?.displayName ?? meFriend?.name ?? '');
  const [roomName, setRoomName] = useState('');
  const [newEmptyGroupName, setNewEmptyGroupName] = useState('');
  const [showNewGroupForm, setShowNewGroupForm] = useState(false);
  const [inviteInput, setInviteInput] = useState(pendingInviteCode);
  const plainAppUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://nishthamaybeme.github.io/platesplit/';

  const [busy, setBusy] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );

  useEffect(() => {
    if (!existingCfg || user) return undefined;
    let active = true;
    void isGoogleProviderEnabled().then((ok) => {
      if (active) setGoogleEnabled(ok);
    });
    return () => {
      active = false;
    };
  }, [existingCfg?.url, user]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (pendingInviteCode) setInviteInput(pendingInviteCode);
  }, [pendingInviteCode]);

  useEffect(() => {
    if (profile?.displayName) setDisplayName(profile.displayName);
  }, [profile?.displayName]);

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

  const formatAuthError = (msg: string): string => {
    if (/rate limit/i.test(msg)) {
      return 'Supabase’s free built-in email limit (~2 emails/hour) was reached. Use Password Sign-In (0 emails!), enable Google Sign-In in Supabase, or wait ~1 hour for the email limit to reset.';
    }
    if (/provider is not enabled|unsupported provider/i.test(msg)) {
      return 'Google Sign-In is not turned on in Supabase yet. Enable it once under Supabase Dashboard → Authentication → Providers → Google.';
    }
    return msg;
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await signInWithGoogleOAuth();
    if (!res.ok) {
      setFeedback({ ok: false, text: formatAuthError(res.message) });
      setBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || password.length < 6) {
      setFeedback({ ok: false, text: 'Enter your email and a password of at least 6 characters.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    if (isSignUp) {
      const res = await signUpWithEmailPassword(email, password);
      if (res.ok && res.user) {
        onUserChange(res.user);
        setPassword('');
        onNotify('Account created & signed in!');
      }
      setFeedback({ ok: res.ok, text: res.ok ? res.message : formatAuthError(res.message) });
    } else {
      const res = await signInWithEmailPassword(email, password);
      if (res.ok && res.user) {
        onUserChange(res.user);
        setPassword('');
        onNotify('Signed in!');
      }
      setFeedback({ ok: res.ok, text: res.ok ? res.message : formatAuthError(res.message) });
    }
    setBusy(false);
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setFeedback(null);
    const res = await sendMagicLinkSignIn(email);
    if (res.ok) setOtpSent(true);
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? 'Check your email! Tap the sign-in link OR enter the 6-digit code below.'
        : formatAuthError(res.message),
    });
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
        text: 'Display name saved! Any pending squad invites sent to your verified email appear automatically.',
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
        dietaryTag: meFriend?.dietaryTag ?? 'veg',
        upiId: meFriend?.upiId,
      });
      if (pRes.ok) onProfileChange(pRes.profile);
    }

    const res = await createSyncRoom(roomName || 'My Squad', displayName, state);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      await Promise.all(
        state.friends
          .filter((f) => !f.isMe && Boolean(f.email))
          .map((f) => saveRoomInviteForFriend(res.room.id, f)),
      );
      onActiveRoomChange(res.room);
      setRoomName('');
      await onRefreshAccountData();
      onNotify(`Live room "${res.room.name}" ready!`);
      setFeedback({
        ok: true,
        text: `Live sync ON! Friends with a saved email are auto-invited, or share code ${res.room.inviteCode} on WhatsApp.`,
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

  const handleCreateEmptyRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setFeedback(null);
    const freshName = newEmptyGroupName.trim() || 'New Group';
    const me = createMeFriend(user.email);
    if (displayName.trim()) me.name = displayName.trim();
    const freshState = createEmptyState(me);

    const res = await createSyncRoom(freshName, me.name, freshState);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      onActiveRoomChange(res.room);
      onApplyRemoteState(freshState);
      setNewEmptyGroupName('');
      setShowNewGroupForm(false);
      await onRefreshAccountData();
      onNotify(`Created empty group "${res.room.name}"`);
      setFeedback({
        ok: true,
        text: `Brand-new empty group "${res.room.name}" created (code ${res.room.inviteCode})! Your previous groups stay safely saved under Your Existing Rooms.`,
      });
    }
    setBusy(false);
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

      {/* Secure Verified Login: Google (1-tap, zero rate limits) or Email + Password / Magic Link */}
      {configured && !user && (
        <section className="space-y-3 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4.5 w-4.5 text-emerald-700" />
            <h3 className="text-sm font-bold text-stone-900">Secure Sign In</h3>
          </div>
          <p className="text-xs leading-relaxed text-stone-500">
            Verified accounts keep strangers out of your group&apos;s bills, UPI IDs &amp; receipt photos. Free forever.
          </p>

          {googleEnabled === true && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogleSignIn()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#DFD7CC] bg-stone-50 text-sm font-bold text-stone-900 transition hover:bg-stone-100 disabled:opacity-50"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
                  <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                </svg>
                Continue with Google
              </button>

              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                <span className="h-px flex-1 bg-stone-200" />
                <span>or email</span>
                <span className="h-px flex-1 bg-stone-200" />
              </div>
            </>
          )}

          {googleEnabled === false && (
            <p className="rounded-xl border border-[#E6DFD5] bg-stone-50 px-3 py-2 text-[11px] text-stone-500">
              Use <strong>Password</strong> or <strong>Magic Link</strong> below. (Google Sign-In appears here automatically once enabled in Supabase Auth → Providers.)
            </p>
          )}

          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E6DFD5] bg-stone-100 p-1">
            <button
              type="button"
              onClick={() => setAuthTab('password')}
              className={`min-h-[34px] rounded-lg text-xs font-bold transition ${
                authTab === 'password' ? 'bg-white text-teal-900 shadow-xs' : 'text-stone-600'
              }`}
            >
              Password (0 emails)
            </button>
            <button
              type="button"
              onClick={() => setAuthTab('magic')}
              className={`min-h-[34px] rounded-lg text-xs font-bold transition ${
                authTab === 'magic' ? 'bg-white text-teal-900 shadow-xs' : 'text-stone-600'
              }`}
            >
              Magic Link
            </button>
          </div>

          {authTab === 'password' ? (
            <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-2.5">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !email.trim() || password.length < 6}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {isSignUp ? 'Create Account' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={() => setIsSignUp((v) => !v)}
                className="w-full py-1 text-xs font-semibold text-teal-700 hover:underline"
              >
                {isSignUp ? 'Already have an account? Sign in' : 'New here? Create an account'}
              </button>
            </form>
          ) : (
            <div className="space-y-2.5">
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
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                  {otpSent ? 'Resend Sign-In Email' : 'Send Sign-In Link / Code'}
                </button>
              </form>

              {otpSent && (
                <form onSubmit={(e) => void handleVerifyOtp(e)} className="flex gap-2 border-t border-stone-100 pt-3">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
                    placeholder="6-digit code (optional)"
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
      )}

      {/* Signed-in Account + Profile matching + Pending Invites + Rooms */}
      {configured && user && (
        <>
          <section className="flex items-center justify-between gap-2 rounded-2xl border border-[#E6DFD5] bg-white px-4 py-3 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-400">Verified Account</p>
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

          {/* Display name card (verified email handles matching securely) */}
          <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-teal-700" />
              <h3 className="text-sm font-bold text-stone-900">Your Display Name</h3>
            </div>
            <p className="mt-0.5 text-xs text-stone-500">
              Shown to friends when you join or invite them. Invites match your verified email only.
            </p>
            <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-3 flex gap-2">
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your Name"
                className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-white px-3 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] shrink-0 rounded-xl border border-teal-300 bg-teal-50 px-3.5 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
              >
                Save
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
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewGroupForm((v) => !v)}
                  className="flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-emerald-300 bg-white px-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Empty Group
                </button>
                <button
                  type="button"
                  onClick={handleLeaveRoom}
                  className="min-h-[38px] rounded-xl border border-red-200 bg-white px-2.5 text-xs font-bold text-red-700 hover:bg-red-50"
                >
                  Switch / Disconnect
                </button>
              </div>
              {showNewGroupForm && (
                <form
                  onSubmit={(e) => void handleCreateEmptyRoom(e)}
                  className="flex gap-2 rounded-xl border border-emerald-200 bg-white p-2.5"
                >
                  <input
                    type="text"
                    value={newEmptyGroupName}
                    onChange={(e) => setNewEmptyGroupName(e.target.value)}
                    placeholder="e.g. Goa Trip (blank)"
                    className="min-w-0 flex-1 rounded-lg border border-[#DFD7CC] bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="shrink-0 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    Create
                  </button>
                </form>
              )}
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
                  Uploads your current friends &amp; outings to a private room and auto-invites friends who have a verified email saved.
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
                <div className="mt-2.5 border-t border-stone-100 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowNewGroupForm((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Or create a blank new group (without copying current bills)
                  </button>
                  {showNewGroupForm && (
                    <form onSubmit={(e) => void handleCreateEmptyRoom(e)} className="mt-2 flex gap-2">
                      <input
                        type="text"
                        value={newEmptyGroupName}
                        onChange={(e) => setNewEmptyGroupName(e.target.value)}
                        placeholder="e.g. Goa Trip"
                        className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="shrink-0 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
                      >
                        Create Blank
                      </button>
                    </form>
                  )}
                </div>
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

      {/* Share Plain App Link (for friends who want their own separate PlateSplit) */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-2">
          <Share2 className="h-4 w-4 text-teal-700" />
          <h3 className="text-sm font-bold text-stone-900">Share PlateSplit App (Separate Group)</h3>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-stone-500">
          Use this plain link when a friend wants PlateSplit for <strong>their own separate friends</strong> — it never includes your group&apos;s room code or bills.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a
            href={buildWhatsAppInviteUrl(buildInviteMessage({ inviteUrl: plainAppUrl }))}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            WhatsApp App Link
          </a>
          <button
            type="button"
            onClick={() => onCopyText(plainAppUrl, 'Plain app link copied!')}
            className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-bold text-stone-800 hover:bg-stone-100"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy Plain Link
          </button>
        </div>
      </section>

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
