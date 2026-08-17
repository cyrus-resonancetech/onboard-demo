/**
 * Pet Diary onboarding: choosing what goes in the first video.
 *
 * This module is deliberately pure and platform-free. Nothing here imports React, Expo,
 * Vision, ML Kit or the filesystem: it takes already-detected candidates in and returns an
 * edit plan out. That is what makes the risky part of this feature testable on a laptop,
 * because the thing that decides whether the video is good is the selection, not the
 * rendering, and selection bugs are invisible until you watch twenty seconds of blur.
 *
 * The platform layers sit either side of it:
 *   detection (Vision / ML Kit)  ->  THIS  ->  render (ffmpeg / AVFoundation)
 */

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** A library item after on-device detection has looked at it. */
export interface Candidate {
  id: string;
  kind: "photo" | "video";
  /** Capture date from library metadata, epoch ms. Never file-modified date. */
  capturedAt: number;
  /** Video length in seconds; absent for photos. */
  durationSec?: number;
  /** 0..1 fraction of frame area covered by the pet's bounding box. */
  petBoxArea: number;
  /** 0..1 normalised sharpness (Laplacian variance, scaled by the detector). */
  sharpness: number;
  /** 0..1 distance of the box centre from frame centre, 0 = dead centre. */
  offCentre: number;
  /** 0..1 exposure quality, 0.5 = well exposed, 0 and 1 = clipped. */
  exposure: number;
  /** The detector found a head/face inside the pet box. */
  hasFace: boolean;
  /** No pet found at all. Kept as a field so the caller can pass everything it scanned. */
  petDetected: boolean;
  /** For videos: per-second sampled scores, used to pick which second to cut. */
  frameScores?: number[];
  /**
   * The file this came from, when several candidates are slices of one recording.
   *
   * Absent for anything that is its own source. Present, it is what stops a two-minute video
   * donating its every segment to the cut and playing as one long uninterrupted block in the
   * middle of a montage that is supposed to be moving through years.
   */
  sourceId?: string;
}

export interface SelectionLimits {
  /** The hard floor from the spec: below this, do not build a montage at all. */
  minClips: number;
  /** Ceiling on clips in the montage. */
  maxClips: number;
  /** Per calendar month, at most this many clips, so one big Saturday cannot dominate. */
  perMonth: number;
  /**
   * Clips that must be video, if the library holds that many usable ones.
   *
   * A quota rather than a scoring nudge, because scoring cannot win this argument. Every
   * synthetic detector field here is a constant, so `score` separates candidates almost
   * entirely on sharpness — and a frame pulled from motion is *always* softer than a still.
   * In a library of 2,068 photos and 3 videos the footage loses every comparison and the
   * "montage" is a slideshow. Reserving slots is the only thing that actually guarantees
   * movement in a video that is supposed to be one.
   */
  minVideos: number;
  /**
   * Segments any single recording may contribute.
   *
   * The quota fills itself best-first, and the best segments of a two-minute clip are all in
   * that same two-minute clip — so without this the montage played four consecutive slices
   * of one afternoon while a different video, from a different season, was dropped entirely.
   * Spreading across sources is the same instinct as spreading across months.
   */
  maxPerSource: number;
}

export const DEFAULT_LIMITS: SelectionLimits = {
  minClips: 8, maxClips: 20, perMonth: 2, minVideos: 2, maxPerSource: 2,
};

// ---------------------------------------------------------------------------
// Hard rejects
// ---------------------------------------------------------------------------

/**
 * Thresholds are deliberately strict. A library is mostly unusable frames, and the montage
 * is only as good as its worst clip: one blurry shot reads as "this app is broken" far more
 * loudly than ten good ones read as "this app is good". Rejecting too much is recoverable
 * (the quality floor catches it and we ship a shorter video). Rejecting too little is not.
 */
export const REJECT = {
  minSharpness: 0.35,
  minBoxArea: 0.08,
  /** Exposure is a two-sided reject: clipped black and blown white are both unusable. */
  exposureWindow: [0.18, 0.86] as const,
  /** Two candidates within this window are treated as the same moment (burst shots). */
  duplicateWindowMs: 10_000,
};

export type RejectReason =
  | "no-pet"
  | "soft"
  | "pet-too-small"
  | "exposure"
  | "duplicate-moment";

/** Why a single candidate cannot be used, or null if it survives. */
export function rejectReason(c: Candidate): RejectReason | null {
  if (!c.petDetected) return "no-pet";
  if (c.petBoxArea < REJECT.minBoxArea) return "pet-too-small";
  if (c.sharpness < REJECT.minSharpness) return "soft";
  const [lo, hi] = REJECT.exposureWindow;
  if (c.exposure < lo || c.exposure > hi) return "exposure";
  return null;
}

