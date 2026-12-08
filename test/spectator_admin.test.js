import { test } from "node:test";
import assert from "node:assert/strict";
import { Room } from "../src/room.js";
import { createAdminAuth } from "../src/auth.js";
import { createSpectateRelay } from "../src/spectate.js";

function setupRoom(overrides = {}) {
   const sent = [];
   let t = 2_000_000;
   const net = {
      sendToSession: (sid, ev, p) => sent.push({ sid, ev, p }),
      sendToPlayers: (ev, p) => sent.push({ sid: "*", ev, p }),
      sendToAdmins: () => {},
      closeSession: () => {},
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
   return { room, sent, advance: (ms) => (t += ms) };
}

const joinPlayer = (room, name, sid = `s-${name}`) =>
   room.join({ identity: { userId: `u-${name}`, name }, sessionId: sid })
      .player;

test("spectator state: eliminated player receives live leaderboard, eliminated_earlier status, and revive syncs active state", (t) => {
   const { room, sent, advance } = setupRoom();
   t.after(() => room.destroy());

   room.setRounds([
      { game: "tapfast", durationSec: 10, keep: 1 },
      { game: "tapfast", durationSec: 15 },
   ]);

   const alice = joinPlayer(room, "Alice");
   const bob = joinPlayer(room, "Bob");

   room.startNext();
   advance(5000);
   room.beginPlaying();
   advance(2000);
   room.progress(alice.id, { score: 8, progress: 0.8 });
   room.progress(bob.id, { score: 2, progress: 0.2 });
   room.endRound("test");

   assert.equal(room.players.get(bob.id).status, "eliminated");

   // Round 2 starts: Bob is eliminated, Late joins mid-round
   room.startNext();
   const late = joinPlayer(room, "Late");
   advance(5000);
   room.beginPlaying();
   advance(1000);
   room.progress(alice.id, { score: 12, progress: 0.6 });

   const bobState = room.stateFor(bob);
   assert.equal(bobState.phase, "playing");
   assert.equal(bobState.me.participating, false);
   assert.equal(bobState.me.roundStatus, "eliminated_earlier");
   assert.ok(
      bobState.leaderboard,
      "eliminated player should receive live leaderboard",
   );
   assert.equal(bobState.leaderboard.top[0].id, alice.id);
   assert.equal(bobState.leaderboard.top[0].name, "Alice");
   assert.equal(bobState.leaderboard.top[0].progress, 60);
   assert.equal(bobState.leaderboard.stats.playing, 1);
   assert.equal(bobState.leaderboard.stats.eliminatedTotal, 1);

   const lateState = room.stateFor(late);
   assert.equal(lateState.me.participating, false);
   assert.equal(lateState.me.roundStatus, "spectating");
   assert.ok(lateState.leaderboard);

   // Admin revives Bob -> immediately emits state:sync to Bob's session with status='active'
   const beforeLen = sent.length;
   assert.equal(room.revive(bob.id).ok, true);
   assert.equal(room.players.get(bob.id).status, "active");

   const syncEvents = sent
      .slice(beforeLen)
      .filter((m) => m.sid === bob.sessionId && m.ev === "state:sync");
   assert.equal(syncEvents.length, 1);
   assert.equal(syncEvents[0].p.me.status, "active");
});

test("Google Admin token persists provider=google, verifies allowlisted email, and revokes removed emails", async () => {
   let clock = Date.now();
   const mockVerifyGoogle = async (idToken) => {
      if (idToken === "valid-admin") {
         return {
            sub: "g-1",
            email: "Boss@Example.com",
            emailVerified: true,
            name: "Boss Admin",
         };
      }
      if (idToken === "unverified-admin") {
         return {
            sub: "g-2",
            email: "boss@example.com",
            emailVerified: false,
            name: "Unverified",
         };
      }
      return {
         sub: "g-3",
         email: "stranger@example.com",
         emailVerified: true,
         name: "Stranger",
      };
   };

   const adminAuth = createAdminAuth({
      secret: "test-auth-secret",
      adminEmails: ["boss@example.com"],
      verifyGoogle: mockVerifyGoogle,
      ttlMs: 60_000,
      now: () => clock,
   });

   assert.equal(await adminAuth.resolveGoogleAdmin("unverified-admin"), null);
   assert.equal(await adminAuth.resolveGoogleAdmin("other"), null);

   const info = await adminAuth.resolveGoogleAdmin("valid-admin");
   assert.ok(info);
   assert.equal(info.provider, "google");
   assert.equal(info.email, "Boss@Example.com");

   const googleToken = adminAuth.issueAdminToken(info);
   const verified = adminAuth.verifyAdminToken(googleToken);
   assert.ok(verified);
   assert.equal(verified.provider, "google");
   assert.equal(verified.email, "Boss@Example.com");

   // If admin email is removed from ADMIN_EMAILS, Google Admin token is rejected
   const revokedAuth = createAdminAuth({
      secret: "test-auth-secret",
      adminEmails: ["another@example.com"],
      verifyGoogle: mockVerifyGoogle,
      ttlMs: 60_000,
      now: () => clock,
   });
   assert.equal(revokedAuth.verifyAdminToken(googleToken), null);

   // Secret admin token remains valid independently of ADMIN_EMAILS
   const secretToken = adminAuth.issueAdminToken({
      provider: "secret",
      name: "Admin",
   });
   const secretData = revokedAuth.verifyAdminToken(secretToken);
   assert.ok(secretData);
   assert.equal(secretData.provider, "secret");

   // Expired token fails verification
   clock += 120_000;
   const expiredToken = adminAuth.issueAdminToken({
      provider: "google",
      email: "boss@example.com",
   });
   assert.ok(adminAuth.verifyAdminToken(expiredToken));
   // Create a token already expired in the past
   const pastAuth = createAdminAuth({
      secret: "test-auth-secret",
      adminEmails: ["boss@example.com"],
      ttlMs: -1000,
      now: () => Date.now(),
   });
   const deadToken = pastAuth.issueAdminToken(info);
   assert.equal(adminAuth.verifyAdminToken(deadToken), null);
});

test("spectate relay: sends on-demand signal, relays valid frames, rejects svg/oversized, and cleans up on unwatch", (t) => {
   const { room, advance } = setupRoom();
   t.after(() => room.destroy());
   room.code = "123456";
   room.setRounds([{ game: "tapfast", durationSec: 20 }]);

   const alice = joinPlayer(room, "Alice", "sid-alice");
   room.startNext();
   advance(5000);
   room.beginPlaying();

   let nowMs = 1_000_000;
   const sessionMsgs = [];
   const watcherMsgs = [];
   const joinedRooms = new Map();
   const relay = createSpectateRelay({
      getRoom: (code) => (code === room.code ? room : null),
      sendToSession: (sid, ev, p) => sessionMsgs.push({ sid, ev, p }),
      sendToWatchers: (watchRoom, ev, p) =>
         watcherMsgs.push({ watchRoom, ev, p }),
      joinWatchRoom: (s, r) => joinedRooms.set(s.id, r),
      leaveWatchRoom: (s) => joinedRooms.delete(s.id),
      now: () => nowMs,
   });

   // Watcher 1 watches Alice -> Alice gets active=true demand
   const w1 = { id: "w1", data: { isAdmin: true } };
   const res1 = relay.watch(w1, { code: room.code, targetPlayerId: alice.id });
   assert.equal(res1.ok, true);
   assert.equal(res1.watchers, 1);
   assert.equal(joinedRooms.get("w1"), `spectate:123456:${alice.id}`);
   assert.deepEqual(sessionMsgs.at(-1), {
      sid: "sid-alice",
      ev: "spectate:demand",
      p: { active: true, watchers: 1 },
   });

   // Rejects SVG data URI (XSS prevention)
   const svgRes = relay.relayFrame({
      code: room.code,
      playerId: alice.id,
      image: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      ts: nowMs,
      sessionId: "sid-alice",
   });
   assert.equal(svgRes.ok, false);
   assert.equal(svgRes.error, "invalid_frame");

   // Relays valid JPEG frame
   const validImg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
   const okRes = relay.relayFrame({
      code: room.code,
      playerId: alice.id,
      image: validImg,
      ts: nowMs,
      sessionId: "sid-alice",
   });
   assert.equal(okRes.ok, true);
   assert.equal(watcherMsgs.length, 1);
   assert.equal(watcherMsgs[0].ev, "spectator:frame");
   assert.equal(watcherMsgs[0].p.playerId, alice.id);
   assert.equal(watcherMsgs[0].p.image, validImg);
   assert.equal(watcherMsgs[0].p.mime, "image/jpeg");

   // Roster exposes every participant (not only Top N) with stable player id
   const roster = relay.roster(room.code);
   assert.equal(roster.ok, true);
   assert.equal(roster.players.length, 1);
   assert.equal(roster.players[0].id, alice.id);
   assert.equal(roster.players[0].rank, 1);

   // An identical frame is not relayed again (saves bandwidth on static boards)
   nowMs += 2000;
   const beforeDup = watcherMsgs.length;
   const dupRes = relay.relayFrame({
      code: room.code,
      playerId: alice.id,
      image: validImg,
      ts: nowMs,
      sessionId: "sid-alice",
   });
   assert.equal(dupRes.ok, true);
   assert.equal(dupRes.unchanged, true);
   assert.equal(watcherMsgs.length, beforeDup);

   // A player still competing in this round must not be able to spy on an opponent
   const competitor = { id: "w-competitor", data: { playerId: alice.id } };
   const spyRes = relay.watch(competitor, {
      code: room.code,
      targetPlayerId: alice.id,
   });
   assert.equal(spyRes.ok, false);
   assert.equal(spyRes.error, "not_spectator");
   assert.equal(joinedRooms.has("w-competitor"), false);
   const spyRoster = relay.roster(room.code, competitor);
   assert.equal(spyRoster.ok, false);
   assert.equal(spyRoster.error, "not_spectator");

   // A normal eliminated student cannot pull live frames (classroom projector is admin-only)
   const student = { id: "w-student", data: {} };
   const studentWatch = relay.watch(student, {
      code: room.code,
      targetPlayerId: alice.id,
   });
   assert.equal(studentWatch.ok, false);
   assert.equal(studentWatch.error, "admin_only");
   assert.equal(joinedRooms.has("w-student"), false);
   // ...but they still get the full roster for the leaderboard/selection UI
   const studentRoster = relay.roster(room.code, student);
   assert.equal(studentRoster.ok, true);
   assert.equal(studentRoster.players.length, 1);

   // Watcher 2 joins immediately and receives cached frame
   const w2 = { id: "w2", data: { isAdmin: true } };
   relay.watch(w2, { code: room.code, targetPlayerId: alice.id });
   assert.equal(
      sessionMsgs.some(
         (m) =>
            m.sid === "w2" &&
            m.ev === "spectator:frame" &&
            m.p.image === validImg,
      ),
      true,
   );

   // Binary frames skip base64 overhead and are sniffed/validated by magic bytes
   nowMs += 2000;
   const jpegBytes = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
   ]);
   const binRes = relay.relayFrame({
      code: room.code,
      playerId: alice.id,
      image: jpegBytes,
      ts: nowMs,
      sessionId: "sid-alice",
   });
   assert.equal(binRes.ok, true);
   assert.equal(watcherMsgs.at(-1).p.mime, "image/jpeg");
   assert.equal(watcherMsgs.at(-1).p.image, jpegBytes);

   // Oversized or non-image binary payloads are rejected
   nowMs += 2000;
   const tooBig = relay.relayFrame({
      code: room.code,
      playerId: alice.id,
      image: Buffer.concat([jpegBytes, Buffer.alloc(81 * 1024)]),
      ts: nowMs,
      sessionId: "sid-alice",
   });
   assert.equal(tooBig.ok, false);
   assert.equal(tooBig.error, "invalid_frame");

   const notImage = relay.relayFrame({
      code: room.code,
      playerId: alice.id,
      image: Buffer.from("<svg></svg>"),
      ts: nowMs,
      sessionId: "sid-alice",
   });
   assert.equal(notImage.ok, false);
   assert.equal(notImage.error, "invalid_frame");

   // Both unwatch -> Alice receives active=false demand
   relay.unwatch(w1);
   assert.equal(relay.watcherCount(room.code, alice.id), 1);
   relay.unwatch(w2);
   assert.equal(relay.watcherCount(room.code, alice.id), 0);
   assert.deepEqual(sessionMsgs.at(-1), {
      sid: "sid-alice",
      ev: "spectate:demand",
      p: { active: false, watchers: 0 },
   });
});

