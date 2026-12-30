import { createClient, type RealtimeChannel, type SupabaseClient, type User } from '@supabase/supabase-js';
import { calculateCumulativeBalances } from '../domain/balances';
import type { CurrencyCode } from '../domain/currency';
import type { RoomSnapshotInput } from '../domain/friendsLedger';
import type { ParsedReceipt } from '../domain/receiptParser';
import {
  stripViewerFlagsForRemote,
  type ConnectedRoomMember,
} from '../domain/roomSync';
import { parseAndValidateBackupJson } from '../domain/storage';
import type { DietaryTag, Friend, PlateSplitState } from '../domain/types';
import { fileToResizedBase64Jpeg, parseStructuredBillJson } from './geminiBillScanner';

const SUPABASE_CONFIG_KEY = 'platesplit_supabase_config_v1';
const ACTIVE_ROOM_KEY = 'platesplit_active_room_v1';
const LOCAL_PROFILE_KEY = 'platesplit_local_profile_v1';

export interface LocalUserIdentity {
  name: string;
  phone: string;
  dietaryTag: DietaryTag;
  dismissed?: boolean;
}

export function getSavedLocalIdentity(): LocalUserIdentity | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalUserIdentity>;
    if (typeof parsed.name === 'string') {
      return {
        name: parsed.name,
        phone: typeof parsed.phone === 'string' ? parsed.phone : '',
        dietaryTag: parsed.dietaryTag === 'non-veg' ? 'non-veg' : 'veg',
        dismissed: Boolean(parsed.dismissed),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveLocalIdentity(identity: LocalUserIdentity | null): void {
  try {
    if (!identity) window.localStorage.removeItem(LOCAL_PROFILE_KEY);
    else window.localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(identity));
  } catch {
    // ignore
  }
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface SyncRoomInfo {
  id: string;
  inviteCode: string;
  name: string;
  memberCount?: number;
  isOwner?: boolean;
}

export interface RoomCardSummary {
  outingCount: number;
  totalSpendPaise: number;
  unpaidPairsCount: number;
  unpaidTotalPaise: number;
  currency: CurrencyCode;
  mixedCurrencies: boolean;
  memberPreviewNames: string[];
  friendCount: number;
}

export interface UserProfile {
  userId: string;
  displayName: string;
  email?: string;
  phoneDigits?: string;
  dietaryTag: DietaryTag;
  upiId?: string;
}

export interface PendingRoomInvite {
  inviteId: string;
  roomId: string;
  roomName: string;
  inviteCode: string;
  inviterName: string;
  matchedBy: 'email' | 'phone';
}

export interface RoomPreview {
  name: string;
  inviteCode: string;
  memberCount: number;
}

export function getSupabaseConfig(): SupabaseConfig | null {
  // Build-time env vars (optional, for hosting a pre-wired Supabase project)
  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const envKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (envUrl?.trim() && envKey?.trim()) {
    return { url: envUrl.trim(), anonKey: envKey.trim() };
  }

  try {
    const raw = window.localStorage.getItem(SUPABASE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SupabaseConfig>;
    if (typeof parsed.url === 'string' && parsed.url.trim() && typeof parsed.anonKey === 'string' && parsed.anonKey.trim()) {
      return { url: parsed.url.trim(), anonKey: parsed.anonKey.trim() };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveSupabaseConfig(config: SupabaseConfig | null): void {
  try {
    if (!config || !config.url.trim() || !config.anonKey.trim()) {
      window.localStorage.removeItem(SUPABASE_CONFIG_KEY);
      cachedClient = null;
      cachedClientSig = '';
      return;
    }
    window.localStorage.setItem(
      SUPABASE_CONFIG_KEY,
      JSON.stringify({ url: config.url.trim(), anonKey: config.anonKey.trim() }),
    );
    cachedClient = null;
    cachedClientSig = '';
  } catch {
    // ignore
  }
}

export function getSavedActiveRoom(): SyncRoomInfo | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_ROOM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncRoomInfo>;
    if (parsed.id && parsed.inviteCode && parsed.name) {
      return { id: parsed.id, inviteCode: parsed.inviteCode, name: parsed.name };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveActiveRoom(room: SyncRoomInfo | null): void {
  try {
    if (!room) window.localStorage.removeItem(ACTIVE_ROOM_KEY);
    else window.localStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify(room));
  } catch {
    // ignore
  }
}

let cachedClient: SupabaseClient | null = null;
let cachedClientSig = '';

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  const sig = `${cfg.url}::${cfg.anonKey}`;
  if (cachedClient && cachedClientSig === sig) return cachedClient;
  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedClientSig = sig;
  return cachedClient;
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

export async function getCurrentUser(): Promise<User | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getUser();
  return data.user ?? null;
}

export async function signInAnonymouslyForPhoneSync(): Promise<
  { ok: true; user: User } | { ok: false; anonymousDisabled: boolean; message: string }
> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, anonymousDisabled: false, message: 'Supabase is not configured.' };
  }
  const { data: existing } = await client.auth.getUser();
  if (existing.user) return { ok: true, user: existing.user };

  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) {
    const msg = error?.message ?? 'Could not start instant phone session.';
    const disabled = /anonymous.*disabled|sign.?in.*disabled/i.test(msg);
    return { ok: false, anonymousDisabled: disabled, message: msg };
  }
  return { ok: true, user: data.user };
}

export async function isGoogleProviderEnabled(): Promise<boolean> {
  const cfg = getSupabaseConfig();
  if (!cfg) return false;
  try {
    const res = await fetch(`${cfg.url}/auth/v1/settings`, {
      headers: { apikey: cfg.anonKey },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { external?: { google?: boolean } };
    return Boolean(data.external?.google);
  } catch {
    return false;
  }
}

export async function signInWithGoogleOAuth(): Promise<{ ok: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, message: 'Supabase not configured.' };
  const enabled = await isGoogleProviderEnabled();
  if (!enabled) {
    return {
      ok: false,
      message:
        'Google Sign-In is not turned on in Supabase yet. Enable it under Authentication → Providers → Google, or use Password / Magic Link below.',
    };
  }
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo },
  });
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: 'Redirecting to Google Sign-In…' };
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<{ ok: boolean; user: User | null; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, user: null, message: 'Supabase not configured.' };
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) return { ok: false, user: null, message: error.message };
  return { ok: true, user: data.user ?? null, message: 'Signed in!' };
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
): Promise<{ ok: boolean; user: User | null; needsConfirm: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, user: null, needsConfirm: false, message: 'Supabase not configured.' };
  }
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: redirectTo },
  });
  if (error) return { ok: false, user: null, needsConfirm: false, message: error.message };
  const needsConfirm = Boolean(data.user && !data.session);
  return {
    ok: true,
    user: data.session ? data.user : null,
    needsConfirm,
    message: needsConfirm
      ? 'Account created! Check your email once to confirm, then Password sign-in needs 0 emails forever.'
      : 'Account created & signed in!',
  };
}

