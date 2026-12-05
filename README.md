# Game online - Realtime server

Backend Node.js + Socket.IO cho game thi đấu theo vòng, mỗi phòng ~200 người, vào phòng bằng **mã phòng + đăng nhập**, do admin tạo và điều khiển.

```
game-online/
  server/              <- backend (deploy lên Northflank)
    src/
      index.js         Socket.IO + HTTP /health, xác thực admin, giới hạn tần suất
      room.js          Máy trạng thái phòng (lobby → countdown → playing → result → final)
      auth.js          Đăng nhập Google (xác thực ID token) + đăng nhập nhanh tên/email/SĐT
      db/              PostgreSQL (pg.js) + bản RAM (memory.js) dùng khi chưa có DATABASE_URL
      config.js        Biến môi trường
      games/           Mỗi vòng là 1 plugin (21 game, tự động nạp từ thư mục này)
      shared/rng.js    RNG theo seed (copy sang frontend để cùng sinh 1 màn chơi)
    test/              Unit test cho Room (chạy không cần mạng)
    scripts/loadtest.js  Giả lập 200 bot + admin
  (../frontend/        <- frontend React + Vite, deploy Vercel)
```

## Chạy local

```bash
cd server
npm install
ADMIN_SECRET=abc12345 CLIENT_ORIGIN='*' npm start     # http://localhost:3000/health
npm test                                              # unit test
node scripts/loadtest.js --bots 200 --secret abc12345 # test tải
```

## Triển khai production (Vercel + Northflank + PostgreSQL)

Kiến trúc: frontend tĩnh trên **Vercel** → kết nối WebSocket tới backend **Northflank** → lưu **PostgreSQL** (Northflank addon hoặc Neon). Backend chỉ chạy **1 instance** vì state phòng nằm trong RAM; PostgreSQL dùng để khôi phục sau restart.

### 0. Chuẩn bị repo

Có 2 cách:

- **Khuyến nghị: 2 repo riêng** — `game-online-server` (nội dung thư mục `server/`) và `game-online-frontend` (nội dung thư mục `frontend/`).
- **Monorepo**: 1 repo gồm `server/` + `frontend/`; khi cấu hình Vercel/Northflank chọn đúng Root Directory / build context.

```bash
cd "C:\My Project\game-online\server"
git init && git add . && git commit -m "server"
git branch -M main
git remote add origin https://github.com/<ban>/game-online-server.git
git push -u origin main
```

Làm tương tự cho frontend. Nhớ commit `package-lock.json` (Dockerfile dùng `npm ci`).

### 1. PostgreSQL: Northflank addon (khuyến nghị) hoặc Neon

Cả hai đều là Postgres chuẩn; đổi nhà cung cấp chỉ cần đổi `DATABASE_URL` (và `DATABASE_SSL`).

**Cách A — Northflank addon (gọn nhất, cùng project với backend):**

1. Trong project Northflank → **Add addon → PostgreSQL** (14–18), chọn cùng region với service.
2. Cấu hình nhỏ nhất đủ dùng: ~0.1 vCPU / 256 MB RAM / 10 GB disk (nằm trong $20 credit Sandbox).
3. Copy **internal connection string** (private network), không cần bật public access.
4. Đặt `DATABASE_URL` = chuỗi đó. Nếu addon bật TLS hoặc chuỗi có `sslmode=require` → đặt `DATABASE_SSL=true`.
5. Bật backup schedule (hourly/daily) + retention; theo dõi credit $20/tháng.
6. Không cần tạo bảng: server tự chạy schema khi khởi động (`src/db/pg.js`).

**Cách B — Neon:**

1. Tạo project tại neon.tech, chọn region gần server (vd Singapore).
2. Copy **pooled connection string**:
   `postgresql://<user>:<pass>@ep-xxx-pooler.<region>.aws.neon.tech/neondb?sslmode=require`
