import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Copy,
  Download,
  Loader2,
  Monitor,
  Moon,
  RotateCcw,
  Smartphone,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { CURRENCY_LIST, type CurrencyCode } from '../domain/currency';
import { exportBackupJson, parseAndValidateBackupJson } from '../domain/storage';
import type { PlateSplitState } from '../domain/types';
import type { ThemeMode } from '../hooks/useTheme';
import { triggerBrowserPaymentNotification } from '../services/reminders';

interface BackupViewProps {
  state: PlateSplitState;
  isSignedIn?: boolean;
  ownedGroupCount?: number;
  joinedGroupCount?: number;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeDefaultCurrency: (currency: CurrencyCode) => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onImportState: (next: PlateSplitState) => void;
  onClearAllGroups: () => Promise<void>;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

export function BackupView({
  state,
  isSignedIn = false,
  ownedGroupCount = 0,
  joinedGroupCount = 0,
  themeMode,
  onChangeThemeMode,
  onChangeDefaultCurrency,
  canInstallPwa,
  onInstallPwa,
  onImportState,
  onClearAllGroups,
  onCopyText,
  onNotify,
}: BackupViewProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pasteText, setPasteText] = useState('');
  const [importError, setImportError] = useState('');
  const [pendingImport, setPendingImport] = useState<PlateSplitState | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [clearing, setClearing] = useState(false);

  const totalGroups = ownedGroupCount + joinedGroupCount;

