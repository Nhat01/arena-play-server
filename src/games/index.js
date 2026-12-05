import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// TU DONG nap moi file *.js trong thu muc nay (tru index.js, util.js va file bat dau bang "_").
// Them game moi = them 1 file, KHONG can sua file nao khac. Xem generic.js neu game don gian.
const dir = path.dirname(fileURLToPath(import.meta.url));
const SKIP = new Set(['index.js', 'util.js']);
const REQUIRED_FNS = ['normalizeOptions', 'buildConfig', 'maxScore'];

const games = new Map();
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.js') && !f.startsWith('_') && !SKIP.has(f))
  .sort();

for (const file of files) {
  const g = (await import(pathToFileURL(path.join(dir, file)).href)).default;
  const bad =
    !g || typeof g.id !== 'string' || typeof g.label !== 'string'
      ? 'thieu id/label'
      : typeof g.defaults?.durationSec !== 'number'
        ? 'thieu defaults.durationSec'
        : REQUIRED_FNS.find((fn) => typeof g[fn] !== 'function');
  if (bad) throw new Error(`Game "${file}" khong hop le: ${bad === true ? '' : bad}`);
  if (games.has(g.id)) throw new Error(`Game "${file}" trung id "${g.id}"`);
  games.set(g.id, g);
}

export const getGame = (id) => games.get(String(id));

export const listGames = () =>
  [...games.values()].map((g) => ({ id: g.id, label: g.label, defaults: g.defaults }));
