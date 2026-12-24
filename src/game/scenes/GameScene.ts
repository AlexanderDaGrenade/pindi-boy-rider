import Phaser from 'phaser'
import { EventBus } from '../../EventBus'
import { useGameStore } from '../../store/gameStore'
import { DIFFICULTY } from '../config/difficulty'
import { GAME_WIDTH, GAME_HEIGHT } from '../config/gameConfig'
import { BIKES } from '../data/bikes'
import {
  localize,
  pick,
  NEAR_MISS,
  RARE_POPUPS,
  GAME_OVER_LINES,
  HORN_REACT_MOVE,
  HORN_REACT_BACK,
  NAKA_BANNER,
  CHASE_ESCAPE,
  CHALAN,
  POLICE_CATCH,
  POYON_OIL,
  POYON_GUM,
  PETROL_PRICE,
  ONE_WHEEL,
  LOAD_SHEDDING,
  EID_MODE,
  HORN_ADDICT,
  HELMET_PASS,
  TRUCK_ART,
} from '../data/memes'
import {
  NPC_META,
  NPC_WEIGHTS,
  type NpcType,
  type HazardType,
  type PowerUpType,
} from '../entities/types'
import { hornSystem } from '../systems/HornSystem'
import { hapticHeavy, hapticLight, hapticMedium, hapticNotify } from '../systems/Haptics'
import { tex } from '../systems/PlaceholderArt'
import { FpsRoad } from '../systems/FpsRoad'
import { FPS, project, laneWorldX } from '../systems/FpsProjection'
import { nearHeightFor } from '../config/spriteSizes'

type Controls = { left: boolean; right: boolean; brake: boolean; horn: boolean }

type WorldSprite = Phaser.GameObjects.Sprite & {
  worldX: number
  worldZ: number
  lane?: number
  targetX?: number
  relSpeed?: number
  npcType?: NpcType
  hazardType?: HazardType
  pupType?: PowerUpType
  reacting?: boolean
  doorOpen?: boolean
  stopped?: boolean
  stopTimer?: number
  bubble?: Phaser.GameObjects.Text
  artLabel?: Phaser.GameObjects.Text
  baseW?: number
  /** Screen height (px) at perspective factor 1 */
  nearH: number
}

/**
 * First-person sitting view — you look over the handlebars down a
 * perspective road. Traffic is billboarded by distance (world Z).
 */
export class GameScene extends Phaser.Scene {
  private road!: FpsRoad
  private cockpit!: Phaser.GameObjects.Image
  private cockpitIsArt = false
  private brakeGlowIsArt = false
  private brakeGlow!: Phaser.GameObjects.Image
  private entities: WorldSprite[] = []
  private police: WorldSprite | null = null
  private naka: WorldSprite | null = null
  private darkOverlay!: Phaser.GameObjects.Rectangle
  private splashOverlay!: Phaser.GameObjects.Rectangle
  private warningArrow!: Phaser.GameObjects.Text
  private mirrorFlashL!: Phaser.GameObjects.Rectangle
  private mirrorFlashR!: Phaser.GameObjects.Rectangle

  private playerX = 0
  private scrollSpeed = DIFFICULTY.baseSpeed
  private targetSpeed = DIFFICULTY.baseSpeed
  private distance = 0
  private score = 0
  private runCoins = 0
  private dents = DIFFICULTY.maxDents
  private fuel = DIFFICULTY.maxFuel
  private invulnUntil = 0
  private turboUntil = 0
  private milkSlowUntil = 0
  private stallUntil = 0
  private hasHelmet = false
  private eidUntil = 0
  private loadShedUntil = 0
  private elapsed = 0
  private spawnAcc = 0
  private coinAcc = 0
  private hazAcc = 0
  private pupAcc = 0
  private nextNakaAt = 0
  private nakaActive = false
  private nakaWaiting = false
  private chaseUntil = 0
  private chasing = false
  private gameOver = false
  private paused = false
  private hornLatched = false
  private nearMissCd = new WeakMap<object, number>()

  private touchControls: Controls = {
    left: false,
    right: false,
    brake: false,
    horn: false,
  }
  private controls: Controls = {
    left: false,
    right: false,
    brake: false,
    horn: false,
  }

  private keys!: {
    left: Phaser.Input.Keyboard.Key
    right: Phaser.Input.Keyboard.Key
    a: Phaser.Input.Keyboard.Key
    d: Phaser.Input.Keyboard.Key
    space: Phaser.Input.Keyboard.Key
    h: Phaser.Input.Keyboard.Key
  }

  constructor() {
    super('Game')
  }

