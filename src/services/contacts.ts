/**
 * Contact Picker API (Android Chrome / installed Android PWA) + zero-cost
 * WhatsApp, SMS, and Native Web Share Sheet invite helpers.
 */

export interface PickedContact {
  name: string;
  phone?: string;
  email?: string;
}

interface ContactsManager {
  select: (
    properties: Array<'name' | 'tel' | 'email'>,
    options?: { multiple?: boolean },
  ) => Promise<Array<{ name?: string[]; tel?: string[]; email?: string[] }>>;
}

export function isContactPickerSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'contacts' in navigator &&
    typeof (navigator as Navigator & { contacts?: ContactsManager }).contacts?.select === 'function'
  );
}

export function normalizePhoneDigits(phone?: string): string {
  if (!phone) return '';
  return phone.replace(/[^\d]/g, '');
}

/**
 * Normalizes a phone number to its matching key (last 10 digits when >= 10 digits)
 * so "+91 98765-43210", "09876543210", and "9876543210" all match identically.
 */
export function normalizePhoneMatchKey(phone?: string): string {
  const digits = normalizePhoneDigits(phone);
  if (digits.length >= 10) return digits.slice(-10);
  return digits.length >= 7 ? digits : '';
}

export function buildEmailInviteUrl(email: string, subject: string, body: string): string {
  const params = new URLSearchParams({ subject, body });
  return `mailto:${encodeURIComponent(email.trim())}?${params.toString()}`;
}

export async function pickContactsFromDevice(): Promise<
  { ok: true; contacts: PickedContact[] } | { ok: false; message: string }
> {
  if (!isContactPickerSupported()) {
    return {
      ok: false,
      message:
        'Contact Picker is supported on Android Chrome. On iPhone or desktop, enter name/phone manually or tap Invite to pick a contact in WhatsApp.',
    };
  }
  try {
    const manager = (navigator as Navigator & { contacts: ContactsManager }).contacts;
    const raw = await manager.select(['name', 'tel', 'email'], { multiple: true });
    const contacts: PickedContact[] = raw
      .map((entry) => ({
        name: entry.name?.[0]?.trim() ?? '',
        phone: entry.tel?.[0]?.trim() || undefined,
        email: entry.email?.[0]?.trim() || undefined,
      }))
      .filter((c) => Boolean(c.name));
    return { ok: true, contacts };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: true, contacts: [] };
    }
    return { ok: false, message: 'Could not open device contacts.' };
  }
}

export function buildInviteMessage(options: {
  friendName?: string;
  roomCode?: string;
  inviteUrl: string;
}): string {
  const greeting = options.friendName ? `Hey ${options.friendName}! ` : 'Hey! ';
  if (options.roomCode) {
    return `${greeting}Join my PlateSplit squad so our bills, veg/non-veg splits & cabs stay synced live:\n${options.inviteUrl}\n(Room code: ${options.roomCode})\n\nTip: Tap "Install App" (Android) or Share → Add to Home Screen (iPhone) — free, no app store needed!`;
  }
  return `${greeting}Try PlateSplit for our group bills, veg/non-veg splits & cabs (free app — tap Install / Add to Home Screen):\n${options.inviteUrl}`;
}

export function buildWhatsAppInviteUrl(message: string, phone?: string): string {
  const digits = normalizePhoneDigits(phone);
  const encoded = encodeURIComponent(message);
  // WhatsApp wa.me/<number> requires a country code (11+ digits, e.g. 919876543210).
  // For local 10-digit numbers without a country code, open WhatsApp's contact picker
  // so it never fails with "number isn't on WhatsApp".
  if (digits.length >= 11) {
    return `https://wa.me/${digits}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildSmsInviteUrl(message: string, phone?: string): string {
  const digits = normalizePhoneDigits(phone);
  const encoded = encodeURIComponent(message);
  return digits ? `sms:${digits}?body=${encoded}` : `sms:?body=${encoded}`;
}

export async function shareInviteViaSheet(options: {
  title: string;
  text: string;
  url: string;
}): Promise<'shared' | 'unsupported' | 'cancelled'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  try {
    await navigator.share({
      title: options.title,
      text: options.text,
      url: options.url,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    return 'unsupported';
  }
}
