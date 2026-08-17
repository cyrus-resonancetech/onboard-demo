import { useState, useEffect } from 'react';

interface S3Props {
  petName: string;
  petSpecies: string;
  /** The folder S2 chose. Falls back to the configured default when the flow skipped picking. */
  dir?: string;
  onComplete: () => void;
}

/** Stock photos, so the screen still animates if the backend is not up. */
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
 *
 * Resolved by the server relative to its own working directory, so `./photos` in the repo
 * root works out of the box. Point it elsewhere with `VITE_PET_DIR`, or ignore it entirely
 * and use the folder picker on the permission screen — which is what a live demo wants,
 * since it validates the path against the real filesystem before the scan starts.
 */
const LIBRARY_DIR = (import.meta as any).env?.VITE_PET_DIR ?? "./photos";

/**
 * A step that walks the whole library without ever landing twice.
 *
 * Picking at random from two thousand photos collides often enough to look like a short
 * loop, which reads as the app cycling a handful of images rather than reading everything.
 * A stride coprime with the length visits every index exactly once before repeating, so the
 * wall keeps showing new photographs for as long as the scan runs.
 */
function coverageStride(length: number): number {
  if (length < 3) return 1;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  let stride = Math.max(1, Math.floor(length / 24));
  while (stride < length && gcd(stride, length) !== 1) stride += 1;
  return stride >= length ? 1 : stride;
}

