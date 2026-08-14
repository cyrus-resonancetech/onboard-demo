import { Home, LayoutGrid, Plus, PawPrint, User } from 'lucide-react';

export default function BottomNav({ activeTab, setActiveTab }: { activeTab: string, setActiveTab: (tab: string) => void }) {
  const navItems = [
    { id: 'feed', icon: Home, label: 'Feed' },
    { id: 'diary', icon: LayoutGrid, label: 'Diary' },
    { id: 'capture', icon: Plus, label: '', isCenter: true },
    { id: 'pets', icon: PawPrint, label: 'Pets' },
    { id: 'profile', icon: User, label: 'Profile' },
  ];

  return (
    <nav className={`bg-app-surface border-t border-brand-forest/10 pb-safe pt-2 px-4 flex justify-between items-center transition-colors duration-300 z-50`}>
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive = activeTab === item.id;
        
        if (item.isCenter) {
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className="relative -top-5 flex flex-col items-center group"
            >
              <div className={`w-14 h-14 rounded-full flex items-center justify-center transition-all bg-app-accent text-brand-forest hover:brightness-110 shadow-[0_4px_16px_rgba(240,180,41,0.4)]`}>
                <Icon size={28} strokeWidth={2.5} />
              </div>
            </button>
          );
        }

        return (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={`flex flex-col items-center p-2 w-16 transition-colors ${isActive ? 'text-brand-forest' : 'text-brand-forest/40 hover:text-brand-forest/70'}`}
          >
            <Icon size={24} strokeWidth={isActive ? 2.5 : 2} className="mb-1" />
            <span className="text-[10px] font-bold tracking-wide">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