export async function sendMagicLinkSignIn(email: string): Promise<{ ok: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, message: 'Connect a Supabase project first.' };
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await client.auth.signInWithOtp({
    email: email.trim(),
    options: { emailRedirectTo: redirectTo },
  });
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: 'Check your email for the sign-in magic link!' };
}

export async function verifyEmailOtpCode(
  email: string,
  token: string,
): Promise<{ ok: boolean; user: User | null; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, user: null, message: 'Supabase not configured.' };
  const { data, error } = await client.auth.verifyOtp({
    email: email.trim(),
    token: token.trim(),
    type: 'email',
  });
  if (error) return { ok: false, user: null, message: error.message };
  return { ok: true, user: data.user ?? null, message: 'Signed in! Live sync is ready.' };
}

export async function signOutSupabase(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
  saveActiveRoom(null);
}

function makeInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function buildRoomInviteUrl(inviteCode: string): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?room=${encodeURIComponent(inviteCode.toUpperCase())}`;
}

export async function createSyncRoom(
  name: string,
  displayName: string,
  initialState: PlateSplitState,
): Promise<{ ok: true; room: SyncRoomInfo } | { ok: false; error: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };
  const { data: userRes } = await client.auth.getUser();
  const user = userRes.user;
  if (!user) return { ok: false, error: 'Sign in first to create a shared squad room.' };

  const inviteCode = makeInviteCode();
  const { data: roomRow, error: roomErr } = await client
    .from('rooms')
    .insert({
      invite_code: inviteCode,
      name: name.trim() || 'Shared Squad',
      default_currency: initialState.defaultCurrency ?? 'INR',
      created_by: user.id,
    })
    .select('id, invite_code, name')
    .single();

  if (roomErr || !roomRow) {
    return { ok: false, error: roomErr?.message ?? 'Could not create room.' };
  }

  const cleanInitial = stripViewerFlagsForRemote(initialState);
  const { error: memErr } = await client.from('room_members').insert({
    room_id: roomRow.id,
    user_id: user.id,
    display_name: displayName.trim() || user.email?.split('@')[0] || 'Member',
    role: 'owner',
  });
  if (memErr) {
    return { ok: false, error: memErr.message };
  }

  const { error: stateErr } = await client.from('room_state').upsert({
    room_id: roomRow.id,
    state_json: {
      version: 1,
      friends: cleanInitial.friends,
      outings: cleanInitial.outings,
      defaultCurrency: cleanInitial.defaultCurrency ?? 'INR',
    },
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  });
  if (stateErr) {
    return { ok: false, error: stateErr.message };
  }

  const room: SyncRoomInfo = {
    id: roomRow.id,
    inviteCode: roomRow.invite_code,
    name: roomRow.name,
    isOwner: true,
  };
  saveActiveRoom(room);
  return { ok: true, room };
}

export async function joinSyncRoomByCode(
  inviteCode: string,
  displayName: string,
): Promise<{ ok: true; room: SyncRoomInfo; state: PlateSplitState | null } | { ok: false; error: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return { ok: false, error: 'Sign in first to join a shared squad room.' };

  const { data, error } = await client.rpc('join_room_by_code', {
    p_code: inviteCode.trim().toUpperCase(),
    p_display_name: displayName.trim() || userRes.user.email?.split('@')[0] || 'Member',
  });

  if (error || !data || !Array.isArray(data) || data.length === 0) {
    return { ok: false, error: error?.message ?? 'Room code not found. Check the invite link.' };
  }

  const row = data[0] as { id: string; invite_code: string; name: string };
  const room: SyncRoomInfo = {
    id: row.id,
    inviteCode: row.invite_code,
    name: row.name,
  };
  saveActiveRoom(room);
  const remoteState = await pullRoomState(room.id);
  return { ok: true, room, state: remoteState };
}

export async function getRoomMembers(roomId: string): Promise<ConnectedRoomMember[]> {
  const client = getSupabaseClient();
  if (!client || !roomId) return [];
  const { data, error } = await client.rpc('get_room_members', { p_room_id: roomId });
  if (error || !Array.isArray(data)) return [];
  return (
    data as Array<{
      user_id: string;
      display_name: string;
      email: string | null;
      role: string;
      dietary_tag: string;
      upi_id: string | null;
      joined_at: string;
    }>
  ).map((row) => ({
    userId: row.user_id,
    displayName: row.display_name,
    email: row.email ?? undefined,
    role: row.role === 'owner' ? 'owner' : 'member',
    dietaryTag: row.dietary_tag === 'non-veg' ? 'non-veg' : 'veg',
    upiId: row.upi_id ?? undefined,
    joinedAt: row.joined_at,
  }));
}

export async function pullRoomState(roomId: string): Promise<PlateSplitState | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client
    .from('room_state')
    .select('state_json')
    .eq('room_id', roomId)
    .maybeSingle();
  if (error || !data?.state_json) return null;
  const parsed = parseAndValidateBackupJson(JSON.stringify(data.state_json));
  return parsed.ok ? parsed.state : null;
}

export async function pushRoomState(roomId: string, state: PlateSplitState): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return false;
  const clean = stripViewerFlagsForRemote(state);
  const { error } = await client.from('room_state').upsert({
    room_id: roomId,
    state_json: {
      version: 1,
      friends: clean.friends,
      outings: clean.outings,
      defaultCurrency: clean.defaultCurrency ?? 'INR',
    },
    updated_by: userRes.user.id,
    updated_at: new Date().toISOString(),
  });
  return !error;
}

export function subscribeToRoomState(
  roomId: string,
  onRemoteState: (state: PlateSplitState, updatedBy?: string | null) => void,
  onMembersChanged?: () => void,
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => undefined;

  const channel: RealtimeChannel = client
    .channel(`room_sync:${roomId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'room_state',
        filter: `room_id=eq.${roomId}`,
      },
      (payload) => {
        const row = payload.new as { state_json?: unknown; updated_by?: string | null } | null;
        if (!row?.state_json) return;
        const parsed = parseAndValidateBackupJson(JSON.stringify(row.state_json));
        if (parsed.ok) onRemoteState(parsed.state, row.updated_by ?? null);
      },
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'room_members',
        filter: `room_id=eq.${roomId}`,
      },
      () => {
        onMembersChanged?.();
      },
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export async function previewRoomByCode(inviteCode: string): Promise<RoomPreview | null> {
  const client = getSupabaseClient();
  if (!client || !inviteCode.trim()) return null;
  const { data, error } = await client.rpc('preview_room_by_code', {
    p_code: inviteCode.trim().toUpperCase(),
  });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as { name: string; invite_code: string; member_count: number };
  return {
    name: row.name,
    inviteCode: row.invite_code,
    memberCount: Number(row.member_count ?? 1),
  };
}

