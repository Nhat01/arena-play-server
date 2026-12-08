import { randomBytes } from "node:crypto";

const num = (v, d) => {
   const n = Number(v);
   return Number.isFinite(n) ? n : d;
};

let adminSecret = process.env.ADMIN_SECRET || "";
let generatedSecret = false;
if (!adminSecret) {
   adminSecret = randomBytes(9).toString("base64url");
   generatedSecret = true;
}

export const config = {
   port: num(process.env.PORT, 3000),
   host: "0.0.0.0",
   adminSecret,
   authSecret: process.env.AUTH_SECRET || adminSecret,
   generatedSecret,
   clientOrigins: (process.env.CLIENT_ORIGIN || "*")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
   maxPlayers: num(process.env.MAX_PLAYERS, 300), // toi da moi phong
   maxRooms: num(process.env.MAX_ROOMS, 5), // so phong mo cung luc
   // Email Google duoc phep lam admin (ngan cach bang dau phay). Ngoai ra admin van dang nhap duoc bang ADMIN_SECRET
   adminEmails: (process.env.ADMIN_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
   countdownSec: num(process.env.COUNTDOWN_SEC, 5),
   graceMs: num(process.env.FINISH_GRACE_MS, 1500), // thoi gian cho nhan ket qua sau khi het gio
   tickMs: num(process.env.TICK_MS, 1000), // chu ky broadcast bang xep hang
   minProgressMs: num(process.env.MIN_PROGRESS_MS, 300), // gioi han tan suat gui tien do
   lobbyPruneMs: num(process.env.LOBBY_PRUNE_MS, 120000), // xoa nguoi mat ket noi o sanh cho
   // Chong gian lan: so lan nop diem bat thuong toi da trong 1 vong truoc khi chan nop diem
   maxFlags: num(process.env.MAX_FLAGS, 5),
   // Chong do ma phong / mat khau admin tu 1 IP trong 1 cua so thoi gian
   badCodeLimitPerIp: num(process.env.BAD_CODE_LIMIT_PER_IP, 30),
   adminLoginLimitPerIp: num(process.env.ADMIN_LOGIN_LIMIT_PER_IP, 10),
   abuseWindowMs: num(process.env.ABUSE_WINDOW_MS, 60000),
   topN: num(process.env.TOP_N, 20),
   // Phong dong: gui bang xep hang thua de tiet kiem bang thong (me van cap nhat moi tick).
   bigRoomThreshold: num(process.env.BIG_ROOM_THRESHOLD, 40),
   bigRoomLeaderboardMs: num(process.env.BIG_ROOM_LEADERBOARD_MS, 2000),
   // TAM TAT xem man hinh truc tiep (chi xem bang diem/tien do).
   // Bat lai bang SPECTATE_LIVE=true khi can.
   spectateLive: process.env.SPECTATE_LIVE === "true",
   // Khi bat live: mac dinh chi admin duoc xem; dat SPECTATE_ADMIN_ONLY=false de mo cho khan gia.
   spectateAdminOnly: process.env.SPECTATE_ADMIN_ONLY !== "false",
   nameMaxLen: 24,
   snapshotMs: num(process.env.SNAPSHOT_MS, 5000), // chu ky luu snapshot phong vao DB
   // Database (de trong = chay bang RAM, mat du lieu khi restart)
   databaseUrl: process.env.DATABASE_URL || "",
   databaseSsl: process.env.DATABASE_SSL === "true",
   // Dang nhap
   googleClientId: (() => {
      const raw = String(process.env.GOOGLE_CLIENT_ID || "").trim();
      if (!raw) return "";
      if (!/^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(raw)) {
         console.warn(
            "[config] GOOGLE_CLIENT_ID khong hop le (can co dang *.apps.googleusercontent.com) — da tat dang nhap Google.",
         );
         return "";
      }
      return raw;
   })(),
   quickLogin: process.env.QUICK_LOGIN !== "false", // dang nhap nhanh ten + email + sdt
};
