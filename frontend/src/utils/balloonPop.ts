export const BALLOON_FIELD = { width: 400, height: 358, x: 200, y: 322 }
export const BALLOON_RADIUS = { x: 14, y: 17 }
export const BALLOON_SWEEP_LIMIT = 48
export const BALLOON_POINTER_LENGTH = 34

const rows = [
  { y: 250, angles: [-34, 3, 35] },
  { y: 203, angles: [-36, -4, 33] },
  { y: 156, angles: [-32, 2, 37] },
  { y: 109, angles: [-35, -2, 34] },
  { y: 62, angles: [-34, 1, 35] },
]

export const BALLOON_MAX_SCORE = rows.length
export const balloons = rows.flatMap(({ y, angles }) => angles.map((angle, lane) => ({
  x: BALLOON_FIELD.x + (BALLOON_FIELD.y - y) * Math.tan(angle * Math.PI / 180),
  y,
  lane,
})))

export function balloonShotDirection(angle: number) {
  const radians = angle * Math.PI / 180
  return { x: Math.sin(radians), y: -Math.cos(radians) }
}

export function getBalloonHits(angle: number) {
  const direction = balloonShotDirection(angle)
  // Scale the ray and each target to a unit circle to find where the tip enters it.
  const vx = direction.x / BALLOON_RADIUS.x
  const vy = direction.y / BALLOON_RADIUS.y
  const speedSquared = vx * vx + vy * vy
  return balloons.flatMap(({ x, y }, index) => {
    const dx = (x - BALLOON_FIELD.x) / BALLOON_RADIUS.x
    const dy = (y - BALLOON_FIELD.y) / BALLOON_RADIUS.y
    const projection = (dx * vx + dy * vy) / speedSquared
    const offsetSquared = (dx - vx * projection) ** 2 + (dy - vy * projection) ** 2
    if (projection <= 0 || offsetSquared > 1) return []
    return [{ index, distance: projection - Math.sqrt((1 - offsetSquared) / speedSquared) }]
  }).sort((a, b) => a.distance - b.distance)
}
