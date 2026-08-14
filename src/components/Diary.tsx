import { Filter, Settings, ChevronDown } from 'lucide-react';

export default function Diary() {
  return (
    <div className="p-4 pt-12 h-full bg-app-bg overflow-y-auto no-scrollbar">
      <div className="flex items-center justify-between mb-6 px-2">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-full bg-brand-forest/10 flex items-center justify-center overflow-hidden border border-brand-forest/20">
            <img src="https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?w=100&h=100&fit=crop" alt="Luna" className="w-full h-full object-cover" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-brand-forest flex items-center">
              Luna's Diary <ChevronDown size={18} className="ml-1 text-brand-forest/50" />
            </h1>
            <p className="text-brand-forest/60 text-[11px] font-bold tracking-wide uppercase mt-0.5">412 days</p>
          </div>
        </div>
        <button className="w-10 h-10 rounded-full flex items-center justify-center text-brand-forest hover:bg-black/5 transition-colors">
          <Settings size={22} strokeWidth={1.5} />
        </button>
      </div>

      <div className="flex space-x-2 mb-6 overflow-x-auto no-scrollbar pb-1 px-2">
        <button className="px-5 py-1.5 rounded-full bg-brand-forest text-white font-bold text-sm whitespace-nowrap shadow-sm">
          Grid
        </button>
        <button className="px-5 py-1.5 rounded-full bg-transparent border border-brand-forest/10 text-brand-forest font-bold text-sm whitespace-nowrap hover:bg-brand-forest/5 transition-colors">
          Calendar
        </button>
        <button className="px-5 py-1.5 rounded-full bg-transparent border border-brand-forest/10 text-brand-forest font-bold text-sm whitespace-nowrap hover:bg-brand-forest/5 transition-colors">
          Year
        </button>
        <button className="w-9 h-9 rounded-full bg-transparent border border-brand-forest/10 text-brand-forest flex items-center justify-center shrink-0 hover:bg-brand-forest/5 transition-colors ml-auto">
          <Filter size={16} />
        </button>
      </div>

      <div className="space-y-8 px-2">
        <div>
          <h3 className="text-lg font-bold mb-3 text-brand-forest">July 2026</h3>
          <div className="grid grid-cols-3 gap-2">
            
            <div className="aspect-square relative rounded-xl overflow-hidden bg-white border border-brand-forest/10 shadow-sm flex flex-col justify-between p-2">
              <div className="flex justify-between items-start">
                <span className="text-xs font-bold text-brand-forest">Mon 13</span>
                <HeartIcon />
              </div>
              <div className="flex justify-between items-end">
                <span className="bg-brand-forest text-white text-[9px] font-bold px-1.5 py-0.5 rounded-sm">1:26</span>
                <img src="https://images.unsplash.com/photo-1543466835-00a7907e9de1?w=100&h=100&fit=crop" className="w-8 h-8 rounded-lg object-cover" />
              </div>
            </div>

            <div className="aspect-square relative rounded-xl overflow-hidden bg-white border-2 border-app-accent shadow-sm flex flex-col justify-between p-2">
              <div className="flex justify-between items-start">
                <span className="text-xs font-bold text-brand-forest">Tue 14</span>
                <HeartIcon active />
              </div>
              <div className="flex justify-between items-end">
                <span className="bg-app-accent text-brand-forest text-[9px] font-bold px-1.5 py-0.5 rounded-sm">1:54</span>
                <img src="https://images.unsplash.com/photo-1517849845537-4d257902454a?w=100&h=100&fit=crop" className="w-8 h-8 rounded-lg object-cover" />
              </div>
            </div>
            
            <div className="aspect-square relative rounded-xl overflow-hidden bg-white border border-brand-forest/10 shadow-sm flex flex-col justify-between p-2">
              <div className="flex justify-between items-start">
                <span className="text-xs font-bold text-brand-forest">Wed 15</span>
                <HeartIcon />
              </div>
              <div className="flex justify-between items-end">
                <span className="bg-brand-forest text-white text-[9px] font-bold px-1.5 py-0.5 rounded-sm">1:23</span>
                <img src="https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?w=100&h=100&fit=crop" className="w-8 h-8 rounded-lg object-cover" />
              </div>
            </div>

            <div className="aspect-square relative rounded-xl overflow-hidden bg-transparent border border-dashed border-brand-forest/20 flex flex-col items-center justify-center p-2 text-center">
               <span className="text-xs font-bold text-brand-forest mb-1">Thu 16</span>
               <span className="text-[10px] text-brand-forest/60 font-medium leading-tight">Moments<br/>only</span>
            </div>

            <div className="aspect-square relative rounded-xl overflow-hidden bg-white border border-brand-forest/10 shadow-sm flex flex-col justify-between p-2">
              <div className="flex justify-between items-start">
                <span className="text-xs font-bold text-brand-forest">Fri 17</span>
                <HeartIcon active />
              </div>
              <div className="flex justify-between items-end">
                <span className="bg-brand-forest text-white text-[9px] font-bold px-1.5 py-0.5 rounded-sm">2:07</span>
                <img src="https://images.unsplash.com/photo-1543466835-00a7907e9de1?w=100&h=100&fit=crop" className="w-8 h-8 rounded-lg object-cover" />
              </div>
            </div>

            <div className="aspect-square relative rounded-xl overflow-hidden bg-white border border-brand-forest/10 shadow-sm flex flex-col justify-between p-2">
              <div className="flex justify-between items-start">
                <span className="text-xs font-bold text-brand-forest">Sat 18</span>
                <HeartIcon />
              </div>
              <div className="flex justify-between items-end">
                <span className="bg-brand-forest text-white text-[9px] font-bold px-1.5 py-0.5 rounded-sm">1:41</span>
                <img src="https://images.unsplash.com/photo-1517849845537-4d257902454a?w=100&h=100&fit=crop" className="w-8 h-8 rounded-lg object-cover" />
              </div>
            </div>

          </div>
        </div>
        
        <div className="opacity-70">
          <h3 className="text-lg font-bold mb-3 text-brand-forest">June 2026</h3>
          <div className="grid grid-cols-3 gap-2">
            {[30, 29, 28].map(day => (
              <div key={day} className="aspect-square relative rounded-xl overflow-hidden bg-white border border-brand-forest/10 shadow-sm flex flex-col justify-between p-2">
                <div className="flex justify-between items-start">
                  <span className="text-xs font-bold text-brand-forest">Tue {day}</span>
                </div>
                <div className="flex justify-between items-end">
                  <span className="bg-brand-forest text-white text-[9px] font-bold px-1.5 py-0.5 rounded-sm">1:12</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function HeartIcon({ active = false }: { active?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill={active ? "#E04F4F" : "none"} stroke={active ? "#E04F4F" : "#1D3D27"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={active ? "" : "opacity-30"}>
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
    </svg>
  );
}
