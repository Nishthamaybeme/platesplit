import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Moon, Sun } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { calculateCumulativeBalances } from './domain/balances';
import { formatMoney, type CurrencyCode } from './domain/currency';
import { createEmptyState, createMeFriend, createSampleState } from './domain/sampleData';
import {
  parseShareHash,
  parseSquadSnapshotHash,
  type SharedOutingPayload,
} from './domain/shareLink';
import { loadStateFromStorage, saveStateToStorage } from './domain/storage';
import type { DietaryTag, Friend, Outing, PlateSplitState } from './domain/types';
import { useTheme } from './hooks/useTheme';
import {
  acceptRoomInvite,
  buildRoomInviteUrl,
  createSyncRoom,
  getMyPendingInvites,
  getMyProfile,
  getMyRooms,
  getSavedActiveRoom,
  getSavedLocalIdentity,
  getSupabaseClient,
  isSupabaseConfigured,
  joinSyncRoomByCode,
  previewRoomByCode,
  pullRoomState,
  pushRoomState,
  saveActiveRoom,
  saveLocalIdentity,
  saveRoomInviteForFriend,
  signInAnonymouslyForPhoneSync,
  subscribeToRoomState,
  upsertMyProfile,
  type LocalUserIdentity,
  type PendingRoomInvite,
  type RoomPreview,
  type SyncRoomInfo,
  type UserProfile,
} from './services/supabaseSync';
import { BackupView } from './components/BackupView';
import { BalancesView } from './components/BalancesView';
import { BottomNav, type AppTab } from './components/BottomNav';
import { ModalSheet } from './components/ModalSheet';
import { OutingDetailView } from './components/OutingDetailView';
import { OutingsListView } from './components/OutingsListView';
import { SquadView } from './components/SquadView';
import { SyncView } from './components/SyncView';
import { Toast } from './components/Toast';
import { WelcomeModal } from './components/WelcomeModal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function copyToClipboardFallback(text: string): boolean {
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.top = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return ok;
  } catch {
    return false;
  }
}

