/**
 * The card deck: stats in, a narrative-ordered deck of at most eight cards out.
 *
 * Assembly is eligibility-filter → fixed narrative order (opener → rhythm → places →
 * moments → archetype → closer) → cap. If fewer than four cards qualify, the deck ceremony
 * is not performed: a three-card "Wrapped" reads as failure, one good card reads as a note,
 * so the fallback is a single humble recap card.
 *
 * Copy is template + slot filling, both languages hand-written. No LLM anywhere in this
 * path: it is free, instant, offline, and cannot produce an off-brand sentence on a card
 * someone screenshots. (VI strings run 20–30% longer than EN — layouts are tested at VI
 * length, and the archetype names still need native creative review, see archetypes.ts.)
 *
 * Safety, by construction rather than by review: this module receives no coordinates, no
 * cluster ids and no file paths — the stats layer already reduced places to ranked counts
 * with home stripped — so nothing exportable can leak what it never held.
 */
import type { Archetype } from "./archetypes.js";
import { dayKey, type Period, type PeriodStats } from "./stats.js";

/**
 * A photo the deck can show: a thumbnail URL the app already serves, plus its date.
 *
 * This is the fix for a Wrapped that had no pet in it. Deck cards carry real pictures —
 * nothing is pre-rendered or copied, these are the same decoded thumbnails the scan grid
 * requests, so the index still stores numbers only.
 */
export interface PhotoRef {
  url: string;
  /** 'YYYY-MM-DD', for the mono date chip under the photo. */
  date: string;
}

export interface PhotoPicks {
  /** The crispest frame in the period: the face that opens the deck. */
  hero?: PhotoRef;
  oldest?: PhotoRef;
  newest?: PhotoRef;
  biggestDay: PhotoRef[];
  collage: PhotoRef[];
}

/** The minimum a photo pick needs. No paths, no coordinates — names and numbers. */
export interface PickInput {
  name: string;
  capturedAt: number;
  sharpness: number | null;
  mediaType: number;
}

const thumbUrl = (name: string, w = 480) => `/thumb/${encodeURIComponent(name)}?w=${w}`;
const refOf = (i: PickInput, w = 480): PhotoRef => ({ url: thumbUrl(i.name, w), date: dayKey(i.capturedAt) });

/**
 * Choose the pictures the deck will show.
 *
 * Stills only — a video poster frame in a still layout reads as a broken image — and the
 * hero is picked on measured sharpness rather than recency, because the opening frame is
 * the one the whole deck is judged by.
 */
export function pickPhotos(items: PickInput[], period: Period, biggestDay: string | null): PhotoPicks {
  const inPeriod = items
    .filter((i) => i.capturedAt >= period.start && i.capturedAt < period.end && i.mediaType === 0)
    .sort((a, b) => a.capturedAt - b.capturedAt);
  if (inPeriod.length === 0) return { biggestDay: [], collage: [] };

  const sharpest = [...inPeriod].sort((a, b) => (b.sharpness ?? 0) - (a.sharpness ?? 0));

  // An even walk across the period, so the collage spans the story instead of one weekend.
  const collage: PhotoRef[] = [];
  const want = Math.min(6, inPeriod.length);
  for (let i = 0; i < want; i++) {
    collage.push(refOf(inPeriod[Math.floor((i * inPeriod.length) / want)], 240));
  }

  /**
   * The best frame from one end of the timeline.
   *
   * Strictly first-and-last dates the card correctly but illustrates it badly: the literal
   * newest photo is as often a dim shot of a floor as it is the pet. Taking the sharpest
   * frame from a small window at each end keeps the years between them intact while making
   * sure there is actually a dog in both pictures.
   */
  const edge = (from: "start" | "end"): PickInput => {
    // Never wider than a third of the set, so the two windows cannot overlap: on a small
    // library an unbounded 10% window covered everything and "then" could return the newest
    // photo, which turns the card into a lie told with real pictures.
    const n = inPeriod.length;
    const w = Math.max(1, Math.min(Math.ceil(n * 0.1), Math.floor(n / 3)));
    const window = from === "start" ? inPeriod.slice(0, w) : inPeriod.slice(-w);
    return [...window].sort((a, b) => (b.sharpness ?? 0) - (a.sharpness ?? 0))[0];
  };

  return {
    hero: refOf(sharpest[0], 720),
    oldest: refOf(edge("start"), 480),
    newest: refOf(edge("end"), 480),
    biggestDay: biggestDay
      ? inPeriod.filter((i) => dayKey(i.capturedAt) === biggestDay).slice(0, 4).map((i) => refOf(i, 300))
      : [],
    collage,
  };
}

