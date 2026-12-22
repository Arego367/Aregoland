import type { ReactNode, MouseEvent } from 'react';
import { motion } from '@/app/components/ui/motion';
import type { MotionTransition } from '@/app/components/ui/motion';
import { cn } from '@/app/components/ui/utils';

/**
 * 6735: a layer of call controls that hides without leaving the page. Hidden,
 * it only fades out and lets taps through to the call (a tap there shows it
 * again) — its buttons stay reachable by Tab and by a screen reader, and a
 * focus on one of them shows the layer again (useCallControlsAutoHide).
 */
export default function CallControlsLayer({
  shown,
  offsetY,
  transition,
  className,
  onClick,
  children,
}: {
  shown: boolean;
  /** Where the layer slides to while hidden (−20 header, 40 bottom bar). */
  offsetY: number;
  transition?: MotionTransition;
  className?: string;
  onClick?: (e: MouseEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: offsetY }}
      animate={shown ? { opacity: 1, y: 0 } : { opacity: 0, y: offsetY }}
      transition={transition}
      className={cn(className, !shown && 'pointer-events-none')}
      data-controls-hidden={shown ? undefined : 'true'}
      onClick={onClick}
    >
      {children}
    </motion.div>
  );
}