export async function getMyRooms(): Promise<SyncRoomInfo[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client.rpc('get_my_rooms');
  if (error || !Array.isArray(data)) return [];
  return (
    data as Array<{
      id: string;
      invite_code: string;
      name: string;
      member_count: number;
      is_owner?: boolean;
    }>
  ).map((r) => ({
    id: r.id,
    inviteCode: r.invite_code,
    name: r.name,
    memberCount: Number(r.member_count ?? 1),
    isOwner: Boolean(r.is_owner),
  }));
}

export async function deleteSyncRoom(
  roomId: string,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return { ok: false, error: 'Sign in first.' };

  // Best-effort cleanup of stored receipt photos in this room folder
  try {
    const { data: files } = await client.storage.from('receipt-photos').list(roomId);
    if (files && files.length > 0) {
      await client.storage
        .from('receipt-photos')
        .remove(files.map((f) => `${roomId}/${f.name}`));
    }
  } catch {
    // Non-fatal: DB row deletion still succeeds cleanly
  }

  const { data, error } = await client
    .from('rooms')
    .delete()
    .eq('id', roomId)
    .select('id');

  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: 'Only the group creator can delete this group.' };
  }
  const saved = getSavedActiveRoom();
  if (saved?.id === roomId) saveActiveRoom(null);
  return { ok: true };
}

