import { parseAndValidateBackupJson } from './storage';
import type { Friend, Outing } from './types';

export interface SharedOutingPayload {
  kind: 'platesplit_share_v1';
  outing: Outing;
  friends: Friend[];
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressString(input: string): Promise<{ data: string; compressed: boolean }> {
  const rawBytes = new TextEncoder().encode(input);
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      await writer.write(rawBytes);
      await writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      const compBytes = new Uint8Array(buf);
      if (compBytes.length < rawBytes.length) {
        return { data: bytesToBase64Url(compBytes), compressed: true };
      }
    } catch {
      // Fallback to raw base64url
    }
  }
  return { data: bytesToBase64Url(rawBytes), compressed: false };
}

async function decompressToString(data: string, compressed: boolean): Promise<string> {
  const bytes = base64UrlToBytes(data);
  if (compressed && typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(bytes));
    await writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new TextDecoder().decode(buf);
  }
  if (compressed) {
    throw new Error('This browser cannot open compressed share links.');
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes an outing + only its referenced squad members into a clickable #share= URL.
 * Zero backend required.
 */
export async function buildOutingShareUrl(
  outing: Outing,
  allFriends: Friend[],
  baseUrl?: string,
): Promise<string> {
  const referencedIds = new Set<string>([outing.payerId, ...outing.attendeeIds]);
  for (const item of outing.foodItems) {
    for (const id of item.customAttendeeIds) referencedIds.add(id);
  }
  for (const cab of outing.cabExpenses) {
    if (cab.payerId) referencedIds.add(cab.payerId);
    for (const id of cab.attendeeIds) referencedIds.add(id);
  }
  const friends = allFriends.filter((f) => referencedIds.has(f.id));
  const json = JSON.stringify({
    app: 'PlateSplit',
    version: 1,
    data: { friends, outings: [outing] },
  });
  const { data, compressed } = await compressString(json);
  const prefix = compressed ? 'z1.' : 'r1.';
  const origin =
    baseUrl ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://nishthamaybeme.github.io/platesplit/');
  return `${origin}#share=${prefix}${data}`;
}

/**
 * Encodes an entire squad + outings snapshot into a #squad= URL so even before
 * signing in, friends opening a WhatsApp link immediately see your REAL group
 * instead of sample data.
 */
export async function buildFullSquadShareUrl(
  friends: Friend[],
  outings: Outing[],
  baseUrl?: string,
): Promise<string> {
  const json = JSON.stringify({
    app: 'PlateSplit',
    version: 1,
    data: { friends, outings },
  });
  const { data, compressed } = await compressString(json);
  const prefix = compressed ? 'z1.' : 'r1.';
  const origin =
    baseUrl ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://nishthamaybeme.github.io/platesplit/');
  return `${origin}#squad=${prefix}${data}`;
}

export async function parseSquadSnapshotHash(
  hash: string,
): Promise<{ ok: true; friends: Friend[]; outings: Outing[] } | { ok: false; error: string } | null> {
  if (!hash || !hash.includes('#squad=')) return null;
  const match = hash.match(/#squad=([zr]1)\.([A-Za-z0-9\-_]+)/);
  if (!match) return { ok: false, error: 'Squad share link format is invalid or incomplete.' };
  try {
    const json = await decompressToString(match[2], match[1] === 'z1');
    const validated = parseAndValidateBackupJson(json);
    if (!validated.ok) return { ok: false, error: validated.error };
    return { ok: true, friends: validated.state.friends, outings: validated.state.outings };
  } catch {
    return { ok: false, error: 'Could not decode this squad link. It may have been cut off.' };
  }
}

export async function parseShareHash(
  hash: string,
): Promise<{ ok: true; payload: SharedOutingPayload } | { ok: false; error: string } | null> {
  if (!hash || !hash.includes('#share=')) return null;
  const match = hash.match(/#share=([zr]1)\.([A-Za-z0-9\-_]+)/);
  if (!match) {
    return { ok: false, error: 'Share link format is invalid or incomplete.' };
  }
  try {
    const json = await decompressToString(match[2], match[1] === 'z1');
    const validated = parseAndValidateBackupJson(json);
    if (!validated.ok || validated.state.outings.length === 0) {
      return { ok: false, error: validated.ok ? 'Share link contains no outing.' : validated.error };
    }
    return {
      ok: true,
      payload: {
        kind: 'platesplit_share_v1',
        outing: validated.state.outings[0],
        friends: validated.state.friends,
      },
    };
  } catch {
    return { ok: false, error: 'Could not decode this share link. It may have been cut off.' };
  }
}
