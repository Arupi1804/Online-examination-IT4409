# Đưa Online Examination lên Render và Neon

Mục tiêu là một link HTTPS dùng chung cho giáo viên và thí sinh. Render chạy Node.js trực tiếp từ thư mục gốc. Express phục vụ bản build React, API và Socket.IO trên cùng tên miền. Neon giữ dữ liệu PostgreSQL. Render Key Value giữ phiên đăng nhập và trạng thái phòng tạm thời. Sau khi deploy, có thể tắt máy cá nhân.

## 1. Đẩy nhánh triển khai lên GitHub

Trong PowerShell ở thư mục gốc, chạy `git status --short --branch`. Kiểm tra nhánh là `dev-deploy`. Nếu chưa commit các thay đổi triển khai, chạy lần lượt các lệnh sau.

```powershell
git add -- apps/server/src/app.ts apps/server/src/index.ts apps/server/tests/integration/client-hosting.test.ts render.yaml docs/deploy-render.md
git diff --cached --stat
git commit -m "Serve React and Socket.IO from one Render web service"
git push -u origin dev-deploy
```

Nếu đã commit, chỉ cần lệnh push. Trên GitHub, chọn nhánh `dev-deploy` và kiểm tra có `render.yaml` ở thư mục gốc. Giữ `.env` ở máy cá nhân. Các lệnh trên không yêu cầu merge vào `dev` hay `main`.

## 2. Tạo PostgreSQL miễn phí trên Neon

