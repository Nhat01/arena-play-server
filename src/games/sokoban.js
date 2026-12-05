import { int } from './util.js';

const DIFFS = new Set(['easy', 'normal', 'medium', 'hard', 'extreme']);

// Sokoban (Day thung vao dich). Diem = so man da hoan thanh.
export default {
  id: 'sokoban',
  label: 'Đẩy thùng (Sokoban)',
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
    return Math.min(config.levels, Math.floor(Math.max(0, elapsedMs) / 200) + 1);
  },
};
