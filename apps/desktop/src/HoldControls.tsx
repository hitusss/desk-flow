import { useEffect, useRef } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useHoldMove } from '@desk-flow/react';
import type { HoldDirection } from '@desk-flow/react';
import { controller } from './platform';
import { Button } from './ui';

const directions = [
  { direction: 'up', label: 'Up', Icon: ArrowUp },
  { direction: 'down', label: 'Down', Icon: ArrowDown },
] as const;

export function HoldControls({ enabled }: { enabled: boolean }) {
  const { held, begin, release } = useHoldMove(controller);
  const source = useRef<(({ pointerId: number } | { key: string }) & { direction: HoldDirection }) | null>(
    null,
  );

  function end() {
    source.current = null;
    release();
  }
  const ownedPointer = (pointerId: number) =>
    source.current && 'pointerId' in source.current && source.current.pointerId === pointerId;

  useEffect(() => {
    function cancel() {
      source.current = null;
      release();
    }
    function visibility() {
      if (document.visibilityState !== 'visible') cancel();
    }
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [release]);

  function disabled(direction: HoldDirection) {
    return held ? held !== direction : !enabled;
  }

  return (
    <div className="space-y-2">
      <p className="eyebrow" id="hold-to-move">
        Hold to move
      </p>
      <div className="grid grid-cols-2 gap-2" role="group" aria-labelledby="hold-to-move">
        {directions.map(({ direction, label, Icon }) => (
          <Button
            key={direction}
            variant="outline"
            className="touch-none select-none active:bg-soft-accent"
            disabled={disabled(direction)}
            onPointerDown={(event) => {
              if (event.button !== 0 || !event.isPrimary || source.current) return;
              // Capture release even if it happens outside the button.
              event.currentTarget.setPointerCapture(event.pointerId);
              if (begin(direction)) source.current = { direction, pointerId: event.pointerId };
            }}
            onPointerMove={(event) => {
              if (!ownedPointer(event.pointerId)) return;
              if (event.pointerType === 'mouse' && !(event.buttons & 1)) {
                end();
                return;
              }
              const bounds = event.currentTarget.getBoundingClientRect();
              if (
                event.clientX < bounds.left ||
                event.clientX > bounds.right ||
                event.clientY < bounds.top ||
                event.clientY > bounds.bottom
              )
                end();
            }}
            onPointerUp={(event) => {
              if (ownedPointer(event.pointerId)) end();
            }}
            onPointerCancel={(event) => {
              if (ownedPointer(event.pointerId)) end();
            }}
            onLostPointerCapture={(event) => {
              if (ownedPointer(event.pointerId)) end();
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              end();
            }}
            onKeyDown={(event) => {
              if (event.key !== ' ' && event.key !== 'Enter') return;
              event.preventDefault();
              if (!event.repeat && !source.current && begin(direction))
                source.current = { direction, key: event.key };
            }}
            onKeyUp={(event) => {
              if (source.current && 'key' in source.current && source.current.key === event.key) {
                event.preventDefault();
                end();
              }
            }}
            onBlur={() => {
              if (source.current?.direction === direction) end();
            }}
          >
            <Icon aria-hidden /> {label}
          </Button>
        ))}
      </div>
    </div>
  );
}
