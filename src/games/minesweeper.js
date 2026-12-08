import { int } from './util.js';

// Do min toc do (Minesweeper). Diem = so o an toan da mo.
export default {
  id: 'minesweeper',
  label: 'Dò mìn tốc độ (Minesweeper)',
  defaults: { durationSec: 180, rows: 9, cols: 9, mines: 10 },
  normalizeOptions(o = {}) {
    const rows = int(o.rows, 9, 6, 16);
    const cols = int(o.cols, 9, 6, 16);
    const maxMines = Math.max(4, Math.floor(rows * cols * 0.35));
    const mines = int(o.mines, 10, 4, maxMines);
    return { rows, cols, mines };
  },
  buildConfig(o, seed) {
    return {
      seed,
      rows: o.rows,
      cols: o.cols,
      mines: o.mines,
      safeCells: o.rows * o.cols - o.mines,
    };
  },
  isComplete(score, config) {
    return score >= config.safeCells;
  },
  maxScore(config, elapsedMs) {
    // Flood-fill co the mo nhieu o cung luc trong 1 lan bam, nen nguong phai
    // rong hon de khong chan oan diem hop le (truoc day +20/80ms qua chat).
    return Math.min(
      config.safeCells,
      Math.floor(Math.max(0, elapsedMs) / 40) + 50,
    );
  },
};
