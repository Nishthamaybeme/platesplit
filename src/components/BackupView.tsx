import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Copy,
  Download,
  Monitor,
  Moon,
  RotateCcw,
  Smartphone,
  Sparkles,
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
  hasActiveSyncedGroup?: boolean;
  activeGroupName?: string | null;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeDefaultCurrency: (currency: CurrencyCode) => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onImportState: (next: PlateSplitState) => void;
  onLoadSample: () => void;
  onClearAll: () => void;
  onCopyText: (text: string, label: string) => void;
  onNotify: (msg: string) => void;
}

export function BackupView({
  state,
  hasActiveSyncedGroup = false,
  activeGroupName = null,
  themeMode,
  onChangeThemeMode,
  onChangeDefaultCurrency,
  canInstallPwa,
  onInstallPwa,
  onImportState,
  onLoadSample,
  onClearAll,
  onCopyText,
  onNotify,
}: BackupViewProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pasteText, setPasteText] = useState('');
  const [importError, setImportError] = useState('');
  const [pendingImport, setPendingImport] = useState<PlateSplitState | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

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

  return (
    <div className="space-y-4 pb-6">
      {/* Appearance / Theme picker */}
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

      {/* Default currency */}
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

      {/* Payment Reminders / Notifications */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-teal-700" />
          <h3 className="text-sm font-bold text-stone-900">Notifications</h3>
        </div>
        <p className="mt-0.5 text-xs text-stone-500">
          Allow device payment reminders from Balances &amp; Split.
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

      {/* Local storage status */}
      <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-stone-900">Saved on this device</h2>
            <p className="text-xs text-stone-500">
              {state.friends.length} friends · {state.outings.length} outings stored in localStorage (no backend).
            </p>
          </div>
        </div>
      </div>

      {/* PWA Install card */}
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

      {/* Export JSON */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <h3 className="text-sm font-bold text-stone-900">Export JSON Backup</h3>
        <p className="mt-0.5 text-xs text-stone-500">
          Save a snapshot of your squad, outings, tax rules, cabs, and paid status.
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
      </section>

      {/* Import JSON */}
      <section className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <h3 className="text-sm font-bold text-stone-900">Import JSON Backup</h3>
        <p className="mt-0.5 text-xs text-stone-500">
          Choose a backup file or paste JSON below. We validate it before replacing your data.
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
          rows={4}
          value={pasteText}
          onChange={(e) => {
            setPasteText(e.target.value);
            if (importError) setImportError('');
            if (pendingImport) setPendingImport(null);
          }}
          placeholder='Or paste backup JSON here...'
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
              Importing replaces the current data stored on this device.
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
      </section>

      {/* Sample & reset */}
      <section className="space-y-2.5 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
        <h3 className="text-sm font-bold text-stone-900">Sample Data & Reset</h3>
        <p className="text-[11px] leading-relaxed text-stone-500">
          {hasActiveSyncedGroup
            ? <>Clearing data only resets the friends and outings inside <strong>{activeGroupName ?? 'the current group'}</strong> — it does not delete your synced groups.</>
            : <>Clearing data only resets this device&apos;s local copy — it does not delete synced cloud groups.</>}{' '}
          To delete or leave a group, open the <strong>Groups</strong> tab and tap its trash/exit icon.
        </p>
        <button
          type="button"
          onClick={() => {
            onLoadSample();
            onNotify('Sample squad & outings loaded');
          }}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#DFD7CC] bg-stone-50 text-sm font-semibold text-stone-800 transition hover:bg-stone-100"
        >
          <Sparkles className="h-4 w-4 text-teal-700" />
          Load Sample Outings
        </button>

        {!confirmReset ? (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50/70 text-sm font-semibold text-red-800 transition hover:bg-red-100"
          >
            <Trash2 className="h-4 w-4" />
            {hasActiveSyncedGroup ? 'Clear Current Group Items' : 'Clear All Local Data'}
          </button>
        ) : (
          <div className="rounded-xl border border-red-300 bg-red-50 p-3">
            <p className="text-xs font-bold text-red-950">
              {hasActiveSyncedGroup
                ? `Clear all friends and outings inside "${activeGroupName ?? 'this group'}"? (The group itself stays until you delete it in Groups.)`
                : 'Delete all friends and outings from this device?'}
            </p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmReset(false);
                  onNotify(hasActiveSyncedGroup ? 'Current group cleared' : 'All local data cleared');
                }}
                className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-red-700 px-3 text-xs font-bold text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {hasActiveSyncedGroup ? 'Yes, Clear Group Data' : 'Yes, Clear Everything'}
              </button>
              <button
                type="button"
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
