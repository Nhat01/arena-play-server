import { int } from './util.js';

// Bubble Shooter: ngam ban bong cung mau no cum 3+ qua va roi bong treo.
export default {
  id: 'bubbleshooter',
  label: 'Bắn Bóng (Bubble Shooter)',
  defaults: { durationSec: 180, targetScore: 1500, colors: 5, initialRows: 5 },
  normalizeOptions(o = {}) {
    let targetScore = null;
    if (o.targetScore !== undefined && o.targetScore !== null && o.targetScore !== '') {
      const n = int(o.targetScore, NaN, 200, 50000);
      if (Number.isFinite(n)) targetScore = n;
    }
    return {
      targetScore,
      colors: int(o.colors, 5, 4, 7),
      initialRows: int(o.initialRows, 5, 3, 7),
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      colors: o.colors,
      initialRows: o.initialRows,
      targetScore: o.targetScore ?? null,
    };
  },
  isComplete(score, config) {
    return config.targetScore != null && score >= config.targetScore;
  },
  supportsCompletion(options) {
    return options.targetScore != null;
  },
  maxScore(_config, elapsedMs) {
    return Math.floor((Math.max(0, elapsedMs) / 1000) * 180) + 500;
  },
};
