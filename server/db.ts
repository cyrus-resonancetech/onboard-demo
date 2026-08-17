/**
 * The media index: one persistent row of analysis per library asset.
 *
 * This is the one architectural decision from the Pet Wrapped plan: the onboarding montage
 * and every Wrapped card are both *queries* against this index, not owners of their own
 * scans. The scan pipeline in media.ts writes through here; index.ts hydrates from here
 * after a restart; stats.ts reads rows and nothing else.
 *
 * Two privacy rules are baked into the schema, not the call sites:
 *   - Raw GPS never persists. Photos are assigned to a location cluster whose centroid is
 *     coarsened to a ~500m grid; the exact coordinates die with the scan process.
 *   - No pixels. The index holds numbers about assets; thumbnails come from the platform
 *     library (here: the folder) on demand.
 *
 * node:sqlite (bundled with Node 22) so the demo adds no native dependency. WAL mode so the
 * scan's writer never blocks the API's readers.
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Bump when an analyzer improves; stale rows re-queue lazily, never a forced rescan.
 *
 * v2: scene/blur/facing actually get written. v1 wrote only sharpness and exposure, which
 * left six of the ten archetype rules permanently below their coverage floor — every real
 * library classified as the fallback, which is exactly what a dead feature looks like.
 */
export const ANALYZER_VERSION = 2;

const DB_DIR = resolve(process.cwd(), "server/cache");
mkdirSync(DB_DIR, { recursive: true });

