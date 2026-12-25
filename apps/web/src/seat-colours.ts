// The players' colours as the game shows them, for the panels around the table: a seat is the same colour in both.
import { SEAT_SHAPES, type SeatId } from '@boardgamecommons/core';
import { useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (c: number[]) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How light a mark must be to stand 4.5:1 off the darkest panels, and how dark off the lightest. */
const LIGHTEST = 0.25;
const DARKEST = 0.16;

/** `hex`, or the nearest tint of it that shows on a dark panel, or shade that shows on a light one: a black stone's colour is unseen on black. */
export function readableOn(dark: boolean, hex: string): string {
  const from = rgb(hex);
  const to = dark ? 255 : 0;
  for (let t = 0; t < 1; t += 0.04) {
    const c = from.map((v) => Math.round(v + (to - v) * t));
    if (dark ? luminance(c) >= LIGHTEST : luminance(c) <= DARKEST) return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
  return dark ? '#ffffff' : '#000000';
}

/** Whether a page that scrolls writes in light ink; one that fits its window is always dark. The browser reads the colour, which a site may give in any form. */
function darkPage(): boolean {
  const g = document.createElement('canvas').getContext('2d')!;
  g.fillStyle = getComputedStyle(document.body).color;
  g.fillRect(0, 0, 1, 1);
  return luminance([...g.getImageData(0, 0, 1, 1).data].slice(0, 3)) > 0.3;
}

/** Sets --bgc-seat-N for a table to what its game says. The game may be anyone's, so only a plain colour is taken from it. */
export function useSeatColours(seats: SeatId[] | undefined, colours: Record<SeatId, string> | undefined, immersive: boolean): CSSProperties | undefined {
  const [dark, setDark] = useState(true);
  useLayoutEffect(() => setDark(immersive || darkPage()), [colours, immersive]);
  const said = JSON.stringify(colours ?? null);
  return useMemo(() => {
    const own = (seats ?? []).slice(0, SEAT_SHAPES.length).flatMap((seat, i) => {
      const colour: unknown = colours?.[seat];
      return typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour) ? [[`--bgc-seat-${i}`, readableOn(dark, colour)]] : [];
    });
    return own.length ? (Object.fromEntries(own) as CSSProperties) : undefined;
  }, [said, seats?.length, dark]);
}
