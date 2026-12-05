import { int } from './util.js';

const OPS = new Set(['addsub', 'basic', 'all']);

// Tinh nham sieu toc (Math Blitz). Diem = so cau tra loi dung.
export default {
  id: 'mathblitz',
  label: 'Tính nhẩm siêu tốc (Math Blitz)',
  defaults: { durationSec: 90, targetCount: 25, maxNumber: 50, ops: 'basic' },
  normalizeOptions(o = {}) {
    return {
      targetCount: int(o.targetCount, 25, 5, 100),
      maxNumber: int(o.maxNumber, 50, 10, 500),
      ops: OPS.has(o.ops) ? o.ops : 'basic',
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      targetCount: o.targetCount,
      maxNumber: o.maxNumber,
      ops: o.ops,
    };
  },
  isComplete(score, config) {
    return score >= config.targetCount;
  },
  maxScore(config, elapsedMs) {
    return Math.min(config.targetCount, Math.floor(Math.max(0, elapsedMs) / 250) + 2);
  },
};
