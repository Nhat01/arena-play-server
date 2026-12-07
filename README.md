# Game online - Realtime server

Backend Node.js + Socket.IO cho game thi đấu theo vòng, mỗi phòng ~200 người, vào phòng bằng **mã phòng + đăng nhập**, do admin tạo và điều khiển.

```
game-online/
  server/              <- backend (deploy lên Render)
    src/
      index.js         Socket.IO + HTTP /health, xác thực admin, giới hạn tần suất
      room.js          Máy trạng thái phòng (lobby → countdown → playing → result → final)
      auth.js          Đăng nhập Google (xác thực ID token) + đăng nhập nhanh tên/email/SĐT
      db/              PostgreSQL (pg.js) + bản RAM (memory.js) dùng khi chưa có DATABASE_URL
      config.js        Biến môi trường
      games/           Mỗi vòng là 1 plugin (21 game, tự động nạp từ thư mục này)
      shared/rng.js    RNG theo seed (copy sang frontend để cùng sinh 1 màn chơi)
    test/              Unit test cho Room (chạy không cần mạng)
    scripts/loadtest.js  Giả lập N bot: đăng nhập nhanh → vào phòng → chơi
  (../frontend/        <- frontend React + Vite, deploy Vercel)
```

## Chạy local

```bash
cd server
npm install
ADMIN_SECRET=abc12345 CLIENT_ORIGIN='*' npm start     # http://localhost:3000/health
npm test                                              # unit test
node scripts/loadtest.js --bots 100 --secret abc12345 # test tải (tự tạo phòng + tự chạy vòng)
node scripts/loadtest.js --code 123456 --bots 100       # 100 bot vào phòng có sẵn
```

Script load test mặc định giả lập **100 người chơi**: mỗi bot đăng nhập nhanh, kiểm tra mã phòng,
vào phòng rồi gửi tiến độ/kết quả khi vòng bắt đầu. Khi tự tạo phòng, script cũng tự bấm bắt đầu
2 vòng `tapfast` (15 giây/vòng) và in độ trễ join, lỗi và số sự kiện nhận được.

Bot lấy `config` của vòng từ server, tự tính ngưỡng hoàn thành và gửi điểm theo đúng giới hạn
chống gian lận (`maxScore`), nên có thể qua màn ở chế độ `completion` mà không bị flag:

```bash
node scripts/loadtest.js --bots 100 --game flowfree --pass-mode completion
node scripts/loadtest.js --bots 100 --game tetris --pass-mode completion --options targetLines=30
node scripts/loadtest.js --bots 100 --game minesweeper --pass-mode completion --complete-at 70
```

Chạy `node scripts/loadtest.js --help` để xem đầy đủ tùy chọn (`--rounds`, `--game`, `--duration`,
`--concurrency`, `--options`, `--finish-at`, `--no-play`, ...). Với phòng admin đã cấu hình sẵn,
dùng `--code <mã>`; bot sẽ đọc đúng game/config của từng vòng và chơi theo cấu hình đó.

## Triển khai production (Vercel + Render + PostgreSQL)

Kiến trúc: frontend tĩnh trên **Vercel** → kết nối WebSocket tới backend **Render** → lưu **PostgreSQL** (Neon, hoặc Render Postgres nếu chấp nhận giới hạn). Backend chỉ chạy **1 instance** vì state phòng nằm trong RAM; PostgreSQL dùng để khôi phục sau restart.

### 0. Chuẩn bị repo

Có 2 cách:

- **Khuyến nghị: 2 repo riêng** — `game-online-server` (nội dung thư mục `server/`) và `game-online-frontend` (nội dung thư mục `frontend/`).
- **Monorepo**: 1 repo gồm `server/` + `frontend/`; khi cấu hình Vercel/Render chọn đúng Root Directory / build context.

```bash
cd "C:\My Project\game-online\server"
git init && git add . && git commit -m "server"
git branch -M main
git remote add origin https://github.com/<ban>/game-online-server.git
git push -u origin main
```

Làm tương tự cho frontend. Nhớ commit `package-lock.json` (Dockerfile dùng `npm ci`).

### 1. PostgreSQL: Neon (khuyến nghị) hoặc Render Postgres

