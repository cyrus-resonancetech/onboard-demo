/**
 * The Wrapped deck: Stories grammar over Pawcast stat cards.
 *
 * Tap-right advances, tap-left rewinds, swipe-down dismisses. Auto-advance runs at ~6s a
 * card with a thin Sunbeam progress segment per card; the first tap takes manual control
 * permanently. Every card enters with the sticker-slap primitive and numerals count up over
 * ~600ms. Reduced motion turns slaps into fades and keeps auto-advance.
 *
 * The deck is exactly what the server sent — eligibility, order and the sub-4-card fallback
 * were decided in server/wrapped.ts against coverage-gated stats. This component only
 * performs it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Share2, Download, RotateCcw, ArrowRight } from 'lucide-react';
import { exportCardPNG, exportPosterPNG } from './exporter';
import type { DeckCard, PhotoRef, WrappedResponse } from './types';
import { track } from '../../lib/track';

const FIELD: Record<string, { bg: string; fg: string; chipBg: string; chipFg: string }> = {
  fetch: { bg: '#FF6A3D', fg: '#2A1F18', chipBg: '#FCF3E8', chipFg: '#2A1F18' },
  park: { bg: '#1FA463', fg: '#FCF3E8', chipBg: '#2A1F18', chipFg: '#FFC24B' },
  sun: { bg: '#FFC24B', fg: '#2A1F18', chipBg: '#FCF3E8', chipFg: '#2A1F18' },
  forest: { bg: '#12603A', fg: '#FCF3E8', chipBg: '#FCF3E8', chipFg: '#2A1F18' },
  ink: { bg: '#2A1F18', fg: '#FCF3E8', chipBg: '#FCF3E8', chipFg: '#2A1F18' },
};

const AUTO_ADVANCE_MS = 6000;

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

/** The 600ms count-up. Eased so the last digits land softly, skipped under reduced motion. */
function useCountUp(target: number, reduced: boolean): number {
  const [v, setV] = useState(reduced ? target : 0);
  useEffect(() => {
    if (reduced) { setV(target); return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 600);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, reduced]);
  return v;
}

interface Props {
  petName: string;
  period: string; // 'all' | 'YYYY' | 'YYYY-MM'
  source: string; // analytics only: 'onboarding' | 'feed_banner' | …
  onClose: () => void;
}