1. Đăng nhập [Neon Console](https://console.neon.tech/), chọn **New project** trong gói **Free**. Đặt tên tùy ý, ví dụ `it4409-exam`. Ưu tiên PostgreSQL 16 và AWS Singapore nếu có.
2. Mở **SQL Editor**. Chọn nhánh mặc định của Neon và một database mới, trống, ví dụ `neondb`. Nhánh Neon và nhánh Git là hai khái niệm riêng.
3. Mở [001_schema.sql](../database/init/001_schema.sql), sao chép toàn bộ nội dung vào SQL Editor rồi bấm **Run**. Khi thành công, xóa nội dung trong ô soạn thảo, dán [002_exam_core.sql](../database/init/002_exam_core.sql) và chạy tiếp. Mỗi file chỉ chạy một lần trên cùng database. Không chạy lại khi chỉ cập nhật giao diện hoặc backend.
4. Chạy câu lệnh kiểm tra bên dưới. Cả ba cột phải trả về `true`.

```sql
SELECT to_regclass('public.users') IS NOT NULL AS users_ok,
       to_regclass('public.attempts') IS NOT NULL AS attempts_ok,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'options'
           AND column_name = 'order_index'
       ) AS exam_core_ok;
```

5. Bấm **Connect**, chọn đúng nhánh và database vừa dùng. Có thể giữ **Connection pooling** bật. Sao chép chuỗi bắt đầu bằng `postgresql://`, giữ các tham số SSL. Chỉ lấy giá trị URL, bỏ phần `psql`, `DATABASE_URL=` và dấu nháy bao ngoài nếu có. Dán trực tiếp vào Render ở bước 3. URL này chứa mật khẩu, tránh đưa vào ảnh chụp, Git hoặc tin nhắn.

Database mới chưa có tài khoản, đề thi và dữ liệu trên máy cá nhân. Dự án dùng SQL để tạo schema. Lệnh `prisma generate` trong quá trình build chỉ tạo Prisma Client.

## 3. Tạo dịch vụ bằng Render Blueprint

1. Mở [Render Dashboard](https://dashboard.render.com/), chọn **New → Blueprint**. Kết nối GitHub và chọn **Connect** ở repository `Online-examination-IT4409`. Nếu chưa thấy repository của nhóm, kiểm tra quyền truy cập repository của ứng dụng Render trên GitHub.
2. Đặt tên Blueprint, ví dụ `it4409-demo`. Chọn **Branch** là `dev-deploy`, **Blueprint Path** là `render.yaml`. Render đọc file [render.yaml](../render.yaml) từ gốc repository.
3. Nhập chuỗi kết nối Neon vào **DATABASE_URL** khi Render yêu cầu. Kiểm tra danh sách bên dưới trước khi nhấn **Deploy Blueprint**.

| Tài nguyên                | Loại              | Region    | Plan |
| ------------------------- | ----------------- | --------- | ---- |
| online-examination-it4409 | Web Service, Node | Singapore | Free |
| it4409-sessions           | Key Value         | Singapore | Free |

Tên thực tế có thể có hậu tố. Không tạo thêm Render Postgres hay Static Site. Nếu hệ thống hiện chi phí, dừng ở màn hình xem trước và kiểm tra gói. Mỗi workspace chỉ có một Key Value miễn phí. Nếu đã dùng suất đó cho ứng dụng khác, không xóa dịch vụ đang dùng. Nếu Render yêu cầu xác minh thẻ, liên hệ hỗ trợ Render hoặc nhờ thành viên có tài khoản phù hợp triển khai từ repository của nhóm.

4. Mở **Web Service → Logs**. Khi thấy `API listening on` và trạng thái **Live**, mở link HTTPS ở đầu trang Web Service. Gửi link này cho người dùng. Đường dẫn kiểm tra là `/api/v1/health`, kết quả mong đợi là `{"data":{"status":"ok"}}`. Đây là kiểm tra HTTP, cần thử đăng nhập và phòng thi để xác nhận toàn bộ hệ thống.

### Render tự cấu hình gì?

- **Build** chạy `pnpm install --frozen-lockfile --prod=false && pnpm build` tại gốc monorepo. **Start** chạy `node apps/server/dist/apps/server/src/index.js`. Phiên bản Node lấy từ `.node-version`.
- `SERVE_CLIENT=true` bật phục vụ `apps/client/dist`. Render cấp `PORT` và `RENDER_EXTERNAL_URL`. Backend dùng URL này để kiểm tra nguồn gửi yêu cầu HTTP và Socket.IO.
- Blueprint tự tạo `SESSION_SECRET`, kết nối `REDIS_URL` qua mạng nội bộ và bật `APP_ENV=prod`, `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY_HOPS=1`.
- Để trống cấu hình bổ sung cho `CLIENT_ORIGIN`, `VITE_API_URL` và `VITE_REALTIME_URL` khi dùng tên miền mặc định. Không nhập địa chỉ localhost lên Render. Nếu dùng tên miền riêng, đặt `CLIENT_ORIGIN` bằng địa chỉ HTTPS của tên miền đó và truy cập nhất quán qua địa chỉ này.
- Trên máy cá nhân, tiếp tục dùng `pnpm dev` hoặc Docker Compose như trước. Không cần thay đổi `.env` local.

## 4. Khởi tạo Admin và cấp quyền giáo viên

Nếu website đã chạy, chỉ cần deploy phiên bản có trang Admin lên Web Service hiện tại. Giữ nguyên Neon và Key Value. Không chạy lại SQL, không tạo Blueprint mới.

1. Mở **Web Service → Environment** trên Render. Thêm `ADMIN_EMAIL` là email của bạn chưa có trong bảng người dùng và `ADMIN_PASSWORD` là mật khẩu riêng từ 8 đến 72 ký tự. Lưu biến và deploy. Nếu chạy local, khai báo hai biến trong `.env` ở gốc rồi khởi động lại backend. Giữ bí mật các giá trị này, không dùng tiền tố `VITE_`.
2. Khi khởi động, nếu chưa có quản trị viên và email còn trống, backend tạo tài khoản `ADMIN`. Dòng log `Initial admin created` xác nhận thành công. Nếu thấy `ADMIN_EMAIL already in use`, hãy chọn email khác. Nếu bỏ trống cả hai biến, ứng dụng vẫn chạy và bỏ qua bước này.
3. Đăng nhập tại `/login` bằng thông tin vừa đặt. Hệ thống đưa bạn tới `/admin`. Sau khi xác nhận đăng nhập được, xóa cả hai biến khỏi Render và lưu lại. Tài khoản vẫn nằm trên Neon. Khi đã có Admin, thay đổi biến môi trường sẽ không tạo thêm Admin hay đặt lại mật khẩu. Dùng **Đổi mật khẩu** trên trang quản trị và đăng nhập lại bằng mật khẩu mới.
4. Chọn **Tạo giáo viên** để tạo tài khoản mới. Với tài khoản đã tự đăng ký, tìm theo tên hoặc email, kiểm tra đúng người rồi bấm **Cấp quyền giáo viên** và xác nhận. **Thu hồi quyền** đưa giáo viên về vai trò thí sinh và giữ nguyên dữ liệu đã tạo.
5. Người được đổi quyền cần đăng nhập lại. Hệ thống chặn đổi quyền đối với quản trị viên, người có bài thi đang làm và giáo viên sở hữu kỳ thi đang chạy. Chờ kỳ thi kết thúc trước khi thay đổi. Trang đăng ký công khai chỉ tạo thí sinh.

## 5. Kiểm tra trước khi demo

1. Giáo viên tạo câu hỏi, tạo kỳ thi và lấy mã phòng. Thí sinh mở `/join` ở cửa sổ ẩn danh hoặc điện thoại rồi nhập mã.
2. Kiểm tra giáo viên thấy thí sinh trong phòng. Bắt đầu thi và xác nhận đồng hồ chạy. Chọn đáp án, chờ lưu rồi tải lại trang làm bài để kiểm tra khôi phục.
3. Nộp bài và đối chiếu kết quả của hai bên. Không push bản cập nhật trong lúc đang thi vì deploy lại có thể ngắt kết nối.
4. Mở trang và đăng nhập trước buổi demo vài phút. Sau 15 phút không có lưu lượng đến, Render Free có thể ngủ. Khi đó tác vụ tự nộp của server cũng tạm dừng và sẽ rà soát lại khi server khởi động. Key Value Free mất dữ liệu khi dịch vụ này khởi động lại. Dữ liệu đã lưu ở Neon vẫn còn.

## Xử lý sự cố

| Hiện tượng                                          | Việc cần kiểm tra                                                                                                                                                                       |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Không tìm thấy Blueprint hoặc `pnpm-workspace.yaml` | Kiểm tra nhánh trên GitHub và đường dẫn `render.yaml`. Dùng thư mục gốc của repo.                                                                                                       |
| `Server bootstrap failed`                           | Kiểm tra kết quả SQL bước 2, database trong URL, trạng thái Key Value và log trước dòng báo lỗi. Sau khi sửa URL, lưu biến trong **Web Service → Environment** và deploy lại.           |
| Đăng nhập lỗi 403 hoặc bị đưa về trang đăng nhập    | Mở đúng link HTTPS của Web Service. Bỏ `CLIENT_ORIGIN` tự đặt sai, kiểm tra cookie và đăng nhập lại.                                                                                    |
| Giao diện mở được nhưng không vào phòng             | Kiểm tra Key Value, tab Network với `/socket.io/`, URL và trạng thái đăng nhập. Không đặt URL API hoặc Socket.IO trỏ về máy cá nhân.                                                    |
| Đăng nhập vẫn là thí sinh                           | Kiểm tra email và vai trò trên trang Admin rồi đăng xuất và đăng nhập lại.                                                                                                              |
| Không còn suất Key Value Free                       | Nếu workspace đã có dịch vụ khác, giữ nguyên dữ liệu của dịch vụ đó. Nhờ thành viên có suất Free trống triển khai hoặc dùng một Redis riêng và sửa cấu hình Blueprint trước khi deploy. |

Tham khảo [Render Blueprint](https://render.com/docs/infrastructure-as-code), [Render Free](https://render.com/docs/free), [kết nối Neon](https://neon.com/docs/connect/connect-from-any-app) và [hạn mức Neon](https://neon.com/pricing).
