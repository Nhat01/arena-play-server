// ---------------------------------------------------------------------------
// Load test: giả lập N người chơi thật (mặc định 100).
//
// Mỗi bot sẽ:
//   1. Kết nối socket
//   2. Đăng nhập nhanh  (auth:login  -> refreshToken)
//   3. Kiểm tra mã phòng (room:check)
//   4. Vào phòng         (player:join)
//   5. Khi vòng bắt đầu: gửi player:progress định kỳ, rồi player:finish
//
// Cách chạy nhanh (tự tạo phòng + tự bấm bắt đầu các vòng):
//   npm run loadtest -- --bots 100
//
// Chạy với server khác:
//   node scripts/loadtest.js --url https://<service>.onrender.com --bots 100 --secret <ADMIN_SECRET>
//
// Vào một phòng có sẵn (không cần ADMIN_SECRET, tự bấm bắt đầu trên trang admin):
//   node scripts/loadtest.js --code 123456 --bots 100
//
// Tùy chọn:
//   --bots 100          số người chơi             (1..1000)
//   --url ...           địa chỉ server            (mặc định http://localhost:3000)
//   --code 123456       vào phòng có sẵn          (bỏ trống = tự tạo phòng)
//   --secret ...        ADMIN_SECRET khi tự tạo phòng
//   --game tapfast      game của các vòng tự tạo
//   --rounds 2          số vòng tự tạo            (1..30)
//   --duration ...      thời lượng mỗi vòng (giây; mặc định theo game)
//   --countdown 3       đếm ngược trước mỗi vòng  (1..60 giây)
//   --keep half         số người đi tiếp: half | none | <số>
//   --pass-mode rank    rank | completion (chỉ qua vòng khi hoàn thành màn)
//   --options targetLines=30       options riêng của game (key=value hoặc JSON)
//   --options-file options.json    đọc options từ file JSON
//   --no-end-when-full  không kết thúc sớm khi đủ suất (completion)
//   --rate 0            điểm/giây cho game không có ngưỡng hoàn thành
//   --complete-at 80    đạt ngưỡng hoàn thành ở % thời lượng vòng (10..100)
//   --finish-at complete  complete | end — nộp ngay khi đạt ngưỡng hay đợi cuối vòng
//   --interval 1000     chu kỳ gửi progress (ms)  (tối thiểu 350)
//   --concurrency 10    số bot kết nối cùng lúc
//   --wait 0            (chế độ --code) chờ bao nhiêu giây; 0 = chờ Ctrl+C
//   --no-play           chỉ vào phòng, không gửi điểm
//   --keep-room         không đóng phòng sau khi chạy xong
//   --tag abc           hậu tố tên/email bot (mặc định ngẫu nhiên mỗi lần chạy)
//   --timeout 20000     timeout mỗi lần chờ phản hồi (ms)
//   --verbose           in thêm thống kê sự kiện nhận được
// ---------------------------------------------------------------------------
import { readFileSync } from 'node:fs';
import { io } from 'socket.io-client';

// Dùng chính logic game của server để biết ngưỡng hoàn thành và giới hạn
// chống gian lận (maxScore). Nếu chạy script tách khỏi repo server thì bỏ qua.
let getGame = () => null;
try {
  ({ getGame } = await import('../src/games/index.js'));
} catch {
  // fallback: chỉ giả lập điểm theo tốc độ, không biết ngưỡng hoàn thành
}

// ---------- Tham số dòng lệnh ----------
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')
    ? argv[i + 1]
    : def;
};
const flag = (name) => argv.includes(`--${name}`);
const num = (name, def) => {
  const n = Number(arg(name, def));
  return Number.isFinite(n) ? n : def;
};
const clamp = (n, min, max) => Math.min(max, Math.max(min, Math.floor(n)));

if (flag('help') || flag('h')) {
  console.log(
    [
      'Load test cho game online.',
      '',
      '  npm run loadtest -- --bots 100',
      '  node scripts/loadtest.js --code 123456 --bots 100',
      '',
      'Xem đầy đủ tùy chọn ở đầu file scripts/loadtest.js.',
    ].join('\n'),
  );
  process.exit(0);
}

const URL = String(arg('url', process.env.LOADTEST_URL || 'http://localhost:3000'))
  .trim()
  .replace(/\/+$/, '');