export default function WrappedDeck({ petName, period, source, onClose }: Props) {
  const [data, setData] = useState<WrappedResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [auto, setAuto] = useState(true);
  const completed = useRef(false);
  const downY = useRef<number | null>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    track('deck_opened', { period, source });
    fetch(`/api/wrapped?period=${encodeURIComponent(period)}&petName=${encodeURIComponent(petName)}`)
      .then((r) => r.json())
      .then((d) => (d?.deck ? setData(d) : setError(d?.error ?? 'no deck')))
      .catch(() => setError('could not reach the stats engine'));
  }, [period, petName]);

  const cards = data?.deck.cards ?? [];
  const card = cards[idx];

  useEffect(() => {
    if (card) track('card_viewed', { type: card.type, index: idx });
    if (cards.length > 0 && idx === cards.length - 1 && !completed.current) {
      completed.current = true;
      track('deck_completed');
    }
  }, [idx, card, cards.length]);

  const advance = useCallback(() => {
    setIdx((i) => {
      if (i >= cards.length - 1) return i; // the closer holds; dismissal is deliberate
      return i + 1;
    });
  }, [cards.length]);

  const rewind = useCallback(() => setIdx((i) => Math.max(0, i - 1)), []);

  const handleTap = (e: React.MouseEvent) => {
    setAuto(false); // any tap takes manual control permanently
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX - box.left < box.width * 0.38) rewind();
    else advance();
  };

  if (error) {
    return (
      <div className="absolute inset-0 z-[200] bg-brand-ink flex flex-col items-center justify-center text-brand-cream font-paw-body px-8 text-center">
        <div className="text-[18px] font-bold mb-2">No cards yet</div>
        <div className="text-[14px] opacity-70 mb-6">{error}</div>
        <button onClick={onClose} className="px-8 py-3 rounded-full bg-brand-fetch text-brand-ink font-bold sticker-outline sticker-shadow active:sticker-pressed transition-all">
          Close
        </button>
      </div>
    );
  }

  if (!card) {
    return (
      <div className="absolute inset-0 z-[200] bg-brand-ink flex items-center justify-center">
        <div className="w-14 h-14 rounded-[18px] bg-brand-fetch sticker-outline animate-pulse" />
      </div>
    );
  }

  const f = FIELD[card.field] ?? FIELD.ink;

  return (
    <div
      className="absolute inset-0 z-[200] font-paw-body select-none overflow-hidden"
      style={{ background: f.bg, transition: 'background 300ms ease' }}
      onClick={handleTap}
      onPointerDown={(e) => { downY.current = e.clientY; }}
      onPointerUp={(e) => {
        if (downY.current !== null && e.clientY - downY.current > 90) onClose();
        downY.current = null;
      }}
    >
      {/* Progress segments — thin Sunbeam bars, one per card. */}
      <div className="absolute top-3 left-3 right-3 flex gap-1 z-20">
        {cards.map((_, i) => (
          <div key={i} className="flex-1 h-[3px] rounded-full overflow-hidden" style={{ background: 'rgba(0,0,0,0.25)' }}>
            <div
              key={`${i}-${idx}-${auto}`}
              onAnimationEnd={() => { if (auto && i === idx) advance(); }}
              className="h-full rounded-full"
              style={{
                background: '#FFC24B',
                width: i < idx ? '100%' : i > idx ? '0%' : auto ? undefined : '100%',
                animation: auto && i === idx ? `wrapped-progress ${AUTO_ADVANCE_MS}ms linear forwards` : undefined,
              }}
            />
          </div>
        ))}
      </div>

      {/* Chrome: close, period chip, per-card share. */}
      <div className="absolute top-7 left-0 right-0 px-4 flex items-center justify-between z-20">
        <button
          onClick={(e) => { e.stopPropagation(); onClose(); }}
          className="w-10 h-10 flex items-center justify-center rounded-full active:scale-90 transition-transform"
          style={{ color: f.fg }}
        >
          <X size={26} strokeWidth={2.5} />
        </button>
        <span className="font-paw-mono text-[12px] font-bold px-3 py-1 rounded-full" style={{ background: f.chipBg, color: f.chipFg }}>
          {data!.deck.periodLabel.en.toUpperCase()}
        </span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            track('card_shared', { type: card.type });
            exportCardPNG(card, petName, data!.deck.periodLabel.en);
          }}
          className="w-10 h-10 flex items-center justify-center rounded-full active:scale-90 transition-transform"
          style={{ color: f.fg }}
        >
          <Share2 size={22} strokeWidth={2.5} />
        </button>
      </div>

      {/* The card. Remounted per index so the slap replays. */}
      <div key={idx} className={reduced ? 'wrapped-enter-fade h-full' : 'wrapped-enter-slap h-full'}>
        <CardFace card={card} fg={f.fg} reduced={reduced} petName={petName} />
      </div>

      {/* Closer actions — the only card with buttons. */}
      {(card.type === 'closer' || card.type === 'recap') && (
        <div className="absolute bottom-10 left-0 right-0 px-8 flex flex-col gap-3 z-20">
          <button
            onClick={(e) => {
              e.stopPropagation();
              track('poster_exported');
              exportPosterPNG(cards, petName, data!.deck.periodLabel.en);
            }}
            className="w-full py-3.5 rounded-full bg-brand-cream text-brand-ink font-bold text-[15px] flex items-center justify-center gap-2 sticker-outline sticker-shadow active:sticker-pressed transition-all"
          >
            <Download size={20} strokeWidth={2.5} /> Save the poster
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); setIdx(0); setAuto(false); }}
            className="w-full py-3 rounded-full font-bold text-[14px] flex items-center justify-center gap-2 active:scale-95 transition-transform"
            style={{ color: f.fg }}
          >
            <RotateCcw size={18} strokeWidth={2.5} /> Watch again
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Card faces
// ---------------------------------------------------------------------------

/**
 * A photo as the app draws photos everywhere else: cream mount, ink rim, drop shadow, and
 * a die-cut inner edge — the same sticker treatment as the S3 scan grid, so a Wrapped card
 * and the onboarding screens read as one product.
 */
interface PhotoStickerProps {
  photo: PhotoRef;
  size: number;
  rotate?: number;
  showDate?: boolean;
}