export async function leaveSyncRoom(
  roomId: string,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return { ok: false, error: 'Sign in first.' };

  const { data, error } = await client
    .from('room_members')
    .delete()
    .eq('room_id', roomId)
    .eq('user_id', userRes.user.id)
    .select('room_id');

  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: 'Could not leave this group.' };
  }
  const saved = getSavedActiveRoom();
  if (saved?.id === roomId) saveActiveRoom(null);
  return { ok: true };
}

/**
 * Fetches lightweight card stats AND room snapshots for rooms the signed-in user belongs to.
 * Supabase RLS (is_room_member) guarantees zero cross-group or third-party data leakage.
 */
export async function getRoomSnapshotsForMyRooms(
  rooms: SyncRoomInfo[],
): Promise<{
  summaries: Record<string, RoomCardSummary>;
  snapshots: RoomSnapshotInput[];
}> {
  const client = getSupabaseClient();
  if (!client || rooms.length === 0) return { summaries: {}, snapshots: [] };
  const roomIds = rooms.map((r) => r.id);
  const nameById = new Map(rooms.map((r) => [r.id, r.name]));
  const { data, error } = await client
    .from('room_state')
    .select('room_id, state_json')
    .in('room_id', roomIds);
  if (error || !Array.isArray(data)) return { summaries: {}, snapshots: [] };

  const summaries: Record<string, RoomCardSummary> = {};
  const snapshots: RoomSnapshotInput[] = [];
  for (const row of data as Array<{ room_id: string; state_json: unknown }>) {
    if (!row?.room_id || !row.state_json) continue;
    const parsed = parseAndValidateBackupJson(JSON.stringify(row.state_json));
    if (!parsed.ok) continue;
    const s = parsed.state;
    snapshots.push({
      roomId: row.room_id,
      roomName: nameById.get(row.room_id) ?? 'Group',
      state: s,
    });
    const balances = calculateCumulativeBalances(s.outings, s.friends);
    const currencies = Array.from(
      new Set<CurrencyCode>(s.outings.map((o) => o.currency ?? 'INR')),
    );
    summaries[row.room_id] = {
      outingCount: s.outings.length,
      totalSpendPaise: balances.totalGroupSpendPaise,
      unpaidPairsCount: balances.netPairs.length,
      unpaidTotalPaise: balances.totalUnpaidPaise,
      currency: currencies.length === 1 ? currencies[0] : (s.defaultCurrency ?? 'INR'),
      mixedCurrencies: currencies.length > 1,
      memberPreviewNames: s.friends.slice(0, 4).map((f) => f.name),
      friendCount: s.friends.length,
    };
  }
  return { summaries, snapshots };
}

