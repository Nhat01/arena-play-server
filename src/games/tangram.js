import { int } from "./util.js";

// Tangram: xep 7 manh da giac lap kin hinh mau. Diem = so man da giai.
export default {
   id: "tangram",
   label: "Tangram (Xếp mảnh đa giác)",
   defaults: { durationSec: 180, levels: 3 },
   normalizeOptions(o = {}) {
      return {
         levels: int(o.levels, 3, 1, 6),
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         levels: o.levels ?? 3,
      };
   },
   isComplete(score, config) {
      return score >= config.levels;
   },
   maxScore(config, elapsedMs) {
      return Math.min(
         config.levels,
         Math.floor(Math.max(0, elapsedMs) / 1000) + 1,
      );
   },
};
