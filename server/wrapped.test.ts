/**
 * The Wrapped engine's tests, all against synthetic fixtures — no real images anywhere.
 * Runs with the Node built-in runner:   npx tsx --test server/wrapped.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyArchetype } from "./archetypes.js";
import { PROFILES, makeRows } from "./fixtures.js";
import { computeStats, detectSunset, periodFor, type StatRow } from "./stats.js";
import { computeTriggers, type TriggerState } from "./triggers.js";
import { buildDeck, pickPhotos } from "./wrapped.js";

const at = (iso: string): number => Date.parse(iso);

/** A bare pet row at a moment, for known-answer tests. */
const row = (iso: string, over: Partial<StatRow> = {}): StatRow => ({
  capturedAt: at(iso),
  mediaType: 0,
  durationMs: null,
  cameraFacing: 0,
  petDetected: 1,
  clusterId: null,
  sceneClass: null,
  humanFaceCount: null,
  motionBlur: null,
  sharpness: 0.8,
  petCentering: 0.1,
  analyzed: true,
  ...over,
});

const freshState = (): TriggerState => ({
  firedKeys: new Set(),
  lastNotifiedAt: null,
  gotchaDate: null,
  lastMilestone: 0,
});

// ---------------------------------------------------------------------------
// Stats: known answers
// ---------------------------------------------------------------------------

test("streak counts consecutive local days and survives a gap", () => {
  const rows = [
    row("2026-03-01T10:00:00"), row("2026-03-02T11:00:00"), row("2026-03-03T09:00:00"),
    // gap
    row("2026-03-10T10:00:00"), row("2026-03-11T10:00:00"), row("2026-03-12T10:00:00"),
    row("2026-03-13T10:00:00"), row("2026-03-13T18:00:00"), // double-count day stays one day
  ];
  const s = computeStats(rows, periodFor("2026-03", rows), null);
  assert.equal(s.longestStreak.days, 4);
  assert.equal(s.longestStreak.endDay, "2026-03-13");
  assert.equal(s.distinctDays, 7);
});

test("biggest day picks the densest calendar day, earliest on ties", () => {
  const rows = [
    row("2026-05-02T08:00:00"), row("2026-05-02T09:00:00"), row("2026-05-02T10:00:00"),
    row("2026-05-20T08:00:00"), row("2026-05-20T09:00:00"), row("2026-05-20T10:00:00"),
    row("2026-05-21T08:00:00"),
  ];
  const s = computeStats(rows, periodFor("2026-05", rows), null);
  assert.deepEqual(s.biggestDay, { date: "2026-05-02", count: 3 });
});

test("hour histogram bins on local hours; period filter excludes outside rows", () => {
  const rows = [
    row("2026-04-01T06:15:00"), row("2026-04-02T06:45:00"), row("2026-04-03T21:05:00"),
    row("2026-05-01T06:00:00"), // outside April
  ];
  const s = computeStats(rows, periodFor("2026-04", rows), null);
  assert.equal(s.petCount, 3);
  assert.equal(s.hourHist[6], 2);
  assert.equal(s.hourHist[21], 1);
});

test("vision stats carry coverage; unanalyzed rows are pet-presumed but not counted as signal", () => {
  const rows = [
    row("2026-06-01T10:00:00", { humanFaceCount: 1 }),
    row("2026-06-02T10:00:00", { humanFaceCount: 0 }),
    row("2026-06-03T10:00:00", { analyzed: false, humanFaceCount: null, petDetected: null, cameraFacing: null, sharpness: null, petCentering: null, motionBlur: null }),
  ];
  const s = computeStats(rows, periodFor("2026-06", rows), null);
  assert.equal(s.petCount, 3);
  assert.equal(s.coAppearance.coverage.analyzed, 2);
  assert.equal(s.coAppearance.coverage.total, 3);
  assert.equal(s.coAppearance.value, 0.5);
});