export default function S3Scan({ petName, petSpecies, dir, onComplete }: S3Props) {
  // A folder picked on S2 wins over the build-time default. That default used to be an
  // absolute path on one contributor's laptop, which is why this screen would scan nothing
  // and quietly move on for everybody else.
  const libraryDir = dir ?? LIBRARY_DIR;

  /**
   * The user's own photos, from a readdir rather than the measuring pass.
   *
   * The listing lands in milliseconds where the full scan takes minutes, so the wall shows
   * real photographs from the first arrival instead of stock cats while the backend works.
   */
  const [libraryUrls, setLibraryUrls] = useState<string[]>(MOCK_IMAGES);

  const [phase, setPhase] = useState<'initializing' | 'discovering' | 'converging'>('initializing');
  const [statusIndex, setStatusIndex] = useState(0);
  const [thumbnails, setThumbnails] = useState<Thumbnail[]>([]);

  /**
   * What the backend actually found, not a stopwatch.
   *
   * These used to be invented — the counter climbed by `Math.random()` toward a number
   * between 200 and 350, and the screen moved on after a fixed thirty-five arrivals. It
   * looked convincing and it was fiction; on a real 2,000-photo library it under-reported by
   * an order of magnitude, and it moved on whether or not there was anything worth cutting.
   */
  const [counter, setCounter] = useState(0);
  const [total, setTotal] = useState(0);
  const [checked, setChecked] = useState(0);
  const [years, setYears] = useState<Record<string, number>>({});
  const [readyToCut, setReadyToCut] = useState(false);

  const statusLines = [
    "Reading your library…",
    `Looking for ${petName}…`,
    `Found ${petName} in ${Object.keys(years).sort()[0] ?? '2022'}…`,
    "Sorting by date…",
    "Picking the best moments…",
    "Almost ready…",
  ];

  const yearList = Object.keys(years).sort();

  // The listing first: real thumbnails immediately.
  useEffect(() => {
    let live = true;
    fetch("/api/list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: libraryDir }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (live && Array.isArray(d?.items) && d.items.length > 0) {
          setLibraryUrls(d.items.map((i: any) => i.url));
        }
      })
      .catch(() => {});
    return () => { live = false; };
  }, [libraryDir]);

  // The measuring pass, and the story that rides alongside it. Both are fire-and-forget:
  // the scan reports through /api/scan/progress and the story is collected by S4.
  useEffect(() => {
    fetch("/api/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: libraryDir }),
    }).catch(() => {});

    // Kicked here rather than on S4 so the OpenAI call overlaps the scan instead of
    // following it — by the time there are clips to cut, the words are already written.
    fetch("/api/story", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ petName, species: petSpecies }),
    }).catch(() => {});
  }, [libraryDir]);

  // The real numbers.
  useEffect(() => {
    let live = true;
    const poll = setInterval(() => {
      fetch("/api/scan/progress")
        .then((r) => r.json())
        .then((p) => {
          if (!live) return;
          setCounter(p.libraryTotal ?? p.scanned ?? 0);
          setTotal(p.total ?? 0);
          setChecked(p.done ?? 0);
          if (p.years) setYears(p.years);
          if (p.meetsQualityFloor) setReadyToCut(true);
        })
        .catch(() => {});
    }, 700);
    return () => { live = false; clearInterval(poll); };
  }, []);

  // Discovering starts after a beat of initializing.
  useEffect(() => {
    const initTimer = setTimeout(() => setPhase('discovering'), 600);
    return () => clearTimeout(initTimer);
  }, []);

  // Status rotation.
  useEffect(() => {
    if (phase !== 'discovering') return;
    const interval = setInterval(() => {
      setStatusIndex((prev) => (prev < statusLines.length - 2 ? prev + 1 : prev));
    }, 1800);
    return () => clearInterval(interval);
  }, [phase]);

  // Thumbnails arriving. The counter is no longer driven from here: it reports what the
  // backend has actually measured, so the number on screen is the pass, not a stopwatch.
  useEffect(() => {
    if (phase !== 'discovering' || libraryUrls.length === 0) return;

    const maxThumbnails = 24;
    const stride = coverageStride(libraryUrls.length);
    let cursor = 0;
    let arrivals = 0;
    let live = true;

    const arrivalInterval = setInterval(() => {
      if (!live) return;
      const url = libraryUrls[cursor % libraryUrls.length];
      cursor += stride;
      arrivals += 1;

      const newThumb: Thumbnail = {
        id: Date.now() + Math.random(),
        url,
        x: (Math.random() - 0.5) * 200, // spread X
        y: (Math.random() - 0.5) * 200, // spread Y
        rotation: (Math.random() - 0.5) * 8, // +/- 4 degrees
        scale: 1,
        isOld: false,
      };

      setThumbnails((prev) => {
        const next = [...prev, newThumb];
        if (next.length > maxThumbnails) {
          return next
            .map((t, i) => ({ ...t, isOld: i < next.length - maxThumbnails }))
            .slice(next.length - maxThumbnails - 5);
        }
        return next;
      });

      /**
       * Leave when there is a montage worth watching, not after a fixed count.
       *
       * The backend decides that — enough good frames spread over enough months — and says
       * so through `meetsQualityFloor`. The arrival minimum only stops the screen flashing
       * past on a library the index has already measured, where the floor is true instantly.
       */
      if (readyToCut && arrivals >= 12) {
        clearInterval(arrivalInterval);
        setPhase('converging');
        setStatusIndex(statusLines.length - 1);
      }
    }, 150);

    return () => { live = false; clearInterval(arrivalInterval); };
  }, [phase, libraryUrls, readyToCut]);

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
    <div className="absolute inset-0 bg-brand-cream flex flex-col items-center justify-between py-20 z-20">

      {/* Top spacing */}
      <div className="h-6" />

      {/* Thumbnail Field */}
      <div className="relative w-full h-[360px] flex items-center justify-center">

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

          return (
            <div
              key={t.id}
              className={`absolute w-32 h-32 bg-brand-cream p-1 sticker-outline sticker-shadow rounded-[20px] pointer-events-none transition-all ${isConverging ? 'duration-[500ms] ease-in-out' : 'duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]'}`}
              style={{
                transform: `translate(${finalX}px, ${finalY}px) rotate(${finalRot}deg) scale(${finalScale})`,
                opacity: finalOpacity,
                zIndex: i,
                animation: !isConverging && i === thumbnails.length - 1 ? 'thumbnail-arrive 260ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards' : 'none',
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
          {counter.toLocaleString()}
        </div>
        <div className="text-brand-ink-60 font-paw-body text-[14px] mb-3">
          photos found
        </div>

        {/* The years, appearing as the timeline is read: proof the app has seen the whole
            history, and the first nostalgic beat — most people have forgotten how far back
            their own camera roll goes. */}
        <div className="flex items-center justify-center gap-2 mb-3 h-8">
          {yearList.map((y, i) => (
            <div
              key={y}
              className="px-3 py-1 rounded-full bg-brand-cream sticker-outline text-brand-ink font-paw-mono text-[12px] font-bold animate-fade-in"
              style={{ animationDelay: `${i * 350}ms`, animationFillMode: 'backwards' }}
            >
              {y}
            </div>
          ))}
        </div>

        {/* The sweep behind the count, so a long library reads as progress rather than a stall. */}
        <div className="text-brand-ink-60/60 font-paw-mono text-[12px] tabular-nums mb-4 h-4">
          {total > 0 ? `choosing from ${total} favourites · ${checked} checked` : ''}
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
