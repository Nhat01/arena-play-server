import { int } from './util.js';

const DIFFS = new Set(['easy', 'normal', 'medium', 'hard', 'extreme']);

// Connect the Dots (Flow Free): noi tat ca cac cap diem cung mau khong cat nhau.
export default {
  id: 'connectdots',
  label: 'Nối điểm cùng màu (Connect the Dots)',
  defaults: { durationSec: 180, levels: 3, gridSize: 6, difficulty: 'medium' },
  normalizeOptions(o = {}) {
    return {
      levels: int(o.levels, 3, 1, 8),
      gridSize: int(o.gridSize, 6, 5, 8),
      difficulty: DIFFS.has(o.difficulty) ? o.difficulty : 'medium',
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      levels: o.levels,
      gridSize: o.gridSize,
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