test("home cluster is stripped from places before ranking", () => {
  const rows = [
    row("2026-07-01T10:00:00", { clusterId: 1 }), row("2026-07-02T10:00:00", { clusterId: 1 }),
    row("2026-07-03T10:00:00", { clusterId: 1 }), row("2026-07-04T10:00:00", { clusterId: 2 }),
    row("2026-07-05T10:00:00", { clusterId: 3 }), row("2026-07-06T10:00:00", { clusterId: 3 }),
  ];
  const s = computeStats(rows, periodFor("2026-07", rows), 1);
  assert.equal(s.clusters.distinct, 2);              // cluster 1 (home) gone
  assert.deepEqual(s.clusters.top.map((t) => t.count), [2, 1]);
  // Rank + count only: no ids, no coordinates, nothing namable.
  for (const t of s.clusters.top) assert.deepEqual(Object.keys(t).sort(), ["count", "rank"]);
});

// ---------------------------------------------------------------------------
// Archetypes: deterministic, total, coverage-guarded
// ---------------------------------------------------------------------------

test("every fixture profile gets exactly one archetype, deterministically", () => {
  for (const make of Object.values(PROFILES)) {
    const profile = make();
    const { petRows } = makeRows(profile, 7);
    const stats = computeStats(petRows, periodFor("all", petRows), null);
    const a1 = classifyArchetype(stats);
    const a2 = classifyArchetype(computeStats(petRows, periodFor("all", petRows), null));
    assert.ok(a1.id, `${profile.name} got no archetype`);
    assert.equal(a1.id, a2.id, `${profile.name} flickered between runs`);
    assert.ok(a1.nameVI.length > 0, `${profile.name} missing VI name`);
  }
});

test("night-owl and weekend rhythms classify from time alone", () => {
  const owl = makeRows(PROFILES.nightOwl(), 3).petRows;
  const owlStats = computeStats(owl, periodFor("all", owl), null);
  assert.equal(classifyArchetype(owlStats).id, "night-owl");

  const weekend = makeRows(PROFILES.weekendWarrior(), 3).petRows;
  const wkStats = computeStats(weekend, periodFor("all", weekend), null);
  assert.equal(classifyArchetype(wkStats).id, "weekend-star");
});

test("vision-based archetype rules stay silent under the coverage floor", () => {
  // Heavy blur but only 30% analyzed: Zoomies must NOT fire from an 8%-style sample.
  const { petRows } = makeRows({
    name: "low-coverage-blur",
    start: "2025-01-01", end: "2026-01-01",
    dailyRate: () => 1,
    blurShare: 0.9,
    analyzedShare: 0.3,
    indoorShare: null,
    hour: () => 12, // neutral hour so no time rule fires
  }, 5);
  const stats = computeStats(petRows, periodFor("all", petRows), null);
  const a = classifyArchetype(stats);
  assert.notEqual(a.id, "zoomies-incarnate");
});

// ---------------------------------------------------------------------------
// Deck: eligibility, order, fallback
// ---------------------------------------------------------------------------

test("rich library builds a full deck in narrative order, capped at 8", () => {
  const { petRows } = makeRows(PROFILES.puppyBoom(), 11);
  const stats = computeStats(petRows, periodFor("all", petRows), 1);
  const deck = buildDeck(stats, classifyArchetype(stats), "Mít");
  assert.equal(deck.mode, "deck");
  assert.ok(deck.cards.length >= 4 && deck.cards.length <= 8);
  assert.equal(deck.cards[0].type, "opener");
  assert.equal(deck.cards[deck.cards.length - 1].type, "closer");
  assert.equal(deck.cards[deck.cards.length - 2].type, "archetype");
});

test("sparse library gets the single humble recap, never a three-card ceremony", () => {
  const { petRows } = makeRows(PROFILES.sparse(), 11);
  const stats = computeStats(petRows, periodFor("all", petRows), null);
  const deck = buildDeck(stats, classifyArchetype(stats), "Mít");
  assert.equal(deck.mode, "single");
  assert.equal(deck.cards.length, 1);
  assert.equal(deck.cards[0].type, "recap");
});

test("no-GPS library never shows a places card", () => {
  const { petRows } = makeRows(PROFILES.noGps(), 11);
  const stats = computeStats(petRows, periodFor("all", petRows), null);
  const deck = buildDeck(stats, classifyArchetype(stats), "Mít");
  assert.ok(!deck.cards.some((c) => c.type === "top-spots"));
});

