# Kiểm thử frontend thí sinh

Chạy lệnh PowerShell tại root repository. Dùng Node 20.19.5 và pnpm 10.11.0.
Các ca dưới đây là tài liệu QA chung của frontend, có thể dùng lại sau mỗi lần
tích hợp; kết quả một lần chạy không thay cho kết quả trên staging.

## Kết quả kiểm chứng ngày 09/12/2026

Trên nhánh `feat/test_fe_student`, Chromium chạy đạt:

- 7/7 E2E với Express/Socket.IO, PostgreSQL và Redis thật: tạo đề, công bố,
  phòng chờ, fullscreen, ba loại câu, autosave/reload/offline, bốn loại log,
  nộp thủ công, buộc nộp, hết giờ, kết quả và export XLSX/PDF.
- 44/44 E2E hồi quy frontend: lỗi/timeout/rejoin, heartbeat thiếu ACK,
  fullscreen bị từ chối/không hỗ trợ, responsive, bàn phím và giao diện giáo viên.
- `pnpm.cmd check`: lint, định dạng, TypeScript, 164 test Vitest và 7 test
  realtime đều đạt; production build thành công. Các nhóm integration có
  cấu hình database/Redis thật, không bị skip.

Database QA tạm được tạo riêng và dọn sau kiểm thử; không sửa `.env` hoặc
schema/dữ liệu của database hiện có. Ảnh của luồng backend thật ở root
`test-results/student-live-*/`, report hồi quy ở `apps/client/playwright-report`.

## Các mức kiểm tra

- `pnpm.cmd --filter @online-exam/client check`: lint, TypeScript, unit test và
  production build. Unit test dùng fetch giả lập.
- `pnpm.cmd --filter @online-exam/client test:e2e`: giao diện thật trên trình duyệt,
  REST bị chặn bằng Playwright fixtures và Socket.IO test server tại `/exam`.
  Không khởi động backend dự án; cần để trống cổng 5174 và 5190.
- `pnpm.cmd test:e2e`: toàn luồng qua Vite proxy, Express, PostgreSQL và Redis thật.
  Đặt `DATABASE_URL` và `REDIS_URL` của môi trường kiểm thử trong terminal.
  Database cần schema theo `database/README.md`. Suite khởi động backend ở
  cổng 3001 và Vite ở cổng 5175. Test tạo email UUID riêng, thu hồi session và
  xóa đúng dữ liệu đã tạo trong bước dọn dẹp. Hai
  suite trình duyệt cần chạy lần lượt để các lần vào/thoát fullscreen không
  ảnh hưởng lẫn nhau.
- `pnpm.cmd check`: kiểm tra cả workspace. Đặt `AUTH_DATABASE_URL` và
  `AUTH_REDIS_URL` trỏ đến database/Redis kiểm thử để chạy các integration test
  Auth; nếu thiếu, Vitest bỏ qua các nhóm tương ứng. Test Questions đọc
  `DATABASE_URL` từ `.env` tại root. Kiểm tra số test bị skip trong output.

Với volume PostgreSQL đã tồn tại, Docker không tự chạy lại SQL init. Nếu
Auth hoạt động nhưng Questions trả 500, kiểm tra `options.order_index`,
`questions.updated_at` và `exams.updated_at` có khớp Prisma schema không.
Thiếu các cột này nghĩa là database chưa có `002_exam_core.sql`; xem
[hướng dẫn database](../../../database/README.md) và phối hợp với người phụ
trách dữ liệu trước khi cập nhật database đang dùng. Có thể kiểm thử trên
database tạm riêng, nạp lần lượt cả hai file SQL, thay `DATABASE_URL` và
`AUTH_DATABASE_URL` trong terminal kiểm thử mà không sửa `.env`.

Để chạy bằng Edge đã cài:

```powershell
$env:PLAYWRIGHT_CHANNEL = 'msedge'
pnpm.cmd --filter @online-exam/client test:e2e
```

Chạy riêng các ca responsive, bàn phím và luồng xuyên suốt:

```powershell
pnpm.cmd --filter @online-exam/client test:e2e student-qa.spec.ts
```

