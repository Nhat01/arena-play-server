import { int } from './util.js';

const DIFFS = new Set(['easy', 'normal', 'medium', 'hard', 'extreme']);

// Unblock Me (Giai thoat khoi go do ra cua ben phai). Diem = so man da giai.
export default {
  id: 'unblockme',
  label: 'Giải thoát khối gỗ (Unblock Me)',
  defaults: { durationSec: 180, levels: 4, difficulty: 'medium' },
  normalizeOptions(o = {}) {
    return {
      levels: int(o.levels, 4, 1, 10),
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
    return Math.min(config.levels, Math.floor(Math.max(0, elapsedMs) / 200) + 1);
  },
};
