'use client';
// Motion Primitives MorphingDialog, rebuilt in the same style (shared layoutId
// between trigger and dialog, spring morph) without the registry. Local
// changes: a controlled API, a printed-edge surface and the one allowed
// shadow (the lifted certificate).
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

const SPRING = { type: 'spring' as const, stiffness: 320, damping: 32, mass: 0.9 };

export function MorphingDialog({
  open,
  onClose,
  layoutId,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Same id as the trigger's `motion` element, so the dialog grows out of it. */
  layoutId: string;
  title: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !ref.current) return;
      const items = Array.from(ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, [tabindex]:not([tabindex="-1"])'));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [open, onClose]);

  return createPortal(
    <MotionConfig reducedMotion='user' transition={SPRING}>
      <AnimatePresence>
        {open && (
          <div className='fixed inset-0 z-50 flex items-center justify-center p-4'>
            <motion.div
              className='absolute inset-0 bg-ink/70'
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.24 }}
              onClick={onClose}
              aria-hidden
            />
            <motion.div
              ref={ref}
              layoutId={layoutId}
              role='dialog'
              aria-modal='true'
              aria-labelledby={titleId}
              tabIndex={-1}
              className='paper-surface print-edge relative max-h-[90vh] w-full max-w-lg overflow-auto rounded-popover p-6 shadow-[0_18px_40px_-12px_rgba(20,38,58,0.55)]'
              style={{ borderRadius: 10 }}
            >
              <h2 id={titleId} className='text-h3'>
                {title}
              </h2>
              {children}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </MotionConfig>,
    document.body,
  );
}
