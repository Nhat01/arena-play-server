import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { Server } from "socket.io";
import { config } from "./config.js";
import { RoomManager, normalizeCode } from "./rooms.js";
import { listGames } from "./games/index.js";
import { createStore } from "./db/index.js";
import { createAdminAuth, createAuth, createGoogleVerifier } from "./auth.js";
import { createSpectateRelay } from "./spectate.js";

// ---------- HTTP (chi de health check) ----------
let manager; // khoi tao ben duoi, http handler chi chay sau khi listen
const httpServer = createServer((req, res) => {
   const url = (req.url || "/").split("?")[0];
   res.setHeader("access-control-allow-origin", "*");
   if (url === "/health") {
      const rooms = manager?.list() ?? [];
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
         JSON.stringify({
            ok: true,
            rooms: rooms.length,
            players: rooms.reduce((n, r) => n + r.players, 0),
            uptime: Math.round(process.uptime()),
         }),
      );
      return;
   }
   res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
   res.end("Game realtime server dang chay.\n");
});

// ---------- Socket.IO ----------
const io = new Server(httpServer, {
   transports: ["websocket"], // tranh loi sticky session, tiet kiem tai nguyen
   cors: {
      origin: config.clientOrigins.includes("*") ? "*" : config.clientOrigins,
   },
   maxHttpBufferSize: 128 * 1024, // payload hop le chi vai KB; chan goi tin qua lon
   perMessageDeflate: false,
   pingInterval: 25000,
   pingTimeout: 30000,
});

let spectate = null; // khoi tao sau khi co manager, nhung closeSession can dung

/** Moi phong co kenh rieng: players:<MA> va admins:<MA>. */
const makeNet = (code) => ({
   sendToSession: (sid, ev, payload) => io.to(sid).emit(ev, payload),
   sendToPlayers: (ev, payload) => io.to(`players:${code}`).emit(ev, payload),
   sendToAdmins: (ev, payload) => io.to(`admins:${code}`).emit(ev, payload),
   closeSession: (sid, reason) => {
      const s = io.sockets.sockets.get(sid);
      if (!s) return;
      const code = s.data.roomCode;
      // Chi tach khoi phong, KHONG ngat ket noi socket. Neu goi
      // s.disconnect(true) thi client socket.io se khong tu ket noi lai
      // (server chu dong ngat), nen nguoi bi kick/reset bi day ve lobby
      // nhung hien "mat ket noi" va khong the dang nhap/vào phòng khác.
      if (code) s.leave(`players:${code}`);
      spectate?.unwatch(s);
      s.data.roomCode = null;
      s.data.playerId = null;
      s.emit("session:closed", { reason });
   },
   hasAdmins: () =>
      (io.sockets.adapter.rooms.get(`admins:${code}`)?.size ?? 0) > 0,
   // Cho biet socket cua mot nguoi choi co dang la admin hay khong (de cap quyen xem live).
   isAdminSession: (sid) =>
      !!io.sockets.sockets.get(sid)?.data?.isAdmin,
});

// ---------- DB, dang nhap, phong ----------
const store = await createStore(config);
const verifyGoogle = config.googleClientId
   ? await createGoogleVerifier(config.googleClientId)
   : null;
const auth = createAuth({ store, config, verifyGoogle });
manager = new RoomManager({
   config,
   store,
   makeNet,
   onChange: () => io.to("admins").emit("admin:rooms", manager.list()),
});
await manager.init();

spectate = createSpectateRelay({
   getRoom: (code) => manager.get(code),
   sendToSession: (sid, ev, payload) => io.to(sid).emit(ev, payload),
   sendToWatchers: (watchRoom, ev, payload) =>
      io.to(watchRoom).emit(ev, payload),
   joinWatchRoom: (s, watchRoom) => s.join(watchRoom),
   leaveWatchRoom: (s, watchRoom) => s.leave(watchRoom),
   adminOnly: config.spectateAdminOnly,
   enabled: config.spectateLive,
});

// ---------- Tien ich ----------
const sha = (s) => createHash("sha256").update(String(s)).digest();
const adminHash = sha(config.adminSecret);
const checkSecret = (s) =>
   typeof s === "string" && timingSafeEqual(sha(s), adminHash);

const { resolveGoogleAdmin, issueAdminToken, verifyAdminToken } =
   createAdminAuth({
      secret: config.authSecret || config.adminSecret,
      adminEmails: config.adminEmails,
      verifyGoogle,
   });

// ---------- Chong do ma phong / brute force mat khau admin theo IP ----------
const abuseByIp = new Map(); // ip -> { badCodes, adminFails, resetAt }

