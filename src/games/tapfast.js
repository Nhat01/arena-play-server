import { int } from './util.js';

// Game thu nghiem "bam nhanh": diem = so lan bam. Dung de test he thong.
export default {
  id: 'tapfast',
  label: 'Bấm nhanh (test)',
  defaults: { durationSec: 15 },
  normalizeOptions() {
    return {};
  },
  buildConfig(_options, seed) {
    return { seed };
  },
  maxScore(_config, elapsedMs) {
    return Math.floor((Math.max(0, elapsedMs) / 1000) * 14) + 3; // toi da ~14 lan/giay
  },
};
