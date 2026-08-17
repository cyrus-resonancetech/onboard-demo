/**
 * The recurring loop: when a Wrapped artifact is allowed to knock on the door.
 *
 * Pure function — rows, state and a clock in; at most ONE notification out. Scarcity is the
 * mechanic and silence is a feature: a month without enough photos is skipped without a
 * word, because "not enough photos this month!" is a guilt notification and the gap on the
 * year heatmap already tells that story better.
 *
 * Every trigger passes the sunset check first. No exceptions, including milestones.
 */
import { detectSunset, type StatRow } from "./stats.js";

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export interface TriggerState {
  /** Keys that already fired, ever ('monthly:2026-07', 'annual:2026', …). */
  firedKeys: Set<string>;
  /** Last time any Wrapped-family notification was sent. Max one per week, ever. */
  lastNotifiedAt: number | null;
  /** Confirmed gotcha date 'YYYY-MM-DD', or null. Inferred dates never fire. */
  gotchaDate: string | null;
  /** Highest milestone already celebrated. */
  lastMilestone: number;
}

export interface Fired {
  type: "annual" | "monthly" | "gotchaversary" | "milestone";
  key: string;
  /** Deck period the notification deep-links into. */
  period: string;
  titleEN: string;
  titleVI: string;
}

export interface TriggerResult {
  fire: Fired | null;
  skipped: { type: string; reason: string }[];
  sunset: boolean;
}

const MILESTONES = [100, 500, 1000, 2000, 5000, 10000];

const monthKeyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export function computeTriggers(
  petRows: StatRow[],
  allRows: StatRow[],
  state: TriggerState,
  now: number,
  petName: string,
): TriggerResult {
  const skipped: { type: string; reason: string }[] = [];
  const candidates: Fired[] = [];
  const nowDate = new Date(now);

  // Phase 4 first, always: if the pet has gone quiet while the camera hasn't, every
  // celebratory trigger is suppressed. Silently.
  const sunset = detectSunset(petRows, allRows, now);
  if (sunset) {
    return {
      fire: null,
      sunset: true,
      skipped: ["annual", "monthly", "gotchaversary", "milestone"].map((type) => ({ type, reason: "sunset" })),
    };
  }

  const times = petRows.map((r) => r.capturedAt);
  const firstPet = times.length ? Math.min(...times) : null;

  // Annual — early December, needs ≥3 months of history.
  if (nowDate.getMonth() === 11) {
    const key = `annual:${nowDate.getFullYear()}`;
    if (state.firedKeys.has(key)) skipped.push({ type: "annual", reason: "already-fired" });
    else if (firstPet === null || now - firstPet < 90 * DAY) skipped.push({ type: "annual", reason: "under-3-months-history" });
    else candidates.push({
      type: "annual", key, period: String(nowDate.getFullYear()),
      titleEN: `${petName}'s ${nowDate.getFullYear()}, wrapped`,
      titleVI: `Một năm ${nowDate.getFullYear()} của ${petName}`,
    });
  }

  // Monthly — the 1st onward, for the month that just closed, gated on ≥15 new pet photos.
  {
    const prev = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1);
    const prevKey = monthKeyOf(prev);
    const key = `monthly:${prevKey}`;
    const inPrev = petRows.filter((r) => monthKeyOf(new Date(r.capturedAt)) === prevKey).length;
    if (state.firedKeys.has(key)) skipped.push({ type: "monthly", reason: "already-fired" });
    else if (inPrev < 15) skipped.push({ type: "monthly", reason: "under-15-photos" }); // silent
    else {
      const monthName = prev.toLocaleDateString("en-GB", { month: "long" });
      candidates.push({
        type: "monthly", key, period: prevKey,
        titleEN: `${petName}'s ${monthName}, in cards`,
        titleVI: `Tháng ${prev.getMonth() + 1} của ${petName}, gói lại trong vài tấm thẻ`,
      });
    }
  }

  // Gotchaversary — confirmed date only; inferred anniversaries land wrong too often.
  if (state.gotchaDate) {
    const [, m, d] = state.gotchaDate.split("-").map(Number);
    if (nowDate.getMonth() + 1 === m && nowDate.getDate() === d) {
      const key = `gotcha:${nowDate.getFullYear()}`;
      if (state.firedKeys.has(key)) skipped.push({ type: "gotchaversary", reason: "already-fired" });
      else candidates.push({
        type: "gotchaversary", key, period: "all",
        titleEN: `The day ${petName} came home`,
        titleVI: `Ngày ${petName} về nhà`,
      });
    }
  }

  // Milestones — photo counts crossed since the last check.
  {
    const count = petRows.length;
    const crossed = MILESTONES.filter((m) => m > state.lastMilestone && count >= m);
    if (crossed.length > 0) {
      const m = crossed[crossed.length - 1];
      const key = `milestone:${m}`;
      if (state.firedKeys.has(key)) skipped.push({ type: "milestone", reason: "already-fired" });
      else candidates.push({
        type: "milestone", key, period: "all",
        titleEN: `Photo #${m.toLocaleString()} of ${petName}`,
        titleVI: `Tấm ảnh thứ ${m.toLocaleString()} của ${petName}`,
      });
    }
  }

  // One per week, ever — and one per call: highest-priority candidate wins, the rest wait
  // for a later week (they stay unfired, so they are not lost).
  const priority: Fired["type"][] = ["annual", "monthly", "gotchaversary", "milestone"];
  candidates.sort((a, b) => priority.indexOf(a.type) - priority.indexOf(b.type));
  const winner = candidates[0] ?? null;
  if (winner && state.lastNotifiedAt !== null && now - state.lastNotifiedAt < WEEK) {
    skipped.push({ type: winner.type, reason: "weekly-cap" });
    return { fire: null, skipped, sunset: false };
  }

  return { fire: winner, skipped, sunset: false };
}
