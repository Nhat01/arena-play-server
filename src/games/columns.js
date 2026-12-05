import { int } from './util.js';

// Xep ngoc Columns (phong cach giao dien Bejeweled Blitz).
// Tha cot 3 vien ngoc roi xuong, xoay thu tu 3 vien, an 3+ vien cung mau theo ngang/doc/cheo va tao chuoi combo.
export default {
  id: 'columns',
  label: 'Xếp ngọc Columns (Bejeweled)',
  defaults: { durationSec: 120, targetScore: 3000, kinds: 6, speedLevel: 2 },
  normalizeOptions(o = {}) {
    let targetScore = null;
    if (o.targetScore !== undefined && o.targetScore !== null && o.targetScore !== '') {
      const n = int(o.targetScore, NaN, 300, 100000);
      if (Number.isFinite(n)) targetScore = n;
    }
    return {
      targetScore,
      kinds: int(o.kinds, 6, 4, 7),
      speedLevel: int(o.speedLevel, 2, 1, 5),
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      cols: 6,
      rows: 13,
      kinds: o.kinds,
      speedLevel: o.speedLevel,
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
    return Math.floor((Math.max(0, elapsedMs) / 1000) * 2500) + 1500;
  },
};
