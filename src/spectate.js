const DATA_IMAGE_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const MAX_FRAME_BYTES = 80 * 1024;
const MAX_FRAME_TEXT_BYTES = 108 * 1024;
const MIN_FRAME_INTERVAL_MS = 900;
const CACHE_TTL_MS = 5000;

/** Nhan dien dinh dang anh tu magic bytes (khong tin client). */
function sniffImageMime(buf) {
   if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return "image/jpeg";
   }
   if (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
   ) {
      return "image/png";
   }
   if (
      buf.length >= 12 &&
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP"
   ) {
      return "image/webp";
   }
   return null;
}

function toBuffer(image) {
   if (Buffer.isBuffer(image)) return image;
   if (image instanceof ArrayBuffer) return Buffer.from(image);
   if (ArrayBuffer.isView(image)) {
      return Buffer.from(image.buffer, image.byteOffset, image.byteLength);
   }
   return null;
}

/**
 * Chap nhan ca frame nhi phan (tiet kiem ~25% so voi base64) lan data URL
 * (tuong thich client cu). Tra ve { image, mime } hoac null neu khong hop le.
 */
function normalizeFrame(image) {
   if (typeof image === "string") {
      if (image.length > MAX_FRAME_TEXT_BYTES || !DATA_IMAGE_RE.test(image)) {
         return null;
      }
      return { image, mime: image.slice(5, image.indexOf(";")) };
   }
   const buf = toBuffer(image);
   if (!buf || buf.length === 0 || buf.length > MAX_FRAME_BYTES) return null;
   const mime = sniffImageMime(buf);
   return mime ? { image: buf, mime } : null;
}

function sameFrame(a, b) {
   if (!a || !b || a.mime !== b.mime) return false;
   if (typeof a.image === "string" || typeof b.image === "string") {
      return a.image === b.image;
   }
   return a.image.length === b.image.length && a.image.equals(b.image);
}

/** Nguoi dang thi trong vong hien tai khong duoc dung kenh khan gia (chong gian lan). */
function isCompetingWatcher(room, socket) {
   const playerId = socket?.data?.playerId;
   if (!playerId || socket.data?.isAdmin) return false;
   const player = room.players.get(playerId);
   return !!(
      player &&
      !player.finished &&
      room.current?.participants?.has(playerId)
   );
}

/**
 * Quan ly kenh xem truc tiep man hinh thi dau theo nhu cau (on-demand):
 * Chi yeu cau nguoi choi gui frame khi co it nhat 1 khan gia dang theo doi.
 */
