/**
 * Pet Diary onboarding backend.
 *
 *   npm run server        (tsx watch, port 5174)
 *
 * The frontend's S2 permission screen hands over a folder path, which stands in for the photo
 * library the OS would grant on device. Everything after that is the real pipeline: ffprobe
 * for capture dates, ffmpeg for sharpness and exposure, the tested engine in select.ts for
 * what makes the cut, and ffmpeg again for the montage.
 *
 * Endpoints:
 *   GET  /api/health              is ffmpeg present, and what folder is loaded
 *   POST /api/scan   {dir}        read a folder, return items with dates and quality
 *   POST /api/select {items?}     what the engine chose, and why it rejected the rest
 *   POST /api/render {dir?, pace?} build the montage ("story" or "rapid"), return its URL
 *   GET  /media/:file             the source photos, for the scan grid and the player
 *   GET  /out/:file               rendered videos
 *
 * Pet Wrapped (all consumers of the media index in db.ts):
 *   GET  /api/wrapped?period=&petName=   the card deck for 'all', 'YYYY' or 'YYYY-MM'
 *   GET  /api/triggers?petName=&now=&dry= the recurring loop; commits fired keys unless dry
 *   GET/POST /api/gotcha                 confirmed gotcha date (suggested, never assumed)
 *   POST /api/analytics                  whitelisted event names only, to the server log
 */
import "dotenv/config";

import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { promisify } from "node:util";

import express from "express";

import {
  listFolder,
  loadIndexedProbed,
  loadIndexedTimeline,
  planMontage,
  renderMontage,
  scanFolder,
  thumbnail,
  toCandidate,
  type DatedFile,
  type MontageStats,
  type Pace,
  type Probed,
} from "./media.js";
import { clustersForDir, getMeta, rowsForDir, saveSnapshot, setMeta } from "./db.js";
import { getMusic } from "./music.js";
import { monthKey, selectClips } from "./select.js";
import { classifyArchetype } from "./archetypes.js";
import { computeStats, dayKey, detectSunset, fromMediaRow, periodFor } from "./stats.js";
import { generateStory, summarizeTimeline, templateStory, type Story } from "./story.js";
import { computeTriggers, type TriggerState } from "./triggers.js";
import { buildDeck, pickPhotos } from "./wrapped.js";

const run = promisify(execFile);
const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = Number(process.env.PORT ?? 5174);
const OUT_DIR = resolve(process.cwd(), "server/out");

/**
 * The folder currently standing in for the photo library, plus its scan.
 *
 * Held in memory on purpose: this is a local dev backend for one person driving one flow, and
 * a database would be ceremony. Re-scanning is cheap and idempotent.
 */
let currentDir: string | null = null;
let scanned: Probed[] = [];

/**
 * The folder a scan is currently walking, before its results land in `currentDir`.
 *
 * Thumbnails have to resolve during the pass, not after it: the scan screen's whole point is
 * that photos appear while the work is happening.
 */
let pendingDir: string | null = null;

/** Live counters for the scan screen, so its progress is the real pass and not an animation. */
let progress = { done: 0, total: 0, running: false };

/**
 * The full dated timeline from the metadata pass — every file, dated, before anything is
 * decoded. This is what the story engine reads and what the scan screen's year strip shows;
 * it exists seconds into the scan, minutes before the measuring pass finishes.
 */
let timeline: DatedFile[] = [];

/** The story in flight or finished, keyed by folder+pet so a rename regenerates the lines. */
let storyState: { key: string; promise: Promise<Story> } | null = null;

/**
 * Kick the story the moment the timeline exists. The OpenAI call and the measuring pass run
 * in parallel: by the time there are enough measured clips to cut, the words are ready.
 */
