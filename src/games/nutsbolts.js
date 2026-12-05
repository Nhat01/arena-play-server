import { int } from './util.js';

const DIFFS = new Set(['easy', 'normal', 'medium', 'hard', 'extreme']);

// Nuts & Bolts Screw Pin: thao oc tren cac thanh go/kim loai chong len nhau cho chung roi xuong.
export default {
  id: 'nutsbolts',
  label: 'Tháo Ốc Thanh Gỗ (Nuts & Bolts)',
  defaults: { durationSec: 180, levels: 3, difficulty: 'medium' },
  normalizeOptions(o = {}) {
    return {
      levels: int(o.levels, 3, 1, 8),
      difficulty: DIFFS.has(o.difficulty) ? o.difficulty : 'medium',
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      levels: o.levels,
      difficulty: o.difficulty ?? 'medium',
    };
  },
  isComplete(score, config) {
    return score >= config.levels;
  },
  maxScore(config, elapsedMs) {
    return Math.min(config.levels, Math.floor(Math.max(0, elapsedMs) / 250) + 1);
  },
};
