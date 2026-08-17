/**
 * The story engine: what the montage says, decided from what the library knows.
 *
 * The input is never the pixels. By the time this runs, the metadata pass has already dated
 * every file, so the story is written from the shape of the timeline — how long they've had
 * the pet, which months are heavy with photos, whether the camera came out at night, how far
 * from home the photos wander. That is exactly the material of nostalgia: not "a dog on a
 * floor" but "you have photographed this dog every single week for three years".
 *
 * OpenAI turns that summary into a handful of short lines. When there is no key or the call
 * fails, the template fallback produces the same shape — the render must never block on a
 * third party. Both paths return a `Story`, and nothing downstream knows which wrote it.
 */
import type { DatedFile } from "./media.js";

export interface StoryChapter {
  /** `2024-06`, matching monthKey in select.ts. */
  month: string;
  /** ≤ 6 words, burned into the frame. */
  caption: string;
}

export interface Story {
  /** The cold-open line. */
  title: string;
  /** One line under the title, smaller. */
  subtitle: string;
  chapters: StoryChapter[];
  /** The mid-video card: one line at the turning point, where the rush pauses for a breath. */
  interlude: string;
  /** The end-card line: the emotional summary of the whole library. */
  closing: string;
  /**
   * The instrument palette for the ElevenLabs music prompt — sounds, not mood. The emotional
   * arc (nostalgic open, building warmth, joyful rush, bright resolve) is fixed by the
   * composition plan in music.ts so it always tracks the video's structure; asking the model
   * for mood here just fought that and reliably came back "melancholic".
   */
  musicStyle: string;
}

// ---------------------------------------------------------------------------
// Timeline summary
// ---------------------------------------------------------------------------

export interface TimelineSummary {
  totalPhotos: number;
  totalVideos: number;
  firstDate: string;
  lastDate: string;
  spanDays: number;
  distinctMonths: number;
  distinctDays: number;
  /** Months by photo count, heaviest first — the months that mattered. */
  busiestMonths: { month: string; count: number }[];
  /** Fraction of photos taken between 20:00 and 05:00. */
  nightFraction: number;
  /** Longest gap in days with no photos at all. */
  longestGapDays: number;
  /** Days whose photos are >5km from the modal location: trips, vet runs, adventures. */
  awayDays: number;
}

const DAY = 86_400_000;

/** Great-circle distance in km, close enough at these scales. */
function km(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const x = (bLon - aLon) * rad * Math.cos(((aLat + bLat) / 2) * rad);
  const y = (bLat - aLat) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

export function summarizeTimeline(
  dated: DatedFile[],
  gps: { lat: number; lon: number; capturedAt: number }[] = [],
): TimelineSummary {
  const photos = dated.filter((d) => d.kind === "photo");
  const videos = dated.filter((d) => d.kind === "video");
  const times = dated.map((d) => d.capturedAt).sort((a, b) => a - b);

  const monthOf = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };
  const dayOf = (t: number) => Math.floor(t / DAY);

  const byMonth = new Map<string, number>();
  const days = new Set<number>();
  let night = 0;
  for (const t of times) {
    byMonth.set(monthOf(t), (byMonth.get(monthOf(t)) ?? 0) + 1);
    days.add(dayOf(t));
    const h = new Date(t).getHours();
    if (h >= 20 || h < 5) night += 1;
  }

  let longestGap = 0;
  const sortedDays = [...days].sort((a, b) => a - b);
  for (let i = 1; i < sortedDays.length; i++) {
    longestGap = Math.max(longestGap, sortedDays[i] - sortedDays[i - 1]);
  }

  // Home is wherever most photos happen. Days with photos far from it are the adventures.
  let awayDays = 0;
  if (gps.length >= 5) {
    const mid = gps[Math.floor(gps.length / 2)];
    const home = { lat: mid.lat, lon: mid.lon };
    const far = new Set<number>();
    for (const g of gps) {
      if (km(home.lat, home.lon, g.lat, g.lon) > 5) far.add(dayOf(g.capturedAt));
    }
    awayDays = far.size;
  }

  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  return {
    totalPhotos: photos.length,
    totalVideos: videos.length,
    firstDate: times.length ? iso(times[0]) : "",
    lastDate: times.length ? iso(times[times.length - 1]) : "",
    spanDays: times.length ? Math.round((times[times.length - 1] - times[0]) / DAY) : 0,
    distinctMonths: byMonth.size,
    distinctDays: days.size,
    busiestMonths: [...byMonth.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([month, count]) => ({ month, count })),
    nightFraction: times.length ? night / times.length : 0,
    longestGapDays: longestGap,
    awayDays,
  };
}

