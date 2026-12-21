import type Phaser from 'phaser'
import { GAME_HEIGHT, GAME_WIDTH } from '../config/gameConfig'
import { FPS, roadHalfPx, yForZ } from './FpsProjection'

/**
 * Draws a scrolling first-person road into a Graphics object each frame.
 */
export class FpsRoad {
  private g: Phaser.GameObjects.Graphics
  private sky: Phaser.GameObjects.Rectangle
  private hills: Phaser.GameObjects.Graphics
  private scroll = 0

  constructor(scene: Phaser.Scene) {
    this.sky = scene.add
      .rectangle(GAME_WIDTH / 2, FPS.horizonY / 2, GAME_WIDTH, FPS.horizonY, 0x87ceeb)
      .setDepth(0)
    // Soft sun
    scene.add.circle(280, 70, 28, 0xffe066, 0.9).setDepth(0)

    this.hills = scene.add.graphics().setDepth(1)
    this.drawHills()

    this.g = scene.add.graphics().setDepth(2)
  }

  private drawHills() {
    this.hills.fillStyle(0x2d6a4f, 1)
    this.hills.fillEllipse(60, FPS.horizonY + 10, 160, 50)
    this.hills.fillEllipse(200, FPS.horizonY + 8, 200, 40)
    this.hills.fillEllipse(320, FPS.horizonY + 12, 140, 45)
    this.hills.fillStyle(0x40916c, 1)
    this.hills.fillEllipse(120, FPS.horizonY + 14, 100, 28)
  }

  /** Advance dash scroll by world distance this frame. */
  advance(distance: number) {
    this.scroll = (this.scroll + distance) % 40
  }

  /** Redraw road trapezoids; playerX shifts vanishing feel slightly. */
  draw(playerX: number) {
    const g = this.g
    g.clear()

    const segments = 24
    const dz = FPS.maxZ / segments

    for (let i = segments - 1; i >= 0; i--) {
      const z1 = i * dz
      const z2 = (i + 1) * dz
      const y1 = yForZ(z1)
      const y2 = yForZ(z2)
      const w1 = roadHalfPx(z1)
      const w2 = roadHalfPx(z2)
      // Slight lateral bias so steering feels like looking into the turn
      const bias = -playerX * 18 * (1 - i / segments)
      const cx = GAME_WIDTH / 2 + bias

      // Grass
      g.fillStyle(i % 2 === 0 ? 0x40916c : 0x2d6a4f, 1)
      g.fillRect(0, y2, GAME_WIDTH, Math.max(1, y1 - y2 + 1))

      // Asphalt
      const band = Math.floor((z1 + this.scroll) / 12) % 2 === 0
      g.fillStyle(band ? 0x2b2d42 : 0x32344a, 1)
      g.fillTriangle(cx - w2, y2, cx + w2, y2, cx + w1, y1)
      g.fillTriangle(cx - w2, y2, cx + w1, y1, cx - w1, y1)

      // Edge lines
      g.fillStyle(0xffffff, 0.9)
      const ew = Math.max(2, 4 * (w1 / (GAME_WIDTH * 0.46)))
      g.fillTriangle(cx - w2, y2, cx - w2 + ew, y2, cx - w1 + ew, y1)
      g.fillTriangle(cx - w2, y2, cx - w1 + ew, y1, cx - w1, y1)
      g.fillTriangle(cx + w2 - ew, y2, cx + w2, y2, cx + w1, y1)
      g.fillTriangle(cx + w2 - ew, y2, cx + w1, y1, cx + w1 - ew, y1)

      // Center dashes
      if (Math.floor((z1 + this.scroll) / 8) % 2 === 0) {
        g.fillStyle(0xf4e285, 1)
        const dw = Math.max(1.5, 3 * (w1 / (GAME_WIDTH * 0.46)))
        g.fillTriangle(cx - dw, y2, cx + dw, y2, cx + dw, y1)
        g.fillTriangle(cx - dw, y2, cx + dw, y1, cx - dw, y1)
      }
    }

    // Road continues under the cockpit down to the bottom of the screen
    const yb = FPS.roadBottomY
    const wb = roadHalfPx(0)
    const cxb = GAME_WIDTH / 2
    g.fillStyle(0x40916c, 1)
    g.fillRect(0, yb, GAME_WIDTH, GAME_HEIGHT - yb)
    g.fillStyle(0x2b2d42, 1)
    g.fillRect(cxb - wb * 1.15, yb, wb * 2.3, GAME_HEIGHT - yb)
  }

  setLoadShedding(dark: boolean) {
    this.sky.setFillStyle(dark ? 0x0a0a12 : 0x87ceeb)
  }
}
