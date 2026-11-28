// Chart colours: the series colours of the person's palette read against their theme, and a heat cell's accent share.

import { useMemo } from 'preact/hooks';
import { useApp } from '../store.ts';
import { CHART_HEAT, HEAT_FILL, palette, pointColors, theme } from '../themes.ts';

/** `n` series colours, repeating the palette when there are more series than colours. */
export function useSeriesColors(n: number): string[] {
  const themeKey = useApp((s) => s.config?.appearance.theme ?? 'dusk');
  const paletteKey = useApp((s) => s.config?.appearance.palette ?? 'ember');
  return useMemo(() => {
    const c = pointColors(palette(paletteKey), theme(themeKey));
    return Array.from({ length: n }, (_, i) => c[i % c.length]!);
  }, [n, themeKey, paletteKey]);
}

/** A heatmap cell's accent share, in percent: from the faintest fill to the fullest (HEAT_FILL). */
export function heatFill(share: number): number {
  const [low, high] = HEAT_FILL;
  return Math.round((low + share * (high - low)) * 100);
}

/**
 * A question chart's cell fill, in percent of the accent (CHART_HEAT). The share goes in by its square root, so a day
 * with one entry beside a day with twenty still shows.
 */
export function chartHeat(share: number): number {
  const [low, high] = CHART_HEAT;
  return Math.round((low + Math.sqrt(Math.max(0, Math.min(1, share))) * (high - low)) * 100);
}
