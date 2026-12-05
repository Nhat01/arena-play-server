// Giữ backend free (Render/Suga) thức trong lúc chơi bằng cách gọi /health.
// Dùng: node scripts/wake.js https://game-online-server.onrender.com 600
// Tham số thứ 2 là số giây giữa mỗi lần ping (mặc định 600 = 10 phút).
// Ctrl+C để dừng; service sẽ tự ngủ sau 15 phút không có traffic.

const base = (process.argv[2] || '').replace(/\/+$/, '');
const intervalSec = Math.max(60, Number(process.argv[3]) || 600);

if (!base) {
  console.error('Dùng: node scripts/wake.js <backend-url> [giây]');
  process.exit(1);
}

let stopped = false;

async function ping() {
  const t0 = Date.now();
  try {
    const res = await fetch(`${base}/health`, {
      signal: AbortSignal.timeout(90_000),
      headers: { 'user-agent': 'game-online-wake/1.0' },
    });
    const body = await res.json().catch(() => ({}));
    const uptime = body.uptime != null ? ` uptime=${body.uptime}s` : '';
    console.log(`${new Date().toLocaleTimeString()} OK ${res.status}${uptime} (${Date.now() - t0}ms)`);
  } catch (e) {
    console.log(`${new Date().toLocaleTimeString()} lỗi: ${e.message}`);
  }
}

console.log(`Ping ${base}/health mỗi ${intervalSec}s. Ctrl+C để dừng.`);
await ping();

const timer = setInterval(() => {
  if (!stopped) ping();
}, intervalSec * 1000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopped = true;
    clearInterval(timer);
    console.log('Dừng.');
    process.exit(0);
  });
}
