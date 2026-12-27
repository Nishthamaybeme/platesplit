import { CheckCircle2 } from 'lucide-react';

export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-toast-in fixed bottom-24 left-1/2 z-50 flex max-w-[90vw] items-center gap-2 rounded-full bg-stone-900 px-4 py-2.5 text-sm font-medium text-white shadow-xl"
    >
      <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-300" />
      <span className="truncate">{message}</span>
    </div>
  );
}
