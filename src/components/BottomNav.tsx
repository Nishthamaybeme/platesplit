import { Archive, Cloud, LayoutGrid, Users } from 'lucide-react';

export type AppTab = 'groups' | 'friends' | 'sync' | 'backup';

interface BottomNavProps {
  activeTab: AppTab;
  onSelect: (tab: AppTab) => void;
  isRoomLive?: boolean;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; Icon: typeof LayoutGrid }> = [
  { id: 'groups', label: 'Groups', Icon: LayoutGrid },
  { id: 'friends', label: 'Friends', Icon: Users },
  { id: 'sync', label: 'Account', Icon: Cloud },
  { id: 'backup', label: 'Backup', Icon: Archive },
];

export function BottomNav({ activeTab, onSelect, isRoomLive = false }: BottomNavProps) {
  return (
    <nav
      aria-label="Primary"
      className="fixed bottom-0 left-1/2 z-30 w-full max-w-lg -translate-x-1/2 border-t border-[#E6DFD5] bg-white/95 backdrop-blur-md safe-pb md:sticky md:left-0 md:translate-x-0 md:rounded-b-[28px]"
    >
      <div className="grid grid-cols-4 px-2 pt-1.5">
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
