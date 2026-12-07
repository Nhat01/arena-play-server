import { test } from "node:test";
import assert from "node:assert/strict";
import { Room } from "../src/room.js";
import { createAdminAuth } from "../src/auth.js";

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