export function App() {
  const [state, setState] = useState<PlateSplitState>(() => {
    const saved = loadStateFromStorage();
    return saved ?? createSampleState();
  });

  const [activeTab, setActiveTab] = useState<AppTab>('outings');
  const [selectedOutingId, setSelectedOutingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const theme = useTheme();

  // Share-link (#share=...) and full squad snapshot (#squad=...) import preview state
  const [incomingShare, setIncomingShare] = useState<SharedOutingPayload | null>(null);
  const [incomingSquad, setIncomingSquad] = useState<{ friends: Friend[]; outings: Outing[] } | null>(null);

  // First-open Splitwise-style Name + Phone onboarding
  const [localIdentity, setLocalIdentity] = useState<LocalUserIdentity | null>(() => getSavedLocalIdentity());
  const [welcomeOpen, setWelcomeOpen] = useState<boolean>(() => !getSavedLocalIdentity());
  const [welcomeBusy, setWelcomeBusy] = useState(false);
  const [anonymousDisabledHint, setAnonymousDisabledHint] = useState(false);

  // Supabase auth, profile matching & live sync room state
  const [supabaseConfigTick, setSupabaseConfigTick] = useState(0);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [myRooms, setMyRooms] = useState<SyncRoomInfo[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingRoomInvite[]>([]);
  const [pendingRoomPreview, setPendingRoomPreview] = useState<RoomPreview | null>(null);
  const [activeRoom, setActiveRoom] = useState<SyncRoomInfo | null>(() => getSavedActiveRoom());
  const [pendingInviteCode, setPendingInviteCode] = useState('');
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'live' | 'error'>('idle');
  const isApplyingRemoteRef = useRef(false);
  const pushTimerRef = useRef<number | null>(null);

  const defaultCurrency: CurrencyCode = state.defaultCurrency ?? 'INR';

  useEffect(() => {
    saveStateToStorage(state);
  }, [state]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    };
  }, []);

  // Detect ?room=CODE invite query parameter on load & fetch public preview
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    if (code && code.trim()) {
      const normalized = code.trim().toUpperCase();
      setPendingInviteCode(normalized);
      setActiveTab('sync');
      void previewRoomByCode(normalized).then((preview) => {
        if (preview) setPendingRoomPreview(preview);
      });
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
    }
  }, []);

  // Detect #share=... or #squad=... clickable links on mount & hashchange
  useEffect(() => {
    const checkHash = async () => {
      const squadResult = await parseSquadSnapshotHash(window.location.hash);
      if (squadResult) {
        if (!squadResult.ok) {
          notify(squadResult.error);
          window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
          return;
        }
        setIncomingSquad({ friends: squadResult.friends, outings: squadResult.outings });
        return;
      }
      const result = await parseShareHash(window.location.hash);
      if (!result) return;
      if (!result.ok) {
        notify(result.error);
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        return;
      }
      setIncomingShare(result.payload);
    };
    void checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, [notify]);

  // Monitor Supabase auth session when configured
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setAuthUser(null);
      return undefined;
    }
    let active = true;
    void client.auth.getUser().then(({ data }) => {
      if (active) setAuthUser(data.user ?? null);
    });
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      if (active) setAuthUser(session?.user ?? null);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [supabaseConfigTick]);

  const refreshAccountData = useCallback(async () => {
    if (!authUser) {
      setProfile(null);
      setMyRooms([]);
      setPendingInvites([]);
      return;
    }
    const [prof, rooms, invites] = await Promise.all([
      getMyProfile(),
      getMyRooms(),
      getMyPendingInvites(),
    ]);
    setProfile(prof);
    setMyRooms(rooms);
    setPendingInvites(invites);
    if (!activeRoom && !pendingInviteCode && rooms.length > 0) {
      saveActiveRoom(rooms[0]);
      setActiveRoom(rooms[0]);
    }
  }, [authUser, activeRoom, pendingInviteCode]);

  useEffect(() => {
    void refreshAccountData();
  }, [authUser, supabaseConfigTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyRemoteState = useCallback((remote: PlateSplitState) => {
    isApplyingRemoteRef.current = true;
    setState({ ...remote, isSampleData: false });
    window.setTimeout(() => {
      isApplyingRemoteRef.current = false;
    }, 300);
  }, []);

  /**
   * Instant Splitwise-style onboarding:
   * 1. Save "You" locally with Name + Phone + Diet
   * 2. Start zero-email Supabase anonymous session (real JWT, zero localhost redirect!)
   * 3. Upsert profile with normalized 10-digit phone number
   * 4. Auto-join ?room=CODE if opened via invite link, OR check phone matches, OR auto-create live room
   */
  const handleInstantPhoneConnect = useCallback(
    async (data: { name: string; phone: string; dietaryTag: DietaryTag }) => {
      setWelcomeBusy(true);
      const nextIdentity: LocalUserIdentity = {
        name: data.name,
        phone: data.phone,
        dietaryTag: data.dietaryTag,
        dismissed: true,
      };
      saveLocalIdentity(nextIdentity);
      setLocalIdentity(nextIdentity);

      // Update or add "You" locally (replacing sample state cleanly if untouched)
      let nextStateSnapshot: PlateSplitState = state;
      setState((prev) => {
        const meObj: Friend = {
          id: prev.friends.find((f) => f.isMe)?.id ?? 'f_me',
          name: data.name,
          dietaryTag: data.dietaryTag,
          isPayer: true,
          isMe: true,
          ...(data.phone ? { phone: data.phone } : {}),
        };
        const updated: PlateSplitState = prev.isSampleData
          ? { version: 1, friends: [meObj], outings: [], isSampleData: false, defaultCurrency: prev.defaultCurrency }
          : prev.friends.some((f) => f.isMe)
            ? {
                ...prev,
                isSampleData: false,
                friends: prev.friends.map((f) => (f.isMe ? { ...f, ...meObj } : f)),
              }
            : { ...prev, isSampleData: false, friends: [meObj, ...prev.friends] };
        nextStateSnapshot = updated;
        return updated;
      });

      if (!isSupabaseConfigured()) {
        setWelcomeOpen(false);
        setWelcomeBusy(false);
        notify(`Welcome, ${data.name}!`);
        return;
      }

      const authRes = await signInAnonymouslyForPhoneSync();
      if (!authRes.ok) {
        if (authRes.anonymousDisabled) setAnonymousDisabledHint(true);
        setWelcomeOpen(false);
        setWelcomeBusy(false);
        setActiveTab('sync');
        notify(
          authRes.anonymousDisabled
            ? 'Flip "Allow anonymous sign-ins" ON once in Supabase to finish phone sync!'
            : authRes.message,
        );
        return;
      }

      setAnonymousDisabledHint(false);
      setAuthUser(authRes.user);
      const profRes = await upsertMyProfile({
        displayName: data.name,
        phone: data.phone,
        dietaryTag: data.dietaryTag,
      });
      if (profRes.ok) setProfile(profRes.profile);

      // Priority 1: opened via ?room=CODE invite link
      if (pendingInviteCode) {
        const joinRes = await joinSyncRoomByCode(pendingInviteCode, data.name);
        if (joinRes.ok) {
          setActiveRoom(joinRes.room);
          setPendingInviteCode('');
          setPendingRoomPreview(null);
          if (joinRes.state) applyRemoteState(joinRes.state);
          await refreshAccountData();
          setWelcomeOpen(false);
          setWelcomeBusy(false);
          notify(`Joined "${joinRes.room.name}" — syncing live!`);
          return;
        }
      }

      // Priority 2: already belongs to a room
      const rooms = await getMyRooms();
      setMyRooms(rooms);
      if (rooms.length > 0) {
        saveActiveRoom(rooms[0]);
        setActiveRoom(rooms[0]);
        const remote = await pullRoomState(rooms[0].id);
        if (remote) applyRemoteState(remote);
        setWelcomeOpen(false);
        setWelcomeBusy(false);
        notify(`Synced "${rooms[0].name}"!`);
        return;
      }

      // Priority 3: pending invite matching their phone number!
      const invites = await getMyPendingInvites();
      setPendingInvites(invites);
      if (invites.length > 0) {
        setWelcomeOpen(false);
        setWelcomeBusy(false);
        notify(`Found ${invites.length} squad invite${invites.length === 1 ? '' : 's'} matching your phone!`);
        return;
      }

      // Priority 4: auto-create their live cloud room so adding friends immediately syncs
      const roomRes = await createSyncRoom(`${data.name}'s Squad`, data.name, nextStateSnapshot);
      if (roomRes.ok) {
        setActiveRoom(roomRes.room);
        await Promise.all(
          nextStateSnapshot.friends
            .filter((f) => !f.isMe && (f.phone || f.email))
            .map((f) => saveRoomInviteForFriend(roomRes.room.id, f)),
        );
        await refreshAccountData();
        notify(`Welcome, ${data.name}! Live sync is ON.`);
      } else {
        notify(`Welcome, ${data.name}!`);
      }
      setWelcomeOpen(false);
      setWelcomeBusy(false);
    },
    [state, pendingInviteCode, applyRemoteState, refreshAccountData, notify],
  );

  // Subscribe to active room live updates
  useEffect(() => {
    if (!activeRoom || !authUser) {
      setSyncStatus('idle');
      return undefined;
    }
    let cancelled = false;
    setSyncStatus('syncing');

    void pullRoomState(activeRoom.id).then((remote) => {
      if (cancelled) return;
      if (remote) applyRemoteState(remote);
      setSyncStatus('live');
    });

    const unsub = subscribeToRoomState(activeRoom.id, (remote) => {
      if (cancelled) return;
      applyRemoteState(remote);
      setSyncStatus('live');
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [activeRoom, authUser, applyRemoteState, supabaseConfigTick]);

  // Debounced push of local edits when connected to an active room
  useEffect(() => {
    if (!activeRoom || !authUser || isApplyingRemoteRef.current) return undefined;
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    pushTimerRef.current = window.setTimeout(() => {
      setSyncStatus('syncing');
      void pushRoomState(activeRoom.id, state).then((ok) => {
        setSyncStatus(ok ? 'live' : 'error');
      });
    }, 650);
    return () => {
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    };
  }, [state, activeRoom, authUser]);

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          notify(label);
          return;
        }
      } catch {
        // Fall through to legacy execCommand copy
      }
      if (copyToClipboardFallback(text)) {
        notify(label);
      } else {
        notify('Could not copy automatically — please use Preview');
      }
    },
    [notify],
  );

  const balances = useMemo(
    () => calculateCumulativeBalances(state.outings, state.friends),
    [state.outings, state.friends],
  );

  const activeOuting = useMemo(
    () => (selectedOutingId ? state.outings.find((o) => o.id === selectedOutingId) ?? null : null),
    [selectedOutingId, state.outings],
  );

  const handleSelectTab = (tab: AppTab) => {
    setActiveTab(tab);
    if (tab !== 'outings') {
      setSelectedOutingId(null);
    }
  };

  const handleSaveFriend = (friend: Friend) => {
    setState((prev) => {
      const exists = prev.friends.some((f) => f.id === friend.id);
      if (exists) {
        return {
          ...prev,
          isSampleData: false,
          friends: prev.friends.map((f) => (f.id === friend.id ? friend : f)),
        };
      }
      // If user starts from an empty squad and adds their first friend, auto-include "You".
      if (prev.friends.length === 0 && !friend.isMe) {
        return {
          ...prev,
          isSampleData: false,
          friends: [createMeFriend(authUser?.email), friend],
        };
      }
      return {
        ...prev,
        isSampleData: false,
        friends: [...prev.friends, friend],
      };
    });
    if (activeRoom && authUser && !friend.isMe && (friend.phone || friend.email)) {
      void saveRoomInviteForFriend(activeRoom.id, friend);
    }
  };

  const handleDeleteFriend = (friendId: string) => {
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      friends: prev.friends.filter((f) => f.id !== friendId),
    }));
  };

  const handleCreateOuting = (outing: Outing) => {
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      outings: [outing, ...prev.outings],
    }));
    setActiveTab('outings');
    setSelectedOutingId(outing.id);
    notify(`Created "${outing.title}"`);
  };

  const handleUpdateOuting = (outingId: string, updater: (prev: Outing) => Outing) => {
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      outings: prev.outings.map((o) => (o.id === outingId ? updater(o) : o)),
    }));
  };

  const handleDeleteOuting = (outingId: string) => {
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      outings: prev.outings.filter((o) => o.id !== outingId),
    }));
    setSelectedOutingId(null);
    notify('Outing deleted');
  };

  const handleTogglePaid = (outingId: string, transferKey: string) => {
    setState((prev) => ({
      ...prev,
      outings: prev.outings.map((o) => {
        if (o.id !== outingId) return o;
        const nextPaid = { ...o.paidTransferKeys };
        const nowPaid = !nextPaid[transferKey];
        if (nowPaid) nextPaid[transferKey] = true;
        else delete nextPaid[transferKey];
        return { ...o, paidTransferKeys: nextPaid };
      }),
    }));
  };

  const handleMarkPairSettled = (
    contributions: Array<{ outingId: string; transferKey: string }>,
  ) => {
    setState((prev) => {
      const updatesByOuting = new Map<string, string[]>();
      for (const c of contributions) {
        const list = updatesByOuting.get(c.outingId) ?? [];
        list.push(c.transferKey);
        updatesByOuting.set(c.outingId, list);
      }
      return {
        ...prev,
        outings: prev.outings.map((o) => {
          const keys = updatesByOuting.get(o.id);
          if (!keys) return o;
          const nextPaid = { ...o.paidTransferKeys };
          for (const key of keys) nextPaid[key] = true;
          return { ...o, paidTransferKeys: nextPaid };
        }),
      };
    });
    notify('Marked settled across outing(s)');
  };

  const handleAcceptIncomingShare = () => {
    if (!incomingShare) return;
    setState((prev) => {
      const friendIds = new Set(prev.friends.map((f) => f.id));
      const newFriends = incomingShare.friends.filter((f) => !friendIds.has(f.id));
      const existsOuting = prev.outings.some((o) => o.id === incomingShare.outing.id);
      return {
        ...prev,
        isSampleData: false,
        friends: [...prev.friends, ...newFriends],
        outings: existsOuting
          ? prev.outings.map((o) => (o.id === incomingShare.outing.id ? incomingShare.outing : o))
          : [incomingShare.outing, ...prev.outings],
      };
    });
    setActiveTab('outings');
    setSelectedOutingId(incomingShare.outing.id);
    setIncomingShare(null);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    notify(`Imported "${incomingShare.outing.title}"`);
  };

  const handleDismissIncomingShare = () => {
    setIncomingShare(null);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
      notify('PlateSplit installed!');
    }
  };

  const incomingPreviewCalc = useMemo(() => {
    if (!incomingShare) return null;
    const result = calculateCumulativeBalances([incomingShare.outing], incomingShare.friends);
    return result.outingCalculations[incomingShare.outing.id] ?? null;
  }, [incomingShare]);

  const headerTitle =
    activeTab === 'outings'
      ? activeOuting
        ? activeOuting.title
        : 'PlateSplit'
      : activeTab === 'balances'
        ? 'Balances'
        : activeTab === 'squad'
          ? 'Squad'
          : activeTab === 'sync'
            ? 'Live Sync'
            : 'Backup & App';

  return (
    <div className="min-h-dvh bg-[#F4F1EC] md:py-5">
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col bg-[#FAF8F5] md:min-h-[calc(100dvh-2.5rem)] md:rounded-[28px] md:border md:border-[#E6DFD5] md:shadow-[0_14px_48px_rgba(28,25,23,0.08)]">
        {/* Sticky top header */}
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[#E6DFD5] bg-[#FAF8F5]/95 px-4 pb-3 backdrop-blur-md safe-pt md:rounded-t-[28px]">
          {activeTab === 'outings' && activeOuting ? (
            <button
              type="button"
              onClick={() => setSelectedOutingId(null)}
              aria-label="Back to outings"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E6DFD5] bg-white text-stone-700 transition hover:bg-stone-50"
            >
              <ArrowLeft className="h-4.5 w-4.5" />
            </button>
          ) : (
            <img
              src="./icon.svg"
              alt=""
              className="h-8 w-8 shrink-0 rounded-lg shadow-xs"
            />
          )}

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-extrabold tracking-tight text-stone-900">
              {headerTitle}
            </h1>
            {activeTab === 'outings' && !activeOuting && (
              <p className="text-[11px] font-medium text-stone-500">
                Fair veg/non-veg, GST &amp; cab splits
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={theme.toggleDarkLight}
            aria-label={theme.isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme.isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E6DFD5] bg-white text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
          >
            {theme.isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        {/* Scrollable main content */}
        <main className="flex-1 px-4 pb-24 pt-4 md:pb-6">
          {pendingInvites.length > 0 && activeTab !== 'sync' && (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-amber-950">
                  Invite: {pendingInvites[0].roomName}
                </p>
                <p className="truncate text-[11px] text-amber-800">
                  From {pendingInvites[0].inviterName} (matched your {pendingInvites[0].matchedBy})
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const inv = pendingInvites[0];
                  void acceptRoomInvite(inv.inviteId, profile?.displayName ?? '').then((res) => {
                    if (res.ok) {
                      setActiveRoom(res.room);
                      if (res.state) applyRemoteState(res.state);
                      void refreshAccountData();
                      notify(`Joined & syncing "${res.room.name}"!`);
                    } else {
                      notify(res.error);
                    }
                  });
                }}
                className="shrink-0 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-bold text-white"
              >
                Join &amp; Sync
              </button>
            </div>
          )}

          {activeTab === 'outings' && !activeOuting && (
            <OutingsListView
              friends={state.friends}
              outings={state.outings}
              balances={balances}
              defaultCurrency={defaultCurrency}
              isSampleData={Boolean(state.isSampleData)}
              onSelectOuting={(id) => setSelectedOutingId(id)}
              onCreateOuting={handleCreateOuting}
              onClearSample={() => {
                setState(createEmptyState(createMeFriend(authUser?.email)));
                notify('Cleared sample data — you are added to your new squad!');
              }}
              onGoToSquad={() => handleSelectTab('squad')}
            />
          )}

          {activeTab === 'outings' && activeOuting && (
            <OutingDetailView
              outing={activeOuting}
              friends={state.friends}
              calc={balances.outingCalculations[activeOuting.id]}
              activeRoomId={activeRoom && authUser ? activeRoom.id : null}
              onUpdateOuting={(updater) => handleUpdateOuting(activeOuting.id, updater)}
              onDeleteOuting={() => handleDeleteOuting(activeOuting.id)}
              onTogglePaid={(key) => handleTogglePaid(activeOuting.id, key)}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}

          {activeTab === 'balances' && (
            <BalancesView
              friends={state.friends}
              outings={state.outings}
              defaultCurrency={defaultCurrency}
              balances={balances}
              onMarkPairSettled={handleMarkPairSettled}
              onOpenOuting={(id) => {
                setActiveTab('outings');
                setSelectedOutingId(id);
              }}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}

          {activeTab === 'squad' && (
            <SquadView
              friends={state.friends}
              outings={state.outings}
              activeRoomId={activeRoom && authUser ? activeRoom.id : null}
              activeRoomCode={activeRoom && authUser ? activeRoom.inviteCode : null}
              inviteUrl={
                activeRoom && authUser
                  ? buildRoomInviteUrl(activeRoom.inviteCode)
                  : `${window.location.origin}${window.location.pathname}`
              }
              currentUserEmail={authUser?.email}
              isSampleData={Boolean(state.isSampleData)}
              onGoToSync={() => handleSelectTab('sync')}
              onSaveFriend={handleSaveFriend}
              onDeleteFriend={handleDeleteFriend}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}

          {activeTab === 'sync' && (
            <SyncView
              state={state}
              user={authUser}
              profile={profile}
              myRooms={myRooms}
              pendingInvites={pendingInvites}
              pendingRoomPreview={pendingRoomPreview}
              activeRoom={activeRoom}
              pendingInviteCode={pendingInviteCode}
              syncStatus={syncStatus}
              onUserChange={setAuthUser}
              onProfileChange={setProfile}
              onActiveRoomChange={setActiveRoom}
              onInstantPhoneConnect={handleInstantPhoneConnect}
              anonymousDisabledHint={anonymousDisabledHint}
              onRefreshAccountData={refreshAccountData}
              onClearPendingInviteCode={() => {
                setPendingInviteCode('');
                setPendingRoomPreview(null);
              }}
              onApplyRemoteState={applyRemoteState}
              onCopyText={copyText}
              onNotify={notify}
              onConfigChanged={() => setSupabaseConfigTick((t) => t + 1)}
            />
          )}

          {activeTab === 'backup' && (
            <BackupView
              state={state}
              themeMode={theme.mode}
              onChangeThemeMode={theme.setMode}
              onChangeDefaultCurrency={(nextCurrency) =>
                setState((prev) => ({ ...prev, defaultCurrency: nextCurrency }))
              }
              canInstallPwa={Boolean(installPrompt)}
              onInstallPwa={handleInstallPwa}
              onImportState={(next) => {
                setState(next);
                setSelectedOutingId(null);
              }}
              onLoadSample={() => {
                setState(createSampleState());
                setSelectedOutingId(null);
              }}
              onClearAll={() => {
                setState(createEmptyState(createMeFriend(authUser?.email)));
                setSelectedOutingId(null);
              }}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}
        </main>

        <BottomNav
          activeTab={activeTab}
          onSelect={handleSelectTab}
          unpaidCount={balances.netPairs.length}
          isRoomLive={Boolean(activeRoom && authUser && syncStatus === 'live')}
        />
      </div>

      {/* Incoming one-way #share= outing modal */}
      <ModalSheet
        open={incomingShare !== null}
        onClose={handleDismissIncomingShare}
        title="Shared Outing Received"
        subtitle="Preview this shared bill before importing it to your device."
      >
        {incomingShare && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#E6DFD5] bg-stone-50 p-3.5 text-sm">
              <p className="font-bold text-stone-900">{incomingShare.outing.title}</p>
              <p className="mt-0.5 text-xs text-stone-500">
                {incomingShare.outing.date} · {incomingShare.friends.length} friends ·{' '}
                {incomingShare.outing.foodItems.length} food item(s)
              </p>
              {incomingPreviewCalc && (
                <p className="mt-2 text-lg font-extrabold tabular-nums text-teal-900">
                  {formatMoney(
                    incomingPreviewCalc.grandTotalPaise,
                    incomingShare.outing.currency ?? 'INR',
                  )}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleDismissIncomingShare}
                className="min-h-[46px] rounded-xl border border-[#DFD7CC] bg-white px-4 text-sm font-semibold text-stone-700"
              >
                Ignore
              </button>
              <button
                type="button"
                onClick={handleAcceptIncomingShare}
                className="min-h-[46px] flex-1 rounded-xl bg-teal-700 text-sm font-bold text-white hover:bg-teal-800"
              >
                Import to My PlateSplit
              </button>
            </div>
          </div>
        )}
      </ModalSheet>

      {/* Incoming #squad= full squad snapshot modal */}
      <ModalSheet
        open={incomingSquad !== null}
        onClose={() => {
          setIncomingSquad(null);
          window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        }}
        title="Squad Snapshot Received"
        subtitle="Preview this shared squad & bills before loading it onto your device."
      >
        {incomingSquad && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#E6DFD5] bg-stone-50 p-3.5 text-sm">
              <p className="font-bold text-stone-900">
                {incomingSquad.friends.length} friends · {incomingSquad.outings.length} outing(s)
              </p>
              <p className="mt-1 text-xs text-stone-500">
                {incomingSquad.friends.map((f) => f.name).join(', ')}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setIncomingSquad(null);
                  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
                }}
                className="min-h-[46px] rounded-xl border border-[#DFD7CC] bg-white px-4 text-sm font-semibold text-stone-700"
              >
                Ignore
              </button>
              <button
                type="button"
                onClick={() => {
                  setState({
                    version: 1,
                    friends: incomingSquad.friends,
                    outings: incomingSquad.outings,
                    isSampleData: false,
                  });
                  setSelectedOutingId(null);
                  setActiveTab('outings');
                  setIncomingSquad(null);
                  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
                  notify('Loaded shared squad & bills!');
                }}
                className="min-h-[46px] flex-1 rounded-xl bg-teal-700 text-sm font-bold text-white hover:bg-teal-800"
              >
                Load Squad &amp; Bills
              </button>
            </div>
          </div>
        )}
      </ModalSheet>

      <WelcomeModal
        open={welcomeOpen && !incomingShare && !incomingSquad}
        initialName={localIdentity?.name ?? ''}
        initialPhone={localIdentity?.phone ?? ''}
        initialDiet={localIdentity?.dietaryTag ?? 'veg'}
        busy={welcomeBusy}
        inviteRoomName={pendingRoomPreview?.name ?? null}
        onComplete={(data) => void handleInstantPhoneConnect(data)}
        onSkip={() => {
          const skipped: LocalUserIdentity = {
            name: localIdentity?.name ?? '',
            phone: localIdentity?.phone ?? '',
            dietaryTag: localIdentity?.dietaryTag ?? 'veg',
            dismissed: true,
          };
          saveLocalIdentity(skipped);
          setLocalIdentity(skipped);
          setWelcomeOpen(false);
        }}
      />

      <Toast message={toast} />
    </div>
  );
}

export default App;