Cả hai đều là Postgres chuẩn; đổi nhà cung cấp chỉ cần đổi `DATABASE_URL` (và `DATABASE_SSL`).

**Cách A — Neon (khuyến nghị khi backend ở Render):**

1. Tạo project tại neon.tech, chọn region gần server Render (vd Singapore).
2. Copy **pooled connection string**:
   `postgresql://<user>:<pass>@ep-xxx-pooler.<region>.aws.neon.tech/neondb?sslmode=require`
3. Đặt `DATABASE_SSL=true`.
4. Neon free: 1 GB/project (tối đa 20 GB/tài khoản), 100 CU-hours, tự ngủ sau 5 phút không truy vấn. App này ghi snapshot mỗi 5s khi có phòng nên gần như không ngủ; khi không có phòng thì ngủ là bình thường.
5. Không cần tạo bảng: server tự chạy schema khi khởi động (`src/db/pg.js`).

**Cách B — Render Postgres (chỉ khi chấp nhận giới hạn):**

- Free chỉ **1 GB**, **hết hạn sau 30 ngày** (có 14 ngày gia hạn để nâng cấp trước khi bị xoá), không backup, không connection pooling.
- Nếu dùng: **New → Postgres → Free**, cùng region với web service; copy **Internal Database URL** và đặt `DATABASE_SSL=true` (thử `false` nếu URL nội bộ không yêu cầu TLS).
- Không khuyến nghị cho giải kéo dài quá 30 ngày.

> Dữ liệu của app chỉ gồm user, kết quả vòng và snapshot JSON của phòng → rất nhỏ (thường < 100 MB cho nhiều giải), nên 1 GB là đủ. Điểm khác biệt chính: Neon có PITR 6h, branching và không bị xoá sau 30 ngày; Render Postgres tiện vì cùng nhà cung cấp nhưng có hạn 30 ngày.

### 2. Render (backend)

**Cách nhanh — Blueprint:** repo backend đã có `render.yaml`.

1. Render → **New → Blueprint** → kết nối GitHub → chọn repo backend.
2. Render đọc `render.yaml`, hỏi giá trị các biến `sync: false` (`ADMIN_SECRET`, `AUTH_SECRET`, `CLIENT_ORIGIN`, `DATABASE_URL`).
3. Deploy.

**Cách thủ công:**

1. Render → **New → Web Service** → kết nối GitHub → chọn repo backend.
2. Cấu hình:
   - Runtime: **Docker** (dùng `Dockerfile` có sẵn), hoặc **Node** với Build `npm ci`, Start `npm start`.
   - Monorepo: **Root Directory** = `server`.
   - Instance type: **Free** (0.1 CPU / 512 MB).
   - Region: **Singapore** (gần Việt Nam) nếu có.
   - Health Check Path: `/health`.
3. Environment variables:

   | Biến | Giá trị |
   |---|---|
   | `ADMIN_SECRET` | chuỗi random dài (mật khẩu đăng nhập admin) |
   | `AUTH_SECRET` | chuỗi random khác (ký token người chơi) |
   | `CLIENT_ORIGIN` | `https://<app>.vercel.app` (nhiều domain ngăn cách bởi dấu phẩy) |
   | `DATABASE_URL` | connection string PostgreSQL (Neon hoặc Render Postgres) |
   | `DATABASE_SSL` | `true` nếu DB yêu cầu TLS (Neon: luôn `true`) |
   | `GOOGLE_CLIENT_ID` | (tuỳ chọn) |
   | `ADMIN_EMAILS` | (tuỳ chọn) email Google được làm admin |
   | `QUICK_LOGIN` | `true`, hoặc `false` nếu chỉ cho đăng nhập Google |
   | `MAX_PLAYERS` | `150` (free instance yếu; giảm nếu cần) |
   | `MAX_ROOMS` | `1` |

   Render tự đặt `PORT`; app đã đọc `process.env.PORT` và bind `0.0.0.0`, không cần đặt.
4. Deploy, xem log: phải thấy `[db] Da ket noi PostgreSQL va kiem tra schema.` và server listen thành công.
5. Copy URL dạng `https://<service>.onrender.com`.

Tạo secret nhanh:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

**Lưu ý free tier Render:**

