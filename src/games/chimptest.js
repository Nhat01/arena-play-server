import { int } from "./util.js";

// Chimp Test: ghi nho vi tri chuoi so 1..N tren luoi 4x5 roi up lai khi cham so 1.
export default {
   id: "chimptest",
   label: "Chimp Test (Ghi nhớ nhanh)",
   defaults: { durationSec: 120, levels: 6, startCount: 4 },
   normalizeOptions(o = {}) {
      return {
         levels: int(o.levels, 6, 3, 10),
         startCount: int(o.startCount, 4, 3, 7),
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         levels: o.levels ?? 6,
         startCount: o.startCount ?? 4,
      };
   },
   isComplete(score, config) {
      return score >= config.levels;
   },
   maxScore(config, elapsedMs) {
      return Math.min(
         config.levels,
         Math.floor(Math.max(0, elapsedMs) / 800) + 1,
      );
   },
};
