import { useState, useEffect } from 'react';
import { Lock, Images, ArrowLeft } from 'lucide-react';

interface S2Props {
  petName: string;
  onContinue: (manualSet: boolean) => void;
  onBack: () => void;
}

export default function S2Permission({ petName, onContinue, onBack }: S2Props) {
  const [permissionState, setPermissionState] = useState<'idle' | 'denied'>('idle');
  const [isFading, setIsFading] = useState(false);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    // Fade in on mount
    requestAnimationFrame(() => {
      setIsVisible(true);
    });
  }, []);

  const handlePrimary = () => {
    // Simulate OS permission dialog
    // In a real app, this is where we call navigator.permissions or native APIs
    // For this prototype, we'll just pretend they granted it after a short delay
    // Let's actually give a 50/50 chance or just always succeed unless we want to test denied.
    // For a happy path prototype, always succeed. 
    setIsFading(true);
    setTimeout(() => {
      onContinue(false);
    }, 250);
  };

  const handleManualPick = () => {
    // Simulate opening picker
    setIsFading(true);
    setTimeout(() => {
      onContinue(true);
    }, 250);
  };

  const handleDenySim = () => {
    setPermissionState('denied');
  };

  return (
    <div className={`absolute inset-0 bg-brand-cream flex flex-col transition-opacity duration-[250ms] ${isFading ? 'opacity-0' : (isVisible ? 'opacity-100' : 'opacity-0')}`}>
      
      {/* Invisible Back Button (spec says swipe back to S1, we can add a subtle button for web) */}
      <div className="absolute top-12 left-4 z-10">
        <button onClick={onBack} className="p-2 text-brand-ink active:scale-95 transition-all">
          <ArrowLeft size={28} strokeWidth={2.5} />
        </button>
      </div>

      {/* Hero Visual */}
      <div className="flex-1 max-h-[45vh] relative flex items-center justify-center overflow-hidden">
        {/* Abstract suggestion of photos assembling, sticker style */}
        <div className="relative w-full h-full flex items-center justify-center mt-12">
          
          {/* Sparkles */}
          <div className="absolute top-1/4 left-1/4 text-brand-sun">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>
          </div>
          <div className="absolute bottom-1/4 right-1/4 text-brand-sun scale-75">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>
          </div>
          
          <div className="relative w-48 h-48">
            <div className="absolute inset-0 bg-brand-cream-sunk sticker-outline sticker-shadow rounded-[20px] rounded-tl-[24px] rounded-br-[22px] rotate-[-8deg] translate-x-[-24px] translate-y-[12px] flex items-center justify-center" />
            <div className="absolute inset-0 bg-brand-cream-sunk sticker-outline sticker-shadow rounded-[18px] rounded-tr-[24px] rotate-[6deg] translate-x-[20px] translate-y-[-8px] flex items-center justify-center" />
            
            <div className="absolute inset-0 bg-brand-park sticker-outline sticker-shadow rounded-[22px] rounded-bl-[26px] flex items-center justify-center">
              <Images className="w-16 h-16 text-brand-ink" strokeWidth={2.5} />
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex flex-col px-5 pb-8 z-10">
        
        {permissionState === 'idle' ? (
          <>
            <h1 className="font-paw-display text-[34px] font-bold text-brand-ink text-left mb-4 leading-[1.05] tracking-[-0.015em]">
              Let's build<br />{petName}'s story
            </h1>
            <p className="font-paw-body text-[17px] text-brand-ink text-left mb-8 leading-[1.45]">
              We'll look through your photos to find {petName}, then turn them into a video. Everything stays on your phone.
            </p>
          </>
        ) : (
          <>
            <h1 className="font-paw-display text-[34px] font-bold text-brand-ink text-left mb-4 leading-[1.05] tracking-[-0.015em]">
              No problem — pick a few favorites of {petName}.
            </h1>
            <p className="font-paw-body text-[17px] text-brand-ink text-left mb-8 leading-[1.45]">
              Choose the photos yourself to build the story.
            </p>
          </>
        )}

        {/* Privacy Microline */}
        <div className="flex items-center space-x-2 text-brand-ink-60 font-paw-body text-[14px] font-medium mb-8">
          <Lock size={16} strokeWidth={2.5} />
          <span>Nothing leaves your device.</span>
        </div>

        {/* Actions */}
        <div className="space-y-4">
          {permissionState === 'idle' ? (
            <>
              <button
                onClick={handlePrimary}
                className="w-full py-4 rounded-full bg-brand-fetch text-brand-ink font-bold font-paw-body text-[17px] sticker-outline sticker-shadow active:sticker-pressed transition-all duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]"
              >
                Find {petName}'s photos
              </button>
              <button
                onClick={handleManualPick}
                className="w-full py-4 text-brand-ink-60 font-bold font-paw-body text-[17px] underline active:scale-95 transition-transform"
              >
                Choose photos myself
              </button>
            </>
          ) : (
            <button
              onClick={handleManualPick}
              className="w-full py-4 rounded-full bg-brand-fetch text-brand-ink font-bold font-paw-body text-[17px] sticker-outline sticker-shadow active:sticker-pressed transition-all duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]"
            >
              Choose photos myself
            </button>
          )}
        </div>
        
        {/* Secret Deny button for simulation/testing */}
        {permissionState === 'idle' && (
           <button onClick={handleDenySim} className="absolute top-12 right-4 text-[10px] text-brand-ink/20 p-2 font-paw-body">
             (Simulate Deny)
           </button>
        )}

      </div>

    </div>
  );
}