function ensureStory(petName: string, species: string): Promise<Story> {
  const key = `${pendingDir ?? currentDir}|${petName}|${species}`;
  if (storyState && storyState.key === key) return storyState.promise;

  const gps = scanned
    .filter((p) => p.lat !== undefined && p.lon !== undefined)
    .map((p) => ({ lat: p.lat!, lon: p.lon!, capturedAt: p.capturedAt }));
  const summary = summarizeTimeline(timeline, gps);

  // Chapter months: first, last, and the busiest in between — the months worth a caption.
  // Four middles rather than three: the cut runs about a minute now, and a longer rush with
  // the same three lines read as the story going quiet halfway through.
  const months = [...new Set(timeline.map((d) => monthKey(d.capturedAt)))].sort();
  const chapterMonths = [...new Set([
    months[0],
    ...summary.busiestMonths.slice(0, 4).map((b) => b.month),
    months[months.length - 1],
  ])].filter(Boolean).sort();

  const promise = generateStory(petName, species, summary, chapterMonths)
    .catch(() => templateStory(petName, summary, chapterMonths));
  storyState = { key, promise };
  return promise;
}

/**
 * Rebuild the in-memory working set from the media index.
 *
 * Before the index existed, a server restart mid-demo meant "nothing scanned yet" until the
 * onboarding flow was replayed. Now the scan's results persist, so any endpoint that needs
 * the library first tries memory, then the index, and only fails if neither has ever seen a
 * folder. The onboarding montage is, from this point on, a query against the index.
 */
function hydrateFromIndex(dir?: string): boolean {
  const root = dir ? resolve(dir) : getMeta("lastDir");
  if (!root) return false;
  const items = loadIndexedProbed(root);
  if (items.length === 0) return false;
  currentDir = root;
  scanned = items;
  timeline = loadIndexedTimeline(root);
  progress = { done: items.length, total: items.length, running: false };
  return true;
}

/** Memory first, index second. Returns false only if this server has never scanned. */
function ensureLibrary(dir?: string): boolean {
  if (scanned.length > 0 && (!dir || resolve(dir) === currentDir)) return true;
  return hydrateFromIndex(dir);
}

/**
 * One in-flight scan per folder.
 *
 * The scan screen mounts under React's StrictMode, which fires its effect twice, and two
 * concurrent passes over a 2,000-photo library doubled the work for the same answer. Handing
 * the second caller the first one's promise makes the endpoint idempotent.
 */
let inFlight: { dir: string; promise: Promise<Probed[]> } | null = null;

function startScan(dir: string): Promise<Probed[]> {
  const root = resolve(dir);
  if (inFlight && inFlight.dir === root) return inFlight.promise;

  pendingDir = root;
  currentDir = root;
  setMeta("lastDir", root);
  scanned = [];
  timeline = [];
  progress = { done: 0, total: 0, running: true };
  const promise = scanFolder(
    root,
    "/thumb",
    (done, total, item) => {
      progress = { done, total, running: true };
      // Published as they land, so /api/select and /api/render can work off a partial library.
      if (item) scanned.push(item);
    },
    (dated) => {
      // The metadata pass finishing is the story's starting gun.
      timeline = dated;
    },
  )
    .then((items) => {
      scanned = items;
      return items;
    })
    .finally(() => {
      progress.running = false;
      inFlight = null;
    });

  inFlight = { dir: root, promise };
  return promise;
}

// Source media is served from wherever the user pointed us, resolved per request so changing
// folders does not need a restart.
app.use("/media", (req, res, next) => {
  if (!currentDir) return res.status(409).json({ error: "no folder scanned yet" });
  return express.static(currentDir)(req, res, next);
});
app.use("/out", express.static(OUT_DIR));

/**
 * A thumbnail the browser will actually paint.
 *
 * Serving the folder statically was fine while it held JPEGs, but most of a phone library is
 * HEIC and Chromium renders none of it — the grid was a wall of broken frames. Decoding here
 * means the frontend needs no format knowledge at all: it asks for a URL and gets pixels.
 */
app.get("/thumb/:name", async (req, res) => {
  const dir = pendingDir ?? currentDir;
  if (!dir) return res.status(409).json({ error: "no folder scanned yet" });

  // The folder is a stand-in for a permission grant, not a file server: keep requests inside it.
  const file = resolve(dir, req.params.name);
  if (!file.startsWith(resolve(dir) + sep)) return res.status(403).json({ error: "outside folder" });

  try {
    const width = Math.min(Number(req.query.w) || 480, 1920);
    res.type("jpeg").set("Cache-Control", "public, max-age=86400").sendFile(await thumbnail(file, width));
  } catch {
    res.status(415).json({ error: "could not decode that file" });
  }
});

