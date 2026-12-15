import { useEffect, useState } from 'react';

/**
 * True until an entry has painted its first frame. A newly mounted transcript entry would
 * otherwise lay out at content-visibility's 10rem placeholder until the next frame, so the
 * scroller pinned, sized its spacer, or preserved prepend scroll position from the wrong height.
 * Waiting two animation frames guarantees one full rendering update with `content-visibility:
 * visible` so `contain-intrinsic-size: auto` records the entry's real size before skipping again.
 */
export const useYoung = (fresh: boolean) => {
  const [young, setYoung] = useState(fresh);
  useEffect(() => {
    if (!young) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setYoung(false));
    });
    return () => {
      cancelAnimationFrame(first);
      if (second) cancelAnimationFrame(second);
    };
  }, [young]);
  return young;
};