export type CardType =
  | "opener" | "then-now" | "heatmap" | "clock" | "top-spots" | "biggest-day"
  | "streak" | "archetype" | "closer" | "recap";

export interface DeckCard {
  type: CardType;
  /** Which brand field the card sits on; the deck alternates for rhythm. */
  field: "fetch" | "park" | "sun" | "forest" | "ink";
  title: { en: string; vi: string };
  line?: { en: string; vi: string };
  /** The one number, when the card has one; the client counts it up over ~600ms. */
  value?: number;
  unit?: { en: string; vi: string };
  /** Real pictures for this card, rendered as die-cut stickers. */
  photos?: PhotoRef[];
  data?: unknown;
}

export interface Deck {
  mode: "deck" | "single";
  periodKey: string;
  periodLabel: { en: string; vi: string };
  cards: DeckCard[];
}

/** Vision-derived cards wait for the index to catch up below this; the plan's 60% rule. */
const COVERAGE_FLOOR = 0.6;

const MONTHS_EN = ["January", "February", "March", "April", "May", "June",
                   "July", "August", "September", "October", "November", "December"];

export function periodLabel(key: string): { en: string; vi: string } {
  if (/^\d{4}-\d{2}$/.test(key)) {
    const [y, m] = key.split("-").map(Number);
    return { en: `${MONTHS_EN[m - 1]} ${y}`, vi: `Tháng ${m}/${y}` };
  }
  if (/^\d{4}$/.test(key)) return { en: key, vi: `Năm ${key}` };
  return { en: "whole story", vi: "cả hành trình" };
}

