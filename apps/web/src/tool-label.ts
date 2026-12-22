import type { HudTool } from '@boardgamecommons/core';

/**
 * Computes the accessible name (`aria-label`) for an inline `HudTool` button so that its
 * visible label (`tool.shortLabel ?? tool.label`) always appears at the start of the
 * accessible name (WCAG 2.2 SC 2.5.3, techniques G208 and G211), without duplicating
 * wording when `tool.label` already begins with the visible text.
 */
export function inlineToolAriaLabel(tool: Pick<HudTool, 'label' | 'shortLabel' | 'badge'>): string {
  const visible = (tool.shortLabel ?? tool.label).trim();
  const full = tool.label.trim();
  const badge = tool.badge?.trim();
  let base: string;
  if (!visible) base = full;
  else if (!full || full.toLowerCase() === visible.toLowerCase()) base = visible;
  else if (full.toLowerCase().startsWith(visible.toLowerCase())) base = full;
  else base = `${visible}: ${full}`;
  return badge ? `${base} ${badge}` : base;
}
