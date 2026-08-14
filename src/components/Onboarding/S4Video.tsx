import { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX, Share2, RotateCcw, ArrowRight } from 'lucide-react';

interface S4Props {
  petName: string;
  onComplete: () => void;
}

export default function S4Video({ petName, onComplete }: S4Props) {
  const [videoState, setVideoState] = useState<'pre-roll' | 'playing' | 'paused' | 'complete'>('pre-roll');
  const [isMuted, setIsMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showChrome, setShowChrome] = useState(true);
  const [s5State, setS5State] = useState<'hidden' | 'entry' | 'exporting' | 'shared'>('hidden');
  const [phaseBProgress, setPhaseBProgress] = useState<'running' | 'complete'>('running');

  const videoRef = useRef<HTMLVideoElement>(null);
  const chromeTimeoutRef = useRef<NodeJS.Timeout>();

  const SAMPLE_VIDEO = "https://pawcastcam.com/assets/videos/zzXgqMDhlzk.mp4"; // Using a sample video

  // Pre-roll to playing
  useEffect(() => {
    const timer = setTimeout(() => {
      setVideoState('playing');
      videoRef.current?.play();
    }, 400);
    return () => clearTimeout(timer);
  }, []);

  // Chrome fade behavior
  useEffect(() => {
    if (videoState === 'playing' && showChrome) {
      chromeTimeoutRef.current = setTimeout(() => {
        setShowChrome(false);
      }, 2000);
    }
    return () => clearTimeout(chromeTimeoutRef.current);
  }, [videoState, showChrome]);

  // Phase B simulation
  useEffect(() => {
    if (videoState === 'complete') {
      const timer = setTimeout(() => {
        setPhaseBProgress('complete');
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [videoState]);

  const handleTimeUpdate = () => {
    if (!videoRef.current) return;
    const p = (videoRef.current.currentTime / videoRef.current.duration) * 100;
    setProgress(p);
  };

  const handleEnded = () => {
    setVideoState('complete');
    setS5State('entry');
    // In a real app, video ends and holds on last frame. HTML5 video naturally does this.
  };

  const handleScreenTap = () => {
    if (videoState === 'complete') return;
    setShowChrome(true);
  };

  const handlePressIn = () => {
    if (videoState === 'playing') {
      videoRef.current?.pause();
      setVideoState('paused');
      setShowChrome(true);
    }
  };

  const handlePressOut = () => {
    if (videoState === 'paused') {
      videoRef.current?.play();
      setVideoState('playing');
    }
  };

  const handleMuteToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsMuted(!isMuted);
    setShowChrome(true);
  };

  const handleShare = () => {
    setS5State('exporting');
    setTimeout(() => {
      // Simulate native share sheet
      setS5State('shared');
    }, 1500);
  };

  const handleReplay = () => {
    setS5State('hidden');
    setVideoState('playing');
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
      videoRef.current.play();
    }
  };

  return (
    <div 
      className="absolute inset-0 bg-brand-ink z-30 font-paw-body"
      onClick={handleScreenTap}
      onPointerDown={handlePressIn}
      onPointerUp={handlePressOut}
      onPointerLeave={handlePressOut}
    >
      
      {/* Video Player */}
      <video
        ref={videoRef}
        src={SAMPLE_VIDEO}
        muted={isMuted}
        playsInline
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        className={`w-full h-full object-cover transition-opacity duration-300 ${videoState === 'paused' ? 'opacity-70' : 'opacity-100'}`}
        style={{ pointerEvents: 'none' }}
      />

      {/* Play indicator when paused */}
      {videoState === 'paused' && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-16 h-16 rounded-full bg-brand-ink/50 backdrop-blur-md flex items-center justify-center">
            <div className="w-0 h-0 border-t-[10px] border-t-transparent border-l-[16px] border-l-brand-cream border-b-[10px] border-b-transparent ml-1" />
          </div>
        </div>
      )}

      {/* Chrome */}
      {videoState !== 'complete' && (
        <div className={`absolute inset-0 pointer-events-none transition-opacity duration-500 ${showChrome ? 'opacity-100' : 'opacity-30'}`}>
          
          {/* Date stamp (bookends) */}
          {(progress < 15 || progress > 85) && (
            <div className="absolute bottom-10 left-5 font-paw-mono text-[13px] text-brand-sun tracking-[0.04em]" style={{ textShadow: '0 2px 0 var(--color-brand-ink)' }}>
              12 AUG 2024
            </div>
          )}

          {/* Mute toggle */}
          <button 
            onClick={handleMuteToggle}
            className="absolute top-12 right-4 p-2 text-brand-cream/90 pointer-events-auto active:scale-95 transition-transform"
          >
            {isMuted ? <VolumeX size={28} strokeWidth={2.5} /> : <Volume2 size={28} strokeWidth={2.5} />}
          </button>

          {/* Progress line */}
          <div className="absolute bottom-5 left-5 right-5 h-[2px] bg-brand-sun/40 overflow-hidden">
            <div 
              className="h-full bg-brand-sun transition-all duration-100 ease-linear"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {/* S5 Share Overlay */}
      <div 
        className={`absolute bottom-0 left-0 right-0 p-6 pt-10 pb-10 bg-brand-cream rounded-t-[28px] border-t-[2.5px] border-brand-ink transition-transform duration-[350ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] z-50 flex flex-col pointer-events-auto ${s5State !== 'hidden' ? 'translate-y-0' : 'translate-y-full'}`}
      >
        
        {/* Phase B Progress Row */}
        <div className="mb-8">
          {phaseBProgress === 'running' ? (
            <div className="flex flex-col space-y-3">
              <div className="flex items-center justify-between text-brand-ink-60 font-paw-body text-[14px]">
                <span>Still looking…</span>
                <span>340 more</span>
              </div>
              <div className="h-[6px] w-full bg-brand-ink-12 rounded-full overflow-hidden">
                 <div className="h-full bg-brand-park w-2/3 animate-pulse rounded-full" />
              </div>
            </div>
          ) : (
            <button className="flex items-center space-x-2 text-brand-ink font-bold text-[14px] px-4 py-2 rounded-full active:scale-95 transition-transform">
              <span>See {petName}'s full story</span>
              <ArrowRight size={16} strokeWidth={2.5} />
            </button>
          )}
        </div>

        <button
          onClick={handleShare}
          disabled={s5State === 'exporting'}
          className="w-full py-4 rounded-full bg-brand-fetch text-brand-ink font-bold font-paw-body text-[17px] mb-4 flex items-center justify-center space-x-2 sticker-outline sticker-shadow active:sticker-pressed transition-all duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] relative overflow-hidden"
        >
          {s5State === 'exporting' ? (
            <span className="animate-pulse">Preparing export...</span>
          ) : (
            <>
              <Share2 size={24} strokeWidth={2.5} />
              <span>Share {petName}'s story</span>
            </>
          )}
          {/* Progress bar for export */}
          {s5State === 'exporting' && (
            <div className="absolute bottom-0 left-0 h-1 bg-brand-ink-12 w-full">
              <div className="h-full bg-brand-ink animate-[export-progress_1.5s_ease-out_forwards]" />
            </div>
          )}
        </button>

        <button
          onClick={handleReplay}
          className="w-full py-4 rounded-full bg-brand-cream text-brand-ink font-bold font-paw-body text-[17px] mb-6 flex items-center justify-center space-x-2 sticker-outline sticker-shadow active:sticker-pressed transition-all duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]"
        >
          <RotateCcw size={24} strokeWidth={2.5} />
          <span>Watch again</span>
        </button>

        <button
          onClick={onComplete}
          className="w-full py-2 text-brand-ink-60 font-paw-body text-[17px] active:scale-95 transition-transform"
        >
          Go to App Home
        </button>

        <button
          onClick={() => {
            localStorage.removeItem('onboardingCompleted');
            localStorage.removeItem('petName');
            localStorage.removeItem('petSpecies');
            window.location.reload();
          }}
          className="w-full py-2 mt-2 text-brand-ink-60/70 font-paw-body text-[14px] underline active:scale-95 transition-transform"
        >
          Restart Onboarding Flow
        </button>
      </div>

      <style>{`
        @keyframes export-progress {
          0% { width: 0%; }
          100% { width: 100%; }
        }
      `}</style>
    </div>
  );
}
