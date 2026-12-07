import pg from 'pg';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id             BIGSERIAL PRIMARY KEY,
  provider       TEXT NOT NULL CHECK (provider IN ('google','quick')),
  google_sub     TEXT UNIQUE,
  email          TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  phone          TEXT,
  name           TEXT NOT NULL,
  avatar_url     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_quick_uniq ON users (email, phone) WHERE provider = 'quick';

CREATE TABLE IF NOT EXISTS round_results (
  id           BIGSERIAL PRIMARY KEY,
  game_key     TEXT NOT NULL,
  round_index  INT NOT NULL,
  game         TEXT NOT NULL,
  user_id      BIGINT NOT NULL REFERENCES users(id),
  display_name TEXT NOT NULL,
  rank         INT NOT NULL,
  score        INT NOT NULL,
  points       INT NOT NULL,
  eliminated   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (game_key, round_index, user_id)
);

CREATE TABLE IF NOT EXISTS final_results (
  game_key     TEXT NOT NULL,
  user_id      BIGINT NOT NULL REFERENCES users(id),
  display_name TEXT NOT NULL,
  rank         INT NOT NULL,
  total        INT NOT NULL,
  status       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (game_key, user_id)
);

CREATE TABLE IF NOT EXISTS rooms (
  code       TEXT PRIMARY KEY,
  data       JSONB NOT NULL,
  closed     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export async function createPgStore({ url, ssl }) {
  const pool = new pg.Pool({
    connectionString: url,
    max: 5,
    ssl: ssl ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (e) => console.error('[pg] loi ket noi nhan roi:', e.message));
  await pool.query(SCHEMA);

  return {
    kind: 'postgres',

    async upsertGoogleUser(u) {
      const r = await pool.query(
        `INSERT INTO users (provider, google_sub, email, email_verified, name, avatar_url)
         VALUES ('google', $1, $2, $3, $4, $5)
         ON CONFLICT (google_sub) DO UPDATE
           SET email = EXCLUDED.email, email_verified = EXCLUDED.email_verified,
               name = EXCLUDED.name, avatar_url = EXCLUDED.avatar_url, last_seen_at = now()
         RETURNING id, avatar_url`,
        [u.sub, u.email ?? null, !!u.emailVerified, u.name, u.picture ?? null],
      );
      return { id: String(r.rows[0].id), avatarUrl: r.rows[0].avatar_url ?? null };
    },

    async upsertQuickUser(u) {
      const r = await pool.query(
        `INSERT INTO users (provider, email, phone, name)
         VALUES ('quick', $1, $2, $3)
         ON CONFLICT (email, phone) WHERE provider = 'quick' DO UPDATE
           SET name = EXCLUDED.name, last_seen_at = now()
         RETURNING id`,
        [u.email, u.phone, u.name],
      );
      return { id: String(r.rows[0].id) };
    },

    async findUserById(id) {
      if (!/^\d+$/.test(String(id ?? ''))) return null;
      const r = await pool.query('SELECT id, avatar_url FROM users WHERE id = $1', [id]);
      return r.rows[0]
        ? { id: String(r.rows[0].id), avatarUrl: r.rows[0].avatar_url ?? null }
        : null;
    },

    async saveRoundResults(gameKey, rows) {
      if (!rows.length) return;
      await pool.query(
        `INSERT INTO round_results
           (game_key, round_index, game, user_id, display_name, rank, score, points, eliminated)
         SELECT $1, $2, $3, * FROM unnest(
           $4::bigint[], $5::text[], $6::int[], $7::int[], $8::int[], $9::bool[])
         ON CONFLICT (game_key, round_index, user_id) DO UPDATE
           SET rank = EXCLUDED.rank, score = EXCLUDED.score,
               points = EXCLUDED.points, eliminated = EXCLUDED.eliminated`,
        [
          gameKey,
          rows[0].round,
          rows[0].game,
          rows.map((r) => r.userId),
          rows.map((r) => r.name),
          rows.map((r) => r.rank),
          rows.map((r) => r.score),
          rows.map((r) => r.points),
          rows.map((r) => r.eliminated),
        ],
      );
    },

    async saveFinalResults(gameKey, rows) {
      if (!rows.length) return;
      await pool.query(
        `INSERT INTO final_results (game_key, user_id, display_name, rank, total, status)
         SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::int[], $5::int[], $6::text[])
         ON CONFLICT (game_key, user_id) DO UPDATE
           SET display_name = EXCLUDED.display_name, rank = EXCLUDED.rank,
               total = EXCLUDED.total, status = EXCLUDED.status`,
        [
          gameKey,
          rows.map((r) => r.userId),
          rows.map((r) => r.name),
          rows.map((r) => r.rank),
          rows.map((r) => r.total),
          rows.map((r) => r.status),
        ],
      );
    },

    async saveRoomSnapshot(code, data, closed = false) {
      await pool.query(
        `INSERT INTO rooms (code, data, closed) VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (code) DO UPDATE
           SET data = EXCLUDED.data, closed = EXCLUDED.closed, updated_at = now()`,
        [code, JSON.stringify(data), closed],
      );
    },

    async loadRoomSnapshots() {
      const r = await pool.query('SELECT code, data FROM rooms WHERE closed = FALSE');
      return r.rows;
    },

    async close() {
      await pool.end();
    },
  };
}
