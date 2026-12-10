export const fullscreenUnsupportedMessage =
  'Trình duyệt hoặc thiết bị chưa hỗ trợ toàn màn hình. Hãy dùng trình duyệt có hỗ trợ để làm bài hoặc liên hệ giáo viên.';

export function supportsExamFullscreen() {
  return (
    document.fullscreenEnabled &&
    typeof document.documentElement.requestFullscreen === 'function'
  );
}
