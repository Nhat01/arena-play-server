import { int } from './util.js';

const DIFFS = new Set(['easy', 'normal', 'medium', 'hard', 'extreme']);

// Pipe Connect: xoay cac doan ong nuoc de dan nuoc tu van nguon den be chua.
export default {
  id: 'pipeconnect',
  label: 'Xoay Ống Nước (Pipe Connect)',
  defaults: { durationSec: 180, levels: 3, gridSize: 5, difficulty: 'medium' },
  normalizeOptions(o = {}) {
    return {
      levels: int(o.levels, 3, 1, 8),
      gridSize: int(o.gridSize, 5, 4, 7),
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
