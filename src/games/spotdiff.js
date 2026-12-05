import { int } from './util.js';

// Spot the Difference: tim cac diem khac biet giua 2 buc tranh tu bo du lieu spotdiff/data.json.
export default {
  id: 'spotdiff',
  label: 'Tìm Điểm Khác Biệt (Spot Diff)',
  defaults: { durationSec: 180, levels: 3, diffsPerLevel: 5, maxMistakes: 5 },
  normalizeOptions(o = {}) {
    return {
      levels: int(o.levels, 3, 1, 10),
      diffsPerLevel: int(o.diffsPerLevel, 5, 3, 7),
      maxMistakes: int(o.maxMistakes, 5, 2, 15),
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      levels: o.levels,
      diffsPerLevel: o.diffsPerLevel,
      maxMistakes: o.maxMistakes,
    };
  },
  // Moi man hoan thanh quy doi 100 diem (cong them so diem tim duoc o man dang choi)
  isComplete(score, config) {
    return score >= config.levels * 100;
  },
  maxScore(config, elapsedMs) {
    return Math.min(
      config.levels * 100,
      Math.floor(Math.max(0, elapsedMs) / 10) + 100,
    );
  },
};
