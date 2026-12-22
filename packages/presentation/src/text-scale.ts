// Reactive root text scale for both GPU (PixiJS) and Compatibility renderers. Kept out of pixi-stage.tsx so
// Compatibility devices never download PixiJS.
import { useEffect, useState, type RefObject } from 'react';

const BASE_FONT_PX = 16;

/** Reads the document root font size relative to 16 px. Defaults to 1 outside a browser or if invalid. */
export function readTextScale(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): number {
  if (!doc?.documentElement || typeof getComputedStyle !== 'function') return 1;
  const px = parseFloat(getComputedStyle(doc.documentElement).fontSize);
  return Number.isFinite(px) && px > 0 ? px / BASE_FONT_PX : 1;
}

/** Scales a base font size by the player's text scale (200%+ supported without a 140% cap). */
export function scaleFontSize(baseSize: number, textScale: number): number {
  const safe = Number.isFinite(textScale) && textScale > 0 ? textScale : 1;
  return baseSize * safe;
}

/** Tracks root text scale reactively across Kit Shell Settings, browser text-only zoom, and user stylesheets. */
export function useTextScale(containerRef?: RefObject<HTMLElement | null>): number {
  const [scale, setScale] = useState<number>(() => readTextScale());

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const host = containerRef?.current ?? document.body;
    if (!host) return;

    const sync = () => setScale(readTextScale());
    sync();

    const probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.dataset.bgcTextProbe = '';
    Object.assign(probe.style, {
      position: 'fixed',
      top: '0',
      left: '0',
      width: '1rem',
      height: '0',
      overflow: 'hidden',
      visibility: 'hidden',
      pointerEvents: 'none',
      contain: 'layout style',
    });
    host.appendChild(probe);

    const onResize: ResizeObserverCallback = (entries) => {
      const width = entries[0]?.contentRect.width;
      const next = width && Number.isFinite(width) && width > 0 ? width / BASE_FONT_PX : readTextScale();
      setScale(next);
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(probe);
    window.addEventListener('bgc:settings', sync);

    return () => {
      ro?.disconnect();
      window.removeEventListener('bgc:settings', sync);
      probe.remove();
    };
  }, [containerRef]);

  return scale;
}
