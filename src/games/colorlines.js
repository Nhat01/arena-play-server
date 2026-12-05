import { int } from './util.js';

// Color Lines Balls (Line 98): xep 5+ bi cung mau theo hang ngang, doc hoac cheo.
export default {
  id: 'colorlines',
  label: 'Color Lines Balls (Line 98)',
  defaults: { durationSec: 240, targetScore: 150, colors: 7, minLine: 5 },
  normalizeOptions(o = {}) {
    let targetScore = null;
    if (o.targetScore !== undefined && o.targetScore !== null && o.targetScore !== '') {
      const n = int(o.targetScore, NaN, 30, 5000);
      if (Number.isFinite(n)) targetScore = n;
    }
    return {
      targetScore,
      colors: int(o.colors, 7, 5, 7),
      minLine: int(o.minLine, 5, 4, 5),
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      size: 9,
      colors: o.colors,
      minLine: o.minLine,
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
    return Math.floor((Math.max(0, elapsedMs) / 1000) * 60) + 50;
  },
};
