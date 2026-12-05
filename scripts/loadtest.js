// Gia lap N nguoi choi + 1 admin de test tai.
// Chay server truoc:  ADMIN_SECRET=abc12345 npm start
// Roi chay:           npm install && node scripts/loadtest.js --bots 200 --secret abc12345
import { io } from 'socket.io-client';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const URL = arg('url', 'http://localhost:3000');
const BOTS = Number(arg('bots', 200));
const SECRET = arg('secret', 'abc12345');
const opts = { transports: ['websocket'], reconnection: false };
const ack = (s, ev, p) => new Promise((res) => s.emit(ev, p, res));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const stats = { joined: 0, failed: 0, msgs: 0, joinMs: [] };

function makeBot(i) {
  const s = io(URL, opts);
  let roundInfo = null;
  s.onAny(() => stats.msgs++);
  s.on('phase', (p) => {
    if (p.phase !== 'playing' || !p.round?.config) return;
    roundInfo = p.round;
    const rate = 3 + Math.random() * 8; // 3-11 lan/giay
    const iv = setInterval(async () => {
      const elapsed = Date.now() - roundInfo.startAt;
      const score = Math.floor((elapsed / 1000) * rate);
      if (Date.now() >= roundInfo.endAt) {
        clearInterval(iv);
        await ack(s, 'player:finish', { score });
      } else {
        s.emit('player:progress', { score }, () => {});
      }
    }, 1000);
  });
  return s;
}

const admin = io(URL, opts);
await new Promise((r) => admin.on('connect', r));
const login = await ack(admin, 'admin:login', { secret: SECRET });
if (!login.ok) throw new Error('Sai ADMIN_SECRET');
const created = await ack(admin, 'admin:createRoom', { name: 'Loadtest' });
if (!created.ok) throw new Error(`Khong tao duoc phong: ${created.error}`);
const CODE = created.code;
console.log('Ma phong:', CODE);
await ack(admin, 'admin:setRounds', {
  rounds: [
    { game: 'tapfast', durationSec: 12 },
    { game: 'tapfast', durationSec: 12, keep: Math.floor(BOTS / 2) },
  ],
});

const bots = [];
for (let i = 0; i < BOTS; i++) {
  const s = makeBot(i);
  bots.push(s);
  await new Promise((r) => s.on('connect', r));
  const t0 = Date.now();
  const res = await ack(s, 'player:join', {
    code: CODE,
    auth: {
      type: 'quick',
      name: `bot-${String(i).padStart(3, '0')}`,
      email: `bot${i}@test.local`.replace('.local', '.vn'),
      phone: `09${String(10000000 + i)}`,
    },
  });
  stats.joinMs.push(Date.now() - t0);
  res.ok ? stats.joined++ : stats.failed++;
  if (i % 20 === 0) await sleep(20);
}
console.log(`Da vao phong: ${stats.joined}/${BOTS} (loi ${stats.failed})`);

let state;
admin.on('admin:state', (s) => (state = s));
for (let r = 0; r < 2; r++) {
  const t0 = stats.msgs;
  console.log('Bat dau vong', r + 1, await ack(admin, 'admin:startNext', { countdownSec: 3 }));
  await sleep(1000);
  while (state?.phase !== 'result') await sleep(500);
  console.log(`Vong ${r + 1} xong. Tin nhan nhan duoc (tong 200 bot): ${stats.msgs - t0}, loai: ${state.counts.eliminated}`);
}
await ack(admin, 'admin:finish');
await ack(admin, 'admin:closeRoom', { code: CODE });
const avg = stats.joinMs.reduce((a, b) => a + b, 0) / stats.joinMs.length;
console.log(`Do tre join trung binh: ${avg.toFixed(1)}ms. Xong.`);
bots.forEach((b) => b.disconnect());
admin.disconnect();
process.exit(0);
