import { int } from './util.js';

// Xep gach. Cung seed => cung chuoi gach (client tu sinh 7-bag tu seed).
// Neu co targetLines (vd 30), nguoi hoan thanh du so dong nhanh nhat se thang.
export default {
  id: 'tetris',
  label: 'Xếp gạch',
  defaults: { durationSec: 180, targetLines: null },
  normalizeOptions(o = {}) {
    let targetLines = null;
    if (o.targetLines !== undefined && o.targetLines !== null && o.targetLines !== '') {
      const n = int(o.targetLines, NaN, 1, 200);
      if (Number.isFinite(n)) targetLines = n;
    }
    return { targetLines };
  },
  buildConfig(o, seed) {
    return { seed, cols: 10, rows: 20, targetLines: o.targetLines ?? null };
  },
  isComplete(score, config, player) {
    if (config.targetLines == null) return false;
    return (player?.roundLines ?? score) >= config.targetLines;
  },
  supportsCompletion(options) {
    return options.targetLines != null;
  },
  maxScore(_config, elapsedMs) {
    // Gioi han long, chi de loai diem vo ly. Muon chong gian lan tot hon can replay move-log.
    return Math.floor((Math.max(0, elapsedMs) / 1000) * 1500) + 1000;
  },
  extraValidate(payload, _config, elapsedMs) {
    if (payload.lines !== undefined) {
      const lines = Number(payload.lines);
      if (!Number.isInteger(lines) || lines < 0) return 'invalid_lines';
      if (lines > (elapsedMs / 1000) * 4 + 4) return 'lines_out_of_range';
    }
    return null;
  },
};