app.get("/api/health", async (_req, res) => {
  const has = async (bin: string) => {
    try {
      await run(bin, ["-version"]);
      return true;
    } catch {
      return false;
    }
  };
  res.json({
    ok: true,
    ffmpeg: await has("ffmpeg"),
    openai: Boolean(process.env.OPENAI_API_KEY),
    elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY),
    ffprobe: await has("ffprobe"),
    dir: currentDir,
    items: scanned.length,
  });
});

/**
 * The folder's contents without measuring any of them, in one readdir.
 *
 * This is what the scan screen draws first. The measuring pass below is minutes long on a real
 * library, and a screen that waits for it has nothing to show but stock photos — which is
 * exactly the bug this splits apart.
 */
app.post("/api/list", async (req, res) => {
  const dir = String(req.body?.dir ?? "").trim();
  if (!dir) return res.status(400).json({ error: "dir is required" });
  try {
    pendingDir = resolve(dir);
    res.json({ dir: pendingDir, items: await listFolder(dir) });
  } catch (err: any) {
    // The folder picker puts this string straight on screen, so it has to read as a sentence
    // rather than as a stack trace: "ENOENT: no such file or directory, scandir '/x'" inside
    // the phone frame looks like the app broke, not like a typo in a path.
    const code = err?.code;
    const human =
      code === "ENOENT" ? "no folder at that path"
      : code === "ENOTDIR" ? "that is a file, not a folder"
      : code === "EACCES" || code === "EPERM" ? "no permission to read that folder"
      : err?.message ?? "could not read that folder";
    res.status(400).json({ error: human });
  }
});

/**
 * How far the measuring pass has got, and whether there is already a montage worth watching.
 *
 * The scan screen reads both. A full library takes minutes, but the video only needs enough
 * good frames spread over enough months — once that holds, the flow can move on and the rest
 * of the pass keeps running behind S4's "still looking" row.
 */
app.get("/api/scan/progress", (_req, res) => {
  if (scanned.length === 0 && !progress.running) hydrateFromIndex();
  const selection = selectClips(scanned.map(toCandidate));

  // The year strip: photo counts per year from the metadata pass, available within seconds of
  // the scan starting. This is the moment the app proves it has seen the whole history.
  const years: Record<string, number> = {};
  for (const d of timeline) {
    const y = String(new Date(d.capturedAt).getFullYear());
    years[y] = (years[y] ?? 0) + 1;
  }

  res.json({
    ...progress,
    scanned: scanned.length,
    dir: pendingDir ?? currentDir,
    libraryTotal: timeline.length,
    years,
    clips: selection.clips.length,
    monthsCovered: selection.monthsCovered,
    meetsQualityFloor: selection.clips.length >= 8,
  });
});

/**
 * The story, started as a side effect of asking for it. The scan screen fires this once the
 * timeline exists; by S4 the same promise is already resolved and the render just awaits it.
 */
app.post("/api/story", async (req, res) => {
  if (timeline.length === 0) ensureLibrary();
  if (timeline.length === 0) return res.status(409).json({ error: "nothing scanned yet" });
  const petName = String(req.body?.petName ?? "your pet").slice(0, 24);
  const species = String(req.body?.species ?? "pet").slice(0, 16);
  res.json(await ensureStory(petName, species));
});

/**
 * The measuring pass: decode, probe and score every item. Slow by nature, which is exactly why
 * the S3 screen draws `/api/list` first and reads progress from here — the wait is the content.
 */
app.post("/api/scan", async (req, res) => {
  const dir = String(req.body?.dir ?? "").trim();
  if (!dir) return res.status(400).json({ error: "dir is required" });

  try {
    const items = await startScan(dir);
    if (items.length === 0) {
      // Not an error: an empty or unreadable folder is a real cold-start case, and the
      // frontend has a screen for it. Saying 200-with-nothing keeps that path simple.
      return res.json({ dir: currentDir, items: [], note: "no readable photos or videos" });
    }
    res.json({ dir: currentDir, items });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? "could not read that folder" });
  }
});