// ---------------------------------------------------------------------------
// Story generation
// ---------------------------------------------------------------------------

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July",
                     "August", "September", "October", "November", "December"];

function humanMonth(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

/**
 * The fallback: templated, but from the same facts, so it still lands. These lines are the
 * floor for what the AI must beat, and the safety net when it is unreachable.
 */
export function templateStory(petName: string, s: TimelineSummary, months: string[]): Story {
  const years = Math.floor(s.spanDays / 365);
  const spanLine =
    years >= 2 ? `${years} years together`
    : years === 1 ? "a year together"
    : `${Math.max(1, Math.round(s.spanDays / 30))} months together`;

  const chapters: StoryChapter[] = months.map((month, i) => {
    if (i === 0) return { month, caption: `the day ${petName} arrived` };
    if (i === months.length - 1) return { month, caption: "and it's still going" };
    const busy = s.busiestMonths.find((b) => b.month === month);
    // No counts in the words: the renderer prints this month's figures on a chip directly
    // under the caption, so a line reading "319 photos this month alone" sits on top of
    // "319 moments · 24 days" and the sticker argues with itself.
    if (busy && busy.count > 50) return { month, caption: "the month it really began" };
    return { month, caption: `still every day, ${humanMonth(month).split(" ")[0].toLowerCase()}` };
  });

  return {
    title: `${petName}'s story`,
    subtitle: `${spanLine}, so far`,
    chapters,
    interlude: `somewhere along the way, ${petName} grew up`,
    closing: "and the best ones haven't happened yet.",
    musicStyle: "felt piano, warm acoustic guitar, soft strings, light handclaps, glockenspiel",
  };
}

/**
 * Ask OpenAI for the lines. gpt-4o-mini on purpose: this is six short strings on a latency
 * budget — the scan screen is buying the time — and the facts carry the emotion, not the
 * model. Temperature stays default; the prompt does the constraining.
 */
export async function generateStory(
  petName: string,
  species: string,
  summary: TimelineSummary,
  chapterMonths: string[],
): Promise<Story> {
  const fallback = templateStory(petName, summary, chapterMonths);
  const key = process.env.OPENAI_API_KEY;
  if (!key) return fallback;

  const facts = [
    `Pet: ${petName} (${species})`,
    `Photo library: ${summary.totalPhotos} photos, ${summary.totalVideos} videos`,
    `First photo ${summary.firstDate}, latest ${summary.lastDate} (${summary.spanDays} days, ~${(summary.spanDays / 365).toFixed(1)} years)`,
    `Photographed on ${summary.distinctDays} different days across ${summary.distinctMonths} months`,
    `Busiest months: ${summary.busiestMonths.map((b) => `${humanMonth(b.month)} (${b.count})`).join(", ")}`,
    summary.nightFraction > 0.25 ? `${Math.round(summary.nightFraction * 100)}% of photos taken late at night` : "",
    summary.awayDays > 3 ? `${summary.awayDays} days of photos taken away from home — trips together` : "",
    summary.longestGapDays > 30 ? `One quiet stretch of ${summary.longestGapDays} days with no photos` : "",
  ].filter(Boolean).join("\n");

  const body = {
    model: "gpt-4o-mini",
    response_format: { type: "json_object" as const },
    messages: [
      {
        role: "system" as const,
        content:
          "You write on-screen text for a fast-cut 30-to-45-second montage of someone's pet, built from their own photo library. " +
          "The pet is alive and well: this is a celebration of an ongoing life together. NEVER grief, loss, farewell, memorial or 'whisper' language — " +
          "the ache is 'look how much has already happened', and the video must end looking FORWARD: more memories coming, the journey continuing. " +
          "Tone: warm, understated, second person, a lump in the throat — never cute, never exclamation marks, no emoji. " +
          "Lowercase except names; keep the pet's name capitalized exactly as given. " +
          "THE LINES ARE ONE STORY, NOT SEPARATE CAPTIONS. Read in order — title, chapters, interlude, closing — they must tell a single clear arc a stranger could follow: " +
          "how it began, time gathering speed, a pause to feel it, and a present that is still unfolding. " +
          "Each chapter caption is one complete plain-language beat of that arc (it appears over that month's photos next to a date stamp): " +
          "the first names the beginning as a beginning, middle ones say plainly what changed or kept happening, the last plants a flag in today. " +
          "No cryptic fragments, no metaphors that need decoding on a fast cut — clarity beats poetry every time. " +
          "Every line must earn its place from the FACTS given. " +
          // The montage now draws the arithmetic itself: a stat chip under every chapter
          // sticker, a big numeral on the breath card, a three-column grid under the closing.
          // Lines that also recite the totals read as a caption arguing with the graphic
          // beside it — the closing said "756 days" directly above a column reading "756 /
          // days". So the words carry the meaning and the figures carry the count.
          "The video DRAWS THE NUMBERS ITSELF on screen beside these lines, so do NOT put counts or totals in your copy — " +
          "no photo counts, no day counts, no 'N moments'. Write what the numbers MEAN, and let them do the counting. " +
          "Return JSON: { \"title\": string (≤5 words), \"subtitle\": string (≤7 words), " +
          "\"chapters\": [{\"month\": \"YYYY-MM\", \"caption\": string (≤7 words)}] — one per given month, first = beginning, last = present day, " +
          "\"interlude\": string (≤8 words, shown alone on a dark card mid-video where the rush pauses — how much time slipped past, and that it kept going, written fresh from the FACTS, e.g. 'two years, and you never stopped'), " +
          "\"closing\": string (≤12 words, the gut-punch that opens outward: what all these photos add up to, ending on 'still going' energy — " +
          "NO numbers, they are printed underneath it — e.g. 'and the best ones haven't happened yet.'), " +
          "\"musicStyle\": string (≤12 words, ONLY instrument names for an instrumental track, e.g. 'felt piano, ukulele, handclaps, warm strings' — no mood words) }",
      },
      {
        role: "user" as const,
        content: `FACTS:\n${facts}\n\nChapter months (use exactly these, in order): ${chapterMonths.join(", ")}`,
      },
    ],
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`openai ${res.status}`);
    const json: any = await res.json();
    const raw = JSON.parse(json.choices?.[0]?.message?.content ?? "{}");

    // Trust nothing: a malformed field falls back per-field, so one bad line cannot take the
    // title card down with it. The name check exists because the "lowercase everything" style
    // instruction reliably drags the pet's name down with it.
    const fixName = (s: string) =>
      petName ? s.replace(new RegExp(petName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), petName) : s;
    const clamp = (s: unknown, words: number, fb: string) =>
      typeof s === "string" && s.trim() ? fixName(s.trim().split(/\s+/).slice(0, words).join(" ")) : fb;

    const chapters: StoryChapter[] = chapterMonths.map((month, i) => {
      const got = Array.isArray(raw.chapters)
        ? raw.chapters.find((c: any) => c?.month === month) ?? raw.chapters[i]
        : null;
      return { month, caption: clamp(got?.caption, 7, fallback.chapters[i]?.caption ?? "") };
    });

    // The closing is asked not to carry numbers at all now — the stat grid under it does the
    // counting — but the guard stays, because a model that ignores that instruction is
    // exactly the one liable to invent the figure. A made-up number here is fatal: "over 200
    // photos" under a library of 2,011 reads as the app not having looked, and now it would
    // also contradict the column printed directly beneath it. Any figure that does appear
    // must literally be in the facts, or the templated closing takes its place.
    const factNumbers = new Set((facts.match(/\d[\d,]*/g) ?? []).map((x) => x.replace(/,/g, "")));
    const closing = clamp(raw.closing, 12, fallback.closing);
    const closingNumbers = closing.match(/\d[\d,]*/g) ?? [];
    const honest = closingNumbers.every((x) => factNumbers.has(x.replace(/,/g, "")));

    return {
      title: clamp(raw.title, 5, fallback.title),
      subtitle: clamp(raw.subtitle, 7, fallback.subtitle),
      chapters,
      interlude: clamp(raw.interlude, 8, fallback.interlude),
      closing: honest ? closing : fallback.closing,
      musicStyle: clamp(raw.musicStyle, 12, fallback.musicStyle),
    };
  } catch {
    return fallback;
  }
}
