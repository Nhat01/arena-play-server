import { test } from "node:test";
import assert from "node:assert/strict";
import { Room } from "../src/room.js";

function setup(overrides = {}) {
   const sent = [];
   const closed = [];
   let t = 1_000_000;
   const net = {
      sendToSession: (sid, ev, p) => sent.push({ sid, ev, p }),
      sendToPlayers: (ev, p) => sent.push({ sid: "*", ev, p }),
      sendToAdmins: () => {},
      closeSession: (sid, reason) => closed.push({ sid, reason }),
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
   return { room, sent, closed, advance: (ms) => (t += ms) };
}

const join = (room, name, sid = `s-${name}`) =>
   room.join({ identity: { userId: `u-${name}`, name }, sessionId: sid })
      .player;

test("join, trung ten, ket noi lai bang token", (t) => {
   const { room, closed } = setup();
   t.after(() => room.destroy());
   const a = join(room, "An");
   assert.equal(
      room.join({ identity: { userId: "u2", name: "AN" }, sessionId: "x" })
         .error,
      "name_taken",
   );
   assert.equal(
      room.join({
         identity: { userId: "u3", name: "ok" },
         name: "   ",
         sessionId: "x",
      }).error,
      "invalid_name",
   );
   assert.equal(room.join({ sessionId: "x" }).error, "auth_required");
   const re = room.join({ token: a.token, sessionId: "new-socket" });
   assert.equal(re.reconnect, true);
   assert.equal(re.player.id, a.id);
   assert.deepEqual(closed, [{ sid: "s-An", reason: "replaced" }]);
});

test("mot vong day du: cho diem, xep hang, bang diem thi ai som hon thang, quy diem", (t) => {
   const { room, advance } = setup();
   t.after(() => room.destroy());
   room.setRounds([{ game: "tapfast", durationSec: 20 }]);
   const a = join(room, "A");
   const b = join(room, "B");
   const c = join(room, "C");

   assert.equal(room.startNext().ok, true);
   assert.equal(room.phase, "countdown");
   assert.equal(room.progress(a.id, { score: 1 }).error, "not_playing"); // chua toi gio

   advance(5000);
   room.beginPlaying();
   advance(2000);
   assert.equal(room.progress(a.id, { score: 10 }).ok, true);
   advance(100);
   assert.equal(room.progress(b.id, { score: 10 }).ok, true); // cung diem nhung muon hon A
   assert.equal(
      room.progress(c.id, { score: 9999 }).error,
      "score_out_of_range",
   );
   assert.equal(room.players.get(c.id).flags, 1);

   assert.equal(room.finish(a.id, { score: 12 }).ok, true);
   assert.equal(room.finish(a.id, { score: 13 }).error, "already_finished");

   room.endRound("test");
   assert.equal(room.phase, "result");
   const r = room.lastResult;
   assert.deepEqual(
      r.top.map((x) => x.name),
      ["A", "B", "C"],
   );
   assert.equal(room.players.get(a.id).total, 100); // hang 1/3
   assert.equal(room.players.get(b.id).total, 67);
   assert.equal(room.players.get(c.id).total, 0); // khong co diem => 0

   // het vong cuoi -> final
   assert.equal(room.startNext().ok, true);
   assert.equal(room.phase, "final");
});

test("loai nguoi theo keep va nguoi bi loai khong nop diem duoc nua", (t) => {
   const { room, advance } = setup();
   t.after(() => room.destroy());
   room.setRounds([
      { game: "tapfast", durationSec: 10, keep: 2 },
      { game: "tapfast", durationSec: 10 },
   ]);
   const ps = ["A", "B", "C", "D"].map((n) => join(room, n));
   room.startNext();
   advance(5000);
   room.beginPlaying();
   advance(1000);
   ps.forEach((p, i) => room.progress(p.id, { score: 10 - i }));
   room.endRound();
   assert.equal(room.lastResult.eliminated, 2);
   assert.equal(room.players.get(ps[3].id).status, "eliminated");

   room.startNext();
   assert.equal(room.current.participants.size, 2);
   advance(5000);
   room.beginPlaying();
   assert.equal(
      room.progress(ps[3].id, { score: 1 }).error,
      "not_participating",
   );
});

test("nguoi vao giua vong chi choi tu vong sau; tu ket thuc som khi ai cung xong", (t) => {
   const { room, advance } = setup();
   t.after(() => room.destroy());
   room.setRounds([
      { game: "tapfast", durationSec: 10 },
      { game: "tapfast", durationSec: 10 },
   ]);
   const a = join(room, "A");
   room.startNext();
   const late = join(room, "Late");
   advance(5000);
   room.beginPlaying();
   advance(1000);
   assert.equal(
      room.progress(late.id, { score: 1 }).error,
      "not_participating",
   );
   room.finish(a.id, { score: 5 });
   assert.ok(room.timers.early, "phai hen gio ket thuc som");
   room.endRound();
   room.startNext();
   assert.equal(room.current.participants.size, 2);
});

test("huy dem nguoc, reset, setRounds sai phase, export csv", (t) => {
   const { room, advance } = setup();
   t.after(() => room.destroy());
   room.setRounds([
      { game: "pikachu", durationSec: 30, options: { rows: 5, cols: 5 } },
   ]);
   assert.equal(room.rounds[0].options.cols, 6); // 5x5 le -> tu sua thanh chan
   const a = join(room, 'Ng,"uyen');
   room.startNext();
   assert.equal(room.setRounds([{ game: "tapfast" }]).error, "bad_phase");
   assert.equal(room.cancelCountdown().ok, true);
   assert.equal(room.phase, "lobby");
   assert.equal(room.roundIndex, -1);

   room.startNext();
   advance(5000);
   room.beginPlaying();
   advance(3000);
   room.progress(a.id, { score: 2 });
   room.endRound();
   const csv = room.exportCsv();
   assert.match(
      csv,
      /^rank,id,name,email,phone,provider,status,total,r1_score,r1_rank,r1_points/,
   );
   assert.match(csv, /"Ng,""uyen"/);

   room.reset();
   assert.equal(room.phase, "lobby");
   assert.equal(room.players.get(a.id).total, 0);
   assert.equal(room.setRounds([{ game: "nope" }]).error, "unknown_game");
});

test("stateFor dung cho ket noi lai giua vong choi", (t) => {
   const { room, advance } = setup();
   t.after(() => room.destroy());
   room.setRounds([
      { game: "jigsaw", durationSec: 60, options: { rows: 3, cols: 3 } },
   ]);
   const a = join(room, "A");
   room.startNext();
   advance(5000);
   room.beginPlaying();
   const s = room.stateFor(a);
   assert.equal(s.phase, "playing");
   assert.equal(s.round.config.totalPieces, 9);
   assert.ok(s.round.config.seed > 0);
   assert.equal(s.me.participating, true);
   assert.ok(s.leaderboard);
   assert.ok(!JSON.stringify(s).includes(a.token), "khong duoc lo token");
});

test("bang xep hang truc tiep: tien do cao hon xep tren khi bang diem", (t) => {
   const { room, advance } = setup();
   t.after(() => room.destroy());
   room.setRounds([{ game: "watersort", durationSec: 120 }]);
   const a = join(room, "BaoNhat");
   const b = join(room, "Empty");
   const c = join(room, "Minh");

   room.startNext();
   advance(5000);
   room.beginPlaying();
   advance(1000);

   // Ca 3 deu chua hoan thanh ong nao (score = 0), nhung Empty dat 10%, Minh dat 10% muon hon, BaoNhat dat 8%
   assert.equal(room.progress(a.id, { score: 0, progress: 0.08 }).ok, true);
   advance(100);
   assert.equal(room.progress(b.id, { score: 0, progress: 0.1 }).ok, true);
   advance(100);
   assert.equal(room.progress(c.id, { score: 0, progress: 0.1 }).ok, true);

   const board = room.roundLeaderboard();
   assert.deepEqual(
      board.top.map((r) => ({
         name: r.name,
         rank: r.rank,
         progress: r.progress,
      })),
      [
         { name: "Empty", rank: 1, progress: 10 },
         { name: "Minh", rank: 2, progress: 10 },
         { name: "BaoNhat", rank: 3, progress: 8 },
      ],
   );
   assert.equal(room.meView(b).rank, 1);
   assert.equal(room.meView(a).rank, 3);

   // Khi BaoNhat hoan thanh 1 ong (score = 1) va dat 25%, BaoNhat vuot len hang 1
   advance(100);
   assert.equal(room.progress(a.id, { score: 1, progress: 0.25 }).ok, true);
   assert.deepEqual(
      room.roundLeaderboard().top.map((r) => r.name),
      ["BaoNhat", "Empty", "Minh"],
   );
});
