import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Maximize } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function FullscreenRequiredDialog({
  error,
  entering,
  onEnter,
}: {
  error: string;
  entering: boolean;
  onEnter(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="fullscreen-required-title"
      aria-describedby="fullscreen-required-description"
      onCancel={(event) => event.preventDefault()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border bg-card p-6 text-foreground shadow-xl backdrop:bg-foreground/60 sm:p-8"
    >
      <Maximize className="mb-4 size-8 text-primary" aria-hidden="true" />
      <h2 id="fullscreen-required-title" className="text-2xl font-semibold">
        Cần bật toàn màn hình
      </h2>
      <p
        id="fullscreen-required-description"
        className="mt-3 leading-7 text-muted-foreground"
      >
        Bạn phải giữ toàn màn hình trong suốt quá trình làm bài. Vào toàn màn
        hình để xem câu hỏi, chọn đáp án và nộp bài. Đồng hồ vẫn chạy theo thời
        gian của kỳ thi khi bạn rời toàn màn hình.
      </p>
      {error && (
        <p role="alert" className="mt-4 text-sm leading-6 text-destructive">
          {error}
        </p>
      )}
      <Button
        className="mt-6 h-auto min-h-11 w-full whitespace-normal py-3"
        disabled={entering}
        onClick={onEnter}
      >
        <Maximize aria-hidden="true" />
        {entering
          ? 'Đang bật toàn màn hình...'
          : 'Vào toàn màn hình để làm bài'}
      </Button>
      <Link
        className="mt-4 block rounded py-2 text-center text-sm text-primary underline underline-offset-4"
        to="/join"
      >
        Về trang nhập mã
      </Link>
    </dialog>
  );
}