3. Đặt `DATABASE_SSL=true`.
4. Neon free: 1 GB/project (tối đa 20 GB/tài khoản), 100 CU-hours, tự ngủ sau 5 phút không truy vấn. App này ghi snapshot mỗi 5s khi có phòng nên gần như không ngủ; khi không có phòng thì ngủ là bình thường.
5. Không cần tạo bảng: server tự chạy schema.

> Dữ liệu của app chỉ gồm user, kết quả vòng và snapshot JSON của phòng → rất nhỏ (thường < 100 MB cho nhiều giải), nên 1 GB của Neon là đủ. Khác biệt thực sự: Northflank always-on + private network + chung nhà cung cấp; Neon có PITR 6h, branching và tách biệt vòng đời DB.

### 2. Northflank (backend)

1. Đăng nhập Northflank → **Create project**.
2. **Add service → Combined service** (build + deploy) → kết nối GitHub → chọn repo backend.
3. Build:
   - Nếu repo riêng: Build type **Dockerfile**, context `/`, Dockerfile `/Dockerfile`.
   - Nếu monorepo: context `/server`, Dockerfile `/server/Dockerfile`.
4. Networking:
   - Port **3000**, protocol **HTTP**, bật **Public** (WebSocket dùng chung port này).
   - Health check: HTTP GET `/health`.
5. Runtime variables:

   | Biến | Giá trị |
   |---|---|
   | `PORT` | `3000` |
   | `ADMIN_SECRET` | chuỗi random dài (mật khẩu đăng nhập admin) |
   | `AUTH_SECRET` | chuỗi random khác (ký token người chơi) |
   | `CLIENT_ORIGIN` | `https://<app>.vercel.app` (nhiều domain ngăn cách bởi dấu phẩy) |
   | `DATABASE_URL` | connection string PostgreSQL (Northflank addon hoặc Neon) |
   | `DATABASE_SSL` | `true` nếu DB yêu cầu TLS (Neon: luôn `true`) |
   | `GOOGLE_CLIENT_ID` | (tuỳ chọn) |
   | `ADMIN_EMAILS` | (tuỳ chọn) email Google được làm admin |
   | `QUICK_LOGIN` | `true`, hoặc `false` nếu chỉ cho đăng nhập Google |

6. **Instances = 1**. Không bật autoscale/nhiều replica (state phòng trong RAM).
7. Deploy, xem log: phải thấy `[db] Da ket noi PostgreSQL va kiem tra schema.` và server listen thành công.
8. Copy public URL (dạng `https://<service>-<project>.code.run`).

Tạo secret nhanh:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### 3. Vercel (frontend)

1. **Add New → Project** → import repo frontend.
2. Framework preset **Vite**; Root Directory `./` (hoặc `frontend` nếu monorepo).
3. Build Command `npm run build`, Output Directory `dist`.
4. Environment Variables (Production + Preview):
   - `VITE_SERVER_URL` = public URL Northflank (không có dấu `/` cuối)
   - `VITE_ADMIN_PATH` = (tuỳ chọn) đường dẫn admin, mặc định `/host-portal-k9x2`
5. Deploy. `vercel.json` đã cấu hình SPA rewrite.
6. Gắn custom domain nếu có, rồi thêm domain đó vào `CLIENT_ORIGIN` bên Northflank.

> `VITE_*` được nhúng lúc build. Đổi biến → phải **Redeploy**.

### 4. Nối hai bên & kiểm tra

1. Mở `https://<backend>/health` → `{"ok":true,...}`.
2. Mở frontend → badge kết nối xanh.
3. Vào `https://<frontend>/host-portal-k9x2` → đăng nhập bằng `ADMIN_SECRET`.
4. Tạo phòng, mở tab/điện thoại khác vào bằng mã phòng.
5. Kiểm tra PostgreSQL: `SELECT count(*) FROM rooms;` (bảng tự tạo).

### 5. Google OAuth (nếu dùng)

