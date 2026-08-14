import {
  DEFAULT_LIMITS,
  bestSegment,
  beatTimeline,
  monthKey,
  rejectReason,
  score,
  selectClips,
  snapToBeat,
  type Candidate,
} from "./select";

// The montage is only as good as its worst clip, so these tests are mostly about what gets
// thrown away. Every case here is a way a real library breaks a naive picker.

const AUG_2026 = Date.UTC(2026, 7, 12, 9, 0, 0);
const DAY = 86_400_000;

function good(over: Partial<Candidate> = {}): Candidate {
  return {
    id: Math.random().toString(36).slice(2),
    kind: "photo",
    capturedAt: AUG_2026,
    petBoxArea: 0.3,
    sharpness: 0.8,
    offCentre: 0.1,
    exposure: 0.5,
    hasFace: true,
    petDetected: true,
    ...over,
  };
}

describe("hard rejects", () => {
  it("keeps a good frame", () => {
    expect(rejectReason(good())).toBeNull();
  });

  it("rejects a frame with no pet in it", () => {
    expect(rejectReason(good({ petDetected: false }))).toBe("no-pet");
  });

  it("rejects a soft frame, because one blur reads louder than ten sharp frames", () => {
    expect(rejectReason(good({ sharpness: 0.2 }))).toBe("soft");
  });

  it("rejects a pet that is a speck in the distance", () => {
    expect(rejectReason(good({ petBoxArea: 0.05 }))).toBe("pet-too-small");
  });

  it("rejects both clipped black and blown white", () => {
    expect(rejectReason(good({ exposure: 0.05 }))).toBe("exposure");
    expect(rejectReason(good({ exposure: 0.97 }))).toBe("exposure");
  });
});

describe("score", () => {
  it("prefers a bigger pet, up to the cap", () => {
    expect(score(good({ petBoxArea: 0.4 }))).toBeGreaterThan(score(good({ petBoxArea: 0.15 })));
  });

  it("does not reward filling the whole frame past the cap", () => {
    // Past ~60% the pet is cropped or the lens is in its face. Without the cap, every month
    // bucket fills with accidental nose close-ups.
    expect(score(good({ petBoxArea: 0.95 }))).toBeCloseTo(score(good({ petBoxArea: 0.6 })), 5);
  });

  it("prefers sharp, centred, and a visible face", () => {
    expect(score(good({ sharpness: 0.9 }))).toBeGreaterThan(score(good({ sharpness: 0.5 })));
    expect(score(good({ offCentre: 0 }))).toBeGreaterThan(score(good({ offCentre: 0.8 })));
    expect(score(good({ hasFace: true }))).toBeGreaterThan(score(good({ hasFace: false })));
  });
});

describe("selectClips", () => {
  it("spreads across months instead of taking one enthusiastic afternoon", () => {
    // Twelve months of one modest photo each, plus a burst of twenty superb ones in a single
    // day. Score alone would return the burst and nothing else, and the video would say
    // nothing about time passing, which is the only thing it is about.
    const monthly = Array.from({ length: 12 }, (_, m) =>
      good({ id: `m${m}`, capturedAt: Date.UTC(2026, m, 15), petBoxArea: 0.2, sharpness: 0.5 }),
    );
    const burst = Array.from({ length: 20 }, (_, i) =>
      good({
        id: `b${i}`,
        capturedAt: Date.UTC(2026, 5, 20, 12, 0, i * 30),
        petBoxArea: 0.55,
        sharpness: 0.95,
      }),
    );

    const out = selectClips([...monthly, ...burst]);
    expect(out.monthsCovered).toBeGreaterThanOrEqual(10);
    const fromBurst = out.clips.filter((c) => c.id.startsWith("b")).length;
    expect(fromBurst).toBeLessThanOrEqual(DEFAULT_LIMITS.perMonth);
  });

  it("collapses a burst to its best frame, keeping the best not the first", () => {
    const worse = good({ id: "worse", capturedAt: AUG_2026, sharpness: 0.5 });
    const better = good({ id: "better", capturedAt: AUG_2026 + 2_000, sharpness: 0.95 });
    const out = selectClips([worse, better]);
    expect(out.clips.map((c) => c.id)).toEqual(["better"]);
    expect(out.rejected["duplicate-moment"]).toBe(1);
  });

  it("keeps two frames from the same day if they are far enough apart", () => {
    const morning = good({ id: "am", capturedAt: AUG_2026 });
    const evening = good({ id: "pm", capturedAt: AUG_2026 + 8 * 3_600_000 });
    expect(selectClips([morning, evening]).clips).toHaveLength(2);
  });

  it("returns clips in capture order, so the story runs forwards", () => {
    const items = [3, 1, 2].map((m) => good({ id: `m${m}`, capturedAt: Date.UTC(2026, m, 10) }));
    const times = selectClips(items).clips.map((c) => c.capturedAt);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("bookends the oldest and newest good frames", () => {
    const items = Array.from({ length: 6 }, (_, m) =>
      good({ id: `m${m}`, capturedAt: Date.UTC(2025, m * 2, 5) }),
    );
    const { bookends } = selectClips(items);
    expect(bookends?.oldest.id).toBe("m0");
    expect(bookends?.newest.id).toBe("m5");
  });

  it("respects the ceiling", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      good({ id: `x${i}`, capturedAt: Date.UTC(2024, i % 12, 1 + (i % 27)) }),
    );
    expect(selectClips(many).clips.length).toBeLessThanOrEqual(DEFAULT_LIMITS.maxClips);
  });

  it("tops up past month spreading rather than shipping a three-clip video", () => {
    // Two months, six usable frames each. Spreading alone yields 4, below the floor of 8.
    const items = [0, 1].flatMap((m) =>
      Array.from({ length: 6 }, (_, i) =>
        good({ id: `m${m}-${i}`, capturedAt: Date.UTC(2026, m, 1 + i * 3) }),
      ),
    );
    expect(selectClips(items).clips.length).toBeGreaterThanOrEqual(DEFAULT_LIMITS.minClips);
  });

  it("reports why a disappointing library was thrown away", () => {
    const out = selectClips([
      good({ petDetected: false }),
      good({ sharpness: 0.1 }),
      good({ petBoxArea: 0.01 }),
      good({ exposure: 0.99 }),
      good(),
    ]);
    expect(out.rejected).toMatchObject({
      "no-pet": 1,
      soft: 1,
      "pet-too-small": 1,
      exposure: 1,
    });
    expect(out.clips).toHaveLength(1);
  });

  it("says nothing rather than guessing when there is nothing usable", () => {
    const out = selectClips([good({ petDetected: false }), good({ sharpness: 0 })]);
    expect(out.clips).toHaveLength(0);
    expect(out.bookends).toBeNull();
    expect(out.monthsCovered).toBe(0);
  });
});

