import { GAME_WIDTH } from '../config/gameConfig'

/** First-person road / billboard projection (OutRun-style). */

export const FPS = {
  /** Camera depth factor — smaller = stronger perspective (things shrink faster with distance) */
  camDepth: 70,
  /** World units from center to road edge */
  roadHalfWidth: 1.15,
  /** Horizon Y on screen */
  horizonY: 200,
  /** Screen Y of the nearest road slice (runs under the cockpit) */
  roadBottomY: 520,
  /** Max draw distance in world Z */
  maxZ: 200,
  /** Z at which objects hit the player */
  hitZ: 10,
  /** Near-miss / hit lateral windows in world units */
  nearMissLat: 0.38,
  hitLat: 0.3,
  /** Lane centers in world X */
  lanes: [-0.9, -0.3, 0.3, 0.9] as const,
  /** How far player can drift */
  playerXLimit: 1.05,
  /** Nearest Z used for projection */
  nearZ: 0.8,
} as const

export type Projected = {
  x: number
  y: number
  /** 0 at the horizon, 1 at the nearest road slice — multiply a sprite's near size by this */
  scale: number
  onScreen: boolean
}

function rawScale(z: number): number {
  return FPS.camDepth / (FPS.camDepth + z)
}

const NEAR_RAW = rawScale(FPS.nearZ)
const FAR_RAW = rawScale(FPS.maxZ)

/**
 * Perspective factor for a world depth: 1 at the player, 0 at the horizon.
 * Screen Y, road half-width and sprite size all scale with this, so things
 * stay glued to the road as they approach.
 */
export function depthT(z: number): number {
  const zz = Math.max(FPS.nearZ, Math.min(FPS.maxZ, z))
  return (rawScale(zz) - FAR_RAW) / (NEAR_RAW - FAR_RAW)
}

/** Project world (x, z) into screen space relative to player lateral offset. */
export function project(
  worldX: number,
  worldZ: number,
  playerX: number,
): Projected {
  const t = depthT(worldZ)
  const relX = worldX - playerX
  const x = GAME_WIDTH / 2 + (relX / FPS.roadHalfWidth) * roadHalfPx(worldZ)
  const y = yForZ(worldZ)
  return {
    x,
    y,
    scale: t,
    onScreen: worldZ < FPS.maxZ && x > -200 && x < GAME_WIDTH + 200,
  }
}

/** Screen Y of the road surface at world depth z (far = horizon, near = bottom). */
export function yForZ(z: number): number {
  return FPS.horizonY + (FPS.roadBottomY - FPS.horizonY) * depthT(z)
}

/** Half the road's width in pixels at world depth z. */
export function roadHalfPx(z: number): number {
  return ((GAME_WIDTH * 0.92) / 2) * Math.max(0.01, depthT(z))
}

export function laneWorldX(lane: number): number {
  const i = Math.max(0, Math.min(3, Math.round(lane)))
  return FPS.lanes[i]!
}
