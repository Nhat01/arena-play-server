import { int } from './util.js';

// Lat hinh tri nho (Memory Match): lat tung cap the, ghi diem theo so cap ghep duoc.
// Diem = so cap da ghep; hoan thanh khi ghep het toan bo cap.
export default {
  id: 'memorymatch',
  label: 'Lật hình trí nhớ (Memory Match)',
  defaults: { durationSec: 150, pairs: 14 },
  normalizeOptions(o = {}) {
    return { pairs: int(o.pairs, 14, 6, 30) };
  },
  buildConfig(o, seed) {
    return { seed, pairs: o.pairs };
  },
  isComplete(score, config) {
    return score >= config.pairs;
  },
  supportsCompletion() {
    return true;
  },
  maxScore(config, elapsedMs) {
    // Toi da 1 cap moi 250ms: chan diem vo ly nhung van du rong cho nguoi choi nhanh.
    return Math.min(config.pairs, Math.floor(Math.max(0, elapsedMs) / 250) + 1);
  },
};
