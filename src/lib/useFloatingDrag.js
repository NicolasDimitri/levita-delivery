import { useEffect, useRef, useState } from 'react';
import { clampFloatingPosition, isFloatingDrag } from './floatingPosition';

export function useFloatingDrag({ initialSide = 'right', initialBottom = 255, onDrag }) {
  const [position, setPosition] = useState(() => clampFloatingPosition(
    { x: initialSide === 'left' ? 12 : window.innerWidth - 72, y: window.innerHeight - initialBottom },
    { width: window.innerWidth, height: window.innerHeight }
  ));
  const drag = useRef(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    const resize = () => setPosition(current => clampFloatingPosition(current, {
      width: window.innerWidth, height: window.innerHeight
    }));
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  function onPointerDown(event) {
    if (event.button !== 0) return;
    drag.current = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: position, moved: false };
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (isFloatingDrag(current.start, { x: event.clientX, y: event.clientY })) current.moved = true;
    if (!current.moved) return;
    onDrag?.();
    setPosition(clampFloatingPosition({
      x: current.origin.x + event.clientX - current.start.x,
      y: current.origin.y + event.clientY - current.start.y
    }, { width: window.innerWidth, height: window.innerHeight }));
  }

  function onPointerUp(event) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    suppressClick.current = drag.current.moved;
    drag.current = null;
  }

  function onPointerCancel() {
    drag.current = null;
    suppressClick.current = false;
  }

  function consumeClick() {
    const suppressed = suppressClick.current;
    suppressClick.current = false;
    return suppressed;
  }

  return { position, pointerHandlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel }, consumeClick };
}
