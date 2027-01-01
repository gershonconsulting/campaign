import { useEffect, useRef, useState } from 'react';

/** Where a moving number stands after `t` (0 to 1) of its way: quick at first, slow at the end. */
export const eased = (from: number, to: number, t: number) =>
  t >= 1 ? to : Math.round(from + (to - from) * (1 - (1 - Math.max(0, t)) ** 3));

/** A number that runs up (or down) to its value. It stands still for people who asked their
 * device to reduce motion. */
export function useCountUp(value: number, ms = 900): number {
  const [shown, setShown] = useState(0),
    last = useRef(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      last.current = value;
      setShown(value);
      return;
    }
    const from = last.current,
      start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      last.current = eased(from, value, (now - start) / ms);
      setShown(last.current);
      if (now - start < ms) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return shown;
}
