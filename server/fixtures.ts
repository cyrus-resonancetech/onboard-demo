/**
 * Synthetic libraries: the whole testing strategy.
 *
 * You cannot QA streaks, archetypes or sunset detection against a developer's camera roll.
 * This generator fabricates index rows from a profile spec — date ranges, daily rates, GPS
 * clusters, hour distributions, blur rates — without a single real image. Seeded RNG, so
 * every fixture is deterministic and every test failure reproduces.
 */
import type { StatRow } from "./stats.js";

/** mulberry32: tiny, seeded, good enough for fixtures. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 86_400_000;

export interface Profile {
  name: string;
  /** ISO dates, inclusive start, exclusive end. */
  start: string;
  end: string;
  /** Pet items per day (fractional = probability of one). */
  dailyRate: (dayIndex: number, totalDays: number) => number;
  /** Pick a capture hour 0–23. */
  hour?: (r: () => number) => number;
  /** Cluster ids with weights; null = no GPS at all. */
  clusters?: { id: number; weight: number }[] | null;
  gpsShare?: number;       // share of items that carry a cluster (default 0.7)
  videoShare?: number;     // default 0.1
  frontShare?: number;     // front-camera share (default 0.1)
  faceShare?: number;      // human co-appearance share (default 0.2)
  blurShare?: number;      // motion-blur share (default 0.1)
  indoorShare?: number | null; // null = scene analyzer absent
  analyzedShare?: number;  // vision coverage (default 1)
  /** Non-pet items per day, for sunset scenarios where the library stays active. */
  nonPetDailyRate?: (dayIndex: number, totalDays: number) => number;
}

export function makeRows(p: Profile, seed = 42): { petRows: StatRow[]; allRows: StatRow[] } {
  const r = rng(seed);
  const start = Date.parse(`${p.start}T00:00:00`);
  const end = Date.parse(`${p.end}T00:00:00`);
  const totalDays = Math.round((end - start) / DAY);
  const gpsShare = p.gpsShare ?? 0.7;
  const clusters = p.clusters === undefined
    ? [{ id: 1, weight: 6 }, { id: 2, weight: 2 }, { id: 3, weight: 1 }]
    : p.clusters;

  const pickCluster = (): number | null => {
    if (!clusters || r() > gpsShare) return null;
    const total = clusters.reduce((s, c) => s + c.weight, 0);
    let roll = r() * total;
    for (const c of clusters) { roll -= c.weight; if (roll <= 0) return c.id; }
    return clusters[clusters.length - 1].id;
  };

  const petRows: StatRow[] = [];
  const allRows: StatRow[] = [];

  for (let d = 0; d < totalDays; d++) {
    const makeItem = (pet: boolean) => {
      const hour = pet && p.hour ? p.hour(r) : Math.floor(r() * 14) + 7;
      const analyzed = r() < (p.analyzedShare ?? 1);
      const video = r() < (p.videoShare ?? 0.1);
      const row: StatRow = {
        capturedAt: start + d * DAY + hour * 3_600_000 + Math.floor(r() * 3_540_000),
        mediaType: video ? 1 : 0,
        durationMs: video ? 3000 + Math.floor(r() * 27_000) : null,
        cameraFacing: analyzed ? (r() < (p.frontShare ?? 0.1) ? 1 : 0) : null,
        petDetected: analyzed ? (pet ? 1 : 0) : null,
        clusterId: pet ? pickCluster() : null,
        sceneClass: analyzed && p.indoorShare !== null && p.indoorShare !== undefined
          ? (r() < p.indoorShare ? 0 : 1)
          : null,
        humanFaceCount: analyzed ? (r() < (p.faceShare ?? 0.2) ? 1 : 0) : null,
        motionBlur: analyzed ? (r() < (p.blurShare ?? 0.1) ? 0.8 : 0.1) : null,
        sharpness: analyzed ? 0.4 + r() * 0.6 : null,
        petCentering: analyzed ? r() * 0.5 : null,
        analyzed,
      };
      allRows.push(row);
      // An unanalyzed row is pet-presumed by the engine, matching folder-grant behavior.
      if (pet || !analyzed) petRows.push(row);
    };

    const rate = p.dailyRate(d, totalDays);
    const n = Math.floor(rate) + (r() < rate % 1 ? 1 : 0);
    for (let i = 0; i < n; i++) makeItem(true);

    const nonPet = p.nonPetDailyRate ? p.nonPetDailyRate(d, totalDays) : 0;
    const m = Math.floor(nonPet) + (r() < nonPet % 1 ? 1 : 0);
    for (let i = 0; i < m; i++) makeItem(false);
  }

  return { petRows, allRows };
}

