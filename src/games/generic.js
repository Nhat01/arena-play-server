import { int } from './util.js';

/**
 * Game "tuy bien": dung cho game co cach cham diem don gian (diem nguyen, tang dan)
 * ma KHONG can viet them file o server. Chi can viet component game o client roi cau hinh:
 *
 *   { game: 'generic', durationSec: 120,
 *     options: { client: 'memory-match', title: 'Lat hinh', maxScorePerSec: 5,
 *                maxScore: 200, completeScore: 20, params: { pairs: 20 } } }
 *
 * - client: id component phia frontend se chay (chu thuong, so, dau gach ngang)
 * - maxScorePerSec / maxScore: nguong diem toi da hop ly (chong gian lan co ban)
 * - completeScore: dat tu diem nay la "hoan thanh" (de dung passMode: 'completion'). De trong = khong co hoan thanh
 * - params: du lieu tuy y (<= 2KB) gui nguyen cho client
 */
export default {
  id: 'generic',
  label: 'Game tùy chỉnh',
  defaults: { durationSec: 120 },
  normalizeOptions(o = {}) {
    if (typeof o.client !== 'string' || !/^[a-z0-9-]{1,40}$/.test(o.client)) throw new Error('missing_client');
    const maxScore = int(o.maxScore, 100000, 1, 1e9);
    let completeScore = null;
    if (o.completeScore !== undefined && o.completeScore !== null && o.completeScore !== '') {
      completeScore = int(o.completeScore, NaN, 1, maxScore);
      if (!Number.isFinite(completeScore)) throw new Error('invalid_complete_score');
    }
    const params = o.params ?? {};
    if (typeof params !== 'object' || JSON.stringify(params).length > 2000) throw new Error('params_too_large');
    return {
      client: o.client,
      title: typeof o.title === 'string' ? o.title.slice(0, 60) : '',
      maxScorePerSec: int(o.maxScorePerSec, 10, 1, 1000),
      maxScore,
      completeScore,
      params,
    };
  },
  buildConfig(o, seed) {
    return { seed, ...o };
  },
  maxScore(config, elapsedMs) {
    const sec = Math.max(0, elapsedMs) / 1000;
    return Math.min(config.maxScore, Math.floor(sec * config.maxScorePerSec + config.maxScorePerSec));
  },
  isComplete(score, config) {
    return config.completeScore != null && score >= config.completeScore;
  },
  supportsCompletion(options) {
    return options.completeScore != null;
  },
};
