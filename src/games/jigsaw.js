import { int } from './util.js';

// Ghep hinh. Diem = so manh dat dung. Ai ghep du truoc thi hang cao hon (xet theo thoi diem dat diem).
export default {
  id: 'jigsaw',
  label: 'Ghép mảnh hình',
  defaults: { durationSec: 240, rows: 5, cols: 5, image: null },
  normalizeOptions(o = {}) {
    let image = null;
    if (typeof o.image === 'string' && o.image.length <= 500) {
      if (o.image.startsWith('https://') || o.image.startsWith('/')) image = o.image;
    }
    return { rows: int(o.rows, 5, 2, 12), cols: int(o.cols, 5, 2, 12), image };
  },
  buildConfig(o, seed) {
    return { seed, rows: o.rows, cols: o.cols, image: o.image, totalPieces: o.rows * o.cols };
  },
  isComplete(score, config) {
    return score >= config.totalPieces;
  },
  maxScore(config, elapsedMs) {
    // moi manh can it nhat ~100ms
    return Math.min(config.totalPieces, Math.floor(Math.max(0, elapsedMs) / 100) + 1);
  },
};