- Service **ngủ sau 15 phút** không có HTTP request hoặc WebSocket message. Lần wake mất ~**1 phút** theo tài liệu Render; thực tế thường **30–90 giây**, có thể ~2 phút nếu image/DB còn nguội. Trong lúc wake, trình duyệt thấy trang loading của Render; Socket.IO client tự retry mỗi 0.8–4 giây nên sẽ tự kết nối lại. Neon ngủ sau 5 phút, query đầu tiên đánh thức trong vài giây.
- **750 instance hours/tháng là của cả workspace/tài khoản, dùng chung cho mọi free service.** Service đang ngủ không tính giờ. Nếu đã có 1 service khác ping 24/7 (~720–744h), service game chỉ còn ~6–30h/tháng — **không đủ chạy 24/7**, nhưng đủ cho vài buổi thi đấu nếu chỉ bật lúc chơi. Dùng **tài khoản Render khác** cho backend game thì có 750h riêng; một service chạy 24/7 vẫn vừa (~730–744h), nhưng đừng tạo thêm free service thứ hai trong tài khoản đó.
- **Cách tiết kiệm nhất khi đã có service khác:** để backend game ngủ; trước giờ chơi 2–3 phút gọi `/health` để đánh thức; hết buổi để tự ngủ. Mỗi buổi 2h chỉ tốn ~2.25h. Đừng gắn monitor 24/7 cho cả hai service.
- Nếu cần **always-on free**: xem mục **7. Chống cold start & phương án thay thế** (Suga Free).
- **Không dùng Render Postgres free cho lâu dài** vì hết hạn sau 30 ngày; dùng Neon.
- Free service có thể bị restart bất kỳ lúc nào; state phòng khôi phục từ PostgreSQL.
- 0.1 CPU / 512 MB: nên giữ `MAX_PLAYERS` ~100–150, `MAX_ROOMS` 1. Giải lớn hơn nên nâng paid ($7/tháng).
- **Băng thông free chỉ 5 GB/tháng.** Leaderboard được broadcast mỗi `TICK_MS` tới mọi người chơi, nên phòng 100–150 người có thể dùng ~0.5–2 GB/giờ. Nếu cần tiết kiệm: đặt `TICK_MS=2000` hoặc `3000`, `TOP_N=10`, giảm `MAX_PLAYERS`, hoặc nâng workspace.
- Muốn tránh cold start trước giờ thi đấu: chạy `node scripts/wake.js https://<service>.onrender.com 600` trong lúc chơi (ping 10 phút/lần), hoặc dùng UptimeRobot/cron-job.org. Chỉ bật monitor trong khung giờ chơi để không vượt 750h.
- Không bật scaling >1 instance (state phòng trong RAM).
- Test tải trước khi mở giải:

  ```bash
  node scripts/loadtest.js --url https://<service>.onrender.com --bots 100 --secret <ADMIN_SECRET>
  ```

  Nếu muốn test đúng phòng đang mở (không tạo phòng mới), dùng `--code <mã 6 số>` rồi bấm bắt
  đầu vòng trên trang admin. Thêm `--wait 300` để script tự thoát sau 5 phút.

### 3. Vercel (frontend)

1. **Add New → Project** → import repo frontend.
2. Framework preset **Vite**; Root Directory `./` (hoặc `frontend` nếu monorepo).
3. Build Command `npm run build`, Output Directory `dist`.
4. Environment Variables (Production + Preview):
   - `VITE_SERVER_URL` = public URL Render, vd `https://game-online-server.onrender.com` (không có dấu `/` cuối)
   - `VITE_ADMIN_PATH` = (tuỳ chọn) đường dẫn admin, mặc định `/host-portal-k9x2`
5. Deploy. `vercel.json` đã cấu hình SPA rewrite.
6. Gắn custom domain nếu có, rồi thêm domain đó vào `CLIENT_ORIGIN` bên Render.

> `VITE_*` được nhúng lúc build. Đổi biến → phải **Redeploy**.

### 4. Nối hai bên & kiểm tra

1. Mở `https://<backend>/health` → `{"ok":true,...}`. Lần đầu có thể đợi ~1 phút nếu service đang ngủ.
2. Mở frontend → badge kết nối xanh.
3. Vào `https://<frontend>/host-portal-k9x2` → đăng nhập bằng `ADMIN_SECRET`.
4. Tạo phòng, mở tab/điện thoại khác vào bằng mã phòng.
5. Kiểm tra PostgreSQL: `SELECT count(*) FROM rooms;` (bảng tự tạo).

