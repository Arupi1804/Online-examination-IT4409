import type { QuestionInput } from '@online-exam/shared';

// Stable IDs preserve the question and its options when this seed runs again.
export const DEMO_QUESTIONS = [
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000001',
    type: 'SINGLE',
    content: 'Phương thức HTTP nào thường dùng để lấy dữ liệu từ máy chủ?',
    explanation: 'GET yêu cầu máy chủ trả về dữ liệu của tài nguyên.',
    options: [
      { content: 'GET', isCorrect: true },
      { content: 'POST', isCorrect: false },
      { content: 'PATCH', isCorrect: false },
      { content: 'DELETE', isCorrect: false },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000002',
    type: 'SINGLE',
    content: 'Mã trạng thái HTTP nào báo thiếu thông tin xác thực hợp lệ?',
    explanation:
      '401 Unauthorized cho biết máy chủ cần thông tin xác thực hợp lệ.',
    options: [
      { content: '200', isCorrect: false },
      { content: '401', isCorrect: true },
      { content: '404', isCorrect: false },
      { content: '500', isCorrect: false },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000003',
    type: 'SINGLE',
    content: 'Giá trị Content-Type nào thường dùng khi gửi dữ liệu JSON?',
    explanation: 'application/json cho biết nội dung HTTP có định dạng JSON.',
    options: [
      { content: 'text/html', isCorrect: false },
      { content: 'text/plain', isCorrect: false },
      { content: 'application/json', isCorrect: true },
      { content: 'image/png', isCorrect: false },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000004',
    type: 'SINGLE',
    content: 'Phần tử HTML nào dùng để tạo siêu liên kết?',
    explanation: 'Phần tử <a> dùng thuộc tính href để chỉ đích của liên kết.',
    options: [
      { content: '<p>', isCorrect: false },
      { content: '<img>', isCorrect: false },
      { content: '<span>', isCorrect: false },
      { content: '<a>', isCorrect: true },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000005',
    type: 'MULTIPLE',
    content: 'Những mã trạng thái HTTP nào thuộc nhóm phản hồi thành công?',
    explanation: 'Các mã từ 200 đến 299 thuộc nhóm phản hồi thành công.',
    options: [
      { content: '200 OK', isCorrect: true },
      { content: '201 Created', isCorrect: true },
      { content: '404 Not Found', isCorrect: false },
      { content: '500 Internal Server Error', isCorrect: false },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000006',
    type: 'MULTIPLE',
    content:
      'Những công nghệ nào thường dùng trực tiếp để xây dựng giao diện web trong trình duyệt?',
    explanation:
      'HTML tạo cấu trúc, CSS định dạng và JavaScript xử lý tương tác.',
    options: [
      { content: 'HTML', isCorrect: true },
      { content: 'CSS', isCorrect: true },
      { content: 'JavaScript', isCorrect: true },
      { content: 'PostgreSQL', isCorrect: false },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000007',
    type: 'MULTIPLE',
    content: 'JSON biểu diễn trực tiếp được những kiểu giá trị nào dưới đây?',
    explanation: 'JSON hỗ trợ số, boolean và mảng.',
    options: [
      { content: 'Số', isCorrect: true },
      { content: 'Hàm JavaScript', isCorrect: false },
      { content: 'Giá trị boolean', isCorrect: true },
      { content: 'Mảng', isCorrect: true },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000008',
    type: 'TRUE_FALSE',
    content: 'HTTPS mã hóa dữ liệu truyền giữa trình duyệt và máy chủ.',
    explanation: 'HTTPS sử dụng TLS để bảo vệ dữ liệu trên đường truyền.',
    options: [
      { content: 'Đúng', isCorrect: true },
      { content: 'Sai', isCorrect: false },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000009',
    type: 'TRUE_FALSE',
    content: 'HTTP 404 thuộc nhóm mã trạng thái thành công.',
    explanation:
      '404 thuộc nhóm 4xx và báo rằng tài nguyên không được tìm thấy.',
    options: [
      { content: 'Đúng', isCorrect: false },
      { content: 'Sai', isCorrect: true },
    ],
  },
  {
    id: '0a2a1028-5b01-4c36-8b6c-000000000010',
    type: 'TRUE_FALSE',
    content:
      'WebSocket cho phép máy chủ gửi dữ liệu đến trình duyệt qua kết nối đang mở.',
    explanation:
      'WebSocket hỗ trợ truyền dữ liệu hai chiều trên cùng một kết nối.',
    options: [
      { content: 'Đúng', isCorrect: true },
      { content: 'Sai', isCorrect: false },
    ],
  },
] satisfies (QuestionInput & { id: string })[];
