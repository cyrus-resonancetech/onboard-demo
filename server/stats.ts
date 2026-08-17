/**
 * The stats engine: pure, deterministic functions from index rows to a stats object.
 *
 * No UI, no LLM, no I/O — rows in, numbers out, so every stat is unit-testable against the
 * synthetic fixtures. The one non-negotiable rule from the plan: any stat computed over
 * vision columns carries its coverage (analyzed / total), and the card layer checks it.
 * A number computed over 8% of the library must never be presented as if it were the year.
 */
import type { MediaRow } from "./db.js";
import { REJECT } from "./select.js";

/**
 * "Blurry" means exactly what the montage means by it: soft enough that the selection
 * engine would refuse the frame. Single-sourcing the number keeps the two features from
 * disagreeing about the same photo — the montage quietly drops it, Wrapped celebrates it.
 */
const BLUR_THRESHOLD = 1 - REJECT.minSharpness;

/** Engine-facing row: camelCase, nullable analyzers, no paths, no pixels. */
export interface StatRow {
  capturedAt: number;
  mediaType: 0 | 1 | 2;
  durationMs: number | null;
  cameraFacing: number | null;
  petDetected: number | null; // null = not analyzed yet (folder grants presume pet)
  clusterId: number | null;
  sceneClass: number | null;
  humanFaceCount: number | null;
  motionBlur: number | null;
  sharpness: number | null;
  petCentering: number | null;
  analyzed: boolean;
}

export function fromMediaRow(r: MediaRow): StatRow {
  return {
    capturedAt: r.captured_at,
    mediaType: (r.media_type as 0 | 1 | 2) ?? 0,
    durationMs: r.duration_ms,
    cameraFacing: r.camera_facing,
    petDetected: r.pet_detected,
    clusterId: r.location_cluster_id,
    sceneClass: r.scene_class,
    humanFaceCount: r.human_face_count,
    motionBlur: r.motion_blur,
    sharpness: r.sharpness,
    petCentering: r.pet_centering,
    analyzed: r.analyzed_at !== null,
  };
}

export interface Period {
  key: string; // 'all', 'YYYY', or 'YYYY-MM'
  start: number; // inclusive
  end: number;   // exclusive
}

/** Resolve a period key against a row set ('all' needs the rows to know its own span). */
export function periodFor(key: string, rows: StatRow[]): Period {
  if (/^\d{4}-\d{2}$/.test(key)) {
    const [y, m] = key.split("-").map(Number);
    return { key, start: new Date(y, m - 1, 1).getTime(), end: new Date(y, m, 1).getTime() };
  }
  if (/^\d{4}$/.test(key)) {
    const y = Number(key);
    return { key, start: new Date(y, 0, 1).getTime(), end: new Date(y + 1, 0, 1).getTime() };
  }
  const times = rows.map((r) => r.capturedAt);
  const start = times.length ? Math.min(...times) : 0;
  const end = times.length ? Math.max(...times) + 1 : 1;
  return { key: "all", start, end };
}

export interface Coverage {
  analyzed: number;
  total: number;
  share: number;
}

const DAY = 86_400_000;

/** Local calendar day, because streaks and heatmaps are human units. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface PeriodStats {
  periodKey: string;
  /** Pet items in the period (photos + videos). */
  petCount: number;
  photoCount: number;
  videoCount: number;
  videoMinutes: number;
  spanDays: number;
  firstAt: number | null;
  lastAt: number | null;
  distinctDays: number;
  /** captures per local day, 'YYYY-MM-DD' → count */
  heatmap: Record<string, number>;
  hourHist: number[]; // 24 bins
  dowHist: number[];  // 7 bins, 0 = Sunday
  longestStreak: { days: number; endDay: string | null };
  biggestDay: { date: string; count: number } | null;
  clusters: {
    distinct: number;
    /** Ranked non-home spots as counts only — no ids, no coordinates, by construction. */
    top: { rank: number; count: number }[];
    gpsShare: number;
    homeExcluded: boolean;
  };
  indoorShare: { value: number; coverage: Coverage };
  coAppearance: { value: number; coverage: Coverage };
  blurShare: { value: number; coverage: Coverage };
  selfieShare: { value: number; coverage: Coverage };
  visionCoverage: Coverage;
}

function coverage(analyzed: number, total: number): Coverage {
  return { analyzed, total, share: total ? analyzed / total : 0 };
}

/** Share of rows passing `pick`, with coverage = rows where the field exists at all. */
function visionShare(rows: StatRow[], has: (r: StatRow) => boolean, hit: (r: StatRow) => boolean) {
  const known = rows.filter(has);
  const hits = known.filter(hit).length;
  return {
    value: known.length ? hits / known.length : 0,
    coverage: coverage(known.length, rows.length),
  };
}

