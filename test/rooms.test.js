import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, normalizeCode, generateCode } from '../src/rooms.js';
import { createMemoryStore } from '../src/db/memory.js';
import { normalizeRound } from '../src/room.js';
import { listGames, getGame } from '../src/games/index.js';

const cfg = {
  maxPlayers: 300, maxRooms: 3, countdownSec: 5, graceMs: 1500, tickMs: 1000, minProgressMs: 0,
  lobbyPruneMs: 120000, topN: 20, nameMaxLen: 24, snapshotMs: 5000,
};

function makeManager(store = createMemoryStore()) {
  const sent = [];
  const makeNet = (code) => ({
    sendToSession: (sid, ev, p) => sent.push({ code, sid, ev, p }),
    sendToPlayers: (ev, p) => sent.push({ code, to: 'players', ev, p }),
    sendToAdmins: (ev, p) => sent.push({ code, to: 'admins', ev, p }),
    closeSession: (sid, reason) => sent.push({ code, sid, ev: 'closed', reason }),
    hasAdmins: () => false,
  });
  const m = new RoomManager({ config: cfg, store, makeNet });
  return { m, store, sent };
}
const ident = (n) => ({ userId: `u-${n}`, name: n, provider: 'quick' });

test('ma phong: chuan hoa, sinh ngau nhien 6 chu so', () => {
  assert.equal(normalizeCode(' ab-c 12 '), 'ABC12');
  for (let i = 0; i < 200; i++) assert.match(generateCode(), /^\d{6}$/);
});

test('tao phong: ma tu sinh, ma tuy chon, trung ma, ma sai, vuot so phong', async (t) => {
  const { m } = makeManager();
  t.after(() => m.destroy());
  const a = m.create({ name: 'Giai A' });
  assert.equal(a.ok, true);
  assert.equal(a.code.length, 6);
  assert.equal(m.get(a.code.toLowerCase()).name, 'Giai A'); // khong phan biet hoa thuong

  assert.equal(m.create({ code: '123456' }).code, '123456');
  assert.equal(m.create({ code: '12-3456' }).error, 'code_taken'); // chuan hoa bo dau gach
  assert.equal(m.create({ code: '12345' }).error, 'invalid_code'); // phai du 6 so
  assert.equal(m.create({ code: 'VUI202' }).error, 'invalid_code'); // khong cho chu
  assert.equal(m.create({ code: 'a!' }).error, 'invalid_code');
  assert.equal(m.create({}).ok, true); // phong thu 3
  assert.equal(m.create({}).error, 'too_many_rooms');
  assert.equal(m.list().length, 3);
});

test('moi phong doc lap: cung tai khoan o 2 phong la 2 nguoi choi khac nhau', async (t) => {
  const { m } = makeManager();
  t.after(() => m.destroy());
  const r1 = m.create({ code: '111111' }).room;
  const r2 = m.create({ code: '222222' }).room;
  const p1 = r1.join({ identity: ident('An'), sessionId: 's1' }).player;
  const p2 = r2.join({ identity: ident('An'), sessionId: 's2' }).player;
  assert.notEqual(p1.token, p2.token);
  assert.equal(r1.players.size, 1);
  assert.equal(r2.join({ token: p1.token, sessionId: 'x' }).error, 'auth_required'); // token phong khac vo hieu
  assert.equal(r1.stateFor(p1).room.code, '111111');
});

test('admin (host) vao choi duoc khi phong khoa/day; nguoi thuong thi khong', async (t) => {
  const { m } = makeManager();
  t.after(() => m.destroy());
  const room = m.create({ code: '333333', maxPlayers: 2 }).room;
  room.join({ identity: ident('A'), sessionId: 's1' });
  room.join({ identity: ident('B'), sessionId: 's2' });
  assert.equal(room.join({ identity: ident('C'), sessionId: 's3' }).error, 'room_full');
  const host = room.join({ identity: ident('Admin'), sessionId: 's4', isHost: true });
  assert.equal(host.ok, true);
  assert.equal(host.player.isHost, true);
  room.setLocked(true);
  assert.equal(room.join({ identity: ident('D'), sessionId: 's5' }).error, 'room_locked');
  assert.equal(room.adminSnapshot().players.find((p) => p.name === 'Admin').isHost, true);
});

