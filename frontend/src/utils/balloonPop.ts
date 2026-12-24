export const BALLOON_FIELD = { width: 400, height: 358, x: 200, y: 322 }
export const BALLOON_RADIUS = { x: 9, y: 11 }
export const BALLOON_SWEEP_LIMIT = 48
export const BALLOON_POINTER_LENGTH = 34
export const BALLOON_COUNT = 32
export const BALLOON_SPACING = 24
export const BALLOON_FULL_SCORE = 8
export const WEIGHTED_BALLOON_FULL_SCORE = 24
export const BALLOON_COLORS = [
  { name: '粉', color: '#ff829c', points: 1 },
  { name: '绿', color: '#70e4d6', points: 2 },
  { name: '蓝', color: '#8abcff', points: 3 },
  { name: '紫', color: '#bda7ff', points: 4 },
  { name: '金', color: '#ffce72', points: 5 },
]

type Point = { x: number; y: number }
type Balloon = Point & (typeof BALLOON_COLORS)[number]

export function createBalloons(random = Math.random) {
  const field = BALLOON_FIELD
  const slope = Math.tan((BALLOON_SWEEP_LIMIT - 3) * Math.PI / 180)
  const spacingSquared = BALLOON_SPACING ** 2
  let candidates: Point[] = []
  for (let y = 30; y <= field.y - 56; y += 4) {
    for (let x = 18; x <= field.width - 18; x += 4) {
      if (Math.abs(x - field.x) <= (field.y - y) * slope) candidates.push({ x, y })
    }
  }

  // Sample from the reachable area and remove nearby slots after each pick.
  const balloons: Balloon[] = []
  for (let index = 0; index < BALLOON_COUNT; index++) {
    const balloon = candidates[Math.floor(random() * candidates.length)]
    balloons.push({ ...balloon, ...BALLOON_COLORS[index % BALLOON_COLORS.length] })
    candidates = candidates.filter(({ x, y }) => (x - balloon.x) ** 2 + (y - balloon.y) ** 2 >= spacingSquared)
  }
  return balloons
}

export function getBalloonScore(balloons: readonly Pick<Balloon, 'points'>[], hits: readonly number[]) {
  return hits.reduce((score, index) => score + balloons[index].points, 0)
}

export function balloonShotDirection(angle: number) {
  const radians = angle * Math.PI / 180
  return { x: Math.sin(radians), y: -Math.cos(radians) }
}

export function getBalloonHits(angle: number, balloons: readonly Point[]) {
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
