export interface ReminderParams {
  debtorName: string;
  creditorName: string;
  amountFormatted: string;
  upiId?: string;
  outingTitle?: string;
  dueDateIso?: string;
}

export function buildWhatsAppReminderUrl(params: ReminderParams): string {
  const parts = [
    `Hey ${params.debtorName}! Friendly reminder — you owe ${params.creditorName} *${params.amountFormatted}*`,
  ];
  if (params.outingTitle) parts[0] += ` for *${params.outingTitle}*`;
  parts[0] += '.';
  if (params.upiId) {
    parts.push(`UPI: \`${params.upiId}\``);
  }
  const text = encodeURIComponent(parts.join('\n'));
  return `https://wa.me/?text=${text}`;
}

function toIcsTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export function downloadPaymentReminderIcs(params: ReminderParams): void {
  const start = params.dueDateIso
    ? new Date(`${params.dueDateIso}T10:00:00`)
    : new Date(Date.now() + 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const summary = `Pay ${params.creditorName} ${params.amountFormatted}`;
  const descriptionLines = [
    `PlateSplit reminder: ${params.debtorName} owes ${params.creditorName} ${params.amountFormatted}`,
    params.outingTitle ? `Outing: ${params.outingTitle}` : '',
    params.upiId ? `UPI ID: ${params.upiId}` : '',
  ].filter(Boolean);

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PlateSplit//Payment Reminder//EN',
    'BEGIN:VEVENT',
    `UID:platesplit-${Date.now()}@platesplit.app`,
    `DTSTAMP:${toIcsTimestamp(new Date())}`,
    `DTSTART:${toIcsTimestamp(start)}`,
    `DTEND:${toIcsTimestamp(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join('\n'))}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(summary)}`,
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `platesplit-reminder-${params.creditorName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'pay'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function triggerBrowserPaymentNotification(
  params: ReminderParams,
): Promise<{ ok: boolean; message: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      message: 'This browser does not support Notifications — use WhatsApp or Calendar reminder instead.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return { ok: false, message: 'Notification permission was blocked in browser settings.' };
  }

  const title = `Reminder: ${params.debtorName} owes ${params.amountFormatted}`;
  const body = `${params.outingTitle ? `${params.outingTitle} · ` : ''}Pay ${params.creditorName}${params.upiId ? ` (${params.upiId})` : ''}`;
  new Notification(title, { body, icon: './icon-192.png' });
  return { ok: true, message: 'Notification sent to this device.' };
}
