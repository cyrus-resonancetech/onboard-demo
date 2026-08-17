/**
 * The archetype classifier: deterministic, not ML, not LLM.
 *
 * One archetype per pet per period, evaluated top-down, first match wins, fallback
 * guaranteed — same inputs always give the same answer, so a pet's identity never flickers
 * between app opens. Thresholds are the plan's starting points, to be tuned against real
 * distributions.
 *
 * Rules built on vision columns (scene, blur, faces, framing) only fire when that column's
 * coverage clears COVERAGE_FLOOR — an archetype computed over 8% of a library is a guess
 * wearing a costume. Time, weekday and cluster rules always have full coverage.
 *
 * ⚠ NAMES NEED CREATIVE REVIEW. These labels are the most-shared string in the product. The
 * Vietnamese names below are working placeholders written for slot-length and tone, not
 * final copy — they must be rewritten natively, not translated, before anything ships.
 */
import type { PeriodStats } from "./stats.js";

export interface Archetype {
  id: string;
  nameEN: string;
  nameVI: string;
  emoji: string;
  lineEN: string;
  lineVI: string;
}

/** Vision-derived rules stay silent below this coverage; the plan's 60% rule. */
const COVERAGE_FLOOR = 0.6;

const A = (
  id: string, nameEN: string, nameVI: string, emoji: string, lineEN: string, lineVI: string,
): Archetype => ({ id, nameEN, nameVI, emoji, lineEN, lineVI });

export function classifyArchetype(s: PeriodStats): Archetype {
  const total = Math.max(1, s.petCount);
  const hourShare = (from: number, to: number) => // [from, to)
    s.hourHist.slice(from, to).reduce((a, b) => a + b, 0) / total;
  const sceneOk = s.indoorShare.coverage.share >= COVERAGE_FLOOR;
  const outdoorShare = sceneOk ? 1 - s.indoorShare.value : 0;
  const modeHour = s.hourHist.indexOf(Math.max(...s.hourHist));
  const weekendShare = (s.dowHist[0] + s.dowHist[6]) / total;

  // Scene is a booster, never a gate. When the classifier has scene data it must agree;
  // when it has none, a rule that stands on perfect data (clock, weekday, clusters, blur)
  // still gets to fire. Gating on scene is what made every real library fall through to
  // the fallback while the fixtures looked fine.
  const notIndoor = !sceneOk || outdoorShare >= 0.4;
  const notOutdoor = !sceneOk || s.indoorShare.value >= 0.55;

  // 1 — the golden-hour regular
  if (hourShare(16, 19) >= 0.35 && notIndoor) {
    return A("golden-hour-goblin", "Golden Hour Goblin", "Tiểu Quỷ Hoàng Hôn", "🌇",
      "Every good photo happens at 5pm. Both of you know it.",
      "Tấm nào đẹp cũng chụp lúc 5 giờ chiều. Cả hai đều biết điều đó.");
  }
  // 2 — mornings, relentlessly
  if (modeHour < 8 && hourShare(0, 9) >= 0.25) {
    return A("early-bird", "Early Bird", "Chim Dậy Sớm", "🌅",
      "The day starts when they say it starts.",
      "Ngày mới bắt đầu khi bạn ấy nói nó bắt đầu.");
  }
  // 3 — the after-dark portfolio
  if (hourShare(21, 24) >= 0.3) {
    return A("night-owl", "Night Owl", "Cú Đêm Chính Hiệu", "🌙",
      "Best moments strictly after bedtime.",
      "Khoảnh khắc đẹp nhất luôn đến sau giờ đi ngủ.");
  }
  // 4 — everywhere but home. Distinct non-home places is real GPS data and carries this
  // on its own; scene only has to not contradict it.
  if (s.clusters.distinct >= 6 && notIndoor) {
    return A("trail-blazer", "Trail Blazer", "Nhà Thám Hiểm Bốn Chân", "🧭",
      "New place, new photo. Every single time.",
      "Chỗ mới là phải có ảnh mới. Lần nào cũng vậy.");
  }
  // 5 — the indoor auteur: few places, and scene (when known) agrees it's inside.
  if (s.clusters.distinct <= 2 && notOutdoor && s.clusters.gpsShare >= 0.3) {
    return A("homebody-director", "Homebody Director", "Đạo Diễn Tại Gia", "🛋️",
      "The living room is the set. The couch is the studio.",
      "Phòng khách là phim trường. Ghế sofa là studio.");
  }
  // 6 — never photographed alone
  if (s.coAppearance.coverage.share >= COVERAGE_FLOOR && s.coAppearance.value >= 0.45) {
    return A("the-shadow", "The Shadow", "Cái Bóng Nhỏ", "🫶",
      "Wherever you are, that's where they are.",
      "Bạn ở đâu, bạn ấy ở đó.");
  }
  // 7 — celebrates the blurry ones; the highest-share card in the deck
  if (s.blurShare.coverage.share >= COVERAGE_FLOOR && s.blurShare.value >= 0.3) {
    return A("zoomies-incarnate", "Zoomies Incarnate", "Hiện Thân Của Zoomies", "⚡",
      "Too fast for your camera. Always has been.",
      "Nhanh hơn camera của bạn. Xưa giờ vẫn thế.");
  }
  // 8 — Saturday–Sunday superstar
  if (weekendShare >= 0.55) {
    return A("weekend-star", "Weekend Star", "Ngôi Sao Cuối Tuần", "🎉",
      "Monday to Friday is rehearsal.",
      "Thứ Hai đến thứ Sáu chỉ là buổi tập.");
  }
  // 9 — the one who holds still. Blur is real measured data, so this fires on the inverse
  // of Zoomies: a library of consistently crisp frames is a pet that poses.
  if (s.blurShare.coverage.share >= COVERAGE_FLOOR && s.blurShare.value <= 0.08) {
    return A("the-poser", "The Poser", "Dân Chuyên Tạo Dáng", "📸",
      "Sees the camera. Holds the look. Every time.",
      "Thấy máy ảnh là vào dáng. Lần nào cũng đạt.");
  }
  // 10 — the guaranteed fallback
  return A("main-character", "The Main Character", "Nhân Vật Chính", "⭐",
    "No gimmick needed. The camera just follows.",
    "Chẳng cần chiêu trò. Ống kính tự đi theo.");
}
