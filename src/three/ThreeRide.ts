import * as THREE from 'three'
import { EventBus } from '../EventBus'
import { useGameStore } from '../store/gameStore'
import { hornSystem } from '../game/systems/HornSystem'
import { hapticHeavy, hapticLight, hapticMedium, hapticNotify } from '../game/systems/Haptics'
import { DIFFICULTY } from '../game/config/difficulty'
import { BIKES } from '../game/data/bikes'
import {
  CHALAN,
  CHASE_ESCAPE,
  EID_MODE,
  GAME_OVER_LINES,
  HELMET_PASS,
  HORN_ADDICT,
  HORN_REACT_BACK,
  HORN_REACT_MOVE,
  LOAD_SHEDDING,
  NAKA_BANNER,
  NEAR_MISS,
  PETROL_PRICE,
  POLICE_CATCH,
  POYON_GUM,
  POYON_OIL,
  RARE_POPUPS,
  localize,
  type MemeLine,
} from '../game/data/memes'
import { findWheels, loadModels, ownMaterials, type ModelLibrary, type ModelName } from './models3d'
import { LANES, ROAD_HALF, World3D } from './world3d'
import { Overlay3D } from './overlay3d'
import { Cockpit3D } from './cockpit3d'

/**
 * The 3D ride: Blender models (glTF) on a Three.js road, seen from the
 * rider's eyes. Same rules as the 2D GameScene — traffic with personalities,
 * horn reactions, pickups, hazards, naka + police chase, load shedding and
 * Eid goats — fed into the same React HUD, store and EventBus.
 *
 * Coordinates: the bike sits at z = 0 and the world streams toward +z.
 * Anything ahead has a negative z. Units are metres and seconds.
 */

type Controls = { left: boolean; right: boolean; brake: boolean; horn: boolean; race?: boolean }

type NpcType =
  | 'mehran'
  | 'rickshaw'
  | 'truck'
  | 'wagon'
  | 'donkey'
  | 'wrongway'
  | 'onewheel'
  | 'doodh'
  | 'goat'
type HazardType = 'speedbreaker' | 'pothole' | 'gutter' | 'puddle'
type PickupType = 'coin' | 'fuel' | 'poyon' | 'helmet'

type NpcDef = {
  model: ModelName
  weight: number
  eidBoost?: number
  /** Own forward speed range, m/s (negative = coming at you) */
  speed: [number, number]
  scale: number
  wheelR: number
  ignoresHorn: boolean
  alwaysHonkBack: boolean
}

const NPC: Record<NpcType, NpcDef> = {
  mehran: { model: 'car_mehran', weight: 22, speed: [7, 11], scale: 1, wheelR: 0.27, ignoresHorn: false, alwaysHonkBack: false },
  rickshaw: { model: 'rickshaw', weight: 18, speed: [5, 7.5], scale: 1, wheelR: 0.25, ignoresHorn: false, alwaysHonkBack: false },
  // Source truck is 3.4 m wide; a Bedford is ~2.5 m and must fit a lane
  truck: { model: 'truck', weight: 10, speed: [6, 8.5], scale: 0.75, wheelR: 0.5, ignoresHorn: false, alwaysHonkBack: true },
  wagon: { model: 'wagon', weight: 12, speed: [7, 10], scale: 0.9, wheelR: 0.32, ignoresHorn: false, alwaysHonkBack: false },
  donkey: { model: 'donkey_cart', weight: 8, speed: [2, 3.5], scale: 0.9, wheelR: 0.29, ignoresHorn: true, alwaysHonkBack: false },
  wrongway: { model: 'wrong_way_bike', weight: 5, speed: [-9, -6], scale: 1, wheelR: 0.3, ignoresHorn: false, alwaysHonkBack: false },
  onewheel: { model: 'one_wheel_boy', weight: 7, speed: [9, 12], scale: 1, wheelR: 0.3, ignoresHorn: false, alwaysHonkBack: false },
  doodh: { model: 'doodh_wala', weight: 8, speed: [6, 8.5], scale: 1, wheelR: 0.3, ignoresHorn: false, alwaysHonkBack: false },
  goat: { model: 'bakra', weight: 5, eidBoost: 25, speed: [0, 0], scale: 1, wheelR: 1, ignoresHorn: true, alwaysHonkBack: false },
}

const HAZARD_MODEL: Record<HazardType, { model: ModelName; scale: THREE.Vector3Tuple }> = {
  // Speedbreaker spans the whole carriageway
  speedbreaker: { model: 'speed_breaker', scale: [2, 1, 0.6] },
  pothole: { model: 'pothole', scale: [0.55, 1, 0.55] },
  gutter: { model: 'open_gutter', scale: [0.6, 1, 0.6] },
  puddle: { model: 'puddle', scale: [0.5, 0.4, 0.6] },
}

const PICKUP_MODEL: Record<PickupType, { model: ModelName; scale: number; y: number }> = {
  coin: { model: 'coin', scale: 0.45, y: 0.55 },
  fuel: { model: 'fuel', scale: 0.4, y: 0.25 },
  poyon: { model: 'poyon_oil', scale: 0.6, y: 0.3 },
  helmet: { model: 'helmet', scale: 0.55, y: 0.6 },
}

type Entity = {
  cat: 'npc' | 'hazard' | 'pickup'
  type: NpcType | HazardType | PickupType
  root: THREE.Object3D
  body: THREE.Object3D | null
  wheels: { obj: THREE.Object3D; radius: number }[]
  parts: Record<string, THREE.Object3D>
  halfW: number
  halfL: number
  active: boolean
  // npc state
  lane: number
  targetX: number
  speed: number
  baseSpeed: number
  phase: number
  stopTimer: number
  reacting: number
  nearMissDone: boolean
  crossDir: number
  bubble: string | null
  bubbleUntil: number
  /** Naka: waved through the checkpoint by the police */
  waved: boolean
  nakaWait: number
}

const SPAWN_Z = -150
/** Keep things alive this far behind you so they don't pop out of the mirrors */
const DESPAWN_Z = 45
const PLAYER_HALF_WIDTH = 0.35
/** Half the bike's length (m): the bike body runs from z = -0.85 to +0.85 */
const BIKE_HALF_L = 0.85
const PLAYER_X_LIMIT = 3.3
/** 2D tuning is in px/s; this maps its base speed (220) to ~14 m/s (50 km/h) */
const BASE_SPEED = 14

/**
 * 3D difficulty. Tuned with tools/tuning/bot3d.js toward a 1–3 minute
 * average run; the 2D game keeps its own numbers in config/difficulty.ts.
 */
export const TUNING = {
  /** Seconds between traffic spawns, start → hardest */
  spawnStart: 1.5,
  spawnMin: 0.7,
  spawnRampSeconds: 180,
  /** A full tank lasts about this long at average speed */
  tankSeconds: 120,
  /** Seconds between fuel cans (sooner when the tank is low) */
  fuelEvery: [22, 34] as [number, number],
  /** Police bike: top speed a bit above the bike's, so traffic and braking decide the chase */
  policeTopSpeed: 29,
  policeAccel: 6.5,
  /** Rickshaws/wagons only brake or cut in at least this far ahead (m), so you can react */
  surpriseMinAhead: 30,
  /** Hitboxes as a share of the model's width: grazes count as near misses, not crashes */
  npcHitWidth: 0.78,
  bikeHitWidth: 0.85,
  /** Gap (m) past the hitbox that still counts as a near miss */
  nearMissGap: 0.6,
  /** Sideways speed (m/s) at full steer, and how fast you reach it */
  steerSpeed: 5.2,
  steerResponse: 14,
  /** Bike top speed (m/s) before the garage multiplier — 27 m/s ≈ 97 km/h */
  topSpeed: 27,
  /** Throttle (race) acceleration from standstill, m/s² (fades toward top speed) */
  accel: 5.5,
  /** Slowing when neither race nor brake is held, m/s² */
  coastDecel: 1.4,
  /** Brake deceleration from first touch → fully pressed (m/s²), and time to fully press */
  brakeDecel: [3, 8.5] as [number, number],
  brakeRampSeconds: 0.6,
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!
}
function rand(a: number, b: number) {
  return a + Math.random() * (b - a)
}