export function createSpectateRelay({
   getRoom,
   sendToSession,
   sendToWatchers,
   joinWatchRoom = () => {},
   leaveWatchRoom = () => {},
   adminOnly = true,
   enabled = true,
   now = Date.now,
}) {
   const watchersByTarget = new Map(); // `${code}:${playerId}` -> Set<watcherSocketId>
   const targetByWatcher = new Map(); // watcherSocketId -> `${code}:${playerId}`
   const lastFrameAt = new Map(); // `${code}:${playerId}` -> timestamp
   const cachedFrame = new Map(); // `${code}:${playerId}` -> { playerId, name, image, ts, cachedAt }

   const keyOf = (code, playerId) => `${code}:${playerId}`;
   const roomNameOf = (key) => `spectate:${key}`;

   function notifyDemand(code, playerId) {
      if (!enabled) return;
      const room = getRoom(code);
      const target = room?.players?.get(playerId);
      if (!target?.sessionId) return;
      const count = watchersByTarget.get(keyOf(code, playerId))?.size ?? 0;
      sendToSession(target.sessionId, "spectate:demand", {
         active: count > 0,
         watchers: count,
      });
   }

   function unwatch(watcherSocket) {
      const sid = watcherSocket.id;
      const prevKey = targetByWatcher.get(sid);
      if (!prevKey) return;
      targetByWatcher.delete(sid);
      leaveWatchRoom(watcherSocket, roomNameOf(prevKey));
      const set = watchersByTarget.get(prevKey);
      if (!set) return;
      set.delete(sid);
      const [code, playerId] = prevKey.split(":");
      if (set.size === 0) {
         watchersByTarget.delete(prevKey);
         lastFrameAt.delete(prevKey);
         cachedFrame.delete(prevKey);
      }
      notifyDemand(code, playerId);
   }

   function watch(watcherSocket, { code, targetPlayerId }) {
      unwatch(watcherSocket);
      // Tinh nang xem man hinh truc tiep dang tat: chi con bang diem/tien do.
      if (!enabled) return { ok: false, error: "live_disabled" };
      if (!code || !targetPlayerId) {
         return { ok: true, watching: null, watchers: 0 };
      }
      const room = getRoom(code);
      if (!room) return { ok: false, error: "room_not_found" };
      const targetId = String(targetPlayerId);
      const target = room.players.get(targetId);
      if (!target) return { ok: false, error: "no_player" };

      // Chi khan gia (bi loai / vao giua giai) hoac admin duoc xem man hinh.
      // Nguoi dang thi trong vong nay khong duoc phep xem doi thu (chong gian lan).
      if (isCompetingWatcher(room, watcherSocket)) {
         return { ok: false, error: "not_spectator" };
      }

      // Lop hoc chi dung mot man hinh may chieu: mac dinh chi tai khoan admin
      // duoc nhan frame truc tiep de tiet kiem bang thong.
      if (adminOnly && !watcherSocket?.data?.isAdmin) {
         return { ok: false, error: "admin_only" };
      }

      const key = keyOf(room.code, targetId);
      let set = watchersByTarget.get(key);
      if (!set) {
         set = new Set();
         watchersByTarget.set(key, set);
      }
      set.add(watcherSocket.id);
      targetByWatcher.set(watcherSocket.id, key);
      joinWatchRoom(watcherSocket, roomNameOf(key));

      notifyDemand(room.code, targetId);

      // Gui ngay frame gan nhat neu con moi va tran dau dang dien ra
      const latest = cachedFrame.get(key);
      if (
         latest &&
         room.phase === "playing" &&
         !target.finished &&
         now() - latest.cachedAt <= CACHE_TTL_MS
      ) {
         sendToSession(watcherSocket.id, "spectator:frame", {
            playerId: latest.playerId,
            name: latest.name,
            image: latest.image,
            mime: latest.mime,
            ts: latest.ts,
         });
      }

      return { ok: true, watching: targetId, watchers: set.size };
   }

   function syncTargetDemand(code, player) {
      if (!enabled) return;
      if (!code || !player?.id || !player?.sessionId) return;
      const count = watchersByTarget.get(keyOf(code, player.id))?.size ?? 0;
      if (count > 0) {
         sendToSession(player.sessionId, "spectate:demand", {
            active: true,
            watchers: count,
         });
      }
   }

   function relayFrame({ code, playerId, image, ts, sessionId }) {
      if (!enabled) return { ok: true, ignored: true };
      if (!code || !playerId) return { ok: false, error: "not_in_room" };
      const room = getRoom(code);
      if (!room) return { ok: false, error: "room_not_found" };
      if (room.phase !== "playing") return { ok: true, ignored: true };
      const player = room.players.get(playerId);
      if (
         !player ||
         player.finished ||
         !room.current?.participants?.has(playerId)
      ) {
         return { ok: true, ignored: true };
      }

      const key = keyOf(room.code, playerId);
      const watchers = watchersByTarget.get(key);
      if (!watchers || watchers.size === 0) {
         if (sessionId) {
            sendToSession(sessionId, "spectate:demand", {
               active: false,
               watchers: 0,
            });
         }
         return { ok: true, ignored: true };
      }

      const frameData = normalizeFrame(image);
      if (!frameData) return { ok: false, error: "invalid_frame" };

      const t = now();
      const prevT = lastFrameAt.get(key) ?? 0;
      if (t - prevT < MIN_FRAME_INTERVAL_MS) {
         return { ok: true, ignored: true };
      }
      lastFrameAt.set(key, t);

      // Khung hinh khong doi (game dang dung yen) -> khong gui lai, tiet kiem bang thong.
      const prev = cachedFrame.get(key);
      if (sameFrame(prev, frameData)) {
         prev.cachedAt = t;
         return { ok: true, ignored: true, unchanged: true, watchers: watchers.size };
      }

      const frame = {
         playerId: player.id,
         name: player.name,
         image: frameData.image,
         mime: frameData.mime,
         ts: Number.isFinite(Number(ts)) ? Number(ts) : t,
      };
      cachedFrame.set(key, { ...frame, cachedAt: t });
      sendToWatchers(roomNameOf(key), "spectator:frame", frame);
      return { ok: true, watchers: watchers.size };
   }

   function roster(code, watcherSocket = null) {
      const room = getRoom(code);
      if (!room || room.phase !== "playing" || !room.current) {
         return { ok: false, error: "not_playing" };
      }
      if (isCompetingWatcher(room, watcherSocket)) {
         return { ok: false, error: "not_spectator" };
      }
      return {
         ok: true,
         serverNow: now(),
         players: room.roundRoster(),
      };
   }

   function clearTargetCache(code, playerId) {
      const key = keyOf(code, playerId);
      cachedFrame.delete(key);
      lastFrameAt.delete(key);
   }

   return {
      watch,
      unwatch,
      syncTargetDemand,
      relayFrame,
      roster,
      clearTargetCache,
      watcherCount: (code, playerId) =>
         watchersByTarget.get(keyOf(code, playerId))?.size ?? 0,
   };
}