export async function getRoomSummaries(
  roomIds: string[],
): Promise<Record<string, RoomCardSummary>> {
  const { summaries } = await getRoomSnapshotsForMyRooms(
    roomIds.map((id) => ({ id, inviteCode: '', name: '' })),
  );
  return summaries;
}

export async function getMyProfile(): Promise<UserProfile | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return null;
  const { data, error } = await client
    .from('profiles')
    .select('user_id, display_name, email, phone_digits, dietary_tag, upi_id')
    .eq('user_id', userRes.user.id)
    .maybeSingle();
  if (error || !data) return null;
  return {
    userId: data.user_id,
    displayName: data.display_name,
    email: data.email ?? undefined,
    phoneDigits: data.phone_digits ?? undefined,
    dietaryTag: data.dietary_tag === 'non-veg' ? 'non-veg' : 'veg',
    upiId: data.upi_id ?? undefined,
  };
}

export async function upsertMyProfile(profile: {
  displayName: string;
  phone?: string;
  dietaryTag?: DietaryTag;
  upiId?: string;
}): Promise<{ ok: true; profile: UserProfile } | { ok: false; error: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };
  const { data: userRes } = await client.auth.getUser();
  const user = userRes.user;
  if (!user) return { ok: false, error: 'Sign in first.' };

  const payload = {
    user_id: user.id,
    display_name: profile.displayName.trim() || user.email?.split('@')[0] || 'Member',
    email: user.email?.toLowerCase() ?? null,
    dietary_tag: profile.dietaryTag ?? 'veg',
    upi_id: profile.upiId?.trim() || null,
    updated_at: new Date().toISOString(),
  };

  const { error } = await client.from('profiles').upsert(payload);
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    profile: {
      userId: user.id,
      displayName: payload.display_name,
      email: payload.email ?? undefined,
      dietaryTag: payload.dietary_tag as DietaryTag,
      upiId: payload.upi_id ?? undefined,
    },
  };
}