Playwright tạo HTML report trong `apps/client/playwright-report`, ảnh trong
`apps/client/test-results`, kèm screenshot và trace khi lỗi. Mở report bằng:

```powershell
pnpm.cmd --filter @online-exam/client exec playwright show-report
```

Các thư mục kết quả đã được Git bỏ qua. Không đưa ảnh, trace hoặc tài khoản
kiểm thử vào commit. Với suite backend thật ở root, kết quả nằm tại root.

## Test case tự động

### QA-UI-320 / QA-UI-375 / QA-UI-768 / QA-UI-1280

Nguồn: [student-qa.spec.ts](e2e/student-qa.spec.ts). Mỗi ca tạo phiên trình duyệt
mới, tài khoản có tên dài, tiêu đề/câu hỏi/đáp án có chuỗi dài không có khoảng
trắng. Kích thước lần lượt là 320×640, 375×812, 768×1024 và 1280×800.

1. Đăng nhập, nhập mã `k7m2qx` và vào phòng chờ.
2. Nhận sự kiện bắt đầu từ Socket.IO test server.
3. Chọn đáp án SINGLE, MULTIPLE và TRUE_FALSE; đánh dấu câu; đổi câu.
4. Mở xác nhận nộp, nộp bài, mở chi tiết kết quả rồi đăng xuất.

Mong đợi: mã được chuẩn hóa; phòng chỉ chuyển khi nhận sự kiện hợp lệ; mọi
đáp án được lưu trước khi nộp. Trang và khung con không tràn ngang/cắt nội
dung; nút số câu có vùng bấm ít nhất 44×44px; tiêu đề câu nhận focus và không
bị đồng hồ che khi đổi câu. Trên mobile/tablet có đường đi nhanh đến danh
sách câu hỏi. Chỉ gửi một lần nộp; kết quả có lời giải; sau đăng xuất không
truy cập được `/join`. Console không có lỗi JavaScript. Có ảnh phòng chờ,
bài thi và kết quả cho từng kích thước.

### QA-KEYBOARD

Nguồn: [student-qa.spec.ts](e2e/student-qa.spec.ts).

1. Tải lại trang nhập mã với API kiểm tra phiên trả lời chậm. Chờ form nhập
   mã hiển thị rồi dùng Tab → Enter ở liên kết đến nội dung chính.
2. Nhập mã và gửi bằng Enter; sau khi bắt đầu, chọn radio bằng Space.
3. Mở hộp thoại nộp bằng Enter; đi tới các nút bằng Tab/Shift+Tab, thử đưa
   focus về nút phía sau hộp thoại; nhấn Escape.

Mong đợi: nội dung chính nhận focus; radio hoạt động bằng bàn phím; nút tiếp
tục làm bài nhận focus đầu tiên. Trang phía sau hộp thoại không nhận focus.
Escape đóng hộp thoại, trả focus về nút Nộp bài và không gửi bài.

### QA-DIALOG

Nguồn: [student-qa.spec.ts](e2e/student-qa.spec.ts).

1. Ở 320×640, cho API lưu đáp án trả 503 rồi bấm logo để rời trang.
2. Kiểm tra hộp thoại giữ đáp án, nhấn Escape để ở lại.
3. Mở xác nhận nộp và đổi kích thước sang 640×320; cho API hoạt động lại,
   bấm thử lưu, cuộn tới nút xác nhận và nộp.

Mong đợi: nút rời trang dài xuống dòng, không bị cắt; Escape giữ lựa chọn.
Hộp thoại nằm trong chiều cao viewport và cuộn được; lưu lại thành công mới
cho xác nhận nộp; kết quả chỉ mở sau response nộp thành công.

### QA-TEXT

Nguồn: [student-qa.spec.ts](e2e/student-qa.spec.ts).

1. Ở 375×812, bật reduced motion và tăng cỡ chữ gốc lên 200%.
2. Gửi form đăng ký trống; mở bài thi và hộp thoại nộp.