test("export payload carries no location data anywhere in its structure", () => {
  const { petRows } = makeRows(PROFILES.puppyBoom(), 11);
  const stats = computeStats(petRows, periodFor("all", petRows), 1);
  const deck = buildDeck(stats, classifyArchetype(stats), "Mít");

  // Walk the parsed structure rather than substring-matching the blob: a photo filename
  // that happened to contain "home" would fail a text scan while leaking nothing, and a
  // nested coordinate would pass one if it were spelled differently.
  const BANNED_KEYS = /^(lat|lng|lon|latitude|longitude|centroid.*|grid_key|cluster_id|home.*)$/i;
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${path}[${i}]`));
    if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        assert.ok(!BANNED_KEYS.test(k), `payload leaked location key "${k}" at ${path}`);
        walk(v, `${path}.${k}`);
      }
    }
    // Any bare number that looks like a plausible coordinate pair is caught by the key
    // check above; values themselves are counts, dates and URLs by construction.
  };
  walk(deck, "deck");

  // Places, specifically, must be rank + count only.
  const spots = deck.cards.find((c) => c.type === "top-spots");
  if (spots) {
    for (const t of (spots.data as { top: object[] }).top) {
      assert.deepEqual(Object.keys(t).sort(), ["count", "rank"]);
    }
  }
});

test("photo picks are stills only, span the period, and carry just a url and a date", () => {
  const items = [
    { name: "a.jpg", capturedAt: at("2026-01-01T10:00:00"), sharpness: 0.4, mediaType: 0 },
    { name: "b.mp4", capturedAt: at("2026-01-02T10:00:00"), sharpness: 0.99, mediaType: 1 },
    { name: "c.jpg", capturedAt: at("2026-01-03T10:00:00"), sharpness: 0.9, mediaType: 0 },
    { name: "d.jpg", capturedAt: at("2026-06-01T10:00:00"), sharpness: 0.5, mediaType: 0 },
  ];
  // 'all' spans whatever rows define it, so derive the window from the same moments.
  const period = periodFor("all", items.map((i) => row(new Date(i.capturedAt).toISOString())));
  const picks = pickPhotos(items, period, "2026-01-03");

  assert.equal(picks.hero?.url.includes("c.jpg"), true, "hero should be the sharpest still");
  assert.ok(!JSON.stringify(picks).includes("b.mp4"), "videos must not appear in still layouts");
  assert.equal(picks.oldest?.date, "2026-01-01");
  assert.equal(picks.newest?.date, "2026-06-01");
  assert.equal(picks.biggestDay.length, 1);
  for (const p of [...picks.collage, picks.hero!]) {
    assert.deepEqual(Object.keys(p).sort(), ["date", "url"]);
  }
});

test("then-and-now card needs real time between the two photos", () => {
  const near = makeRows({
    name: "one-month", start: "2026-06-01", end: "2026-07-01",
    dailyRate: () => 2, indoorShare: 0.5,
  }, 4).petRows;
  const stats = computeStats(near, periodFor("all", near), null);
  const picks = {
    hero: { url: "/thumb/a", date: "2026-06-01" },
    oldest: { url: "/thumb/a", date: "2026-06-01" },
    newest: { url: "/thumb/z", date: "2026-06-30" },
    biggestDay: [], collage: [],
  };
  const deck = buildDeck(stats, classifyArchetype(stats), "Mít", picks);
  assert.ok(!deck.cards.some((c) => c.type === "then-now"), "a single month is not a 'then'");
});

// ---------------------------------------------------------------------------
// Triggers: time-travel
// ---------------------------------------------------------------------------

test("monthly recap fires once for a closed month, then never again", () => {
  const { petRows, allRows } = makeRows(PROFILES.adultAdoption(), 9);
  const state = freshState();
  state.lastMilestone = 10_000; // isolate the monthly trigger from milestone candidates
  const now = at("2026-07-03T09:00:00");

  const first = computeTriggers(petRows, allRows, state, now, "Mít");
  assert.equal(first.fire?.type, "monthly");
  assert.equal(first.fire?.period, "2026-06");

  state.firedKeys.add(first.fire!.key);
  state.lastNotifiedAt = now;
  const again = computeTriggers(petRows, allRows, state, at("2026-07-20T09:00:00"), "Mít");
  assert.equal(again.fire, null);
  assert.ok(again.skipped.some((s) => s.type === "monthly" && s.reason === "already-fired"));
});

test("a thin month is skipped silently, with the reason recorded and nothing sent", () => {
  const { petRows, allRows } = makeRows(PROFILES.sparse(), 9);
  const res = computeTriggers(petRows, allRows, freshState(), at("2026-07-02T09:00:00"), "Mít");
  assert.equal(res.fire, null);
  assert.ok(res.skipped.some((s) => s.type === "monthly" && s.reason === "under-15-photos"));
});

test("weekly cap holds even when a trigger is otherwise due", () => {
  const { petRows, allRows } = makeRows(PROFILES.adultAdoption(), 9);
  const state = freshState();
  state.lastNotifiedAt = at("2026-07-01T09:00:00");
  const res = computeTriggers(petRows, allRows, state, at("2026-07-03T09:00:00"), "Mít");
  assert.equal(res.fire, null);
  assert.ok(res.skipped.some((s) => s.reason === "weekly-cap"));
});

test("annual needs December and three months of history; gotchaversary needs a confirmed date", () => {
  const { petRows, allRows } = makeRows(PROFILES.adultAdoption(), 9);
  const state = freshState();
  // Not December: no annual candidate at all.
  const july = computeTriggers(petRows, allRows, state, at("2026-07-15T09:00:00"), "Mít");
  assert.notEqual(july.fire?.type, "annual");
  // December with history: annual wins over monthly.
  const dec = computeTriggers(petRows, allRows, state, at("2026-12-02T09:00:00"), "Mít");
  assert.equal(dec.fire?.type, "annual");
  // Gotchaversary fires only on the confirmed date's anniversary.
  state.gotchaDate = "2025-03-04";
  const g = computeTriggers(petRows, allRows, state, at("2027-03-04T08:00:00"), "Mít");
  assert.equal(g.fire?.type, "gotchaversary");
});

test("milestone fires when a threshold is crossed since the last check", () => {
  const { petRows, allRows } = makeRows(PROFILES.puppyBoom(), 9);
  assert.ok(petRows.length >= 500, "fixture too small for the test");
  const state = freshState();
  state.lastMilestone = 100;
  // Use a mid-month date so monthly (higher priority) can't shadow the milestone.
  const nowMid = at("2026-08-20T09:00:00");
  const state2: TriggerState = { ...state, firedKeys: new Set([`monthly:2026-07`]) };
  const res = computeTriggers(petRows, allRows, state2, nowMid, "Mít");
  assert.equal(res.fire?.type, "milestone");
});

// ---------------------------------------------------------------------------
// Sunset: the safety layer's centerpiece
// ---------------------------------------------------------------------------

test("sunset detects a quiet pet in an active library, and suppresses every trigger", () => {
  const { petRows, allRows } = makeRows(PROFILES.sunset(), 13);
  const now = at("2026-08-01T09:00:00");
  assert.equal(detectSunset(petRows, allRows, now), true);

  const res = computeTriggers(petRows, allRows, freshState(), now, "Mít");
  assert.equal(res.fire, null);
  assert.equal(res.sunset, true);
  const types = res.skipped.map((s) => s.type).sort();
  assert.deepEqual(types, ["annual", "gotchaversary", "milestone", "monthly"]);
  assert.ok(res.skipped.every((s) => s.reason === "sunset"));
});

test("sunset does NOT trigger when the whole library goes quiet (phone in a drawer)", () => {
  const { petRows } = makeRows({
    name: "drawer",
    start: "2025-01-01", end: "2025-12-01",
    dailyRate: () => 1,
    indoorShare: 0.5,
  }, 13);
  // No photos of anything after Dec 2025 — the camera stopped, not the pet.
  assert.equal(detectSunset(petRows, petRows, at("2026-08-01T09:00:00")), false);
});

test("sunset does not fire on short histories", () => {
  const { petRows, allRows } = makeRows(PROFILES.sunset(), 13);
  const young = petRows.filter((r) => r.capturedAt < at("2025-04-01T00:00:00"));
  assert.equal(detectSunset(young, allRows, at("2026-08-01T09:00:00")), false);
});