/**
 * What the engine chose. Separate from /api/scan so the frontend can re-run selection with
 * different limits without paying for the measurement pass again.
 */
app.post("/api/select", (req, res) => {
  const items: Probed[] = Array.isArray(req.body?.items) && req.body.items.length
    ? req.body.items
    : scanned;
  if (items.length === 0) return res.status(409).json({ error: "nothing scanned yet" });

  const selection = selectClips(items.map(toCandidate));
  const byId = new Map(items.map((i) => [i.id, i]));

  res.json({
    clips: selection.clips.map((c) => byId.get(c.id)).filter(Boolean),
    bookends: selection.bookends
      ? {
          oldest: byId.get(selection.bookends.oldest.id),
          newest: byId.get(selection.bookends.newest.id),
        }
      : null,
    monthsCovered: selection.monthsCovered,
    rejected: selection.rejected,
    // The spec's hard gate: below eight clips the app shows stat cards instead of a montage,
    // because a clean ten seconds beats a blurry thirty.
    meetsQualityFloor: selection.clips.length >= 8,
  });
});

/**
 * The montage in flight, keyed by the settings that shape it.
 *
 * Rendering is the most expensive thing this server does — a couple of minutes of ffmpeg — and
 * S4 mounts twice under StrictMode. Without this the app cut the same video twice and threw
 * one away.
 */
let rendering: { key: string; promise: Promise<any> } | null = null;

app.post("/api/render", async (req, res) => {
  try {
    // Joins the in-flight scan rather than starting a rival one, so a render requested while
    // S3 is still measuring waits for that pass instead of doubling it.
    if (req.body?.dir && resolve(String(req.body.dir)) !== currentDir) {
      await startScan(String(req.body.dir));
    }
    if (scanned.length === 0) ensureLibrary(req.body?.dir ? String(req.body.dir) : undefined);
    if (scanned.length === 0) return res.status(409).json({ error: "nothing scanned yet" });

    const petName = String(req.body?.petName ?? "your pet").slice(0, 24);
    const species = String(req.body?.species ?? "pet").slice(0, 16);
    // Two rhythms over the same library: "story" breathes and accelerates, "rapid" is a
    // flat half-second flipbook. Same words, same stickers, same clock — pacing is the only
    // variable, which is what makes them worth comparing.
    const pace: Pace = req.body?.pace === "rapid" ? "rapid" : "story";

    // Keyed on the clips too: asking again after more of the library has been measured is a
    // request for a better cut, not the same one. Pace is in the key so the two versions
    // never hand each other's video back.
    const key = `${currentDir}|${scanned.length}|${petName}|${pace}`;
    if (!rendering || rendering.key !== key) {
      const promise = (async () => {
        // Words first (already resolved if the scan screen asked). Then the whole cut is
        // planned before a single frame renders — every clip length, every seam — so the
        // music is generated against the montage's real structure instead of a guessed
        // duration: the track turns joyful at the exact second the second rush starts.
        const story = await ensureStory(petName, species);
        // Snapshot so plan, music and render all describe the same library, even while the
        // measuring pass keeps appending behind this request.
        const snapshot = [...scanned];
        const plan = planMontage(snapshot, story, pace);
        const music = await getMusic(story.musicStyle, plan.arc);

        await mkdir(OUT_DIR, { recursive: true });
        const name = `montage-${pace}-${Date.now()}.mp4`;
        const stats = montageStats() ?? undefined;
        const result = await renderMontage(snapshot, join(OUT_DIR, name), {
          story, music, plan, stats,
        });
        return {
          url: `/out/${name}`, pace, clips: result.clips,
          seconds: result.seconds, title: story.title,
          // Surfaced so the client can say what it built, and so "enforce video" is a
          // checkable claim rather than a hope.
          videos: result.videos, stats,
        };
      })();
      rendering = { key, promise };
      promise.catch(() => { if (rendering?.key === key) rendering = null; });
    }

    res.json(await rendering.promise);
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? "render failed" });
  }
});

