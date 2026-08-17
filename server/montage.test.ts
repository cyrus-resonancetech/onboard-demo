/**
 * The montage's two guarantees, tested where they can actually be tested.
 *
 *   npx tsx --test server/montage.test.ts
 *
 * Both cover the same failure: a library that is overwhelmingly photos produced a montage
 * with no footage in it at all, and every stage had a plausible-looking reason to be the one
 * that dropped it. The rules are only worth stating if they hold on the shape of library
 * that broke them — a few thousand stills and a literal handful of videos — so that is what
 * the fixtures build.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { planCandidates, type DatedFile } from "./media.js";
import { DEFAULT_LIMITS, selectClips, type Candidate } from "./select.js";

const DAY = 86_400_000;
const START = Date.UTC(2024, 0, 1);

function dated(i: number, kind: "photo" | "video"): DatedFile {
  return {
    name: `${kind}-${i}.${kind === "video" ? "mp4" : "jpg"}`,
    file: `/lib/${kind}-${i}.${kind === "video" ? "mp4" : "jpg"}`,
    kind,
    // Spread over two years so the month buckets are genuinely full.
    capturedAt: START + i * 6 * 3600_000,
    size: kind === "video" ? 40_000_000 : 3_000_000,
    mtime: START + i * 6 * 3600_000,
    dateTrusted: true,
  };
}

function candidate(i: number, kind: "photo" | "video", sharpness: number): Candidate {
  return {
    id: `${kind}-${i}`,
    kind,
    capturedAt: START + i * 3 * DAY, // outside the burst window, so nothing dedupes away
    durationSec: kind === "video" ? 3 : undefined,
    petDetected: true,
    petBoxArea: 0.3,
    offCentre: 0.15,
    hasFace: false,
    sharpness,
    exposure: 0.5,
  };
}

test("planCandidates measures every video, however crowded the months are", () => {
  // 2,000 photos to 3 videos: the real library's ratio, where a month-spread that picks by
  // position selected footage roughly six percent of the time.
  const library = [
    ...Array.from({ length: 2000 }, (_, i) => dated(i, "photo")),
    ...Array.from({ length: 3 }, (_, i) => dated(i * 700 + 13, "video")),
  ].sort((a, b) => a.capturedAt - b.capturedAt);

  const picked = planCandidates(library);
  const videos = picked.filter((d) => d.kind === "video");

  assert.equal(videos.length, 3, "every video must reach the measuring pass");
  assert.ok(picked.length <= 220, `stayed inside the cap, got ${picked.length}`);
  // Reserving videos must not cost the photo spread its reach across the timeline.
  const months = new Set(picked.map((d) => new Date(d.capturedAt).toISOString().slice(0, 7)));
  assert.ok(months.size >= 12, `still spread across the library, got ${months.size} months`);
  // And the merged list stays in capture order, which the renderer's clock depends on.
  const times = picked.map((d) => d.capturedAt);
  assert.deepEqual(times, [...times].sort((a, b) => a - b), "chronological");
});

test("selectClips honours the video quota against sharper photos", () => {
  // Every photo out-scores every video on sharpness, which is exactly the real situation:
  // a frame pulled from motion is always softer than a still.
  const all = [
    ...Array.from({ length: 200 }, (_, i) => candidate(i, "photo", 0.9)),
    ...Array.from({ length: 4 }, (_, i) => candidate(1000 + i * 7, "video", 0.45)),
  ];

  const limits = { ...DEFAULT_LIMITS, maxClips: 20, perMonth: 3, minVideos: 3 };
  const selection = selectClips(all, limits);

  assert.equal(selection.videos.chosen, 3, "quota met despite every photo scoring higher");
  assert.equal(selection.videos.available, 4);
  assert.equal(selection.clips.length, 20, "quota swaps, it does not extend the cut");
  assert.equal(
    selection.clips.filter((c) => c.kind === "video").length, 3,
    "the clips actually carry the videos",
  );
  const times = selection.clips.map((c) => c.capturedAt);
  assert.deepEqual(times, [...times].sort((a, b) => a - b), "still chronological after swaps");
});

test("the quota asks for what exists and no more", () => {
  const all = [
    ...Array.from({ length: 60 }, (_, i) => candidate(i, "photo", 0.9)),
    candidate(500, "video", 0.45),
  ];
  const selection = selectClips(all, { ...DEFAULT_LIMITS, maxClips: 12, minVideos: 5 });

  assert.equal(selection.videos.available, 1);
  assert.equal(selection.videos.chosen, 1, "one video is all the library has");
  assert.equal(selection.clips.length, 12, "and the cut is still full length");
});

test("a library with no video still produces a montage", () => {
  const all = Array.from({ length: 40 }, (_, i) => candidate(i, "photo", 0.9));
  const limits = { ...DEFAULT_LIMITS, maxClips: 12, minVideos: 3 };
  const selection = selectClips(all, limits);

  assert.equal(selection.videos.chosen, 0);
  assert.equal(selection.videos.available, 0);
  // Length is the month spread's business, not the quota's: these 40 photos span four
  // months, so `perMonth` caps the cut below `maxClips` and that is the correct answer.
  // What matters here is that an unmeetable quota costs the montage nothing.
  assert.ok(
    selection.clips.length >= limits.minClips,
    `still a watchable cut, got ${selection.clips.length}`,
  );
  assert.ok(selection.clips.every((c) => c.kind === "photo"));
});

test("one long recording cannot fill the whole video quota", () => {
  // Four mined segments of one clip, plus a single segment of another from a different
  // season. Segments of a recording are minutes apart, so they share a month — which is how
  // three of them once filled `perMonth` between them and evicted the other video entirely.
  const long = [0, 1, 2, 3].map((k) => ({
    ...candidate(300, "video", 0.45),
    id: `long.mp4#${k}`,
    sourceId: "long.mp4",
    capturedAt: START + 300 * 3 * DAY + k * 30_000, // 30s apart, same day
  }));
  const other = { ...candidate(900, "video", 0.45), id: "other.mp4", sourceId: "other.mp4" };
  const all = [...Array.from({ length: 80 }, (_, i) => candidate(i, "photo", 0.9)), ...long, other];

  const selection = selectClips(all, {
    ...DEFAULT_LIMITS, maxClips: 20, perMonth: 3, minVideos: 6, maxPerSource: 2,
  });

  const fromLong = selection.clips.filter((c) => c.sourceId === "long.mp4");
  assert.equal(fromLong.length, 2, "capped at two segments from one recording");
  assert.ok(
    selection.clips.some((c) => c.id === "other.mp4"),
    "the other recording still gets in — spread across sources, not just months",
  );
});

test("soft videos still lose the reject gate, quota or not", () => {
  // The quota reserves slots among *survivors*; it must not resurrect a rejected clip.
  // `toCandidate` floors real videos at 0.45, so anything below the gate here is a caller
  // handing in something genuinely unusable.
  const all = [
    ...Array.from({ length: 40 }, (_, i) => candidate(i, "photo", 0.9)),
    candidate(500, "video", 0.05),
  ];
  const selection = selectClips(all, { ...DEFAULT_LIMITS, maxClips: 12, minVideos: 3 });

  assert.equal(selection.videos.available, 0, "a soft video is not an available video");
  assert.equal(selection.videos.chosen, 0);
  assert.equal(selection.rejected.soft, 1);
});
