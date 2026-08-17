/**
 * The loop's front door, floating over the Feed:
 *
 *  - the trigger banner ("Mochi's August, in 8 cards") when the backend says one fired —
 *    the copy names the payoff, never the app, and taps deep-link straight into the deck;
 *  - the gotcha-date ask, once, casually, prefilled with the earliest photo's date as a
 *    suggestion but always requiring confirmation — inferred anniversaries land wrong too
 *    often to fire unconfirmed.
 *
 * Both go quiet on their own: the banner commits its trigger key server-side (scarcity is
 * enforced there, not here), and the ask disappears the moment a date is stored.
 */
import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { track } from '../../lib/track';

interface Fired {
  type: string;
  period: string;
  titleEN: string;
  titleVI: string;
}

export default function WrappedMoments({ petName, onOpenWrapped }: {
  petName: string;
  onOpenWrapped: (period: string, source: string) => void;
}) {
  const [fired, setFired] = useState<Fired | null>(null);
  const [gotcha, setGotcha] = useState<{ date: string | null; suggestion: string | null } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    // Committing (no dry=1): a banner shown is a notification spent, exactly once.
    fetch(`/api/triggers?petName=${encodeURIComponent(petName)}`)
      .then((r) => r.json())
      .then((d) => d?.fire && setFired(d.fire))
      .catch(() => {});
    fetch('/api/gotcha')
      .then((r) => r.json())
      .then(setGotcha)
      .catch(() => {});
  }, [petName]);

  const askGotcha = gotcha && !gotcha.date && gotcha.suggestion && !dismissed;

  if (!fired && !askGotcha) return null;

  return (
    <div className="absolute top-32 left-4 right-4 z-30 flex flex-col gap-2 pointer-events-auto">
      {fired && (
        <button
          onClick={() => {
            onOpenWrapped(fired.period, 'feed_banner');
            setFired(null);
          }}
          className="w-full bg-brand-cream text-brand-ink rounded-[18px] px-4 py-3 sticker-outline sticker-shadow active:sticker-pressed transition-all flex items-center gap-3 text-left"
        >
          <span className="w-9 h-9 rounded-[12px] bg-brand-sun sticker-outline flex items-center justify-center shrink-0">
            <Sparkles size={18} strokeWidth={2.5} />
          </span>
          <span className="flex-1">
            <span className="block font-bold font-paw-body text-[14px] leading-tight">{fired.titleEN}</span>
            <span className="block font-paw-mono text-[10px] opacity-60 mt-0.5">TAP TO OPEN</span>
          </span>
        </button>
      )}

      {askGotcha && (
        <div className="w-full bg-brand-cream text-brand-ink rounded-[18px] px-4 py-3 sticker-outline sticker-shadow flex items-center gap-3">
          <span className="flex-1">
            <span className="block font-bold font-paw-body text-[13px] leading-tight">
              When did {petName} come home?
            </span>
            <span className="block font-paw-body text-[12px] opacity-70 mt-0.5">
              Looks like {gotcha!.suggestion} — we'll remember the day.
            </span>
          </span>
          <button
            onClick={() => {
              fetch('/api/gotcha', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ date: gotcha!.suggestion, method: 'suggestion' }),
              }).catch(() => {});
              setGotcha({ ...gotcha!, date: gotcha!.suggestion });
              track('gotcha_date_set', { method: 'suggestion' });
            }}
            className="px-3 py-1.5 rounded-full bg-brand-park text-brand-cream font-bold text-[12px] sticker-outline active:scale-95 transition-transform shrink-0"
          >
            That's it
          </button>
          <button
            onClick={() => setDismissed(true)}
            className="w-7 h-7 flex items-center justify-center opacity-50 active:scale-90 transition-transform shrink-0"
          >
            <X size={16} strokeWidth={2.5} />
          </button>
        </div>
      )}
    </div>
  );
}