test("live disabled: nobody can watch or stream and the relay ignores frames", (t) => {
   const { room, advance } = setupRoom({ spectateLive: false });
   t.after(() => room.destroy());
   room.code = "654321";
   room.setRounds([{ game: "tapfast", durationSec: 20 }]);

   const alice = joinPlayer(room, "Alice", "sid-alice");
   room.startNext();
   advance(5000);
   room.beginPlaying();

   // `me`/`meView` must explicitly deny both watching and streaming.
   const state = room.stateFor(alice);
   assert.equal(state.me.canWatchLive, false);
   assert.equal(state.me.canStreamLive, false);
   assert.equal(state.me.liveEnabled, false);

   const sessionMsgs = [];
   const watcherMsgs = [];
   const relay = createSpectateRelay({
      getRoom: (code) => (code === room.code ? room : null),
      sendToSession: (sid, ev, p) => sessionMsgs.push({ sid, ev, p }),
      sendToWatchers: (watchRoom, ev, p) =>
         watcherMsgs.push({ watchRoom, ev, p }),
      adminOnly: false,
      enabled: false,
      now: () => 1_000_000,
   });

   const admin = { id: "w-admin", data: { isAdmin: true } };
   const res = relay.watch(admin, {
      code: room.code,
      targetPlayerId: alice.id,
   });
   assert.equal(res.ok, false);
   assert.equal(res.error, "live_disabled");
   // No demand ping to the player, so their device never captures the screen.
   assert.equal(sessionMsgs.length, 0);

   const frameRes = relay.relayFrame({
      code: room.code,
      playerId: alice.id,
      image: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
      ts: 1_000_000,
      sessionId: "sid-alice",
   });
   assert.equal(frameRes.ok, true);
   assert.equal(frameRes.ignored, true);
   assert.equal(watcherMsgs.length, 0);

   // The leaderboard/roster path still works for students.
   const roster = relay.roster(room.code);
   assert.equal(roster.ok, true);
   assert.equal(roster.players.length, 1);
});

