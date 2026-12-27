import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

export function ModalSheet({ open, onClose, title, subtitle, children }: ModalSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        aria-label="Close dialog"
        onClick={onClose}
        className="absolute inset-0 bg-stone-950/45 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-sheet-title"
        className="animate-sheet-in relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-3xl bg-[#FAF8F5] shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-start justify-between border-b border-[#E6DFD5] px-5 pb-3.5 pt-4">
          <div className="min-w-0 pr-3">
            <h2 id="modal-sheet-title" className="text-lg font-bold tracking-tight text-stone-900">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-stone-500">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-200/70 text-stone-600 transition hover:bg-stone-300/70 hover:text-stone-900"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>
        <div className="min-w-0 overflow-x-hidden overflow-y-auto px-4 py-4 safe-pb sm:px-5">{children}</div>
      </div>
    </div>
  );
}
