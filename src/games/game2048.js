import { int } from "./util.js";

// 2048 dua moc hoac dua diem. Cung seed => cung thu tu sinh o 2/4.
// score = tong diem gop o; payload.lines = gia tri o lon nhat dat duoc (de xet targetTile).
export default {
   id: "game2048",
   label: "2048 Đua mốc / Đua điểm",
   defaults: { durationSec: 180, targetTile: 2048, gridSize: 4 },
   normalizeOptions(o = {}) {
      let targetTile = null;
      if (
         o.targetTile !== undefined &&
         o.targetTile !== null &&
         o.targetTile !== ""
      ) {
         const raw = int(o.targetTile, NaN, 64, 8192);
         if (Number.isFinite(raw)) {
            // Lam tron ve luy thua cua 2 gan nhat trong khoang [64..8192]
            const exp = Math.min(13, Math.max(6, Math.round(Math.log2(raw))));
            targetTile = 1 << exp;
         }
      }
      return {
         targetTile,
         gridSize: int(o.gridSize, 4, 4, 5),
      };
   },
   buildConfig(o, seed) {
      return {
         seed,
         gridSize: o.gridSize ?? 4,
         targetTile: o.targetTile ?? null,
      };
   },
   isComplete(_score, config, player) {
      if (config.targetTile == null) return false;
      return (player?.roundLines ?? 0) >= config.targetTile;
   },
   supportsCompletion(options) {
      return options.targetTile != null;
   },
   maxScore(_config, elapsedMs) {
      return Math.floor((Math.max(0, elapsedMs) / 1000) * 2000) + 2000;
   },
   extraValidate(payload) {
      if (payload.lines !== undefined) {
         const maxTile = Number(payload.lines);
         if (!Number.isInteger(maxTile) || maxTile < 0 || maxTile > 65536) {
            return "invalid_tile";
         }
      }
      return null;
   },
};
