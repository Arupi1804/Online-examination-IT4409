import { useEffect, useRef, useState } from 'react';

export const fullscreenUnsupportedMessage =
  'Trình duyệt hoặc thiết bị chưa hỗ trợ toàn màn hình. Hãy dùng trình duyệt có hỗ trợ để làm bài hoặc liên hệ giáo viên.';

export function supportsExamFullscreen() {
  return (
    document.fullscreenEnabled &&
    typeof document.documentElement.requestFullscreen === 'function'
  );
}
export function isExamFullscreen() {
  return document.fullscreenElement === document.documentElement;
}

export function useExamFullscreen() {
  const [active, setActive] = useState(isExamFullscreen);
  const [entering, setEntering] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const owned = useRef(false);
  const pending = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const sync = () => setActive(isExamFullscreen());
    document.addEventListener('fullscreenchange', sync);
    sync();
    return () => {
      mounted.current = false;
      document.removeEventListener('fullscreenchange', sync);
      if (owned.current && isExamFullscreen())
        void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  async function enter() {
    if (!mounted.current || pending.current) return false;
    setError('');
    if (isExamFullscreen()) return true;
    if (!supportsExamFullscreen()) {
      setError(fullscreenUnsupportedMessage);
      return false;
    }
    pending.current = true;
    setEntering(true);
    try {
      await document.documentElement.requestFullscreen();
      if (isExamFullscreen()) {
        if (!mounted.current) {
          void document.exitFullscreen().catch(() => undefined);
          return false;
        }
        owned.current = true;
        setActive(true);
        return true;
      }
    } catch {
      // A rejected request leaves the confirmation dialog available for retry.
    } finally {
      pending.current = false;
      if (mounted.current) setEntering(false);
    }
    if (mounted.current)
      setError(
        'Chưa thể bật toàn màn hình. Bạn có thể thử lại bằng nút bên dưới.',
      );
    return false;
  }

  return { active, entering, error, enter };
}