// ---------------------------------------------------------------------------
// Pet Wrapped: the index's second consumer
// ---------------------------------------------------------------------------

/**
 * The engine-facing view of the current library: index rows plus the home cluster, which is
 * the top scorer and from here on a thing the API only ever *subtracts*. Endpoints below
 * never see coordinates — stats.ts reduces places to ranked counts before anything routes.
 */
function libraryView() {
  if (scanned.length === 0 && !hydrateFromIndex()) return null;
  if (!currentDir) return null;
  const raw = rowsForDir(currentDir);
  const rows = raw.map(fromMediaRow);
  if (rows.length === 0) return null;
  const clusters = clustersForDir(currentDir);
  const home = clusters.length
    ? clusters.reduce((a, b) => (a.home_score >= b.home_score ? a : b)).cluster_id
    : null;
  // Photo picks need names and sharpness; nothing else about the file travels.
  const picks = raw.map((r) => ({
    name: r.name, capturedAt: r.captured_at, sharpness: r.sharpness, mediaType: r.media_type,
  }));
  return { rows, petRows: rows.filter((r) => r.petDetected !== 0), home, picks };
}

/**
 * The montage's figures, from the same engine Pet Wrapped counts with.
 *
 * Routed through `libraryView`/`computeStats` rather than counted off the render's own
 * snapshot on purpose: the snapshot is only the measured subset, so counting it would put
 * "71 moments" on a card while the Wrapped deck two taps away said 2,076 — same library,
 * two answers, and the numbers stop being believable the moment they disagree. Returns null
 * when nothing is indexed, and the montage then simply renders without stat beats.
 */
function montageStats(): MontageStats | null {
  const lib = libraryView();
  if (!lib) return null;
  const period = periodFor("all", lib.petRows);
  const s = computeStats(lib.rows, period, lib.home);

  // Per-month figures for the chapter chips: the same rows, bucketed the way the chapters are.
  const byMonth: Record<string, { moments: number; days: number }> = {};
  const daysSeen: Record<string, Set<string>> = {};
  for (const r of lib.rows) {
    if (r.petDetected === 0) continue;
    const key = monthKey(r.capturedAt);
    const bucket = (byMonth[key] ??= { moments: 0, days: 0 });
    bucket.moments += 1;
    (daysSeen[key] ??= new Set()).add(dayKey(r.capturedAt));
  }
  for (const [key, days] of Object.entries(daysSeen)) byMonth[key].days = days.size;

  return {
    moments: s.petCount,
    photos: s.photoCount,
    videos: s.videoCount,
    spanDays: s.spanDays,
    distinctDays: s.distinctDays,
    longestStreak: s.longestStreak.days,
    biggestDay: s.biggestDay,
    places: s.clusters.distinct,
    byMonth,
  };
}

/** Simulated clock for demos and time-travel tests; real clock otherwise. */
const nowOf = (req: express.Request) => {
  const t = Date.parse(String(req.query.now ?? ""));
  return Number.isFinite(t) ? t : Date.now();
};

/**
 * The deck for a period: 'all', 'YYYY' or 'YYYY-MM'. Stats are snapshotted per period so
 * recomputation is only paid when the underlying rows change (cheap here, principled on
 * device). The response carries the sunset flag so the client can keep celebration out of
 * chrome, but a manual open still gets its cards — Option A suppresses knocking, not doors.
 */
app.get("/api/wrapped", (req, res) => {
  const lib = libraryView();
  if (!lib) return res.status(409).json({ error: "nothing indexed yet" });

  const petName = String(req.query.petName ?? "your pet").slice(0, 24);
  const period = periodFor(String(req.query.period ?? "all"), lib.petRows);
  const stats = computeStats(lib.rows, period, lib.home);
  const archetype = classifyArchetype(stats);
  const photos = pickPhotos(lib.picks, period, stats.biggestDay?.date ?? null);
  const deck = buildDeck(stats, archetype, petName, photos);
  saveSnapshot(`${currentDir}|${period.key}`, JSON.stringify(stats));

  res.json({
    deck,
    sunset: detectSunset(lib.petRows, lib.rows, nowOf(req)),
    coverage: stats.visionCoverage,
  });
});

