import { RefreshCw, Zap, Image as ImageIcon } from 'lucide-react';

export default function Capture() {
  return (
    <div className="h-full bg-black relative flex flex-col">
      {/* Top Bar */}
      <div className="flex justify-between items-center p-6 pt-12 z-10 bg-gradient-to-b from-black/80 to-transparent">
        <button className="w-10 h-10 rounded-full bg-black/40 flex items-center justify-center backdrop-blur-md border border-white/10">
          <Zap size={20} className="text-white" />
        </button>
        <div className="px-4 py-1.5 bg-black/50 backdrop-blur-xl rounded-full border border-white/10 flex items-center">
          <div className="w-2 h-2 rounded-full bg-app-accent mr-2"></div>
          <span className="text-sm font-bold text-white">To: Circle</span>
        </div>
        <button className="w-10 h-10 rounded-full bg-black/40 flex items-center justify-center backdrop-blur-md border border-white/10">
          <RefreshCw size={20} className="text-white" />
        </button>
      </div>

      {/* Viewfinder Area */}
      <div className="flex-1 relative flex items-center justify-center">
        {/* Mock Viewfinder framing */}
        <div className="absolute inset-4 border border-white/10 rounded-3xl pointer-events-none"></div>
        <div className="text-white/30 font-display text-xl">Camera Active</div>
      </div>

      {/* Bottom Controls */}
      <div className="pb-6 pt-10 px-8 flex justify-between items-center z-10 bg-gradient-to-t from-black via-black/90 to-transparent">
        <button className="w-12 h-12 rounded-xl bg-app-surface overflow-hidden border border-white/10 flex items-center justify-center active:scale-95 transition-transform">
          <ImageIcon size={22} className="text-white/80" />
        </button>
        
        <div className="relative flex items-center justify-center">
          {/* Shutter Button */}
          <div className="w-20 h-20 rounded-full border-[3px] border-app-accent p-1 opacity-90">
            <button className="w-full h-full rounded-full bg-white transition-transform duration-200 active:scale-90 shadow-[0_0_20px_rgba(196,241,53,0.3)]" />
          </div>
        </div>
        
        <div className="w-12 h-12 rounded-xl border border-dashed border-white/20 flex items-center justify-center text-white/30 text-xs font-bold uppercase">
           Filters
        </div>
      </div>
    </div>
  );
}
