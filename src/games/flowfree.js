import { int } from "./util.js";

const DIFFS = new Set(["easy", "normal", "medium", "hard", "extreme"]);
const VARIANTS = new Set(["square", "bridge", "cube"]);

// Flow Free: nối các cặp điểm cùng màu bằng đường đi không cắt nhau.
// Biến thể: square (lưới vuông), bridge (ô cầu vượt cho phép cắt nhau), cube (khối lập phương 3D).
export default {
   id: "flowfree",
   label: "Nối màu Flow Free",
   defaults: {
      durationSec: 180,
      levels: 3,
      gridSize: 6,
      difficulty: "medium",
      variant: "square",
   },
   normalizeOptions(o = {}) {
      const variant = VARIANTS.has(o.variant) ? o.variant : "square";
      const minSize = variant === "cube" ? 2 : 5;
      const maxSize = variant === "cube" ? 4 : 8;
      const defaultSize = variant === "cube" ? 3 : 6;
      return {
         levels: int(o.levels, 3, 1, 8),
         gridSize: int(o.gridSize, defaultSize, minSize, maxSize),
         difficulty: DIFFS.has(o.difficulty) ? o.difficulty : "medium",
         variant,
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         levels: o.levels,
         gridSize: o.gridSize,
         difficulty: o.difficulty,
         variant: o.variant,
      };
   },
   isComplete(score, config) {
      return score >= config.levels;
   },
   supportsCompletion() {
      return true;
   },
   maxScore(config, elapsedMs) {
      // Mỗi màn cần ít nhất ~1s để nối các cặp; chặn việc gửi đủ màn ngay lập tức.
      return Math.min(
         config.levels,
         Math.floor(Math.max(0, elapsedMs) / 1000) + 1,
      );
   },
};