export function computeStats(
  allRows: StatRow[],
  period: Period,
  homeClusterId: number | null,
): PeriodStats {
  const inPeriod = allRows.filter((r) => r.capturedAt >= period.start && r.capturedAt < period.end);
  // Folder grants presume pet (petDetected null on unanalyzed rows); an explicit 0 from a
  // real detector excludes the row from every pet stat.
  const rows = inPeriod.filter((r) => r.petDetected !== 0);

  const heatmap: Record<string, number> = {};
  const hourHist = new Array(24).fill(0);
  const dowHist = new Array(7).fill(0);
  for (const r of rows) {
    const k = dayKey(r.capturedAt);
    heatmap[k] = (heatmap[k] ?? 0) + 1;
    const d = new Date(r.capturedAt);
    hourHist[d.getHours()] += 1;
    dowHist[d.getDay()] += 1;
  }

  // Streaks over consecutive local days with ≥1 pet capture.
  const dayIdx = (ms: number) => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / DAY);
  const byDay = new Map<number, string>();
  for (const r of rows) byDay.set(dayIdx(r.capturedAt), dayKey(r.capturedAt));
  const days = [...byDay.keys()].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  let endIdx = -1;
  for (let i = 0; i < days.length; i++) {
    run = i > 0 && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    if (run > longest) { longest = run; endIdx = i; }
  }
  const longestStreak = {
    days: longest,
    endDay: endIdx >= 0 ? byDay.get(days[endIdx])! : null,
  };

  let biggestDay: { date: string; count: number } | null = null;
  for (const [date, count] of Object.entries(heatmap)) {
    if (!biggestDay || count > biggestDay.count || (count === biggestDay.count && date < biggestDay.date)) {
      biggestDay = { date, count };
    }
  }

  // Places: distinct clusters and ranked counts, with home stripped before anything ranks.
  // The payload carries rank + count only — cluster ids and centroids never leave the engine.
  const withGps = rows.filter((r) => r.clusterId !== null);
  const perCluster = new Map<number, number>();
  for (const r of withGps) perCluster.set(r.clusterId!, (perCluster.get(r.clusterId!) ?? 0) + 1);
  const nonHome = [...perCluster.entries()].filter(([id]) => id !== homeClusterId);
  const top = nonHome
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([, count], i) => ({ rank: i + 1, count }));

  const times = rows.map((r) => r.capturedAt);
  const firstAt = times.length ? Math.min(...times) : null;
  const lastAt = times.length ? Math.max(...times) : null;

  const analyzed = rows.filter((r) => r.analyzed);
  const videoRows = rows.filter((r) => r.mediaType === 1);

  return {
    periodKey: period.key,
    petCount: rows.length,
    photoCount: rows.length - videoRows.length,
    videoCount: videoRows.length,
    videoMinutes: Math.round(videoRows.reduce((s, r) => s + (r.durationMs ?? 0), 0) / 60_000 * 10) / 10,
    spanDays: firstAt !== null && lastAt !== null ? Math.round((lastAt - firstAt) / DAY) : 0,
    firstAt,
    lastAt,
    distinctDays: days.length,
    heatmap,
    hourHist,
    dowHist,
    longestStreak,
    biggestDay,
    clusters: {
      distinct: nonHome.length,
      top,
      gpsShare: rows.length ? withGps.length / rows.length : 0,
      homeExcluded: homeClusterId !== null,
    },
    indoorShare: visionShare(rows, (r) => r.sceneClass === 0 || r.sceneClass === 1, (r) => r.sceneClass === 0),
    coAppearance: visionShare(rows, (r) => r.humanFaceCount !== null, (r) => (r.humanFaceCount ?? 0) > 0),
    blurShare: visionShare(rows, (r) => r.motionBlur !== null, (r) => (r.motionBlur ?? 0) >= BLUR_THRESHOLD),
    selfieShare: visionShare(rows, (r) => r.cameraFacing === 0 || r.cameraFacing === 1, (r) => r.cameraFacing === 1),
    visionCoverage: coverage(analyzed.length, rows.length),
  };
}

// ---------------------------------------------------------------------------
// Sunset detection (Phase 4) — the check every trigger passes first
// ---------------------------------------------------------------------------

/**
 * ≥6 months of sustained pet history, then ≥90 days with zero new pet photos while the
 * library overall stays active. The last condition is what separates loss from "stopped
 * using the camera": if everything went quiet, the phone is in a drawer; if only the pet
 * went quiet, celebrate nothing, recompute nothing, and let Phase 4's policy speak.
 */
export function detectSunset(petRows: StatRow[], allRows: StatRow[], now: number): boolean {
  const petTimes = petRows.filter((r) => r.petDetected !== 0).map((r) => r.capturedAt);
  if (petTimes.length === 0) return false;
  const firstPet = Math.min(...petTimes);
  const lastPet = Math.max(...petTimes);
  if (lastPet - firstPet < 180 * DAY) return false;       // not enough history to infer
  if (now - lastPet < 90 * DAY) return false;             // pet photos still arriving
  const recentLibrary = allRows.filter((r) => r.capturedAt > lastPet && r.capturedAt <= now);
  return recentLibrary.length >= 5;                       // camera still alive → sunset
}
