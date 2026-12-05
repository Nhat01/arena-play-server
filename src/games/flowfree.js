import { int } from './util.js';

const DIFFS = new Set(['easy', 'normal', 'medium', 'hard', 'extreme']);
const VARIANTS = new Set(['square', 'bridge', 'hex']);

// Flow Free: noi cac cap diem cung mau bang duong di khong cat nhau.
// Bien the: square (luoi vuong), bridge (co o cau vuot cho phep cat nhau), hex (luoi luc giac).
export default {
  id: 'flowfree',
  label: 'Nối màu Flow Free',
  defaults: { durationSec: 180, levels: 3, gridSize: 6, difficulty: 'medium', variant: 'square' },
  normalizeOptions(o = {}) {
    const variant = VARIANTS.has(o.variant) ? o.variant : 'square';
    // Luoi luc giac co nhieu duong noi hon nen gioi han nho hon de de nhin.
    const maxSize = variant === 'hex' ? 7 : 8;
    return {
      levels: int(o.levels, 3, 1, 8),
      gridSize: int(o.gridSize, 6, 5, maxSize),
      difficulty: DIFFS.has(o.difficulty) ? o.difficulty : 'medium',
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
    // Moi man can it nhat ~1s de noi cac cap; chan viec gui du man ngay lap tuc.
    return Math.min(config.levels, Math.floor(Math.max(0, elapsedMs) / 1000) + 1);
  },
};
