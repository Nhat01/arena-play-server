import { int } from './util.js';

// Triple Tile: chon 3 o giong nhau tu chong xep 3D vao khay 7 cho de xoa het bang.
export default {
  id: 'tripletile',
  label: 'Ghép 3 Ô (Triple Tile)',
  defaults: { durationSec: 180, totalTriplets: 18, kinds: 10 },
  normalizeOptions(o = {}) {
    return {
      totalTriplets: int(o.totalTriplets, 18, 6, 40),
      kinds: int(o.kinds, 10, 4, 18),
    };
  },
  buildConfig(o, seed) {
    return {
      seed,
      totalTriplets: o.totalTriplets,
      kinds: o.kinds,
      totalTiles: o.totalTriplets * 3,
    };
  },
  isComplete(score, config) {
    return score >= config.totalTriplets;
  },
  maxScore(config, elapsedMs) {
    return Math.min(config.totalTriplets, Math.floor(Math.max(0, elapsedMs) / 250) + 1);
  },
};
