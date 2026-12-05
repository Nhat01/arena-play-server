import { int } from './util.js';

const GRAVITY_MODES = new Set([
  'none',
  'down',
  'up',
  'left',
  'right',
  'center-v',
  'center-h',
  'split-h',
  'diag-dl',
  'diag-dr',
]);

// Pikachu (noi thu). Diem = so cap da an. Cung seed => cung ban co.
export default {
  id: 'pikachu',
  label: 'Nối thú (Pikachu)',
  defaults: { durationSec: 180, rows: 8, cols: 14, kinds: 20, gravity: 'none' },
  normalizeOptions(o = {}) {
    const rows = int(o.rows, 8, 4, 12);
    let cols = int(o.cols, 14, 4, 18);
    if ((rows * cols) % 2 !== 0) cols = cols >= 18 ? cols - 1 : cols + 1; // so o phai chan
    const gravity = GRAVITY_MODES.has(o.gravity) ? o.gravity : 'none';
    return { rows, cols, kinds: int(o.kinds, 20, 4, 36), gravity };
  },
  buildConfig(o, seed) {
    return {
      seed,
      rows: o.rows,
      cols: o.cols,
      kinds: o.kinds,
      gravity: o.gravity ?? 'none',
      totalPairs: (o.rows * o.cols) / 2,
    };
  },
  isComplete(score, config) {
    return score >= config.totalPairs;
  },
  maxScore(config, elapsedMs) {
    // moi cap can it nhat ~300ms
    return Math.min(config.totalPairs, Math.floor(Math.max(0, elapsedMs) / 300) + 1);
  },
};
