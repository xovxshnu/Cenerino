import { useCallback, useEffect, useRef } from 'react';
import type { MouseEvent, PointerEvent } from 'react';

// Long-press (450 ms without moving more than 10 px) on a row. The click that follows the
// press is swallowed, so the row's own tap action does not also run.
export function useLongPress(onLongPress: (id: string) => void, enabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef({ x: 0, y: 0 });
  const suppressClick = useRef(false);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const pointerDown = (id: string) => (event: PointerEvent<HTMLElement>) => {
    if (!enabled || (event.target as Element).closest('[data-fav]')) return;
    start.current = { x: event.clientX, y: event.clientY };
    cancel();
    timer.current = setTimeout(() => {
      timer.current = null;
      suppressClick.current = true;
      setTimeout(() => { suppressClick.current = false; }, 700);
      onLongPress(id);
    }, 450);
  };

  const listHandlers = {
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (timer.current && Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };

  return { pointerDown, listHandlers };
}
