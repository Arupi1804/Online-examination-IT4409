# Kiểm thử số học sinh cùng vào một bài thi

Script `apps/server/scripts/load-exam.mjs` tăng dần số học sinh cùng kết nối vào **một bài thi**, bắt đầu bài làm, lưu một đáp án và gửi heartbeat. Khi chạy, script ghi tiến độ chuẩn bị, từng mốc tải, thời gian giữ tải, kết quả và lý do không đạt ra **stderr** để theo dõi trực tiếp trong terminal. **Stdout chỉ có một số nguyên**: mốc học sinh lớn nhất đạt các ngưỡng ổn định trong lần chạy. Ví dụ `200` nghĩa là mốc 200 đạt; nếu mốc đầu tiên đã lỗi, kết quả là `0`. Lỗi cấu hình hoặc chạy script cũng được ghi vào stderr và trả mã thoát 1. Script không tạo file báo cáo. Test riêng cho script chạy bằng `pnpm test:load:exam:unit` và không đo sức chịu tải thật.

| Chế độ             | Nơi chạy                                                 | Chuẩn bị dữ liệu                                                  | Sau khi đo                              |
| ------------------ | -------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------- |
| `local` (mặc định) | Máy dev có API, PostgreSQL và Redis trên loopback        | Script tự tạo bài thi, học sinh và session                        | Tự dọn dữ liệu đã tạo                   |
| `managed`          | Môi trường có quyền truy cập PostgreSQL/Redis production | Script tự tạo bài thi, học sinh và session production             | Tự dọn khi tiến trình kết thúc có xử lý |
| `external`         | Máy phát tải truy cập được URL API/Socket.IO             | Người chạy cung cấp bài thi đang chạy và cookie của từng học sinh | Attempt và đáp án vẫn ở server đích     |

## Ngưỡng ổn định

Chỉnh một file duy nhất: [load-exam.thresholds.json](../../apps/server/scripts/load-exam.thresholds.json). Có thể dùng file khác với `--thresholds=<đường-dẫn>`.

| Trường              | Ý nghĩa                                                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxErrorRate`      | Tỉ lệ lỗi tối đa của **từng** thao tác; `0.01` là 1%.                                                                                                                             |
| `minActiveRatio`    | Tỉ lệ học sinh đã bắt đầu bài làm so với số học sinh của mốc.                                                                                                                     |
| `minConnectedRatio` | Tỉ lệ socket còn kết nối ở cuối mốc.                                                                                                                                              |
| `p95Ms.*`           | Độ trễ p95 tối đa, tính bằng ms, riêng cho kết nối, vào phòng, bắt đầu bài, lưu đáp án và heartbeat. P95 chỉ tính các thao tác thành công; lỗi được xét riêng qua `maxErrorRate`. |

`--max` mặc định là **400**, nhận tối đa **5.000**. `local` và `managed` mặc định tìm kiếm nhị phân trong khoảng 1..`max`; `external` dùng các mốc 25, 50, 100, 200, 400... đến `--max` và dừng khi mốc đầu tiên không đạt. Dùng `--stages=300,320,325` để tự chỉ định mốc cho cả ba chế độ; khi có cờ này, script chạy các mốc đã cho theo thứ tự, lấy mốc cuối làm `max` và không tìm kiếm nhị phân. Con số stdout là **mốc cao nhất đã thử và đạt**, không phải giới hạn vật lý cố định. `--ramp` quy định số học sinh mới mỗi giây, `--dwell-sec` quy định thời gian giữ tải ở mỗi mốc, `--timeout-ms` quy định timeout cho HTTP/Socket.IO. Mặc định lần lượt là 20 học sinh/giây, 35 giây và 10.000 ms.

## Tìm ngưỡng mặc định trên local và managed

Các mốc cố định có thể để lại khoảng chưa đo rất rộng. Chẳng hạn, nếu 200 đạt và 400 không đạt, kết quả `200` không có nghĩa 201 đã quá tải. Vì vậy, `local` và `managed` mặc định chia đôi khoảng cần đo cho đến khi **mốc đạt và mốc không đạt cách nhau tối đa 20 học sinh**, không cần cờ `--search`:

```powershell
node apps/server/scripts/load-exam.mjs --mode=local --max=400
```

Script đo từng mốc ứng viên trên **bài thi, học sinh và session mới**, dọn dữ liệu sau mỗi lần thử. Mỗi mốc phải đạt **3 lần độc lập** mới được coi là đạt; đổi bằng `--repeats=1..10`. Khi khoảng còn 20 học sinh hoặc ít hơn, stderr ghi cận đạt và cận không đạt đã đo, còn stdout chỉ in **cận đạt**. Ví dụ, nếu 312 đạt và 325 không đạt, stdout là `312`; các mốc 313–324 chưa được xác nhận. Ở hai biên, script vẫn thử mốc `--max` nếu mọi mốc trước đạt và thử đến mốc 1 nếu chưa tìm được mốc đạt; stderr sẽ ghi kết luận tương ứng. Cách này giảm số lần thử so với việc tìm đến hai số liên tiếp nhưng vẫn có thể chạy lâu vì mỗi mốc phải được đo lặp lại. Tìm kiếm nhị phân giả định mốc lớn hơn không dễ đạt hơn mốc nhỏ hơn; tải nền, tài nguyên máy và độ trễ mạng thay đổi vẫn có thể làm kết quả giữa các lần chạy khác nhau. Con số cuối là kết quả đo theo ngưỡng tại thời điểm chạy, không phải cam kết sức chứa cố định.

## Chạy trên máy local

Chế độ `local` đọc `.env` ở root, cần `APP_ENV=dev` hoặc không khai báo và API, PostgreSQL, Redis trên loopback. Mỗi lần đo trong tìm kiếm nhị phân, script tự tạo một bài thi một câu hỏi, số tài khoản/session đúng bằng mốc đang thử và dọn dữ liệu do nó tạo sau khi đo. Nó cần Prisma Client đã generate và database đã áp dụng schema SQL của repo.

```powershell
pnpm infra:up
docker compose up -d --build server
pnpm --filter @online-exam/server db:generate
node apps/server/scripts/load-exam.mjs --mode=local --max=400
```

## Tự tạo học sinh thử trên production

Chế độ `managed` tự tạo bài thi một câu, giáo viên, học sinh và session thử **trực tiếp trong PostgreSQL/Redis của production** cho từng mốc đang đo, chạy qua API/Socket.IO rồi dọn đúng dữ liệu của lần thử. Chạy nó trên máy chủ hoặc môi trường vận hành có `APP_ENV=prod`, `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `COOKIE_SECURE=true` giống backend production. Cần Prisma Client đã generate và URL HTTPS của hệ thống; không cần file cookie học sinh.