  const handleDownload = () => {
    const json = exportBackupJson(state);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `platesplit-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify('Backup JSON downloaded');
  };

  const handleCopyJson = () => {
    const json = exportBackupJson(state);
    onCopyText(json, 'Backup JSON copied');
  };

  const validateRaw = (raw: string) => {
    setImportError('');
    setPendingImport(null);
    const result = parseAndValidateBackupJson(raw);
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    setPendingImport(result.state);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setPasteText(text);
      validateRaw(text);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const applyImport = () => {
    if (!pendingImport) return;
    onImportState({ ...pendingImport, isSampleData: false });
    setPendingImport(null);
    setPasteText('');
    onNotify(
      `Imported ${pendingImport.friends.length} friends & ${pendingImport.outings.length} outings`,
    );
  };

  const clearConfirmDescription = isSignedIn
    ? totalGroups > 0
      ? `This will permanently delete ${ownedGroupCount} group${ownedGroupCount === 1 ? '' : 's'} you created${
          joinedGroupCount > 0
            ? `, remove you from ${joinedGroupCount} group${joinedGroupCount === 1 ? '' : 's'} you joined`
            : ''
        }, and clear this device.`
      : 'Clear all friends and outings stored on this device?'
    : 'Delete all friends and outings stored on this device?';

  return (
    <div className="space-y-4 pb-6">
      {/* 1. Appearance / Theme picker */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <h2 className="text-sm font-bold text-stone-900">Appearance</h2>
        <p className="mt-0.5 text-xs text-stone-500">
          Follow your device setting or pick Light / Dark mode.
        </p>
        <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl border border-[#E6DFD5] bg-stone-100 p-1">
          {(
            [
              { id: 'system', label: 'System', Icon: Monitor },
              { id: 'light', label: 'Light', Icon: Sun },
              { id: 'dark', label: 'Dark', Icon: Moon },
            ] as Array<{ id: ThemeMode; label: string; Icon: typeof Sun }>
          ).map(({ id, label, Icon }) => {
            const active = themeMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeThemeMode(id)}
                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
                  active ? 'bg-white text-teal-800 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Default currency */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <label htmlFor="default-currency" className="block text-sm font-bold text-stone-900">
          Default Currency
        </label>
        <p className="mt-0.5 text-xs text-stone-500">
          Used for new outings (existing outings keep their own currency).
        </p>
        <select
          id="default-currency"
          value={state.defaultCurrency ?? 'INR'}
          onChange={(e) => {
            onChangeDefaultCurrency(e.target.value as CurrencyCode);
            onNotify(`Default currency set to ${e.target.value}`);
          }}
          className="mt-3 w-full rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 py-2.5 text-sm font-semibold text-stone-900 focus:border-teal-600 focus:outline-none"
        >
          {CURRENCY_LIST.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
      </section>

      {/* 3. PWA Install card */}
      <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-teal-700 shadow-xs">
            <Smartphone className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-teal-950">Install PlateSplit App</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-teal-800">
              {canInstallPwa
                ? 'Works offline after first load. Tap Install below to add PlateSplit to your home screen.'
                : 'Works offline after first load. On iOS Safari tap Share → Add to Home Screen; on Chrome use the browser menu → Install app.'}
            </p>
            {canInstallPwa && (
              <button
                type="button"
                onClick={onInstallPwa}
                className="mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-teal-700 px-4 text-xs font-bold text-white transition hover:bg-teal-800"
              >
                <Download className="h-3.5 w-3.5" />
                Install App
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 4. Backup File (Export / Import JSON) */}
      <section className="space-y-4 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div>
          <h3 className="text-sm font-bold text-stone-900">Export Backup (.json)</h3>
          <p className="mt-0.5 text-xs text-stone-500">
            Downloads a personal copy of your current outings, items, taxes, cabs, and paid status as a file you can keep safe or restore later.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-teal-700 px-3 text-xs font-bold text-white transition hover:bg-teal-800 sm:text-sm"
            >
              <Download className="h-4 w-4 shrink-0" />
              Download JSON
            </button>
            <button
              type="button"
              onClick={handleCopyJson}
              className="flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DFD7CC] bg-stone-50 px-3 text-xs font-bold text-stone-700 transition hover:bg-stone-100 sm:text-sm"
            >
              <Copy className="h-4 w-4 shrink-0" />
              Copy JSON
            </button>
          </div>
        </div>

        <div className="border-t border-stone-100 pt-4">
          <h3 className="text-sm font-bold text-stone-900">Import Backup (.json)</h3>
          <p className="mt-0.5 text-xs text-stone-500">
            Restore a `.json` file you exported earlier (or received from a friend) — we validate it before replacing the current view.
          </p>

          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-teal-400 bg-teal-50/40 text-sm font-bold text-teal-800 transition hover:bg-teal-50"
          >
            <Upload className="h-4 w-4" />
            Choose Backup .json File
          </button>

          <textarea
            rows={3}
            value={pasteText}
            onChange={(e) => {
              setPasteText(e.target.value);
              if (importError) setImportError('');
              if (pendingImport) setPendingImport(null);
            }}
            placeholder="Or paste backup JSON here…"
            className="mt-3 w-full rounded-xl border border-[#DFD7CC] bg-stone-50 p-3 font-mono text-[11px] text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />

          {pasteText.trim() && !pendingImport && (
            <button
              type="button"
              onClick={() => validateRaw(pasteText)}
              className="mt-2 min-h-[40px] w-full rounded-xl border border-[#DFD7CC] bg-white text-xs font-bold text-stone-800 transition hover:bg-stone-50"
            >
              Validate JSON
            </button>
          )}

          {importError && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <span>{importError}</span>
            </div>
          )}

          {pendingImport && (
            <div className="mt-3 rounded-xl border border-green-200 bg-green-50 p-3">
              <p className="text-xs font-bold text-green-950">
                Valid backup ready: {pendingImport.friends.length} friends, {pendingImport.outings.length} outings
              </p>
              <p className="mt-0.5 text-[11px] text-green-800">
                Importing replaces the current group/device view.
              </p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={applyImport}
                  className="min-h-[38px] flex-1 rounded-lg bg-green-700 px-3 text-xs font-bold text-white hover:bg-green-800"
                >
                  Replace Current Data
                </button>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="min-h-[38px] rounded-lg bg-white px-3 text-xs font-semibold text-stone-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 5. Notifications (moved toward bottom) */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-teal-700" />
          <h3 className="text-sm font-bold text-stone-900">Notifications</h3>
        </div>
        <p className="mt-0.5 text-xs text-stone-500">
          Allow device payment reminders when settling balances.
        </p>
        <button
          type="button"
          onClick={() => {
            void triggerBrowserPaymentNotification({
              debtorName: 'Sample Friend',
              creditorName: 'You',
              amountFormatted: '₹250',
              outingTitle: 'PlateSplit Notifications Active',
            }).then((res) => onNotify(res.message));
          }}
          className="mt-3 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#DFD7CC] bg-stone-50 text-xs font-bold text-stone-800 hover:bg-stone-100"
        >
          <Bell className="h-3.5 w-3.5" />
          Enable &amp; Test Notification
        </button>
      </section>

      {/* 6. Clear All Groups / Reset */}
      <section className="space-y-2.5 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <h3 className="text-sm font-bold text-stone-900">
          {isSignedIn ? 'Clear All Groups' : 'Reset Local Data'}
        </h3>
        <p className="text-xs leading-relaxed text-stone-500">
          {isSignedIn
            ? 'To remove just one group, use the trash/exit icon next to it in Groups. Use this button only to clear everything at once.'
            : 'Remove all saved friends and outings from this device.'}
        </p>

        {!confirmReset ? (
          <button
            type="button"
            disabled={clearing}
            onClick={() => setConfirmReset(true)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50/70 text-sm font-semibold text-red-800 transition hover:bg-red-100 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            {isSignedIn ? 'Clear All Groups' : 'Clear All Data'}
          </button>
        ) : (
          <div className="rounded-xl border border-red-300 bg-red-50 p-3">
            <p className="text-xs font-bold text-red-950">{clearConfirmDescription}</p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={clearing}
                onClick={() => {
                  setClearing(true);
                  void onClearAllGroups().finally(() => {
                    setClearing(false);
                    setConfirmReset(false);
                  });
                }}
                className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-red-700 px-3 text-xs font-bold text-white disabled:opacity-50"
              >
                {clearing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                {clearing
                  ? 'Clearing…'
                  : isSignedIn
                    ? 'Yes, Clear Everything'
                    : 'Yes, Clear Local Data'}
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => setConfirmReset(false)}
                className="min-h-[38px] rounded-lg bg-white px-3 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
