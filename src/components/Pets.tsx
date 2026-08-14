import { BatteryCharging, Clock, Settings, ChevronRight, Home, ChevronDown } from 'lucide-react';

export default function Pets() {
  return (
    <div className="p-4 pt-12 h-full overflow-y-auto bg-app-bg no-scrollbar">
      <div className="flex justify-between items-center mb-6 px-2">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-full bg-brand-forest/10 flex items-center justify-center overflow-hidden border border-brand-forest/20">
            <img src="https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?w=100&h=100&fit=crop" alt="Luna" className="w-full h-full object-cover" />
          </div>
          <div>
            <h1 className="font-bold tracking-tight text-brand-forest flex items-center text-lg">
              Luna <ChevronDown size={18} className="ml-1 text-brand-forest/50" />
            </h1>
          </div>
        </div>
        <button className="w-10 h-10 rounded-full flex items-center justify-center text-brand-forest hover:bg-black/5 transition-colors">
          <Settings size={22} strokeWidth={1.5} />
        </button>
      </div>

      <div className="bg-brand-forest rounded-[28px] overflow-hidden mb-8 shadow-lg text-white">
        {/* Top visual area */}
        <div className="h-40 bg-gradient-to-b from-brand-forest-mid to-brand-forest relative flex items-center justify-center">
           <img 
             src="https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?w=100&h=100&fit=crop" 
             className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 opacity-20 blur-md rounded-full object-cover"
           />
           {/* Mock camera body */}
           <div className="relative z-10 w-32 h-20 bg-[#F2EDE3] rounded-[24px] shadow-xl flex items-center px-4 justify-between border-b-4 border-[#DCD5C6]">
             <div className="w-10 h-10 bg-black rounded-full border-[3px] border-[#333] shadow-inner flex items-center justify-center">
               <div className="w-4 h-4 bg-[#111] rounded-full border border-white/10 relative">
                 <div className="absolute top-0.5 right-0.5 w-1 h-1 bg-white/40 rounded-full"></div>
               </div>
             </div>
             <div className="text-app-accent font-bold text-lg leading-none opacity-80">
               🐾
             </div>
           </div>
        </div>
        
        <div className="p-6">
          <h2 className="text-xl font-display font-bold mb-1">Docked and syncing —</h2>
          <p className="text-xl font-display font-bold mb-6 text-white/80">we're collecting Luna's day</p>
          
          {/* Progress bar */}
          <div className="flex justify-end mb-2">
            <span className="font-bold text-sm">74%</span>
          </div>
          <div className="w-full h-2 bg-black/40 rounded-full overflow-hidden mb-6">
            <div className="h-full bg-app-accent w-[74%] rounded-full relative overflow-hidden">
              <div className="absolute inset-0 bg-white/20 w-full animate-[shimmer_2s_infinite]"></div>
            </div>
          </div>
          
          <div className="grid grid-cols-2 gap-3 mb-6">
            <div className="bg-black/20 rounded-2xl p-4 flex items-center">
              <BatteryCharging size={24} className="text-app-accent mr-3" strokeWidth={1.5} />
              <div>
                <p className="text-[10px] uppercase font-bold text-white/60 tracking-wider">Battery</p>
                <p className="text-sm font-bold mt-0.5">82%</p>
              </div>
            </div>
            <div className="bg-black/20 rounded-2xl p-4 flex items-center">
              <Clock size={24} className="text-app-accent mr-3" strokeWidth={1.5} />
              <div>
                <p className="text-[10px] uppercase font-bold text-white/60 tracking-wider">Recap tonight</p>
                <p className="text-sm font-bold mt-0.5">8:00 PM</p>
              </div>
            </div>
          </div>

          <div className="mb-6">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white/50 mb-4">Processing today</h3>
            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <div className="w-5 h-5 rounded-full bg-app-accent text-brand-forest flex items-center justify-center mr-2">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                </div>
                <span className="text-sm font-bold">Capturing</span>
              </div>
              <div className="h-[2px] w-8 bg-app-accent"></div>
              <div className="flex items-center">
                <div className="w-5 h-5 rounded-full bg-app-accent text-brand-forest font-bold text-[10px] flex items-center justify-center mr-2">
                  2
                </div>
                <span className="text-sm font-bold text-white">Processing</span>
              </div>
              <div className="h-[2px] w-8 bg-white/20"></div>
              <div className="flex items-center opacity-40">
                <div className="w-5 h-5 rounded-full bg-white/20 text-white font-bold text-[10px] flex items-center justify-center mr-2">
                  3
                </div>
                <span className="text-sm font-bold">Recap ready</span>
              </div>
            </div>
          </div>

          <button className="w-full py-4 rounded-full bg-app-accent text-brand-forest font-bold text-lg shadow-[0_4px_16px_rgba(240,180,41,0.3)] active:scale-[0.98] transition-transform">
            Sync now
          </button>
        </div>
      </div>

      <div className="bg-white rounded-[24px] p-5 border border-brand-forest/5 flex items-center justify-between shadow-sm">
        <div className="flex items-center">
          <div className="w-10 h-10 rounded-full bg-brand-forest/5 flex items-center justify-center mr-4">
            <Home size={20} className="text-brand-forest" strokeWidth={1.5} />
          </div>
          <div>
            <span className="font-bold text-brand-forest block">Subscriber · 10 Credits</span>
          </div>
        </div>
        <div className="flex items-center text-brand-forest/60 text-sm font-bold">
          History <ChevronRight size={18} className="ml-1" />
        </div>
      </div>
    </div>
  );
}