Mong đợi: focus tới trường lỗi đầu tiên, trường email liên kết mô tả lỗi
bằng `aria-describedby`; form, nội dung và nút thao tác không tràn ngang.
Đóng hộp thoại không gửi bài. Đây là kiểm tra tăng cỡ chữ, chưa thay thế
zoom và trình đọc màn hình trên thiết bị thật.

### QA-AUTH-LIVE

Nguồn: [workspace.spec.ts](../../../tests/e2e/workspace.spec.ts); chạy bằng
`pnpm.cmd test:e2e` từ root. Suite backend thật nằm trong `tests/e2e` tại root;
các suite frontend dùng fixtures tiếp tục nằm trong `apps/client/tests/e2e`.

1. Đăng ký tài khoản UUID riêng qua form thật, đăng nhập và mở `/join`.
2. Tải lại trang để xác nhận cookie session còn hiệu lực.
3. Đăng xuất, mở lại `/join` rồi dọn tài khoản kiểm thử.

Mong đợi: tạo STUDENT thành công, họ tên hiển thị đúng, tải lại vẫn đăng
nhập, sau đăng xuất quay về login. Suite còn kiểm tra health qua proxy,
credentials sai trả 401 và request từ Origin khác bị từ chối 403.

### QA-PROCTOR

Nguồn: [exam.spec.ts](e2e/exam.spec.ts) và
[week5.test.ts](week5.test.ts). REST và Socket.IO dùng fixtures.

- Chuyển tab/thoát fullscreen: giữ các ca đã có; chuyển trạng thái lặp
  không tạo log trùng; hết giờ dừng quan sát. Trước khi làm bài và sau mỗi
  lần thoát/reload, hộp thoại yêu cầu fullscreen khóa đáp án và nộp bài.
  Escape không bỏ qua hộp thoại; bị từ chối/không hỗ trợ phải tiếp tục khóa,
  vào lại fullscreen mới làm tiếp, giữ nguyên lựa chọn trước đó.
- Sao chép/cắt/dán: chỉ thao tác trong khung câu hỏi tạo `COPY_PASTE`;
  thao tác ngoài khung không tạo log. Payload chỉ có ID bài, loại sự kiện
  và clientAt; không có nội dung clipboard. Thao tác mặc định vẫn hoạt động,
  đáp án vẫn chọn/lưu được và không tự nộp bài.
- Browser offline: trong lúc mất mạng chưa gửi `DISCONNECT`; khi rejoin
  thành công, gửi đúng một log cho đợt gián đoạn và tiếp tục lưu đáp án.
- Heartbeat timeout liên tiếp trong khi cùng socket vẫn kết nối và rejoin
  thành công: chỉ ghi một `DISCONNECT`, vẫn lưu được đáp án. ACK heartbeat
  báo lỗi chưa kết thúc đợt mất ACK; chỉ ACK hợp lệ với `ok: true` mới cho
  phép một timeout sau đó được ghi thành đợt mới.
- Mất socket trong khi browser vẫn online: chờ rejoin trước khi gửi log.
  ACK bị mất không khiến log cũ bị phát lại; một đợt mất socket mới có
  timestamp và log riêng.
- Lần kết nối đầu, nút kết nối lại và đăng xuất: không tạo `DISCONNECT`.
- Hết giờ hoặc server chốt bài trong lúc offline: không phát log mất kết
  nối đang chờ và không nhận thêm sự kiện clipboard sau hạn.

Các ca clipboard tự động phát DOM events với vùng chọn thật trong trang;
không truy cập clipboard hệ điều hành. Khi kiểm thử thủ công, thử thêm
phím tắt và menu ngữ cảnh trên các trình duyệt nhóm hỗ trợ. Đối chiếu cả
bốn loại với `proctor_logs` trên backend thật.

### QA-STUDENT-LIVE — backend thật

Nguồn: [student-live.spec.ts](../../../tests/e2e/student-live.spec.ts). Chạy
`pnpm.cmd test:e2e` tại root với PostgreSQL/Redis và database kiểm thử đủ SQL.
Cấu hình tự bật API thật cho cả giáo viên và thí sinh, không dùng HTTP/WS
fixtures. Test tạo các tài khoản UUID riêng và dọn đúng dữ liệu đó.