export function buildDeck(
  stats: PeriodStats,
  archetype: Archetype,
  petName: string,
  picks: PhotoPicks = { biggestDay: [], collage: [] },
): Deck {
  const label = periodLabel(stats.periodKey);
  const cards: DeckCard[] = [];
  const n = petName;

  // Opener — always eligible, and it opens on the pet's face, not on a number alone.
  cards.push({
    type: "opener", field: "fetch",
    title: { en: `${n}'s ${label.en}`, vi: `${label.vi} của ${n}` },
    value: stats.petCount,
    unit: { en: "moments kept", vi: "khoảnh khắc được giữ lại" },
    line: {
      en: stats.spanDays > 0 ? `across ${stats.spanDays.toLocaleString()} days` : "and this is just the start",
      vi: stats.spanDays > 0 ? `trải dài ${stats.spanDays.toLocaleString()} ngày` : "và đây mới chỉ là khởi đầu",
    },
    photos: picks.hero ? [picks.hero] : undefined,
  });

  // Then & Now — the first frame beside the latest one. Two real photographs and their two
  // real dates; it makes no claim about growth (the plan rules out inferring that from
  // bounding boxes) because it does not have to. The pictures do it themselves.
  if (picks.oldest && picks.newest && stats.spanDays >= 120) {
    cards.push({
      type: "then-now", field: "sun",
      title: { en: "then, and now", vi: "ngày ấy, và bây giờ" },
      line: {
        en: `${stats.spanDays.toLocaleString()} days between these two photos`,
        vi: `${stats.spanDays.toLocaleString()} ngày giữa hai tấm ảnh này`,
      },
      photos: [picks.oldest, picks.newest],
    });
  }

  // Calendar heatmap — needs enough span AND enough dots to look like a life. A year with
  // 25 captures renders as an empty grid with a guilt trip in it; the floor keeps it honest.
  if (stats.spanDays >= 60 && stats.petCount >= 40) {
    cards.push({
      type: "heatmap", field: "ink",
      title: { en: "the days you pressed the button", vi: "những ngày bạn đưa máy lên" },
      line: {
        en: `${stats.distinctDays.toLocaleString()} different days`,
        vi: `${stats.distinctDays.toLocaleString()} ngày khác nhau`,
      },
      data: { heatmap: stats.heatmap, firstAt: stats.firstAt, lastAt: stats.lastAt },
    });
  }

  // Time-of-day clock — thin histograms read as noise below ~100 captures.
  if (stats.petCount >= 100) {
    const peak = stats.hourHist.indexOf(Math.max(...stats.hourHist));
    cards.push({
      type: "clock", field: "park",
      title: { en: `${n} o'clock`, vi: `Giờ của ${n}` },
      line: {
        en: `most photos happen around ${peak}:00`,
        vi: `ảnh thường được chụp quanh ${peak} giờ`,
      },
      data: { hourHist: stats.hourHist },
    });
  }

  // Top spots — ranked counts only; home was stripped before this module ever saw places.
  if (stats.clusters.distinct >= 3 && stats.clusters.gpsShare >= 0.3) {
    cards.push({
      type: "top-spots", field: "sun",
      title: { en: "your places", vi: "những nơi của hai bạn" },
      line: {
        en: `${stats.clusters.distinct} spots beyond home`,
        vi: `${stats.clusters.distinct} địa điểm ngoài nhà`,
      },
      data: { top: stats.clusters.top },
    });
  }

  // Biggest day — a ten-photo day is a story; a three-photo "record" is not.
  if (stats.biggestDay && stats.biggestDay.count >= 10) {
    cards.push({
      type: "biggest-day", field: "fetch",
      title: { en: "the big day", vi: "ngày bùng nổ" },
      value: stats.biggestDay.count,
      unit: { en: "photos in one day", vi: "tấm ảnh trong một ngày" },
      line: { en: humanDate(stats.biggestDay.date, "en"), vi: humanDate(stats.biggestDay.date, "vi") },
      photos: picks.biggestDay.length ? picks.biggestDay : undefined,
      data: { date: stats.biggestDay.date },
    });
  }

  // Longest streak — a week is a habit; two days is a coincidence.
  if (stats.longestStreak.days >= 7) {
    cards.push({
      type: "streak", field: "park",
      title: { en: "the streak", vi: "chuỗi ngày không nghỉ" },
      value: stats.longestStreak.days,
      unit: { en: "days in a row", vi: "ngày liên tiếp" },
      line: {
        en: "not one day skipped",
        vi: "không sót một ngày nào",
      },
    });
  }

  // Archetype — the climax, over the pet it is describing.
  cards.push({
    type: "archetype", field: "ink",
    title: { en: `${n} is…`, vi: `${n} chính là…` },
    line: { en: archetype.lineEN, vi: archetype.lineVI },
    photos: picks.hero ? [picks.hero] : undefined,
    data: { id: archetype.id, nameEN: archetype.nameEN, nameVI: archetype.nameVI, emoji: archetype.emoji },
  });

  // Closer — the forward action; the loop this whole feature exists to feed.
  cards.push({
    type: "closer", field: "forest",
    title: { en: "and it keeps going", vi: "và hành trình vẫn tiếp tục" },
    line: nextRecapLine(stats.periodKey, n),
    photos: picks.collage.length ? picks.collage : undefined,
  });

  // The deck ceremony needs a deck. Opener + archetype + closer always qualify, so the
  // threshold is really about the middle: fewer than four total means the period was thin —
  // render one honest recap card instead of a parade with no floats.
  if (cards.length < 4) {
    return {
      mode: "single", periodKey: stats.periodKey, periodLabel: label,
      cards: [{
        type: "recap", field: "fetch",
        title: { en: `${n}, ${label.en}`, vi: `${n}, ${label.vi}` },
        value: stats.petCount,
        unit: { en: "moments", vi: "khoảnh khắc" },
        line: {
          en: "a quiet stretch — the good ones usually follow",
          vi: "một quãng lặng — những điều hay thường đến sau đó",
        },
        photos: picks.hero ? [picks.hero] : undefined,
      }],
    };
  }

  return { mode: "deck", periodKey: stats.periodKey, periodLabel: label, cards: cards.slice(0, 8) };
}

function humanDate(iso: string, locale: "en" | "vi"): string {
  const [y, m, d] = iso.split("-").map(Number);
  return locale === "en" ? `${d} ${MONTHS_EN[m - 1]} ${y}` : `ngày ${d}/${m}/${y}`;
}

function nextRecapLine(periodKey: string, petName: string): { en: string; vi: string } {
  if (/^\d{4}-\d{2}$/.test(periodKey)) {
    const [y, m] = periodKey.split("-").map(Number);
    const next = new Date(y, m, 1); // first of the following month
    const en = `${MONTHS_EN[next.getMonth()]} 1`;
    return {
      en: `come back on ${en} — ${petName}'s next month, wrapped`,
      vi: `hẹn bạn ngày 1/${next.getMonth() + 1} — tháng tiếp theo của ${petName}`,
    };
  }
  return {
    en: `keep the camera close — ${petName} isn't done`,
    vi: `cứ để máy ảnh thật gần — ${petName} còn nhiều chuyện để kể`,
  };
}
