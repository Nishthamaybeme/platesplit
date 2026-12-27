import { Archive, Cloud, ReceiptText, Users, Wallet } from 'lucide-react';

export type AppTab = 'outings' | 'balances' | 'squad' | 'sync' | 'backup';

interface BottomNavProps {
  activeTab: AppTab;
  onSelect: (tab: AppTab) => void;
  unpaidCount: number;
  isRoomLive?: boolean;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; Icon: typeof ReceiptText }> = [
  { id: 'outings', label: 'Outings', Icon: ReceiptText },
  { id: 'balances', label: 'Balances', Icon: Wallet },
  { id: 'squad', label: 'Squad', Icon: Users },
  { id: 'sync', label: 'Sync', Icon: Cloud },
  { id: 'backup', label: 'Backup', Icon: Archive },
];

export function BottomNav({ activeTab, onSelect, unpaidCount, isRoomLive = false }: BottomNavProps) {
  return (
    <nav
      aria-label="Primary"
      className="fixed bottom-0 left-1/2 z-30 w-full max-w-lg -translate-x-1/2 border-t border-[#E6DFD5] bg-white/95 backdrop-blur-md safe-pb md:sticky md:left-0 md:translate-x-0 md:rounded-b-[28px]"
    >
      <div className="grid grid-cols-5 px-1 pt-1.5">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelect(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1 transition ${
                isActive ? 'text-teal-800' : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <span
                className={`relative flex h-7 w-10 items-center justify-center rounded-full transition ${
                  isActive ? 'bg-teal-100/90' : ''
                }`}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={isActive ? 2.4 : 1.9} />
                {id === 'balances' && unpaidCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold leading-none text-white tabular-nums">
                    {unpaidCount > 9 ? '9+' : unpaidCount}
                  </span>
                )}
                {id === 'sync' && isRoomLive && (
                  <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
                )}
              </span>
              <span className={`text-[10px] leading-none ${isActive ? 'font-bold' : 'font-medium'}`}>
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
