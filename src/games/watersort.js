import { int } from "./util.js";

// Water Sort Puzzle Color: phan loai mau nuoc vao cac ong rieng biet.
// Diem = so ong da hoan thanh dung 1 mau day du.
export default {
   id: "watersort",
   label: "Phân loại màu nước (Water Sort)",
   defaults: { durationSec: 180, colors: 7, emptyTubes: 2, tubeCapacity: 4 },
   normalizeOptions(o = {}) {
      return {
         colors: int(o.colors, 7, 3, 12),
         emptyTubes: int(o.emptyTubes, 2, 2, 3),
         tubeCapacity: int(o.tubeCapacity, 4, 3, 5),
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         colors: o.colors,
         emptyTubes: o.emptyTubes,
         tubeCapacity: o.tubeCapacity,
         totalTubes: o.colors + o.emptyTubes,
      };
   },
   isComplete(score, config) {
      return score >= config.colors;
   },
   maxScore(config, elapsedMs) {
      return Math.min(
         config.colors,
         Math.floor(Math.max(0, elapsedMs) / 300) + 1,
      );
   },
};
