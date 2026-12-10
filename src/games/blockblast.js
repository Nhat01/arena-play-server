import { int } from "./util.js";

// Block Blast (Dat khoi xep hang/cot 8x8..10x10).
// Cung seed => cung chuoi khay 3 manh. Co the dat muc tieu diem hoac dua diem vo han.
export default {
   id: "blockblast",
   label: "Block Blast (Đặt khối)",
   defaults: { durationSec: 180, targetScore: 1500, gridSize: 8 },
   normalizeOptions(o = {}) {
      let targetScore = null;
      if (
         o.targetScore !== undefined &&
         o.targetScore !== null &&
         o.targetScore !== ""
      ) {
         const n = int(o.targetScore, NaN, 200, 100000);
         if (Number.isFinite(n)) targetScore = n;
      }
      return {
         targetScore,
         gridSize: int(o.gridSize, 8, 8, 10),
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         gridSize: o.gridSize ?? 8,
         targetScore: o.targetScore ?? null,
      };
   },
   isComplete(score, config) {
      return config.targetScore != null && score >= config.targetScore;
   },
   supportsCompletion(options) {
      return options.targetScore != null;
   },
   maxScore(_config, elapsedMs) {
      return Math.floor((Math.max(0, elapsedMs) / 1000) * 1500) + 1500;
   },
};
