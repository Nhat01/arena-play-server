import { randomBytes, randomInt } from "node:crypto";
import { getGame } from "./games/index.js";
import { clamp } from "./games/util.js";

const fail = (error) => ({ ok: false, error });
const newKey = () => randomBytes(6).toString("hex");

// Chi gui kem toi da 100 nguoi choi trong su kien lobby. Phong co the chua
// hang nghin nguoi, neu gui tat ca cho moi socket moi lan thay doi se tao tai
// O(N^2). Danh sach day du van co the bo sung sau bang tim kiem phia server.
const LOBBY_ROSTER_LIMIT = 100;

// ---------- Helpers ----------
export function cleanName(raw, maxLen = 24) {
   return String(raw ?? "")
      .normalize("NFC")
      .replace(
         /[\u0000-\u001f\u007f<>\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,
         "",
      )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
}

function toScore(v) {
   return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e9
      ? v
      : null;
}

/**
 * Gioi han diem client gui len theo thoi gian da choi. Mot so game co the tang
 * diem rat nhanh (flood-fill, combo...) nen diem vuot nguong nhung van thoa
 * dieu kien hoan thanh thi phai duoc chap nhan, neu khong vong dau se khong
 * the ket thuc som. Khi do chi giu nguong hoan thanh nho nhat de tranh diem
 * phong dai (nhat la o che do pointsMode = "raw").
 */
function sanitizeSubmittedScore(
   game,
   config,
   payload,
   player,
   rawScore,
   elapsedMs,
) {
   const cap = game.maxScore(config, elapsedMs);
   if (rawScore <= cap) {
      return { score: rawScore, cap, capped: false, complete: false };
   }
   const info = {
      ...payload,
      roundLines: payload?.lines ?? player?.roundLines,
   };
   const completeAt = (value) =>
      typeof game.isComplete === "function" &&
      game.isComplete(value, config, info);
   if (!completeAt(rawScore)) {
      return { score: cap, cap, capped: true, complete: false };
   }
   let score = cap;
   if (!completeAt(cap) && !completeAt(0)) {
      // Dieu kien hoan thanh phu thuoc diem (vd du so manh Jigsaw): tim nguong
      // hoan thanh nho nhat. Voi game phu thuoc du lieu khac (Tetris lines),
      // completeAt la hang so nen chi can giu cap theo thoi gian.
      let lo = 0;
      let hi = rawScore;
      while (lo < hi) {
         const mid = Math.floor((lo + hi) / 2);
         if (completeAt(mid)) hi = mid;
         else lo = mid + 1;
      }
      score = lo;
   }
   return { score, cap, capped: true, complete: true };
}

export function normalizeRound(raw) {
   if (!raw || typeof raw !== "object") throw new Error("invalid_round");
   const game = getGame(raw.game);
   if (!game) throw new Error("unknown_game");
   const d = Number(raw.durationSec ?? game.defaults.durationSec);
   const durationSec = Number.isFinite(d)
      ? clamp(Math.floor(d), 5, 1800)
      : game.defaults.durationSec;
   let keep = null;
   if (raw.keep !== undefined && raw.keep !== null && raw.keep !== "") {
      keep = Number(raw.keep);
      if (!Number.isInteger(keep) || keep < 1) throw new Error("invalid_keep");
   }
   let keepPercent = null;
   if (
      raw.keepPercent !== undefined &&
      raw.keepPercent !== null &&
      raw.keepPercent !== ""
   ) {
      keepPercent = Number(raw.keepPercent);
      if (!Number.isFinite(keepPercent) || keepPercent < 1 || keepPercent > 100)
         throw new Error("invalid_keep_percent");
   }
   if (keep !== null && keepPercent !== null) throw new Error("keep_conflict");
   // rank: top N theo xep hang cuoi vong | completion: chi nguoi HOAN THANH moi duoc qua (N nguoi dau tien neu co keep)
   const passMode = raw.passMode === "completion" ? "completion" : "rank";
   if (passMode === "completion" && !game.isComplete)
      throw new Error("game_no_completion");
   const pointsMode = raw.pointsMode === "raw" ? "raw" : "rank";
   const options = game.normalizeOptions(raw.options ?? {});
   if (
      passMode === "completion" &&
      game.supportsCompletion &&
      !game.supportsCompletion(options)
   ) {
      throw new Error("game_no_completion");
   }
   return {
      game: game.id,
      durationSec,
      keep,
      keepPercent,
      passMode,
      endWhenFull: raw.endWhenFull !== false, // chế độ completion: đủ suất thì kết thúc vòng
      pointsMode,
      options,
   };
}

function defaultRounds() {
   return ["jigsaw", "pikachu", "tetris"].map((game) =>
      normalizeRound({ game }),
   );
}

// Xep hang trong 1 vong:
// 1. Nguoi da hoan thanh dung truoc (ai xong som hon xep tren)
// 2. Diem cao hon truoc
// 3. Bang diem thi tien do (%) cao hon xep tren
// 4. Van bang nhau thi ai dat diem/tien do som hon xep tren
const roundCompare = (a, b) => {
   if (!!a.completedAt !== !!b.completedAt) return a.completedAt ? -1 : 1;
   if (a.completedAt && b.completedAt && a.completedSeq !== b.completedSeq)
      return (a.completedSeq ?? 0) - (b.completedSeq ?? 0);
   const pa = Math.round((a.progress ?? 0) * 100);
   const pb = Math.round((b.progress ?? 0) * 100);
   return (
      b.roundScore - a.roundScore ||
      pb - pa ||
      (b.progress ?? 0) - (a.progress ?? 0) ||
      a.roundScoreAt - b.roundScoreAt ||
      (a.roundProgressAt ?? 0) - (b.roundProgressAt ?? 0) ||
      a.id.localeCompare(b.id)
   );
};

// Xep hang tong: nguoi con song truoc; nguoi bi loai thi loai muon hon xep truoc; roi theo tong diem; bang diem thi ai tong thoi gian it hon xep tren.
const totalCompare = (a, b) => {
   const ea = a.status === "eliminated";
   const eb = b.status === "eliminated";
   if (ea !== eb) return ea ? 1 : -1;
   if (ea && a.eliminatedAt !== b.eliminatedAt)
      return b.eliminatedAt - a.eliminatedAt;
   return (
      b.total - a.total ||
      (a.totalTimeMs ?? 0) - (b.totalTimeMs ?? 0) ||
      a.joinedAt - b.joinedAt ||
      a.id.localeCompare(b.id)
   );
};

const csvCell = (v) => {
   const s = String(v ?? "");
   // chong CSV injection khi mo bang Excel
   const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
   return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * Room: toan bo state va luat choi cua DUY NHAT 1 phong.
 * Khong phu thuoc socket.io: moi giao tiep qua `net` (xem index.js), nen test duoc ma khong can mang.
 */
export class Room {
   constructor({
      net,
      config,
      store = null,
      now = Date.now,
      code = "MAIN",
      name = "",
   }) {
      this.net = net;
      this.store = store;
      this.code = code;
      this.name = name;
      this.createdAt = now();
      this.closed = false;
      this.cfg = config;
      this.now = now;

      this.players = new Map(); // publicId -> player
      this.byToken = new Map(); // token bi mat -> publicId
      this.byName = new Map(); // ten viet thuong -> publicId
      this.byUser = new Map(); // userId (DB) -> publicId
      this.banned = new Set(); // userId bi kick, khong vao lai duoc cho den khi reset
      this.gameKey = this.newGameKey(); // dinh danh 1 luot choi, dung khi luu DB
      this.lastSnapAt = 0;
      this.snapDirty = false;

      this.rounds = defaultRounds();
      this.phase = "lobby"; // lobby | countdown | playing | result | final
      this.roundIndex = -1;
      this.current = null;
      this.lastResult = null;
      this.finalResult = null;
      this.locked = false;
      this.logs = [];

      this.timers = { start: null, end: null, early: null };
      this.tickHandle = null;
      this.lastLobbySig = "";
      this.markDirty();
   }

   newGameKey() {
      return `${this.code}-${newKey()}`;
   }

   markDirty() {
      this.dirty = true;
      this.snapDirty = true;
   }

   // ---------- Luu / khoi phuc (snapshot vao DB) ----------
   serialize() {
      const c = this.current;
      return {
         v: 1,
         code: this.code,
         name: this.name,
         maxPlayers: this.cfg.maxPlayers,
         createdAt: this.createdAt,
         gameKey: this.gameKey,
         phase: this.phase,
         roundIndex: this.roundIndex,
         rounds: this.rounds,
         locked: this.locked,
         lastResult: this.lastResult,
         finalResult: this.finalResult,
         banned: [...this.banned],
         current: c ? { ...c, participants: [...c.participants] } : null,
         players: [...this.players.values()],
      };
   }

   async saveSnapshot() {
      if (!this.store) return;
      this.snapDirty = false;
      this.lastSnapAt = this.now();
      try {
         await this.store.saveRoomSnapshot(
            this.code,
            this.serialize(),
            this.closed,
         );
      } catch (e) {
         this.snapDirty = true;
         console.error("[db] luu snapshot loi:", e.message);
      }
   }

   /** Khoi phuc sau khi server restart. Moi nguoi choi coi nhu dang mat ket noi. */
   restore(data) {
      if (!data || data.v !== 1) return false;
      this.gameKey = data.gameKey ?? this.newGameKey();
      this.name = data.name ?? this.name;
      this.createdAt = data.createdAt ?? this.createdAt;
      this.phase = data.phase;
      this.roundIndex = data.roundIndex;
      this.rounds = data.rounds;
      this.locked = !!data.locked;
      this.lastResult = data.lastResult ?? null;
      this.finalResult = data.finalResult ?? null;
      this.banned = new Set(data.banned ?? []);
      this.current = data.current
         ? { ...data.current, participants: new Set(data.current.participants) }
         : null;
      this.players.clear();
      this.byToken.clear();
      this.byName.clear();
      this.byUser.clear();
      const t = this.now();
      for (const p of data.players) {
         p.sessionId = null;
         p.connected = false;
         p.disconnectedAt = t;
         p.totalTimeMs = p.totalTimeMs ?? 0;
         p.roundProgressAt = p.roundProgressAt ?? 0;
         p.avatarUrl = p.avatarUrl ?? null;
         p.flags = p.flags ?? 0;
         p.flagsTotal = p.flagsTotal ?? p.flags ?? 0;
         p.lastFlag = p.lastFlag ?? null;
         p.lastFlagAt = p.lastFlagAt ?? 0;
         p.cheatBlocked = !!p.cheatBlocked;
         this.players.set(p.id, p);
         this.byToken.set(p.token, p.id);
         this.byName.set(p.name.toLowerCase(), p.id);
         if (p.userId != null) this.byUser.set(p.userId, p.id);
      }
      if (this.phase === "countdown" || this.phase === "playing") {
         const c = this.current;
         if (this.phase === "countdown") {
            this.timers.start = setTimeout(
               () => this.beginPlaying(),
               Math.max(0, c.startAt - t),
            );
         }
         this.timers.end = setTimeout(
            () => this.endRound("timeup"),
            Math.max(0, c.endAt + this.cfg.graceMs - t),
         );
      }
      this.log(
         `Khoi phuc phong ${this.code} tu snapshot: ${this.players.size} nguoi, phase=${this.phase}`,
      );
      this.markDirty();
      return true;
   }

   persistResults(rows, final = false) {
      if (!this.store) return;
      const fn = final
         ? this.store.saveFinalResults
         : this.store.saveRoundResults;
      Promise.resolve(fn.call(this.store, this.gameKey, rows)).catch((e) =>
         console.error("[db] luu ket qua loi:", e.message),
      );
   }

   // ---------- Vong doi ----------
   start() {
      this.tickHandle = setInterval(() => this.tick(), this.cfg.tickMs);
      this.tickHandle.unref?.();
   }

   destroy() {
      clearInterval(this.tickHandle);
      this.clearTimers();
   }

   /** Dong phong: kick moi nguoi, luu snapshot danh dau da dong. */
   async close() {
      this.closed = true;
      this.destroy();
      for (const p of this.players.values()) {
         if (p.sessionId) this.net.closeSession(p.sessionId, "room_closed");
      }
      this.net.sendToAdmins("admin:roomClosed", { code: this.code });
      this.log(`Dong phong ${this.code}`);
      await this.saveSnapshot();
   }

   clearTimers() {
      for (const k of Object.keys(this.timers)) {
         clearTimeout(this.timers[k]);
         this.timers[k] = null;
      }
   }

   log(msg) {
      this.logs.push({ t: this.now(), msg });
      if (this.logs.length > 50) this.logs.shift();
      console.log(`[room] ${msg}`);
   }

   // ---------- Nguoi choi ----------
   /**
    * Vao phong. Hai cach:
    *  - { token }: ket noi lai bang token da cap truoc do.
    *  - { identity, name? }: identity do auth.js xac thuc (Google / dang nhap nhanh).
    *    Mot tai khoan chi co 1 nguoi choi: dang nhap lai se tiep quan nguoi choi cu.
    */
   join({ token, identity, name, sessionId, isHost = false }) {
      if (token) {
         const id = this.byToken.get(String(token));
         const p = id && this.players.get(id);
         if (p) return this.attachSession(p, sessionId, identity);
      }
      if (this.closed) return fail("room_closed");
      if (!identity) return fail("auth_required");
      if (this.banned.has(identity.userId)) return fail("banned");

      const existingId = this.byUser.get(identity.userId);
      const existing = existingId && this.players.get(existingId);
      if (existing) return this.attachSession(existing, sessionId, identity);

      if (this.phase === "final") return fail("game_over");
      const clean = cleanName(name || identity.name, this.cfg.nameMaxLen);
      if (!clean) return fail("invalid_name");
      // admin (chu phong) vao choi duoc ke ca khi phong khoa hoac day
      if (this.locked && !isHost) return fail("room_locked");
      if (this.players.size >= this.cfg.maxPlayers && !isHost)
         return fail("room_full");
      const key = clean.toLowerCase();
      if (this.byName.has(key)) return fail("name_taken");

      const p = {
         id: randomBytes(4).toString("hex"),
         token: randomBytes(24).toString("hex"),
         userId: identity.userId,
         email: identity.email ?? null,
         phone: identity.phone ?? null,
         provider: identity.provider ?? null,
         avatarUrl: identity.avatarUrl ?? null,
         isHost: !!isHost,
         name: clean,
         sessionId,
         connected: true,
         disconnectedAt: null,
         status: "active", // active | eliminated
         eliminatedAt: null,
         total: 0,
         totalTimeMs: 0,
         fromRound: this.roundIndex + 1, // vao giua vong thi choi tu vong sau
         joinedAt: this.now(),
         roundScore: 0,
         roundScoreAt: 0,
         roundLines: 0,
         roundFailed: false,
         progress: 0,
         roundProgressAt: 0,
         finished: false,
         flags: 0,
         flagsTotal: 0,
         lastFlag: null,
         lastFlagAt: 0,
         cheatBlocked: false,
         lastProgressAt: 0,
         completedAt: null,
         qualified: false,
         history: [],
      };
      this.players.set(p.id, p);
      this.byToken.set(p.token, p.id);
      this.byName.set(key, p.id);
      this.byUser.set(p.userId, p.id);
      this.markDirty();
      return { ok: true, player: p, reconnect: false };
   }

   attachSession(p, sessionId, identity) {
      if (p.sessionId && p.sessionId !== sessionId)
         this.net.closeSession(p.sessionId, "replaced");
      if (identity) {
         p.email = identity.email ?? p.email ?? null;
         p.phone = identity.phone ?? p.phone ?? null;
         p.provider = identity.provider ?? p.provider ?? null;
         p.avatarUrl = identity.avatarUrl ?? p.avatarUrl ?? null;
      }
      p.sessionId = sessionId;
      p.connected = true;
      p.disconnectedAt = null;
      this.markDirty();
      return { ok: true, player: p, reconnect: true };
   }

   disconnect(id, sessionId) {
      const p = this.players.get(id);
      if (!p || p.sessionId !== sessionId) return;
      p.sessionId = null;
      p.connected = false;
      p.disconnectedAt = this.now();
      this.markDirty();
      if (this.phase === "playing") this.checkEarlyEnd();
   }

   removePlayer(p) {
      this.players.delete(p.id);
      this.byToken.delete(p.token);
      this.byName.delete(p.name.toLowerCase());
      if (this.byUser.get(p.userId) === p.id) this.byUser.delete(p.userId);
      if (this.current) this.current.participants.delete(p.id);
      this.markDirty();
   }

   // ---------- Nop diem ----------
   submitWindow(p) {
      if (this.phase !== "playing") return fail("not_playing");
      if (!this.current.participants.has(p.id) || p.status !== "active")
         return fail("not_participating");
      if (p.cheatBlocked) return fail("blocked");
      if (this.now() < this.current.startAt) return fail("too_early");
      if (this.now() > this.current.endAt + this.cfg.graceMs)
         return fail("too_late");
      return { ok: true };
   }

   /** Ghi nhan dau hieu bat thuong; qua nguong thi chan nop diem trong vong hien tai. */
   flagPlayer(p, reason, detail) {
      p.flags = (p.flags ?? 0) + 1;
      p.flagsTotal = (p.flagsTotal ?? 0) + 1;
      p.lastFlag = reason;
      p.lastFlagAt = this.now();
      const limit = this.cfg.maxFlags ?? 5;
      if (p.flags >= limit && !p.cheatBlocked) {
         p.cheatBlocked = true;
         this.log(
            `Da chan nop diem: ${p.name} (${p.flags} dau hieu bat thuong)`,
         );
      } else {
         this.log(`Nghi ngo: ${p.name} ${detail ?? reason}`);
      }
      this.markDirty();
   }

   /** Client gui tien do dinh ky: { score, progress? }. */
   progress(id, payload) {
      const p = this.players.get(id);
      if (!p) return fail("no_player");
      const w = this.submitWindow(p);
      if (!w.ok) return w;
      if (p.finished) return fail("already_finished");
      const t = this.now();
      if (t - p.lastProgressAt < this.cfg.minProgressMs)
         return { ok: true, ignored: true };
      p.lastProgressAt = t;

      const score = toScore(payload?.score);
      if (score === null) return fail("invalid_score");
      const game = getGame(this.current.game);
      const elapsed = t - this.current.startAt;
      const capped = sanitizeSubmittedScore(
         game,
         this.current.config,
         payload,
         p,
         score,
         elapsed,
      );
      if (capped.capped && !capped.complete) {
         // Diem vuot nguong nhe co the chi la do do tre mang / toc do choi that
         // (nhat la flood-fill): chi kep lai, khong flag de tranh chan oan.
         // Chi flag khi diem bat kha thi (gap doi nguong tro len).
         if (score > capped.cap * 2 + 20) {
            this.flagPlayer(
               p,
               "score_out_of_range",
               `gui diem ${score} vuot nguong (progress)`,
            );
            return fail("score_out_of_range");
         }
         this.log(
            `Tien do vuot nguong nhe, da kep: ${p.name} (${score}/${capped.cap})`,
         );
      } else if (capped.capped) {
         this.log(
            `Tien do vuot nguong nhung da hoan thanh: ${p.name} (${score}/${capped.cap} -> ${capped.score})`,
         );
      }
      const effectiveScore = capped.score;
      // Kiem tra ca du lieu phu (vd: lines cua tetris) ngay trong progress,
      // tranh gui lines ao de duoc tinh hoan thanh som.
      if (game.extraValidate) {
         const bad = game.extraValidate(
            { ...payload, score: effectiveScore },
            this.current.config,
            elapsed,
         );
         if (bad) {
            this.flagPlayer(p, bad, `gui tien do khong hop le (${bad})`);
            return fail(bad);
         }
      }
      const lines = Number(payload?.lines);
      if (
         Number.isInteger(lines) &&
         lines >= 0 &&
         lines > (p.roundLines ?? 0)
      ) {
         p.roundLines = lines;
      }
      if (effectiveScore > p.roundScore) {
         p.roundScore = effectiveScore;
         p.roundScoreAt = t;
         this.afterScore(p, t);
      } else if (lines > 0) {
         this.afterScore(p, t);
      }
      const pr = Number(payload?.progress);
      if (Number.isFinite(pr)) {
         const clamped = clamp(pr, 0, 1);
         if (clamped !== (p.progress ?? 0)) p.roundProgressAt = t;
         p.progress = clamped;
      }
      this.markDirty();
      return { ok: true };
   }

   /** Client bao da xong (hoan thanh / game over / het gio): { score, ...tuy game }. Chi nhan 1 lan. */
   finish(id, payload) {
      const p = this.players.get(id);
      if (!p) return fail("no_player");
      const w = this.submitWindow(p);
      if (!w.ok) return w;
      if (p.finished) return fail("already_finished");

      const t = this.now();
      const elapsed = t - this.current.startAt;
      const rawScore = toScore(payload?.score);
      if (rawScore === null) return fail("invalid_score");
      const game = getGame(this.current.game);

      // maxScore chi de chan diem bat kha thi. Mot so game co the tang diem rat
      // nhanh (vd Minesweeper flood-fill, combo...) nen khong duoc tu choi viec
      // nop bai hop le, neu khong vong dau se khong the ket thuc som.
      const capped = sanitizeSubmittedScore(
         game,
         this.current.config,
         payload,
         p,
         rawScore,
         elapsed,
      );
      const score = capped.score;
      if (capped.capped && !capped.complete) {
         this.log(
            `Diem nop vuot nguong, da kep: ${p.name} (${rawScore}/${capped.cap})`,
         );
      } else if (capped.capped) {
         this.log(
            `Diem nop vuot nguong nhung da hoan thanh: ${p.name} (${rawScore}/${capped.cap} -> ${score})`,
         );
      }

      let bad = null;
      if (game.extraValidate)
         bad = game.extraValidate(
            { ...payload, score },
            this.current.config,
            elapsed,
         );
      if (bad) {
         this.flagPlayer(p, bad, `gui ket qua khong hop le (${bad})`);
         return fail(bad);
      }
      if (payload?.failed === true) {
         p.roundScore = 0;
         p.roundFailed = true;
         p.completedAt = null;
         p.qualified = false;
         p.finished = true;
         p.finishedAt = t;
         this.markDirty();
         this.checkEarlyEnd();
         return { ok: true, score: 0, failed: true };
      }
      const lines = Number(payload?.lines);
      if (
         Number.isInteger(lines) &&
         lines >= 0 &&
         lines > (p.roundLines ?? 0)
      ) {
         p.roundLines = lines;
      }
      if (score > p.roundScore) {
         p.roundScore = score;
         p.roundScoreAt = t;
      }
      this.afterScore(p, t);
      p.finished = true;
      p.finishedAt = t;
      if (p.completedAt) p.progress = 1;
      this.markDirty();
      this.checkEarlyEnd();
      return { ok: true, score: p.roundScore };
   }

   checkEarlyEnd() {
      if (this.phase !== "playing" || this.timers.early) return;
      let connected = 0;
      let pending = 0;
      for (const id of this.current.participants) {
         const p = this.players.get(id);
         if (!p || !p.connected) continue;
         connected++;
         if (!p.finished) pending++;
      }
      if (connected > 0 && pending === 0) this.scheduleEarlyEnd("all_finished");
   }

   scheduleEarlyEnd(reason, delayMs = 1000) {
      if (this.phase !== "playing" || this.timers.early) return;
      this.timers.early = setTimeout(() => this.endRound(reason), delayMs);
   }

   /** Goi sau khi diem cua nguoi choi tang: ghi nhan hoan thanh va giu suat qua vong (che do completion). */
   afterScore(p, t) {
      const cur = this.current;
      if (p.completedAt) return;
      const game = getGame(cur.game);
      if (!game.isComplete || !game.isComplete(p.roundScore, cur.config, p))
         return;
      p.completedAt = t;
      p.completedSeq = ++cur.completedCount; // thu tu hoan thanh (khong phu thuoc do phan giai ms)
      if (
         cur.passMode === "completion" &&
         (cur.quota == null || cur.qualifiedCount < cur.quota)
      ) {
         p.qualified = true;
         cur.qualifiedCount++;
         this.log(
            `${p.name} hoan thanh, giu suat qua vong (${cur.qualifiedCount}/${cur.quota ?? "∞"})`,
         );
         if (
            cur.quota != null &&
            cur.qualifiedCount >= cur.quota &&
            cur.endWhenFull
         ) {
            this.scheduleEarlyEnd("quota_full");
         }
      }
      this.markDirty();
   }

   // ---------- Dieu khien cua admin ----------
   setLocked(locked) {
      this.locked = !!locked;
      this.log(this.locked ? "Admin khoa phong" : "Admin mo phong");
      this.markDirty();
      return { ok: true };
   }

   /** Thay danh sach vong tu vong chua choi tro di. */
   setRounds(list) {
      if (this.phase !== "lobby" && this.phase !== "result")
         return fail("bad_phase");
      if (!Array.isArray(list) || list.length < 1 || list.length > 30)
         return fail("invalid_rounds");
      let normalized;
      try {
         normalized = list.map(normalizeRound);
      } catch (e) {
         return fail(e.message);
      }
      this.rounds = [
         ...this.rounds.slice(0, this.roundIndex + 1),
         ...normalized,
      ];
      this.log(`Admin dat ${normalized.length} vong tiep theo`);
      this.saveSnapshot();
      // Dong bo ngay danh sach vong moi cho nguoi choi (lobby/result).
      // Neu chi markDirty thi lobby chi gui roster khi doi nguoi, nen plan moi
      // se khong hien tren man hinh nguoi choi.
      this.broadcastSync();
      return { ok: true };
   }

   startNext(opts = {}) {
      if (this.phase !== "lobby" && this.phase !== "result")
         return fail("bad_phase");
      const next = this.roundIndex + 1;
      if (next >= this.rounds.length) return this.goFinal();

      const def = this.rounds[next];
      const game = getGame(def.game);
      const participants = [...this.players.values()].filter(
         (p) => p.status === "active" && p.fromRound <= next,
      );
      if (!participants.length) return fail("no_participants");

      const cdSec = clamp(
         Number(opts.countdownSec) || this.cfg.countdownSec,
         1,
         60,
      );
      const t = this.now();
      const startAt = t + cdSec * 1000;
      const endAt = startAt + def.durationSec * 1000;

      this.roundIndex = next;
      this.current = {
         index: next,
         game: def.game,
         label: game.label,
         durationSec: def.durationSec,
         pointsMode: def.pointsMode,
         passMode: def.passMode,
         endWhenFull: def.endWhenFull,
         quota:
            def.keep ??
            (def.keepPercent
               ? Math.max(
                    1,
                    Math.ceil((participants.length * def.keepPercent) / 100),
                 )
               : null),
         qualifiedCount: 0,
         completedCount: 0,
         config: game.buildConfig(def.options, randomInt(1, 2 ** 31)),
         startAt,
         endAt,
         participants: new Set(participants.map((p) => p.id)),
      };
      for (const p of this.players.values()) {
         p.roundScore = 0;
         p.roundScoreAt = 0;
         p.roundLines = 0;
         p.roundFailed = false;
         p.progress = 0;
         p.roundProgressAt = 0;
         p.finished = false;
         p.flags = 0;
         p.lastFlag = null;
         p.lastFlagAt = 0;
         p.cheatBlocked = false;
         p.lastProgressAt = 0;
         p.completedAt = null;
         p.completedSeq = null;
         p.qualified = false;
      }
      this.phase = "countdown";
      this.clearTimers();
      this.timers.start = setTimeout(() => this.beginPlaying(), cdSec * 1000);
      this.timers.end = setTimeout(
         () => this.endRound("timeup"),
         cdSec * 1000 + def.durationSec * 1000 + this.cfg.graceMs,
      );
      this.log(
         `Vong ${next + 1}/${this.rounds.length}: ${game.label}, ${participants.length} nguoi choi`,
      );
      this.net.sendToPlayers("phase", this.phasePayload());
      this.markDirty();
      this.saveSnapshot();
      return { ok: true };
   }

   cancelCountdown() {
      if (this.phase !== "countdown") return fail("bad_phase");
      this.clearTimers();
      this.roundIndex--;
      this.current = null;
      for (const p of this.players.values()) {
         if (p.fromRound > this.roundIndex + 1)
            p.fromRound = this.roundIndex + 1;
      }
      this.phase = this.roundIndex < 0 ? "lobby" : "result";
      this.log("Admin huy dem nguoc");
      this.broadcastSync();
      return { ok: true };
   }

   beginPlaying() {
      if (this.phase !== "countdown") return;
      this.phase = "playing";
      this.net.sendToPlayers("phase", this.phasePayload());
      this.tick();
   }

   endRound(reason = "admin") {
      if (this.phase !== "playing") return fail("bad_phase");
      this.clearTimers();
      const cur = this.current;
      const parts = [...cur.participants]
         .map((id) => this.players.get(id))
         .filter(Boolean);
      parts.sort(roundCompare);
      const n = parts.length;

      const endedAt = this.now();
      let eliminated = 0;
      parts.forEach((p, i) => {
         const rank = i + 1;
         let points = 0;
         if (p.roundScore > 0) {
            points =
               cur.pointsMode === "raw"
                  ? p.roundScore
                  : Math.round((100 * (n - rank + 1)) / n);
         }
         p.total += points;
         const doneAt = p.completedAt ?? p.finishedAt;
         const timeMs =
            doneAt != null
               ? Math.max(0, doneAt - cur.startAt)
               : Math.max(
                    0,
                    Math.min(cur.endAt - cur.startAt, endedAt - cur.startAt),
                 );
         p.totalTimeMs = (p.totalTimeMs ?? 0) + timeMs;

         const limited = cur.quota != null || cur.passMode === "completion";
         let passed = !p.roundFailed;
         if (passed && limited) {
            const inQuota = cur.quota == null || rank <= cur.quota;
            passed =
               cur.passMode === "completion"
                  ? !!p.completedAt && inQuota
                  : inQuota;
         }
         const out = !passed;
         if (out) {
            p.status = "eliminated";
            p.eliminatedAt = cur.index;
            eliminated++;
         }
         p.history.push({
            round: cur.index,
            game: cur.game,
            rank,
            score: p.roundScore,
            points,
            timeMs,
            completed: !!p.completedAt,
            passed,
            eliminated: out,
         });
      });
      this.phase = "result";

      this.persistResults(
         parts.map((p) => {
            const h = p.history[p.history.length - 1];
            return {
               round: cur.index,
               game: cur.game,
               userId: p.userId,
               name: p.name,
               rank: h.rank,
               score: h.score,
               points: h.points,
               eliminated: h.eliminated,
            };
         }),
      );
      this.lastResult = {
         phase: "result",
         roundIndex: cur.index,
         totalRounds: this.rounds.length,
         game: cur.game,
         label: cur.label,
         reason,
         participants: n,
         quota: cur.quota,
         passMode: cur.passMode,
         eliminated,
         stats: this.roundStats(parts),
         top: parts.slice(0, this.cfg.topN).map((p, i) => {
            const h = p.history[p.history.length - 1];
            return {
               rank: i + 1,
               name: p.name,
               avatarUrl: p.avatarUrl ?? null,
               score: p.roundScore,
               points: h.points,
               timeMs: h.timeMs,
               totalTimeMs: p.totalTimeMs,
               completed: h.completed,
            };
         }),
         totalTop: this.totalTop(),
      };
      this.log(
         `Ket thuc vong ${cur.index + 1} (${reason}), loai ${eliminated} nguoi`,
      );
      this.saveSnapshot();
      for (const p of this.players.values()) {
         if (p.sessionId)
            this.net.sendToSession(
               p.sessionId,
               "round:result",
               this.resultFor(p),
            );
      }
      this.markDirty();
      return { ok: true };
   }

   goFinal() {
      if (this.phase !== "result") return fail("bad_phase");
      this.phase = "final";
      this.finalResult = {
         phase: "final",
         count: this.players.size,
         stats: {
            totalPlayers: this.players.size,
            survivors: [...this.players.values()].filter(
               (p) => p.status === "active",
            ).length,
            eliminated: [...this.players.values()].filter(
               (p) => p.status === "eliminated",
            ).length,
         },
         top: this.totalTop(),
      };
      this.persistResults(
         this.totalRanked().map((p, i) => ({
            userId: p.userId,
            name: p.name,
            rank: i + 1,
            total: p.total,
            status: p.status,
         })),
         true,
      );
      this.log("Ket thuc game");
      this.saveSnapshot();
      for (const p of this.players.values()) {
         if (p.sessionId)
            this.net.sendToSession(p.sessionId, "final", this.finalFor(p));
      }
      this.markDirty();
      return { ok: true };
   }

   reset({ kickAll = false } = {}) {
      this.clearTimers();
      this.phase = "lobby";
      this.roundIndex = -1;
      this.current = null;
      this.lastResult = null;
      this.finalResult = null;
      this.lastLobbySig = "";
      this.gameKey = this.newGameKey();
      this.banned.clear();
      if (kickAll) {
         for (const p of [...this.players.values()]) {
            if (p.sessionId) this.net.closeSession(p.sessionId, "reset");
            this.removePlayer(p);
         }
      } else {
         for (const p of this.players.values()) {
            Object.assign(p, {
               status: "active",
               eliminatedAt: null,
               total: 0,
               totalTimeMs: 0,
               fromRound: 0,
               roundScore: 0,
               roundScoreAt: 0,
               roundLines: 0,
               roundFailed: false,
               progress: 0,
               roundProgressAt: 0,
               finished: false,
               flags: 0,
               flagsTotal: 0,
               lastFlag: null,
               lastFlagAt: 0,
               cheatBlocked: false,
               history: [],
            });
         }
      }
      this.log(kickAll ? "Admin reset va kick toan bo" : "Admin reset phong");
      this.saveSnapshot();
      this.broadcastSync();
      return { ok: true };
   }

   kick(id) {
      const p = this.players.get(id);
      if (!p) return fail("no_player");
      if (p.sessionId) {
         this.net.sendToSession(p.sessionId, "kicked", {});
         this.net.closeSession(p.sessionId, "kicked");
      }
      this.banned.add(p.userId);
      this.removePlayer(p);
      this.log(`Admin kick ${p.name}`);
      if (this.phase === "playing") this.checkEarlyEnd();
      return { ok: true };
   }

   revive(id) {
      const p = this.players.get(id);
      if (!p) return fail("no_player");
      p.status = "active";
      p.eliminatedAt = null;
      p.fromRound = Math.min(p.fromRound, this.roundIndex + 1);
      this.log(`Admin hoi sinh ${p.name}`);
      if (p.sessionId) {
         this.net.sendToSession(p.sessionId, "state:sync", this.stateFor(p));
      }
      this.markDirty();
      return { ok: true };
   }

   // ---------- Tick: broadcast dinh ky ----------
   tick() {
      if (this.phase === "playing") {
         this.emitLeaderboard();
      } else if (this.phase === "lobby") {
         const roster = this.lobbyRoster();
         const sig = `${this.players.size}|${roster
            .map(
               (p) =>
                  `${p.id}:${p.connected ? 1 : 0}:${p.isHost ? 1 : 0}:${p.name}:${p.avatarUrl ?? ""}`,
            )
            .join("|")}`;
         if (sig !== this.lastLobbySig) {
            this.lastLobbySig = sig;
            this.net.sendToPlayers("lobby", {
               count: this.players.size,
               players: roster,
            });
         }
         const t = this.now();
         for (const p of [...this.players.values()]) {
            if (!p.connected && t - p.disconnectedAt > this.cfg.lobbyPruneMs)
               this.removePlayer(p);
         }
      }
      if (
         this.store &&
         this.snapDirty &&
         this.now() - this.lastSnapAt >= this.cfg.snapshotMs
      )
         this.saveSnapshot();
      if (this.net.hasAdmins() && (this.dirty || this.phase === "playing"))
         this.pushAdmin();
   }

   pushAdmin() {
      this.dirty = false;
      this.net.sendToAdmins("admin:state", this.adminSnapshot());
   }

   emitLeaderboard() {
      const ranked = this.rankedParticipants();
      const now = this.now();
      // Phong dong: bang xep hang cong khai gui thua (mac dinh 2s/lan) nhung
      // so lieu ca nhan (`me`) van cap nhat moi tick de diem/tien do muot.
      const threshold = this.cfg.bigRoomThreshold ?? 40;
      const interval =
         ranked.length > threshold
            ? (this.cfg.bigRoomLeaderboardMs ?? 2000)
            : 0;
      const roundIndex = this.current?.index ?? null;
      if (
         !interval ||
         this.lastBoardRound !== roundIndex ||
         now - (this.lastBoardAt ?? 0) >= interval
      ) {
         this.lastBoardAt = now;
         this.lastBoardRound = roundIndex;
         this.net.sendToPlayers("leaderboard", this.roundLeaderboard(ranked));
      }
      ranked.forEach((p, i) => {
         if (!p.sessionId) return;
         const doneAt = p.completedAt ?? p.finishedAt;
         this.net.sendToSession(p.sessionId, "me", {
            rank: i + 1,
            score: p.roundScore,
            progress: Math.round((p.progress ?? 0) * 100),
            finished: p.finished,
            total: p.total,
            totalTimeMs: p.totalTimeMs ?? 0,
            timeMs:
               doneAt != null && this.current
                  ? Math.max(0, doneAt - this.current.startAt)
                  : null,
            count: ranked.length,
            status: this.playerRoundStatus(p),
            quota: this.current.quota,
            inQuota:
               this.current.quota != null && this.current.passMode === "rank"
                  ? i + 1 <= this.current.quota
                  : null,
            canWatchLive: this.canWatchLive(p),
            canStreamLive: this.canStreamLive(p),
         });
      });
   }

   /** Admin duoc xem man hinh truc tiep; hoc sinh bi loai khong (mac dinh). */
   canWatchLive(p) {
      if (this.cfg.spectateLive === false) return false;
      if (this.cfg.spectateAdminOnly === false) return true;
      if (!p?.sessionId) return false;
      return !!this.net.isAdminSession?.(p.sessionId) || !!p.isHost;
   }

   /** Chi thiet bi admin gui hinh len may chieu (ke ca khi mo cho ca lop xem). */
   canStreamLive(p) {
      if (this.cfg.spectateLive === false) return false;
      if (!p?.sessionId) return false;
      return !!this.net.isAdminSession?.(p.sessionId) || !!p.isHost;
   }

   // ---------- Thong ke ----------
   /** Trang thai cua 1 nguoi choi trong vong hien tai / vua ket thuc. */
   playerRoundStatus(p) {
      if (this.phase === "lobby") return "waiting";
      const cur = this.current;
      if (!cur || !cur.participants.has(p.id))
         return p.status === "eliminated" ? "eliminated_earlier" : "spectating";
      if (this.phase === "result" || this.phase === "final") {
         const h = p.history.find((x) => x.round === cur.index);
         return h ? (h.passed ? "passed" : "eliminated") : "spectating";
      }
      if (p.qualified) return "qualified";
      if (p.finished) return "finished";
      if (!p.connected) return "disconnected";
      return "playing";
   }

   /**
    * So lieu cho vong hien tai. Cac nhom playing/finished/qualified/disconnected (dang thi) va
    * passed/eliminated (sau vong) loai tru nhau; `completed` la so nguoi da hoan thanh bai.
    */
   roundStats(ranked = this.rankedParticipants()) {
      const cur = this.current;
      if (!cur) return null;
      const by = {
         playing: 0,
         finished: 0,
         qualified: 0,
         disconnected: 0,
         passed: 0,
         eliminated: 0,
         spectating: 0,
      };
      let completed = 0;
      for (const p of ranked) {
         by[this.playerRoundStatus(p)]++;
         if (p.completedAt) completed++;
      }
      const all = [...this.players.values()];
      return {
         participants: ranked.length,
         ...by,
         completed,
         quota: cur.quota,
         passMode: cur.passMode,
         slotsLeft:
            cur.passMode === "completion" && cur.quota != null
               ? Math.max(0, cur.quota - cur.qualifiedCount)
               : null,
         outsideQuota:
            cur.passMode === "rank" && cur.quota != null
               ? Math.max(0, ranked.length - cur.quota)
               : null,
         activeTotal: all.filter((p) => p.status === "active").length,
         eliminatedTotal: all.filter((p) => p.status === "eliminated").length,
      };
   }

   // ---------- Xay dung payload ----------
   rankedParticipants() {
      if (!this.current) return [];
      return [...this.current.participants]
         .map((id) => this.players.get(id))
         .filter(Boolean)
         .sort(roundCompare);
   }

   roundLeaderboard(ranked = this.rankedParticipants()) {
      return {
         kind: "round",
         serverNow: this.now(),
         count: ranked.length,
         finishedCount: ranked.filter((p) => p.finished).length,
         stats: this.roundStats(ranked),
         top: this.roundRoster(ranked).slice(0, this.cfg.topN),
      };
   }

   /** Toan bo thi sinh cua vong (id, hang, diem, tien do...) cho khan gia chon. */
   roundRoster(ranked = this.rankedParticipants()) {
      const startAt = this.current?.startAt ?? 0;
      return ranked.map((p, i) => {
         const doneAt = p.completedAt ?? p.finishedAt;
         return {
            id: p.id,
            rank: i + 1,
            name: p.name,
            score: p.roundScore,
            progress: Math.round((p.progress ?? 0) * 100),
            finished: p.finished,
            timeMs: doneAt != null ? Math.max(0, doneAt - startAt) : null,
            status: this.playerRoundStatus(p),
         };
      });
   }

   totalRanked() {
      return [...this.players.values()].sort(totalCompare);
   }

   totalTop() {
      return this.totalRanked()
         .slice(0, this.cfg.topN)
         .map((p, i) => ({
            rank: i + 1,
            name: p.name,
            avatarUrl: p.avatarUrl ?? null,
            total: p.total,
            totalTimeMs: p.totalTimeMs ?? 0,
            status: p.status,
         }));
   }

   publicRound() {
      if (
         !this.current ||
         (this.phase !== "countdown" && this.phase !== "playing")
      )
         return null;
      const c = this.current;
      return {
         index: c.index,
         game: c.game,
         label: c.label,
         durationSec: c.durationSec,
         quota: c.quota,
         passMode: c.passMode,
         startAt: c.startAt,
         endAt: c.endAt,
         participants: c.participants.size,
         config: c.config,
      };
   }

   phasePayload() {
      return {
         serverNow: this.now(),
         phase: this.phase,
         roundIndex: this.roundIndex,
         totalRounds: this.rounds.length,
         round: this.publicRound(),
      };
   }

   meView(p) {
      const participating =
         !!this.current &&
         (this.phase === "countdown" || this.phase === "playing") &&
         this.current.participants.has(p.id);
      let rank = null;
      if (this.phase === "playing" && participating) {
         rank = this.rankedParticipants().findIndex((x) => x.id === p.id) + 1;
      } else if (this.phase !== "lobby") {
         rank = this.totalRanked().findIndex((x) => x.id === p.id) + 1;
      }
      return {
         playerId: p.id,
         name: p.name,
         avatarUrl: p.avatarUrl ?? null,
         connected: !!p.connected,
         status: p.status,
         total: p.total,
         totalTimeMs: p.totalTimeMs ?? 0,
         roundScore: p.roundScore,
         progress: Math.round((p.progress ?? 0) * 100),
         finished: p.finished,
         participating,
         roundStatus: this.playerRoundStatus(p),
         rank,
         canWatchLive: this.canWatchLive(p),
         canStreamLive: this.canStreamLive(p),
         liveEnabled: this.cfg.spectateLive !== false,
      };
   }

   resultFor(p) {
      const last = p.history[p.history.length - 1];
      const mine =
         last && last.round === this.lastResult.roundIndex ? last : null;
      return {
         ...this.lastResult,
         serverNow: this.now(),
         me: {
            ...(mine ?? {}),
            participated: !!mine,
            total: p.total,
            totalTimeMs: p.totalTimeMs ?? 0,
            totalRank: this.totalRanked().findIndex((x) => x.id === p.id) + 1,
            status: p.status,
         },
      };
   }

   finalFor(p) {
      return {
         ...this.finalResult,
         serverNow: this.now(),
         me: {
            total: p.total,
            totalTimeMs: p.totalTimeMs ?? 0,
            totalRank: this.totalRanked().findIndex((x) => x.id === p.id) + 1,
            status: p.status,
         },
      };
   }

   /** Toan bo state cho 1 nguoi choi (dung khi vao phong / ket noi lai). */
   stateFor(p) {
      const s = {
         ...this.phasePayload(),
         plan: this.rounds.map((r) => ({
            game: r.game,
            label: getGame(r.game).label,
            durationSec: r.durationSec,
            keep: r.keep,
            keepPercent: r.keepPercent,
            passMode: r.passMode,
         })),
         room: {
            code: this.code,
            name: this.name,
            maxPlayers: this.cfg.maxPlayers,
            rankingRule: "Tổng điểm toàn giải",
         },
         players: this.phase === "lobby" ? this.lobbyRoster() : undefined,
         me: this.meView(p),
         playersCount: this.players.size,
         locked: this.locked,
      };
      if (this.phase === "playing") s.leaderboard = this.roundLeaderboard();
      if (this.phase === "result" && this.lastResult)
         s.result = this.resultFor(p);
      if (this.phase === "final" && this.finalResult)
         s.final = this.finalFor(p);
      return s;
   }

   broadcastSync() {
      for (const p of this.players.values()) {
         if (p.sessionId)
            this.net.sendToSession(p.sessionId, "state:sync", this.stateFor(p));
      }
      this.markDirty();
   }

   adminSnapshot() {
      const list = [...this.players.values()];
      return {
         serverNow: this.now(),
         code: this.code,
         name: this.name,
         phase: this.phase,
         roundIndex: this.roundIndex,
         locked: this.locked,
         rounds: this.rounds.map((r) => ({
            ...r,
            label: getGame(r.game).label,
         })),
         current: this.publicRound(),
         stats: this.current ? this.roundStats() : null,
         counts: {
            total: list.length,
            connected: list.filter((p) => p.connected).length,
            active: list.filter((p) => p.status === "active").length,
            eliminated: list.filter((p) => p.status === "eliminated").length,
            finished: list.filter((p) => p.finished).length,
            suspicious: list.filter((p) => (p.flags ?? 0) > 0 || p.cheatBlocked)
               .length,
            blocked: list.filter((p) => p.cheatBlocked).length,
         },
         players: list.map((p) => ({
            id: p.id,
            name: p.name,
            avatarUrl: p.avatarUrl ?? null,
            connected: p.connected,
            status: p.status,
            total: p.total,
            totalTimeMs: p.totalTimeMs ?? 0,
            roundScore: p.roundScore,
            progress: p.progress,
            finished: p.finished,
            flags: p.flags,
            flagsTotal: p.flagsTotal ?? 0,
            lastFlag: p.lastFlag ?? null,
            cheatBlocked: !!p.cheatBlocked,
            isHost: !!p.isHost,
            completed: !!p.completedAt,
            qualified: p.qualified,
            roundStatus: this.playerRoundStatus(p),
         })),
         logs: this.logs.slice(-30),
      };
   }

   /** Xuat CSV de luu ket qua (state nam trong RAM nen nen xuat sau moi giai). */
   exportCsv() {
      const rounds = this.rounds.slice(0, this.roundIndex + 1);
      const header = [
         "rank",
         "id",
         "name",
         "email",
         "phone",
         "provider",
         "status",
         "total",
      ];
      rounds.forEach((_, i) =>
         header.push(
            `r${i + 1}_score`,
            `r${i + 1}_rank`,
            `r${i + 1}_points`,
            `r${i + 1}_time_ms`,
         ),
      );
      header.push("total_time_ms");
      const lines = [header.join(",")];
      this.totalRanked().forEach((p, i) => {
         const row = [
            i + 1,
            p.id,
            p.name,
            p.email,
            p.phone,
            p.provider,
            p.status,
            p.total,
         ];
         rounds.forEach((_, r) => {
            const h = p.history.find((x) => x.round === r);
            row.push(
               h?.score ?? "",
               h?.rank ?? "",
               h?.points ?? "",
               h?.timeMs ?? "",
            );
         });
         row.push(p.totalTimeMs ?? 0);
         lines.push(row.map(csvCell).join(","));
      });
      return lines.join("\n");
   }

   lobbyRoster(limit = LOBBY_ROSTER_LIMIT) {
      const list = [];
      for (const p of this.players.values()) {
         list.push({
            id: p.id,
            name: p.name,
            avatarUrl: p.avatarUrl ?? null,
            connected: !!p.connected,
            isHost: !!p.isHost,
         });
         if (list.length >= limit) break;
      }
      return list;
   }
}