const BOTS = clamp(num('bots', 100), 1, 1000);
const SECRET = String(arg('secret', process.env.ADMIN_SECRET || 'abc12345'));
const RAW_CODE = String(arg('code', '')).trim();
const CODE_ARG = RAW_CODE.replace(/[\s-]/g, '');
const ROUNDS = clamp(num('rounds', 2), 1, 30);
const GAME = String(arg('game', 'tapfast'));
const COUNTDOWN = clamp(num('countdown', 3), 1, 60);
const RATE = Math.max(0, num('rate', 0));
// Với game có màn/threshold hoàn thành: đạt ngưỡng ở % thời lượng vòng.
// 80 = hoàn thành ở khoảng 80% thời gian, sau đó vẫn gửi progress đến cuối vòng.
const COMPLETE_AT = clamp(num('complete-at', 80), 10, 100) / 100;
const FINISH_AT =
  String(arg('finish-at', 'complete')).toLowerCase() === 'end'
    ? 'end'
    : 'complete';
const INTERVAL = Math.max(350, Math.floor(num('interval', 1000)));
const CONCURRENCY = clamp(num('concurrency', 10), 1, BOTS);
const WAIT_SECONDS = Math.max(0, num('wait', 0));
const TIMEOUT_MS = Math.max(1000, Math.floor(num('timeout', 20000)));
const PLAY = !flag('no-play');
const KEEP_ROOM = flag('keep-room');
const VERBOSE = flag('verbose');
const RUN_ID = String(arg('tag', '') || Math.random().toString(36).slice(2, 6))
  .replace(/[^a-z0-9]/gi, '')
  .slice(0, 8) || 'run';
const KEEP_ARG = String(arg('keep', 'half')).toLowerCase();
const PASS_MODE =
  String(arg('pass-mode', 'rank')).toLowerCase() === 'completion'
    ? 'completion'
    : 'rank';
const END_WHEN_FULL = !flag('no-end-when-full');

function parseScalar(raw) {
  const value = String(raw).trim();
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function parseGameOptions() {
  const file = String(arg('options-file', '')).trim();
  let raw = String(arg('options', '')).trim();
  if (file) {
    try {
      raw = readFileSync(file, 'utf8');
    } catch (err) {
      throw new Error(`Không đọc được --options-file ${file}: ${err.message}`);
    }
  }
  raw = raw.trim();
  if (!raw) return {};
  if (raw.startsWith('{')) {
    try {
      return JSON.parse(raw);
    } catch (err) {
      throw new Error(`--options không phải JSON hợp lệ: ${err.message}`);
    }
  }

  const out = {};
  for (const part of raw.split(',')) {
    if (!part.trim()) continue;
    const eq = part.indexOf('=');
    if (eq <= 0) {
      throw new Error(
        '--options phải có dạng key=value,key2=value2 hoặc JSON (dùng --options-file cho JSON phức tạp).',
      );
    }
    out[part.slice(0, eq).trim()] = parseScalar(part.slice(eq + 1));
  }
  return out;
}

let GAME_OPTIONS = {};
try {
  GAME_OPTIONS = parseGameOptions();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

if (RAW_CODE && !/^\d{6}$/.test(CODE_ARG)) {
  console.error('Mã phòng phải gồm đúng 6 chữ số. Ví dụ: --code 123456');
  process.exit(1);
}

// ---------- Trạng thái chung ----------
const OPTIONS = {
  transports: ['websocket'],
  reconnection: false,
  forceNew: true,
  timeout: TIMEOUT_MS,
};

const bots = [];
let admin = null;
let CODE = CODE_ARG;
let createdRoom = false;
let latestState = null;
let finalSeen = false;
let stopping = false;
let startedAt = Date.now();

const stats = {
  loginOk: 0,
  loginFail: 0,
  checkOk: 0,
  checkFail: 0,
  joinOk: 0,
  joinFail: 0,
  joinMs: [],
  loginMs: [],
  checkMs: [],
  progressSent: 0,
  progressOk: 0,
  finishSent: 0,
  finishOk: 0,
  finishFailed: 0,
  finishCompleted: 0,
  messages: 0,
  disconnects: 0,
  errors: new Map(),
  events: new Map(),
};

// Lỗi do bot vào giữa vòng / nộp muộn chỉ là hệ quả của kịch bản, không phải lỗi tải.
const IGNORED_ERRORS = new Set([
  'not_participating',
  'too_early',
  'too_late',
  'already_finished',
  'not_playing',
  'no_player',
  'disconnected',
  'blocked',
  'room_closed',
  'game_over',
]);

process.on('SIGINT', () => {
  if (stopping) {
    console.log('\n[!] Thoát ngay.');
    process.exit(130);
  }
  stopping = true;
  console.log('\n[!] Đang dừng, chờ dọn dẹp... (Ctrl+C lần nữa để thoát ngay)');
});

// ---------- Tiện ích ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connectSocket() {
  return new Promise((resolve, reject) => {
    const s = io(URL, OPTIONS);
    const timer = setTimeout(() => {
      s.disconnect();
      reject(new Error('hết thời gian kết nối'));
    }, TIMEOUT_MS);

    s.once('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once('connect_error', (err) => {
      clearTimeout(timer);
      s.disconnect();
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

/** Gửi sự kiện và chờ ack, luôn trả về object (không reject). */
function emitAck(socket, event, payload) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ ok: false, error: 'disconnected' });
    const timer = setTimeout(
      () => resolve({ ok: false, error: 'ack_timeout' }),
      TIMEOUT_MS,
    );
    try {
      socket.emit(event, payload, (res) => {
        clearTimeout(timer);
        resolve(res && typeof res === 'object' ? res : { ok: false, error: 'bad_ack' });
      });
    } catch (err) {
      clearTimeout(timer);
      resolve({ ok: false, error: err?.message || 'emit_failed' });
    }
  });
}