test('avatar nguoi choi giong nhau o lobby va admin snapshot', async (t) => {
  const { m } = makeManager();
  t.after(() => m.destroy());
  const room = m.create({ code: '777777' }).room;
  const avatarUrl = 'https://example.com/avatar.png';
  room.join({
    identity: { ...ident('An'), avatarUrl },
    sessionId: 's1',
  });
  const roster = room.lobbyRoster().find((p) => p.name === 'An');
  const snap = room.adminSnapshot().players.find((p) => p.name === 'An');
  assert.equal(roster.avatarUrl, avatarUrl);
  assert.equal(snap.avatarUrl, roster.avatarUrl);
});

test('dong phong: kick het, khong tim thay nua, khong khoi phuc lai', async (t) => {
  const { m, store, sent } = makeManager();
  const room = m.create({ code: '444444' }).room;
  room.join({ identity: ident('An'), sessionId: 's1' });
  assert.equal((await m.close('444444')).ok, true);
  assert.equal(m.get('444444'), undefined);
  assert.ok(sent.some((x) => x.ev === 'closed' && x.reason === 'room_closed'));
  assert.equal((await m.close('444444')).error, 'room_not_found');
  assert.equal((await store.loadRoomSnapshots()).length, 0);
  assert.equal(room.join({ identity: ident('B'), sessionId: 's2' }).error, 'room_closed');
});

test('restart: khoi phuc cac phong dang mo tu DB (giu ma, ten, nguoi choi)', async (t) => {
  const store = createMemoryStore();
  const first = makeManager(store);
  const room = first.m.create({ code: '555555', name: 'Giai tet' }).room;
  const p = room.join({ identity: ident('An'), sessionId: 's1' }).player;
  first.m.create({ code: '666666' });
  await first.m.close('666666');
  await first.m.destroy();

  const second = makeManager(store);
  t.after(() => second.m.destroy());
  await second.m.init();
  assert.deepEqual(second.m.list().map((r) => r.code), ['555555']);
  const back = second.m.get('555555');
  assert.equal(back.name, 'Giai tet');
  assert.equal(back.join({ token: p.token, sessionId: 'new' }).reconnect, true);
  assert.match(back.gameKey, /^555555-/);
});

test('them game: tu dong nap file trong thu muc games, game generic khong can file server', () => {
  const ids = listGames().map((g) => g.id);
  for (const id of ['tapfast', 'pikachu', 'jigsaw', 'tetris', 'generic']) assert.ok(ids.includes(id), id);

  assert.throws(() => normalizeRound({ game: 'generic' }), /missing_client/);
  assert.throws(() => normalizeRound({ game: 'generic', options: { client: 'Bad Name' } }), /missing_client/);
  assert.throws(
    () => normalizeRound({ game: 'generic', passMode: 'completion', options: { client: 'memory-match' } }),
    /game_no_completion/,
  );
  const r = normalizeRound({
    game: 'generic',
    passMode: 'completion',
    keep: 10,
    options: { client: 'memory-match', title: 'Lat hinh', maxScorePerSec: 5, completeScore: 20, params: { pairs: 20 } },
  });
  const g = getGame('generic');
  const config = g.buildConfig(r.options, 123);
  assert.equal(config.client, 'memory-match');
  assert.equal(config.seed, 123);
  assert.equal(g.maxScore(config, 4000), 25); // 4s * 5 + 5
  assert.equal(g.isComplete(20, config), true);
  assert.equal(g.isComplete(19, config), false);
});