function PhotoSticker({ photo, size, rotate = 0, showDate = false }: PhotoStickerProps) {
  return (
    <div className="flex flex-col items-center shrink-0" style={{ transform: `rotate(${rotate}deg)` }}>
      <div
        className="bg-brand-cream p-1.5 sticker-outline sticker-shadow rounded-[20px]"
        style={{ width: size, height: size }}
      >
        <div className="w-full h-full rounded-[14px] overflow-hidden die-cut-edge">
          <img src={photo.url} alt="" className="w-full h-full object-cover" draggable={false} />
        </div>
      </div>
      {showDate && (
        <span className="mt-2 font-paw-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-brand-ink text-brand-sun">
          {photo.date}
        </span>
      )}
    </div>
  );
}

/** Headline text on an ink-outlined cream slab — the app's sticker voice, not a subtitle. */
function TitleSlab({ text, rotate = -1.5 }: { text: string; rotate?: number }) {
  return (
    <div
      className="bg-brand-cream text-brand-ink px-4 py-2 rounded-[16px] sticker-outline sticker-shadow max-w-[300px]"
      style={{ transform: `rotate(${rotate}deg)` }}
    >
      <span className="font-paw-display font-extrabold text-[21px] leading-[1.1] tracking-[-0.015em]">
        {text}
      </span>
    </div>
  );
}

function CardFace({ card, fg, reduced, petName }: {
  card: DeckCard; fg: string; reduced: boolean; petName: string;
}) {
  const photos = card.photos ?? [];

  return (
    <div className="h-full flex flex-col items-center justify-center px-6 text-center pb-16" style={{ color: fg }}>
      <div className="mb-5"><TitleSlab text={card.title.en} /></div>

      {/* Opener / recap: the pet's face, then the number under it. */}
      {(card.type === 'opener' || card.type === 'recap') && photos[0] && (
        <PhotoSticker photo={photos[0]} size={190} rotate={-3} />
      )}

      {/* Then & Now: two real photographs, two real dates, no claims in between. */}
      {card.type === 'then-now' && photos.length >= 2 && (
        <div className="flex items-center justify-center gap-3">
          <PhotoSticker photo={photos[0]} size={132} rotate={-5} showDate />
          <ArrowRight size={22} strokeWidth={3} className="shrink-0 mt-[-18px]" />
          <PhotoSticker photo={photos[1]} size={132} rotate={4} showDate />
        </div>
      )}

      {/* Biggest day: the pile from that one afternoon. */}
      {card.type === 'biggest-day' && photos.length > 0 && (
        <div className="flex items-center justify-center -space-x-4 mb-3">
          {photos.slice(0, 4).map((p, i) => (
            <PhotoSticker key={p.url} photo={p} size={96} rotate={(i % 2 ? 5 : -5) + i} />
          ))}
        </div>
      )}

      {card.value !== undefined && (
        <div className={card.type === 'opener' || card.type === 'recap' ? 'mt-5' : ''}>
          <BigNumber value={card.value} reduced={reduced} />
        </div>
      )}
      {card.unit && <div className="text-[16px] font-bold opacity-90 mt-0.5">{card.unit.en}</div>}

      {card.type === 'heatmap' && <Heatmap data={card.data as { heatmap: Record<string, number> }} />}
      {card.type === 'clock' && <Clock data={card.data as { hourHist: number[] }} fg={fg} />}
      {card.type === 'top-spots' && <Spots data={card.data as { top: { rank: number; count: number }[] }} />}
      {card.type === 'archetype' && (
        <ArchetypeSticker
          data={card.data as { nameEN: string; nameVI: string; emoji: string }}
          photo={photos[0]}
        />
      )}

      {/* Closer: the spread of the whole period, slapped down like a scrapbook page. */}
      {card.type === 'closer' && photos.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 max-w-[300px] mb-2">
          {photos.slice(0, 6).map((p, i) => (
            <PhotoSticker key={p.url} photo={p} size={78} rotate={(i % 3) * 4 - 4} />
          ))}
        </div>
      )}

      {card.line && (
        <div className="text-[15px] font-bold opacity-90 mt-5 max-w-[290px] leading-snug">
          {card.line.en}
          {/* VI renders on every card so the 20–30% longer strings are always layout-tested. */}
          <span className="block text-[12px] font-normal opacity-70 mt-1">{card.line.vi}</span>
        </div>
      )}
    </div>
  );
}

function BigNumber({ value, reduced }: { value: number; reduced: boolean }) {
  const v = useCountUp(value, reduced);
  return (
    <div className="font-paw-display font-extrabold leading-none tabular-nums" style={{ fontSize: value >= 10000 ? 84 : 110 }}>
      {v.toLocaleString()}
    </div>
  );
}

