import { int } from "./util.js";

// Bang Schulte: tim so theo thu tu tang dan 1 -> N^2 qua nhieu man.
export default {
   id: "schulte",
   label: "Bảng Schulte (Tìm số thứ tự)",
   defaults: { durationSec: 120, levels: 2, gridSize: 5 },
   normalizeOptions(o = {}) {
      return {
         levels: int(o.levels, 2, 1, 6),
         gridSize: int(o.gridSize, 5, 4, 7),
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         levels: o.levels ?? 2,
         gridSize: o.gridSize ?? 5,
      };
   },
   isComplete(score, config) {
      const total = config.levels * config.gridSize * config.gridSize;
      return score >= total;
   },
   maxScore(config, elapsedMs) {
      const total = config.levels * config.gridSize * config.gridSize;
      return Math.min(
         total,
         Math.floor((Math.max(0, elapsedMs) / 1000) * 12) + 8,
      );
   },
};
