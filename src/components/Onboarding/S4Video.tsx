import { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX, Share2, RotateCcw, ArrowRight } from 'lucide-react';

interface S4Props {
  petName: string;
  petSpecies: string;
  /** The folder S2 chose, so the montage is cut from the library the scan just walked. */
  dir?: string;
  onComplete: () => void;
  /** Opens the Wrapped deck over this sheet — the montage's closing loop, made tappable. */
  onSeeStory?: () => void;
}

export default function S4Video({ petName, petSpecies, dir, onComplete, onSeeStory }: S4Props) {
  const [videoState, setVideoState] = useState<'preview' | 'playing' | 'paused' | 'complete'>('preview');
  const [isMuted, setIsMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [showChrome, setShowChrome] = useState(true);
  const [s5State, setS5State] = useState<'hidden' | 'entry' | 'exporting' | 'shared'>('hidden');
  const [phaseBProgress, setPhaseBProgress] = useState<'running' | 'complete'>('running');

  const videoRef = useRef<HTMLVideoElement>(null);
  const chromeTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);

  /**
   * The montage, built by the backend from the folder S3 just scanned.
   *
   * This screen used to point at a hardcoded clip on a third-party host — which by now 404s,
   * so the payoff screen was a black rectangle. Worse than the dead link: even when it worked
   * it was somebody else's dog. `/api/render` cuts the real thing, so what plays here is the
   * selection engine's actual output over the user's own photos.
   */
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  /**
   * The story, shown while the cut is being made: the reveal starts before the video. The
   * title lands first, then the chapter lines tick past with their months — by the time the
   * montage opens on the same words, they already mean something.
   */
  const [story, setStory] = useState<{
    title: string;
    subtitle?: string;
    chapters?: { month: string; caption: string }[];
  } | null>(null);
  const [chapterIdx, setChapterIdx] = useState(0);
  /** Bumping this refires the render effect: the "Try again" button. */
  const [attempt, setAttempt] = useState(0);
  /**
   * The montage's own figures, straight from the render.
   *
   * The same numbers the video burns into its cards, so the sheet under it agrees with what
   * the user just watched — the montage claims "2,011 moments" and the share sheet had
   * better not imply a different library.
   */
  const [stats, setStats] = useState<{
    moments: number; photos: number; videos: number;
    spanDays: number; distinctDays: number; longestStreak: number; places: number;
  } | null>(null);
  /** Videos that actually made the cut, which is the enforcement's receipt. */
  const [videosInCut, setVideosInCut] = useState(0);
  /** The film's runtime, for the poster chip. Comes from the render, confirmed by metadata. */
  const [durationSec, setDurationSec] = useState<number | null>(null);
  /** Autoplay was only allowed muted — the montage has a score, so say the sound is there. */
  const [needsSound, setNeedsSound] = useState(false);
  /**
   * Seconds spent cutting, shown while waiting.
   *
   * A first render is minutes of ffmpeg, and a spinner that says nothing for that long is
   * indistinguishable from a broken one — which is exactly how a genuinely-working render
   * got reported as "no video at all". A clock does not make it faster; it makes it legibly
   * alive, and it turns "is this stuck?" into a number the user can judge for themselves.
   */
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (videoUrl || renderError) return;
    const tick = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(tick);
  }, [videoUrl, renderError]);

  useEffect(() => {
    let live = true;
    setRenderError(null);

    // Already resolved server-side — S3 kicked it — so this is a cache read, not a wait.
    fetch("/api/story", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ petName, species: petSpecies }),
    })
      .then((r) => r.json())
      .then((s) => live && s?.title && setStory(s))
      .catch(() => {});

    /**
     * Ask for the montage, and keep asking until it answers.
     *
     * The first cut of a folder is minutes of ffmpeg, and this used to ride on a single
     * `fetch` with no timeout and no retry. Anything that dropped that one connection — the
     * dev server restarting, a laptop sleeping, a proxy giving up — left the screen on
     * "Cutting…" forever: no video, no error, no way forward, while the finished file sat on
     * disk. That is precisely the failure it is worst to have here, because the user cannot
     * tell a long render from a dead one.
     *
     * Re-asking is safe and nearly free. `/api/render` is idempotent per (folder, library
     * size, pet, pace): a repeat call joins the in-flight render rather than starting a
     * rival, and once the cut exists it answers from cache in single-digit milliseconds. So
     * a lost connection now costs a few seconds instead of the whole screen.
     */
    let timer: ReturnType<typeof setTimeout> | undefined;
    const RETRY_MS = 15_000;

    const ask = () => {
      fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ petName, species: petSpecies, dir }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (!live) return;
          if (d?.stats) setStats(d.stats);
          if (typeof d?.videos === "number") setVideosInCut(d.videos);
          if (typeof d?.seconds === "number") setDurationSec(d.seconds);
          if (d?.url) { setVideoUrl(d.url); return; }
          // A refusal the server can explain is final — asking again will not change it.
          if (d?.error) { setRenderError(d.error); return; }
          timer = setTimeout(ask, RETRY_MS);
        })
        .catch(() => {
          // Reaching the server failed, which is the case worth retrying rather than
          // reporting: mid-render restarts are routine in development.
          if (live) timer = setTimeout(ask, RETRY_MS);
        });
    };
    ask();

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [attempt]);

  /**
   * The card plays a silent preview the moment the film exists.
   *
   * A frozen frame is indistinguishable from a photograph, and on the one screen whose job
   * is proving a *video* got made, that ambiguity is fatal — a still of the pet on a card
   * reads as "here is a picture", not "here is the film". So the montage starts running
   * immediately, muted, which every browser allows without a gesture.
   *
   * The play disc and the CTA are then honest about what they add rather than being the only
   * thing standing between the user and any motion at all: they restart from the first frame
   * *with sound*, which is the half autoplay can never give you. Moving-but-silent is a far
   * better resting state than still-and-silent.
   */
  useEffect(() => {
    if (!videoUrl || videoState !== 'preview') return;
    const el = videoRef.current;
    if (!el) return;
    el.muted = true;
    el.play().catch(() => {
      // Even muted playback refused: the poster and its play disc are the fallback, and the
      // disc is already on screen, so there is nothing further to do here.
    });
  }, [videoUrl, videoState]);

  // While the render runs, the chapter lines tick past — the story told once in words
  // before it is told again in photos.
  useEffect(() => {
    const count = story?.chapters?.length ?? 0;
    if (!count || videoUrl) return;
    const timer = setInterval(() => setChapterIdx((i) => (i + 1) % count), 2400);
    return () => clearInterval(timer);
  }, [story, videoUrl]);

  // Chrome fade behavior
  useEffect(() => {
    if (videoState === 'playing' && showChrome) {
      chromeTimeoutRef.current = setTimeout(() => {
        setShowChrome(false);
      }, 2000);
    }
    return () => clearTimeout(chromeTimeoutRef.current);
  }, [videoState, showChrome]);

  /**
   * Phase B: the rest of the library, still being measured behind this screen.
   *
   * S3 leaves as soon as there is a montage worth watching, which on a big library is long
   * before the pass finishes. This row is where the remainder surfaces — so it reports the
   * real backlog rather than counting down from a hardcoded 340.
   */
  const [remaining, setRemaining] = useState(0);
  const [scanTotal, setScanTotal] = useState(0);
  useEffect(() => {
    const poll = setInterval(() => {
      fetch("/api/scan/progress")
        .then((r) => r.json())
        .then((p) => {
          const left = Math.max(0, (p.total ?? 0) - (p.done ?? 0));
          setRemaining(left);
          setScanTotal(p.total ?? 0);
          if (!p.running || left === 0) setPhaseBProgress('complete');
        })
        .catch(() => {});
    }, 1000);
    return () => clearInterval(poll);
  }, []);

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    // Duration is NaN until metadata lands, and NaN% is not a width.
    if (!el || !Number.isFinite(el.duration) || el.duration === 0) return;
    setProgress((el.currentTime / el.duration) * 100);
  };

  const handleEnded = () => {
    setVideoState('complete');
    setS5State('entry');
    // In a real app, video ends and holds on last frame. HTML5 video naturally does this.
  };

  /**
   * The montage rendered but this browser will not play it — a decoder it lacks, a file that
   * went away under it, a proxy that answered with something that is not a video.
   *
   * Previously nothing handled this: the element failed silently and S4 showed a black
   * rectangle with a mute button on it, no message, no way on. Routing the failure back into
   * the existing "couldn't build the video" state costs no new UI and gives the screen the
   * two things it was missing — an explanation and a retry.
   */
  const handleVideoError = () => {
    const code = videoRef.current?.error?.code;
    setVideoUrl(null);
    setVideoState('preview');
    setRenderError(
      code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
        ? "this browser can't play the montage"
        : "the montage stopped loading",
    );
  };

  /** The explicit play, for the browsers that refuse even a muted autoplay. */
  const handleTapToPlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = videoRef.current;
    if (!el) return;
    // Whatever the silent preview has reached, watching starts at the first frame.
    el.currentTime = 0;
    el.muted = false;
    setIsMuted(false);
    try {
      await el.play();
        setVideoState('playing');
    } catch {
      el.muted = true;
      setIsMuted(true);
      setNeedsSound(true);
      await el.play().catch(() => {});
        setVideoState('playing');
    }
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
    // A deliberate tap on the control is the gesture browsers were waiting for, so the
    // "tap for sound" nudge has done its job and should not come back.
    if (isMuted) setNeedsSound(false);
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

  /** The film's own length, for the poster chip. Straight from the render, not measured. */
  const runtime = durationSec
    ? `${Math.floor(durationSec / 60)}:${String(Math.round(durationSec % 60)).padStart(2, '0')}`
    : null;

  return (
    <div className="absolute inset-0 bg-brand-ink z-30 font-paw-body overflow-hidden">

      {/*
        * Immersive: the film is the screen.
        *
        * The card version framed it politely on cream and, in doing so, made the montage a
        * thumbnail on a page about a montage. Full-bleed, the photographs are the interface —
        * the title sits *on* their pet, and the play disc is the only object between them and
        * it. Everything readable rides a gradient scrim rather than a panel, so nothing boxes
        * the picture in.
        *
        * The trade this makes: a 9:16 export inside a 19.5:9 frame loses ~97px off each edge
        * to the cover-crop, which is why the renderer keeps its burned-in stamps inside a
        * title-safe inset (see SAFE_X in media.ts). The export itself is untouched.
        */}
      {videoUrl && (
        <video
          ref={videoRef}
          src={videoUrl}
          muted={isMuted}
          playsInline
          preload="metadata"
          onLoadedMetadata={() => {
            const el = videoRef.current;
            if (el && Number.isFinite(el.duration)) setDurationSec(el.duration);
          }}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
          onError={handleVideoError}
          className="absolute inset-0 w-full h-full object-cover"
          style={{ pointerEvents: 'none' }}
        />
      )}

      {/* Scrims. Two gradients rather than one flat wash, so the middle of the frame — where
          the pet is — keeps its full brightness and only the type gets a darker bed. */}
      {videoUrl && (
        <>
          <div className="absolute inset-x-0 top-0 h-[42%] bg-gradient-to-b from-brand-ink/85 via-brand-ink/45 to-transparent pointer-events-none" />
          <div className="absolute inset-x-0 bottom-0 h-[34%] bg-gradient-to-t from-brand-ink/90 via-brand-ink/50 to-transparent pointer-events-none" />
        </>
      )}

      {/* Title block, over the picture. */}
      {videoUrl && (
        <div className="absolute top-0 inset-x-0 px-6 pt-14 text-right pointer-events-none">
          <span className="inline-block px-3 py-1.5 rounded-[10px] bg-brand-ink/80 backdrop-blur-sm paw-eyebrow !text-brand-cream mb-3">
            {petName}'s memory film
          </span>
          <h1 className="paw-display !text-brand-cream !max-w-none ml-auto" style={{ textShadow: '0 2px 12px rgba(0,0,0,0.45)' }}>
            {story?.title ?? `${petName}'s story, start to right now.`}
          </h1>
          <p className="font-paw-body font-medium text-[14px] text-brand-cream/85 mt-2" style={{ textShadow: '0 1px 8px rgba(0,0,0,0.5)' }}>
            {stats
              ? `${stats.moments.toLocaleString()} moments became one little journey.`
              : story?.subtitle ?? 'Built from the photos already on your phone.'}
          </p>
        </div>
      )}

      {/* The film's one control, dead centre. It disappears once the film is running so the
          picture is never competing with a button sitting on top of it. */}
      {videoUrl && videoState === 'preview' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <button
            onClick={handleTapToPlay}
            aria-label={`Play ${petName}'s film`}
            className="w-[86px] h-[86px] rounded-full bg-brand-forest-paw sticker-outline sticker-shadow active:sticker-pressed transition-all flex items-center justify-center"
          >
            <span className="w-0 h-0 border-t-[16px] border-t-transparent border-l-[26px] border-l-brand-cream border-b-[16px] border-b-transparent ml-[6px]" />
          </button>
          <span
            className="mt-3 font-paw-body font-bold text-[14px] text-brand-cream"
            style={{ textShadow: '0 1px 8px rgba(0,0,0,0.6)' }}
          >
            Play film{runtime ? ` · ${runtime}` : ''}
          </span>
        </div>
      )}

      {/* Sound, and the tap-to-pause surface, only while it is actually running. */}
      {videoUrl && videoState !== 'preview' && (
        <>
          <div
            className="absolute inset-x-0 top-[22%] bottom-[24%]"
            onClick={handleScreenTap}
            onPointerDown={handlePressIn}
            onPointerUp={handlePressOut}
            onPointerLeave={handlePressOut}
          />
          {videoState === 'paused' && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-16 h-16 rounded-full bg-brand-ink/50 backdrop-blur-md flex items-center justify-center">
                <div className="w-0 h-0 border-t-[10px] border-t-transparent border-l-[16px] border-l-brand-cream border-b-[10px] border-b-transparent ml-1" />
              </div>
            </div>
          )}
        </>
      )}

      {videoUrl && (
        <button
          onClick={handleMuteToggle}
          aria-label={isMuted ? 'Unmute' : 'Mute'}
          // Bottom-left, clear of the montage's own burned-in date chip — which lives in the
          // top-left corner of the picture and was sitting directly underneath this button.
          className="absolute bottom-28 left-5 w-10 h-10 rounded-full bg-brand-ink/70 backdrop-blur-md flex items-center justify-center text-brand-cream active:scale-95 transition-transform"
        >
          {isMuted ? <VolumeX size={19} strokeWidth={2.75} /> : <Volume2 size={19} strokeWidth={2.75} />}
        </button>
      )}

      {/* While it cuts, and when it fails. Cream on ink, centred — the screen is dark now, so
          the waiting state belongs to the same night rather than switching surfaces. */}
      {!videoUrl && (
        <div className="absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
          {renderError ? (
            <>
              <div className="font-paw-display text-[22px] font-bold text-brand-cream mb-2">
                Couldn't build {petName}'s film
              </div>
              {/* One human-sized line. The full ffmpeg log lives in the server console, never
                  here: a wall of stderr in the phone frame reads as a crash. */}
              <div className="font-paw-body text-[14px] text-brand-cream/60 mb-6 max-w-[280px]">
                {renderError}
              </div>
              <button
                onClick={(e) => { e.stopPropagation(); setAttempt((a) => a + 1); }}
                className="px-8 py-3 rounded-[14px] bg-brand-fetch text-brand-ink font-bold font-paw-body text-[15px] sticker-outline sticker-shadow active:sticker-pressed transition-all"
              >
                Try again
              </button>
            </>
          ) : (
            <>
              <div className="w-16 h-16 rounded-[20px] bg-brand-fetch sticker-outline animate-pulse mb-6" />
              {story?.title && (
                <div className="font-paw-display text-[24px] font-bold text-brand-cream mb-1 animate-fade-in">
                  {story.title}
                </div>
              )}
              {/* One chapter at a time — the words arrive before the pictures do. */}
              {story?.chapters && story.chapters.length > 0 && (
                <div key={chapterIdx} className="flex flex-col items-center animate-fade-in my-5">
                  <span className="paw-chip mb-2">
                    {(() => {
                      const [y, mo] = (story.chapters[chapterIdx]?.month ?? '').split('-').map(Number);
                      return Number.isFinite(y) && Number.isFinite(mo)
                        ? new Date(y, mo - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
                        : '';
                    })()}
                  </span>
                  <span className="px-4 py-1.5 rounded-[12px] bg-brand-cream text-brand-ink font-paw-body font-bold text-[15px] sticker-outline max-w-[280px]">
                    {story.chapters[chapterIdx]?.caption}
                  </span>
                </div>
              )}
              <div className="font-paw-body text-[14px] text-brand-cream/70 flex items-center space-x-2">
                <span>Cutting {petName}'s story…</span>
                <span className="font-paw-mono tabular-nums text-brand-cream/50">
                  {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
                </span>
              </div>
              {elapsed > 20 && (
                <div className="font-paw-body text-[12px] text-brand-cream/45 mt-2 max-w-[250px]">
                  First cut of a folder takes a few minutes. It's cached after this.
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* The scrubber, hairline along the very bottom edge of the picture. */}
      {videoUrl && videoState !== 'preview' && (
        <div className="absolute bottom-0 inset-x-0 h-[3px] bg-brand-cream/25">
          <div
            className="h-full bg-brand-fetch transition-all duration-100 ease-linear"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      {/* The way forward, pinned over the picture. This is no longer the play button — the
          film plays itself and the disc offers sound, so the one orange thing on screen can
          be what the screen is actually for: keeping this going. */}
      {videoUrl && (
        <div className="absolute bottom-0 inset-x-0 px-5 pb-8 pt-4">
          <button onClick={onComplete} className="paw-cta !text-[16px] leading-snug">
            Start cherishing moments with {petName}
          </button>
        </div>
      )}

      {/* S5 Share Overlay */}
      <div 
        className={`absolute bottom-0 left-0 right-0 p-6 pt-10 pb-10 bg-brand-cream rounded-t-[28px] border-t-[2.5px] border-brand-ink transition-transform duration-[350ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] z-50 flex flex-col pointer-events-auto ${s5State !== 'hidden' ? 'translate-y-0' : 'translate-y-full'}`}
      >
        
        {/* What the montage was made of. The DS stat grid: numeral over label, ink on cream,
            three columns because a row of figures is read by comparison and four would each
            get under a wrapped word's width. Same numbers as the video's own end card. */}
        {stats && (
          <div className="grid grid-cols-3 gap-2 mb-7 pb-6 border-b-2 border-brand-ink-12">
            {[
              { value: stats.moments, label: 'moments' },
              { value: stats.spanDays, label: 'days' },
              videosInCut > 0
                ? { value: videosInCut, label: videosInCut === 1 ? 'video' : 'videos' }
                : { value: stats.distinctDays, label: 'days shot' },
            ].map((cell) => (
              <div key={cell.label} className="flex flex-col items-center">
                <span className="font-paw-display font-bold text-[26px] leading-none text-brand-ink tabular-nums">
                  {cell.value.toLocaleString()}
                </span>
                <span className="font-paw-body text-[13px] text-brand-ink-60 mt-1">{cell.label}</span>
              </div>
            ))}
          </div>
        )}

        {/* Phase B Progress Row */}
        <div className="mb-8">
          {phaseBProgress === 'running' ? (
            <div className="flex flex-col space-y-3">
              <div className="flex items-center justify-between text-brand-ink-60 font-paw-body text-[14px]">
                <span>Still looking…</span>
                <span className="font-paw-mono tabular-nums">{remaining} more</span>
              </div>
              <div className="h-[6px] w-full bg-brand-ink-12 rounded-full overflow-hidden">
                 <div className="h-full bg-brand-park animate-pulse rounded-full transition-all duration-500"
                      style={{ width: `${scanTotal ? ((scanTotal - remaining) / scanTotal) * 100 : 0}%` }} />
              </div>
            </div>
          ) : (
            <button
              onClick={(e) => { e.stopPropagation(); onSeeStory?.(); }}
              className="flex items-center space-x-2 text-brand-ink font-bold text-[14px] px-4 py-2 rounded-full active:scale-95 transition-transform"
            >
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
