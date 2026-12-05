import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/room.js';
import { createMemoryStore } from '../src/db/memory.js';
import { createAuth, validateQuick, normalizePhone } from '../src/auth.js';

function setup(store = createMemoryStore(), t0 = 1_000_000) {
  let t = t0;
  const closed = [];
  const net = {
    sendToSession() {}, sendToPlayers() {}, sendToAdmins() {},
    closeSession: (sid, reason) => closed.push({ sid, reason }),
    hasAdmins: () => false,
  };
  const cfg = { maxPlayers: 300, countdownSec: 5, graceMs: 1500, tickMs: 1000, minProgressMs: 0,
    lobbyPruneMs: 120000, topN: 20, nameMaxLen: 24, snapshotMs: 5000, quickLogin: true };
  const room = new Room({ net, config: cfg, store, now: () => t });
  return { room, store, closed, advance: (ms) => (t += ms), now: () => t };
}
const ident = (n) => ({ userId: `u-${n}`, name: n, email: `${n}@x.vn`, phone: '0901234567', provider: 'quick' });

test('dang nhap lai cung tai khoan se tiep quan nguoi choi cu (khong tao trung)', (t) => {
  const { room, closed } = setup();
  t.after(() => room.destroy());
  const a = room.join({ identity: ident('An'), sessionId: 's1' }).player;
  const again = room.join({ identity: ident('An'), sessionId: 's2' });
  assert.equal(again.reconnect, true);
  assert.equal(again.player.id, a.id);
  assert.equal(room.players.size, 1);
  assert.deepEqual(closed, [{ sid: 's1', reason: 'replaced' }]);
});

test('nguoi bi kick khong vao lai duoc cho den khi reset', (t) => {
  const { room } = setup();
  t.after(() => room.destroy());
  const a = room.join({ identity: ident('An'), sessionId: 's1' }).player;
  room.kick(a.id);
  assert.equal(room.join({ identity: ident('An'), sessionId: 's2' }).error, 'banned');
  room.reset();
  assert.equal(room.join({ identity: ident('An'), sessionId: 's3' }).ok, true);
});

test('snapshot -> restart -> khoi phuc giua vong dang choi', async (t) => {
  const store = createMemoryStore();
  const s1 = setup(store);
  s1.room.setRounds([{ game: 'tapfast', durationSec: 30 }]);
  const a = s1.room.join({ identity: ident('An'), sessionId: 's1' }).player;
  s1.room.join({ identity: ident('Binh'), sessionId: 's2' });
  s1.room.startNext();
  s1.advance(5000);
  s1.room.beginPlaying();
  s1.advance(3000);
  s1.room.progress(a.id, { score: 7 });
  await s1.room.saveSnapshot();
  s1.room.destroy(); // "server chet"

  const s2 = setup(store, s1.now() + 4000); // khoi dong lai sau 4s
  t.after(() => s2.room.destroy());
  assert.equal(s2.room.restore((await store.loadRoomSnapshots())[0].data), true);
  assert.equal(s2.room.phase, 'playing');
  assert.equal(s2.room.players.size, 2);
  assert.equal(s2.room.players.get(a.id).roundScore, 7);
  assert.ok(s2.room.timers.end, 'phai hen lai gio ket thuc vong');

  // nguoi choi vao lai bang token cu hoac bang tai khoan
  const byToken = s2.room.join({ token: a.token, sessionId: 'n1' });
  assert.equal(byToken.reconnect, true);
  const byUser = s2.room.join({ identity: ident('Binh'), sessionId: 'n2' });
  assert.equal(byUser.reconnect, true);
  assert.equal(s2.room.progress(a.id, { score: 9 }).ok, true);
});

test('ket qua vong duoc ghi vao DB, co game_key', async (t) => {
  const { room, store, advance } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'tapfast', durationSec: 10 }]);
  const a = room.join({ identity: ident('An'), sessionId: 's1' }).player;
  room.startNext();
  advance(5000);
  room.beginPlaying();
  advance(2000);
  room.progress(a.id, { score: 5 });
  room.endRound();
  room.startNext(); // -> final
  await new Promise((r) => setImmediate(r));
  assert.equal(store.roundResults.length, 1);
  assert.equal(store.roundResults[0].userId, 'u-An');
  assert.equal(store.roundResults[0].score, 5);
  assert.equal(store.roundResults[0].gameKey, room.gameKey);
  assert.equal(store.finalResults.length, 1);
  assert.match(room.exportCsv(), /An@x\.vn|an@x\.vn/i);
});

test('dang nhap nhanh: kiem tra du lieu va gop theo email+sdt', async () => {
  assert.equal(normalizePhone('+84 901.234.567'), '0901234567');
  assert.equal(normalizePhone('12'), null);
  assert.equal(validateQuick({ name: 'A', email: 'sai', phone: '0901234567' }).error, 'invalid_email');
  assert.equal(validateQuick({ name: 'A', email: 'a@b.vn', phone: 'abc' }).error, 'invalid_phone');
  assert.equal(validateQuick({ name: '  ', email: 'a@b.vn', phone: '0901234567' }).error, 'invalid_name');

  const store = createMemoryStore();
  const auth = createAuth({ store, config: { nameMaxLen: 24, quickLogin: true } });
  const q = { type: 'quick', name: 'An', email: 'AN@B.vn', phone: '+84901234567' };
  const r1 = await auth.resolve(q);
  const r2 = await auth.resolve({ ...q, email: 'an@b.vn', phone: '0901234567' });
  const r3 = await auth.resolve({ ...q, phone: '0987654321' });
  assert.equal(r1.identity.userId, r2.identity.userId);
  assert.notEqual(r1.identity.userId, r3.identity.userId);
  assert.equal((await auth.resolve({ type: 'quick' })).error, 'invalid_name');
  assert.equal((await auth.resolve(null)).error, 'auth_required');
});

test('dang nhap Google: token hop le / sai / chua bat', async () => {
  const store = createMemoryStore();
  const verifyGoogle = async (tok) => {
    if (tok !== 'good') throw new Error('bad');
    return { sub: 'g-1', email: 'an@gmail.com', emailVerified: true, name: 'Nguyễn An', picture: null };
  };
  const cfg = { nameMaxLen: 24, quickLogin: false };
  const auth = createAuth({ store, config: cfg, verifyGoogle });
  const ok = await auth.resolve({ type: 'google', idToken: 'good' });
  assert.equal(ok.identity.name, 'Nguyễn An');
  assert.equal(ok.identity.provider, 'google');
  assert.equal((await auth.resolve({ type: 'google', idToken: 'bad' })).error, 'invalid_google_token');
  assert.equal((await auth.resolve({ type: 'quick', name: 'a', email: 'a@b.vn', phone: '0901234567' })).error, 'quick_disabled');
  const off = createAuth({ store, config: cfg });
  assert.equal((await off.resolve({ type: 'google', idToken: 'good' })).error, 'google_disabled');
});