function clientIp(socket) {
   const forwarded = socket.handshake.headers?.["x-forwarded-for"];
   if (typeof forwarded === "string" && forwarded.trim())
      return forwarded.split(",")[0].trim();
   return socket.handshake.address || "unknown";
}

function abuseEntry(socket) {
   const ip = clientIp(socket);
   const t = Date.now();
   let e = abuseByIp.get(ip);
   if (!e || t >= e.resetAt) {
      e = { badCodes: 0, adminFails: 0, resetAt: t + config.abuseWindowMs };
      abuseByIp.set(ip, e);
   }
   return e;
}

function noteBadCode(socket) {
   const e = abuseEntry(socket);
   e.badCodes++;
   socket.data.badCodes = (socket.data.badCodes ?? 0) + 1;
   if (socket.data.badCodes >= 10 || e.badCodes >= config.badCodeLimitPerIp) {
      socket.disconnect(true);
      return true;
   }
   return false;
}

function noteAdminFail(socket) {
   const e = abuseEntry(socket);
   e.adminFails++;
   socket.data.failedLogins = (socket.data.failedLogins ?? 0) + 1;
   if (
      socket.data.failedLogins >= 5 ||
      e.adminFails >= config.adminLoginLimitPerIp
   ) {
      socket.disconnect(true);
      return true;
   }
   return false;
}

// Don dep IP het han de Map khong tang vo han.
setInterval(() => {
   const t = Date.now();
   for (const [ip, e] of abuseByIp) if (t >= e.resetAt) abuseByIp.delete(ip);
}, config.abuseWindowMs).unref?.();

// Gioi han tan suat su kien moi socket: toi da ~10 su kien/giay, cho burst 30
function takeToken(socket) {
   const t = Date.now();
   const b = (socket.data.bucket ??= { tokens: 30, at: t });
   b.tokens = Math.min(30, b.tokens + ((t - b.at) / 1000) * 10);
   b.at = t;
   if (b.tokens < 1) return false;
   b.tokens -= 1;
   return true;
}

function handle(socket, event, fn, { admin = false } = {}) {
   socket.on(event, (...args) => {
      const cb =
         typeof args[args.length - 1] === "function" ? args.pop() : () => {};
      if (!takeToken(socket)) return cb({ ok: false, error: "rate_limited" });
      if (admin && !socket.data.isAdmin)
         return cb({ ok: false, error: "unauthorized" });
      Promise.resolve()
         .then(() => fn(args[0], socket))
         .then((res) => {
            cb(res ?? { ok: true });
            if (admin) manager.get(socket.data.adminCode)?.pushAdmin();
         })
         .catch((err) => {
            console.error(`[error] ${event}:`, err);
            cb({ ok: false, error: "server_error" });
         });
   });
}

/** Tra ve phong theo ma; doan sai ma qua nhieu lan thi ngat ket noi (chong do ma). */
function lookupRoom(socket, rawCode) {
   const room = manager.get(normalizeCode(rawCode));
   if (room) return { ok: true, room };
   noteBadCode(socket);
   return { ok: false, error: "room_not_found" };
}

// Lenh admin tac dong len phong dang duoc chon (admin:select / admin:createRoom)
const onRoom = (fn) => (p, socket) => {
   const room = manager.get(socket.data.adminCode);
   return room ? fn(room, p, socket) : { ok: false, error: "no_room_selected" };
};

function selectRoom(socket, room) {
   if (socket.data.adminCode) socket.leave(`admins:${socket.data.adminCode}`);
   socket.data.adminCode = room.code;
   socket.join(`admins:${room.code}`);
   return room.adminSnapshot();
}

