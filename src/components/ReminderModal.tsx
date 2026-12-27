import { useState } from 'react';
import { Bell, CalendarPlus, MessageCircle } from 'lucide-react';
import {
  buildWhatsAppReminderUrl,
  downloadPaymentReminderIcs,
  triggerBrowserPaymentNotification,
  type ReminderParams,
} from '../services/reminders';
import { ModalSheet } from './ModalSheet';

interface ReminderModalProps {
  open: boolean;
  reminder: ReminderParams | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function ReminderModal({ open, reminder, onClose, onNotify }: ReminderModalProps) {
  const [status, setStatus] = useState<string | null>(null);

  if (!reminder) return null;

  const waUrl = buildWhatsAppReminderUrl(reminder);

  const handleBrowserNotify = async () => {
    const res = await triggerBrowserPaymentNotification(reminder);
    setStatus(res.message);
    if (res.ok) onNotify('Notification sent');
  };

  return (
    <ModalSheet
      open={open}
      onClose={() => {
        setStatus(null);
        onClose();
      }}
      title="Send Payment Reminder"
      subtitle={`${reminder.debtorName} owes ${reminder.creditorName} ${reminder.amountFormatted}${reminder.outingTitle ? ` · ${reminder.outingTitle}` : ''}`}
    >
      <div className="space-y-2.5">
        <a
          href={waUrl}
          target="_blank"
          rel="noreferrer"
          onClick={() => onNotify('Opening WhatsApp reminder')}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800"
        >
          <MessageCircle className="h-4 w-4" />
          Send on WhatsApp
        </a>

        <button
          type="button"
          onClick={() => {
            downloadPaymentReminderIcs(reminder);
            onNotify('Calendar reminder (.ics) downloaded');
          }}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[#DFD7CC] bg-white px-4 text-sm font-bold text-stone-800 transition hover:bg-stone-50"
        >
          <CalendarPlus className="h-4 w-4 text-teal-700" />
          Add Calendar Reminder (.ics)
        </button>

        <button
          type="button"
          onClick={() => void handleBrowserNotify()}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 text-sm font-bold text-teal-900 transition hover:bg-teal-100"
        >
          <Bell className="h-4 w-4" />
          Device Notification
        </button>

        {status && (
          <p className="rounded-xl border border-[#E6DFD5] bg-stone-50 px-3 py-2 text-xs font-medium text-stone-700">
            {status}
          </p>
        )}
      </div>
    </ModalSheet>
  );
}
