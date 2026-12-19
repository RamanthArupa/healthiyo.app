// React binding for the nav stack: registers a layer while `active` and
// returns a `close` function that goes through history.back().

import { useCallback, useEffect, useRef } from 'react';
import { nav, type LayerKind } from './nav';

export interface BackLayerOptions {
  id: string;
  kind: LayerKind;
  active: boolean;
  onClose: () => void;
  /** True while there is unsaved input that needs a "Discard changes?" prompt. */
  isDirty?: () => boolean;
}

export function useBackLayer({ id, kind, active, onClose, isDirty }: BackLayerOptions): () => void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;
  const pushedRef = useRef(false);

  useEffect(() => {
    if (active && !pushedRef.current) {
      pushedRef.current = true;
      nav.push({
        id,
        kind,
        onClose: () => {
          pushedRef.current = false;
          onCloseRef.current();
        },
        isDirty: () => dirtyRef.current?.() ?? false,
      });
    } else if (!active && pushedRef.current) {
      // Closed programmatically (not via popstate): drop the entry quietly, no dirty guard.
      pushedRef.current = false;
      nav.requestClose(id, { skipGuard: true });
    }
  }, [active, id, kind]);

  useEffect(
    () => () => {
      if (pushedRef.current) {
        pushedRef.current = false;
        nav.requestClose(id, { skipGuard: true });
      }
    },
    [id],
  );

  return useCallback(() => nav.requestClose(id), [id]); // our own Back/Cancel button: dirty check applies
}

/** Downward swipe on a sheet closes it (touch only). Spread onto the sheet element. */
export function useSwipeDown(onClose: () => void) {
  const startY = useRef<number | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent) => {
      startY.current = e.touches[0]?.clientY ?? null;
    },
    onTouchMove: (e: React.TouchEvent) => {
      const y = e.touches[0]?.clientY;
      if (startY.current !== null && y !== undefined && y - startY.current > 80) {
        startY.current = null;
        onClose();
      }
    },
    onTouchEnd: () => {
      startY.current = null;
    },
  };
}