export class ThreeRide {
  private host: HTMLElement
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private bike = new THREE.Group()
  private cockpit: THREE.Object3D | null = null
  private steer: THREE.Object3D | null = null
  private world: World3D
  private overlay: Overlay3D
  private cockpitFx: Cockpit3D | null = null
  private dtAvg = 1 / 60
  private lib: ModelLibrary = new Map()
  private pools = new Map<string, Entity[]>()
  private entities: Entity[] = []
  private raf = 0
  private last = 0
  private running = false
  private paused = false
  private gameOver = false

  // Player
  private speed = BASE_SPEED
  private playerX: number = LANES[1]
  private lean = 0
  private steerVel = 0
  private bump = 0 // vertical jolt (speedbreaker)
  private jolt = 0 // roll jolt (pothole)
  private shake = 0
  private distance = 0
  private score = 0
  private bonus = 0
  private runCoins = 0
  private fuel = DIFFICULTY.maxFuel
  private dents = DIFFICULTY.maxDents
  private hasHelmet = false
  private now = 0
  private invulnUntil = 0
  private turboUntil = 0
  private milkSlowUntil = 0
  private stallUntil = 0
  private nearMissCd = 0
  /** Delayed actions on game time (pauses with the game, gone with the run) */
  private timers: { at: number; fn: () => void }[] = []
  /** Real-time waits (naka paper check happens while the world is frozen) */
  private realTimers: number[] = []
  /** What cost each dent, and why the run ended — for tuning */
  private dentLog: string[] = []
  private endReason = ''

  // Spawning & events
  private elapsed = 0
  private spawnAcc = 0
  private coinAcc = 0
  private hazAcc = 0
  private pupAcc = 0
  private fuelAcc = 25
  private hudAcc = 0
  private eidUntil = 0
  private nextEidAt = DIFFICULTY.eidModeIntervalMs
  private loadShedUntil = 0

  // Naka & chase
  private nextNakaAt = 0
  private naka: {
    group: THREE.Group
    arm: THREE.Object3D | null
    state: 'approach' | 'stopping' | 'waiting' | 'open' | 'smashed'
    armTarget: number
    /** The one lane the cones leave open, through the boom gate */
    openLane: number
    cones: { x: number; z: number; knocked: number; vx: number; vz: number; spin: number }[]
    coneMeshes: THREE.InstancedMesh[]
  } | null = null
  private policeSpeed = 0
  /** The police only count as catching you after they've been behind you */
  private policeBehind = false
  private chasing = false
  private chaseUntil = 0
  private police: Entity | null = null
  private policeMats: THREE.MeshLambertMaterial[] = []

  // Input
  private touch: Controls = { left: false, right: false, brake: false, horn: false, race: false }
  private brakeHeld = 0
  private keys = new Set<string>()
  private hornLatched = false