```powershell
node apps/server/scripts/load-exam.mjs --mode=managed --base-url=https://exam.example.edu --max=400
```

Đây là bài kiểm thử tạo tải và ghi dữ liệu thật trên production. Script tự dọn khi kết thúc bình thường, gặp lỗi được bắt, hoặc nhận Ctrl+C/SIGTERM sau khi tác vụ đang chạy dừng; nếu tiến trình bị tắt cưỡng bức, dữ liệu thử có thể còn lại với tiền tố email `load-<runId>-`. Chế độ này cần quyền truy cập trực tiếp kho dữ liệu production, nên không chạy được từ laptop chỉ có quyền truy cập website. Chưa có lần chạy `managed` thật trên production trong tài liệu này.

## Chạy từ máy khác hoặc với production

Chế độ `external` vẫn cần khi thành viên nhóm chạy từ laptop chỉ truy cập được website/API, không có quyền PostgreSQL/Redis và `SESSION_SECRET` của production. Nó chỉ dùng HTTP và Socket.IO, chạy theo các mốc tăng dần hoặc `--stages` vì không thể tự tạo bộ tài khoản/bài thi mới cho mỗi lần thử nhị phân. Trên hệ thống đích, chuẩn bị **một bài thi kiểm thử đang RUNNING** có thời gian đủ dài, cùng các tài khoản học sinh thử chưa dùng hết lượt thi. Đăng nhập trước từng tài khoản và đặt cookie session của chúng vào một file JSON trên máy phát tải:

```json
[
  { "cookie": "connect.sid=<cookie-của-học-sinh-1>" },
  { "cookie": "connect.sid=<cookie-của-học-sinh-2>" }
]
```

Mỗi cookie phải thuộc một học sinh khác nhau và còn hiệu lực trong suốt lần chạy. File này chứa thông tin đăng nhập; lưu ngoài repo và chỉ chia sẻ qua kênh tin cậy. Chế độ này không cần kết nối PostgreSQL/Redis hoặc `SESSION_SECRET` của production, không tự tạo/xóa tài khoản hay kỳ thi. Các attempt và đáp án kiểm thử **sẽ tồn tại trên hệ thống đích**.

Script từ chối file có giá trị `connect.sid` trùng. Mỗi lượt làm bài chỉ được tính một lần và mốc có `attemptId` trùng được báo không đạt.

```powershell
node apps/server/scripts/load-exam.mjs --mode=external --base-url=https://exam.example.edu --exam-id=11111111-1111-4111-8111-111111111111 --room-code=ABC234 --participants-file=C:\secure\students.json --max=400
```

Nếu Socket.IO ở máy chủ riêng, thêm `--socket-url=https://realtime.example.edu`. Với máy chủ dev trên mạng LAN dùng HTTP, thêm `--allow-http`; các URL từ xa mặc định yêu cầu HTTPS để bảo vệ cookie. Mỗi máy local có thể chạy script với URL và file cookie của mình. Nếu nhiều máy cùng phát tải vào một bài thi, con số stdout của từng máy chỉ phản ánh tải **do máy đó tạo trong lúc các máy khác đang chạy**, không phải tổng số học sinh của cả cụm; cần điều phối mốc và cộng số học sinh giữa các máy trước khi kết luận sức chứa chung.

Bài đo này kiểm tra quá trình **vào và làm bài**, không kiểm tra đợt nộp bài đồng thời hoặc tải giao diện trình duyệt. Ở mỗi mốc, toàn bộ học sinh đang hoạt động lưu một đáp án cùng lúc. Kết quả phụ thuộc số câu hỏi, cấu hình máy, mạng và tải nền; nên lặp lại gần mốc đạt với đề thi sát thực tế trước khi dùng làm chỉ tiêu vận hành.
