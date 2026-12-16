/** 文字缩放辅助：base 字号按 textZoom/100 缩放。 */
export function scaledFont(zoom: number, base: number): number {
  const z = Number.isFinite(zoom) ? zoom : 100;
  return Math.max(10, Math.round(base * (z / 100)));
}