const db = new DatabaseSync(resolve(DB_DIR, "index.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS media_index (
    asset_id            TEXT PRIMARY KEY,
    dir                 TEXT NOT NULL,
    name                TEXT NOT NULL,
    file                TEXT NOT NULL,
    media_type          INTEGER NOT NULL,        -- 0 photo, 1 video, 2 live
    captured_at         INTEGER NOT NULL,
    date_trusted        INTEGER NOT NULL DEFAULT 0,
    duration_ms         INTEGER,
    camera_facing       INTEGER NOT NULL DEFAULT 2,
    is_favorite         INTEGER NOT NULL DEFAULT 0,
    location_cluster_id INTEGER,
    mtime               INTEGER NOT NULL,
    size                INTEGER NOT NULL,
    -- vision results, nullable until analyzed
    analyzer_version    INTEGER,
    analyzed_at         INTEGER,
    pet_detected        INTEGER,
    pet_bbox_ratio      REAL,
    pet_centering       REAL,
    sharpness           REAL,
    exposure            REAL,
    scene_class         INTEGER,                 -- 0 indoor, 1 outdoor, 2 unknown
    human_face_count    INTEGER,
    motion_blur         REAL,
    dominant_colors     TEXT,
    width               INTEGER,
    height              INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_media_dir_time ON media_index(dir, captured_at);
  CREATE TABLE IF NOT EXISTS location_clusters (
    cluster_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    dir          TEXT NOT NULL,
    grid_key     TEXT NOT NULL,                  -- coarsened ~500m cell; this IS the privacy
    centroid_lat REAL NOT NULL,                  -- cell centre, never a real capture point
    centroid_lng REAL NOT NULL,
    item_count   INTEGER NOT NULL DEFAULT 0,
    home_score   REAL NOT NULL DEFAULT 0,
    UNIQUE(dir, grid_key)
  );
  CREATE TABLE IF NOT EXISTS stat_snapshots (
    period_key  TEXT PRIMARY KEY,
    computed_at INTEGER NOT NULL,
    stats_json  TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export interface MediaRow {
  asset_id: string;
  dir: string;
  name: string;
  file: string;
  media_type: number;
  captured_at: number;
  date_trusted: number;
  duration_ms: number | null;
  camera_facing: number;
  is_favorite: number;
  location_cluster_id: number | null;
  mtime: number;
  size: number;
  analyzer_version: number | null;
  analyzed_at: number | null;
  pet_detected: number | null;
  pet_bbox_ratio: number | null;
  pet_centering: number | null;
  sharpness: number | null;
  exposure: number | null;
  scene_class: number | null;
  human_face_count: number | null;
  motion_blur: number | null;
  dominant_colors: string | null;
  width: number | null;
  height: number | null;
}

export interface ClusterRow {
  cluster_id: number;
  dir: string;
  grid_key: string;
  centroid_lat: number;
  centroid_lng: number;
  item_count: number;
  home_score: number;
}

export function assetId(dir: string, name: string): string {
  return createHash("sha1").update(`${dir}|${name}`).digest("hex").slice(0, 20);
}

// ---------------------------------------------------------------------------
// Stage 1: metadata pass — every file, milliseconds each
// ---------------------------------------------------------------------------

const upsertMeta = db.prepare(`
  INSERT INTO media_index (asset_id, dir, name, file, media_type, captured_at, date_trusted, mtime, size)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(asset_id) DO UPDATE SET
    captured_at = excluded.captured_at,
    date_trusted = excluded.date_trusted,
    -- An edited file (new mtime) loses its vision results and re-queues; an untouched one
    -- keeps them. This single clause is what makes rescans incremental.
    analyzer_version = CASE WHEN media_index.mtime = excluded.mtime THEN media_index.analyzer_version ELSE NULL END,
    analyzed_at      = CASE WHEN media_index.mtime = excluded.mtime THEN media_index.analyzed_at ELSE NULL END,
    mtime = excluded.mtime,
    size = excluded.size
`);

export function indexMetadata(
  dir: string,
  items: { name: string; file: string; kind: "photo" | "video"; capturedAt: number; size: number; mtime: number; dateTrusted: boolean }[],
): void {
  db.exec("BEGIN");
  try {
    for (const it of items) {
      upsertMeta.run(
        assetId(dir, it.name), dir, it.name, it.file,
        it.kind === "video" ? 1 : 0, Math.round(it.capturedAt), it.dateTrusted ? 1 : 0,
        Math.round(it.mtime), it.size,
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Stage 2: vision pass — chunked, resumable
// ---------------------------------------------------------------------------

const freshStmt = db.prepare(
  `SELECT * FROM media_index WHERE asset_id = ? AND mtime = ? AND analyzed_at IS NOT NULL AND analyzer_version = ?`,
);

/** The resume check: an unchanged, already-analyzed row is never analyzed twice. */
export function freshRow(id: string, mtime: number): MediaRow | null {
  return (freshStmt.get(id, Math.round(mtime), ANALYZER_VERSION) as unknown as MediaRow | undefined) ?? null;
}

const visionStmt = db.prepare(`
  UPDATE media_index SET
    analyzer_version = ?, analyzed_at = ?,
    pet_detected = ?, pet_bbox_ratio = ?, pet_centering = ?,
    sharpness = ?, exposure = ?, scene_class = ?, human_face_count = ?,
    motion_blur = ?, dominant_colors = ?, width = ?, height = ?, duration_ms = ?,
    camera_facing = ?
  WHERE asset_id = ?
`);

export function saveVision(id: string, v: {
  petDetected: boolean; petBboxRatio: number; petCentering: number;
  sharpness: number; exposure: number;
  sceneClass?: number | null; humanFaceCount?: number | null; motionBlur?: number | null;
  dominantColors?: string | null; width: number; height: number; durationMs?: number | null;
  cameraFacing?: number | null;
}): void {
  visionStmt.run(
    ANALYZER_VERSION, Date.now(),
    v.petDetected ? 1 : 0, v.petBboxRatio, v.petCentering,
    v.sharpness, v.exposure,
    v.sceneClass ?? null, v.humanFaceCount ?? null, v.motionBlur ?? null,
    v.dominantColors ?? null, v.width, v.height, v.durationMs ?? null,
    v.cameraFacing ?? 2,
    id,
  );
}

// ---------------------------------------------------------------------------
// Stage 3: clusters — coarse grid, incremental, raw GPS in and gone
// ---------------------------------------------------------------------------

/** ~500m at the equator; the whole point is that this is as precise as the index ever gets. */
const GRID_DEG = 0.005;

export function gridKey(lat: number, lng: number): string {
  return `${Math.round(lat / GRID_DEG)}:${Math.round(lng / GRID_DEG)}`;
}

const clusterUpsert = db.prepare(`
  INSERT INTO location_clusters (dir, grid_key, centroid_lat, centroid_lng, item_count)
  VALUES (?, ?, ?, ?, 1)
  ON CONFLICT(dir, grid_key) DO UPDATE SET item_count = item_count + 1
`);
const clusterIdStmt = db.prepare(`SELECT cluster_id FROM location_clusters WHERE dir = ? AND grid_key = ?`);
const assignStmt = db.prepare(`UPDATE media_index SET location_cluster_id = ? WHERE asset_id = ?`);

/** Assign one asset to its coarse cell. The exact lat/lng is used and discarded here. */
export function assignCluster(dir: string, id: string, lat: number, lng: number): void {
  const key = gridKey(lat, lng);
  const cLat = (Math.round(lat / GRID_DEG)) * GRID_DEG;
  const cLng = (Math.round(lng / GRID_DEG)) * GRID_DEG;
  clusterUpsert.run(dir, key, cLat, cLng);
  const row = clusterIdStmt.get(dir, key) as { cluster_id: number };
  assignStmt.run(row.cluster_id, id);
}

/**
 * Home is wherever the camera lives: mostly-photographed, photographed at night, and
 * photographed across a long span of days. Recomputed after each scan; Phase 4 uses the
 * top scorer as the cluster that never appears on anything exportable.
 */
export function recomputeHomeScores(dir: string): void {
  const rows = db.prepare(
    `SELECT location_cluster_id AS cid, captured_at FROM media_index
     WHERE dir = ? AND location_cluster_id IS NOT NULL`,
  ).all(dir) as { cid: number; captured_at: number }[];
  if (rows.length === 0) return;

  const per = new Map<number, { count: number; night: number; days: Set<number> }>();
  for (const r of rows) {
    const s = per.get(r.cid) ?? { count: 0, night: 0, days: new Set<number>() };
    s.count += 1;
    const h = new Date(r.captured_at).getHours();
    if (h >= 20 || h < 5) s.night += 1;
    s.days.add(Math.floor(r.captured_at / 86_400_000));
    per.set(r.cid, s);
  }
  const maxDays = Math.max(...[...per.values()].map((s) => s.days.size));
  const upd = db.prepare(`UPDATE location_clusters SET home_score = ? WHERE cluster_id = ?`);
  db.exec("BEGIN");
  try {
    for (const [cid, s] of per) {
      const score =
        0.55 * (s.count / rows.length) +
        0.25 * (s.count ? s.night / s.count : 0) +
        0.20 * (maxDays ? s.days.size / maxDays : 0);
      upd.run(score, cid);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function rowsForDir(dir: string): MediaRow[] {
  return db.prepare(`SELECT * FROM media_index WHERE dir = ? ORDER BY captured_at`).all(dir) as unknown as MediaRow[];
}

export function clustersForDir(dir: string): ClusterRow[] {
  return db.prepare(`SELECT * FROM location_clusters WHERE dir = ? ORDER BY item_count DESC`).all(dir) as unknown as ClusterRow[];
}

export function getMeta(key: string): string | null {
  const row = db.prepare(`SELECT value FROM meta WHERE key = ?`).get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

export function saveSnapshot(periodKey: string, statsJson: string): void {
  db.prepare(
    `INSERT INTO stat_snapshots (period_key, computed_at, stats_json) VALUES (?, ?, ?)
     ON CONFLICT(period_key) DO UPDATE SET computed_at = excluded.computed_at, stats_json = excluded.stats_json`,
  ).run(periodKey, Date.now(), statsJson);
}

export function getSnapshot(periodKey: string): { computed_at: number; stats_json: string } | null {
  return (db.prepare(`SELECT computed_at, stats_json FROM stat_snapshots WHERE period_key = ?`).get(periodKey) as any) ?? null;
}