describe("bestSegment", () => {
  it("finds the sharpest window rather than slicing at random", () => {
    // The good second is at the end: a random or leading slice would take the blur.
    const c = good({ kind: "video", durationSec: 4, frameScores: [0.1, 0.1, 0.1, 0.9] });
    const { startSec, lengthSec } = bestSegment(c, 1);
    expect(startSec).toBeCloseTo(3, 1);
    expect(lengthSec).toBe(1);
  });

  it("skips the settling moment when it has no frame data", () => {
    const { startSec } = bestSegment(good({ kind: "video", durationSec: 3 }), 1.5);
    expect(startSec).toBeGreaterThan(0);
  });

  it("never asks for more than the clip has", () => {
    const { startSec, lengthSec } = bestSegment(good({ kind: "video", durationSec: 0.8 }), 1.5);
    expect(lengthSec).toBeCloseTo(0.8, 5);
    expect(startSec).toBe(0);
  });
});

describe("beat grid", () => {
  it("snaps a cut to the nearest beat", () => {
    // 120bpm = one beat every 0.5s.
    expect(snapToBeat(1.24, 120)).toBeCloseTo(1.0, 5);
    expect(snapToBeat(1.26, 120)).toBeCloseTo(1.5, 5);
  });

  it("honours a track that does not start on zero", () => {
    // With a 0.2s offset the grid is 0.2 / 0.7 / 1.2, so 0.9 belongs to 0.7, not 1.0.
    expect(snapToBeat(0.9, 120, 0.2)).toBeCloseTo(0.7, 5);
    expect(snapToBeat(1.05, 120, 0.2)).toBeCloseTo(1.2, 5);
    // The same input lands differently on an unoffset grid, which is the point of offset.
    expect(snapToBeat(0.9, 120, 0)).toBeCloseTo(1.0, 5);
  });

  it("never snaps to a negative time", () => {
    expect(snapToBeat(0.01, 120, 0)).toBeGreaterThanOrEqual(0);
  });

  it("lays every cut on the grid, so nothing drifts off the beat", () => {
    const { cuts, totalSec } = beatTimeline(16, 100, 2);
    const beat = 60 / 100;
    for (const t of cuts) expect(Math.abs(t / beat - Math.round(t / beat))).toBeLessThan
      (1e-9);
    expect(cuts).toHaveLength(16);
    expect(totalSec).toBeCloseTo(16 * beat * 2, 5);
  });
});

describe("monthKey", () => {
  it("buckets by calendar month", () => {
    expect(monthKey(Date.UTC(2026, 7, 1))).toMatch(/^2026-0[78]$/);
    expect(monthKey(Date.UTC(2026, 0, 31))).toMatch(/^202[56]-(01|12)$/);
  });
});
