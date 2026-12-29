import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Moon, Sun } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { calculateCumulativeBalances } from './domain/balances';
import { formatMoney, type CurrencyCode } from './domain/currency';
import {
  calculatePersonalFriendBalances,
  type RoomSnapshotInput,
} from './domain/friendsLedger';
import { createId } from './domain/id';
import {
  mergeDuplicateFriendInState,
  mergeRoomMembersIntoFriends,
  type ConnectedRoomMember,
} from './domain/roomSync';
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
  createSyncRoom,
  deleteSyncRoom,
  getMyPendingInvites,
  getMyProfile,
  getMyRooms,
  getRoomMembers,
  getRoomSnapshotsForMyRooms,
  getSavedActiveRoom,
  getSupabaseClient,
  isGoogleProviderEnabled,
  joinSyncRoomByCode,
  leaveSyncRoom,
  previewRoomByCode,
  pullRoomState,
  pushRoomState,
  saveActiveRoom,
  saveRoomInviteForFriend,
  signInWithGoogleOAuth,
  subscribeToRoomState,
  upsertMyProfile,
  type PendingRoomInvite,
  type RoomCardSummary,
  type RoomPreview,
  type SyncRoomInfo,
  type UserProfile,
} from './services/supabaseSync';
import { BackupView } from './components/BackupView';
import { BottomNav, type AppTab } from './components/BottomNav';
import { DietDot } from './components/DietBadge';
import { FriendsView } from './components/FriendsView';
import { GroupDetailView, type GroupSubTab } from './components/GroupDetailView';
import { GroupsView } from './components/GroupsView';
import { ModalSheet } from './components/ModalSheet';
import { OutingDetailView } from './components/OutingDetailView';
import { SyncView } from './components/SyncView';
import { Toast } from './components/Toast';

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

  const [activeTab, setActiveTab] = useState<AppTab>('groups');
  const [insideGroup, setInsideGroup] = useState(false);
  const [groupSubTab, setGroupSubTab] = useState<GroupSubTab>('outings');
  const [selectedOutingId, setSelectedOutingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const theme = useTheme();

  // Share-link (#share=...) and full squad snapshot (#squad=...) import preview state
  const [incomingShare, setIncomingShare] = useState<SharedOutingPayload | null>(null);
  const [incomingSquad, setIncomingSquad] = useState<{ friends: Friend[]; outings: Outing[] } | null>(null);

  // Supabase auth, profile matching & live sync room state
  const [supabaseConfigTick] = useState(0);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [myRooms, setMyRooms] = useState<SyncRoomInfo[]>([]);
  const [roomSummaries, setRoomSummaries] = useState<Record<string, RoomCardSummary>>({});
  const [roomSnapshots, setRoomSnapshots] = useState<RoomSnapshotInput[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingRoomInvite[]>([]);
  const [pendingRoomPreview, setPendingRoomPreview] = useState<RoomPreview | null>(null);
  const [activeRoom, setActiveRoom] = useState<SyncRoomInfo | null>(() => getSavedActiveRoom());
  const [roomMembers, setRoomMembers] = useState<ConnectedRoomMember[]>([]);
  const [pendingInviteCode, setPendingInviteCode] = useState('');
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'live' | 'error'>('idle');
  const [showGooglePrompt, setShowGooglePrompt] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);
  const [profileSetupOpen, setProfileSetupOpen] = useState(false);
  const [profileSetupName, setProfileSetupName] = useState('');
  const [profileSetupDiet, setProfileSetupDiet] = useState<DietaryTag | null>(null);
  const [profileSetupUpi, setProfileSetupUpi] = useState('');
  const [profileSetupBusy, setProfileSetupBusy] = useState(false);
  const isApplyingRemoteRef = useRef(false);
  const hydratedRoomIdRef = useRef<string | null>(null);
  const latestMembersRef = useRef<ConnectedRoomMember[]>([]);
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

  // Check Google provider availability & offer 1-tap login on first open.
  useEffect(() => {
    if (authUser) {
      setShowGooglePrompt(false);
      return undefined;
    }
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem('platesplit_google_prompt_dismissed') === '1';
    } catch {
      dismissed = false;
    }
    let active = true;
    void isGoogleProviderEnabled().then((enabled) => {
      if (!active) return;
      setGoogleEnabled(enabled);
      if (enabled && !dismissed) setShowGooglePrompt(true);
    });
    return () => {
      active = false;
    };
  }, [authUser]);

  // Monitor Supabase auth session & sync Google profile + auto-join pending ?room=CODE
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

  // When a Google/email user signs in, auto-fill "You" & auto-join any pending ?room=CODE link
  useEffect(() => {
    if (!authUser) return;
    const metaName =
      typeof authUser.user_metadata?.full_name === 'string'
        ? authUser.user_metadata.full_name
        : typeof authUser.user_metadata?.name === 'string'
          ? authUser.user_metadata.name
          : '';
    const displayName = metaName.trim() || authUser.email?.split('@')[0] || 'You';

    setState((prev) => {
      const existingMe = prev.friends.find((f) => f.isMe);
      if (existingMe) {
        if (existingMe.email === authUser.email && existingMe.name !== 'You') return prev;
        return {
          ...prev,
          friends: prev.friends.map((f) =>
            f.isMe
              ? {
                  ...f,
                  name: f.name === 'You' ? displayName : f.name,
                  ...(authUser.email ? { email: authUser.email } : {}),
                }
              : f,
          ),
        };
      }
      return prev;
    });

    // Load existing profile without overwriting saved diet/UPI; only create on first sign-in.
    void getMyProfile().then((existing) => {
      if (existing) {
        setProfile(existing);
        setProfileSetupName(existing.displayName || displayName);
        setProfileSetupUpi(existing.upiId ?? '');
      } else {
        void upsertMyProfile({ displayName }).then((res) => {
          if (res.ok) setProfile(res.profile);
        });
      }
    });

    // Ask newly signed-in users (or existing users who never picked) for Veg vs Non-Veg once.
    try {
      const confirmed = window.localStorage.getItem(`platesplit_diet_confirmed_${authUser.id}`) === '1';
      if (!confirmed) {
        setProfileSetupName(displayName);
        setProfileSetupDiet(null);
        setProfileSetupUpi('');
        setProfileSetupOpen(true);
      }
    } catch {
      // ignore
    }

    if (pendingInviteCode) {
      void joinSyncRoomByCode(pendingInviteCode, displayName).then((res) => {
        if (res.ok) {
          hydratedRoomIdRef.current = null;
          if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
          setActiveRoom(res.room);
          setPendingInviteCode('');
          setPendingRoomPreview(null);
          setActiveTab('groups');
          setInsideGroup(true);
          setGroupSubTab('outings');
          setSelectedOutingId(null);
          if (res.state) {
            isApplyingRemoteRef.current = true;
            setState({ ...res.state, isSampleData: false });
            window.setTimeout(() => {
              isApplyingRemoteRef.current = false;
            }, 300);
          }
          void getMyRooms().then((rooms) => {
            setMyRooms(rooms);
            void getRoomSnapshotsForMyRooms(rooms).then(({ summaries, snapshots }) => {
              setRoomSummaries(summaries);
              setRoomSnapshots(snapshots);
            });
          });
          notify(`Joined "${res.room.name}" — live sync ON!`);
        }
      });
    }
  }, [authUser, pendingInviteCode, notify]);

  const refreshAccountData = useCallback(async () => {
    if (!authUser) {
      setProfile(null);
      setMyRooms([]);
      setRoomSummaries({});
      setRoomSnapshots([]);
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
    if (rooms.length > 0) {
      void getRoomSnapshotsForMyRooms(rooms).then(({ summaries, snapshots }) => {
        setRoomSummaries(summaries);
        setRoomSnapshots(snapshots);
      });
    } else {
      setRoomSummaries({});
      setRoomSnapshots([]);
    }
    if (!activeRoom && !pendingInviteCode && rooms.length > 0) {
      saveActiveRoom(rooms[0]);
      setActiveRoom(rooms[0]);
    }
  }, [authUser, activeRoom, pendingInviteCode]);

  useEffect(() => {
    void refreshAccountData();
  }, [authUser, supabaseConfigTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyRemoteState = useCallback(
    (remote: PlateSplitState, membersOverride?: ConnectedRoomMember[]) => {
      isApplyingRemoteRef.current = true;
      const members = membersOverride ?? latestMembersRef.current;
      const nextFriends =
        authUser && members.length > 0
          ? mergeRoomMembersIntoFriends(remote.friends, members, authUser.id).friends
          : remote.friends;
      setState({ ...remote, friends: nextFriends, isSampleData: false });
      window.setTimeout(() => {
        isApplyingRemoteRef.current = false;
      }, 350);
    },
    [authUser],
  );

  // Subscribe to active room live updates (BOTH room_state AND room_members!)
  useEffect(() => {
    if (!activeRoom || !authUser) {
      hydratedRoomIdRef.current = null;
      latestMembersRef.current = [];
      setRoomMembers([]);
      setSyncStatus('idle');
      return undefined;
    }
    let cancelled = false;
    // Block debounced push until initial pull + members merge finishes for THIS room.
    hydratedRoomIdRef.current = null;
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    setSyncStatus('syncing');

    const syncMembers = async (announceNew: boolean) => {
      const prevIds = new Set(latestMembersRef.current.map((m) => m.userId));
      const members = await getRoomMembers(activeRoom.id);
      if (cancelled) return members;
      latestMembersRef.current = members;
      setRoomMembers(members);

      if (announceNew && prevIds.size > 0) {
        const newcomers = members.filter((m) => !prevIds.has(m.userId) && m.userId !== authUser.id);
        if (newcomers.length > 0) {
          notify(`${newcomers.map((m) => m.displayName).join(', ')} joined your group!`);
        }
      }

      isApplyingRemoteRef.current = true;
      setState((prev) => {
        const merged = mergeRoomMembersIntoFriends(prev.friends, members, authUser.id);
        if (!merged.changed) return prev;
        return { ...prev, isSampleData: false, friends: merged.friends };
      });
      window.setTimeout(() => {
        isApplyingRemoteRef.current = false;
      }, 350);
      return members;
    };

    void Promise.all([pullRoomState(activeRoom.id), getRoomMembers(activeRoom.id)]).then(
      ([remote, members]) => {
        if (cancelled) return;
        latestMembersRef.current = members;
        setRoomMembers(members);

        isApplyingRemoteRef.current = true;
        if (remote) {
          const merged = mergeRoomMembersIntoFriends(remote.friends, members, authUser.id);
          setState({ ...remote, friends: merged.friends, isSampleData: false });
          if (merged.changed) {
            void pushRoomState(activeRoom.id, { ...remote, friends: merged.friends, isSampleData: false });
          }
        } else {
          setState((prev) => {
            const merged = mergeRoomMembersIntoFriends(prev.friends, members, authUser.id);
            return { ...prev, friends: merged.friends, isSampleData: false };
          });
        }
        window.setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 400);

        hydratedRoomIdRef.current = activeRoom.id;
        setSyncStatus('live');
      },
    );

    const unsub = subscribeToRoomState(
      activeRoom.id,
      (remote, updatedBy) => {
        if (cancelled) return;
        // Ignore echoes of our own writes so local rapid edits never jitter
        if (updatedBy && updatedBy === authUser.id) {
          setSyncStatus('live');
          return;
        }
        applyRemoteState(remote);
        setSyncStatus('live');
      },
      () => {
        if (cancelled) return;
        void syncMembers(true);
      },
    );

    return () => {
      cancelled = true;
      hydratedRoomIdRef.current = null;
      unsub();
    };
  }, [activeRoom, authUser, applyRemoteState, supabaseConfigTick, notify]);

  // Debounced push of local edits when connected & hydrated for the active room
  useEffect(() => {
    if (
      !activeRoom ||
      !authUser ||
      isApplyingRemoteRef.current ||
      hydratedRoomIdRef.current !== activeRoom.id
    ) {
      return undefined;
    }
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    pushTimerRef.current = window.setTimeout(() => {
      if (hydratedRoomIdRef.current !== activeRoom.id) return;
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
    setSelectedOutingId(null);
    if (tab === 'groups') {
      setInsideGroup(false);
    }
    if ((tab === 'groups' || tab === 'friends') && authUser && myRooms.length > 0) {
      void getRoomSnapshotsForMyRooms(myRooms).then(({ summaries, snapshots }) => {
        setRoomSummaries(summaries);
        setRoomSnapshots(snapshots);
      });
    }
  };

  const getCurrentDisplayName = () => {
    if (profile?.displayName?.trim()) return profile.displayName.trim();
    const metaName =
      typeof authUser?.user_metadata?.full_name === 'string'
        ? authUser.user_metadata.full_name
        : typeof authUser?.user_metadata?.name === 'string'
          ? authUser.user_metadata.name
          : '';
    return metaName.trim() || authUser?.email?.split('@')[0] || 'You';
  };

  const switchRoomSafely = (room: SyncRoomInfo) => {
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    hydratedRoomIdRef.current = null;
    saveActiveRoom(room);
    setActiveRoom(room);
    setSelectedOutingId(null);
  };

  const handleOpenRoom = (room: SyncRoomInfo) => {
    switchRoomSafely(room);
    setGroupSubTab('outings');
    setInsideGroup(true);
    setActiveTab('groups');
  };

  const handleCreateGroupFromHome = async (name: string, includeCurrentLocalData: boolean) => {
    if (!authUser) return;
    setGroupBusy(true);
    try {
      const displayName = getCurrentDisplayName();
      if (!profile) {
        const pRes = await upsertMyProfile({
          displayName,
          dietaryTag: state.friends.find((f) => f.isMe)?.dietaryTag ?? 'veg',
        });
        if (pRes.ok) setProfile(pRes.profile);
      }
      const me: Friend = {
        id: `u_${authUser.id}`,
        userId: authUser.id,
        name: displayName,
        dietaryTag: state.friends.find((f) => f.isMe)?.dietaryTag ?? 'veg',
        isPayer: true,
        isMe: true,
        ...(authUser.email ? { email: authUser.email } : {}),
      };
      const initialState = includeCurrentLocalData
        ? { ...state, isSampleData: false }
        : createEmptyState(me);

      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      hydratedRoomIdRef.current = null;

      const res = await createSyncRoom(name, displayName, initialState);
      if (!res.ok) {
        notify(res.error);
        return;
      }

      isApplyingRemoteRef.current = true;
      setState(initialState);
      window.setTimeout(() => {
        isApplyingRemoteRef.current = false;
      }, 350);

      setActiveRoom(res.room);
      setSelectedOutingId(null);
      setInsideGroup(true);
      setGroupSubTab(includeCurrentLocalData && initialState.outings.length > 0 ? 'outings' : 'members');
      setActiveTab('groups');
      await refreshAccountData();
      notify(`Created group "${res.room.name}"`);
    } finally {
      setGroupBusy(false);
    }
  };

  const handleJoinGroupByCode = async (code: string): Promise<boolean> => {
    if (!authUser) return false;
    setGroupBusy(true);
    try {
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      hydratedRoomIdRef.current = null;
      const res = await joinSyncRoomByCode(code, getCurrentDisplayName());
      if (!res.ok) {
        notify(res.error);
        return false;
      }
      setActiveRoom(res.room);
      setSelectedOutingId(null);
      setInsideGroup(true);
      setGroupSubTab('outings');
      setActiveTab('groups');
      if (res.state) applyRemoteState(res.state);
      await refreshAccountData();
      notify(`Joined "${res.room.name}"!`);
      return true;
    } finally {
      setGroupBusy(false);
    }
  };

  const handleAcceptPendingInvite = async (inv: PendingRoomInvite) => {
    if (!authUser) return;
    setGroupBusy(true);
    try {
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      hydratedRoomIdRef.current = null;
      const res = await acceptRoomInvite(inv.inviteId, getCurrentDisplayName());
      if (!res.ok) {
        notify(res.error);
        return;
      }
      setActiveRoom(res.room);
      setSelectedOutingId(null);
      setInsideGroup(true);
      setGroupSubTab('outings');
      setActiveTab('groups');
      if (res.state) applyRemoteState(res.state);
      await refreshAccountData();
      notify(`Joined "${res.room.name}"!`);
    } finally {
      setGroupBusy(false);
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
    if (activeRoom && authUser && !friend.isMe && friend.email) {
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

  const handleMergeFriends = (sourceId: string, targetId: string) => {
    setState((prev) => mergeDuplicateFriendInState(prev, sourceId, targetId));
  };

  const handleCreateOuting = (outing: Outing) => {
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      outings: [outing, ...prev.outings],
    }));
    setActiveTab('groups');
    setInsideGroup(true);
    setGroupSubTab('outings');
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
    setActiveTab('groups');
    setInsideGroup(true);
    setGroupSubTab('outings');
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

  const currentGroupDisplayName =
    activeRoom && authUser
      ? activeRoom.name
      : state.isSampleData
        ? 'Sample Squad'
        : 'My Group';

  const handleDeleteGroup = async (room: SyncRoomInfo) => {
    setGroupBusy(true);
    try {
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      if (activeRoom?.id === room.id) hydratedRoomIdRef.current = null;
      const res = await deleteSyncRoom(room.id);
      if (!res.ok) {
        notify(res.error ?? 'Could not delete group.');
        return;
      }
      setMyRooms((prev) => prev.filter((r) => r.id !== room.id));
      setRoomSnapshots((prev) => prev.filter((s) => s.roomId !== room.id));
      setRoomSummaries((prev) => {
        const next = { ...prev };
        delete next[room.id];
        return next;
      });
      if (activeRoom?.id === room.id) {
        setActiveRoom(null);
        setSelectedOutingId(null);
        setInsideGroup(false);
        setActiveTab('groups');
        isApplyingRemoteRef.current = true;
        setState(createEmptyState(createMeFriend(authUser?.email)));
        window.setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 350);
      }
      notify(`Deleted "${room.name}"`);
    } finally {
      setGroupBusy(false);
    }
  };

  const handleLeaveGroup = async (room: SyncRoomInfo) => {
    setGroupBusy(true);
    try {
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      if (activeRoom?.id === room.id) hydratedRoomIdRef.current = null;
      const res = await leaveSyncRoom(room.id);
      if (!res.ok) {
        notify(res.error ?? 'Could not leave group.');
        return;
      }
      setMyRooms((prev) => prev.filter((r) => r.id !== room.id));
      setRoomSnapshots((prev) => prev.filter((s) => s.roomId !== room.id));
      setRoomSummaries((prev) => {
        const next = { ...prev };
        delete next[room.id];
        return next;
      });
      if (activeRoom?.id === room.id) {
        setActiveRoom(null);
        setSelectedOutingId(null);
        setInsideGroup(false);
        setActiveTab('groups');
        isApplyingRemoteRef.current = true;
        setState(createEmptyState(createMeFriend(authUser?.email)));
        window.setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 350);
      }
      notify(`Left "${room.name}"`);
    } finally {
      setGroupBusy(false);
    }
  };

  const handleClearAllGroups = async () => {
    setGroupBusy(true);
    try {
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      hydratedRoomIdRef.current = null;

      if (authUser && myRooms.length > 0) {
        const results = await Promise.all(
          myRooms.map((r) => (r.isOwner ? deleteSyncRoom(r.id) : leaveSyncRoom(r.id))),
        );
        const failed = results.filter((res) => !res.ok).length;
        saveActiveRoom(null);
        setActiveRoom(null);
        setMyRooms([]);
        setRoomSummaries({});
        setRoomSnapshots([]);
        setSelectedOutingId(null);
        setInsideGroup(false);
        setActiveTab('groups');
        isApplyingRemoteRef.current = true;
        setState(createEmptyState(createMeFriend(authUser.email)));
        window.setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 350);
        if (failed > 0) {
          await refreshAccountData();
          notify(`Cleared most groups (${failed} could not be removed)`);
        } else {
          notify('All groups & data cleared');
        }
        return;
      }

      saveActiveRoom(null);
      setActiveRoom(null);
      setSelectedOutingId(null);
      setInsideGroup(false);
      setState(createEmptyState(createMeFriend(authUser?.email)));
      notify('All data cleared');
    } finally {
      setGroupBusy(false);
    }
  };

  const handleAddPersonalFriend = async (params: {
    name: string;
    dietaryTag: DietaryTag;
    isGuest: boolean;
    guestNote?: string;
    email?: string;
  }) => {
    const newFriend: Friend = {
      id: createId(params.isGuest ? 'g' : 'f'),
      name: params.name,
      dietaryTag: params.dietaryTag,
      isPayer: false,
      ...(params.isGuest ? { isGuest: true } : {}),
      ...(params.guestNote ? { guestNote: params.guestNote } : {}),
      ...(params.email ? { email: params.email } : {}),
    };

    if (!authUser) {
      handleSaveFriend(newFriend);
      notify(params.isGuest ? `Added guest "${params.name}"` : `Added ${params.name}`);
      return;
    }

    setGroupBusy(true);
    try {
      const displayName = getCurrentDisplayName();
      if (!profile) {
        const pRes = await upsertMyProfile({
          displayName,
          dietaryTag: state.friends.find((f) => f.isMe)?.dietaryTag ?? 'veg',
        });
        if (pRes.ok) setProfile(pRes.profile);
      }
      const me: Friend = {
        id: `u_${authUser.id}`,
        userId: authUser.id,
        name: displayName,
        dietaryTag: state.friends.find((f) => f.isMe)?.dietaryTag ?? 'veg',
        isPayer: true,
        isMe: true,
        ...(authUser.email ? { email: authUser.email } : {}),
      };
      const initialState: PlateSplitState = {
        version: 1,
        defaultCurrency,
        friends: [me, newFriend],
        outings: [],
        isSampleData: false,
      };
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      hydratedRoomIdRef.current = null;
      const res = await createSyncRoom(
        `${displayName} & ${params.name}`,
        displayName,
        initialState,
      );
      if (!res.ok) {
        notify(res.error);
        return;
      }
      if (params.email && !params.isGuest) {
        void saveRoomInviteForFriend(res.room.id, newFriend);
      }
      isApplyingRemoteRef.current = true;
      setState(initialState);
      window.setTimeout(() => {
        isApplyingRemoteRef.current = false;
      }, 350);
      setActiveRoom(res.room);
      setSelectedOutingId(null);
      setInsideGroup(true);
      setGroupSubTab('outings');
      setActiveTab('groups');
      await refreshAccountData();
      notify(
        params.isGuest
          ? `Added guest "${params.name}"`
          : `Added ${params.name}`,
      );
    } finally {
      setGroupBusy(false);
    }
  };

  const handleQuickAddGuestToOuting = (outingId: string, name: string, dietaryTag: DietaryTag) => {
    const guest: Friend = {
      id: createId('g'),
      name,
      dietaryTag,
      isPayer: false,
      isGuest: true,
      guestNote: 'Quick-added guest',
    };
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      friends: [...prev.friends, guest],
      outings: prev.outings.map((o) =>
        o.id === outingId && !o.attendeeIds.includes(guest.id)
          ? { ...o, attendeeIds: [...o.attendeeIds, guest.id] }
          : o,
      ),
    }));
    notify(`Added guest "${name}" to this outing`);
  };

  const personalFriendsLedger = useMemo(() => {
    if (!authUser) {
      return calculatePersonalFriendBalances(
        [
          {
            roomId: 'local',
            roomName: state.isSampleData ? 'Sample Squad' : 'My Group',
            state,
          },
        ],
        { userId: null, email: null },
      );
    }
    const mergedSnapshots = roomSnapshots.map((s) =>
      activeRoom && s.roomId === activeRoom.id && hydratedRoomIdRef.current === activeRoom.id
        ? { ...s, state }
        : s,
    );
    return calculatePersonalFriendBalances(mergedSnapshots, {
      userId: authUser.id,
      email: authUser.email,
    });
  }, [authUser, roomSnapshots, activeRoom, state]);

  const headerTitle =
    activeTab === 'groups'
      ? activeOuting
        ? activeOuting.title
        : insideGroup
          ? currentGroupDisplayName
          : 'PlateSplit'
      : activeTab === 'friends'
        ? 'Friends'
        : activeTab === 'sync'
          ? 'Account'
          : 'Backup & App';

  const showBackArrow = activeTab === 'groups' && (Boolean(activeOuting) || insideGroup);

  return (
    <div className="min-h-dvh bg-[#F4F1EC] md:py-5">
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col bg-[#FAF8F5] md:min-h-[calc(100dvh-2.5rem)] md:rounded-[28px] md:border md:border-[#E6DFD5] md:shadow-[0_14px_48px_rgba(28,25,23,0.08)]">
        {/* Sticky top header */}
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[#E6DFD5] bg-[#FAF8F5]/95 px-4 pb-3 backdrop-blur-md safe-pt md:rounded-t-[28px]">
          {showBackArrow ? (
            <button
              type="button"
              onClick={() => {
                if (activeOuting) {
                  setSelectedOutingId(null);
                } else {
                  setInsideGroup(false);
                  if (authUser && myRooms.length > 0) {
                    void getRoomSnapshotsForMyRooms(myRooms).then(({ summaries, snapshots }) => {
                      setRoomSummaries(summaries);
                      setRoomSnapshots(snapshots);
                    });
                  }
                }
              }}
              aria-label={activeOuting ? 'Back to outings' : 'Back to groups'}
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
            {activeTab === 'groups' && !insideGroup && (
              <p className="text-[11px] font-medium text-stone-500">
                Split bills fairly
              </p>
            )}
            {activeTab === 'groups' && insideGroup && !activeOuting && (
              <p className="text-[11px] font-medium text-stone-500">
                {state.friends.length} {state.friends.length === 1 ? 'member' : 'members'}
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
          {pendingInvites.length > 0 && activeTab !== 'sync' && activeTab !== 'groups' && (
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
                onClick={() => void handleAcceptPendingInvite(pendingInvites[0])}
                className="shrink-0 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-bold text-white"
              >
                Join &amp; Sync
              </button>
            </div>
          )}

          {activeTab === 'groups' && !insideGroup && !activeOuting && (
            <GroupsView
              isSignedIn={Boolean(authUser)}
              googleEnabled={googleEnabled}
              myRooms={myRooms}
              roomSummaries={roomSummaries}
              pendingInvites={pendingInvites}
              activeRoomId={activeRoom && authUser ? activeRoom.id : null}
              localFriends={state.friends}
              localOutings={state.outings}
              localBalances={balances}
              defaultCurrency={defaultCurrency}
              isSampleData={Boolean(state.isSampleData)}
              busy={groupBusy}
              onSignInGoogle={() => {
                void signInWithGoogleOAuth().then((res) => {
                  if (!res.ok) notify(res.message);
                });
              }}
              onOpenRoom={handleOpenRoom}
              onOpenLocalGroup={() => {
                setGroupSubTab('outings');
                setInsideGroup(true);
              }}
              onCreateGroup={handleCreateGroupFromHome}
              onDeleteGroup={handleDeleteGroup}
              onLeaveGroup={handleLeaveGroup}
              onJoinByCode={handleJoinGroupByCode}
              onAcceptInvite={handleAcceptPendingInvite}
              onClearSample={() => {
                setState(createEmptyState(createMeFriend(authUser?.email)));
                notify('Cleared sample data — you are added to your new group!');
              }}
            />
          )}

          {activeTab === 'groups' && insideGroup && !activeOuting && (
            <GroupDetailView
              groupName={currentGroupDisplayName}
              activeRoom={activeRoom && authUser ? activeRoom : null}
              syncStatus={syncStatus}
              subTab={groupSubTab}
              onChangeSubTab={setGroupSubTab}
              friends={state.friends}
              outings={state.outings}
              balances={balances}
              defaultCurrency={defaultCurrency}
              currentUserEmail={authUser?.email}
              isSampleData={Boolean(state.isSampleData)}
              onSelectOuting={(id) => setSelectedOutingId(id)}
              onCreateOuting={handleCreateOuting}
              onClearSample={() => {
                setState(createEmptyState(createMeFriend(authUser?.email)));
                notify('Cleared sample data — you are added to your new group!');
              }}
              onMarkPairSettled={handleMarkPairSettled}
              onSaveFriend={handleSaveFriend}
              onDeleteFriend={handleDeleteFriend}
              onMergeFriends={handleMergeFriends}
              onDeleteGroup={
                activeRoom && authUser ? () => handleDeleteGroup(activeRoom) : undefined
              }
              onLeaveGroup={
                activeRoom && authUser ? () => handleLeaveGroup(activeRoom) : undefined
              }
              onGoToAccount={() => handleSelectTab('sync')}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}

          {activeTab === 'groups' && activeOuting && (
            <OutingDetailView
              outing={activeOuting}
              friends={state.friends}
              calc={balances.outingCalculations[activeOuting.id]}
              activeRoomId={activeRoom && authUser ? activeRoom.id : null}
              onUpdateOuting={(updater) => handleUpdateOuting(activeOuting.id, updater)}
              onQuickAddGuest={(name, dietaryTag) =>
                handleQuickAddGuestToOuting(activeOuting.id, name, dietaryTag)
              }
              onDeleteOuting={() => handleDeleteOuting(activeOuting.id)}
              onTogglePaid={(key) => handleTogglePaid(activeOuting.id, key)}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}

          {activeTab === 'friends' && (
            <FriendsView
              isSignedIn={Boolean(authUser)}
              ledger={personalFriendsLedger}
              busy={groupBusy}
              onOpenRoomById={(roomId) => {
                if (!authUser && roomId === 'local') {
                  setActiveTab('groups');
                  setGroupSubTab('outings');
                  setInsideGroup(true);
                  return;
                }
                const target = myRooms.find((r) => r.id === roomId);
                if (target) handleOpenRoom(target);
              }}
              onAddPersonalFriend={handleAddPersonalFriend}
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
              roomMembers={roomMembers}
              pendingInviteCode={pendingInviteCode}
              syncStatus={syncStatus}
              onUserChange={setAuthUser}
              onProfileChange={(nextProfile) => {
                setProfile(nextProfile);
                if (nextProfile && authUser) {
                  setState((prev) => ({
                    ...prev,
                    friends: prev.friends.map((f) =>
                      f.userId === authUser.id || f.isMe
                        ? {
                            ...f,
                            name: nextProfile.displayName,
                            dietaryTag: nextProfile.dietaryTag,
                            ...(nextProfile.upiId ? { upiId: nextProfile.upiId } : {}),
                          }
                        : f,
                    ),
                  }));
                }
              }}
              onActiveRoomChange={(room) => {
                if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
                hydratedRoomIdRef.current = null;
                setActiveRoom(room);
              }}
              onRoomMembersChange={(members) => {
                latestMembersRef.current = members;
                setRoomMembers(members);
                if (authUser) {
                  isApplyingRemoteRef.current = true;
                  setState((prev) => {
                    const merged = mergeRoomMembersIntoFriends(prev.friends, members, authUser.id);
                    return merged.changed ? { ...prev, isSampleData: false, friends: merged.friends } : prev;
                  });
                  window.setTimeout(() => {
                    isApplyingRemoteRef.current = false;
                  }, 350);
                }
              }}
              onRefreshAccountData={refreshAccountData}
              onClearPendingInviteCode={() => {
                setPendingInviteCode('');
                setPendingRoomPreview(null);
              }}
              onApplyRemoteState={applyRemoteState}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}

          {activeTab === 'backup' && (
            <BackupView
              state={state}
              isSignedIn={Boolean(authUser)}
              ownedGroupCount={myRooms.filter((r) => r.isOwner).length}
              joinedGroupCount={myRooms.filter((r) => !r.isOwner).length}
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
              onClearAllGroups={handleClearAllGroups}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}
        </main>

        <BottomNav
          activeTab={activeTab}
          onSelect={handleSelectTab}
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
                  setActiveTab('groups');
                  setInsideGroup(true);
                  setGroupSubTab('outings');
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

      <ModalSheet
        open={showGooglePrompt && !authUser && !incomingShare && !incomingSquad}
        onClose={() => {
          setShowGooglePrompt(false);
          try {
            window.localStorage.setItem('platesplit_google_prompt_dismissed', '1');
          } catch {
            // ignore
          }
        }}
        title="Welcome to PlateSplit"
        subtitle="Sign in with Google to save your profile and sync bills live with friends."
      >
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => {
              void signInWithGoogleOAuth().then((res) => {
                if (!res.ok) notify(res.message);
              });
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm hover:bg-teal-800"
          >
            Continue with Google
          </button>
          <button
            type="button"
            onClick={() => {
              setShowGooglePrompt(false);
              try {
                window.localStorage.setItem('platesplit_google_prompt_dismissed', '1');
              } catch {
                // ignore
              }
            }}
            className="w-full py-1.5 text-xs font-semibold text-stone-500 hover:text-stone-800"
          >
            Continue offline for now
          </button>
        </div>
      </ModalSheet>

      <ModalSheet
        open={profileSetupOpen && Boolean(authUser) && !incomingShare && !incomingSquad}
        onClose={() => setProfileSetupOpen(false)}
        title="Quick profile setup"
        subtitle="Pick your preference so bills split accurately. You can edit this anytime in Account."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!authUser || !profileSetupDiet) return;
            const chosenName = profileSetupName.trim() || getCurrentDisplayName();
            setProfileSetupBusy(true);
            void upsertMyProfile({
              displayName: chosenName,
              dietaryTag: profileSetupDiet,
              upiId: profileSetupUpi.trim() || undefined,
            }).then((res) => {
              setProfileSetupBusy(false);
              if (!res.ok) {
                notify(res.error);
                return;
              }
              try {
                window.localStorage.setItem(`platesplit_diet_confirmed_${authUser.id}`, '1');
              } catch {
                // ignore
              }
              setProfile(res.profile);
              setState((prev) => ({
                ...prev,
                friends: prev.friends.map((f) =>
                  f.userId === authUser.id || f.isMe
                    ? {
                        ...f,
                        name: res.profile.displayName,
                        dietaryTag: res.profile.dietaryTag,
                        ...(res.profile.upiId ? { upiId: res.profile.upiId } : {}),
                      }
                    : f,
                ),
              }));
              setProfileSetupOpen(false);
              notify(`Saved (${profileSetupDiet === 'veg' ? 'Veg' : 'Non-Veg'})`);
            });
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="setup-name" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Your Name
            </label>
            <input
              id="setup-name"
              type="text"
              required
              value={profileSetupName}
              onChange={(e) => setProfileSetupName(e.target.value)}
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Are you Veg or Non-Veg?
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              {(['veg', 'non-veg'] as DietaryTag[]).map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setProfileSetupDiet(tag)}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl border text-sm font-bold transition ${
                    profileSetupDiet === tag
                      ? tag === 'veg'
                        ? 'border-green-600 bg-green-50 text-green-900 ring-2 ring-green-600/20'
                        : 'border-red-600 bg-red-50 text-red-900 ring-2 ring-red-600/20'
                      : 'border-[#DFD7CC] bg-white text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  <DietDot tag={tag} size="sm" />
                  {tag === 'veg' ? 'Veg' : 'Non-Veg'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="setup-upi" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              UPI ID <span className="font-medium normal-case text-stone-400">(optional)</span>
            </label>
            <input
              id="setup-upi"
              type="text"
              value={profileSetupUpi}
              onChange={(e) => setProfileSetupUpi(e.target.value)}
              placeholder="name@okhdfcbank"
              className="w-full rounded-xl border border-[#DFD7CC] bg-white px-3.5 py-2.5 text-sm font-medium text-stone-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={!profileSetupDiet || profileSetupBusy}
            className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-45"
          >
            {profileSetupBusy ? 'Saving…' : 'Save & Continue'}
          </button>
          <button
            type="button"
            onClick={() => setProfileSetupOpen(false)}
            className="w-full py-1 text-xs font-semibold text-stone-500 hover:text-stone-800"
          >
            Remind me later
          </button>
        </form>
      </ModalSheet>

      <Toast message={toast} />
    </div>
  );
}

export default App;
