import { useState, useEffect, useRef } from 'react';

interface S3Props {
  petName: string;
  onComplete: () => void;
}

const MOCK_IMAGES = [
  'https://images.unsplash.com/photo-1543466835-00a7907e9de1?auto=format&fit=crop&q=80&w=200&h=200',
  'https://images.unsplash.com/photo-1517849845537-4d257902454a?auto=format&fit=crop&q=80&w=200&h=200',
  'https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?auto=format&fit=crop&q=80&w=200&h=200',
  'https://images.unsplash.com/photo-1510771463146-e89e6e86560e?auto=format&fit=crop&q=80&w=200&h=200',
  'https://images.unsplash.com/photo-1537151608804-ea2f1d7240a5?auto=format&fit=crop&q=80&w=200&h=200',
  'https://images.unsplash.com/photo-1583337130417-3346a1be7dee?auto=format&fit=crop&q=80&w=200&h=200',
  'https://images.unsplash.com/photo-1505628346881-b72b27e84530?auto=format&fit=crop&q=80&w=200&h=200',
];

interface Thumbnail {
  id: number;
  url: string;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  isOld: boolean;
}

/**
 * The folder standing in for the photo library. The backend scans it, so anything dropped in
 * here shows up in the flow: this is what the OS permission grant hands over on device.
 */
const LIBRARY_DIR =
  (import.meta as any).env?.VITE_PET_DIR ??
  "./photos";

