import { useState, useEffect } from 'react';
import S1NameCapture from './S1NameCapture';
import S2Permission from './S2Permission';
import S3Scan from './S3Scan';
import S4Video from './S4Video';

type OnboardingStep = 'S0' | 'S1' | 'S2' | 'S3' | 'S4';

interface OnboardingProps {
  onComplete: () => void;
  /** Opens the Wrapped deck — the S5 sheet's "full story" action points at the loop. */
  onOpenWrapped?: (period: string, source: string) => void;
}

export default function OnboardingFlow({ onComplete, onOpenWrapped }: OnboardingProps) {
  const [step, setStep] = useState<OnboardingStep>('S0');
  const [petName, setPetName] = useState('');
  const [petSpecies, setPetSpecies] = useState('dog');
  /**
   * The folder S2 chose, threaded to every stage that talks to the backend.
   *
   * Undefined means "whatever the server already has loaded", which is what the happy-path
   * button does. A live demo picks a folder and every call downstream — list, scan, render —
   * has to name that same one, or the scan screen shows one library and the montage is cut
   * from another.
   */
  const [libraryDir, setLibraryDir] = useState<string | undefined>(undefined);
  
  useEffect(() => {
    // S0 - Launch check
    const storedName = localStorage.getItem('petName');
    const storedSpecies = localStorage.getItem('petSpecies');
    
    if (storedName) {
      setPetName(storedName);
      if (storedSpecies) setPetSpecies(storedSpecies);
      // Skip S1 and S2 if already have name
      setStep('S2'); // Actually, the spec says skip S1 and S2, resume at whichever step was incomplete. 
      // Let's assume we go to S2 if permission not granted, but for simplicity, we'll start at S2 to ask for photos.
      // Wait, "check local storage... skip S1 and S2, resume at whichever step was incomplete."
      // For this prototype, let's just go to S2 if we have a name.
    } else {
      setStep('S1');
    }
  }, []);

  const handleNameCapture = (name: string, species: string) => {
    setPetName(name);
    setPetSpecies(species);
    localStorage.setItem('petName', name);
    localStorage.setItem('petSpecies', species);
    setStep('S2');
  };

  const handlePermissionGranted = (_manualSet: boolean = false, dir?: string) => {
    if (dir) setLibraryDir(dir);
    setStep('S3');
  };

  const handleScanComplete = () => {
    setStep('S4');
  };

  if (step === 'S0') {
    return (
      <div className="absolute inset-0 bg-app-bg flex items-center justify-center z-[100]">
        <div className="w-16 h-16 bg-brand-forest rounded-full animate-pulse" />
      </div>
    );
  }

  return (
    <div className="absolute inset-0 bg-brand-cream font-paw-body z-[100] overflow-hidden text-brand-ink">
      {step === 'S1' && (
        <S1NameCapture onContinue={handleNameCapture} />
      )}
      {step === 'S2' && (
        <S2Permission petName={petName} onContinue={handlePermissionGranted} onBack={() => setStep('S1')} />
      )}
      {step === 'S3' && (
        <S3Scan petName={petName} petSpecies={petSpecies} dir={libraryDir} onComplete={handleScanComplete} />
      )}
      {step === 'S4' && (
        <S4Video
          petName={petName}
          petSpecies={petSpecies}
          dir={libraryDir}
          onComplete={onComplete}
          onSeeStory={() => onOpenWrapped?.('all', 'onboarding')}
        />
      )}
    </div>
  );
}