- Google Cloud Console → Credentials → OAuth Client ID (Web).
- **Authorized JavaScript origins**: `https://<frontend-domain>` (và `http://localhost:5173` khi dev).
- Đặt `GOOGLE_CLIENT_ID` ở Northflank; `ADMIN_EMAILS` nếu muốn email đó vào admin.
- Không cần biến Google ở frontend: client ID được server gửi qua socket.

### 6. Lỗi thường gặp

| Triệu chứng | Nguyên nhân / cách sửa |
|---|---|
| `origin not allowed` / CORS | `CLIENT_ORIGIN` phải đúng scheme + host, không có `/` cuối; thêm cả domain preview nếu test |
| WebSocket failed | Backend chưa bật Public port/WebSocket; dùng đúng URL `https://`, không dùng IP nội bộ |
| Frontend vẫn gọi localhost | Thiếu `VITE_SERVER_URL` hoặc chưa redeploy sau khi thêm |
| `self signed certificate` | DB bắt buộc SSL (Neon luôn vậy) → `DATABASE_SSL=true` |
| Mất phòng sau restart | `DATABASE_URL` trống (đang chạy RAM) — kiểm tra log `[db]` |
| Phòng bị chia đôi | Chạy >1 instance; đặt instances = 1 |
| Admin 404 | Sai `VITE_ADMIN_PATH`; SPA rewrite đã có trong `vercel.json` |

### 7. Lưu ý vận hành

- State phòng trong RAM; PostgreSQL chỉ là snapshot (5s/lần + khi đổi vòng/SIGTERM). Restart sẽ khôi phục phòng đang mở.
- Gói free Northflank/Neon giới hạn tài nguyên; đặt `MAX_PLAYERS`, `MAX_ROOMS` phù hợp.
- Không commit `.env`; chỉ đặt biến trên dashboard.
- Đổi `AUTH_SECRET` làm refresh token cũ mất hiệu lực; đổi `ADMIN_SECRET` đổi mật khẩu admin (và token nếu chưa tách `AUTH_SECRET`).

## Cơ sở dữ liệu (PostgreSQL)

Có `DATABASE_URL` thì server dùng Postgres, không thì chạy bằng RAM (có cảnh báo trong log).

| Bảng | Nội dung |
|---|---|
| `users` | Tài khoản: Google (`google_sub`) hoặc nhanh (email + SĐT, duy nhất theo cặp) |
| `round_results` | Hạng, điểm thô, điểm vòng, bị loại hay không, theo từng người/vòng/lượt chơi (`game_key`) |
| `final_results` | Bảng xếp hạng cuối mỗi lượt chơi |
| `rooms` | Mỗi phòng 1 dòng: mã phòng + snapshot JSON + cờ đã đóng |

**Snapshot:** state phòng được lưu mỗi 5 giây (khi có thay đổi), ngay khi đổi vòng/kết thúc vòng/reset, và khi server nhận SIGTERM. Khi khởi động lại, server khôi phục phòng, mọi người chơi vào lại bằng token hoặc đăng nhập lại là về đúng chỗ cũ. Vòng đang chơi sẽ tiếp tục đếm giờ theo `endAt` ban đầu (nếu server chết quá lâu, vòng được chốt ngay).

## Phòng và mã phòng