1. Giáo viên tạo câu SINGLE/MULTIPLE/TRUE_FALSE, tạo kỳ thi và công bố qua UI.
2. Thí sinh nhập mã, chờ; giáo viên bắt đầu qua Socket.IO thật. Phòng chờ
   không tạo attempt; trang làm bài chỉ có một attempt sau cả reload/rejoin.
3. Kiểm tra khóa trước fullscreen, Escape không bỏ qua, thoát fullscreen
   khóa lại, vào lại tiếp tục được. Đối chiếu `FULLSCREEN_EXIT` trong DB.
4. Chọn/lưu ba loại câu; reload; offline đổi đáp án, reconnect và đồng bộ.
   Kiểm tra `DISCONNECT`, `COPY_PASTE`, `TAB_BLUR` lưu vào `proctor_logs` thật.
5. Nộp thủ công: điểm khớp đáp án đã lưu, chi tiết ẩn khi kỳ thi chưa kết
   thúc; giáo viên xem kết quả và export XLSX/PDF; tải lại vẫn đúng kết quả.
6. Hai ca riêng kiểm tra giáo viên buộc nộp và worker tự chốt khi hết kỳ thi
   60 giây, hiển thị đáp án/lời giải sau công bố.

SQL chỉ dùng chuẩn bị tài khoản, đối chiếu và dọn dữ liệu test. Thao tác
chuyển tab/clipboard được phát bằng DOM events; không đọc clipboard hệ
điều hành. Kết quả test ở root `test-results`, gồm ảnh và trace khi lỗi.

## Hồi quy và kiểm thử tích hợp tiếp theo

Các ca đã có trong [auth.spec.ts](e2e/auth.spec.ts),
[room.spec.ts](e2e/room.spec.ts), [exam.spec.ts](e2e/exam.spec.ts) kiểm tra
validation, timeout, mất phiên, reconnect/rejoin, autosave tuần tự, tải lại
khi offline, khóa lúc hết giờ, heartbeat, chuyển tab/fullscreen, đáp án chưa
công bố và lỗi result. Chạy toàn bộ suite khi sửa luồng thí sinh.

Khi kiểm thử thủ công bổ sung, chạy lại các tình huống sau với hai
trình duyệt/tài khoản giáo viên và thí sinh, ghi browser/viewport,
commit, bước tái hiện, kỳ vọng, thực tế và ảnh/trace nếu lỗi:

- Phòng: giáo viên tạo/phát mã; thí sinh nhập mã hợp lệ/sai/đã kết thúc;
  xác nhận thông tin phòng, số kết nối, bắt đầu thi và rời phòng.
- Bài thi: ba loại câu hỏi; chọn nhanh nhiều lần; bỏ chọn; reload và khôi
  phục; so sánh đáp án trên server; nộp khi còn câu chưa trả lời.
- Kết nối: ngắt mạng khi đang lưu; đổi đáp án; reload offline rồi nối lại;
  xác nhận rejoin trước khi phát lại và không ghi đè đáp án mới trên server.
- Thời gian: server gia hạn, hết giờ và giáo viên chốt trong lúc thí sinh
  offline; xác nhận đáp án trễ không được gửi lại, bài không nộp hai lần.
- Kết quả: điểm khớp server; chi tiết ẩn trước công bố; công bố và tải lại;
  tài khoản khác không đọc được kết quả bằng cách sửa URL/attemptId.
- Phiên và giám sát: đăng nhập thiết bị khác, session hết hạn, chuyển tab,
  vào/thoát fullscreen; đối chiếu log/heartbeat trên server.

Backend hiện đã mount Auth, Questions, Exams, Attempts, Results và handler
realtime. Suite tại root kiểm thử toàn luồng thật; suite trong client tiếp
tục dùng fixtures để kiểm tra các trường hợp lỗi/timeout có kiểm soát.
Cũng cần kiểm tra Chrome/Firefox/Safari, thiết bị cảm ứng và trình đọc màn
hình thực tế trước khi chốt QA toàn hệ thống.