// ---------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------

/**
 * Ranked roughly in the order the spec lists, with box area dominant.
 *
 * Box area is capped rather than linear: past about 60% of frame the pet is cropped or the
 * lens is in its face, which photographs badly, so more is no longer better. Without the cap
 * the top of every month bucket fills with accidental nose close-ups.
 */
export function score(c: Candidate): number {
  const area = Math.min(c.petBoxArea, 0.6) / 0.6;
  const centred = 1 - Math.min(c.offCentre, 1);
  // Distance from ideal exposure (0.5), rescaled so 0.5 -> 1 and the window edges -> ~0.
  const exposed = 1 - Math.min(Math.abs(c.exposure - 0.5) / 0.5, 1);

  return (
    area * 0.40 +
    c.sharpness * 0.25 +
    centred * 0.15 +
    (c.hasFace ? 1 : 0) * 0.12 +
    exposed * 0.08
  );
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

/** `2026-08` for bucketing. Local time on purpose: months are a human unit here. */
export function monthKey(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Collapse burst shots to their single best frame.
 *
 * Sorted by score, so the first candidate to claim a time window is the best one in it. A
 * naive time-sorted pass would keep whichever happened to be first and throw away the good
 * one from the same burst.
 */
function dropDuplicateMoments(ranked: Candidate[]): Candidate[] {
  const kept: Candidate[] = [];
  for (const c of ranked) {
    const clash = kept.some(
      (k) => Math.abs(k.capturedAt - c.capturedAt) < REJECT.duplicateWindowMs,
    );
    if (!clash) kept.push(c);
  }
  return kept;
}

export interface Selection {
  /** Chronological, ready to lay on a timeline. */
  clips: Candidate[];
  /** The oldest and newest good frames: the one cut that carries the growth story. */
  bookends: { oldest: Candidate; newest: Candidate } | null;
  /** Everything that was thrown away, by reason, for debugging a disappointing video. */
  rejected: Record<RejectReason, number>;
  /** Distinct months represented, which is what makes the montage feel like a life. */
  monthsCovered: number;
  /** How many of `clips` are video, and how many the library could have supplied. */
  videos: { chosen: number; available: number };
}

/**
 * Pick the clips for the montage: reject, dedupe, spread across months, cap.
 *
 * Month bucketing before the global cap is the whole trick. Taking the top N by score alone
 * gives ten clips from one enthusiastic afternoon and no sense of time passing, which is the
 * only thing the video is actually about.
 */
export function selectClips(
  all: Candidate[],
  limits: SelectionLimits = DEFAULT_LIMITS,
): Selection {
  const rejected: Record<RejectReason, number> = {
    "no-pet": 0,
    soft: 0,
    "pet-too-small": 0,
    exposure: 0,
    "duplicate-moment": 0,
  };

  const survivors: Candidate[] = [];
  for (const c of all) {
    const reason = rejectReason(c);
    if (reason) rejected[reason] += 1;
    else survivors.push(c);
  }

  const ranked = [...survivors].sort((a, b) => score(b) - score(a));
  const deduped = dropDuplicateMoments(ranked);
  rejected["duplicate-moment"] = ranked.length - deduped.length;

  // Best-first within each month, so `perMonth` takes the best rather than the earliest.
  const byMonth = new Map<string, Candidate[]>();
  for (const c of deduped) {
    const key = monthKey(c.capturedAt);
    const bucket = byMonth.get(key);
    if (bucket) bucket.push(c);
    else byMonth.set(key, [c]);
  }

  /**
   * Segments taken per recording, enforced from here on.
   *
   * It has to bind on the month spread and not just the video quota: mined segments share a
   * month by construction (they are minutes apart), so a `perMonth` of three was free to
   * fill itself with three slices of the same afternoon before the quota had any say — which
   * is exactly what it did. For a photo the source is its own id, so the cap never binds.
   */
  const perSource = new Map<string, number>();
  const sourceOf = (c: Candidate) => c.sourceId ?? c.id;
  const roomFor = (c: Candidate) => (perSource.get(sourceOf(c)) ?? 0) < limits.maxPerSource;
  const claim = (c: Candidate) => perSource.set(sourceOf(c), (perSource.get(sourceOf(c)) ?? 0) + 1);

  const spread: Candidate[] = [];
  for (const bucket of byMonth.values()) {
    let taken = 0;
    for (const c of bucket) {
      if (taken >= limits.perMonth) break;
      if (!roomFor(c)) continue;
      spread.push(c);
      claim(c);
      taken += 1;
    }
  }

  // If month spreading left us short of a watchable video, top up with the next best
  // remaining candidates. A thin month is a worse problem than a repeated month.
  if (spread.length < limits.minClips) {
    const taken = new Set(spread.map((c) => c.id));
    for (const c of deduped) {
      if (spread.length >= limits.minClips) break;
      if (taken.has(c.id) || !roomFor(c)) continue;
      spread.push(c);
      claim(c);
    }
  }

  // Trim to the ceiling by dropping the weakest.
  const capped = spread.sort((a, b) => score(b) - score(a)).slice(0, limits.maxClips);

  // Then honour the video quota, which the sort above has almost certainly just violated.
  // Footage is swapped in for the weakest photos rather than appended, so the montage keeps
  // its length; the swap runs best-video-first so a quota of two takes the two best.
  const availableVideos = deduped.filter((c) => c.kind === "video");
  const want = Math.min(limits.minVideos, availableVideos.length, limits.maxClips);
  const inCut = new Set(capped.map((c) => c.id));
  const missing = availableVideos.filter((v) => !inCut.has(v.id));

  // The trim above may have dropped candidates the spread had claimed, so the per-source
  // tally is rebuilt from what actually survived rather than carried over.
  perSource.clear();
  for (const c of capped) claim(c);

  let held = capped.filter((c) => c.kind === "video").length;
  for (const video of missing) {
    if (held >= want) break;
    if (!roomFor(video)) continue;
    // Drop the weakest photo, never another video.
    let weakest = -1;
    for (let i = 0; i < capped.length; i++) {
      if (capped[i].kind !== "photo") continue;
      if (weakest < 0 || score(capped[i]) < score(capped[weakest])) weakest = i;
    }
    if (weakest < 0) break; // an all-video cut already; nothing to trade
    capped[weakest] = video;
    claim(video);
    held += 1;
  }

  capped.sort((a, b) => a.capturedAt - b.capturedAt);

  const bookends =
    capped.length >= 2
      ? { oldest: capped[0], newest: capped[capped.length - 1] }
      : null;

  return {
    clips: capped,
    bookends,
    rejected,
    monthsCovered: new Set(capped.map((c) => monthKey(c.capturedAt))).size,
    videos: { chosen: held, available: availableVideos.length },
  };
}

// ---------------------------------------------------------------------------
// Which second of a video to use
// ---------------------------------------------------------------------------

/**
 * Pick where to start a video clip, by scoring sampled frames rather than slicing randomly.
 *
 * Random slices land on pans and motion blur roughly as often as not, which is the single
 * most common way a montage of good footage still looks bad.
 */
export function bestSegment(c: Candidate, wantSec = 1.5): { startSec: number; lengthSec: number } {
  const total = c.durationSec ?? wantSec;
  const length = Math.min(wantSec, total);
  const scores = c.frameScores;
  if (!scores || scores.length === 0) {
    // No per-frame data: skip the first moment, which is usually the camera settling.
    return { startSec: Math.min(0.4, Math.max(0, total - length)), lengthSec: length };
  }

  // Slide a window of `length` seconds and take the highest mean score.
  const perSec = scores.length / total;
  const windowFrames = Math.max(1, Math.round(length * perSec));
  let bestStart = 0;
  let bestMean = -Infinity;
  for (let i = 0; i + windowFrames <= scores.length; i++) {
    let sum = 0;
    for (let j = i; j < i + windowFrames; j++) sum += scores[j];
    const mean = sum / windowFrames;
    if (mean > bestMean) {
      bestMean = mean;
      bestStart = i;
    }
  }
  return { startSec: bestStart / perSec, lengthSec: length };
}

// ---------------------------------------------------------------------------
// Beat grid
// ---------------------------------------------------------------------------

/**
 * Snap a cut time to the nearest beat.
 *
 * Unsynced cuts read as amateur no matter how good the frames are, and the fix is cheap:
 * every cut lands on the grid, and clip lengths become "however long until the next beat"
 * rather than a fixed 1.5s.
 */
export function snapToBeat(timeSec: number, bpm: number, offsetSec = 0): number {
  const beat = 60 / bpm;
  const n = Math.round((timeSec - offsetSec) / beat);
  return Math.max(0, offsetSec + n * beat);
}

/**
 * Lay clips onto the beat grid, one clip per `beatsPerClip`, and report the total length.
 * The caller renders against these times; nothing here touches media.
 */
export function beatTimeline(
  count: number,
  bpm: number,
  beatsPerClip = 2,
  offsetSec = 0,
): { cuts: number[]; totalSec: number } {
  const beat = 60 / bpm;
  const cuts: number[] = [];
  for (let i = 0; i < count; i++) cuts.push(offsetSec + i * beat * beatsPerClip);
  return { cuts, totalSec: offsetSec + count * beat * beatsPerClip };
}