function noteError(prefix, res) {
  const key = `${prefix}:${res?.error ?? 'unknown'}`;
  stats.errors.set(key, (stats.errors.get(key) ?? 0) + 1);
}

function percentile(sorted, p) {
  const i = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * p) - 1),
  );
  return sorted[i];
}

function latencyLine(label, values) {
  if (!values.length) return `${label}: không có dữ liệu`;
  const sorted = [...values].sort((a, b) => a - b);
  const avg = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
  return `${label}: tb ${avg.toFixed(0)}ms, p95 ${percentile(sorted, 0.95).toFixed(0)}ms, max ${sorted[sorted.length - 1].toFixed(0)}ms`;
}

function waitFor(predicate, timeoutMs, label) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      if (stopping) return resolve(false);
      if (predicate()) return resolve(true);
      if (Date.now() - t0 >= timeoutMs) {
        console.error(`[!] Hết thời gian chờ ${label}.`);
        return resolve(false);
      }
      setTimeout(tick, 200);
    };
    tick();
  });
}

async function health() {
  try {
    const res = await fetch(`${URL}/health`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// ---------- Bot ----------
function makeBot(i) {
  const name = `bot-${RUN_ID}-${String(i + 1).padStart(3, '0')}`.slice(0, 24);
  return {
    i,
    name,
    email: `${name}@loadtest.vn`,
    phone: `09${String(10000000 + i).slice(-8)}`,
    socket: null,
    refreshToken: '',
    playerId: '',
    offsetMs: 0,
    timer: null,
    finishedRounds: new Set(),
    eliminated: false,
    completed: false,
    score: 0,
  };
}

function stopPlaying(bot) {
  if (bot.timer) {
    clearInterval(bot.timer);
    bot.timer = null;
  }
}

const warnedRounds = new Set();
const targetRounds = new Set();

function gameFor(id) {
  try {
    return typeof getGame === 'function' ? getGame(String(id)) || null : null;
  } catch {
    return null;
  }
}

/**
 * Tìm ngưỡng hoàn thành của game bằng chính hàm isComplete của server.
 * Nhờ vậy bot tự biết game cần bao nhiêu điểm/màn/dòng mà không phải hard-code.
 */
function completionTarget(game, config) {
  if (!game || typeof game.isComplete !== 'function') return null;
  const isComplete = (score) => {
    try {
      return !!game.isComplete(score, config, { roundLines: score });
    } catch {
      return false;
    }
  };
  if (!isComplete(1e9)) return null;

  let lo = 0;
  let hi = 1e9;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (isComplete(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo > 0 ? lo : null;
}

function maxScoreFor(game, config, elapsedMs) {
  if (!game || typeof game.maxScore !== 'function') return Infinity;
  try {
    const value = Number(game.maxScore(config, Math.max(0, Math.floor(elapsedMs))));
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : Infinity;
  } catch {
    return Infinity;
  }
}

// tetris.js: lines <= (elapsedMs / 1000) * 4 + 4
function linesAllowedAt(elapsedMs) {
  return Math.floor((Math.max(0, elapsedMs) / 1000) * 4 + 4);
}

function planForRound(round) {
  const game = gameFor(round?.game);
  const config =
    round?.config && typeof round.config === 'object' ? round.config : {};
  const startAt = Number(round?.startAt) || 0;
  const endAt = Number(round?.endAt) || 0;
  const durationMs = Math.max(
    1,
    Number(round?.durationSec) * 1000 ||
      (endAt > startAt ? endAt - startAt : 0) ||
      1000,
  );
  const target = completionTarget(game, config);
  const isLines = game?.id === 'tetris' || config.targetLines != null;
  const maxAtEnd = maxScoreFor(game, config, durationMs - 300);
  const linesAtEnd = linesAllowedAt(durationMs - 300);
  const reachable =
    target == null || (isLines ? target <= linesAtEnd : target <= maxAtEnd);
  return { game, config, target, isLines, maxAtEnd, linesAtEnd, reachable };
}

function finishBot(bot, roundIndex, payload) {
  if (bot.finishedRounds.has(roundIndex)) return;
  bot.finishedRounds.add(roundIndex);
  bot.score = Number(payload?.score) || 0;
  stats.finishSent++;
  if (bot.completed) stats.finishCompleted++;
  bot.socket.emit('player:finish', payload, (res) => {
    if (res?.ok) {
      stats.finishOk++;
      if (res.failed) stats.finishFailed++;
    } else if (res && !IGNORED_ERRORS.has(res.error)) {
      noteError('finish', res);
    }
  });
}

function startPlaying(bot, round, roundIndex) {
  if (!PLAY || bot.eliminated || !round || bot.timer) return;

  const idx =
    Number.isInteger(roundIndex) && roundIndex >= 0
      ? roundIndex
      : Number(round.index ?? 0);
  const startAt = Number(round.startAt) || Date.now() + bot.offsetMs;
  const endAt =
    Number(round.endAt) ||
    startAt + (Number(round.durationSec) || 0) * 1000;
  const durationMs = Math.max(1, endAt - startAt);
  const plan = planForRound(round);
  const completeAtMs = Math.max(500, durationMs * COMPLETE_AT);
  const roundKey = `${CODE}:${idx}:${round.game}`;

  bot.completed = false;
  if (plan.target != null) targetRounds.add(roundKey);

  if (plan.target != null && !plan.reachable && !warnedRounds.has(roundKey)) {
    warnedRounds.add(roundKey);
    const limit = plan.isLines
      ? `${plan.linesAtEnd} dòng`
      : `${plan.maxAtEnd} điểm`;
    console.warn(
      `[!] ${round.game}: cần ${plan.target}${plan.isLines ? ' dòng' : ' điểm'} để hoàn thành, ` +
        `nhưng chống gian lận chỉ cho tối đa ${limit} trong ${Math.round(durationMs / 1000)}s. ` +
        'Tăng --duration (hoặc thời lượng vòng) nếu muốn bot qua màn.',
    );
  }

  const buildPayload = (progress) => {
    const now = Date.now() + bot.offsetMs;
    const elapsed = Math.max(0, now - startAt);
    // Trừ hao 250ms để không vượt maxScore do lệch đồng hồ/độ trễ mạng.
    const safeElapsed = Math.max(0, elapsed - 250);
    const maxScore = maxScoreFor(plan.game, plan.config, safeElapsed);
    let score;
    let lines;

    if (plan.target != null) {
      const planned =
        elapsed >= completeAtMs
          ? plan.target
          : Math.floor((plan.target * elapsed) / completeAtMs);

      if (plan.isLines) {
        const maxLines = linesAllowedAt(safeElapsed);
        const plannedLines =
          elapsed >= completeAtMs
            ? plan.target
            : Math.floor((plan.target * elapsed) / completeAtMs);
        lines = Math.max(0, Math.min(plannedLines, maxLines));
        // tetris: score là điểm, điều kiện qua màn nằm ở số dòng.
        score = Math.min(Math.max(planned, lines * 100), maxScore);
        if (lines >= plan.target) bot.completed = true;
      } else {
        score = Math.min(planned, maxScore);
        if (score >= plan.target) bot.completed = true;
      }
    } else {
      const rate = RATE > 0 ? RATE : String(round.game) === 'tapfast' ? 7 : 1;
      score = Math.min(Math.floor((elapsed / 1000) * rate), maxScore);
    }

    const payload = { score, progress };
    if (plan.isLines) payload.lines = lines ?? 0;
    return payload;
  };

  const tick = () => {
    if (!bot.socket?.connected) {
      stopPlaying(bot);
      return;
    }
    const now = Date.now() + bot.offsetMs;
    const elapsed = Math.max(0, now - startAt);
    const remaining = endAt - now;
    const payload = buildPayload(Math.min(1, elapsed / durationMs));

    // Game có ngưỡng hoàn thành: nộp ngay khi đạt ngưỡng (mặc định) để server
    // ghi nhận completedAt/qualified trước khi vòng kết thúc. Dùng
    // --finish-at end nếu muốn giữ bot đến cuối vòng.
    if (plan.target != null && bot.completed && FINISH_AT === 'complete') {
      finishBot(bot, idx, { ...payload, progress: 1 });
      stopPlaying(bot);
      return;
    }
    if (remaining <= 250) {
      finishBot(bot, idx, { ...payload, progress: 1 });
      stopPlaying(bot);
      return;
    }
    if (elapsed <= 50) return;

    stats.progressSent++;
    bot.socket.emit('player:progress', payload, (res) => {
      if (res?.ok) stats.progressOk++;
      else if (res && !IGNORED_ERRORS.has(res.error)) noteError('progress', res);
    });
  };

  bot.timer = setInterval(tick, INTERVAL);
  tick();
}

function handlePhase(bot, payload) {
  if (!payload || typeof payload !== 'object') return;

  if (Number.isFinite(payload.serverNow)) {
    bot.offsetMs = payload.serverNow - Date.now();
  }
  if (payload.phase === 'final') finalSeen = true;

  if (payload.phase === 'playing') {
    startPlaying(bot, payload.round, payload.roundIndex);
  } else if (payload.phase === 'result' || payload.phase === 'final') {
    stopPlaying(bot);
  }
}

function handleRoundResult(bot, payload) {
  if (!payload || typeof payload !== 'object') return;
  if (Number.isFinite(payload.serverNow)) {
    bot.offsetMs = payload.serverNow - Date.now();
  }
  // Bị loại thì các vòng sau chỉ xem, không gửi điểm nữa (giống UI thật).
  if (payload.me?.status === 'eliminated') {
    bot.eliminated = true;
    stopPlaying(bot);
  }
}

function attachBotHandlers(bot) {
  const s = bot.socket;
  s.onAny((event) => {
    stats.messages++;
    stats.events.set(event, (stats.events.get(event) ?? 0) + 1);
  });
  s.on('phase', (payload) => handlePhase(bot, payload));
  s.on('round:result', (payload) => handleRoundResult(bot, payload));
  s.on('final', (payload) => {
    finalSeen = true;
    if (Number.isFinite(payload?.serverNow)) {
      bot.offsetMs = payload.serverNow - Date.now();
    }
    stopPlaying(bot);
  });
  s.on('disconnect', (reason) => {
    stats.disconnects++;
    stopPlaying(bot);
    if (reason && reason !== 'io client disconnect' && VERBOSE) {
      console.log(`[!] ${bot.name} mất kết nối: ${reason}`);
    }
  });
  s.on('session:closed', () => {
    stopPlaying(bot);
  });
}

async function joinBot(i) {
  if (stopping) return null;
  const bot = makeBot(i);

  try {
    const s = await connectSocket();
    bot.socket = s;
    attachBotHandlers(bot);

    // 1) Đăng nhập nhanh, đúng luồng trang join của frontend.
    const tLogin = Date.now();
    const login = await emitAck(s, 'auth:login', {
      auth: {
        type: 'quick',
        name: bot.name,
        email: bot.email,
        phone: bot.phone,
      },
    });
    stats.loginMs.push(Date.now() - tLogin);
    if (!login.ok || !login.refreshToken) {
      stats.loginFail++;
      noteError('auth:login', login);
      s.disconnect();
      return null;
    }
    stats.loginOk++;
    bot.refreshToken = login.refreshToken;

    // 2) Kiểm tra mã phòng (giống thao tác nhập mã trên UI).
    const tCheck = Date.now();
    const check = await emitAck(s, 'room:check', { code: CODE });
    stats.checkMs.push(Date.now() - tCheck);
    if (!check.ok) {
      stats.checkFail++;
      noteError('room:check', check);
      s.disconnect();
      return null;
    }
    stats.checkOk++;

    // 3) Vào phòng bằng refresh token.
    const tJoin = Date.now();
    let join = await emitAck(s, 'player:join', {
      code: CODE,
      name: bot.name,
      auth: { type: 'refresh', refreshToken: bot.refreshToken },
    });
    if (!join.ok && join.error === 'invalid_refresh_token') {
      join = await emitAck(s, 'player:join', {
        code: CODE,
        name: bot.name,
        auth: {
          type: 'quick',
          name: bot.name,
          email: bot.email,
          phone: bot.phone,
        },
      });
    }
    stats.joinMs.push(Date.now() - tJoin);
    if (!join.ok || !join.playerId) {
      stats.joinFail++;
      noteError('player:join', join);
      s.disconnect();
      return null;
    }

    stats.joinOk++;
    bot.playerId = join.playerId;
    if (join.state) {
      if (Number.isFinite(join.state.serverNow)) {
        bot.offsetMs = join.state.serverNow - Date.now();
      }
      // Nếu vào giữa vòng đang chơi, chỉ chơi khi thực sự là người tham gia.
      // Người vào giữa vòng sẽ chờ phase của vòng kế tiếp.
      if (join.state.phase === 'playing' && join.state.me?.participating) {
        startPlaying(bot, join.state.round, join.state.roundIndex);
      }
    }
    bots.push(bot);
    return bot;
  } catch (err) {
    stats.joinFail++;
    noteError('connect', { error: err?.message || 'connect_error' });
    bot.socket?.disconnect();
    return null;
  }
}

// ---------- Admin: tạo phòng + điều khiển vòng ----------
function parseKeep() {
  if (KEEP_ARG === 'none' || KEEP_ARG === '0') return null;
  if (KEEP_ARG === 'half') return 'half';
  const n = Number(KEEP_ARG);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 'half';
}

function buildRounds(durationSec) {
  const keep = parseKeep();
  const list = [];
  let remaining = BOTS;

  for (let r = 0; r < ROUNDS; r++) {
    const round = { game: GAME, durationSec, options: { ...GAME_OPTIONS } };
    if (PASS_MODE === 'completion') round.passMode = 'completion';
    if (!END_WHEN_FULL) round.endWhenFull = false;
    if (r < ROUNDS - 1 && keep != null) {
      const advance =
        keep === 'half'
          ? Math.max(1, Math.ceil(remaining / 2))
          : Math.min(remaining, keep);
      round.keep = advance;
      remaining = advance;
    }
    list.push(round);
  }
  return list;
}

async function probeRoom() {
  const socket = await connectSocket();
  try {
    const res = await emitAck(socket, 'room:check', { code: CODE });
    if (!res.ok) {
      throw new Error(
        `Không kiểm tra được phòng ${CODE} (${res.error}). Kiểm tra lại mã phòng.`,
      );
    }
    console.log(
      `[phòng] ${res.name || CODE} — ${res.players ?? '?'} người, phase ${res.phase}` +
        (res.locked ? ', đang khoá' : ''),
    );
    if (res.locked) {
      throw new Error('Phòng đang khoá nên người chơi mới không vào được.');
    }
    if (res.phase === 'final') {
      throw new Error('Phòng đã kết thúc (final). Hãy tạo phòng mới hoặc dùng mã khác.');
    }
    return res;
  } finally {
    socket.disconnect();
  }
}

async function setupAdmin() {
  const socket = await connectSocket();
  admin = socket;
  try {
    const login = await emitAck(socket, 'admin:login', { secret: SECRET });
    if (!login.ok) {
      throw new Error(
        `Đăng nhập admin thất bại (${login.error}). Kiểm tra --secret / ADMIN_SECRET.`,
      );
    }

    const games = Array.isArray(login.games) ? login.games : [];
    const gameInfo = games.find((g) => g.id === GAME);
    if (!gameInfo) {
      const ids = games.map((g) => g.id).join(', ');
      throw new Error(
        `Game "${GAME}" không tồn tại trên server.${ids ? ` Các game: ${ids}` : ''}`,
      );
    }

    const explicitDuration = arg('duration', null);
    const durationSec =
      explicitDuration != null
        ? clamp(Number(explicitDuration) || gameInfo.defaults?.durationSec || 15, 5, 1800)
        : clamp(Number(gameInfo.defaults?.durationSec) || 15, 5, 1800);

    socket.on('admin:state', (state) => {
      latestState = state;
    });

    const created = await emitAck(socket, 'admin:createRoom', {
      name: `Load test ${RUN_ID}`,
      maxPlayers: Math.max(BOTS + 10, 50),
    });
    if (!created.ok) {
      const hint =
        created.error === 'too_many_rooms'
          ? ' Server đã đủ phòng; dùng --code để vào phòng có sẵn hoặc đóng bớt phòng.'
          : '';
      throw new Error(`Không tạo được phòng (${created.error}).${hint}`);
    }

    CODE = created.code;
    createdRoom = true;
    latestState = created.snapshot ?? null;

    const rounds = buildRounds(durationSec);
    const set = await emitAck(socket, 'admin:setRounds', { rounds });
    if (!set.ok) {
      throw new Error(`Không đặt được danh sách vòng (${set.error}).`);
    }

    return { durationSec, rounds };
  } catch (err) {
    // Nếu đã tạo phòng nhưng bước sau lỗi, đóng phòng để không bị kẹt slot.
    if (createdRoom && socket.connected) {
      try {
        await emitAck(socket, 'admin:closeRoom', { code: CODE });
      } catch {
        // ignore
      }
    }
    socket.disconnect();
    throw err;
  }
}

async function runRounds() {
  for (let r = 0; r < ROUNDS && !stopping; r++) {
    const start = await emitAck(admin, 'admin:startNext', {
      countdownSec: COUNTDOWN,
    });
    if (!start.ok) {
      noteError('admin:startNext', start);
      console.error(`[!] Không bắt đầu được vòng ${r + 1}: ${start.error}`);
      break;
    }

    const timeoutMs = (COUNTDOWN + 60 + 30) * 1000;
    const ok = await waitFor(
      () =>
        latestState &&
        latestState.roundIndex === r &&
        latestState.phase === 'result',
      timeoutMs,
      `vòng ${r + 1} kết thúc`,
    );
    if (!ok) break;

    const counts = latestState.counts ?? {};
    const roundStats = latestState.stats ?? {};
    console.log(
      `[vòng ${r + 1}] xong: hoàn thành màn ${roundStats.completed ?? '?'}` +
        `, đã nộp ${counts.finished ?? '?'}/${counts.total ?? '?'}` +
        `, bị loại ${counts.eliminated ?? '?'}` +
        `, nghi vấn ${counts.suspicious ?? 0}`,
    );
  }
}

// ---------- Chờ phòng có sẵn ----------
function waitForExistingRoom() {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      if (stopping) return resolve('SIGINT');
      if (finalSeen) return resolve('final');
      if (WAIT_SECONDS > 0 && Date.now() - t0 >= WAIT_SECONDS * 1000) {
        return resolve('timeout');
      }
      setTimeout(tick, 500);
    };
    tick();
  });
}

// ---------- Tổng kết + dọn dẹp ----------
function printSummary() {
  const elapsedSec = (Date.now() - startedAt) / 1000;
  console.log('\n=== KẾT QUẢ ===');
  console.log(`Thời gian chạy: ${elapsedSec.toFixed(1)}s`);
  console.log(`Đăng nhập nhanh: ${stats.loginOk}/${BOTS} ok, ${stats.loginFail} lỗi`);
  console.log(`Kiểm tra phòng: ${stats.checkOk}/${BOTS} ok, ${stats.checkFail} lỗi`);
  console.log(`Vào phòng:      ${stats.joinOk}/${BOTS} ok, ${stats.joinFail} lỗi`);
  console.log(latencyLine('Độ trễ đăng nhập', stats.loginMs));
  console.log(latencyLine('Độ trễ join', stats.joinMs));
  console.log(
    `Điểm: gửi ${stats.progressSent} progress (${stats.progressOk} ok), ` +
      `${stats.finishSent} finish (${stats.finishOk} ok, ${stats.finishFailed} failed)`,
  );
  if (targetRounds.size) {
    console.log(
      `Hoàn thành màn: ${stats.finishCompleted}/${stats.finishSent} finish đạt ngưỡng hoàn thành`,
    );
  }
  console.log(
    `Sự kiện nhận được: ${stats.messages} tin, ${stats.disconnects} ngắt kết nối`,
  );

  if (latestState?.counts) {
    const c = latestState.counts;
    console.log(
      `Phòng ${CODE}: ${c.total} người, ${c.connected} online, ` +
        `${c.active} đang thi, ${c.eliminated} bị loại, ${c.suspicious} nghi vấn`,
    );
  }

  const errors = [...stats.errors.entries()].sort((a, b) => b[1] - a[1]);
  if (errors.length) {
    console.log('Lỗi:');
    for (const [key, count] of errors.slice(0, 10)) {
      console.log(`  - ${key}: ${count}`);
    }
  }

  if (VERBOSE) {
    const events = [...stats.events.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);
    if (events.length) {
      console.log('Sự kiện nhận nhiều nhất:');
      for (const [event, count] of events) {
        console.log(`  - ${event}: ${count}`);
      }
    }
  }
}

async function cleanup() {
  for (const bot of bots) {
    stopPlaying(bot);
    try {
      bot.socket?.removeAllListeners();
      bot.socket?.disconnect();
    } catch {
      // ignore
    }
  }

  if (admin?.connected && createdRoom && !KEEP_ROOM) {
    try {
      await emitAck(admin, 'admin:finish', {});
    } catch {
      // ignore
    }
    try {
      await emitAck(admin, 'admin:closeRoom', { code: CODE });
    } catch {
      // ignore
    }
  }

  try {
    admin?.removeAllListeners();
    admin?.disconnect();
  } catch {
    // ignore
  }
}

// ---------- Luồng chính ----------
async function main() {
  startedAt = Date.now();

  console.log('=== LOAD TEST ===');
  console.log(`Server: ${URL}`);
  console.log(
    `Bot: ${BOTS} | concurrency: ${CONCURRENCY} | chế độ: ${CODE_ARG ? `vào phòng ${CODE_ARG}` : 'tự tạo phòng'} | play: ${PLAY ? 'có' : 'không'}`,
  );

  // Kiểm tra server thật sự sẵn sàng trước khi tạo hàng trăm socket.
  const probe = await connectSocket().catch((err) => {
    throw new Error(`Không kết nối được ${URL}: ${err.message}. Server đã chạy chưa?`);
  });
  try {
    const cfg = await emitAck(probe, 'auth:config', {});
    if (!cfg.ok) throw new Error(`auth:config lỗi: ${cfg.error}`);
    if (!cfg.quick) {
      throw new Error('Server đang tắt đăng nhập nhanh. Hãy chạy server với QUICK_LOGIN=true.');
    }
    console.log('[ok] Server sẵn sàng, đăng nhập nhanh đang bật.');
  } finally {
    probe.disconnect();
  }

  const before = await health();
  if (before) {
    console.log(
      `[server] ${before.rooms} phòng, ${before.players} người, uptime ${before.uptime}s`,
    );
  }

  if (!CODE_ARG) {
    const setup = await setupAdmin();
    console.log(
      `[phòng] mã ${CODE}, ${setup.rounds.length} vòng "${GAME}", mỗi vòng ${setup.durationSec}s`,
    );
  } else {
    CODE = CODE_ARG;
    console.log(`[phòng] dùng phòng có sẵn: ${CODE}`);
  }

  const roomInfo = await probeRoom();
  if (roomInfo.phase === 'playing' || roomInfo.phase === 'countdown') {
    console.log(
      '[phòng] đang trong vòng; bot vào sẽ chờ vòng kế tiếp (hoặc bật --no-play nếu chỉ cần join).',
    );
  }

  // Kết nối/đăng nhập/join theo từng đợt để tạo tải đồng thời nhưng không dồn quá mức.
  for (let i = 0; i < BOTS && !stopping; i += CONCURRENCY) {
    const batch = [];
    for (let j = i; j < Math.min(i + CONCURRENCY, BOTS); j++) {
      batch.push(joinBot(j));
    }
    await Promise.all(batch);
    if ((i + CONCURRENCY) % 25 === 0) {
      console.log(`[join] ${Math.min(i + CONCURRENCY, BOTS)}/${BOTS}...`);
    }
  }

  console.log(
    `[join] ${stats.joinOk}/${BOTS} vào phòng. ${latencyLine('Độ trễ join', stats.joinMs)}`,
  );

  if (stats.joinOk === 0) {
    throw new Error(
      'Không có bot nào vào được phòng. Kiểm tra mã phòng, phòng đã khoá/chưa mở, MAX_PLAYERS và log server.',
    );
  }

  if (CODE_ARG) {
    console.log(
      `[chờ] Đang chơi cùng phòng ${CODE}. Bắt đầu vòng trên trang admin.` +
        (WAIT_SECONDS > 0
          ? ` Sẽ tự thoát sau ${WAIT_SECONDS}s.`
          : ' Nhấn Ctrl+C để kết thúc.'),
    );
    const reason = await waitForExistingRoom();
    console.log(`[chờ] Kết thúc (${reason}).`);
  } else {
    await sleep(300);
    await runRounds();
  }

  printSummary();
  await cleanup();

  const exitCode = stats.joinOk < BOTS || stats.loginOk < BOTS ? 1 : 0;
  process.exit(exitCode);
}

main().catch(async (err) => {
  console.error(`\n[LỖI] ${err?.message || err}`);
  printSummary();
  await cleanup();
  process.exit(1);
});