  constructor(host: HTMLElement) {
    this.host = host
    const w = host.clientWidth || 360
    const h = host.clientHeight || 640
    // Mid-range phones: cap pixel ratio, no MSAA on dense screens
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75)
    this.renderer = new THREE.WebGLRenderer({ antialias: dpr < 1.5, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.domElement.style.display = 'block'
    host.appendChild(this.renderer.domElement)

    this.camera = new THREE.PerspectiveCamera(68, w / h, 0.05, 220)
    // Rider's eye: above and behind the handlebars
    this.camera.position.set(0, 1.78, 0.95)
    this.camera.rotation.set(-0.13, 0, 0)
    this.bike.add(this.camera)
    this.scene.add(this.bike)

    this.world = new World3D(this.scene, this.bike)
    this.overlay = new Overlay3D(host)
    this.overlay.setStatus('loading 3D…')

    this.bindInput()
    if (import.meta.env.DEV) (window as unknown as { __ride?: ThreeRide }).__ride = this
    window.addEventListener('resize', this.onResize)
  }

  async load() {
    this.lib = await loadModels((d, t) => this.overlay.setStatus(`loading 3D… ${d}/${t}`))
    const cockpit = this.lib.get('cockpit')
    if (cockpit) {
      this.cockpit = cockpit
      this.bike.add(cockpit)
      this.steer = cockpit.getObjectByName('steer') ?? null
      this.cockpitFx = new Cockpit3D(this.bike, this.steer)
      // Ride the bike chosen in the garage
      Cockpit3D.paint(cockpit, BIKES[useGameStore.getState().selectedBike].color)
    }
    this.world.initProps(this.lib)
    this.overlay.setStatus('')
  }

  start() {
    this.running = true
    this.last = performance.now()
    this.now = 0
    this.nextNakaAt = rand(DIFFICULTY.nakaIntervalMin, DIFFICULTY.nakaIntervalMax)
    useGameStore.getState().patchRun({
      score: 0,
      coins: 0,
      fuel: this.fuel,
      dents: this.dents,
      speedKmh: Math.round(this.speed * 3.6),
      chaseRemaining: null,
      hasHelmet: false,
      turboActive: false,
    })
    // A little traffic so the road isn't empty at the start
    for (let i = 0; i < 5; i++) this.spawnNpc(-30 - i * 22, i === 0 ? 'rickshaw' : undefined)
    this.raf = requestAnimationFrame(this.loop)
  }

  /** Snapshot of the current run, for tuning and debugging. */
  runStats() {
    return {
      seconds: this.elapsed,
      score: this.score,
      over: this.gameOver,
      endReason: this.endReason,
      dentLog: [...this.dentLog],
      coins: this.runCoins,
      fuel: this.fuel,
    }
  }

  /** Fresh run in the same scene, without reloading models (used by the tuning bot). */
  resetRun() {
    for (const e of this.entities) this.release(e)
    this.entities = []
    if (this.police) this.release(this.police)
    this.police = null
    if (this.naka) this.scene.remove(this.naka.group)
    this.naka = null
    this.world.setNight(false)
    Object.assign(this, {
      gameOver: false, paused: false, speed: BASE_SPEED, playerX: LANES[1], lean: 0, steerVel: 0, brakeHeld: 0, bump: 0, jolt: 0, shake: 0,
      distance: 0, score: 0, bonus: 0, runCoins: 0, fuel: DIFFICULTY.maxFuel, dents: DIFFICULTY.maxDents,
      hasHelmet: false, now: 0, invulnUntil: 0, turboUntil: 0, milkSlowUntil: 0, stallUntil: 0, nearMissCd: 0,
      dentLog: [], endReason: '', timers: [], elapsed: 0, spawnAcc: 0, coinAcc: 0, hazAcc: 0, pupAcc: 0, fuelAcc: 25, hudAcc: 0,
      eidUntil: 0, nextEidAt: DIFFICULTY.eidModeIntervalMs, loadShedUntil: 0,
      chasing: false, chaseUntil: 0,
      nextNakaAt: rand(DIFFICULTY.nakaIntervalMin, DIFFICULTY.nakaIntervalMax),
    })
    for (let i = 0; i < 5; i++) this.spawnNpc(-30 - i * 22, i === 0 ? 'rickshaw' : undefined)
  }

  // ================================================================ input

  private onControls = (c: Controls) => {
    this.touch = c
  }
  private onHornPress = () => this.doHorn()
  private onPause = () => {
    this.paused = true
  }
  private onResume = () => {
    this.paused = false
    this.last = performance.now()
  }
  private onNakaDecision = (d: { choice: 'papers' | 'chai' | 'run' }) => this.resolveNaka(d.choice)
  private onKeyDown = (e: KeyboardEvent) => {
    this.keys.add(e.key.toLowerCase())
    if ((e.key === 'h' || e.key === 'H') && !this.hornLatched) {
      this.hornLatched = true
      this.doHorn()
    }
  }
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase())
    if (e.key === 'h' || e.key === 'H') this.hornLatched = false
  }

  private bindInput() {
    EventBus.on('controls', this.onControls)
    EventBus.on('horn-press', this.onHornPress)
    EventBus.on('pause-request', this.onPause)
    EventBus.on('resume-request', this.onResume)
    EventBus.on('naka-decision', this.onNakaDecision)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
  }

  private controls(): Controls {
    const k = this.keys
    return {
      left: this.touch.left || k.has('arrowleft') || k.has('a'),
      right: this.touch.right || k.has('arrowright') || k.has('d'),
      brake: this.touch.brake || k.has(' '),
      horn: this.touch.horn || k.has('h'),
      race: !!this.touch.race || k.has('arrowup') || k.has('w'),
    }
  }

  private onResize = () => {
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
  }

  private lang() {
    return useGameStore.getState().settings.language
  }
  private vol() {
    return useGameStore.getState().settings.soundVolume
  }
  private meme(line: MemeLine | string, duration = 1600) {
    const text = typeof line === 'string' ? line : localize(line, this.lang())
    EventBus.emit('meme-popup', { text, duration })
  }

  // ================================================================ pools

  private acquire(key: string, model: ModelName, cat: Entity['cat'], type: Entity['type'], scale: THREE.Vector3Tuple | number): Entity | null {
    const tpl = this.lib.get(model)
    if (!tpl) return null
    let pool = this.pools.get(key)
    if (!pool) {
      pool = []
      this.pools.set(key, pool)
    }
    let e = pool.find((x) => !x.active)
    if (!e) {
      const root = tpl.clone()
      if (typeof scale === 'number') root.scale.setScalar(scale)
      else root.scale.set(...scale)
      const box = new THREE.Box3().setFromObject(root)
      const size = box.getSize(new THREE.Vector3())
      const parts: Record<string, THREE.Object3D> = {}
      root.traverse((o) => {
        if (o.name.startsWith('part_') && !parts[o.name]) parts[o.name] = o
      })
      const radius = cat === 'npc' ? NPC[type as NpcType].wheelR * (typeof scale === 'number' ? scale : 1) : 1
      e = {
        cat,
        type,
        root,
        body: root.getObjectByName('body') ?? null,
        wheels: findWheels(root).map((obj) => ({ obj, radius })),
        parts,
        halfW: size.x / 2,
        halfL: size.z / 2,
        active: false,
        lane: 0,
        targetX: 0,
        speed: 0,
        baseSpeed: 0,
        phase: 0,
        stopTimer: 0,
        reacting: 0,
        nearMissDone: false,
        crossDir: 0,
        bubble: null,
        bubbleUntil: 0,
        waved: false,
        nakaWait: 0,
      }
      this.scene.add(root)
      pool.push(e)
    }
    e.active = true
    e.root.visible = true
    e.root.rotation.set(0, 0, 0)
    e.root.position.set(0, 0, 0)
    if (e.body) {
      e.body.position.set(0, 0, 0)
      e.body.rotation.set(0, 0, 0)
    }
    e.nearMissDone = false
    e.bubble = null
    e.stopTimer = 0
    e.reacting = 0
    e.waved = false
    e.nakaWait = 0
    e.phase = Math.random() * 10
    this.entities.push(e)
    return e
  }

  private release(e: Entity) {
    e.active = false
    e.root.visible = false
    e.bubble = null
  }

  // ================================================================ spawning

  private pickNpcType(): NpcType {
    const eid = this.now < this.eidUntil
    let total = 0
    for (const t of Object.keys(NPC) as NpcType[]) total += NPC[t].weight + (eid ? NPC[t].eidBoost ?? 0 : 0)
    let r = Math.random() * total
    for (const t of Object.keys(NPC) as NpcType[]) {
      r -= NPC[t].weight + (eid ? NPC[t].eidBoost ?? 0 : 0)
      if (r <= 0) return t
    }
    return 'mehran'
  }

  private laneBusy(lane: number, z: number, gap = 14) {
    return this.entities.some(
      (e) => e.active && e.cat === 'npc' && e.lane === lane && Math.abs(e.root.position.z - z) < gap,
    )
  }

  private spawnNpc(z = SPAWN_Z, forced?: NpcType) {
    const type = forced ?? this.pickNpcType()
    const def = NPC[type]
    const lane = Math.floor(Math.random() * LANES.length)
    if (type !== 'goat' && this.laneBusy(lane, z)) return
    const e = this.acquire(`npc:${type}`, def.model, 'npc', type, def.scale)
    if (!e) return
    e.lane = lane
    e.targetX = LANES[lane]
    e.baseSpeed = e.speed = rand(def.speed[0], def.speed[1])
    e.root.position.set(e.targetX, 0, z)

    if (type === 'wrongway') {
      // Faces you, riding against traffic
      e.root.rotation.y = Math.PI
      e.nearMissDone = false
    } else if (type === 'goat') {
      // Bakra wanders across the road from one side
      e.crossDir = Math.random() < 0.5 ? 1 : -1
      e.root.position.x = -e.crossDir * (ROAD_HALF + 1.5)
      e.targetX = e.root.position.x
      e.root.rotation.y = e.crossDir > 0 ? -Math.PI / 2 : Math.PI / 2
      e.lane = -1
    }
  }

  private spawnHazard() {
    const type = pick(['speedbreaker', 'pothole', 'gutter', 'puddle'] as const)
    const def = HAZARD_MODEL[type]
    const e = this.acquire(`hz:${type}`, def.model, 'hazard', type, def.scale)
    if (!e) return
    const x = type === 'speedbreaker' ? 0 : pick(LANES)
    e.root.position.set(x, 0, SPAWN_Z * 0.95)
    if (type !== 'speedbreaker') e.root.rotation.y = Math.random() * Math.PI
  }

  private spawnPickup(type: PickupType) {
    const def = PICKUP_MODEL[type]
    const e = this.acquire(`pu:${type}`, def.model, 'pickup', type, def.scale)
    if (!e) return
    e.root.position.set(pick(LANES), def.y, SPAWN_Z * 0.9)
  }

  private spawnLogic(dt: number) {
    const t = Math.min(1, this.elapsed / TUNING.spawnRampSeconds)
    const interval = TUNING.spawnStart + (TUNING.spawnMin - TUNING.spawnStart) * t
    this.spawnAcc += dt
    if (this.spawnAcc >= interval) {
      this.spawnAcc = 0
      this.spawnNpc()
    }

    this.coinAcc += dt
    if (this.coinAcc > 1) {
      this.coinAcc = 0
      if (Math.random() < DIFFICULTY.coinChancePerSec) this.spawnPickup('coin')
    }
    this.hazAcc += dt
    if (this.hazAcc > 1.2) {
      this.hazAcc = 0
      if (Math.random() < DIFFICULTY.hazardChancePerSec) this.spawnHazard()
    }
    this.pupAcc += dt
    if (this.pupAcc > 2) {
      this.pupAcc = 0
      if (Math.random() < DIFFICULTY.powerUpChancePerSec) this.spawnPickup(pick(['poyon', 'helmet'] as const))
    }
    // Fuel cans come regularly, a bit sooner when you're running low
    this.fuelAcc -= dt * (this.fuel < 35 ? 1.6 : 1)
    if (this.fuelAcc <= 0) {
      this.fuelAcc = rand(...TUNING.fuelEvery)
      this.spawnPickup('fuel')
    }

    if (!this.naka && !this.chasing && this.now * 1000 >= this.nextNakaAt) this.spawnNaka()

    if (this.now >= this.loadShedUntil && Math.random() < (DIFFICULTY.loadSheddingChancePerMin / 60) * dt) {
      this.loadShedUntil = this.now + DIFFICULTY.loadSheddingDurationMs / 1000
      this.world.setNight(true)
      this.meme(LOAD_SHEDDING)
    }
    if (this.loadShedUntil > 0 && this.now >= this.loadShedUntil) {
      this.loadShedUntil = 0
      this.world.setNight(false)
    }

    if (this.now * 1000 >= this.nextEidAt) {
      this.nextEidAt += DIFFICULTY.eidModeIntervalMs
      this.eidUntil = this.now + DIFFICULTY.eidModeDurationMs / 1000
      this.meme(EID_MODE, 2500)
    }
  }

  // ================================================================ horn

  private doHorn() {
    if (this.gameOver || this.paused || !this.running) return
    hornSystem.unlock()
    const store = useGameStore.getState()
    const { hornAddict } = hornSystem.playRandom(store.settings.soundVolume, store.unlockedHorns)
    void hapticLight()
    this.bump = Math.max(this.bump, 0.012)
    if (hornAddict) {
      hornSystem.playWhistle(store.settings.soundVolume)
      store.addAchievement('horn_addict')
      this.meme(HORN_ADDICT)
    }

    for (const e of this.entities) {
      if (!e.active || e.cat !== 'npc') continue
      const z = e.root.position.z
      if (z > -4 || z < -45) continue
      if (Math.abs(e.root.position.x - this.playerX) > e.halfW + 0.9) continue
      const def = NPC[e.type as NpcType]
      if (def.ignoresHorn) {
        if (e.type === 'donkey') this.say(e, 'Dhenchu! 🫏')
        continue
      }
      const roll = def.alwaysHonkBack ? 0.95 : Math.random()
      if (roll < 0.6 && e.type !== 'wrongway') {
        // Moves over if there's room, otherwise stays put
        const dir = e.root.position.x < this.playerX ? -1 : 1
        if (this.tryLane(e, e.lane + dir) || this.tryLane(e, e.lane - dir)) {
          e.reacting = 0.8
          this.say(e, localize(pick(HORN_REACT_MOVE), this.lang()))
        }
      } else if (roll >= 0.9) {
        this.later(0.22, () => hornSystem.play(e.type === 'truck' ? 'truck' : 'rickshaw', this.vol()))
        this.say(e, localize(pick(HORN_REACT_BACK), this.lang()))
      }
    }
  }

  private later(seconds: number, fn: () => void) {
    this.timers.push({ at: this.now + seconds, fn })
  }

  private say(e: Entity, text: string) {
    e.bubble = text
    e.bubbleUntil = this.now + 1.3
  }

  // ================================================================ loop

  private loop = (t: number) => {
    this.raf = requestAnimationFrame(this.loop)
    const dt = Math.min(0.05, (t - this.last) / 1000)
    this.last = t
    this.overlay.tickFps(dt)
    // Slower phone: refresh the mirrors less often before anything else suffers
    this.dtAvg += (dt - this.dtAvg) * 0.05
    if (this.cockpitFx) this.cockpitFx.mirrorEvery = this.dtAvg > 1 / 40 ? 6 : 3
    if (this.running && !this.paused && !this.gameOver && this.naka?.state !== 'waiting') {
      this.update(dt)
    }
    this.cockpitFx?.renderMirrors(this.renderer, this.scene)
    this.renderer.render(this.scene, this.camera)
  }

  /** One simulation step. Public so the 3D ride can be stepped from devtools. */
  update(dt: number) {
    this.now += dt
    this.elapsed += dt
    const c = this.controls()
    if (this.timers.length) {
      const due = this.timers.filter((x) => x.at <= this.now)
      if (due.length) {
        this.timers = this.timers.filter((x) => x.at > this.now)
        for (const x of due) if (!this.gameOver) x.fn()
      }
    }
    const bike = BIKES[useGameStore.getState().selectedBike]

    // ---- speed
    // You choose your speed: race pulls toward the bike's top speed
    let target = TUNING.topSpeed * bike.speedMul
    if (this.now < this.turboUntil) target *= 1.35
    else if (this.turboUntil > 0 && this.now < this.turboUntil + 1.5) target *= 0.75 // POYON gum
    if (this.now < this.milkSlowUntil) target *= 0.55
    if (bike.stallChancePerSec > 0 && this.now >= this.stallUntil && Math.random() < bike.stallChancePerSec * dt) {
      this.stallUntil = this.now + 1
      this.meme('Engine stall!')
    }
    if (this.now < this.stallUntil) target *= 0.1
    if (c.brake) {
      // Brakes bite progressively: gentle at first, firm after ~0.6 s held
      this.brakeHeld = Math.min(1, this.brakeHeld + dt / TUNING.brakeRampSeconds)
      const decel = (TUNING.brakeDecel[0] + (TUNING.brakeDecel[1] - TUNING.brakeDecel[0]) * this.brakeHeld) * bike.brakeMul
      this.speed = Math.max(0, this.speed - decel * dt)
      if (this.speed > 10 && this.brakeHeld > 0.8 && Math.random() < 0.03) hornSystem.playScreech(this.vol())
    } else {
      this.brakeHeld = 0
      if (c.race && this.now >= this.stallUntil) {
        // Throttle: strong pull at low speed that fades near top speed; above it (after turbo) ease back
        const d = target - this.speed
        const pull = TUNING.accel * Math.max(0.15, 1 - (this.speed / target) ** 2)
        this.speed += d > 0 ? Math.min(d, pull * dt) : Math.max(d, -2.5 * dt)
      } else {
        // Off the throttle: engine braking and drag
        this.speed = Math.max(0, this.speed - TUNING.coastDecel * dt)
      }
    }

    // ---- steering, lean, bumps
    const steerInput = (c.right ? 1 : 0) - (c.left ? 1 : 0)
    // Quick but not instant: lateral speed eases in so taps make small corrections
    this.steerVel = THREE.MathUtils.lerp(this.steerVel, steerInput * TUNING.steerSpeed, 1 - Math.exp(-TUNING.steerResponse * dt))
    this.playerX = THREE.MathUtils.clamp(this.playerX + this.steerVel * dt, -PLAYER_X_LIMIT, PLAYER_X_LIMIT)
    this.lean = THREE.MathUtils.lerp(this.lean, (-this.steerVel / TUNING.steerSpeed) * 0.17, 1 - Math.exp(-8 * dt))
    this.bump = Math.max(0, this.bump - dt * 0.4)
    this.jolt *= Math.exp(-8 * dt)
    this.shake = Math.max(0, this.shake - dt)
    const t = this.now
    this.bike.position.x = this.playerX + (this.shake > 0 ? (Math.random() - 0.5) * this.shake * 0.25 : 0)
    this.bike.position.y =
      Math.sin(t * 27) * 0.004 * (this.speed / 15) +
      Math.sin(this.bump * 40) * this.bump * 6 +
      (this.shake > 0 ? (Math.random() - 0.5) * this.shake * 0.12 : 0)
    this.bike.rotation.z = this.lean + Math.sin(t * 40) * this.jolt
    // The rider's head stays a bit more level than the bike; the road buzzes more at speed
    const buzz = Math.max(0, this.speed - 8) * 0.00012
    this.camera.rotation.z = -this.lean * 0.35 + (Math.random() - 0.5) * buzz
    this.camera.rotation.x = -0.13 + (Math.random() - 0.5) * buzz
    if (this.steer) {
      this.steer.rotation.y = THREE.MathUtils.lerp(this.steer.rotation.y, -steerInput * 0.14, 1 - Math.exp(-10 * dt))
    }
    if (this.cockpit) {
      this.cockpit.visible = this.now > this.invulnUntil || Math.floor(this.now * 11) % 2 === 0
    }

    // ---- world
    const move = this.speed * dt
    this.distance += move
    this.world.update(move, dt)
    this.spawnLogic(dt)
    this.updateEntities(dt, move)
    this.updateNaka(dt, move, c)
    this.updatePolice(dt)

    // ---- fuel, score, HUD
    const avgSpeed = TUNING.topSpeed * 0.75
    this.fuel = Math.max(0, this.fuel - (DIFFICULTY.maxFuel / TUNING.tankSeconds) * (0.2 + 0.8 * (this.speed / avgSpeed)) * dt)
    this.score = Math.floor(this.distance / 2) + this.runCoins * 5 + this.bonus
    if (this.fuel <= 0) this.endRun('fuel')

    // Sense of speed: the view widens as you go faster and on Poyon turbo
    const fov = 66 + THREE.MathUtils.clamp((this.speed - BASE_SPEED) * 0.55, -4, 10)
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, fov, 1 - Math.exp(-3 * dt))
      this.camera.updateProjectionMatrix()
    }
    this.cockpitFx?.setSpeed(this.speed * 3.6, this.now < this.turboUntil, this.fuel < 25)
    this.overlay.setSpeedLines(this.now < this.turboUntil ? 1 : THREE.MathUtils.clamp((this.speed - 22) / 8, 0, 0.5))
    this.overlay.setSiren(this.chasing ? (Math.floor(this.now * 7) % 2 === 0 ? 'red' : 'blue') : null)

    this.hudAcc += dt
    if (this.hudAcc > 0.1) {
      this.hudAcc = 0
      useGameStore.getState().patchRun({
        score: this.score,
        coins: this.runCoins,
        speedKmh: Math.round(this.speed * 3.6),
        fuel: this.fuel,
        dents: this.dents,
        hasHelmet: this.hasHelmet,
        turboActive: this.now < this.turboUntil,
        chaseRemaining: this.chasing ? Math.max(0, this.chaseUntil - this.now) : null,
      })
      if (this.chasing) EventBus.emit('chase-timer', { remaining: Math.max(0, this.chaseUntil - this.now) })
    }
  }

  private updateEntities(dt: number, move: number) {
    for (const e of this.entities) if (e.active && e.cat === 'npc') this.npcBehaviour(e, dt)
    this.followTraffic(dt)
    for (const e of this.entities) {
      if (!e.active) continue
      const r = e.root
      const own = e.cat === 'npc' ? e.speed : 0
      r.position.z += move - own * dt
      if (e.cat === 'npc' && e.type !== 'goat') {
        r.position.x = THREE.MathUtils.lerp(r.position.x, e.targetX, 1 - Math.exp(-2.2 * dt))
      }
      if (e.cat === 'pickup') {
        r.rotation.y += dt * 2.4
        r.position.y = PICKUP_MODEL[e.type as PickupType].y + Math.sin(this.now * 3 + e.phase) * 0.06
        // Delivery Rider's coin magnet: nearby coins drift into your path
        const magnet = BIKES[useGameStore.getState().selectedBike].magnetRadius / 30 // 2D px → m
        if (e.type === 'coin' && magnet > 0 && r.position.z > -12 && r.position.z < 1 && Math.abs(r.position.x - this.playerX) < magnet) {
          r.position.x = THREE.MathUtils.lerp(r.position.x, this.playerX, 1 - Math.exp(-6 * dt))
        }
      }

      const z = r.position.z
      const dx = Math.abs(r.position.x - this.playerX)
      const bikeHalf = PLAYER_HALF_WIDTH * TUNING.bikeHitWidth * BIKES[useGameStore.getState().selectedBike].hitboxScale
      const overlapZ = Math.abs(z) < e.halfL + BIKE_HALF_L

      if (overlapZ) {
        if (e.cat === 'npc' && dx < e.halfW * TUNING.npcHitWidth + bikeHalf) {
          if (this.now >= this.invulnUntil && !this.gameOver) this.hitNpc(e)
          this.separateFromBike(e, bikeHalf)
        } else if (e.cat === 'hazard' && (e.type === 'speedbreaker' || dx < e.halfW * 0.8 + bikeHalf)) {
          this.hitHazard(e)
          this.release(e)
          continue
        } else if (e.cat === 'pickup' && dx < 0.8) {
          this.collect(e)
          this.release(e)
          continue
        }
      }

      // Near miss: passing alongside without touching
      if (e.cat === 'npc' && !e.nearMissDone && z > 0 && z < e.halfL + 1) {
        e.nearMissDone = true
        const gap = dx - (e.halfW * TUNING.npcHitWidth + bikeHalf)
        if (gap > 0 && gap < TUNING.nearMissGap && this.now > this.nearMissCd) {
          this.nearMissCd = this.now + 1.5
          this.bonus += DIFFICULTY.nearMissBonus
          const line = Math.random() < 0.08 ? pick(RARE_POPUPS) : pick(NEAR_MISS)
          this.meme(line)
          void hapticLight()
        }
      }

      // Trucks lean on the horn when you sit right behind them
      if (e.type === 'truck' && z < -10 && z > -30 && dx < 0.8 && Math.random() < 0.3 * dt) {
        hornSystem.play('truck', this.vol())
      }

      if (z > DESPAWN_Z || z < SPAWN_Z - 60) this.release(e)
    }
    this.entities = this.entities.filter((e) => e.active)
    this.resolveOverlaps()
  }

  /** Footprint of a vehicle on the road (goats walk sideways, so their extents swap). */
  private extents(e: Entity) {
    return e.type === 'goat' ? { hw: e.halfL, hl: e.halfW } : { hw: e.halfW, hl: e.halfL }
  }

  /** Is the strip of road around x, between zFrom and zTo, free of vehicles (and the bike)? */
  private stripFree(x: number, halfW: number, zFrom: number, zTo: number, self: Entity) {
    for (const o of this.entities) {
      if (o === self || !o.active || o.cat !== 'npc') continue
      const { hw, hl } = this.extents(o)
      const oz = o.root.position.z
      if (oz + hl < zFrom || oz - hl > zTo) continue
      // Where it is and where it is heading both count
      if (Math.abs(o.root.position.x - x) < hw + halfW + 0.25 || Math.abs(o.targetX - x) < hw + halfW + 0.25) return false
    }
    if (Math.abs(this.playerX - x) < halfW + 0.6 && BIKE_HALF_L > zFrom && -BIKE_HALF_L < zTo) return false
    return true
  }

  /** Change lane only into a gap. Returns true if it moved. */
  private tryLane(e: Entity, lane: number) {
    if (lane < 0 || lane >= LANES.length || lane === e.lane) return false
    const z = e.root.position.z
    const room = 4 + Math.abs(e.speed) * 0.6
    if (!this.stripFree(LANES[lane], e.halfW, z - e.halfL - room, z + e.halfL + room, e)) return false
    e.lane = lane
    e.targetX = LANES[lane]
    return true
  }

  /**
   * Car-following: nobody drives through the vehicle in front. Each vehicle
   * slows to keep a gap to whatever is ahead in its path: another vehicle,
   * a goat crossing, your bike (for traffic behind you), or the naka.
   */
  private followTraffic(dt: number) {
    const n = this.naka
    const gateZ = n ? this.nakaGateZ() : 0
    const taperZ = gateZ + 20
    let gateBusy = false
    if (n) for (const o of this.entities) if (o.active && o.waved && Math.abs(o.root.position.z - gateZ) < 7) gateBusy = true

    for (const e of this.entities) {
      if (!e.active || e.cat !== 'npc' || e.type === 'goat') continue
      const ez = e.root.position.z
      const ex = e.root.position.x
      const dir = e.type === 'wrongway' ? 1 : -1 // direction of travel in z
      let gap = Infinity
      let leadSpeed = 0
      const consider = (oz: number, ohl: number, ox: number, ohw: number, ospeed: number) => {
        if ((oz - ez) * dir <= 0) return // not in front
        if (Math.abs(ox - ex) > (ohw + e.halfW) * 0.9 && Math.abs(ox - e.targetX) > (ohw + e.halfW) * 0.9) return
        const g = Math.abs(oz - ez) - ohl - e.halfL
        if (g < gap) {
          gap = g
          leadSpeed = ospeed
        }
      }
      for (const o of this.entities) {
        if (o === e || !o.active || o.cat !== 'npc') continue
        const { hw, hl } = this.extents(o)
        // An oncoming vehicle is an obstacle you must stop for
        const os = o.type === 'goat' ? 0 : (o.type === 'wrongway') !== (e.type === 'wrongway') ? -5 : o.speed
        consider(o.root.position.z, hl, o.root.position.x, hw, os)
      }
      consider(0, BIKE_HALF_L, this.playerX, 0.45, e.type === 'wrongway' ? -5 : this.speed)

      // Naka: merge into the open lane, wait at the boom, get waved through one by one
      if (n && e.type !== 'wrongway' && ez > gateZ && ez < taperZ + 45) {
        if (e.lane !== n.openLane) {
          this.tryLane(e, e.lane + Math.sign(n.openLane - e.lane))
          if (e.lane !== n.openLane) consider(taperZ, 0.3, e.targetX, 0.3, 0) // cones
        } else if (!e.waved && n.state !== 'open' && n.state !== 'smashed') {
          consider(gateZ + 1.2, 0, e.targetX, 0.3, 0) // stop line at the boom
          if (ez - e.halfL - (gateZ + 1.2) < 1.5 && e.speed < 0.8) {
            e.nakaWait += dt
            if (e.nakaWait > 1.1 && !gateBusy && n.state !== 'waiting') {
              e.waved = true
              gateBusy = true
            }
          }
        }
        if (Math.abs(ez - gateZ) < 9) e.speed = Math.min(e.speed, 5) // crawl past the police
      }

      if (gap < Infinity) {
        const safe = 2.2 + Math.max(0, e.speed) * 0.7
        if (gap < safe) e.speed = Math.min(e.speed, Math.max(0, leadSpeed + (gap - 1.6) * 1.3))
      }
      if (e.type === 'wrongway' && gap < 14) {
        // Wrong-way rider swerves around whatever is in the way, or stops
        if (!this.tryLane(e, e.lane - 1)) this.tryLane(e, e.lane + 1)
      }
    }
  }

  /** Last line of defence: vehicles never overlap, whatever happened this frame. */
  private resolveOverlaps() {
    const list = this.entities.filter((e) => e.active && e.cat === 'npc' && e.type !== 'goat')
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!
        const b = list[j]!
        const dz = a.root.position.z - b.root.position.z
        const minZ = a.halfL + b.halfL + 0.2
        if (Math.abs(dz) >= minZ) continue
        if (Math.abs(a.root.position.x - b.root.position.x) >= (a.halfW + b.halfW) * 0.9) continue
        // Push the one behind (larger z) back so the pair just touches
        const [front, back] = dz < 0 ? [a, b] : [b, a]
        back.root.position.z = front.root.position.z + minZ
        if (back.type !== 'wrongway') back.speed = Math.min(back.speed, Math.max(0, front.speed))
      }
    }
  }

  /** The bike and a vehicle can touch but never overlap. */
  private separateFromBike(e: Entity, bikeHalf: number) {
    const ez = e.root.position.z
    const ex = e.root.position.x
    const penZ = e.halfL + BIKE_HALF_L - Math.abs(ez)
    const penX = e.halfW * TUNING.npcHitWidth + bikeHalf - Math.abs(ex - this.playerX)
    if (penZ < penX + 0.15) {
      if (ez < 0) {
        // You ran into its back: you can't go faster than it while touching
        e.root.position.z = -(e.halfL + BIKE_HALF_L + 0.02)
        this.speed = Math.min(this.speed, Math.max(0, e.speed))
      } else {
        // It ran into you from behind
        e.root.position.z = e.halfL + BIKE_HALF_L + 0.02
        e.speed = Math.min(e.speed, this.speed)
      }
    } else {
      // Side contact: you get pushed out
      this.playerX = ex + Math.sign(this.playerX - ex || 1) * (e.halfW * TUNING.npcHitWidth + bikeHalf + 0.02)
      this.steerVel = 0
    }
  }

  private npcBehaviour(e: Entity, dt: number) {
    const type = e.type as NpcType
    const r = e.root
    e.phase += dt
    e.reacting = Math.max(0, e.reacting - dt)

    // Random lane wander (not right on top of you)
    if (type !== 'goat' && type !== 'wrongway' && !e.reacting && r.position.z < -25 && Math.random() < 0.25 * dt) {
      this.tryLane(e, e.lane + (Math.random() < 0.5 ? -1 : 1))
    }

    // Rickshaws brake out of nowhere for a sawari; wagons cut across and stop
    if (type === 'rickshaw' && e.stopTimer <= 0 && r.position.z < -TUNING.surpriseMinAhead && Math.random() < 0.25 * dt) {
      e.stopTimer = rand(1.2, 2.2)
    }
    if (type === 'wagon' && e.stopTimer <= 0 && r.position.z < -TUNING.surpriseMinAhead && Math.random() < 0.18 * dt) {
      // Cuts across to pick up passengers, then stops
      this.tryLane(e, e.lane + (Math.random() < 0.5 ? -1 : 1))
      e.stopTimer = 1.5
    }
    if (e.stopTimer > 0) {
      e.stopTimer -= dt
      e.speed = THREE.MathUtils.lerp(e.speed, 0, 1 - Math.exp(-4 * dt))
    } else if (type !== 'goat') {
      e.speed = THREE.MathUtils.lerp(e.speed, e.baseSpeed, 1 - Math.exp(-1.5 * dt))
    }

    // Wheels roll at the vehicle's own ground speed
    for (const w of e.wheels) w.obj.rotation.x -= (e.speed / w.radius) * dt

    const b = e.body
    const p = e.phase
    // Each case sets its own sway; start level so nothing builds up frame after frame
    if (b) b.rotation.z = 0
    switch (type) {
      case 'rickshaw':
        if (b) {
          b.rotation.z = Math.sin(p * 5.2) * 0.045
          b.rotation.y = Math.sin(p * 2.1) * 0.02
          b.position.y = Math.abs(Math.sin(p * 7)) * 0.025
        }
        break
      case 'truck':
        if (b) {
          b.rotation.z = Math.sin(p * 1.6) * 0.018
          b.position.y = Math.sin(p * 3.1) * 0.012
        }
        break
      case 'donkey': {
        const d = e.parts['part_donkey']
        if (d) {
          d.position.y = Math.abs(Math.sin(p * 6)) * 0.05
          d.rotation.x = Math.sin(p * 6) * 0.04
        }
        if (b) b.rotation.z = Math.sin(p * 3) * 0.02
        break
      }
      case 'onewheel':
        // Wheelie: front up, weaving between lanes
        r.rotation.x = 0.32 + Math.sin(p * 3.3) * 0.08
        r.position.y = 0.15
        r.rotation.z = Math.sin(p * 2.2) * 0.12
        e.targetX = LANES[e.lane] + Math.sin(p * 1.4) * 0.5
        break
      case 'goat': {
        // Walks across, legs swinging, head bobbing; stops to stare sometimes
        if (e.stopTimer <= 0 && Math.random() < 0.15 * dt) e.stopTimer = rand(0.6, 1.4)
        const walking = e.stopTimer <= 0
        if (walking) r.position.x += e.crossDir * 1.3 * dt
        const swing = walking ? Math.sin(p * 9) * 0.5 : 0
        const legs = ['part_leg1_1', 'part_leg11', 'part_leg_1_1', 'part_leg_11']
        legs.forEach((n, i) => {
          const leg = e.parts[n]
          if (leg) leg.rotation.x = (i === 0 || i === 3 ? swing : -swing)
        })
        const head = e.parts['part_ghead']
        if (head) head.rotation.x = walking ? Math.sin(p * 4.5) * 0.12 : Math.sin(p * 1.2) * 0.3
        if (Math.abs(r.position.x) > ROAD_HALF + 3) this.release(e)
        break
      }
      default:
        if (b) {
          b.rotation.x = Math.sin(p * 4.3) * 0.008
          b.position.y = Math.sin(p * 6.7) * 0.01
        }
    }
    // Lean into lane changes
    // Gentle body roll into lane changes (a few degrees at most)
    if (b && type !== 'goat') b.rotation.z += THREE.MathUtils.clamp((e.targetX - r.position.x) * -0.03, -0.05, 0.05)
  }

  // ================================================================ hits & pickups

  private hitNpc(e: Entity) {
    if (this.now < this.invulnUntil || this.gameOver) return
    if (e.type === 'doodh') {
      this.milkSlowUntil = this.now + 2.5
      this.overlay.splash('rgba(255,255,255,0.75)')
      this.meme('Doodh hi doodh!')
    } else {
      this.meme(e.type === 'truck' ? 'Dekh magar pyar se!' : e.type === 'donkey' ? 'Gadha bhi hans raha hai' : 'Oye! Dent pe dent!')
    }
    this.speed *= 0.45
    this.takeDent(e.type)
  }

  private takeDent(source: string) {
    this.dentLog.push(source)
    this.overlay.splash('rgba(255,0,60,0.5)')
    this.dents -= 1
    this.invulnUntil = this.now + DIFFICULTY.invulnMs / 1000
    this.shake = 0.45
    hornSystem.playCrash(this.vol())
    void hapticHeavy()
    if (this.dents <= 0) this.endRun('dents')
  }

  private hitHazard(e: Entity) {
    switch (e.type as HazardType) {
      case 'speedbreaker':
        this.speed *= 0.85
        this.bump = 0.06
        void hapticMedium()
        break
      case 'pothole':
        this.jolt = 0.05
        this.bump = 0.03
        void hapticLight()
        break
      case 'gutter':
        if (this.now >= this.invulnUntil) {
          this.meme('Gutter mein gaya!')
          this.takeDent('gutter')
        }
        break
      case 'puddle':
        this.overlay.splash('rgba(90,170,220,0.55)')
        break
    }
  }

  private collect(e: Entity) {
    switch (e.type as PickupType) {
      case 'coin':
        this.runCoins += 1
        void hapticLight()
        break
      case 'poyon':
        this.turboUntil = this.now + 5
        this.meme(POYON_OIL)
        this.later(5, () => this.meme(POYON_GUM))
        void hapticMedium()
        break
      case 'fuel':
        this.fuel = Math.min(DIFFICULTY.maxFuel, this.fuel + 40)
        useGameStore.getState().bumpPetrolPrice()
        this.meme(`${localize(PETROL_PRICE, this.lang())} Rs.${useGameStore.getState().petrolPrice}`)
        break
      case 'helmet':
        this.hasHelmet = true
        this.meme('Helmet laga liya — ab naka se darr nahi')
        break
    }
  }

  // ================================================================ naka & chase

  private spawnNaka() {
    const group = new THREE.Group()
    const add = (name: ModelName, x: number, z: number, rotY = 0, scale = 1) => {
      const tpl = this.lib.get(name)
      if (!tpl) return null
      const o = tpl.clone()
      o.position.set(x, 0, z)
      o.rotation.y = rotY
      o.scale.setScalar(scale)
      group.add(o)
      return o
    }
    // "NAKA AHEAD" banner first, then the checkpoint itself
    add('banner_ahead', 0, 0, 0, 1.4)
    add('banner_naka', 0, -55, 0, 1.4)
    const gate = add('boom_gate', 0.4, -60, 0, 1.25)
    // Cones taper the road down to one open lane in front of the boom
    const openLane = Math.random() < 0.5 ? 1 : 2
    const ox = LANES[openLane]
    const cones: { x: number; z: number; knocked: number; vx: number; vz: number; spin: number }[] = []
    const line = (x0: number, z0: number, x1: number, z1: number, step: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0)
      const k = Math.max(1, Math.round(len / step))
      for (let i = 0; i <= k; i++) cones.push({ x: x0 + ((x1 - x0) * i) / k, z: z0 + ((z1 - z0) * i) / k, knocked: 0, vx: 0, vz: 0, spin: 0 })
    }
    line(-ROAD_HALF + 0.3, -38, ox - 0.95, -50, 1.2)
    line(ROAD_HALF - 0.3, -38, ox + 0.95, -50, 1.2)
    line(ox - 0.95, -51.6, ox - 0.95, -59, 1.6)
    line(ox + 0.95, -51.6, ox + 0.95, -59, 1.6)
    const coneMeshes: THREE.InstancedMesh[] = []
    const coneTpl = this.lib.get('cone')
    coneTpl?.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const im = new THREE.InstancedMesh(m.geometry, m.material, cones.length)
      im.frustumCulled = false
      coneMeshes.push(im)
      group.add(im)
    })
    // Closed lanes are barricaded at the boom; police stand by the open lane
    for (let i = 0; i < LANES.length; i++) if (i !== openLane) add('barricade', LANES[i], -60.8, (Math.random() - 0.5) * 0.2, 0.9)
    add('thulla', ox + 1.5, -58.8, -Math.PI / 2, 1)
    add('thulla', -(ROAD_HALF - 0.4), -63, -Math.PI * 0.8, 1)
    group.position.z = SPAWN_Z + 20
    this.scene.add(group)
    this.naka = {
      group,
      arm: gate?.getObjectByName('part_arm') ?? null,
      state: 'approach',
      armTarget: 0,
      openLane,
      cones,
      coneMeshes,
    }
    this.updateCones(0)
    this.meme(NAKA_BANNER, 2500)
    void hapticNotify()
  }

  /** Z of the boom gate relative to the bike */
  private nakaGateZ() {
    return this.naka ? this.naka.group.position.z - 60 : 0
  }

  private updateNaka(dt: number, move: number, c: Controls) {
    const n = this.naka
    if (!n) return
    n.group.position.z += move
    const gz = this.nakaGateZ()
    // The boom lifts for each car the police wave through, and for you once you're let go
    if (n.state === 'approach' || n.state === 'stopping' || n.state === 'waiting') {
      n.armTarget = this.entities.some((e) => e.active && e.waved && Math.abs(e.root.position.z - gz) < 7) ? 1.35 : 0
    }
    if (n.arm) n.arm.rotation.z = THREE.MathUtils.lerp(n.arm.rotation.z, n.armTarget, 1 - Math.exp(-4 * dt))
    this.updateCones(dt)

    if (n.state === 'approach' && this.hasHelmet && gz > -20) {
      this.hasHelmet = false
      this.meme(HELMET_PASS)
      this.openGate()
    } else if (n.state === 'approach' && c.brake && gz > -45 && gz < -5) {
      // Braking for the naka: roll to a stop just before the boom
      n.state = 'stopping'
    }
    if (n.state === 'stopping') {
      const dist = Math.max(0.5, -gz - 4)
      const decel = Math.max(6, (this.speed * this.speed) / (2 * dist))
      this.speed = Math.max(0, this.speed - decel * dt)
      if (this.speed < 0.6 || gz > -4) {
        // Stopped properly: the thulla walks over
        n.state = 'waiting'
        this.speed = 0
        // Traffic you already passed would rear-end you as you pull away
        for (const e of this.entities) if (e.cat === 'npc' && e.root.position.z > -8) this.release(e)
        useGameStore.getState().setScreen('naka')
        EventBus.emit('naka-choice')
      }
    } else if (n.state === 'approach' && gz > -7) {
      // Blew through the naka
      n.state = 'smashed'
      n.armTarget = 1.35
      this.shake = 0.3
      this.startChase()
    }
    if (n.group.position.z > 90) {
      this.scene.remove(n.group)
      for (const m of n.coneMeshes) m.dispose()
      this.naka = null
    }
  }

  private coneMatrix = new THREE.Matrix4()
  private coneQuat = new THREE.Quaternion()
  private coneEuler = new THREE.Euler()
  private coneScale = new THREE.Vector3(1, 1, 1)
  private conePos = new THREE.Vector3()

  /** Cones are solid-ish: ride into one and it tumbles away (and slows you a little). */
  private updateCones(dt: number) {
    const n = this.naka
    if (!n) return
    const gz0 = n.group.position.z
    let i = 0
    for (const c of n.cones) {
      const wz = gz0 + c.z
      if (!c.knocked && Math.abs(wz) < 0.55 && Math.abs(c.x - this.playerX) < 0.5) {
        c.knocked = 0.001
        c.vz = -Math.max(3, this.speed * 0.7)
        c.vx = (c.x - this.playerX >= 0 ? 1 : -1) * (1 + Math.random())
        c.spin = 6 + Math.random() * 4
        this.speed *= 0.88
        this.jolt = Math.max(this.jolt, 0.02)
        void hapticLight()
      }
      if (c.knocked) {
        c.knocked = Math.min(1, c.knocked + dt * 2.5)
        c.x += c.vx * dt
        c.z += c.vz * dt
        c.vx *= Math.exp(-2.5 * dt)
        c.vz *= Math.exp(-2.5 * dt)
      }
      // Knocked cones end up on their side
      this.coneEuler.set(c.knocked * Math.PI * 0.5, c.spin * c.knocked * 0.3, 0)
      this.coneQuat.setFromEuler(this.coneEuler)
      this.conePos.set(c.x, c.knocked * 0.18, c.z)
      this.coneMatrix.compose(this.conePos, this.coneQuat, this.coneScale)
      for (const m of n.coneMeshes) m.setMatrixAt(i, this.coneMatrix)
      i++
    }
    for (const m of n.coneMeshes) m.instanceMatrix.needsUpdate = true
  }

  private openGate() {
    if (!this.naka) return
    this.naka.state = 'open'
    this.naka.armTarget = 1.35
    this.scheduleNextNaka()
  }

  /** Pay from this run's coins first, then savings. With `partial`, takes what there is. */
  private pay(amount: number, partial = false) {
    const store = useGameStore.getState()
    if (!partial && this.runCoins + store.totalCoins < amount) return false
    const fromRun = Math.min(this.runCoins, amount)
    this.runCoins -= fromRun
    const rest = Math.min(amount - fromRun, store.totalCoins)
    if (rest > 0) store.spendCoins(rest)
    return true
  }

  private resolveNaka(choice: 'papers' | 'chai' | 'run') {
    const n = this.naka
    useGameStore.getState().setScreen('playing')
    this.last = performance.now()
    if (!n) return
    if (choice === 'papers') {
      this.meme('Kaghaz check…', 2500)
      n.state = 'waiting'
      this.realTimers.push(window.setTimeout(() => this.openGate(), 3000))
    } else if (choice === 'chai') {
      if (this.pay(20)) {
        this.meme('Chai pani OK — jao!')
        this.openGate()
      } else {
        // Can't afford it: the thulla wants your papers instead
        this.meme('Paisay nahi? Kaghaz dikhao!', 2500)
        n.state = 'waiting'
        this.realTimers.push(window.setTimeout(() => this.openGate(), 3000))
      }
    } else {
      n.state = 'smashed'
      n.armTarget = 1.35
      this.startChase()
    }
  }

  private scheduleNextNaka() {
    this.nextNakaAt = this.now * 1000 + rand(DIFFICULTY.nakaIntervalMin, DIFFICULTY.nakaIntervalMax)
  }

  private startChase() {
    if (this.chasing) return
    this.chasing = true
    this.chaseUntil = this.now + DIFFICULTY.chaseEscapeMs / 1000
    // The police bike pulls out from beside the naka, where you can see it,
    // then chases (visible in your mirrors) and overtakes to stop you
    const e = this.acquire('police', 'police_bike', 'npc', 'mehran', 1)
    if (e) {
      // Not part of normal traffic
      this.entities = this.entities.filter((x) => x !== e)
      const side = this.naka ? LANES[this.naka.openLane] + 1.7 : ROAD_HALF - 0.6
      const z = this.naka ? Math.min(this.nakaGateZ() - 6, -8) : 26
      e.root.position.set(side, 0, z)
      this.policeSpeed = this.naka ? 0 : this.speed
      this.policeBehind = !this.naka
      if (!this.policeMats.length) this.policeMats = ownMaterials(e.root)
      this.police = e
    }
    EventBus.emit('chase-start')
    hornSystem.playSiren(this.vol(), 1.5)
    void hapticNotify()
  }

  private updatePolice(dt: number) {
    if (!this.chasing) return
    const p = this.police
    if (p) {
      const pz = p.root.position.z
      // Waits until you go past, then gives chase; heavy traffic slows the mamay down too
      if (pz < -1 && this.policeSpeed < 0.5 && this.speed < 1) {
        // you're still stopped in front of it: it sits there, lights flashing
      } else {
        const crowded = this.entities.filter((e) => e.cat === 'npc' && e.root.position.z > -40 && e.root.position.z < 8).length > 3
        const top = TUNING.policeTopSpeed * (crowded ? 0.8 : 1)
        this.policeSpeed = Math.min(top, this.policeSpeed + TUNING.policeAccel * dt)
      }
      p.root.position.z += (this.speed - this.policeSpeed) * dt
      if (p.root.position.z > 2) this.policeBehind = true
      // Behind you it rides your lane; close up it moves alongside to overtake
      const sideX = this.playerX + (this.playerX > 0 ? -1.5 : 1.5)
      const tx = p.root.position.z < 10 ? sideX : this.playerX
      p.root.position.x = THREE.MathUtils.lerp(p.root.position.x, tx, 1 - Math.exp(-2 * dt))
      for (const w of p.wheels) w.obj.rotation.x -= (this.policeSpeed / 0.33) * dt
      const red = Math.floor(this.now * 7) % 2 === 0
      for (const m of this.policeMats) m.emissive.setHex(red ? 0x550000 : 0x000a55)
      if (Math.random() < 0.6 * dt) hornSystem.playSiren(this.vol() * 0.5, 0.4)
      // Caught once it has overtaken and pulled in ahead of you
      if (this.policeBehind && p.root.position.z <= -2.5 && pz > p.root.position.z) {
        this.catchPlayer()
        return
      }
    }
    if (this.now >= this.chaseUntil) this.escapeChase()
  }

  private endChase(escaped: boolean) {
    this.chasing = false
    if (this.police) {
      this.release(this.police)
      this.police = null
    }
    EventBus.emit('chase-end', { escaped })
    this.scheduleNextNaka()
  }

  private catchPlayer() {
    this.meme(CHALAN, 2000)
    this.later(0.9, () => this.meme(POLICE_CATCH, 2000))
    // Rs.50 chalan: from this run's coins first, then savings, as far as it goes
    this.pay(50, true)
    this.endChase(false)
    this.invulnUntil = 0
    this.takeDent('police')
  }

  private escapeChase() {
    this.meme(CHASE_ESCAPE)
    this.endChase(true)
  }

  // ================================================================ end

  private endRun(reason: string) {
    if (this.gameOver) return
    this.gameOver = true
    this.endReason = reason
    this.world.setNight(false)
    const store = useGameStore.getState()
    const line = localize(pick(GAME_OVER_LINES), this.lang())
    store.patchRun({ score: this.score, dents: this.dents, fuel: this.fuel, chaseRemaining: null })
    store.setLastGameOverLine(line)
    store.setLastScore(this.score)
    store.setBestIfHigher(this.score)
    store.addCoins(this.runCoins)
    EventBus.emit('game-over', { score: this.score, coins: this.runCoins, reason: line })
    store.setScreen('gameover')
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    for (const id of this.realTimers) window.clearTimeout(id)
    EventBus.off('controls', this.onControls)
    EventBus.off('horn-press', this.onHornPress)
    EventBus.off('pause-request', this.onPause)
    EventBus.off('resume-request', this.onResume)
    EventBus.off('naka-decision', this.onNakaDecision)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('resize', this.onResize)
    const seen = new Set<unknown>()
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      if (!seen.has(mesh.geometry)) {
        seen.add(mesh.geometry)
        mesh.geometry.dispose()
      }
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (seen.has(m)) continue
        seen.add(m)
        ;(m as THREE.MeshLambertMaterial).map?.dispose()
        m.dispose()
      }
    })
    this.world.roadTex.dispose()
    this.world.grassTex.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.overlay.destroy()
    this.cockpitFx?.destroy()
  }
}