// ---------------------------------------------------------------------------
// The profiles the plan names
// ---------------------------------------------------------------------------

export const PROFILES = {
  /** New puppy: a photo flood for two months, then steady life together. */
  puppyBoom: (): Profile => ({
    name: "puppy-boom-then-steady",
    start: "2024-01-15", end: "2026-08-01",
    dailyRate: (d) => (d < 60 ? 6 : 0.8),
    indoorShare: 0.55,
  }),
  /** Adult adoption: moderate from day one. */
  adultAdoption: (): Profile => ({
    name: "adult-adoption",
    start: "2025-03-01", end: "2026-08-01",
    dailyRate: () => 1.2,
    indoorShare: 0.5,
  }),
  /** Sparse: 25 photos across a year — must produce the single-card fallback. */
  sparse: (): Profile => ({
    name: "sparse-25",
    start: "2025-08-01", end: "2026-08-01",
    dailyRate: () => 25 / 365,
    clusters: null,
    indoorShare: null,
    analyzedShare: 0.5,
  }),
  /** Two pets in one folder — one identity in v1; stats must still hold together. */
  twoPetsMixed: (): Profile => ({
    name: "two-pets-mixed",
    start: "2024-06-01", end: "2026-08-01",
    dailyRate: () => 2.2,
    indoorShare: 0.6,
  }),
  /** No GPS anywhere: places card must be ineligible, nothing crashes. */
  noGps: (): Profile => ({
    name: "no-gps",
    start: "2025-01-01", end: "2026-08-01",
    dailyRate: () => 1,
    clusters: null,
    indoorShare: 0.5,
  }),
  /** Front-camera heavy: the selfie stat's fixture. */
  frontCameraHeavy: (): Profile => ({
    name: "front-camera-heavy",
    start: "2025-06-01", end: "2026-08-01",
    dailyRate: () => 1.5,
    frontShare: 0.7,
    indoorShare: 0.6,
  }),
  /**
   * Sunset: a year of steady pet photos, then the pet stops appearing while the library
   * keeps moving. The safety layer must catch this and go quiet.
   */
  sunset: (now = "2026-08-01"): Profile => {
    const end = now;
    return {
      name: "sunset",
      start: "2025-01-01", end,
      // Pet photos for the first ~380 days, then zero.
      dailyRate: (d) => (d < 380 ? 1.5 : 0),
      // The camera keeps living: non-pet photos continue to the end.
      nonPetDailyRate: () => 0.8,
      indoorShare: 0.5,
    };
  },
  /** Weekend-heavy rhythm, for the Weekend Star rule. */
  weekendWarrior: (): Profile => ({
    name: "weekend-warrior",
    start: "2025-08-01", end: "2026-08-01",
    dailyRate: (d) => {
      const dow = new Date(Date.parse("2025-08-01T00:00:00") + d * 86_400_000).getDay();
      return dow === 0 || dow === 6 ? 4 : 0.4;
    },
    indoorShare: 0.5,
  }),
  /** After-dark photographer, for the Night Owl rule. */
  nightOwl: (): Profile => ({
    name: "night-owl",
    start: "2025-08-01", end: "2026-08-01",
    dailyRate: () => 1.5,
    hour: (r) => (r() < 0.5 ? 21 + Math.floor(r() * 3) : Math.floor(r() * 21)),
    indoorShare: 0.7,
  }),
};