### 5. Google OAuth (nếu dùng)

- Google Cloud Console → Credentials → OAuth Client ID (Web).
- **Authorized JavaScript origins**: `https://<frontend-domain>` (và `http://localhost:5173` khi dev).
- Đặt `GOOGLE_CLIENT_ID` ở Render; `ADMIN_EMAILS` nếu muốn email đó vào admin.
- Không cần biến Google ở frontend: client ID được server gửi qua socket.

### 6. Lỗi thường gặp

| Triệu chứng | Nguyên nhân / cách sửa |
|---|---|
| `origin not allowed` / CORS | `CLIENT_ORIGIN` phải đúng scheme + host, không có `/` cuối; thêm cả domain preview nếu test |
| WebSocket failed | Dùng đúng URL `https://` của Render; không dùng IP nội bộ hay `http://` |
| Frontend vẫn gọi localhost | Thiếu `VITE_SERVER_URL` hoặc chưa redeploy sau khi thêm |
| `self signed certificate` | DB bắt buộc SSL (Neon luôn vậy) → `DATABASE_SSL=true` |
| Mất phòng sau restart | `DATABASE_URL` trống (đang chạy RAM) — kiểm tra log `[db]` |
| Phòng bị chia đôi | Chạy >1 instance; Render free chỉ 1 instance, không bật scaling |
| Tab **Đăng nhập Google** bị mờ, bấm không được | Server chưa có `GOOGLE_CLIENT_ID` (ô `google` trong `auth:config` = `null`), hoặc frontend chưa nối đúng backend. Thêm biến ở Render rồi redeploy; xem mục 5 |
| Bấm Google báo `origin_mismatch` / `403` / không hiện nút | Domain Vercel chưa có trong **Authorized JavaScript origins** (đúng scheme + host, không `/` cuối) |
| Google báo *Access blocked* | OAuth consent screen đang **Testing**; thêm email người chơi vào **Test users** hoặc publish app |
| Admin 404 | Sai `VITE_ADMIN_PATH`; SPA rewrite đã có trong `vercel.json` |
| Trang tải ~1 phút lần đầu | Render free đang wake; bật keep-alive ping trước giờ chơi |
| DB ngừng sau ~30 ngày | Đang dùng Render Postgres free; chuyển sang Neon |
| Cuối tháng service bị suspend | Hết 750 instance hours hoặc bandwidth; chỉ chạy 1 free service |
| WebSocket rớt khi deploy | Render thay instance; client tự reconnect sau vài giây |

### 7. Chống cold start & phương án thay thế

**Hiểu đúng giới hạn Render:** 750 giờ/tháng là của **workspace**, không phải mỗi service. Nếu đã có service khác ping 24/7, backend game không thể always-on miễn phí. Nhưng service **ngủ không tính giờ**, nên vẫn có thể giữ backend game trên Render và chỉ đánh thức trước mỗi buổi chơi:

```bash
# Chạy trên máy admin trong lúc chơi; Ctrl+C khi hết buổi.
node scripts/wake.js https://<service>.onrender.com 600
```

Mỗi buổi 2 giờ tốn ~2.25 giờ (2h chơi + 15 phút trước/sau). Với ~6–30 giờ còn lại (tùy tháng 30 hay 31 ngày), đủ khoảng 2–13 buổi/tháng. Nếu chơi nhiều hơn, chọn một trong các phương án dưới.