export default function S3Scan({ petName, onComplete }: S3Props) {
  // Real thumbnails from the real scan, with the stock ones as a fallback so the demo still
  // runs if the backend is not up.
  const [libraryUrls, setLibraryUrls] = useState<string[]>(MOCK_IMAGES);
  useEffect(() => {
    let live = true;
    fetch("/api/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: LIBRARY_DIR }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (live && Array.isArray(d?.items) && d.items.length > 0) {
          setLibraryUrls(d.items.map((i: any) => i.url));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const [phase, setPhase] = useState<'initializing' | 'discovering' | 'converging'>('initializing');
  const [counter, setCounter] = useState(0);
  const [statusIndex, setStatusIndex] = useState(0);
  const [thumbnails, setThumbnails] = useState<Thumbnail[]>([]);
  
  const statusLines = [
    "Reading your library…",
    `Looking for ${petName}…`,
    `Found ${petName} in 2022…`,
    "Sorting by date…",
    "Picking the best moments…",
    "Almost ready…"
  ];

  // Status rotation
  useEffect(() => {
    if (phase !== 'discovering') return;
    
    const interval = setInterval(() => {
      setStatusIndex(prev => {
        if (prev < statusLines.length - 2) return prev + 1;
        return prev; // Hold on "Picking the best moments" until converge
      });
    }, 1800);
    return () => clearInterval(interval);
  }, [phase]);

  // Discovering logic
  useEffect(() => {
    // Start discovering after 600ms initializing
    const initTimer = setTimeout(() => {
      setPhase('discovering');
    }, 600);

    return () => clearTimeout(initTimer);
  }, []);

  useEffect(() => {
    if (phase !== 'discovering') return;

    let arrivalCount = 0;
    const maxThumbnails = 24;
    const maxTotalFound = Math.floor(Math.random() * 150) + 200; // 200-350

    const arrivalInterval = setInterval(() => {
      arrivalCount++;
      
      // Update counter - make it climb faster than arrivals to show we are scanning fast
      setCounter(prev => Math.min(prev + Math.floor(Math.random() * 5) + 1, maxTotalFound));

      // Add thumbnail
      const newThumb: Thumbnail = {
        id: Date.now() + Math.random(),
        url: libraryUrls[Math.floor(Math.random() * libraryUrls.length)],
        x: (Math.random() - 0.5) * 200, // spread X
        y: (Math.random() - 0.5) * 200, // spread Y
        rotation: (Math.random() - 0.5) * 8, // +/- 4 degrees
        scale: 1,
        isOld: false
      };

      setThumbnails(prev => {
        const next = [...prev, newThumb];
        if (next.length > maxThumbnails) {
          // Mark older ones to shrink/fade
          return next.map((t, i) => ({
            ...t,
            isOld: i < next.length - maxThumbnails
          })).slice(next.length - maxThumbnails - 5); // Keep a few old ones for transition
        }
        return next;
      });

      // End condition
      if (arrivalCount > 35) { // ~5-6 seconds of arrivals
        clearInterval(arrivalInterval);
        setPhase('converging');
        setStatusIndex(statusLines.length - 1); // "Almost ready..."
      }

    }, 150); // 150ms per arrival

    return () => clearInterval(arrivalInterval);
  }, [phase]);

  // Converging transition
  useEffect(() => {
    if (phase === 'converging') {
      const timer = setTimeout(() => {
        onComplete();
      }, 1200); // 1.2s converge phase
      return () => clearTimeout(timer);
    }
  }, [phase, onComplete]);


  return (
    <div className="absolute inset-0 bg-brand-cream flex flex-col items-center justify-between py-24 z-20">
      
      {/* Top spacing */}
      <div className="h-10"></div>

      {/* Thumbnail Field */}
      <div className="relative w-full h-[400px] flex items-center justify-center">
        
        {phase === 'initializing' && (
          <div className="w-24 h-24 rounded-[20px] bg-brand-cream-sunk sticker-outline border-dashed border-brand-ink/30 animate-pulse" />
        )}

        {thumbnails.map((t, i) => {
          // In converging, pull them all to 0,0, rotate 0, scale down slightly
          const isConverging = phase === 'converging';
          const finalX = isConverging ? 0 : t.x;
          const finalY = isConverging ? 0 : t.y;
          const finalRot = isConverging ? 0 : t.rotation;
          const finalScale = isConverging ? 1.2 : (t.isOld ? 0.8 : t.scale);
          const finalOpacity = isConverging ? (i === thumbnails.length - 1 ? 1 : 0) : (t.isOld ? 0.3 : 1);
          const zIndex = i;

          return (
            <div
              key={t.id}
              className={`absolute w-32 h-32 bg-brand-cream p-1 sticker-outline sticker-shadow rounded-[20px] pointer-events-none transition-all ${isConverging ? 'duration-[500ms] ease-in-out' : 'duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]'}`}
              style={{
                transform: `translate(${finalX}px, ${finalY}px) rotate(${finalRot}deg) scale(${finalScale})`,
                opacity: finalOpacity,
                zIndex: zIndex,
                animation: !isConverging && i === thumbnails.length - 1 ? 'thumbnail-arrive 260ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards' : 'none'
              }}
            >
              <div className="w-full h-full rounded-[14px] overflow-hidden">
                <img src={t.url} alt="" className="w-full h-full object-cover" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Counter & Status */}
      <div className={`flex flex-col items-center transition-opacity duration-300 ${phase === 'converging' ? 'opacity-0' : 'opacity-100'}`}>
        <div className="text-[44px] font-paw-mono font-medium text-brand-fetch tabular-nums leading-none mb-2">
          {counter}
        </div>
        <div className="text-brand-ink-60 font-paw-body text-[14px] mb-8">
          photos found
        </div>

        <div className="h-6 relative w-full flex justify-center">
          {statusLines.map((line, i) => (
            <div
              key={i}
              className={`absolute text-brand-ink-60 font-paw-body text-[14px] transition-opacity duration-200 ${i === statusIndex ? 'opacity-100' : 'opacity-0'}`}
            >
              {line}
            </div>
          ))}
        </div>
      </div>

      <style>{`
        @keyframes thumbnail-arrive {
          0% { 
            transform: translate(${thumbnails[thumbnails.length-1]?.x}px, ${thumbnails[thumbnails.length-1]?.y}px) rotate(${thumbnails[thumbnails.length-1]?.rotation}deg) scale(0.90); 
            box-shadow: 0px 0px 0px var(--color-brand-ink);
          }
          60% { 
            transform: translate(${thumbnails[thumbnails.length-1]?.x}px, ${thumbnails[thumbnails.length-1]?.y}px) rotate(${thumbnails[thumbnails.length-1]?.rotation}deg) scale(1.04); 
          }
          100% { 
            transform: translate(${thumbnails[thumbnails.length-1]?.x}px, ${thumbnails[thumbnails.length-1]?.y}px) rotate(${thumbnails[thumbnails.length-1]?.rotation}deg) scale(1); 
            box-shadow: 0px 4px 0px var(--color-brand-ink);
          }
        }
      `}</style>
    </div>
  );
}
