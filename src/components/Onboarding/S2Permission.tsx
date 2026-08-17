import { useState, useEffect } from 'react';
import { Lock, ArrowLeft } from 'lucide-react';

interface S2Props {
  petName: string;
  /** `dir` is the folder to scan; undefined means "whatever the server already has". */
  onContinue: (manualSet: boolean, dir?: string) => void;
  onBack: () => void;
}

/** What `/api/list` answers with — enough to say what is in a folder before committing to it. */
interface Listing {
  dir: string;
  items: { kind: "photo" | "video" }[];
}

export default function S2Permission({ petName, onContinue, onBack }: S2Props) {
  const [permissionState, setPermissionState] = useState<'idle' | 'denied'>('idle');
  const [isFading, setIsFading] = useState(false);
  const [isVisible, setIsVisible] = useState(false);

  /**
   * The folder picker.
   *
   * A browser cannot hand a server a directory path, and this demo's "photo library" is a
   * real folder on the machine running the backend — so the honest control is a path field,
   * checked against the actual filesystem before the flow commits to it. This is the piece
   * that makes the pipeline demonstrable on someone else's pet: point it anywhere, watch it
   * scan, get a montage of those photos.
   */
  const [picking, setPicking] = useState(false);
  const [dir, setDir] = useState('');
  const [listing, setListing] = useState<Listing | null>(null);
  const [checking, setChecking] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);

  useEffect(() => {
    // Fade in on mount
    requestAnimationFrame(() => {
      setIsVisible(true);
    });
  }, []);

  /** Prefill with the folder the backend last scanned — the fastest path to a live demo. */
  useEffect(() => {
    if (!picking || dir) return;
    fetch('/api/health')
      .then((r) => r.json())
      .then((h) => h?.dir && setDir(h.dir))
      .catch(() => {});
  }, [picking]);

  /** Debounced so typing a long path does not fire a readdir per keystroke. */
  useEffect(() => {
    const path = dir.trim();
    if (!picking || !path) { setListing(null); setDirError(null); return; }
    setChecking(true);
    const timer = setTimeout(() => {
      fetch('/api/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: path }),
      })
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) throw new Error(d?.error ?? 'could not read that folder');
          setListing(d);
          setDirError(null);
        })
        .catch((e) => { setListing(null); setDirError(e.message); })
        .finally(() => setChecking(false));
    }, 400);
    return () => clearTimeout(timer);
  }, [dir, picking]);

  const go = (manual: boolean, chosen?: string) => {
    setIsFading(true);
    setTimeout(() => onContinue(manual, chosen), 250);
  };

  const handlePrimary = () => go(false);

  const handleManualPick = () => {
    // Opens the path field rather than leaving immediately — the whole point is choosing.
    setPermissionState('idle');
    setPicking(true);
  };

  const photos = listing?.items.filter((i) => i.kind === 'photo').length ?? 0;
  const videos = listing?.items.filter((i) => i.kind === 'video').length ?? 0;
  const usable = listing !== null && listing.items.length > 0;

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

      {/* Content leads, the picture follows — the DS section-header order. */}
      <div className="flex flex-col flex-1 px-6 pt-24 pb-8 z-10 overflow-y-auto no-scrollbar">

        <div className="paw-eyebrow mb-3">Build {petName}'s story</div>
        {permissionState === 'idle' ? (
          <>
            <h1 className="paw-display mb-4">
              Your camera roll already holds so much of {petName}.
            </h1>
            <p className="paw-lead mb-2">
              Let Pawcast find {petName}'s photos and turn them into their first memory film.
            </p>
          </>
        ) : (
          <>
            <h1 className="paw-display mb-4">No problem — pick a few favourites.</h1>
            <p className="paw-lead mb-2">
              Choose the photos yourself and we'll build {petName}'s story from those.
            </p>
          </>
        )}

        {/*
          * The illustration: a fanned stack of frames falling into a play button — the whole
          * product in one drawing, photos becoming a film. Line art in ink on cream rather
          * than a filled block, so it reads as a diagram of the promise instead of competing
          * with the real photography two screens later.
          */}
        {!picking && (
          <div className="relative mx-auto my-7 w-[220px] h-[190px] shrink-0" aria-hidden="true">
            {[
              'rotate-[-9deg] translate-x-[-14px] translate-y-[6px]',
              'rotate-[4deg]  translate-x-[10px] translate-y-[-2px]',
              'rotate-[-2deg] translate-x-[-2px] translate-y-[16px]',
            ].map((t, i) => (
              <div
                key={i}
                className={`absolute left-1/2 top-2 -ml-[68px] w-[136px] h-[86px] rounded-[16px] bg-brand-cream sticker-outline ${t}`}
                style={{ zIndex: 3 - i }}
              />
            ))}
            {/* The dashed path from the last frame down into the play button. */}
            <svg className="absolute inset-0 w-full h-full" viewBox="0 0 220 190" fill="none">
              <path
                d="M96 120 C 96 150, 118 148, 122 158"
                stroke="var(--color-brand-forest-paw)" strokeWidth="2.5"
                strokeLinecap="round" strokeDasharray="5 7"
              />
            </svg>
            <div className="absolute left-[104px] bottom-0 w-[52px] h-[52px] rounded-full bg-brand-forest-paw sticker-outline flex items-center justify-center">
              <div className="w-0 h-0 border-t-[9px] border-t-transparent border-l-[14px] border-l-brand-cream border-b-[9px] border-b-transparent ml-[3px]" />
            </div>
            {/* Motion ticks, the sticker language's "this just happened" marks. */}
            <svg className="absolute inset-0 w-full h-full" viewBox="0 0 220 190" fill="none"
                 stroke="var(--color-brand-forest-paw)" strokeWidth="2.5" strokeLinecap="round">
              <path d="M182 34 l10 -7 M186 52 l11 -1 M176 18 l6 -9" />
              <path d="M38 44 l-10 -7 M34 62 l-11 -1" />
            </svg>
          </div>
        )}

        {/* Privacy, on its own quiet surface rather than loose in the column. */}
        <div className="flex items-center justify-center space-x-2 rounded-[14px] bg-brand-cream-sunk px-4 py-3 mb-5">
          <Lock size={15} strokeWidth={2.75} className="text-brand-ink" />
          <span className="font-paw-body font-bold text-[14px] text-brand-ink">
            Nothing leaves your device.
          </span>
        </div>

        {/* Actions */}
        <div className="space-y-4 mt-auto">
          {picking ? (
            <>
              {/* The path field. Body-size type per the DS's floor rule, ink sticker border,
                  and a live count underneath so the folder is confirmed before it is used. */}
              <label className="block font-paw-body text-[14px] font-bold text-brand-ink-60">
                Folder with {petName}'s photos
              </label>
              <input
                autoFocus
                value={dir}
                onChange={(e) => setDir(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && usable) go(true, listing!.dir); }}
                placeholder="/path/to/photos"
                spellCheck={false}
                className="w-full px-4 py-3 rounded-[16px] bg-brand-cream-sunk text-brand-ink font-paw-body text-[15px] border-[2.5px] border-brand-ink outline-none focus:border-brand-fetch transition-colors"
              />

              <div className="min-h-[24px] font-paw-body text-[14px]">
                {checking && <span className="text-brand-ink-60">checking…</span>}
                {!checking && dirError && <span className="text-brand-ember font-bold">{dirError}</span>}
                {!checking && !dirError && listing && (
                  <span className={usable ? 'text-brand-park font-bold' : 'text-brand-ink-60'}>
                    {usable
                      ? `${photos.toLocaleString()} photo${photos === 1 ? '' : 's'}` +
                        `${videos ? ` · ${videos} video${videos === 1 ? '' : 's'}` : ''} found`
                      : 'no photos or videos in that folder'}
                  </span>
                )}
              </div>

              <button
                onClick={() => go(true, listing!.dir)}
                disabled={!usable}
                className="paw-cta disabled:pointer-events-none"
              >
                Scan this folder
              </button>
              <button
                onClick={() => { setPicking(false); setDirError(null); }}
                className="paw-quiet w-full py-2 active:scale-95 transition-transform"
              >
                Back
              </button>
            </>
          ) : permissionState === 'idle' ? (
            <>
              <button
                onClick={handlePrimary}
                className="paw-cta"
              >
                Find {petName}'s photos
              </button>
              <button
                onClick={handleManualPick}
                className="paw-quiet w-full py-3 active:scale-95 transition-transform"
              >
                Choose a folder…
              </button>
            </>
          ) : (
            <button
              onClick={handleManualPick}
              className="paw-cta"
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