/**
 * The recurring loop. GET computes; without `dry=1` a fired trigger is committed to meta so
 * it can never fire twice — the scarcity is the mechanic, and it is enforced here rather
 * than in whoever renders the banner.
 */
app.get("/api/triggers", (req, res) => {
  const lib = libraryView();
  if (!lib) return res.status(409).json({ error: "nothing indexed yet" });

  const petName = String(req.query.petName ?? "your pet").slice(0, 24);
  const state: TriggerState = {
    firedKeys: new Set<string>(JSON.parse(getMeta("trigger:fired") ?? "[]")),
    lastNotifiedAt: getMeta("trigger:lastNotifiedAt") ? Number(getMeta("trigger:lastNotifiedAt")) : null,
    gotchaDate: getMeta("gotchaDate"),
    lastMilestone: Number(getMeta("trigger:lastMilestone") ?? 0),
  };
  const now = nowOf(req);
  const result = computeTriggers(lib.petRows, lib.rows, state, now, petName);

  if (result.fire && req.query.dry !== "1") {
    state.firedKeys.add(result.fire.key);
    setMeta("trigger:fired", JSON.stringify([...state.firedKeys]));
    setMeta("trigger:lastNotifiedAt", String(now));
    if (result.fire.type === "milestone") {
      setMeta("trigger:lastMilestone", result.fire.key.split(":")[1]);
    }
    console.log(`[analytics] trigger_fired type=${result.fire.type}`);
  }
  for (const s of result.skipped) console.log(`[analytics] trigger_suppressed type=${s.type} reason=${s.reason}`);

  res.json(result);
});

/**
 * The gotcha date: asked once, casually, suggested from the earliest pet photo but never
 * assumed — inferred anniversaries land wrong too often to fire unconfirmed.
 */
app.get("/api/gotcha", (_req, res) => {
  const lib = libraryView();
  const earliest = lib && lib.petRows.length
    ? dayKey(Math.min(...lib.petRows.map((r) => r.capturedAt)))
    : null;
  res.json({ date: getMeta("gotchaDate"), suggestion: earliest });
});

app.post("/api/gotcha", (req, res) => {
  const date = String(req.body?.date ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "date must be YYYY-MM-DD" });
  setMeta("gotchaDate", date);
  console.log(`[analytics] gotcha_date_set method=${req.body?.method === "suggestion" ? "suggestion" : "manual"}`);
  res.json({ date });
});

/** Privacy-safe analytics: whitelisted event names, whitelisted prop keys, no values that
 * could carry a stat or a path. In the demo they land in the server log. */
const ANALYTICS_EVENTS = new Set([
  "deck_opened", "card_viewed", "deck_completed", "card_shared",
  "poster_exported", "trigger_fired", "trigger_suppressed", "gotcha_date_set",
]);
const ANALYTICS_PROPS = new Set(["period", "source", "type", "index", "method", "reason"]);

app.post("/api/analytics", (req, res) => {
  const event = String(req.body?.event ?? "");
  if (!ANALYTICS_EVENTS.has(event)) return res.status(400).json({ error: "unknown event" });
  const props = Object.entries(req.body?.props ?? {})
    .filter(([k]) => ANALYTICS_PROPS.has(k))
    .map(([k, v]) => `${k}=${String(v).slice(0, 32)}`)
    .join(" ");
  console.log(`[analytics] ${event}${props ? " " + props : ""}`);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`pet diary backend on http://localhost:${PORT}`);
  console.log(`  POST /api/scan   {"dir":"/path/to/photos"}`);

  // The incremental promise: assets added while the app was closed are indexed within one
  // session after reopen. A boot-time rescan of the last library costs milliseconds when
  // nothing changed (the metadata pass upserts, the vision pass fresh-skips) and quietly
  // picks up whatever is new when something did.
  const last = getMeta("lastDir");
  if (last) {
    setTimeout(() => {
      startScan(last).catch((err) => console.warn("boot rescan failed:", err?.message));
    }, 500);
  }
});
