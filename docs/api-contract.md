# REST API contract

Base URL: `/api/v1`. Request/response, role và mã lỗi của từng endpoint nằm trong `openapi.yaml` (nguồn chính, dùng để dựng mock). File này ghi các quy tắc nghiệp vụ mà schema không diễn tả được. Quy ước chung trong `CONTRACT.md`. TV2 viết, TV1 duyệt.

## Endpoint

| Nhóm    | Endpoint                                                                                                                     | Chủ |
| ------- | ---------------------------------------------------------------------------------------------------------------------------- | --- |
| Auth    | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`                                               | TV1 |
| Câu hỏi | `GET/POST /questions`, `POST /questions/import`, `GET/PUT/DELETE /questions/:id`                                             | TV2 |
| Kỳ thi  | `GET/POST /exams`, `POST /exams/join`, `GET/PUT/DELETE /exams/:id`, `POST /exams/:id/publish`                                | TV2 |
| Bài làm | `POST /exams/:id/attempts`, `PUT /attempts/:id/answers/:questionId`, `POST /attempts/:id/submit`, `GET /attempts/:id/result` | TV2 |
| Kết quả | `GET /exams/:id/results`, `GET /exams/:id/stats`, `GET /exams/:id/export?format=xlsx\|pdf`                                   | TV2 |

Phần auth do TV2 phác thảo để frontend dựng mock; TV1 có quyền sửa khi triển khai.

## Quyền

- Sai role → 403 `FORBIDDEN`. Đúng role nhưng tài nguyên không thuộc mình (câu hỏi, kỳ thi của giáo viên khác; bài làm của thí sinh khác) → 404 `NOT_FOUND`, không tiết lộ tài nguyên có tồn tại.
- ADMIN chưa có endpoint riêng trong v1.

## Mã HTTP cho lỗi nghiệp vụ

- 409: xung đột trạng thái dữ liệu — `EMAIL_TAKEN`, `QUESTION_IN_USE`, `EXAM_NOT_EDITABLE`, `ATTEMPT_LIMIT_REACHED`, `ATTEMPT_ALREADY_SUBMITTED`, `ATTEMPT_NOT_SUBMITTED`.
- 422: sai thời điểm — `EXAM_NOT_STARTED`, `EXAM_ENDED`, `SUBMIT_TOO_LATE`.
- 422 `VALIDATION_FAILED`: publish kỳ thi DRAFT chưa có câu hỏi.

## Câu hỏi

- Câu hỏi nằm trong kỳ thi khác DRAFT (`inUse: true`) bị khóa sửa/xóa để kết quả cũ không đổi. Muốn sửa thì tạo câu mới.
- Chống sửa chen ngang lúc publish: sửa câu hỏi khóa dòng `questions` bằng `SELECT … FOR UPDATE` rồi mới kiểm tra `inUse`, trong cùng transaction với phần ghi. Publish (và mọi thao tác đưa kỳ thi ra khỏi DRAFT) phải khóa các câu hỏi của kỳ thi bằng `FOR SHARE` trước khi đổi trạng thái. Publish xong trước thì lệnh sửa đang chờ nhận 409 `QUESTION_IN_USE`; sửa xong trước thì publish chờ rồi chạy tiếp.
- Câu hỏi nằm trong bất kỳ kỳ thi nào (kể cả DRAFT) không xóa được.
- Sửa câu hỏi thay toàn bộ đáp án; `options[].id` cũ không còn dùng được.

## Kỳ thi

- Vòng đời: `POST /exams` tạo DRAFT → `POST /exams/:id/publish` chuyển SCHEDULED (mở phòng chờ) → giáo viên gửi `exam:start` qua WebSocket chuyển RUNNING, server đặt `startTime = now`, `endTime = now + durationSec` → hết giờ hoặc giáo viên xác nhận kết thúc sớm qua `exam:end` chuyển ENDED. Kỳ thi tiếp tục chạy nếu mọi bài đã mở đều được nộp trước hạn. Kết thúc sớm cập nhật `endTime` theo giờ database, chặn vào muộn và thi lại, giữ nguyên điểm các bài đã nộp.
- Xóa bản nháp bằng `DELETE /exams/:examId`. Chỉ chủ sở hữu được xóa kỳ thi ENDED bằng `DELETE /exams/:examId?confirmEnded=true` sau khi xác nhận xóa vĩnh viễn. Sai trạng thái hoặc còn bài IN_PROGRESS cần khôi phục trả 409 `EXAM_NOT_EDITABLE`. Thành công trả 204 và xóa bài làm, điểm, đáp án đã chọn, nhật ký giám sát và liên kết đề trong một transaction. Giữ tài khoản, câu hỏi và lựa chọn gốc. Các đề còn lại tiếp tục quyết định quyền sửa/xóa câu hỏi.
- Sửa chỉ khi DRAFT. Khi SCHEDULED, RUNNING hoặc ENDED, sửa cấu hình hoặc danh sách câu hỏi trả 409 `EXAM_NOT_EDITABLE`.
- Khi tạo hoặc sửa kỳ thi, điểm mỗi câu từ 0.01 đến 100 và có tối đa hai chữ số thập phân. Điểm không hợp lệ trả 400 `VALIDATION_FAILED` với `details[].field = questions.<index>.points`.
- Sửa, xóa và publish kỳ thi khóa dòng `exams` bằng `SELECT … FOR UPDATE` rồi mới kiểm tra trạng thái cho phép, nên không thể sửa chen ngang lúc publish.
- Tạo và sửa kỳ thi kiểm tra các câu hỏi được chọn bằng `SELECT … FOR SHARE` trong cùng transaction với bước ghi (thứ tự khóa: kỳ thi rồi câu hỏi, giống publish). Câu hỏi bị xóa trước đó trả 400 `VALIDATION_FAILED` với `details[].field = questions.<index>.questionId`; lệnh xóa đến sau phải chờ rồi nhận 409 `QUESTION_IN_USE`. Server sinh `roomCode` ngẫu nhiên theo `RoomCode` và thử lại khi trùng.
- DRAFT có thể chưa có câu hỏi. Publish chỉ khi DRAFT và có ít nhất một câu hỏi; sai trạng thái trả 409 `EXAM_NOT_EDITABLE`, DRAFT chưa có câu hỏi trả 422 `VALIDATION_FAILED` và giữ nguyên trạng thái DRAFT. Sau khi publish, không được sửa cấu hình hoặc danh sách câu hỏi.
- `endTime` là mốc chung của cả kỳ thi (thi đồng loạt): thí sinh vào muộn vẫn kết thúc cùng lúc.

## Bài làm

- `POST /exams/:id/attempts` là idempotent khi đang có bài IN_PROGRESS: trả lại bài đó (200) với cùng thứ tự xáo trộn (seed lưu ở `attempts.shuffle_seed`). Client gọi lại endpoint này khi tải lại trang.
- Bắt đầu bài mới (201) chỉ khi kỳ thi RUNNING và chưa quá `endTime`: DRAFT hoặc không tồn tại trả 404 `NOT_FOUND`, SCHEDULED trả 422 `EXAM_NOT_STARTED`, ENDED hoặc quá `endTime` trả 422 `EXAM_ENDED`, đã dùng hết `maxAttempts` trả 409 `ATTEMPT_LIMIT_REACHED`.
- Bắt đầu khóa dòng `exams` bằng `FOR SHARE` trong cùng transaction với bước tạo bài. Bài làm của thí sinh được đọc bằng một câu truy vấn, nên bài IN_PROGRESS và số lượt đã dùng là cùng một thời điểm. Hai request bắt đầu đồng thời chỉ tạo một bài (unique index một bài IN_PROGRESS mỗi thí sinh); request thua thử lại và trả bài vừa tạo (200).
- Đề gửi cho thí sinh không có `isCorrect` và `explanation`.
- Autosave ghi đè lựa chọn của một câu; mảng rỗng xóa câu trả lời (câu đó không còn tính vào `answeredCount`). UUID không phân biệt hoa thường. Câu không thuộc kỳ thi trả 404 `NOT_FOUND`; lựa chọn không thuộc câu trả 400 `VALIDATION_FAILED` với `details[].field = selectedOptionIds.<index>`; SINGLE/TRUE_FALSE chọn quá một đáp án trả 400 với `field = selectedOptionIds`.
- Autosave nhận đến `endTime` (sau đó 422 `EXAM_ENDED`). Nộp thủ công nhận đến `endTime + 5 giây`, sau đó `SUBMIT_TOO_LATE`; bài chưa nộp được server tự nộp (AUTO_SUBMITTED, TV3). Thời điểm so sánh là giờ PostgreSQL đọc bằng `clock_timestamp()` sau khi đã lấy khóa (không dùng `now()`, vốn cố định từ lúc transaction bắt đầu), nên request phải chờ khóa vượt qua mốc hạn vẫn bị từ chối.
- Autosave và mọi kiểu nộp (REST, `attempt:force_submit`, worker tự nộp) khóa dòng `attempts` bằng `SELECT … FOR UPDATE` rồi mới kiểm tra IN_PROGRESS, nên không có đáp án nào được ghi sau khi chấm. Bài đã được nộp trước thì autosave hoặc lệnh nộp đang chờ nhận 409 `ATTEMPT_ALREADY_SUBMITTED`.
- Nộp/chấm idempotent: một bài chỉ chuyển khỏi IN_PROGRESS một lần.
- Sau khi transaction commit, autosave phát `monitor:student_update` và nộp qua REST phát `attempt:submitted` + `monitor:student_update` (qua gateway của TV3). Lỗi phát WebSocket chỉ ghi log, request vẫn thành công.

## Chấm điểm

- Một câu được trọn điểm khi tập đáp án chọn trùng khớp tập đáp án đúng; ngược lại 0 điểm. Không có điểm từng phần cho MULTIPLE.
- `score` = tổng điểm câu đúng, `maxScore` = tổng `points` của kỳ thi; làm tròn 2 chữ số.
- Luật này chỉ nằm ở `gradeAttempt()` (`apps/server/src/modules/attempts/services/grading.ts`, TV2). Nộp bài qua REST và auto/force submit của realtime đều gọi hàm này với dữ liệu đọc trong transaction của mình; không module nào tự viết lại cách chấm.
- Thí sinh thấy điểm và tiến độ ngay khi nộp. `answeredCount` đếm số câu có ít nhất một lựa chọn được lưu, còn `questionCount` là tổng số câu của kỳ thi. Đáp án đúng và lời giải chỉ hiện sau khi kỳ thi ENDED.
- `GET /attempts/:id/result` dành cho thí sinh chủ bài làm và giáo viên chủ kỳ thi; người khác nhận 404, bài còn IN_PROGRESS trả 409 `ATTEMPT_NOT_SUBMITTED`. Với thí sinh, `questions` là null cho đến khi kỳ thi ENDED; giáo viên luôn thấy đầy đủ. Câu hỏi theo thứ tự gốc của kỳ thi, `earnedPoints` tính bằng `gradeAttempt()`.

## Thống kê

- `GET /exams/:id/results` và `GET /exams/:id/stats` chỉ dành cho giáo viên chủ kỳ thi; giáo viên khác nhận 404. Có thể gọi cả khi kỳ thi đang RUNNING.
- `results` liệt kê mọi bài làm, kể cả IN_PROGRESS (`score`, `submittedAt` là null và luôn xếp cuối khi sắp theo điểm hoặc thời điểm nộp).
- `stats` chỉ tính bài đã nộp. Thí sinh làm nhiều lần thì lấy bài điểm cao nhất; bằng điểm thì lấy bài làm nhanh hơn (`submittedAt - startedAt`, so sánh đến mili giây; `durationSec` chỉ làm tròn để hiển thị). `average`, `median`, `highest`, `lowest`, `distribution`, `questions` và `leaderboard` đều tính trên các bài được chọn này (mỗi thí sinh một bài); `attemptCount` và `submittedCount` đếm mọi bài.
- `distribution`: 10 khoảng theo % của `maxScore`, điểm tối đa nằm ở khoảng 90–100%.
- `questions[].answeredCount` là số bài có trả lời câu đó; `correctRate` = số bài đúng hoàn toàn / `studentCount` (0 khi chưa có ai nộp), làm tròn 2 chữ số. Đúng/sai theo `gradeAttempt()`.
- Bảng xếp hạng: top 10 theo điểm giảm dần, hòa điểm thì ai làm nhanh hơn xếp trên.
- Các số liệu được đọc trong một transaction REPEATABLE READ nên khớp nhau dù có bài đang được nộp.

## Import Excel

- Định dạng cột mô tả trong `openapi.yaml` (`POST /questions/import`). Import tất cả hoặc không: một dòng lỗi thì không tạo câu nào, trả danh sách lỗi theo số dòng.
- Tên cột không phân biệt hoa thường; bắt buộc có `type`, `content`, `optionA`, `optionB`, `correct`. Dòng trống bị bỏ qua. Ô số được đọc thành chữ.
- Mỗi dòng được kiểm tra bằng `QuestionInput` (như khi tạo câu hỏi thủ công). Lỗi trả `details[].field = rows[<số dòng Excel>].<cột>`; lỗi số đáp án đúng hoặc chữ cái trong `correct` không có lựa chọn tương ứng báo ở cột `correct`, thiếu lựa chọn báo ở `options`.
- Lỗi của cả file (không có file, không phải .xlsx, quá 2 MB, giải nén ra quá 10 MB, thiếu cột, trùng cột kể cả khác hoa thường, không có câu nào, quá 500 câu) trả 400 với `field = file`. Qua nginx, body quá 3 MB bị chặn trước với 413 cùng dạng lỗi JSON.

## Export

- `GET /exams/:id/export?format=xlsx|pdf` chỉ dành cho giáo viên chủ kỳ thi. Một dòng mỗi bài làm (kể cả IN_PROGRESS): STT, họ tên, email, trạng thái, điểm, điểm tối đa, số câu đã trả lời, số vi phạm, bắt đầu, nộp lúc. Sắp theo điểm giảm dần, bằng điểm theo tên, bài chưa có điểm ở cuối.
- Thời gian hiển thị theo giờ Việt Nam (`Asia/Ho_Chi_Minh`). PDF nhúng font DejaVu Sans để hiển thị tiếng Việt. Tên file `bang-diem-<roomCode>.<format>`.