test("big room: public leaderboard is throttled, but personal me updates every tick", (t) => {
   const { room, sent, advance } = setupRoom({
      bigRoomThreshold: 2,
      bigRoomLeaderboardMs: 2000,
   });
   t.after(() => room.destroy());

   room.setRounds([{ game: "tapfast", durationSec: 60 }]);
   joinPlayer(room, "A", "s-a");
   joinPlayer(room, "B", "s-b");
   joinPlayer(room, "C", "s-c");

   room.startNext();
   advance(5000);
   room.beginPlaying(); // emits the first leaderboard immediately
   sent.length = 0;

   // 2s since the last board -> public leaderboard goes out
   advance(2000);
   room.tick();
   assert.equal(sent.filter((m) => m.ev === "leaderboard").length, 1);
   assert.equal(sent.filter((m) => m.ev === "me").length, 3);

   // Next tick (1s later): only personal `me` is sent
   sent.length = 0;
   advance(1000);
   room.tick();
   assert.equal(sent.filter((m) => m.ev === "leaderboard").length, 0);
   assert.equal(sent.filter((m) => m.ev === "me").length, 3);

   // 2s window elapsed again -> leaderboard resumes
   sent.length = 0;
   advance(1000);
   room.tick();
   assert.equal(sent.filter((m) => m.ev === "leaderboard").length, 1);
});
