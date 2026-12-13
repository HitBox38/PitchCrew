import { useLayoutEffect, useState, type RefObject } from 'react';

export const usePanelSize = (
  name: string,
  initial: number,
  min: number,
  reserve: number,
  container?: RefObject<HTMLElement | null>,
) => {
  const key = 'pitchcrew-thread-' + name + '-width-v1';
  const [viewport, setViewport] = useState(window.innerWidth);
  const [saved, save] = useState(() => {
    try {
      const width = Number(localStorage.getItem(key));
      return Number.isFinite(width) && width > 0 ? width : initial;
    } catch {
      return initial;
    }
  });
  useLayoutEffect(() => {
    const region = container?.current;
    const resize = () => {
      if (!document.querySelector('.tw-rail[data-resizing]'))
        setViewport(region?.clientWidth ?? window.innerWidth);
    };
    const observer = region ? new ResizeObserver(resize) : null;
    if (region) observer?.observe(region);
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('lostpointercapture', resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('lostpointercapture', resize);
    };
  }, [container]);
  const max = Math.max(min, viewport - reserve);
  const limit = (width: number) => Math.max(min, Math.min(max, Math.round(width)));
  const change = (value: number) => {
    const width = limit(value);
    save(width);
    try {
      localStorage.setItem(key, String(width));
    } catch {
      /* Session only. */
    }
  };
  return { width: limit(saved), min, max, change, initial, limit };
};
