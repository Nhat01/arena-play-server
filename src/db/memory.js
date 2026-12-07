// Store luu trong RAM: dung khi chua cau hinh DATABASE_URL (dev, test). Cung giao dien voi pg.js.
export function createMemoryStore() {
  let seq = 0;
  const google = new Map(); // sub -> id
  const quick = new Map(); // email|phone -> id
  const users = new Map();
  const rooms = new Map(); // code -> { data, closed }
  const roundResults = [];
  const finalResults = [];
  return {
    kind: 'memory',
    users,
    roundResults,
    finalResults,
    async upsertGoogleUser(u) {
      let id = google.get(u.sub);
      if (!id) {
        id = String(++seq);
        google.set(u.sub, id);
      }
      users.set(id, { id, provider: 'google', ...u, avatarUrl: u.picture ?? null });
      return { id, avatarUrl: u.picture ?? null };
    },
    async upsertQuickUser(u) {
      const key = `${u.email}|${u.phone}`;
      let id = quick.get(key);
      if (!id) {
        id = String(++seq);
        quick.set(key, id);
      }
      users.set(id, { id, provider: 'quick', ...u, avatarUrl: null });
      return { id, avatarUrl: null };
    },
    async findUserById(id) {
      const user = users.get(String(id));
      return user ? { id: String(id), avatarUrl: user.avatarUrl ?? null } : null;
    },
    async saveRoundResults(gameKey, rows) {
      roundResults.push(...rows.map((r) => ({ gameKey, ...r })));
    },
    async saveFinalResults(gameKey, rows) {
      finalResults.push(...rows.map((r) => ({ gameKey, ...r })));
    },
    async saveRoomSnapshot(code, data, closed = false) {
      rooms.set(code, { data: JSON.parse(JSON.stringify(data)), closed });
    },
    async loadRoomSnapshots() {
      return [...rooms].filter(([, r]) => !r.closed).map(([code, r]) => ({ code, data: r.data }));
    },
    async close() {},
  };
}
