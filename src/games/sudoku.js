import { int } from './util.js';

// Giai Sudoku 9x9 nhanh. Diem = so o trong da dien dung dap an.
export default {
  id: 'sudoku',
  label: 'Sudoku 9×9',
  defaults: { durationSec: 240, clues: 36, maxMistakes: 3 },
  normalizeOptions(o = {}) {
    const clues = int(o.clues, 36, 20, 60);
    const maxMistakes = int(o.maxMistakes, 3, 1, 10);
    return { clues, maxMistakes };
  },
  buildConfig(o, seed) {
    return {
      seed,
      clues: o.clues,
      maxMistakes: o.maxMistakes ?? 3,
      blanks: 81 - o.clues,
    };
  },
  isComplete(score, config) {
    return score >= config.blanks;
  },
  maxScore(config, elapsedMs) {
    return Math.min(config.blanks, Math.floor(Math.max(0, elapsedMs) / 250) + 2);
  },
};