export async function saveRoomInviteForFriend(
  roomId: string,
  friend: Friend,
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return false;

  // Security: auto-invites match ONLY verified email addresses (never unverified phone numbers).
  const email = friend.email?.trim().toLowerCase() || '';
  if (!email) return false;

  const existingRes = await client
    .from('room_invites')
    .select('id, invitee_email')
    .eq('room_id', roomId)
    .eq('status', 'pending');

  if (existingRes.data) {
    const alreadyExists = existingRes.data.some(
      (row) => (row.invitee_email ?? '').toLowerCase() === email,
    );
    if (alreadyExists) return true;
  }

  const { error } = await client.from('room_invites').insert({
    room_id: roomId,
    invited_by: userRes.user.id,
    invitee_name: friend.name,
    invitee_email: email,
    status: 'pending',
  });
  return !error;
}

export async function getMyPendingInvites(): Promise<PendingRoomInvite[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client.rpc('get_my_pending_invites');
  if (error || !Array.isArray(data)) return [];
  return (
    data as Array<{
      invite_id: string;
      room_id: string;
      room_name: string;
      invite_code: string;
      inviter_name: string;
      matched_by: string;
    }>
  ).map((row) => ({
    inviteId: row.invite_id,
    roomId: row.room_id,
    roomName: row.room_name,
    inviteCode: row.invite_code,
    inviterName: row.inviter_name,
    matchedBy: row.matched_by === 'email' ? 'email' : 'phone',
  }));
}

export async function acceptRoomInvite(
  inviteId: string,
  displayName: string,
): Promise<{ ok: true; room: SyncRoomInfo; state: PlateSplitState | null } | { ok: false; error: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };
  const { data, error } = await client.rpc('accept_room_invite', {
    p_invite_id: inviteId,
    p_display_name: displayName.trim() || 'Member',
  });
  if (error || !Array.isArray(data) || data.length === 0) {
    return { ok: false, error: error?.message ?? 'Could not accept invite.' };
  }
  const row = data[0] as { id: string; invite_code: string; name: string };
  const room: SyncRoomInfo = { id: row.id, inviteCode: row.invite_code, name: row.name };
  saveActiveRoom(room);
  const remoteState = await pullRoomState(room.id);
  return { ok: true, room, state: remoteState };
}

export async function uploadCloudReceiptPhoto(
  roomId: string,
  outingId: string,
  blob: Blob,
): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const path = `${roomId}/${outingId}.jpg`;
  const { error } = await client.storage
    .from('receipt-photos')
    .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  return error ? null : path;
}

export async function getCloudReceiptSignedUrl(path: string): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.storage
    .from('receipt-photos')
    .createSignedUrl(path, 3600);
  return error ? null : data.signedUrl;
}

/**
 * Calls the optional Supabase Edge Function `scan-receipt` (which holds GEMINI_API_KEY
 * as a server secret so end users never need their own API key).
 * Always resizes & applies user rotation before uploading so phone photos stay fast and light.
 */
export async function scanReceiptViaSupabaseEdge(
  file: File,
  rotationDeg = 0,
): Promise<{ parsed: ParsedReceipt; rawJson: string }> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('cloud_unconfigured');
  }
  const { base64, mimeType } = await fileToResizedBase64Jpeg(file, rotationDeg);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const invokePromise = client.functions.invoke('scan-receipt', {
    body: {
      mimeType,
      base64,
    },
  });
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('client_timeout')), 18_000);
  });

  const { data, error } = await Promise.race([invokePromise, timeoutPromise]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });

  if (error) {
    let code = 'edge_error';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.clone === 'function') {
      try {
        const errBody = (await ctx.clone().json()) as { code?: string; upstreamStatus?: number };
        if (errBody?.code) {
          code = errBody.upstreamStatus ? `${errBody.code}:${errBody.upstreamStatus}` : errBody.code;
        }
      } catch {
        code = `http_${ctx.status}`;
      }
    }
    throw new Error(code);
  }
  const rawJson = typeof data?.rawJson === 'string' ? data.rawJson : JSON.stringify(data ?? {});
  const parsed = parseStructuredBillJson(rawJson);
  if (!parsed) {
    throw new Error('invalid_json');
  }
  return { parsed, rawJson };
}
