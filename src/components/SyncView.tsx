import { useEffect, useState } from 'react';
import {
  Copy,
  Link2,
  Loader2,
  LogOut,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { createEmptyState } from '../domain/sampleData';
import type { ConnectedRoomMember } from '../domain/roomSync';
import type { DietaryTag, PlateSplitState } from '../domain/types';
import { AvatarBadge, DietDot } from './DietBadge';
import {
  buildInviteMessage,
  buildWhatsAppInviteUrl,
  shareInviteViaSheet,
} from '../services/contacts';
import {
  acceptRoomInvite,
  buildRoomInviteUrl,
  createSyncRoom,
  getRoomMembers,
  isGoogleProviderEnabled,
  joinSyncRoomByCode,
  pullRoomState,
  saveActiveRoom,
  saveRoomInviteForFriend,
  sendMagicLinkSignIn,
  signInWithEmailPassword,
  signInWithGoogleOAuth,
  signOutSupabase,
  signUpWithEmailPassword,
  upsertMyProfile,
  type PendingRoomInvite,
  type RoomPreview,
  type SyncRoomInfo,
  type UserProfile,
} from '../services/supabaseSync';

interface SyncViewProps {
  state: PlateSplitState;
  user: User | null;
  profile: UserProfile | null;
  myRooms: SyncRoomInfo[];
  pendingInvites: PendingRoomInvite[];
  pendingRoomPreview: RoomPreview | null;
  activeRoom: SyncRoomInfo | null;
  roomMembers: ConnectedRoomMember[];
  pendingInviteCode: string;
  syncStatus: 'idle' | 'syncing' | 'live' | 'error';
  onUserChange: (user: User | null) => void;
  onProfileChange: (profile: UserProfile | null) => void;
  onActiveRoomChange: (room: SyncRoomInfo | null) => void;
  onRoomMembersChange: (members: ConnectedRoomMember[]) => void;
  onRefreshAccountData: () => Promise<void>;
  onClearPendingInviteCode: () => void;
  onApplyRemoteState: (next: PlateSplitState) => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

function getGoogleDisplayName(user: User | null, profile: UserProfile | null): string {
  if (profile?.displayName?.trim()) return profile.displayName.trim();
  const metaName =
    typeof user?.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : typeof user?.user_metadata?.name === 'string'
        ? user.user_metadata.name
        : '';
  if (metaName.trim()) return metaName.trim();
  return user?.email?.split('@')[0] ?? 'Member';
}

export function SyncView({
  state,
  user,
  profile,
  myRooms,
  pendingInvites,
  pendingRoomPreview,
  activeRoom,
  roomMembers,
  pendingInviteCode,
  syncStatus,
  onUserChange,
  onProfileChange,
  onActiveRoomChange,
  onRoomMembersChange,
  onRefreshAccountData,
  onClearPendingInviteCode,
  onApplyRemoteState,
  onCopyText,
  onNotify,
}: SyncViewProps) {
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [showEmailFallback, setShowEmailFallback] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailMode, setEmailMode] = useState<'password' | 'magic'>('password');

  const [roomName, setRoomName] = useState('');
  const [joinCode, setJoinCode] = useState(pendingInviteCode);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [profileDietDraft, setProfileDietDraft] = useState<DietaryTag>('veg');
  const [profileUpiDraft, setProfileUpiDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const plainAppUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://nishthamaybeme.github.io/platesplit/';

  useEffect(() => {
    if (pendingInviteCode) setJoinCode(pendingInviteCode);
  }, [pendingInviteCode]);

  useEffect(() => {
    if (user) return undefined;
    let active = true;
    void isGoogleProviderEnabled().then((ok) => {
      if (active) setGoogleEnabled(ok);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const handleGoogle = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await signInWithGoogleOAuth();
    if (!res.ok) {
      setFeedback({ ok: false, text: res.message });
      setBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setFeedback(null);

    if (emailMode === 'magic') {
      const res = await sendMagicLinkSignIn(email);
      setFeedback({
        ok: res.ok,
        text: /rate limit/i.test(res.message)
          ? 'Free email limit reached (~2/hour). Enable Google Sign-In or use Password.'
          : res.message,
      });
      setBusy(false);
      return;
    }

    if (password.length < 6) {
      setFeedback({ ok: false, text: 'Password must be at least 6 characters.' });
      setBusy(false);
      return;
    }

    if (isSignUp) {
      const res = await signUpWithEmailPassword(email, password);
      if (res.ok && res.user) {
        onUserChange(res.user);
        setPassword('');
      }
      setFeedback({ ok: res.ok, text: res.message });
    } else {
      const res = await signInWithEmailPassword(email, password);
      if (res.ok && res.user) {
        onUserChange(res.user);
        setPassword('');
      }
      setFeedback({ ok: res.ok, text: res.message });
    }
    setBusy(false);
  };

  const handleSignOut = async () => {
    setBusy(true);
    await signOutSupabase();
    onUserChange(null);
    onProfileChange(null);
    onActiveRoomChange(null);
    setBusy(false);
    onNotify('Signed out');
  };

  const handleCreateRoom = async (e: React.FormEvent, startBlank: boolean) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setFeedback(null);

    const displayName = getGoogleDisplayName(user, profile);
    const chosenName = (startBlank ? newGroupName : roomName).trim() || `${displayName}'s Group`;

    if (!profile) {
      const pRes = await upsertMyProfile({
        displayName,
        dietaryTag: state.friends.find((f) => f.isMe)?.dietaryTag ?? 'veg',
      });
      if (pRes.ok) onProfileChange(pRes.profile);
    }

    const me = {
      id: `u_${user.id}`,
      userId: user.id,
      name: displayName,
      dietaryTag: state.friends.find((f) => f.isMe)?.dietaryTag ?? ('veg' as const),
      isPayer: true,
      isMe: true,
      ...(user.email ? { email: user.email } : {}),
    };
    const initialState = startBlank ? createEmptyState(me) : state;

    const res = await createSyncRoom(chosenName, displayName, initialState);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      if (startBlank) {
        onApplyRemoteState(initialState);
      } else {
        await Promise.all(
          state.friends
            .filter((f) => !f.isMe && Boolean(f.email))
            .map((f) => saveRoomInviteForFriend(res.room.id, f)),
        );
      }
      onActiveRoomChange(res.room);
      setRoomName('');
      setNewGroupName('');
      setShowNewGroup(false);
      await onRefreshAccountData();
      onNotify(`Room ${res.room.inviteCode} created!`);
    }
    setBusy(false);
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code || !user) return;
    setBusy(true);
    setFeedback(null);
    const res = await joinSyncRoomByCode(code, getGoogleDisplayName(user, profile));
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
    } else {
      onActiveRoomChange(res.room);
      onClearPendingInviteCode();
      if (res.state) onApplyRemoteState(res.state);
      await onRefreshAccountData();
      onNotify(`Connected to "${res.room.name}"!`);
    }
    setBusy(false);
  };

  const handleAcceptInvite = async (inv: PendingRoomInvite) => {
    if (!user) return;
    setBusy(true);
    const res = await acceptRoomInvite(inv.inviteId, getGoogleDisplayName(user, profile));
    if (res.ok) {
      onActiveRoomChange(res.room);
      if (res.state) onApplyRemoteState(res.state);
      await onRefreshAccountData();
      onNotify(`Joined "${res.room.name}"!`);
    } else {
      setFeedback({ ok: false, text: res.error });
    }
    setBusy(false);
  };

  const handleSwitchRoom = async (room: SyncRoomInfo) => {
    setBusy(true);
    saveActiveRoom(room);
    onActiveRoomChange(room);
    const remote = await pullRoomState(room.id);
    if (remote) onApplyRemoteState(remote);
    onNotify(`Opened "${room.name}"`);
    setBusy(false);
  };

  const handlePullNow = async () => {
    if (!activeRoom) return;
    setBusy(true);
    const [remote, members] = await Promise.all([
      pullRoomState(activeRoom.id),
      getRoomMembers(activeRoom.id),
    ]);
    onRoomMembersChange(members);
    if (remote) onApplyRemoteState(remote);
    onNotify(`Synced (${members.length} member${members.length === 1 ? '' : 's'})`);
    setBusy(false);
  };

  const displayName = getGoogleDisplayName(user, profile);

  const openEditProfile = () => {
    setProfileNameDraft(displayName);
    setProfileDietDraft(profile?.dietaryTag ?? state.friends.find((f) => f.isMe)?.dietaryTag ?? 'veg');
    setProfileUpiDraft(profile?.upiId ?? state.friends.find((f) => f.isMe)?.upiId ?? '');
    setEditingProfile(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setFeedback(null);
    const res = await upsertMyProfile({
      displayName: profileNameDraft.trim() || displayName,
      dietaryTag: profileDietDraft,
      upiId: profileUpiDraft.trim() || undefined,
    });
    if (res.ok) {
      try {
        window.localStorage.setItem(`platesplit_diet_confirmed_${user.id}`, '1');
      } catch {
        // ignore
      }
      onProfileChange(res.profile);
      setEditingProfile(false);
      onNotify(`Profile updated (${profileDietDraft === 'veg' ? 'Veg' : 'Non-Veg'})`);
    } else {
      setFeedback({ ok: false, text: res.error });
    }
    setBusy(false);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* NOT SIGNED IN: Ultra-clean single Sign-In card */}
      {!user && (
        <section className="space-y-4 rounded-2xl border border-[#E6DFD5] bg-white p-5 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
          <div className="text-center">
            <img src="./icon.svg" alt="" className="mx-auto h-12 w-12 rounded-2xl shadow-xs" />
            <h2 className="mt-3 text-lg font-extrabold tracking-tight text-stone-900">
              {pendingInviteCode ? 'Sign in to join room' : 'Connect & Sync Live'}
            </h2>
            <p className="mt-1 text-xs text-stone-500">
              {pendingRoomPreview
                ? `Joining "${pendingRoomPreview.name}" (code ${pendingInviteCode})`
                : pendingInviteCode
                  ? `Room ID: ${pendingInviteCode} — sign in with Google to connect.`
                  : 'Sign in with Google to create a room ID & sync bills live with friends.'}
            </p>
          </div>

          {googleEnabled === true && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogle()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#DFD7CC] bg-stone-50 text-sm font-bold text-stone-900 shadow-xs transition hover:bg-stone-100 disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <svg className="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
                  <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                </svg>
              )}
              Continue with Google
            </button>
          )}

          {googleEnabled === false && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-center text-[11px] font-medium text-amber-950">
              Enable <strong>Google</strong> in Supabase Auth → Providers to show 1-tap Google Sign-In here.
            </div>
          )}

          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => setShowEmailFallback((v) => !v)}
              className="text-xs font-semibold text-stone-500 hover:text-teal-700"
            >
              {showEmailFallback ? 'Hide email sign-in' : 'Use email instead'}
            </button>
          </div>

          {(showEmailFallback || googleEnabled === false) && (
            <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-2.5 border-t border-stone-100 pt-3">
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E6DFD5] bg-stone-100 p-1">
                <button
                  type="button"
                  onClick={() => setEmailMode('password')}
                  className={`min-h-[32px] rounded-lg text-[11px] font-bold ${
                    emailMode === 'password' ? 'bg-white text-teal-900 shadow-xs' : 'text-stone-600'
                  }`}
                >
                  Password
                </button>
                <button
                  type="button"
                  onClick={() => setEmailMode('magic')}
                  className={`min-h-[32px] rounded-lg text-[11px] font-bold ${
                    emailMode === 'magic' ? 'bg-white text-teal-900 shadow-xs' : 'text-stone-600'
                  }`}
                >
                  Email Link
                </button>
              </div>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
              />
              {emailMode === 'password' && (
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (6+ chars)"
                  className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                />
              )}
              <button
                type="submit"
                disabled={busy}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {emailMode === 'magic' ? 'Send Sign-In Link' : isSignUp ? 'Create Account' : 'Sign In'}
              </button>
              {emailMode === 'password' && (
                <button
                  type="button"
                  onClick={() => setIsSignUp((v) => !v)}
                  className="w-full text-xs font-semibold text-teal-700 hover:underline"
                >
                  {isSignUp ? 'Have an account? Sign in' : 'New? Create account'}
                </button>
              )}
            </form>
          )}
        </section>
      )}

      {/* SIGNED IN: Clean Profile Strip + Active Room ID + Share */}
      {user && (
        <>
          <div className="rounded-2xl border border-[#E6DFD5] bg-white px-4 py-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <AvatarBadge name={displayName} seed={user.id} size="md" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-sm font-bold text-stone-900">{displayName}</p>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        (profile?.dietaryTag ?? 'veg') === 'non-veg'
                          ? 'border-red-200 bg-red-50 text-red-800'
                          : 'border-green-200 bg-green-50 text-green-800'
                      }`}
                    >
                      <DietDot tag={profile?.dietaryTag ?? 'veg'} size="xs" />
                      {(profile?.dietaryTag ?? 'veg') === 'non-veg' ? 'Non-Veg' : 'Veg'}
                    </span>
                  </div>
                  <p className="truncate text-xs text-stone-500">
                    {user.email}
                    {profile?.upiId ? ` · ${profile.upiId}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => (editingProfile ? setEditingProfile(false) : openEditProfile())}
                  aria-label="Edit profile"
                  title="Edit profile & Veg/Non-Veg"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#DFD7CC] bg-stone-50 text-stone-600 hover:bg-stone-100"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                  aria-label="Sign out"
                  title="Sign out"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#DFD7CC] bg-stone-50 text-stone-600 hover:bg-stone-100"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>

            {editingProfile && (
              <form
                onSubmit={(e) => void handleSaveProfile(e)}
                className="mt-3.5 space-y-3 border-t border-stone-100 pt-3.5"
              >
                <div>
                  <label htmlFor="prof-name" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    Display Name
                  </label>
                  <input
                    id="prof-name"
                    type="text"
                    required
                    value={profileNameDraft}
                    onChange={(e) => setProfileNameDraft(e.target.value)}
                    className="w-full rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 py-2 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    Default Diet
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['veg', 'non-veg'] as DietaryTag[]).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setProfileDietDraft(tag)}
                        className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-sm font-bold transition ${
                          profileDietDraft === tag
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
                <div>
                  <label htmlFor="prof-upi" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    UPI ID <span className="font-medium normal-case text-stone-400">(optional)</span>
                  </label>
                  <input
                    id="prof-upi"
                    type="text"
                    value={profileUpiDraft}
                    onChange={(e) => setProfileUpiDraft(e.target.value)}
                    placeholder="name@okhdfcbank"
                    className="w-full rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 py-2 text-sm font-medium text-stone-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingProfile(false)}
                    className="min-h-[40px] flex-1 rounded-xl border border-[#DFD7CC] bg-white text-xs font-semibold text-stone-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[40px] flex-1 rounded-xl bg-teal-700 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {busy ? 'Saving…' : 'Save Profile'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {pendingInvites.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3.5">
              {pendingInvites.map((inv) => (
                <div key={inv.inviteId} className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-amber-950">{inv.roomName}</p>
                    <p className="text-[11px] text-amber-800">Invite from {inv.inviterName}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAcceptInvite(inv)}
                    className="shrink-0 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white"
                  >
                    Join
                  </button>
                </div>
              ))}
            </div>
          )}

          {activeRoom ? (
            <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-bold text-emerald-950">{activeRoom.name}</p>
                    {syncStatus === 'syncing' && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        Syncing…
                      </span>
                    )}
                  </div>
                  <p className="mt-1 font-mono text-2xl font-extrabold tracking-widest text-emerald-950">
                    {activeRoom.inviteCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onCopyText(activeRoom.inviteCode, 'Room ID copied')}
                  aria-label="Copy Room ID"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-900 shadow-xs"
                >
                  <Copy className="h-4 w-4" />
                </button>
              </div>

              {roomMembers.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-emerald-200/80 bg-white/80 p-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                    Connected Members ({roomMembers.length})
                  </p>
                  <ul className="space-y-1.5">
                    {roomMembers.map((m) => (
                      <li key={m.userId} className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <AvatarBadge name={m.displayName} seed={m.userId} size="xs" />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-stone-900">
                              {m.displayName}
                              {m.userId === user.id ? ' (You)' : ''}
                            </p>
                            {m.email && (
                              <p className="truncate text-[10px] text-stone-500">{m.email}</p>
                            )}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                          {m.role === 'owner' ? 'Owner' : 'Joined'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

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
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <MessageCircle className="h-4 w-4" />
                  WhatsApp Invite
                </a>
                <button
                  type="button"
                  onClick={() =>
                    onCopyText(buildRoomInviteUrl(activeRoom.inviteCode), 'Room link copied!')
                  }
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-900"
                >
                  <Link2 className="h-4 w-4" />
                  Copy Link
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-emerald-200/70 pt-2.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setShowNewGroup((v) => !v)}
                  className="inline-flex items-center gap-1 text-emerald-900 hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Group
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePullNow()}
                  className="inline-flex items-center gap-1 text-emerald-900 hover:underline"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    saveActiveRoom(null);
                    onActiveRoomChange(null);
                  }}
                  className="text-stone-600 hover:underline"
                >
                  Switch
                </button>
              </div>

              {showNewGroup && (
                <form
                  onSubmit={(e) => void handleCreateRoom(e, true)}
                  className="flex gap-2 rounded-xl bg-white p-2"
                >
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="New group name"
                    className="min-w-0 flex-1 rounded-lg border border-[#DFD7CC] bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="shrink-0 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Create
                  </button>
                </form>
              )}
            </section>
          ) : (
            <section className="space-y-3 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
              <p className="text-xs font-medium text-stone-600">
                Create or open groups anytime from the <strong>Groups</strong> tab, or enter a friend&apos;s Room ID below.
              </p>
              <form onSubmit={(e) => void handleCreateRoom(e, true)} className="flex gap-2">
                <input
                  type="text"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="New group (e.g. Agra)"
                  className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[42px] shrink-0 rounded-xl bg-teal-700 px-4 text-xs font-bold text-white disabled:opacity-50"
                >
                  Create
                </button>
              </form>

              <form onSubmit={(e) => void handleJoin(e)} className="flex gap-2">
                <input
                  type="text"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="Enter Room ID"
                  maxLength={10}
                  className="min-w-0 flex-1 rounded-xl border border-[#DFD7CC] bg-white px-3 py-2.5 font-mono text-sm font-bold uppercase tracking-wider text-stone-900 focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || joinCode.trim().length < 4}
                  className="min-h-[42px] shrink-0 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white disabled:opacity-50"
                >
                  Join
                </button>
              </form>

              {myRooms.length > 0 && (
                <div className="space-y-1.5 border-t border-stone-100 pt-2.5">
                  {myRooms.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => void handleSwitchRoom(r)}
                      className="flex w-full items-center justify-between rounded-xl bg-stone-50 px-3 py-2 text-left text-xs hover:bg-stone-100"
                    >
                      <span className="font-bold text-stone-900">
                        {r.name} <span className="font-mono font-medium text-stone-500">({r.inviteCode})</span>
                      </span>
                      <span className="font-bold text-teal-700">Open →</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* Minimal footer: share plain app link for separate groups */}
      <div className="flex items-center justify-between gap-2 px-1 text-xs text-stone-500">
        <span>Share app (separate group):</span>
        <div className="flex items-center gap-3">
          <a
            href={buildWhatsAppInviteUrl(buildInviteMessage({ inviteUrl: plainAppUrl }))}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            WhatsApp
          </a>
          <button
            type="button"
            onClick={() => {
              void shareInviteViaSheet({
                title: 'PlateSplit',
                text: buildInviteMessage({ inviteUrl: plainAppUrl }),
                url: plainAppUrl,
              }).then((r) => {
                if (r === 'unsupported') onCopyText(plainAppUrl, 'App link copied!');
              });
            }}
            className="inline-flex items-center gap-1 font-bold text-teal-700 hover:underline"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </button>
        </div>
      </div>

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