// ---------- Su kien ----------
io.on("connection", (socket) => {
   // Dong bo dong ho: client tinh offset = serverNow - Date.now() cua client
   handle(socket, "time:sync", () => ({ ok: true, serverNow: Date.now() }));

   // Cho client biet co nhung cach dang nhap nao
   handle(socket, "auth:config", () => ({
      ok: true,
      google: config.googleClientId
         ? { clientId: config.googleClientId }
         : null,
      quick: config.quickLogin,
   }));

   // Dang nhap tai khoan truoc khi nhap ma phong
   handle(socket, "auth:login", async (p) => {
      const idn = await auth.resolve(p?.auth);
      if (!idn.ok) return idn;
      return {
         ok: true,
         refreshToken: auth.issueRefreshToken(idn.identity),
         profile: {
            name: idn.identity.name,
            email: idn.identity.email ?? null,
            phone: idn.identity.phone ?? null,
            provider: idn.identity.provider ?? "quick",
            avatarUrl: idn.identity.avatarUrl ?? null,
         },
      };
   });

   // ----- Nguoi choi -----
   // Kiem tra ma phong truoc khi hien man hinh dang nhap
   handle(socket, "room:check", (p) => {
      const found = lookupRoom(socket, p?.code);
      if (!found.ok) return found;
      const r = found.room;
      return {
         ok: true,
         code: r.code,
         name: r.name,
         phase: r.phase,
         players: r.players.size,
         locked: r.locked,
      };
   });

   /**
    * payload: { code, token?, name?, auth? }
    *  - code: ma phong (BAT BUOC)
    *  - token: ket noi lai (khong can dang nhap lai)
    *  - auth: { type:'google', idToken } hoac { type:'quick', name, email, phone }
    *  - name: ten hien thi muon dung (mac dinh lay theo tai khoan)
    * Admin da dang nhap admin cung vao choi duoc bang cach nay (bang tai khoan Google/nhanh cua minh).
    */
   handle(socket, "player:join", async (p) => {
      const found = lookupRoom(socket, p?.code);
      if (!found.ok) return found;
      const room = found.room;
      if (socket.data.roomCode && socket.data.roomCode !== room.code)
         return { ok: false, error: "already_in_room" };

      let res = p?.token
         ? room.join({ token: p.token, sessionId: socket.id })
         : null;
      let resolvedIdentity = null;
      if (!res?.ok) {
         const idn = await auth.resolve(p?.auth);
         if (!idn.ok) return idn;
         if (!socket.connected) return { ok: false, error: "disconnected" };
         if (manager.get(room.code) !== room)
            return { ok: false, error: "room_closed" };
         resolvedIdentity = idn.identity;
         res = room.join({
            identity: idn.identity,
            name: p?.name,
            sessionId: socket.id,
            isHost: !!socket.data.isAdmin,
         });
      }
      if (!res.ok) return res;

      const player = res.player;
      const refreshToken = auth.issueRefreshToken(
         resolvedIdentity ?? {
            userId: player.userId,
            name: player.name,
            email: player.email,
            phone: player.phone,
            provider: player.provider,
            avatarUrl: player.avatarUrl ?? null,
         },
      );
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;
      socket.join(`players:${room.code}`);
      spectate.syncTargetDemand(room.code, player);
      return {
         ok: true,
         reconnect: res.reconnect,
         playerId: player.id,
         token: player.token, // client luu cung ma phong vao localStorage de ket noi lai
         refreshToken,
         profile: {
            name: player.name,
            email: player.email,
            phone: player.phone,
            provider: player.provider,
            avatarUrl: player.avatarUrl ?? null,
         },
         state: room.stateFor(player),
      };
   });

   const playerRoom = (socket) => manager.get(socket.data.roomCode);
   handle(
      socket,
      "player:progress",
      (p, s) =>
         playerRoom(s)?.progress(s.data.playerId, p) ?? {
            ok: false,
            error: "not_in_room",
         },
   );
   handle(socket, "player:finish", (p, s) => {
      const res = playerRoom(s)?.finish(s.data.playerId, p) ?? {
         ok: false,
         error: "not_in_room",
      };
      if (res.ok && s.data.roomCode && s.data.playerId) {
         spectate.clearTargetCache(s.data.roomCode, s.data.playerId);
      }
      return res;
   });
   handle(socket, "player:frame", (p, s) =>
      spectate.relayFrame({
         code: s.data.roomCode,
         playerId: s.data.playerId,
         image: p?.image,
         ts: p?.ts,
         sessionId: s.id,
      }),
   );
   handle(socket, "spectate:watch", (p, s) => {
      const code =
         s.data.roomCode ?? (s.data.isAdmin ? s.data.adminCode : null);
      if (!code) return { ok: false, error: "not_in_room" };
      return spectate.watch(s, {
         code,
         targetPlayerId: p?.targetPlayerId ?? null,
      });
   });
   // Danh sach day du thi sinh cua vong (khong chi Top N) de khan gia chon.
   handle(socket, "spectate:list", (_p, s) => {
      const code =
         s.data.roomCode ?? (s.data.isAdmin ? s.data.adminCode : null);
      if (!code) return { ok: false, error: "not_in_room" };
      return spectate.roster(code, s);
   });
   handle(socket, "player:leave", (_p, s) => {
      spectate.unwatch(s);
      const code = s.data.roomCode;
      const pid = s.data.playerId;
      if (!code || !pid) return { ok: true };
      const room = manager.get(code);
      if (room) {
         const player = room.players.get(pid);
         if (player && room.phase === "lobby") {
            room.removePlayer(player);
         } else {
            room.disconnect(pid, s.id);
         }
      }
      s.leave(`players:${code}`);
      s.data.roomCode = null;
      s.data.playerId = null;
      return { ok: true };
   });

   // ----- Admin: dang nhap va quan ly phong (luon bat buoc nhap mat khau hoac Google Admin) -----
   handle(socket, "admin:login", async (p) => {
      let info = null;
      if (p?.auth?.type === "google") {
         info = await resolveGoogleAdmin(p.auth.idToken);
      } else if (checkSecret(p?.secret)) {
         info = { provider: "secret", email: null, name: "Admin" };
      }
      if (!info) {
         noteAdminFail(socket);
         return { ok: false, error: "wrong_credentials" };
      }
      socket.data.isAdmin = true;
      socket.data.adminProvider = info.provider ?? "secret";
      socket.join("admins");
      return {
         ok: true,
         games: listGames(),
         rooms: manager.list(),
         adminToken: issueAdminToken(info),
      };
   });

   // Tu dang nhap lai bang admin token da luu (Google/secret van con hieu luc).
   handle(socket, "admin:resume", (p) => {
      const data = verifyAdminToken(p?.adminToken);
      if (!data) return { ok: false, error: "invalid_admin_token" };
      socket.data.isAdmin = true;
      socket.data.adminProvider = data.provider ?? "secret";
      socket.join("admins");
      return {
         ok: true,
         games: listGames(),
         rooms: manager.list(),
         provider: data.provider ?? "secret",
         email: data.email ?? null,
      };
   });

   handle(
      socket,
      "admin:listRooms",
      () => ({ ok: true, rooms: manager.list() }),
      { admin: true },
   );

   // { name?, code?, maxPlayers? } -> tao phong, ma tu sinh neu khong truyen; tu dong chon phong vua tao
   handle(
      socket,
      "admin:createRoom",
      (p, s) => {
         const res = manager.create({
            name: p?.name,
            code: p?.code,
            maxPlayers: p?.maxPlayers,
         });
         if (!res.ok) return res;
         return { ok: true, code: res.code, snapshot: selectRoom(s, res.room) };
      },
      { admin: true },
   );

   handle(
      socket,
      "admin:select",
      (p, s) => {
         const room = manager.get(p?.code);
         return room
            ? { ok: true, snapshot: selectRoom(s, room) }
            : { ok: false, error: "room_not_found" };
      },
      { admin: true },
   );

   handle(
      socket,
      "admin:closeRoom",
      async (p, s) => {
         const res = await manager.close(p?.code ?? s.data.adminCode);
         return res;
      },
      { admin: true },
   );

   // ----- Admin: dieu khien phong dang chon -----
   const A = { admin: true };
   handle(
      socket,
      "admin:setRounds",
      onRoom((r, p) => r.setRounds(p?.rounds)),
      A,
   );
   handle(
      socket,
      "admin:startNext",
      onRoom((r, p) => r.startNext(p ?? {})),
      A,
   );
   handle(
      socket,
      "admin:endRound",
      onRoom((r) => r.endRound("admin")),
      A,
   );
   handle(
      socket,
      "admin:cancel",
      onRoom((r) => r.cancelCountdown()),
      A,
   );
   handle(
      socket,
      "admin:finish",
      onRoom((r) => r.goFinal()),
      A,
   );
   handle(
      socket,
      "admin:reset",
      onRoom((r, p) => r.reset({ kickAll: !!p?.kickAll })),
      A,
   );
   handle(
      socket,
      "admin:kick",
      onRoom((r, p) => r.kick(String(p?.playerId))),
      A,
   );
   handle(
      socket,
      "admin:revive",
      onRoom((r, p) => r.revive(String(p?.playerId))),
      A,
   );
   handle(
      socket,
      "admin:lock",
      onRoom((r, p) => r.setLocked(!!p?.locked)),
      A,
   );
   handle(
      socket,
      "admin:export",
      onRoom((r) => ({ ok: true, csv: r.exportCsv() })),
      A,
   );

   socket.on("disconnect", () => {
      spectate.unwatch(socket);
      if (socket.data.playerId)
         manager
            .get(socket.data.roomCode)
            ?.disconnect(socket.data.playerId, socket.id);
   });
});

// ---------- Khoi dong / tat ----------
httpServer.listen(config.port, config.host, () => {
   console.log(`Server lang nghe tai ${config.host}:${config.port}`);
   if (config.generatedSecret) {
      console.warn(
         `CHUA dat ADMIN_SECRET. Mat khau admin tam thoi: ${config.adminSecret}`,
      );
   } else if (config.adminSecret.length < 8) {
      console.warn("ADMIN_SECRET qua ngan, hay dung it nhat 8 ky tu.");
   }
});

async function shutdown() {
   console.log("Dang tat server...");
   setTimeout(() => process.exit(0), 5000).unref();
   try {
      await manager.destroy(); // luu snapshot lan cuoi tung phong
      await store.close();
   } catch (e) {
      console.error("Loi khi tat:", e);
   }
   io.close(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