/** 26 trailing weeks, GitHub-garden style, park greens on the ink field. */
function Heatmap({ data }: { data: { heatmap: Record<string, number> } }) {
  const cells = useMemo(() => {
    const days = Object.keys(data.heatmap).sort();
    if (days.length === 0) return [];
    const last = new Date(days[days.length - 1]);
    const out: { key: string; n: number }[] = [];
    for (let wk = 0; wk < 26; wk++) {
      for (let d = 0; d < 7; d++) {
        const date = new Date(last);
        date.setDate(last.getDate() - ((25 - wk) * 7 + (6 - d)));
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        out.push({ key: `${wk}-${d}-${key}`, n: data.heatmap[key] ?? 0 });
      }
    }
    return out;
  }, [data]);
  return (
    <div className="grid grid-rows-7 grid-flow-col gap-[3px] mt-2">
      {cells.map((c) => (
        <div
          key={c.key}
          className="w-[9px] h-[9px] rounded-[2px]"
          style={{
            background:
              c.n === 0 ? 'rgba(252,243,232,0.14)'
              : c.n === 1 ? 'rgba(31,164,99,0.45)'
              : c.n <= 3 ? 'rgba(31,164,99,0.75)'
              : '#1FA463',
          }}
        />
      ))}
    </div>
  );
}

/** The 24-bin radial: when the camera comes out, drawn as a clock face. */
function Clock({ data, fg }: { data: { hourHist: number[] }; fg: string }) {
  const max = Math.max(...data.hourHist, 1);
  return (
    <svg width="240" height="240" viewBox="-120 -120 240 240" className="mt-2">
      {data.hourHist.map((n, h) => {
        const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
        const r0 = 26;
        const r1 = r0 + 12 + (n / max) * 66;
        return (
          <line
            key={h}
            x1={Math.cos(a) * r0} y1={Math.sin(a) * r0}
            x2={Math.cos(a) * r1} y2={Math.sin(a) * r1}
            stroke={fg} strokeWidth={7} strokeLinecap="round"
            opacity={0.3 + 0.7 * (n / max)}
          />
        );
      })}
      <text x="0" y="6" textAnchor="middle" fill={fg} fontSize="15" fontWeight="700" fontFamily="Martian Mono, monospace">
        24h
      </text>
    </svg>
  );
}

/** Countdown of favourite spots — counts only; home never reaches the client at all. */
function Spots({ data }: { data: { top: { rank: number; count: number }[] } }) {
  return (
    <div className="flex flex-col gap-3 mt-2 w-full max-w-[280px]">
      {[...data.top].reverse().map((t) => (
        <div key={t.rank} className="flex items-center gap-3 bg-brand-cream text-brand-ink rounded-[16px] px-4 py-3 sticker-outline sticker-shadow" style={{ transform: `rotate(${t.rank % 2 ? -1.2 : 1.2}deg)` }}>
          <span className="font-paw-display font-extrabold text-[26px]">#{t.rank}</span>
          <span className="font-bold text-[14px]">a favourite spot · {t.count} photos</span>
        </div>
      ))}
    </div>
  );
}

/** The climax: the pet's face, with the badge slapped over its corner like a sticker. */
function ArchetypeSticker({ data, photo }: {
  data: { nameEN: string; nameVI: string; emoji: string };
  photo?: PhotoRef;
}) {
  return (
    <div className="flex flex-col items-center">
      <div className="relative">
        {photo
          ? <PhotoSticker photo={photo} size={200} rotate={-3} />
          : <div className="text-[84px] leading-none mb-2">{data.emoji}</div>}
        <div className="absolute -right-4 -top-3 w-14 h-14 rounded-full bg-brand-sun sticker-outline sticker-shadow flex items-center justify-center text-[26px] rotate-12">
          {data.emoji}
        </div>
      </div>
      <div className="bg-brand-cream text-brand-ink rounded-[22px] px-6 py-4 sticker-outline sticker-shadow -rotate-2 mt-[-14px] relative z-10 max-w-[290px]">
        <div className="font-paw-display font-extrabold text-[27px] leading-[1.05] tracking-[-0.015em]">
          {data.nameEN}
        </div>
        <div className="font-bold text-[15px] mt-0.5 opacity-75">{data.nameVI}</div>
      </div>
    </div>
  );
}
