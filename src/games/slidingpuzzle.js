import { int } from "./util.js";

// Truot so (Sliding Puzzle / 15-Puzzle). Diem = so man da giai dung thu tu.
export default {
   id: "slidingpuzzle",
   label: "Trượt số (Sliding Puzzle)",
   defaults: { durationSec: 180, levels: 3, gridSize: 4 },
   normalizeOptions(o = {}) {
      return {
         levels: int(o.levels, 3, 1, 8),
         gridSize: int(o.gridSize, 4, 3, 5),
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         levels: o.levels ?? 3,
         gridSize: o.gridSize ?? 4,
      };
   },
   isComplete(score, config) {
      return score >= config.levels;
   },
   maxScore(config, elapsedMs) {
      return Math.min(
         config.levels,
         Math.floor(Math.max(0, elapsedMs) / 500) + 1,
      );
   },
};
