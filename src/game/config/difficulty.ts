/** Tunable difficulty curve — spawn rates, speeds, naka timing. */

export const DIFFICULTY = {
  /** Base scroll / player speed in px/sec at start */
  baseSpeed: 220,
  /** Max scroll speed */
  maxSpeed: 520,
  /** Speed gain per second of survival */
  speedRampPerSec: 4.5,
  /** World approach speed = scroll speed / this (lower = traffic reaches you faster) */
  approachDivisor: 10,
  /** Brake slows to this fraction of current speed while held */
  brakeFactor: 0.45,
  /** Brake lerp rate */
  brakeLerp: 0.08,

  /** NPC spawn interval at start (ms) */
  spawnIntervalStart: 1400,
  /** NPC spawn interval at max difficulty (ms) */
  spawnIntervalMin: 550,
  /** Seconds until spawn rate hits minimum */
  spawnRampSeconds: 120,

  /** Coin spawn chance per second */
  coinChancePerSec: 0.35,
  /** Power-up spawn chance per second */
  powerUpChancePerSec: 0.08,
  /** Hazard spawn chance per second */
  hazardChancePerSec: 0.12,

  /** Police naka interval range (ms) */
  nakaIntervalMin: 45000,
  nakaIntervalMax: 60000,
  /** Chase duration to escape (ms) */
  chaseEscapeMs: 15000,
  /** Police catch distance (px behind player) */
  policeCatchDistance: 40,

  /** Invulnerability after dent (ms) */
  invulnMs: 2000,
  /** Starting dents (lives) */
  maxDents: 3,

  /** Near-miss bonus window (px lateral) */
  nearMissPx: 48,
  nearMissBonus: 25,

  /** Fuel drain per second at base speed */
  fuelDrainPerSec: 1.2,
  /** Fuel capacity */
  maxFuel: 100,

  /** Load shedding event chance per minute */
  loadSheddingChancePerMin: 0.25,
  loadSheddingDurationMs: 5000,

  /** Eid mode (more goats) every N seconds window */
  eidModeIntervalMs: 90000,
  eidModeDurationMs: 20000,
}

export type DifficultyConfig = typeof DIFFICULTY
