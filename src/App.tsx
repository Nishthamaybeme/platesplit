import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Monitor, Moon, Sun } from 'lucide-react';
import { calculateCumulativeBalances } from './domain/balances';
import { createEmptyState, createSampleState } from './domain/sampleData';
import { loadStateFromStorage, saveStateToStorage } from './domain/storage';
import type { Friend, Outing, PlateSplitState } from './domain/types';
import { useTheme } from './hooks/useTheme';
import { BackupView } from './components/BackupView';
import { BalancesView } from './components/BalancesView';
import { BottomNav, type AppTab } from './components/BottomNav';
import { OutingDetailView } from './components/OutingDetailView';
import { OutingsListView } from './components/OutingsListView';
import { SquadView } from './components/SquadView';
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

  const [activeTab, setActiveTab] = useState<AppTab>('outings');
  const [selectedOutingId, setSelectedOutingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const theme = useTheme();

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
    };
  }, []);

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
    if (tab !== 'outings') {
      setSelectedOutingId(null);
    }
  };

  const handleSaveFriend = (friend: Friend) => {
    setState((prev) => {
      const exists = prev.friends.some((f) => f.id === friend.id);
      return {
        ...prev,
        isSampleData: false,
        friends: exists
          ? prev.friends.map((f) => (f.id === friend.id ? friend : f))
          : [...prev.friends, friend],
      };
    });
  };

  const handleDeleteFriend = (friendId: string) => {
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      friends: prev.friends.filter((f) => f.id !== friendId),
    }));
  };

  const handleCreateOuting = (outing: Outing) => {
    setState((prev) => ({
      ...prev,
      isSampleData: false,
      outings: [outing, ...prev.outings],
    }));
    setActiveTab('outings');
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

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
      notify('PlateSplit installed!');
    }
  };

  const headerTitle =
    activeTab === 'outings'
      ? activeOuting
        ? activeOuting.title
        : 'PlateSplit'
      : activeTab === 'balances'
        ? 'Balances'
        : activeTab === 'squad'
          ? 'Squad'
          : 'Backup & App';

  return (
    <div className="min-h-dvh bg-[#F4F1EC] md:py-5">
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col bg-[#FAF8F5] md:min-h-[calc(100dvh-2.5rem)] md:rounded-[28px] md:border md:border-[#E6DFD5] md:shadow-[0_14px_48px_rgba(28,25,23,0.08)]">
        {/* Sticky top header */}
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[#E6DFD5] bg-[#FAF8F5]/95 px-4 pb-3 backdrop-blur-md safe-pt md:rounded-t-[28px]">
          {activeTab === 'outings' && activeOuting ? (
            <button
              type="button"
              onClick={() => setSelectedOutingId(null)}
              aria-label="Back to outings"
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
            {activeTab === 'outings' && !activeOuting && (
              <p className="text-[11px] font-medium text-stone-500">
                Fair veg/non-veg, GST & cab splits
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={theme.cycleMode}
            aria-label={`Theme: ${theme.mode}. Tap to switch`}
            title={`Theme: ${theme.mode === 'system' ? 'Auto (System)' : theme.mode === 'dark' ? 'Dark' : 'Light'}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E6DFD5] bg-white text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
          >
            {theme.mode === 'system' ? (
              <Monitor className="h-4 w-4" />
            ) : theme.mode === 'dark' ? (
              <Moon className="h-4 w-4" />
            ) : (
              <Sun className="h-4 w-4" />
            )}
          </button>
        </header>

        {/* Scrollable main content */}
        <main className="flex-1 px-4 pb-24 pt-4 md:pb-6">
          {activeTab === 'outings' && !activeOuting && (
            <OutingsListView
              friends={state.friends}
              outings={state.outings}
              balances={balances}
              isSampleData={Boolean(state.isSampleData)}
              onSelectOuting={(id) => setSelectedOutingId(id)}
              onCreateOuting={handleCreateOuting}
              onClearSample={() => {
                setState(createEmptyState());
                notify('Cleared sample data — ready for your first squad!');
              }}
              onGoToSquad={() => handleSelectTab('squad')}
            />
          )}

          {activeTab === 'outings' && activeOuting && (
            <OutingDetailView
              outing={activeOuting}
              friends={state.friends}
              calc={balances.outingCalculations[activeOuting.id]}
              onUpdateOuting={(updater) => handleUpdateOuting(activeOuting.id, updater)}
              onDeleteOuting={() => handleDeleteOuting(activeOuting.id)}
              onTogglePaid={(key) => handleTogglePaid(activeOuting.id, key)}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}

          {activeTab === 'balances' && (
            <BalancesView
              friends={state.friends}
              balances={balances}
              onMarkPairSettled={handleMarkPairSettled}
              onOpenOuting={(id) => {
                setActiveTab('outings');
                setSelectedOutingId(id);
              }}
              onCopyText={copyText}
            />
          )}

          {activeTab === 'squad' && (
            <SquadView
              friends={state.friends}
              outings={state.outings}
              onSaveFriend={handleSaveFriend}
              onDeleteFriend={handleDeleteFriend}
              onNotify={notify}
            />
          )}

          {activeTab === 'backup' && (
            <BackupView
              state={state}
              themeMode={theme.mode}
              onChangeThemeMode={theme.setMode}
              canInstallPwa={Boolean(installPrompt)}
              onInstallPwa={handleInstallPwa}
              onImportState={(next) => {
                setState(next);
                setSelectedOutingId(null);
              }}
              onLoadSample={() => {
                setState(createSampleState());
                setSelectedOutingId(null);
              }}
              onClearAll={() => {
                setState(createEmptyState());
                setSelectedOutingId(null);
              }}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}
        </main>

        <BottomNav
          activeTab={activeTab}
          onSelect={handleSelectTab}
          unpaidCount={balances.netPairs.length}
        />
      </div>

      <Toast message={toast} />
    </div>
  );
}

export default App;
