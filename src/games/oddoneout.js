import { int } from "./util.js";

// Odd One Out & Stroop: chuoi cau hoi toc do cao (tim o khac biet + phan xa mau-chu).
const MODES = new Set(["mixed", "visual", "stroop"]);

export default {
   id: "oddoneout",
   label: "Odd One Out & Stroop",
   defaults: { durationSec: 90, targetCount: 25, mode: "mixed" },
   normalizeOptions(o = {}) {
      const mode = MODES.has(String(o.mode)) ? String(o.mode) : "mixed";
      return {
         targetCount: int(o.targetCount, 25, 10, 60),
         mode,
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         targetCount: o.targetCount ?? 25,
         mode: o.mode ?? "mixed",
      };
   },
   isComplete(score, config) {
      return score >= config.targetCount;
   },
   maxScore(config, elapsedMs) {
      return Math.min(
         config.targetCount,
         Math.floor((Math.max(0, elapsedMs) / 1000) * 6) + 4,
      );
   },
};
