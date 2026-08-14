import { useState, useEffect } from 'react';
import BottomNav from './components/BottomNav';
import Feed from './components/Feed';
import Diary from './components/Diary';
import Capture from './components/Capture';
import Pets from './components/Pets';
import Profile from './components/Profile';
import OnboardingFlow from './components/Onboarding';

export default function App() {
  const [activeTab, setActiveTab] = useState('feed');
  const [isOnboardingComplete, setIsOnboardingComplete] = useState(true);
  const [isInitializing, setIsInitializing] = useState(true);

  useEffect(() => {
    // Check if onboarding was completed
    const completed = localStorage.getItem('onboardingCompleted') === 'true';
    setIsOnboardingComplete(completed);
    setIsInitializing(false);
  }, []);

  const handleOnboardingComplete = () => {
    localStorage.setItem('onboardingCompleted', 'true');
    setIsOnboardingComplete(true);
  };

  if (isInitializing) return null;

  return (
    <div className="flex justify-center min-h-screen bg-app-bg sm:bg-white sm:py-8 text-brand-forest">
      <div className="w-full max-w-[393px] bg-app-bg relative h-[100dvh] sm:h-[852px] sm:max-h-[90vh] overflow-hidden flex flex-col shadow-2xl sm:rounded-[40px] sm:border-[8px] border-white ring-1 ring-black/5">
        
        {!isOnboardingComplete ? (
          <OnboardingFlow onComplete={handleOnboardingComplete} />
        ) : (
          <>
            <main className="flex-1 relative overflow-hidden">
              <div className={`absolute inset-0 transition-opacity duration-300 ${activeTab === 'feed' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'}`}>
                <Feed />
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
      </div>
    </div>
  );
}
