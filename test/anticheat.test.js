import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/room.js';

function setup(overrides = {}) {
  let t = 1_000_000;
  const net = {
    sendToSession() {},
    sendToPlayers() {},
    sendToAdmins() {},
    closeSession() {},
    hasAdmins: () => false,
  };
  const cfg = {
    maxPlayers: 300,
    countdownSec: 5,
    graceMs: 1500,
    tickMs: 1000,
    minProgressMs: 0,
    lobbyPruneMs: 120000,
    topN: 20,
    nameMaxLen: 24,
    ...overrides,
  };
  const room = new Room({ net, config: cfg, now: () => t });
  const join = (name) =>
    room.join({ identity: { userId: `u-${name}`, name }, sessionId: `s-${name}` }).player;
  const advance = (ms) => (t += ms);
  const play = () => {
    advance(5000);
    room.beginPlaying();
    advance(1000);
  };
  return { room, join, advance, play };
}

test('progress tu choi lines ao de khong the hoan thanh som', (t) => {
  const { room, join, play } = setup();
  t.after(() => room.destroy());
  room.setRounds([
    {
      game: 'tetris',
      durationSec: 60,
      passMode: 'completion',
      keep: 10,
      options: { targetLines: 30 },
    },
  ]);
  const a = join('A');
  room.startNext();
  play();

  const res = room.progress(a.id, { score: 0, lines: 9999 });
  assert.equal(res.error, 'lines_out_of_range');
  assert.equal(room.players.get(a.id).flags, 1);
  assert.equal(room.players.get(a.id).completedAt, null);
});

test('qua nguong flags thi chan nop diem trong vong, sang vong sau mo lai', (t) => {
  const { room, join, advance, play } = setup({ maxFlags: 3 });
  t.after(() => room.destroy());
  room.setRounds([
    { game: 'tapfast', durationSec: 30 },
    { game: 'tapfast', durationSec: 30 },
  ]);
  const a = join('A');
  room.startNext();
  play();

  for (let i = 0; i < 3; i++) {
    assert.equal(room.progress(a.id, { score: 999999 }).error, 'score_out_of_range');
  }
  const p = room.players.get(a.id);
  assert.equal(p.flags, 3);
  assert.equal(p.cheatBlocked, true);
  assert.equal(room.progress(a.id, { score: 1 }).error, 'blocked');
  assert.equal(room.finish(a.id, { score: 1 }).error, 'blocked');

  const snap = room.adminSnapshot().players.find((x) => x.id === a.id);
  assert.equal(snap.cheatBlocked, true);
  assert.equal(snap.flagsTotal, 3);

  room.endRound('test');
  room.startNext();
  advance(5000);
  room.beginPlaying();
  advance(1000);
  const p2 = room.players.get(a.id);
  assert.equal(p2.cheatBlocked, false);
  assert.equal(p2.flags, 0);
  assert.equal(p2.flagsTotal, 3);
  assert.equal(room.progress(a.id, { score: 1 }).ok, true);
});

test('finish voi lines vuot nguong cung bi tinh flag va tu choi', (t) => {
  const { room, join, play } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'tetris', durationSec: 60, options: { targetLines: 30 } }]);
  const a = join('A');
  room.startNext();
  play();

  const res = room.finish(a.id, { score: 0, lines: 9999 });
  assert.equal(res.error, 'lines_out_of_range');
  assert.equal(room.players.get(a.id).flags, 1);
  assert.equal(room.players.get(a.id).finished, false);
});

test('finish hop le vuot maxScore duoc chap nhan de vong ket thuc, khong thuong diem phong dai', (t) => {
  const { room, join, advance } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'minesweeper', durationSec: 60 }]);
  // 9x9, 10 min => 71 o an toan. Flood-fill co the mo het bang rat som.
  const a = join('A');
  const b = join('B');
  room.startNext();
  advance(5000);
  room.beginPlaying();

  const res = room.finish(a.id, { score: 71 });
  assert.equal(res.ok, true);
  assert.equal(room.players.get(a.id).finished, true);
  assert.equal(room.players.get(a.id).roundScore, 71);

  // Diem phong dai van duoc chap nhan (dung target) nhung bi kep ve muc hoan thanh.
  const inflated = room.finish(b.id, { score: 500 });
  assert.equal(inflated.ok, true);
  assert.equal(room.players.get(b.id).roundScore, 71);
  assert.ok(room.timers.early, 'phai hen ket thuc som khi ai cung hoan thanh');
});

test('jigsaw hoan thanh nhanh van duoc ghi nhan completed du vuot maxScore', (t) => {
  const { room, join, advance } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'jigsaw', durationSec: 60, options: { rows: 3, cols: 3 } }]);
  const a = join('A');
  room.startNext();
  advance(5000);
  room.beginPlaying();
  // Chi moi 500ms => maxScore = min(9, 500/100+1) = 6 < 9 manh.
  advance(500);

  const res = room.finish(a.id, { score: 9 });
  assert.equal(res.ok, true);
  assert.equal(room.players.get(a.id).roundScore, 9);
  assert.ok(room.players.get(a.id).completedAt, 'phai danh dau hoan thanh');
});

test('jigsaw progress hop le vuot maxScore khong bi flag oan', (t) => {
  const { room, join, advance } = setup();
  t.after(() => room.destroy());
  room.setRounds([{ game: 'jigsaw', durationSec: 60, options: { rows: 3, cols: 3 } }]);
  const a = join('A');
  room.startNext();
  advance(5000);
  room.beginPlaying();
  advance(500);

  const res = room.progress(a.id, { score: 9, progress: 1 });
  assert.equal(res.ok, true);
  assert.equal(room.players.get(a.id).flags, 0);
  assert.equal(room.players.get(a.id).roundScore, 9);
  assert.ok(room.players.get(a.id).completedAt, 'phai danh dau hoan thanh');
});