- Admin đăng nhập (`ADMIN_SECRET`, hoặc Google nếu email nằm trong `ADMIN_EMAILS`) rồi **tạo phòng**: `admin:createRoom { name?, code?, maxPlayers? }`. Không truyền `code` thì server sinh **mã 6 chữ số**; admin cũng có thể tự đặt mã đúng 6 chữ số, ví dụ `123456`. Mã được chuẩn hoá (bỏ khoảng trắng/dấu gạch, không phân biệt hoa thường) và phải khớp `^[0-9]{6}$`.
- Mỗi phòng độc lập hoàn toàn: người chơi, vòng, điểm, bảng xếp hạng. Số phòng mở cùng lúc giới hạn bởi `MAX_ROOMS` (mặc định 5) để không quá tải gói free.
- Admin chọn phòng cần điều khiển bằng `admin:select { code }`. Mọi lệnh admin sau đó áp dụng lên phòng đang chọn. `admin:closeRoom` đóng phòng và kick toàn bộ.
- **Người chơi phải có mã phòng và đăng nhập mới vào được.** Server không có phòng mặc định.
- Dò mã: gửi sai mã 10 lần thì socket bị ngắt; đồng thời giới hạn số lần sai theo IP (`BAD_CODE_LIMIT_PER_IP`, mặc định 30 lần mỗi `ABUSE_WINDOW_MS` = 60 giây). Mã 6 chữ số có 10^6 tổ hợp, đủ cho phòng giải trí nhưng không nên dùng cho giải có giá trị cao nếu chưa bật thêm lớp xác thực.
- Các phòng được lưu trong bảng `rooms` và tự khôi phục khi server khởi động lại.

## Đăng nhập / vào phòng

Client gọi `auth:config` để biết có những cách nào. Màn hình nhập mã nên gọi `room:check { code }` trước (trả `{ name, phase, players, locked }` hoặc `room_not_found`), rồi `player:join` **luôn kèm `code`**:

```js
// 1. Google (dùng Google Identity Services, lấy `credential` = ID token)
socket.emit('player:join', { code, auth: { type: 'google', idToken: credential } }, ack);

// 2. Đăng nhập nhanh
socket.emit('player:join', { code, auth: { type: 'quick', name, email, phone } }, ack);

// 3. Vào lại sau khi rớt mạng (không cần đăng nhập lại; lưu cả code lẫn token)
socket.emit('player:join', { code: localStorage.code, token: localStorage.token }, ack);
```
Có thể gửi thêm `name` để chọn tên hiển thị (mặc định lấy từ tài khoản). Lỗi thêm: `room_not_found`, `room_closed`, `already_in_room`, `auth_required`, `invalid_email`, `invalid_phone`, `invalid_google_token`, `google_disabled`, `quick_disabled`, `banned`.

- **Admin cũng chơi được**: sau khi `admin:login`, admin gọi `player:join` với mã phòng và đăng nhập bằng Google hoặc đăng nhập nhanh của chính mình (trên cùng kết nối hoặc tab khác). Người chơi của admin được đánh dấu `isHost` và vào được cả khi phòng đã khóa hoặc đầy. Admin biết cấu hình vòng trước nên nếu cần công bằng, hãy cho admin chơi ngoài bảng giải thưởng.
- Mỗi tài khoản chỉ có **1 người chơi trong mỗi phòng**. Đăng nhập lại (máy khác, xóa localStorage) sẽ tiếp quản người chơi cũ và đá phiên cũ.
- Một kết nối chỉ vào được 1 phòng (muốn đổi phòng thì tạo kết nối mới).
- Google: server xác thực chữ ký, `iss` và `aud` (= `GOOGLE_CLIENT_ID`) của ID token.
- **Đăng nhập nhanh không xác minh email/SĐT** (không gửi OTP). Ai biết đúng cặp email + SĐT của người khác thì có thể vào thay. Với game giải trí thì chấp nhận được; nếu có giải thưởng, nên bắt buộc Google hoặc thêm OTP.
- Email/SĐT là dữ liệu cá nhân: chỉ admin xem được qua `admin:export`, không gửi cho người chơi khác. Frontend nên có ô đồng ý thu thập dữ liệu.
- Admin kick = cấm vào lại (theo tài khoản) trong phòng đó cho đến khi reset.

## Luồng game

`lobby → countdown → playing → result → (vòng sau) ... → final`

Admin điều khiển từng bước. Mỗi vòng cấu hình bằng `admin:setRounds`:

```js
{ game: 'jigsaw', durationSec: 240,
  keep: 50,                 // số người đi tiếp (hoặc keepPercent: 25 = 25% số người thi; không dùng cả hai)
  passMode: 'completion',   // 'rank' (mặc định) | 'completion'
  endWhenFull: true,        // chỉ với completion + keep: đủ suất thì kết thúc vòng sớm (mặc định true)
  pointsMode: 'rank',       // 'rank' (mặc định) | 'raw'
  options: { rows: 5, cols: 5 } }
```

| Cấu hình | Ý nghĩa |
|---|---|
| không `keep`/`keepPercent`, `passMode: 'rank'` | Không loại ai, chỉ cộng điểm tích lũy |
| `keep: N` hoặc `keepPercent: P`, `rank` | Hết vòng, **N người xếp hạng cao nhất** đi tiếp, còn lại bị loại. `keepPercent` tính theo số người thi lúc bắt đầu vòng (làm tròn lên, tối thiểu 1) |
| `completion` + `keep: N` | **N người hoàn thành đầu tiên** qua vòng, giữ suất ngay lúc hoàn thành. Đủ suất thì vòng kết thúc sớm (nếu `endWhenFull`). Người không hoàn thành bị loại |
| `completion`, không `keep` | Ai hoàn thành bài thì qua, ai không hoàn thành thì bị loại |

`completion` chỉ dùng được cho game có khái niệm hoàn thành (ví dụ `jigsaw`, `pikachu`, `memorymatch`, `flowfree`; server tự xác định bằng `isComplete()` trong plugin, không tin client). Game không có trạng thái hoàn thành rõ ràng (hoặc admin để trống mục tiêu) dùng `rank`.

- `pointsMode: 'rank'` (mặc định): điểm vòng = 100 cho hạng 1 giảm dần theo thứ hạng; công bằng giữa các game có thang điểm khác nhau. `'raw'`: cộng thẳng điểm thô.
- Người hoàn thành luôn xếp trên người chưa hoàn thành; hoàn thành trước xếp trước.
- Bằng điểm → ai đạt điểm đó **sớm hơn** (giờ server) xếp trên.
- Người vào giữa vòng sẽ chơi từ vòng sau. Người rớt mạng giữ nguyên chỗ, kết nối lại bằng `token`.
- Vòng tự kết thúc khi hết giờ (+1.5s chờ nộp), hoặc khi mọi người đang online đã xong, hoặc admin bấm kết thúc.

## Giao thức Socket.IO

Kết nối: `io(URL, { transports: ['websocket'] })`. Mọi `emit` đều có callback ack `{ ok, error? }`.

### Người chơi → server
| Sự kiện | Payload | Ghi chú |
|---|---|---|
| `time:sync` | - | ack `{ serverNow }` để tính lệch đồng hồ |
| `auth:config` | - | ack `{ google: { clientId } \| null, quick }` |
| `room:check` | `{ code }` | ack `{ ok, code, name, phase, players, locked }` |
| `player:join` | `{ code, auth?, token?, name? }` | xem mục Đăng nhập. ack `{ ok, playerId, token, state }`; lưu `code` và `token` vào localStorage |
| `player:progress` | `{ score, progress? }` | ~1 lần/giây, `score` là số nguyên; `progress` 0..1 chỉ để admin xem |
| `player:finish` | `{ score, completed?, ...theo game }` | chỉ nhận 1 lần/vòng |

Lỗi `join`: `invalid_name`, `name_taken`, `room_locked`, `room_full`, `game_over` (và các lỗi đăng nhập ở trên).

### Số liệu hiển thị (đang thi và sau khi thi)

Object `stats` có trong `leaderboard` (mỗi ~1s khi đang thi), `round:result`, `state:sync`/ack join, và `admin:state`:

| Trường | Ý nghĩa |
|---|---|
| `participants` | Số người được thi vòng này |
| `playing` | Đang thi (online, chưa nộp, chưa giữ suất) |
| `finished` | Đã nộp bài / game over nhưng chưa chắc suất |
| `qualified` | Đã hoàn thành và **giữ suất qua vòng** (chế độ completion) |
| `disconnected` | Đang mất kết nối |
| `completed` | Số người đã hoàn thành bài (khác với `qualified`: có thể hoàn thành nhưng hết suất) |
| `passed`, `eliminated` | Sau khi hết vòng: số người qua / bị loại (trong vòng này) |
| `quota` | Tổng số suất (null = không giới hạn) |
| `slotsLeft` | Số suất còn lại (completion + keep) |
| `outsideQuota` | Số người đang nằm ngoài top (rank + keep), tức đang có nguy cơ bị loại |
| `activeTotal`, `eliminatedTotal` | Tổng số người còn trong cuộc / đã bị loại từ đầu giải |

Các nhóm `playing / finished / qualified / disconnected` (đang thi) và `passed / eliminated` (sau vòng) loại trừ nhau, cộng lại bằng `participants`. `final.stats` có `totalPlayers`, `survivors`, `eliminated`.

Mỗi người chơi có `roundStatus`: `playing | finished | qualified | disconnected | passed | eliminated | eliminated_earlier | spectating | waiting`. Sự kiện `me` (mỗi ~1s) có `status`, `quota`, `inQuota` để hiện "bạn đang trong/ngoài top"; mục `top` của `leaderboard` cũng có `status` cho từng người.

### Server → người chơi
| Sự kiện | Nội dung |
|---|---|
| `phase` | `{ serverNow, phase, roundIndex, totalRounds, round }` - lúc bắt đầu đếm ngược và lúc bắt đầu chơi. `round` có `startAt`, `endAt` (ms theo đồng hồ server) và `config` (có `seed`) |
| `leaderboard` | Mỗi ~1s khi đang chơi: `{ top[], count, finishedCount }` |
| `me` | Mỗi ~1s: `{ rank, score, finished, total, count }` |
| `round:result` | Kết quả vòng + `me` của riêng bạn |
| `final` | Kết quả cuối |
| `lobby` | `{ count }` số người ở sảnh |
| `state:sync` | Toàn bộ state sau reset / hủy đếm ngược |
| `kicked`, `session:closed` | Bị kick / phiên bị thay thế (mở tab khác) |

Đồng hồ client: `offset = serverNow - Date.now()` (lấy lúc `time:sync`), rồi `serverTime = Date.now() + offset`. Dùng `startAt/endAt` để chạy đồng hồ đếm ngược.

### Admin
Đăng nhập: `admin:login { secret }` hoặc `{ auth: { type: 'google', idToken } }` → ack `{ games, rooms }`.

Quản lý phòng: `admin:createRoom { name?, code?, maxPlayers? }` (tự chọn phòng vừa tạo, ack có `snapshot`), `admin:listRooms`, `admin:select { code }`, `admin:closeRoom { code? }`. Sự kiện `admin:rooms` báo danh sách phòng khi có thay đổi. Sau khi chọn phòng, admin nhận `admin:state` của phòng đó mỗi ~1s.

Các lệnh dưới đây áp dụng lên **phòng đang chọn** (lỗi `no_room_selected` nếu chưa chọn):

`admin:setRounds { rounds }`, `admin:startNext { countdownSec? }`, `admin:endRound`, `admin:cancel` (hủy đếm ngược), `admin:finish` (kết thúc game), `admin:reset { kickAll? }`, `admin:kick { playerId }`, `admin:revive { playerId }`, `admin:lock { locked }`, `admin:export` → `{ csv }`.

## Thêm game mới

Phần server **không chứa luật chơi** (client tự chạy game), chỉ cần biết cách cấu hình và chấm điểm hợp lệ. Có 2 cách:

