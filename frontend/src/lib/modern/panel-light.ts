/** Pointer position in the panel's CSS coordinates, including the app's root zoom. */
export function panelLight(x: number, y: number, width: number, height: number) {
  const outside = Math.max(0, -x, x - width);
  const edge = y - height;
  if (outside >= 175 || y < -175 || edge >= 175 || !width || !height) return null;
  const reach = edge > 0 ? 48 : Math.min(165, height * 0.77);
  return {
    x, y,
    poolX: Math.max(0, Math.min(width, x)),
    power: Math.exp(-((outside / 94) ** 2) - (edge / reach) ** 2),
  };
}
