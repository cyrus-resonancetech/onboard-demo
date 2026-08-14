import { User, Users, CreditCard, Bell, ChevronRight, Shield, Zap } from 'lucide-react';

export default function Profile() {
  return (
    <div className="p-4 pt-12 h-full overflow-y-auto bg-app-bg no-scrollbar">
      <h1 className="font-display text-4xl font-bold mb-8 text-brand-forest tracking-tight px-2">Profile</h1>
      
      <div className="flex items-center space-x-5 mb-10 px-2">
        <div className="w-20 h-20 rounded-full bg-white border border-brand-forest/10 flex items-center justify-center overflow-hidden shadow-sm">
          <User size={32} className="text-brand-forest/30" />
        </div>
        <div>
          <h2 className="text-2xl font-bold text-brand-forest">Andy Product</h2>
          <p className="text-brand-forest/60 text-sm font-medium mt-1">andy@pawcastcam.com</p>
          <div className="mt-2 inline-flex bg-brand-forest/5 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider text-brand-forest">
            Founder
          </div>
        </div>
      </div>

      <div className="space-y-6">
        {/* Circle Card */}
        <div className="bg-white rounded-[24px] overflow-hidden border border-brand-forest/5 shadow-sm">
          <div className="p-5 border-b border-brand-forest/5 flex items-center justify-between">
            <div className="flex items-center">
              <div className="w-10 h-10 rounded-full bg-brand-forest/5 flex items-center justify-center mr-3">
                <Users size={18} className="text-brand-forest" strokeWidth={2} />
              </div>
              <h3 className="font-bold text-lg text-brand-forest">My Circle</h3>
            </div>
            <div className="bg-brand-forest/5 px-2.5 py-1 rounded-full text-xs font-bold text-brand-forest">
              6 members
            </div>
          </div>
          <div className="p-5 bg-brand-forest/[0.02] flex space-x-3 overflow-x-auto no-scrollbar">
             {[1,2,3,4,5].map(i => (
               <div key={i} className="w-14 h-14 rounded-full bg-white border border-brand-forest/10 flex-shrink-0 flex items-center justify-center overflow-hidden shadow-sm">
                 <img src={`https://i.pravatar.cc/150?img=${i+10}`} alt="Avatar" className="w-full h-full object-cover" />
               </div>
             ))}
             <button className="w-14 h-14 rounded-full border-2 border-dashed border-brand-forest/20 flex-shrink-0 flex items-center justify-center text-brand-forest/40 hover:bg-brand-forest/5 transition-colors">
               <span className="text-xl font-light">+</span>
             </button>
          </div>
        </div>

        {/* Subscription Card */}
        <div className="bg-white rounded-[24px] overflow-hidden border border-brand-forest/5 shadow-sm">
          <div className="p-5 flex items-center justify-between hover:bg-brand-forest/[0.02] transition-colors cursor-pointer">
            <div className="flex items-center">
              <div className="w-10 h-10 rounded-full bg-app-accent/10 flex items-center justify-center mr-4 text-app-accent text-lg">
                ✦
              </div>
              <div>
                <h3 className="font-bold text-lg text-brand-forest">Subscriber</h3>
                <p className="text-xs text-brand-forest/60 font-medium mt-1">Renews Oct 12, 2027</p>
              </div>
            </div>
            <ChevronRight size={20} className="text-brand-forest/30" />
          </div>
          <div className="p-5 border-t border-brand-forest/5 bg-brand-forest/[0.02]">
            <div className="flex justify-between items-center mb-3">
              <div className="flex items-center text-sm font-bold text-brand-forest">
                <Zap size={16} className="text-app-accent mr-2" strokeWidth={2.5} />
                Available Credits
              </div>
              <span className="font-display font-bold text-2xl text-app-accent drop-shadow-sm">14</span>
            </div>
            <div className="w-full h-2 bg-brand-forest/10 rounded-full overflow-hidden">
              <div className="h-full bg-app-accent w-[70%] rounded-full shadow-[0_0_10px_rgba(240,180,41,0.3)]"></div>
            </div>
            <p className="text-[10px] text-brand-forest/50 uppercase tracking-wider mt-2 font-bold text-right">Limit 20</p>
          </div>
        </div>

        {/* Settings List */}
        <div className="bg-white rounded-[24px] overflow-hidden border border-brand-forest/5 divide-y divide-brand-forest/5 shadow-sm">
          <button className="w-full p-5 flex items-center justify-between hover:bg-brand-forest/[0.02] transition-colors">
            <div className="flex items-center">
              <Bell size={20} className="text-brand-forest/60 mr-4" />
              <span className="font-bold text-brand-forest">Notifications</span>
            </div>
            <ChevronRight size={20} className="text-brand-forest/30" />
          </button>
          <button className="w-full p-5 flex items-center justify-between hover:bg-brand-forest/[0.02] transition-colors">
            <div className="flex items-center">
              <Shield size={20} className="text-brand-forest/60 mr-4" />
              <span className="font-bold text-brand-forest">Privacy & Data</span>
            </div>
            <ChevronRight size={20} className="text-brand-forest/30" />
          </button>
          <button className="w-full p-5 flex items-center justify-between hover:bg-brand-forest/[0.02] transition-colors">
            <div className="flex items-center">
              <CreditCard size={20} className="text-brand-forest/60 mr-4" />
              <span className="font-bold text-brand-forest">Billing Details</span>
            </div>
            <ChevronRight size={20} className="text-brand-forest/30" />
          </button>
          <button 
            onClick={() => {
              localStorage.removeItem('onboardingCompleted');
              localStorage.removeItem('petName');
              localStorage.removeItem('petSpecies');
              window.location.reload();
            }}
            className="w-full p-5 flex items-center justify-between hover:bg-red-50 transition-colors text-red-500"
          >
            <div className="flex items-center">
              <span className="font-bold">Reset Onboarding (Debug)</span>
            </div>
            <ChevronRight size={20} className="opacity-50" />
          </button>
        </div>
      </div>
    </div>
  );
}
