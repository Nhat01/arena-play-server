import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, normalizeRound } from '../src/room.js';

function setup() {
  let t = 1_000_000;
  const net = { sendToSession() {}, sendToPlayers() {}, sendToAdmins() {}, closeSession() {}, hasAdmins: () => false };
  const cfg = { maxPlayers: 300, countdownSec: 5, graceMs: 1500, tickMs: 1000, minProgressMs: 0,
    lobbyPruneMs: 120000, topN: 20, nameMaxLen: 24, snapshotMs: 5000 };
  const room = new Room({ net, config: cfg, now: () => t });
  const join = (n) => room.join({ identity: { userId: `u-${n}`, name: n }, sessionId: `s-${n}` }).player;
  const play = (advanceMs = 2000) => {
    t += 5000; room.beginPlaying(); t += advanceMs;
  };
  return { room, join, play, advance: (ms) => (t += ms) };
}

test('cau hinh vong: keep / keepPercent / passMode duoc kiem tra', () => {
  assert.throws(() => normalizeRound({ game: 'jigsaw', keep: 5, keepPercent: 50 }), /keep_conflict/);
  assert.throws(() => normalizeRound({ game: 'tetris', passMode: 'completion' }), /game_no_completion/);
  assert.throws(() => normalizeRound({ game: 'jigsaw', keepPercent: 0 }), /invalid_keep_percent/);
  assert.throws(() => normalizeRound({ game: 'jigsaw', keep: 0 }), /invalid_keep/);
  const r = normalizeRound({ game: 'pikachu', keepPercent: 25, passMode: 'completion' });
  assert.equal(r.keepPercent, 25);
  assert.equal(r.passMode, 'completion');
  assert.equal(r.endWhenFull, true);
});

test('completion + keep: N nguoi hoan thanh dau tien qua vong, du suat thi ket thuc vong', (t) => {
  const { room, join, play } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'jigsaw', durationSec: 60, keep: 2, passMode: 'completion', options: { rows: 2, cols: 2 } }]);
  const [a, b, c, d] = ['A', 'B', 'C', 'D'].map(join);
  room.startNext();
  play();
  assert.equal(room.current.quota, 2);

  room.progress(c.id, { score: 3 });
  room.finish(a.id, { score: 4, completed: true });
  let st = room.roundStats();
  assert.equal(st.participants, 4);
  assert.equal(st.qualified, 1);
  assert.equal(st.slotsLeft, 1);
  assert.equal(st.playing, 3);
  assert.equal(st.finished, 0);
  assert.equal(room.timers.early, null);

  room.finish(b.id, { score: 4 });
  st = room.roundStats();
  assert.equal(st.qualified, 2);
  assert.equal(st.slotsLeft, 0);
  assert.ok(room.timers.early, 'du suat -> hen ket thuc vong');

  // nguoi thu 3 hoan thanh sau khi het suat: co hoan thanh nhung khong duoc qua
  room.finish(c.id, { score: 4 });
  assert.equal(room.players.get(c.id).qualified, false);
  assert.equal(room.players.get(c.id).completedAt != null, true);

  room.endRound('quota_full');
  const r = room.lastResult;
  assert.equal(r.stats.passed, 2);
  assert.equal(r.stats.eliminated, 2);
  assert.equal(r.stats.completed, 3);
  assert.equal(r.stats.activeTotal, 2);
  assert.equal(r.stats.eliminatedTotal, 2);
  assert.equal(room.playerRoundStatus(a), 'passed');
  assert.equal(room.playerRoundStatus(c), 'eliminated');
  assert.equal(room.playerRoundStatus(d), 'eliminated');
  assert.deepEqual(r.top.slice(0, 2).map((x) => x.name), ['A', 'B']);
});

test('completion khong keep: ai hoan thanh thi qua, con lai bi loai', (t) => {
  const { room, join, play } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'pikachu', durationSec: 60, passMode: 'completion', options: { rows: 4, cols: 4 } }]);
  const ps = ['A', 'B', 'C'].map(join);
  room.startNext();
  play(5000);
  assert.equal(room.current.quota, null);
  room.finish(ps[0].id, { score: 8 }); // 4x4 = 8 cap
  room.progress(ps[1].id, { score: 5 });
  room.endRound();
  assert.equal(room.lastResult.stats.passed, 1);
  assert.equal(room.lastResult.stats.eliminated, 2);
  assert.equal(room.players.get(ps[1].id).status, 'eliminated');
});

test('rank + keepPercent: quota tinh tu so nguoi thi, thong ke so nguoi dang nam ngoai top', (t) => {
  const { room, join, play } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'tapfast', durationSec: 30, keepPercent: 50 }]);
  const ps = ['A', 'B', 'C', 'D', 'E'].map(join);
  room.startNext();
  play();
  assert.equal(room.current.quota, 3); // ceil(5*50%)
  ps.forEach((p, i) => room.progress(p.id, { score: 10 - i }));
  room.disconnect(ps[4].id, `s-${ps[4].name}`);
  const st = room.roundStats();
  assert.equal(st.quota, 3);
  assert.equal(st.outsideQuota, 2);
  assert.equal(st.disconnected, 1);
  assert.equal(st.playing, 4);
  assert.equal(room.roundLeaderboard().stats.playing, 4);

  room.endRound();
  assert.equal(room.lastResult.stats.passed, 3);
  assert.equal(room.lastResult.stats.eliminated, 2);
  const mine = room.resultFor(ps[0]);
  assert.equal(mine.me.passed, true);
  assert.equal(room.resultFor(ps[4]).me.passed, false);
});

test('thong ke co o admin snapshot, state ket noi lai va ket qua cuoi', (t) => {
  const { room, join, play } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'tapfast', durationSec: 20, keep: 1 }]);
  const a = join('A');
  join('B');
  room.startNext();
  play();
  room.progress(a.id, { score: 5 });
  const snap = room.adminSnapshot();
  assert.equal(snap.stats.participants, 2);
  assert.ok(snap.players.every((p) => typeof p.roundStatus === 'string'));
  assert.equal(room.stateFor(a).leaderboard.stats.participants, 2);
  room.endRound();
  assert.equal(room.stateFor(a).result.stats.passed, 1);
  room.startNext();
  assert.deepEqual(
    { s: room.finalResult.stats.survivors, e: room.finalResult.stats.eliminated },
    { s: 1, e: 1 },
  );
});
