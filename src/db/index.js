import { createMemoryStore } from './memory.js';

export async function createStore(config) {
  if (!config.databaseUrl) {
    console.warn('[db] CHUA co DATABASE_URL: dung luu tru trong RAM, mat toan bo du lieu khi restart.');
    return createMemoryStore();
  }
  const { createPgStore } = await import('./pg.js'); // chi nap `pg` khi can
  const store = await createPgStore({ url: config.databaseUrl, ssl: config.databaseSsl });
  console.log('[db] Da ket noi PostgreSQL va kiem tra schema.');
  return store;
}