| Phương án | Always-on? | Tài nguyên | WebSocket | Region gần VN | Thẻ | Ghi chú |
|---|---|---|---|---|---|---|
| **Render Free** | Không (ngủ 15') | 0.1 CPU / 512 MB | Có | Singapore | Không | 750h dùng chung; chỉ bật lúc chơi |
| **Render Starter** | Có | 0.5 CPU / 512 MB | Có | Singapore | Có | ~$7/tháng; ổn định nhất, không tính giờ free |
| **Suga Free** | Có | 0.1 CPU / 256 MB | Có | Sydney | Không | 5 Mbit/s, 1 project; đã test 150 bot |
| **Back4app Free** | Không | 0.25 CPU / 256 MB | Có | US | Không | **URL/container bị xoá sau 60 phút** từ lúc deploy |
| **Back4app Shared** | Có | 0.5 CPU / 512 MB | Có | US | Có | ~$5/tháng; URL vĩnh viễn |
| **Neon** | DB | 1 GB | — | Singapore | Không | Dùng chung với mọi phương án |

**Khuyến nghị:**

1. **Giữ Render, chỉ bật lúc chơi** — ít thay đổi nhất, vẫn 512 MB và Singapore. Dùng `scripts/wake.js` hoặc UptimeRobot bật trước 2–3 phút.
2. **Cần always-on miễn phí → Suga Free.** Đã test thực tế trong Docker giới hạn 0.1 CPU / 256 MB: 150 bot vào phòng, 2 vòng, không lỗi; RAM ~32 MB, CPU chạm ~10% với `TICK_MS=1000`, `TOP_N=20`. Nên đặt `MAX_PLAYERS=120–150`, `MAX_ROOMS=1`, `TICK_MS=1500`, `TOP_N=10` để có headroom.
   - Region gần VN nhất là **Sydney** (không có Singapore); độ trễ ~100ms.
   - Free chỉ **1 project / 1 environment**, **5 Mbit/s** egress, log 1 ngày.
   - Trang pricing ghi Free $0, không cần thẻ; sau khi deploy kiểm tra **Usage/Billing** thấy $0 trước khi dùng cho giải thật.
3. **Giải thật, cần chắc chắn → Render Starter ~$7/tháng.** Không cold start, 512 MB, Singapore, không bị 750h.
4. **Nếu service Render cũ nhẹ (bot/API):** chuyển nó sang Suga Free, rồi giữ backend game trên Render 24/7 với keep-alive. Game vẫn ở Singapore/512 MB; service cũ always-on 256 MB.
5. **Đừng dùng Back4app Free** cho buổi chơi dài hơn 1 giờ: từ 15/09/2026 container free bị xoá sau 60 phút, URL cũng mất; redeploy đổi URL.

> Nếu chuyển sang Suga: tạo service Docker từ repo, chọn region **Asia-Pacific (Sydney)**, port `3000`, public HTTPS, đặt các biến như bảng ở mục 2, và **1 replica**. App đã đọc `process.env.PORT` nên chỉ cần đảm bảo service port là `3000`.

### 8. Lưu ý vận hành

- State phòng trong RAM; PostgreSQL chỉ là snapshot (5s/lần + khi đổi vòng/SIGTERM). Restart sẽ khôi phục phòng đang mở.
- Gói free Render/Neon giới hạn tài nguyên; đặt `MAX_PLAYERS`, `MAX_ROOMS` phù hợp.
- Không commit `.env`; chỉ đặt biến trên dashboard.
- Đổi `AUTH_SECRET` làm refresh token cũ mất hiệu lực; đổi `ADMIN_SECRET` đổi mật khẩu admin (và token nếu chưa tách `AUTH_SECRET`).

### Phụ lục: Northflank (nếu tài khoản không bị yêu cầu thẻ)

1. **Create project** → **Add service → Combined service** → chọn repo backend.
2. Build **Dockerfile**: context `/`, Dockerfile `/Dockerfile` (monorepo: context `/server`).
3. Networking: port `3000`, protocol **HTTP**, bật **Public**; health check `/health`.
4. Env giống bảng ở mục 2 (không cần đặt `PORT` nếu dùng 3000).
5. **Instances = 1** (state phòng trong RAM).
6. URL dạng `https://<service>-<project>.code.run`.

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
- Khi admin lưu cấu hình vòng (`admin:setRounds`), server gửi `state:sync` cho người chơi nên danh sách vòng ở lobby/result cập nhật ngay, không cần F5 hay chờ đổi người.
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
- Gói free của Render/Neon không dành cho production; chỉ nên chạy 1 instance. Nhiều phòng chạy chung 1 tiến trình nên tổng số người của mọi phòng mới là thứ chiếm tài nguyên.
- Chỉ dùng WebSocket (không polling), nên mọi client phải dùng `transports: ['websocket']`.