  create() {
    this.resetState()
    this.cameras.main.setBackgroundColor('#87ceeb')
    this.road = new FpsRoad(this)

    this.darkOverlay = this.add
      .rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0)
      .setDepth(40)
      .setScrollFactor(0)
    this.splashOverlay = this.add
      .rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x4cc9f0, 0)
      .setDepth(41)
      .setScrollFactor(0)

    this.warningArrow = this.add
      .text(GAME_WIDTH / 2, 120, '⚠ WRONG WAY AHEAD', {
        fontFamily: 'Baloo 2, system-ui',
        fontSize: '18px',
        color: '#ff006e',
        stroke: '#000',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(45)
      .setAlpha(0)

    // Cockpit sits in front of the world (swap in cockpit_handlebars.png via manifest)
    this.cockpit = this.add
      .image(GAME_WIDTH / 2, GAME_HEIGHT - 90, tex(this, 'cockpit', 'ph_cockpit'))
      .setDepth(50)
      .setOrigin(0.5, 0.5)
    this.cockpitIsArt = this.cockpit.texture.key === 'cockpit'
    if (!this.cockpitIsArt) {
      this.cockpit.setTint(BIKES[useGameStore.getState().selectedBike].color)
    }

    // Real brake_glow.png is a full overlay matching the cockpit art
    this.brakeGlowIsArt = this.cockpitIsArt && this.textures.exists('brake_glow')
    this.brakeGlow = this.add
      .image(
        this.brakeGlowIsArt ? this.cockpit.x : 270,
        this.brakeGlowIsArt ? this.cockpit.y : GAME_HEIGHT - 148,
        this.brakeGlowIsArt ? 'brake_glow' : 'ph_brake_glow',
      )
      .setDepth(51)
      .setAlpha(0)
    if (this.brakeGlowIsArt) this.brakeGlow.setBlendMode(Phaser.BlendModes.ADD)

    this.mirrorFlashL = this.add
      .rectangle(38, GAME_HEIGHT - 155, 36, 28, 0xff0000, 0)
      .setDepth(52)
    this.mirrorFlashR = this.add
      .rectangle(322, GAME_HEIGHT - 155, 36, 28, 0x0066ff, 0)
      .setDepth(52)

    this.setupInput()
    this.bindEvents()

    this.nextNakaAt =
      this.time.now +
      Phaser.Math.Between(DIFFICULTY.nakaIntervalMin, DIFFICULTY.nakaIntervalMax)

    this.time.addEvent({
      delay: DIFFICULTY.eidModeIntervalMs,
      loop: true,
      callback: () => this.startEidMode(),
    })

    EventBus.emit('current-scene', this)
    this.emitHud()
  }

  private resetState() {
    this.playerX = 0
    this.scrollSpeed = DIFFICULTY.baseSpeed
    this.targetSpeed = DIFFICULTY.baseSpeed
    this.distance = 0
    this.score = 0
    this.runCoins = 0
    this.dents = DIFFICULTY.maxDents
    this.fuel = DIFFICULTY.maxFuel
    this.invulnUntil = 0
    this.turboUntil = 0
    this.milkSlowUntil = 0
    this.stallUntil = 0
    this.hasHelmet = false
    this.eidUntil = 0
    this.loadShedUntil = 0
    this.elapsed = 0
    this.spawnAcc = 0
    this.coinAcc = 0
    this.hazAcc = 0
    this.pupAcc = 0
    this.nakaActive = false
    this.nakaWaiting = false
    this.chasing = false
    this.chaseUntil = 0
    this.gameOver = false
    this.paused = false
    this.hornLatched = false
    this.entities = []
    this.police = null
    this.naka = null
    useGameStore.getState().resetRun()
  }

  private setupInput() {
    if (this.input.keyboard) {
      this.keys = {
        left: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT),
        right: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT),
        a: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A),
        d: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D),
        space: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
        h: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.H),
      }
    }

    // Listeners are bound to this scene and removed on shutdown/destroy, so a
    // restarted run (or a game torn down by React) never leaves stale handlers
    // pointing at a dead scene.
    EventBus.on('controls', this.onControls, this)
    EventBus.on('horn-press', this.doHorn, this)
    EventBus.on('pause-request', this.onPauseRequest, this)
    EventBus.on('resume-request', this.onResumeRequest, this)
    EventBus.on('naka-decision', this.onNakaDecision, this)
  }

  private onControls(c: Controls) {
    this.touchControls = c
  }

  private onPauseRequest() {
    this.setPaused(true)
  }

  private onResumeRequest() {
    this.setPaused(false)
  }

  private onNakaDecision(d: { choice: 'papers' | 'chai' | 'run' }) {
    this.resolveNaka(d.choice)
  }

  private bindEvents() {
    this.input.once('pointerdown', () => hornSystem.unlock())
    this.game.events.on('blur', this.onPauseRequest, this)
    this.game.events.on('hidden', this.onPauseRequest, this)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.shutdown, this)
    this.events.once(Phaser.Scenes.Events.DESTROY, this.shutdown, this)
  }

  setPaused(v: boolean) {
    if (this.gameOver) return
    this.paused = v
    if (v) {
      this.scene.pause()
      if (useGameStore.getState().screen === 'playing') {
        useGameStore.getState().setScreen('paused')
      }
    } else {
      this.scene.resume()
    }
  }

  update(_t: number, dtMs: number) {
    if (this.gameOver || this.paused || this.nakaWaiting) return
    const dt = Math.min(dtMs, 50) / 1000
    this.elapsed += dt

    this.readControls()
    this.updateSpeed(dt)
    this.steerPlayer(dt)
    this.road.advance((this.scrollSpeed * dt) / 8)
    this.road.draw(this.playerX)
    this.spawnLogic(dt)
    this.updateEntities(dt)
    this.updatePolice(dt)
    this.updateEvents()
    this.updateCockpit()

    this.distance += this.scrollSpeed * dt * 0.05
    this.score = Math.floor(this.distance) + this.runCoins * 5
    this.updateFuel(dt)
    this.maybeStall(dt)
    this.emitHud()

    if (this.fuel <= 0) this.endGame('Petrol khatam!')
  }

  private readControls() {
    const k = this.keys
    const touch = this.touchControls
    this.controls.left = touch.left || !!(k && (k.left.isDown || k.a.isDown))
    this.controls.right = touch.right || !!(k && (k.right.isDown || k.d.isDown))
    this.controls.brake = touch.brake || !!(k && k.space.isDown)
    const hornDown = touch.horn || !!(k && k.h.isDown)
    if (hornDown && !this.hornLatched) {
      this.hornLatched = true
      if (!touch.horn) this.doHorn()
    }
    if (!hornDown) this.hornLatched = false
  }

  private updateSpeed(_dt: number) {
    const bike = BIKES[useGameStore.getState().selectedBike]
    let base =
      DIFFICULTY.baseSpeed +
      Math.min(
        DIFFICULTY.maxSpeed - DIFFICULTY.baseSpeed,
        this.elapsed * DIFFICULTY.speedRampPerSec,
      )
    base *= bike.speedMul

    if (this.time.now < this.turboUntil) base *= 1.55
    else if (this.turboUntil > 0 && this.time.now < this.turboUntil + 1500) base *= 0.7
    if (this.time.now < this.milkSlowUntil) base *= 0.55
    if (this.time.now < this.stallUntil) base *= 0.1

    this.targetSpeed = base
    if (this.controls.brake) {
      this.targetSpeed *= DIFFICULTY.brakeFactor / Math.max(0.5, bike.brakeMul)
      if (Math.random() < 0.08) {
        hornSystem.playScreech(useGameStore.getState().settings.soundVolume)
      }
    }

    this.scrollSpeed = Phaser.Math.Linear(
      this.scrollSpeed,
      this.targetSpeed,
      this.controls.brake ? DIFFICULTY.brakeLerp * bike.brakeMul : 0.05,
    )
  }

  private steerPlayer(dt: number) {
    let vx = 0
    if (this.controls.left) vx -= 1.6
    if (this.controls.right) vx += 1.6
    this.playerX = Phaser.Math.Clamp(
      this.playerX + vx * dt,
      -FPS.playerXLimit,
      FPS.playerXLimit,
    )
  }

  private updateCockpit() {
    const lean = this.playerX * -12
    const targetAngle = lean + (this.controls.left ? -4 : 0) + (this.controls.right ? 4 : 0)
    this.cockpit.angle = Phaser.Math.Linear(this.cockpit.angle, targetAngle, 0.15)
    this.cockpit.x = GAME_WIDTH / 2 + this.playerX * -8

    this.brakeGlow.setAlpha(this.controls.brake ? 1 : 0)
    if (this.brakeGlowIsArt) {
      this.brakeGlow.setPosition(this.cockpit.x, this.cockpit.y)
    } else {
      this.brakeGlow.x = this.cockpit.x + 90
    }
    this.brakeGlow.angle = this.cockpit.angle

    if (this.time.now < this.turboUntil) {
      this.cockpit.setTint(0xffe680)
    } else if (this.cockpitIsArt) {
      this.cockpit.clearTint()
    } else {
      this.cockpit.setTint(BIKES[useGameStore.getState().selectedBike].color)
    }

    // Invuln flash on cockpit
    if (this.time.now < this.invulnUntil) {
      this.cockpit.setAlpha(Math.sin(this.time.now / 50) > 0 ? 1 : 0.45)
    } else {
      this.cockpit.setAlpha(1)
    }

    // Chase mirror lights
    if (this.chasing) {
      const on = Math.floor(this.time.now / 120) % 2 === 0
      this.mirrorFlashL.setAlpha(on ? 0.7 : 0)
      this.mirrorFlashR.setAlpha(on ? 0 : 0.7)
    } else {
      this.mirrorFlashL.setAlpha(0)
      this.mirrorFlashR.setAlpha(0)
    }
  }

  private spawnLogic(dt: number) {
    const t = Math.min(1, this.elapsed / DIFFICULTY.spawnRampSeconds)
    const interval =
      DIFFICULTY.spawnIntervalStart +
      (DIFFICULTY.spawnIntervalMin - DIFFICULTY.spawnIntervalStart) * t

    this.spawnAcc += dt * 1000
    if (this.spawnAcc >= interval) {
      this.spawnAcc = 0
      this.spawnNpc()
    }

    this.coinAcc += dt
    if (this.coinAcc > 1) {
      this.coinAcc = 0
      if (Math.random() < DIFFICULTY.coinChancePerSec) this.spawnPowerUp('coin')
    }

    this.hazAcc += dt
    if (this.hazAcc > 1.2) {
      this.hazAcc = 0
      if (Math.random() < DIFFICULTY.hazardChancePerSec) this.spawnHazard()
    }

    this.pupAcc += dt
    if (this.pupAcc > 2) {
      this.pupAcc = 0
      if (Math.random() < DIFFICULTY.powerUpChancePerSec) {
        const kinds: PowerUpType[] = ['poyon', 'fuel', 'helmet']
        this.spawnPowerUp(pick(kinds))
      }
    }

    if (Math.random() < 0.6 * dt) this.spawnRoadside()

    if (!this.nakaActive && !this.chasing && this.time.now >= this.nextNakaAt) {
      this.spawnNaka()
    }

    if (
      this.loadShedUntil < this.time.now &&
      Math.random() < (DIFFICULTY.loadSheddingChancePerMin / 60) * dt
    ) {
      this.startLoadShedding()
    }
  }

  private pickNpcType(): NpcType {
    const eid = this.time.now < this.eidUntil
    const bag: NpcType[] = []
    for (const w of NPC_WEIGHTS) {
      const weight = w.weight + (eid && w.eidBoost ? w.eidBoost : 0)
      for (let i = 0; i < weight; i++) bag.push(w.type)
    }
    return pick(bag)
  }

  private makeWorldSprite(key: string, worldX: number, worldZ: number): WorldSprite {
    const s = this.add.sprite(0, 0, key) as WorldSprite
    s.worldX = worldX
    s.worldZ = worldZ
    // Anchor at the bottom so sprites sit on the road surface
    s.setOrigin(0.5, 1)
    s.nearH = nearHeightFor(key)
    s.setDepth(10)
    s.baseW = s.width
    this.entities.push(s)
    this.applyProjection(s)
    return s
  }

  private applyProjection(s: WorldSprite) {
    const p = project(s.worldX, s.worldZ, this.playerX)
    s.setPosition(p.x, p.y)
    // Size from the sprite's on-road height, not the PNG's pixel size
    const h = Math.max(0.5, s.nearH * p.scale)
    s.setScale(h / s.frame.height)
    s.setVisible(p.onScreen && s.worldZ > 0.5)
    // Closer = higher depth (draw in front). Kept in 10–38 so the
    // load-shedding overlay (40) and cockpit (50) always stay on top.
    s.setDepth(10 + Math.floor(((FPS.maxZ - s.worldZ) / FPS.maxZ) * 28))
    if (s.bubble) {
      s.bubble.setPosition(p.x, p.y - s.displayHeight - 4)
      s.bubble.setScale(Phaser.Math.Clamp(p.scale * 1.4, 0.4, 1.2))
      s.bubble.setDepth(s.depth + 1)
      s.bubble.setVisible(s.visible)
    }
    if (s.artLabel) {
      s.artLabel.setPosition(p.x, p.y - s.displayHeight * 0.35)
      s.artLabel.setScale(Phaser.Math.Clamp(p.scale * 1.3, 0.3, 1))
      s.artLabel.setDepth(s.depth + 1)
      s.artLabel.setVisible(s.visible)
    }
  }

  private spawnNpc() {
    const type = this.pickNpcType()
    const meta = NPC_META[type]
    const lane = Phaser.Math.Between(0, 3)
    const key = tex(this, meta.texture, meta.placeholder)

    if (type === 'wrongway') {
      this.warningArrow.setAlpha(1)
      this.cameras.main.shake(200, 0.008)
      this.time.delayedCall(900, () => this.warningArrow.setAlpha(0))
    }

    const npc = this.makeWorldSprite(key, laneWorldX(lane), FPS.maxZ * 0.95)
    npc.npcType = type
    npc.lane = lane
    npc.targetX = laneWorldX(lane)
    npc.relSpeed = meta.speedMul
    npc.reacting = false

    if (type === 'mehran' || type === 'wagon') {
      const tints = [0xffffff, 0xffcccc, 0xccffcc, 0xccccff, 0xffeecc, 0xdddddd]
      npc.setTint(pick(tints))
    }
    if (type === 'truck') {
      npc.artLabel = this.add
        .text(
          0,
          0,
          localize(pick(TRUCK_ART), useGameStore.getState().settings.language),
          {
            fontFamily: 'Baloo 2, system-ui',
            fontSize: '10px',
            color: '#ffbe0b',
            stroke: '#000',
            strokeThickness: 2,
          },
        )
        .setOrigin(0.5)
    }
    if (type === 'onewheel') {
      this.meme(localize(ONE_WHEEL, useGameStore.getState().settings.language))
    }
  }

  private spawnHazard() {
    const types: HazardType[] = ['speedbreaker', 'pothole', 'gutter', 'puddle']
    const type = pick(types)
    const map: Record<HazardType, { real: string; ph: string }> = {
      speedbreaker: { real: 'speedbreaker', ph: 'ph_speedbreaker' },
      pothole: { real: 'pothole', ph: 'ph_pothole' },
      gutter: { real: 'gutter', ph: 'ph_gutter' },
      puddle: { real: 'puddle', ph: 'ph_puddle' },
    }
    const lane = type === 'speedbreaker' ? 1.5 : Phaser.Math.Between(0, 3)
    const wx =
      type === 'speedbreaker' ? 0 : laneWorldX(lane as number)
    const m = map[type]
    const h = this.makeWorldSprite(tex(this, m.real, m.ph), wx, FPS.maxZ * 0.9)
    h.hazardType = type
  }

  private spawnPowerUp(type: PowerUpType) {
    const map: Record<PowerUpType, { real: string; ph: string }> = {
      poyon: { real: 'poyon_oil', ph: 'ph_poyon' },
      fuel: { real: 'fuel', ph: 'ph_fuel' },
      coin: { real: 'coin', ph: 'ph_coin' },
      helmet: { real: 'helmet', ph: 'ph_helmet' },
    }
    const m = map[type]
    const lane = Phaser.Math.Between(0, 3)
    const p = this.makeWorldSprite(
      tex(this, m.real, m.ph),
      laneWorldX(lane),
      FPS.maxZ * 0.85,
    )
    p.pupType = type
  }

  private spawnRoadside() {
    const left = Math.random() < 0.5
    const props: { real: string; ph: string }[] = [
      { real: 'dhaba', ph: 'ph_dhaba' },
      { real: 'thela', ph: 'ph_thela' },
      { real: 'billboard', ph: 'ph_billboard' },
      { real: 'pole', ph: 'ph_pole' },
    ]
    const p = pick(props)
    const prop = this.makeWorldSprite(tex(this, p.real, p.ph), 0, FPS.maxZ * 0.9)
    // Push the prop off the asphalt by its own half-width so shops sit beside the road
    const halfPx = (prop.nearH * (prop.frame.width / prop.frame.height)) / 2
    const halfWorld = (halfPx / (GAME_WIDTH * 0.46)) * FPS.roadHalfWidth
    prop.worldX = (left ? -1 : 1) * (FPS.roadHalfWidth + 0.08 + halfWorld)
    this.applyProjection(prop)
  }

  private updateEntities(dt: number) {
    const approach = (this.scrollSpeed / DIFFICULTY.approachDivisor) * dt
    const still: WorldSprite[] = []

    for (const s of this.entities) {
      if (!s.active) continue

      // Relative approach: slower NPCs linger, wrong-way rushes in
      let zVel = approach
      if (s.npcType) {
        const rel = s.relSpeed ?? 0.5
        if (s.npcType === 'wrongway') zVel = approach * (1.4 + rel)
        else if (s.stopped) zVel = approach * 1.1
        else zVel = approach * (1.15 - rel * 0.5)
      }
      if (s.hazardType || s.pupType) zVel = approach

      s.worldZ -= zVel

      // Behaviors
      if (s.npcType) this.npcBehavior(s, dt)

      if (s.targetX != null) {
        s.worldX = Phaser.Math.Linear(s.worldX, s.targetX, 0.04)
      }

      this.applyProjection(s)

      // Collisions / pickups when close
      if (s.worldZ < FPS.hitZ && s.worldZ > 0) {
        const lat = Math.abs(s.worldX - this.playerX)
        if (s.npcType && lat < FPS.hitLat) {
          this.onNpcHit(s)
          this.destroyEntity(s)
          continue
        }
        if (s.hazardType && lat < FPS.hitLat * 1.2) {
          this.onHazardHit(s)
          this.destroyEntity(s)
          continue
        }
        if (s.pupType && lat < FPS.hitLat * 1.3) {
          this.onPowerUp(s)
          this.destroyEntity(s)
          continue
        }
      }

      // Near miss
      if (s.npcType && s.worldZ < 22 && s.worldZ > FPS.hitZ) {
        const lat = Math.abs(s.worldX - this.playerX)
        if (lat > FPS.hitLat && lat < FPS.nearMissLat) {
          const last = this.nearMissCd.get(s) ?? 0
          if (this.time.now - last > 1500) {
            this.nearMissCd.set(s, this.time.now)
            this.score += DIFFICULTY.nearMissBonus
            const lang = useGameStore.getState().settings.language
            let line = localize(pick(NEAR_MISS), lang)
            if (Math.random() < 0.08) line = localize(pick(RARE_POPUPS), lang)
            this.meme(line)
          }
        }
      }

      // Truck horn when close behind-ish (just ahead of you)
      if (
        s.npcType === 'truck' &&
        s.worldZ < 35 &&
        s.worldZ > 12 &&
        Math.abs(s.worldX - this.playerX) < 0.5 &&
        Math.random() < 0.01
      ) {
        hornSystem.play('truck', useGameStore.getState().settings.soundVolume)
      }

      if (s.worldZ <= 0.4) {
        this.destroyEntity(s)
        continue
      }
      still.push(s)
    }
    this.entities = still

    // Naka
    if (this.naka) {
      this.naka.worldZ -= approach
      this.applyProjection(this.naka)
      if (this.naka.worldZ < FPS.hitZ + 4 && this.naka.worldZ > 2) {
        this.hitNaka()
      } else if (this.naka.worldZ <= 0) {
        this.naka.destroy()
        this.naka = null
        this.nakaActive = false
      }
    }
  }

  private destroyEntity(s: WorldSprite) {
    s.bubble?.destroy()
    s.artLabel?.destroy()
    s.destroy()
  }

  private npcBehavior(npc: WorldSprite, dt: number) {
    const type = npc.npcType
    if (!type) return

    if (!npc.reacting && Math.random() < 0.004) {
      const nl = Phaser.Math.Clamp((npc.lane ?? 1) + (Math.random() < 0.5 ? -1 : 1), 0, 3)
      npc.lane = nl
      npc.targetX = laneWorldX(nl)
    }
    if (type === 'rickshaw' && Math.random() < 0.004) {
      npc.stopped = true
      npc.stopTimer = 1.2 + Math.random()
    }
    if (npc.stopped) {
      npc.stopTimer = (npc.stopTimer ?? 0) - dt
      if ((npc.stopTimer ?? 0) <= 0) npc.stopped = false
    }
    if (type === 'wagon' && Math.random() < 0.003) {
      const nl = Phaser.Math.Between(0, 3)
      npc.lane = nl
      npc.targetX = laneWorldX(nl)
      npc.stopped = true
      npc.stopTimer = 1.5
    }
    if (type === 'onewheel') {
      npc.worldX += Math.sin(this.time.now / 120) * 0.4 * dt
      npc.angle = Math.sin(this.time.now / 100) * 18
    }
    if (type === 'goat') {
      npc.worldX += Math.sin(this.time.now / 400) * 0.3 * dt
    }
  }

  private doHorn() {
    if (this.gameOver || this.paused) return
    hornSystem.unlock()
    const store = useGameStore.getState()
    const { hornAddict } = hornSystem.playRandom(
      store.settings.soundVolume,
      store.unlockedHorns,
    )
    void hapticLight()

    // Slight handlebar shake
    this.tweens.add({
      targets: this.cockpit,
      y: this.cockpit.y + 3,
      yoyo: true,
      duration: 50,
    })

    if (hornAddict) {
      hornSystem.playWhistle(store.settings.soundVolume)
      store.addAchievement('horn_addict')
      this.meme(localize(HORN_ADDICT, store.settings.language))
    }

    for (const npc of this.entities) {
      if (!npc.npcType || npc.worldZ > 50 || npc.worldZ < 5) continue
      if (Math.abs(npc.worldX - this.playerX) > 0.9) continue
      const meta = NPC_META[npc.npcType]
      if (meta.ignoresHorn) continue

      let roll = Math.random()
      if (meta.alwaysHonkBack) roll = 0.95

      if (roll < 0.6) {
        const dir = npc.worldX < this.playerX ? -1 : 1
        const nl = Phaser.Math.Clamp((npc.lane ?? 1) + dir, 0, 3)
        npc.lane = nl
        npc.targetX = laneWorldX(nl)
        npc.reacting = true
        this.showBubble(npc, localize(pick(HORN_REACT_MOVE), store.settings.language))
        this.time.delayedCall(800, () => {
          npc.reacting = false
        })
      } else if (roll >= 0.9) {
        hornSystem.play(
          npc.npcType === 'truck' ? 'truck' : 'rickshaw',
          store.settings.soundVolume,
        )
        this.showBubble(npc, localize(pick(HORN_REACT_BACK), store.settings.language))
      }
    }
  }

  private showBubble(npc: WorldSprite, text: string) {
    npc.bubble?.destroy()
    npc.bubble = this.add
      .text(npc.x, npc.y - 30, text, {
        fontFamily: 'Baloo 2, system-ui',
        fontSize: '11px',
        color: '#fff',
        backgroundColor: '#000000aa',
        padding: { x: 4, y: 2 },
      })
      .setOrigin(0.5)
      .setDepth(30)
    this.time.delayedCall(1200, () => {
      npc.bubble?.destroy()
      npc.bubble = undefined
    })
  }

  private onNpcHit(npc: WorldSprite) {
    if (this.time.now < this.invulnUntil || this.gameOver) return
    if (npc.npcType === 'doodh') {
      this.milkSlowUntil = this.time.now + 2500
      this.splashOverlay.setAlpha(0.45)
      this.tweens.add({ targets: this.splashOverlay, alpha: 0, duration: 800 })
    }
    this.takeDent()
  }

  private onHazardHit(h: WorldSprite) {
    if (this.gameOver) return
    const type = h.hazardType
    if (type === 'speedbreaker') {
      this.cameras.main.shake(100, 0.012)
      this.scrollSpeed *= 0.85
      this.tweens.add({
        targets: this.cockpit,
        y: this.cockpit.y - 12,
        yoyo: true,
        duration: 180,
      })
    } else if (type === 'pothole') {
      this.tweens.add({
        targets: this.cockpit,
        angle: this.cockpit.angle + 10,
        yoyo: true,
        duration: 100,
        repeat: 2,
      })
    } else if (type === 'gutter') {
      if (this.time.now >= this.invulnUntil) this.takeDent()
    } else if (type === 'puddle') {
      this.splashOverlay.setFillStyle(0x4cc9f0, 0.35)
      this.splashOverlay.setAlpha(0.35)
      this.tweens.add({ targets: this.splashOverlay, alpha: 0, duration: 600 })
    }
  }

  private onPowerUp(p: WorldSprite) {
    const lang = useGameStore.getState().settings.language
    switch (p.pupType) {
      case 'coin':
        this.runCoins += 1
        void hapticLight()
        break
      case 'poyon':
        this.turboUntil = this.time.now + 5000
        this.meme(localize(POYON_OIL, lang))
        this.time.delayedCall(5000, () => this.meme(localize(POYON_GUM, lang)))
        void hapticMedium()
        break
      case 'fuel':
        this.fuel = Math.min(DIFFICULTY.maxFuel, this.fuel + 40)
        useGameStore.getState().bumpPetrolPrice()
        this.meme(
          `${localize(PETROL_PRICE, lang)} Rs.${useGameStore.getState().petrolPrice}`,
        )
        break
      case 'helmet':
        this.hasHelmet = true
        break
    }
  }

  private takeDent() {
    this.dents -= 1
    this.invulnUntil = this.time.now + DIFFICULTY.invulnMs
    this.cameras.main.shake(250, 0.02)
    hornSystem.playCrash(useGameStore.getState().settings.soundVolume)
    void hapticHeavy()
    if (this.dents <= 0) this.endGame('Crash!')
  }

  private updateFuel(dt: number) {
    const drain =
      DIFFICULTY.fuelDrainPerSec * (this.scrollSpeed / DIFFICULTY.baseSpeed) * dt
    this.fuel = Math.max(0, this.fuel - drain)
  }

  private maybeStall(dt: number) {
    const bike = BIKES[useGameStore.getState().selectedBike]
    if (bike.stallChancePerSec > 0 && Math.random() < bike.stallChancePerSec * dt) {
      this.stallUntil = this.time.now + 1000
      this.meme('Engine stall!')
    }
  }

  private spawnNaka() {
    this.nakaActive = true
    const lang = useGameStore.getState().settings.language
    this.meme(localize(NAKA_BANNER, lang), 2500)
    const barrier = this.makeWorldSprite(
      tex(this, 'naka_barrier', 'ph_cone'),
      0,
      FPS.maxZ * 0.98,
    )
    // Use as naka marker — remove from normal entity list handling
    this.entities = this.entities.filter((e) => e !== barrier)
    this.naka = barrier
    if (this.naka.texture.key !== 'naka_barrier') this.naka.setTint(0xffcc00)
  }

  private hitNaka() {
    if (!this.nakaActive) return
    if (this.hasHelmet) {
      const lang = useGameStore.getState().settings.language
      this.meme(localize(HELMET_PASS, lang))
      this.hasHelmet = false
      this.naka?.destroy()
      this.naka = null
      this.nakaActive = false
      this.scheduleNextNaka()
      return
    }

    if (this.controls.brake && this.scrollSpeed < DIFFICULTY.baseSpeed * 0.6) {
      this.nakaWaiting = true
      useGameStore.getState().setScreen('naka')
      EventBus.emit('naka-choice')
    } else {
      this.startChase()
    }
  }

  private resolveNaka(choice: 'papers' | 'chai' | 'run') {
    this.nakaWaiting = false
    useGameStore.getState().setScreen('playing')
    this.naka?.destroy()
    this.naka = null
    this.nakaActive = false

    if (choice === 'papers') {
      this.paused = true
      this.time.delayedCall(3000, () => {
        this.paused = false
        this.scheduleNextNaka()
      })
      this.meme('Kaghaz check…')
    } else if (choice === 'chai') {
      if (this.runCoins >= 20) this.runCoins -= 20
      else useGameStore.getState().spendCoins(20)
      this.meme('Chai pani OK — jao!')
      this.scheduleNextNaka()
    } else {
      this.startChase()
    }
  }

  private startChase() {
    this.naka?.destroy()
    this.naka = null
    this.nakaActive = false
    this.chasing = true
    this.chaseUntil = this.time.now + DIFFICULTY.chaseEscapeMs
    const key = tex(this, 'police_bike', 'ph_police')
    // Spawn just ahead and close the gap (feels like overtaking / catching up)
    this.police = this.makeWorldSprite(key, this.playerX, 45)
    this.entities = this.entities.filter((e) => e !== this.police)
    EventBus.emit('chase-start')
    hornSystem.playSiren(useGameStore.getState().settings.soundVolume, 1.5)
    void hapticNotify()
  }

  private updatePolice(dt: number) {
    if (!this.chasing || !this.police) return

    const crowded = this.entities.filter(
      (e) => e.npcType && e.worldZ < 60 && e.worldZ > 10,
    ).length
    const closeRate = crowded > 4 ? 8 : 18
    this.police.worldZ -= closeRate * dt
    this.police.worldX = Phaser.Math.Linear(this.police.worldX, this.playerX, 0.05)
    // Siren flash: strong on the placeholder, a light wash on the real art
    const sirenRed = Math.floor(this.time.now / 150) % 2 === 0
    if (this.police.texture.key === 'police_bike') {
      this.police.setTint(sirenRed ? 0xffb3b3 : 0xb3c6ff)
    } else {
      this.police.setTint(sirenRed ? 0xff0000 : 0x0066ff)
    }
    this.applyProjection(this.police)

    if (Math.random() < 0.02) {
      hornSystem.playSiren(useGameStore.getState().settings.soundVolume * 0.5, 0.4)
    }

    const remaining = Math.max(0, (this.chaseUntil - this.time.now) / 1000)
    EventBus.emit('chase-timer', { remaining })

    if (this.police.worldZ <= FPS.hitZ) {
      this.catchPlayer()
      return
    }
    if (this.time.now >= this.chaseUntil) this.escapeChase()
  }

  private catchPlayer() {
    const lang = useGameStore.getState().settings.language
    this.meme(localize(CHALAN, lang), 2000)
    this.meme(localize(POLICE_CATCH, lang), 2000)
    // Rs.50 chalan: from this run's coins first, then savings
    const fromRun = Math.min(this.runCoins, 50)
    this.runCoins -= fromRun
    const rest = Math.min(50 - fromRun, useGameStore.getState().totalCoins)
    if (rest > 0) useGameStore.getState().spendCoins(rest)
    this.police?.destroy()
    this.police = null
    this.chasing = false
    EventBus.emit('chase-end', { escaped: false })
    this.takeDent()
    this.scheduleNextNaka()
  }

  private escapeChase() {
    const lang = useGameStore.getState().settings.language
    this.meme(localize(CHASE_ESCAPE, lang))
    this.police?.destroy()
    this.police = null
    this.chasing = false
    EventBus.emit('chase-end', { escaped: true })
    this.scheduleNextNaka()
  }

  private scheduleNextNaka() {
    this.nextNakaAt =
      this.time.now +
      Phaser.Math.Between(DIFFICULTY.nakaIntervalMin, DIFFICULTY.nakaIntervalMax)
  }

  private startEidMode() {
    this.eidUntil = this.time.now + DIFFICULTY.eidModeDurationMs
    this.meme(localize(EID_MODE, useGameStore.getState().settings.language), 2500)
  }

  private startLoadShedding() {
    this.loadShedUntil = this.time.now + DIFFICULTY.loadSheddingDurationMs
    this.meme(localize(LOAD_SHEDDING, useGameStore.getState().settings.language))
    this.darkOverlay.setAlpha(0.82)
    this.road.setLoadShedding(true)
    // Headlight cone from cockpit
    this.tweens.add({
      targets: this.darkOverlay,
      alpha: 0.7,
      yoyo: true,
      duration: 400,
      repeat: 4,
    })
  }

  private updateEvents() {
    if (this.time.now >= this.loadShedUntil) {
      this.darkOverlay.setAlpha(0)
      this.road.setLoadShedding(false)
    }
  }

  private meme(text: string, duration = 1600) {
    EventBus.emit('meme-popup', { text, duration })
    const t = this.add
      .text(GAME_WIDTH / 2, 100, text, {
        fontFamily: 'Baloo 2, system-ui',
        fontSize: '16px',
        color: '#ffbe0b',
        stroke: '#1a0a2e',
        strokeThickness: 5,
        align: 'center',
        wordWrap: { width: 300 },
      })
      .setOrigin(0.5)
      .setDepth(70)
    this.tweens.add({
      targets: t,
      y: 80,
      alpha: 0,
      duration,
      onComplete: () => t.destroy(),
    })
  }

  private emitHud() {
    const speedKmh = Math.round(this.scrollSpeed * 0.35)
    useGameStore.getState().patchRun({
      score: this.score,
      coins: this.runCoins,
      speedKmh,
      fuel: this.fuel,
      dents: this.dents,
      chaseRemaining: this.chasing
        ? Math.max(0, (this.chaseUntil - this.time.now) / 1000)
        : null,
      hasHelmet: this.hasHelmet,
      turboActive: this.time.now < this.turboUntil,
    })
    EventBus.emit('score-update', {
      score: this.score,
      coins: this.runCoins,
      speed: speedKmh,
      fuel: this.fuel,
      dents: this.dents,
    })
  }

  private endGame(_reason: string) {
    if (this.gameOver) return
    this.gameOver = true
    const store = useGameStore.getState()
    const lang = store.settings.language
    const line = localize(pick(GAME_OVER_LINES), lang)
    store.setLastGameOverLine(line)
    store.setLastScore(this.score)
    store.setBestIfHigher(this.score)
    store.addCoins(this.runCoins)
    EventBus.emit('game-over', { score: this.score, coins: this.runCoins, reason: line })
    store.setScreen('gameover')
  }

  shutdown() {
    EventBus.off('controls', this.onControls, this)
    EventBus.off('horn-press', this.doHorn, this)
    EventBus.off('pause-request', this.onPauseRequest, this)
    EventBus.off('resume-request', this.onResumeRequest, this)
    EventBus.off('naka-decision', this.onNakaDecision, this)
    this.game?.events.off('blur', this.onPauseRequest, this)
    this.game?.events.off('hidden', this.onPauseRequest, this)
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.shutdown, this)
    this.events.off(Phaser.Scenes.Events.DESTROY, this.shutdown, this)
  }
}