**Cách 1: không cần viết gì ở server (game chấm điểm đơn giản).** Dùng game `generic`, admin cấu hình vòng:

```js
{ game: 'generic', durationSec: 120, passMode: 'completion', keep: 30,
  options: { client: 'memory-match', title: 'Lật hình', maxScorePerSec: 5,
             maxScore: 200, completeScore: 20, params: { pairs: 20 } } }
```
`client` là id component bên frontend sẽ chạy, `maxScorePerSec`/`maxScore` là ngưỡng điểm hợp lý (chống gian lận cơ bản), `completeScore` là điểm tính là hoàn thành, `params` (≤2KB) gửi nguyên cho client. Bạn chỉ cần viết component game ở frontend.

**Cách 2: viết plugin riêng (game cần luật hợp lệ phức tạp hơn).** Tạo **1 file** `server/src/games/<ten>.js` theo mẫu `tetris.js`. Server **tự nạp** mọi file trong thư mục này, không cần sửa `index.js` hay file nào khác. Nếu file sai định dạng, server báo lỗi rõ tên file ngay khi khởi động.

Một số game đã có plugin + giao diện sẵn: `memorymatch` (Lật hình trí nhớ) và `flowfree` (Nối màu Flow Free với biến thể `square`, `bridge`, `hex`). Với `flowfree`, admin chọn `variant` trong options: `square` = lưới vuông 4 hướng, `bridge` = có ô cầu vượt cho phép hai đường khác màu cắt nhau, `hex` = lưới lục giác 6 hướng.

```js
export default {
  id, label, defaults: { durationSec, ... },
  normalizeOptions(opts) {},        // làm sạch cấu hình admin gửi lên
  buildConfig(options, seed) {},    // phần gửi cho client (client sinh màn chơi từ seed)
  maxScore(config, elapsedMs) {},   // ngưỡng điểm tối đa hợp lý
  isComplete?(score, config) {},    // có thì dùng được passMode: 'completion'
  extraValidate?(payload, config, elapsedMs) {} // trả về mã lỗi hoặc null
};
```

Ở frontend, mỗi game vẫn là 1 component riêng (phần chơi thật nằm ở đây).

## Chống gian lận hiện có (và giới hạn)

- Server tính thời gian, không tin đồng hồ client; mọi điểm bị chặn bởi `maxScore` theo thời gian đã trôi.
- `player:progress` cũng được kiểm tra `maxScore` và `extraValidate` của game (ví dụ số dòng Tetris), nên không thể gửi `lines` ảo trong lúc chơi để được tính hoàn thành sớm.
- Mỗi lần nộp không hợp lệ tăng `flags` (theo vòng) và `flagsTotal` (cả giải). Đạt `MAX_FLAGS` (mặc định 5) trong một vòng, server đặt `cheatBlocked` và từ chối mọi lần nộp điểm tiếp theo của người đó trong vòng; admin thấy badge **ĐÃ CHẶN** trong dashboard.
- Giới hạn tần suất sự kiện từng socket; chặn dò mã phòng / thử mật khẩu admin theo IP; payload tối đa 128KB; `token` người chơi không bao giờ gửi cho người khác.
- **Chưa có** replay move-log để kiểm lại ván chơi: người tinh ý vẫn có thể gửi điểm cao nhưng "hợp lý". Nếu giải có giá trị, nên thêm bước này sau.

## Lưu ý vận hành

- Có Postgres thì restart không mất state (xem mục Cơ sở dữ liệu). Không có thì state chỉ nằm trong RAM. Vẫn nên dùng `admin:export` (CSV) để lưu bản sao kết quả.
- Gói free của Northflank không dành cho production; chỉ nên chạy 1 instance. Nhiều phòng chạy chung 1 tiến trình nên tổng số người của mọi phòng mới là thứ chiếm tài nguyên.
- Chỉ dùng WebSocket (không polling), nên mọi client phải dùng `transports: ['websocket']`.
