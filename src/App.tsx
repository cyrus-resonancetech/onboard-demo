import { useState, useEffect } from 'react';
import BottomNav from './components/BottomNav';
import Feed from './components/Feed';
import Diary from './components/Diary';
import Capture from './components/Capture';
import Pets from './components/Pets';
import Profile from './components/Profile';
import OnboardingFlow from './components/Onboarding';
import WrappedDeck from './components/Wrapped';

export default function App() {
  const [activeTab, setActiveTab] = useState('feed');
  const [isOnboardingComplete, setIsOnboardingComplete] = useState(true);
  const [isInitializing, setIsInitializing] = useState(true);
  /** The Wrapped deck overlay: openable from the Feed banner or the onboarding S5 sheet. */
  const [wrapped, setWrapped] = useState<{ period: string; source: string } | null>(null);
  const openWrapped = (period: string, source: string) => setWrapped({ period, source });

  useEffect(() => {
    // Check if onboarding was completed
    const completed = localStorage.getItem('onboardingCompleted') === 'true';
    setIsOnboardingComplete(completed);
    setIsInitializing(false);

    // Notification deep link: ?wrapped=all | ?wrapped=2026-08 lands directly on the deck,
    // no home-screen detour — the notification names the payoff and this is the payoff.
    const period = new URLSearchParams(window.location.search).get('wrapped');
    if (period) setWrapped({ period, source: 'deeplink' });
  }, []);

  const handleOnboardingComplete = () => {
    localStorage.setItem('onboardingCompleted', 'true');
    setIsOnboardingComplete(true);
  };

  if (isInitializing) return null;

  return (
    <div className="flex justify-center items-center min-h-screen bg-app-bg sm:bg-white sm:py-8 text-brand-forest">
      {/*
        * The phone shell keeps a phone's proportions, always.
        *
        * It used to be `max-w-[393px]` with `h-[100dvh]`, and the 852px height only applied
        * at the `sm:` breakpoint — so in any window narrower than 640px the frame became 393
        * wide by however tall the browser happened to be. On a tall window that is a letterbox
        * far narrower than any handset, which throws off every layout decision inside it,
        * because a screen designed against 393×852 is being asked to fill 393×1100.
        *
        * 393×852 is the iPhone 14/15 Pro logical size. Only ONE dimension may be asserted or
        * the ratio drifts the moment a cap bites: `max-w` and `max-h` together gave 393×828
        * (2.107) on a short window and 380×700 (1.842) on a small one, because each clamp
        * fired without the other recomputing. So width is the single driver — the smallest of
        * the design width, what the window is wide enough for, and what the window is *tall*
        * enough for — and `aspect-ratio` derives the height. The shape can then never be
        * anything but a phone's.
        */}
      <div
        className="relative bg-app-bg overflow-hidden flex flex-col shadow-2xl sm:rounded-[40px] sm:border-[8px] border-white ring-1 ring-black/5"
        style={{
          width: 'min(393px, 100vw, calc((100dvh - 1rem) * 393 / 852))',
          aspectRatio: '393 / 852',
        }}
      >
        
        {!isOnboardingComplete ? (
          <OnboardingFlow onComplete={handleOnboardingComplete} onOpenWrapped={openWrapped} />
        ) : (
          <>
            <main className="flex-1 relative overflow-hidden">
              <div className={`absolute inset-0 transition-opacity duration-300 ${activeTab === 'feed' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'}`}>
                <Feed onOpenWrapped={openWrapped} />
              </div>
              <div className={`absolute inset-0 transition-opacity duration-300 ${activeTab === 'diary' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'}`}>
                <Diary />
              </div>
              <div className={`absolute inset-0 transition-opacity duration-300 ${activeTab === 'capture' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'}`}>
                <Capture />
              </div>
              <div className={`absolute inset-0 transition-opacity duration-300 ${activeTab === 'pets' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'}`}>
                <Pets />
              </div>
              <div className={`absolute inset-0 transition-opacity duration-300 ${activeTab === 'profile' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'}`}>
                <Profile />
              </div>
            </main>

            <div className="shrink-0 z-50">
              <BottomNav activeTab={activeTab} setActiveTab={setActiveTab} />
            </div>
          </>
        )}

        {wrapped && (
          <WrappedDeck
            petName={localStorage.getItem('petName') ?? 'your pet'}
            period={wrapped.period}
            source={wrapped.source}
            onClose={() => setWrapped(null)}
          />
        )}
      </div>
    </div>
  );
}
