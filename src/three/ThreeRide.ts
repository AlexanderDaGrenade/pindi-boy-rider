import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { EventBus } from '../EventBus'
import { useGameStore } from '../store/gameStore'
import { hornSystem } from '../game/systems/HornSystem'
import { hapticHeavy, hapticLight } from '../game/systems/Haptics'
import { DIFFICULTY } from '../game/config/difficulty'

/**
 * 3D test ride: real Blender models (glTF) on a Three.js road, seen from the
 * rider's eyes. Wheels spin, rickshaws sway, cars bob on their springs, the
 * handlebars turn and the bike leans. The React HUD and touch controls are
 * reused unchanged; this just feeds the same store/EventBus as the 2D game.
 */

type Controls = { left: boolean; right: boolean; brake: boolean; horn: boolean }

type VehicleKind = 'car_mehran' | 'rickshaw' | 'truck'

type Vehicle = {
  kind: VehicleKind
  root: THREE.Object3D
  body: THREE.Object3D | null
  wheels: { obj: THREE.Object3D; radius: number }[]
  lane: number
  targetX: number
  speed: number // m/s, same direction as the player
  phase: number
  halfWidth: number
  halfLength: number
  active: boolean
}

const MODEL_URL = (name: string) => `/assets/models/${name}.glb`

/** Lane centers in metres (two lanes each side of the dashes, all one-way for now) */
const LANES = [-2.7, -0.9, 0.9, 2.7]
const ROAD_HALF = 3.8
const SPAWN_Z = -140
const DESPAWN_Z = 12
const PLAYER_HALF_WIDTH = 0.35
const PLAYER_X_LIMIT = 3.3

const VEHICLE_INFO: Record<
  VehicleKind,
  { speed: [number, number]; weight: number; wheelR: number; scale: number }
> = {
  car_mehran: { speed: [7, 11], weight: 5, wheelR: 0.27, scale: 1 },
  rickshaw: { speed: [5, 7.5], weight: 5, wheelR: 0.25, scale: 1 },
  // Source truck is 3.4 m wide; a Bedford is ~2.5 m and must fit a lane
  truck: { speed: [6, 8.5], weight: 2, wheelR: 0.5, scale: 0.75 },
}

/** Cheaper material for mid-range phones; keeps colour, texture and glow. */
function toLambert(mat: THREE.Material): THREE.Material {
  const m = mat as THREE.MeshStandardMaterial
  const out = new THREE.MeshLambertMaterial({
    color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
    map: m.map ?? null,
    emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0),
    emissiveMap: m.emissiveMap ?? null,
    emissiveIntensity: m.emissiveIntensity ?? 1,
    vertexColors: m.vertexColors,
    transparent: m.transparent,
    opacity: m.opacity,
    side: m.side,
  })
  out.name = m.name
  // Glass/mirrors read better with a little shine fake: lift colour slightly
  if (/glass|mirror/i.test(m.name)) out.color.lerp(new THREE.Color(0xbfdcff), 0.35)
  return out
}

function prepModel(scene: THREE.Object3D) {
  const cache = new Map<THREE.Material, THREE.Material>()
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const swap = (mat: THREE.Material) => {
      let c = cache.get(mat)
      if (!c) {
        c = toLambert(mat)
        cache.set(mat, c)
      }
      return c
    }
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material)
    mesh.castShadow = false
    mesh.receiveShadow = false
  })
}

function makeRoadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#34363f'
  g.fillRect(0, 0, 256, 512)
  // grit
  for (let i = 0; i < 2500; i++) {
    const v = 40 + Math.random() * 30
    g.fillStyle = `rgb(${v},${v},${v + 6})`
    g.fillRect(Math.random() * 256, Math.random() * 512, 2, 2)
  }
  // edge lines
  g.fillStyle = '#e9e9e9'
  g.fillRect(6, 0, 6, 512)
  g.fillRect(244, 0, 6, 512)
  // centre dashes (yellow) and lane dashes (white)
  g.fillStyle = '#f2d14b'
  g.fillRect(125, 0, 6, 256)
  g.fillStyle = '#dcdcdc'
  g.fillRect(64, 300, 4, 160)
  g.fillRect(188, 300, 4, 160)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = THREE.ClampToEdgeWrapping
  t.wrapT = THREE.RepeatWrapping
  t.repeat.set(1, 40)
  t.anisotropy = 4
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function makeGrassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const g = c.getContext('2d')!
  g.fillStyle = '#5b8f3a'
  g.fillRect(0, 0, 128, 128)
  for (let i = 0; i < 900; i++) {
    const v = Math.random()
    g.fillStyle = v < 0.5 ? '#4d7d31' : v < 0.8 ? '#6a9e45' : '#8a7a4a'
    g.fillRect(Math.random() * 128, Math.random() * 128, 2, 3)
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = THREE.RepeatWrapping
  t.wrapT = THREE.RepeatWrapping
  t.repeat.set(12, 60)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!
}

export class ThreeRide {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private bike = new THREE.Group() // moves sideways, leans
  private steer: THREE.Object3D | null = null
  private roadTex = makeRoadTexture()
  private grassTex = makeGrassTexture()
  private templates = new Map<string, THREE.Object3D>()
  private vehicles: Vehicle[] = []
  private props: THREE.Object3D[] = []
  private raf = 0
  private last = 0
  private running = false
  private paused = false
  private gameOver = false

  // Run state
  private speed = 14 // m/s
  private playerX = LANES[1]!
  private lean = 0
  private distance = 0
  private score = 0
  private fuel = DIFFICULTY.maxFuel
  private dents = DIFFICULTY.maxDents
  private invulnUntil = 0
  private spawnAcc = 0
  private elapsed = 0
  private hudAcc = 0
  private touch: Controls = { left: false, right: false, brake: false, horn: false }
  private keys = new Set<string>()
  private hornLatched = false
  private fpsEl: HTMLDivElement
  private fpsFrames = 0
  private fpsAcc = 0

  private host: HTMLElement

  constructor(host: HTMLElement) {
    this.host = host
    const w = host.clientWidth || 360
    const h = host.clientHeight || 640
    // Mid-range phones: cap pixel ratio, no MSAA on dense screens
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75)
    this.renderer = new THREE.WebGLRenderer({
      antialias: dpr < 1.5,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    host.appendChild(this.renderer.domElement)
    this.renderer.domElement.style.display = 'block'

    this.camera = new THREE.PerspectiveCamera(68, w / h, 0.05, 220)

    this.fpsEl = document.createElement('div')
    Object.assign(this.fpsEl.style, {
      position: 'absolute',
      left: '50%',
      top: '118px',
      transform: 'translateX(-50%)',
      font: '600 11px system-ui',
      color: '#fff',
      background: 'rgba(0,0,0,0.45)',
      padding: '2px 6px',
      borderRadius: '6px',
      zIndex: '20',
      pointerEvents: 'none',
    })
    this.fpsEl.textContent = 'loading 3D…'
    host.appendChild(this.fpsEl)

    this.buildWorld()
    this.bindInput()
    // Handy for poking at the prototype from devtools
    if (import.meta.env.DEV) (window as unknown as { __ride?: ThreeRide }).__ride = this
    window.addEventListener('resize', this.onResize)
  }

  // ---------------------------------------------------------------- setup

  private buildWorld() {
    const sky = new THREE.Color(0x9fd4f0)
    this.scene.background = sky
    this.scene.fog = new THREE.Fog(0xcfe6f2, 45, 150)

    const hemi = new THREE.HemisphereLight(0xdff2ff, 0x6b5a3a, 1.6)
    this.scene.add(hemi)
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2)
    sun.position.set(-20, 30, 10)
    this.scene.add(sun)

    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_HALF * 2, 400),
      new THREE.MeshLambertMaterial({ map: this.roadTex }),
    )
    road.rotation.x = -Math.PI / 2
    road.position.z = -150
    this.scene.add(road)

    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 400),
      new THREE.MeshLambertMaterial({ map: this.grassTex }),
    )
    grass.rotation.x = -Math.PI / 2
    grass.position.set(0, -0.02, -150)
    this.scene.add(grass)

    // Kacha shoulder strips
    const shoulderMat = new THREE.MeshLambertMaterial({ color: 0xb39a6b })
    for (const side of [-1, 1]) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 400), shoulderMat)
      s.rotation.x = -Math.PI / 2
      s.position.set(side * (ROAD_HALF + 0.8), -0.01, -150)
      this.scene.add(s)
    }

    // Distant Margalla-ish hills
    const hillMat = new THREE.MeshLambertMaterial({ color: 0x5f7f58 })
    for (let i = 0; i < 9; i++) {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), hillMat)
      hill.scale.set(30 + Math.random() * 30, 10 + Math.random() * 12, 12)
      hill.position.set(-120 + i * 30, -2, -200)
      this.scene.add(hill)
    }

    this.bike.add(this.camera)
    this.scene.add(this.bike)
  }

  async load() {
    const loader = new GLTFLoader()
    const names = ['cockpit', 'car_mehran', 'rickshaw', 'truck', 'chai_dhaba']
    const results = await Promise.all(
      names.map((n) =>
        loader
          .loadAsync(MODEL_URL(n))
          .then((g) => [n, g.scene] as const)
          .catch((e) => {
            console.warn('[3d] failed to load', n, e)
            return [n, null] as const
          }),
      ),
    )
    for (const [n, s] of results) {
      if (!s) continue
      prepModel(s)
      this.templates.set(n, s)
    }

    // Cockpit rides with the camera. Blender: rider looks along +Y, so after
    // glTF's Y-up conversion the bike faces -Z — same as the camera.
    const cockpit = this.templates.get('cockpit')
    if (cockpit) {
      this.bike.add(cockpit)
      this.steer = cockpit.getObjectByName('steer') ?? null
    }
    // Rider's eye: above and behind the handlebars
    this.camera.position.set(0, 1.78, 0.95)
    this.camera.rotation.set(-0.13, 0, 0)

    // Roadside dhabas, recycled as we pass them
    const dhaba = this.templates.get('chai_dhaba')
    if (dhaba) {
      for (let i = 0; i < 6; i++) {
        const p = dhaba.clone()
        const left = i % 2 === 0
        p.position.set(left ? -(ROAD_HALF + 4.5) : ROAD_HALF + 4.5, 0, -20 - i * 28)
        p.rotation.y = left ? Math.PI / 2 : -Math.PI / 2
        this.scene.add(p)
        this.props.push(p)
      }
    }
    this.fpsEl.textContent = ''
  }

  start() {
    this.running = true
    this.last = performance.now()
    useGameStore.getState().patchRun({
      score: 0,
      coins: 0,
      fuel: this.fuel,
      dents: this.dents,
      speedKmh: Math.round(this.speed * 3.6),
    })
    // Seed a little traffic so the road isn't empty at the start
    for (let i = 0; i < 5; i++) this.spawnVehicle(-25 - i * 22)
    this.raf = requestAnimationFrame(this.loop)
  }

  // ---------------------------------------------------------------- input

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

  // ---------------------------------------------------------------- traffic

  private spawnVehicle(z = SPAWN_Z) {
    const bag: VehicleKind[] = []
    for (const k of Object.keys(VEHICLE_INFO) as VehicleKind[]) {
      if (!this.templates.has(k)) continue
      for (let i = 0; i < VEHICLE_INFO[k].weight; i++) bag.push(k)
    }
    if (!bag.length) return
    const kind = pick(bag)
    const lane = Math.floor(Math.random() * LANES.length)
    // Don't stack two vehicles on top of each other
    if (this.vehicles.some((v) => v.active && v.lane === lane && Math.abs(v.root.position.z - z) < 14)) return

    let v = this.vehicles.find((x) => !x.active && x.kind === kind)
    if (!v) {
      const root = this.templates.get(kind)!.clone()
      root.scale.setScalar(VEHICLE_INFO[kind].scale)
      const wheels: Vehicle['wheels'] = []
      root.traverse((o) => {
        // Only the wheel node itself; glTF splits multi-material meshes into child primitives
        if (/^wheel_\d+$/.test(o.name)) wheels.push({ obj: o, radius: VEHICLE_INFO[kind].wheelR * VEHICLE_INFO[kind].scale })
      })
      const box = new THREE.Box3().setFromObject(root)
      const size = box.getSize(new THREE.Vector3())
      v = {
        kind,
        root,
        body: root.getObjectByName('body') ?? null,
        wheels,
        lane,
        targetX: 0,
        speed: 0,
        phase: 0,
        halfWidth: size.x / 2,
        halfLength: size.z / 2,
        active: false,
      }
      this.scene.add(root)
      this.vehicles.push(v)
    }
    const [lo, hi] = VEHICLE_INFO[kind].speed
    v.active = true
    v.lane = lane
    v.targetX = LANES[lane]!
    v.speed = lo + Math.random() * (hi - lo)
    v.phase = Math.random() * Math.PI * 2
    v.root.visible = true
    v.root.position.set(v.targetX, 0, z)
    // Models face +Y in Blender (-Z here) like the player, so we see their backs
    v.root.rotation.set(0, 0, 0)
  }

  private doHorn() {
    hornSystem.unlock()
    hornSystem.play('bike', useGameStore.getState().settings.soundVolume)
    void hapticLight()
    // Whoever is just ahead in your lane makes way (trucks honk back instead)
    let target: Vehicle | null = null
    for (const v of this.vehicles) {
      if (!v.active) continue
      const dz = -v.root.position.z
      if (dz < 2 || dz > 30) continue
      if (Math.abs(v.root.position.x - this.playerX) > v.halfWidth + 0.6) continue
      if (!target || v.root.position.z > target.root.position.z) target = v
    }
    if (!target) return
    if (target.kind === 'truck') {
      window.setTimeout(
        () => hornSystem.play('truck', useGameStore.getState().settings.soundVolume),
        250,
      )
      return
    }
    const options = [target.lane - 1, target.lane + 1].filter((l) => l >= 0 && l < LANES.length)
    const lane = pick(options)
    target.lane = lane
    target.targetX = LANES[lane]!
  }

  // ---------------------------------------------------------------- loop

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    const dt = Math.min(0.05, (now - this.last) / 1000)
    this.last = now

    this.fpsFrames++
    this.fpsAcc += dt
    if (this.fpsAcc >= 0.5) {
      this.fpsEl.textContent = `${Math.round(this.fpsFrames / this.fpsAcc)} fps · 3D beta`
      this.fpsFrames = 0
      this.fpsAcc = 0
    }

    if (!this.running || this.paused || this.gameOver) {
      this.renderer.render(this.scene, this.camera)
      return
    }
    this.update(dt, now)
    this.renderer.render(this.scene, this.camera)
  }

  private update(dt: number, now: number) {
    this.elapsed += dt
    const c = this.controls()

    // Speed: ramps up over time, brake pulls it down
    const maxSpeed = 16 + Math.min(10, this.elapsed * 0.08)
    if (c.brake) this.speed = Math.max(4, this.speed - 14 * dt)
    else this.speed = Math.min(maxSpeed, this.speed + 3 * dt)

    // Steering + lean
    const steerInput = (c.right ? 1 : 0) - (c.left ? 1 : 0)
    this.playerX = THREE.MathUtils.clamp(this.playerX + steerInput * 3.6 * dt, -PLAYER_X_LIMIT, PLAYER_X_LIMIT)
    this.lean = THREE.MathUtils.lerp(this.lean, -steerInput * 0.16, 1 - Math.exp(-6 * dt))
    this.bike.position.x = this.playerX
    this.bike.rotation.z = this.lean
    // Engine/road buzz
    this.bike.position.y = Math.sin(now / 37) * 0.004 * (this.speed / 15)
    if (this.steer) {
      this.steer.rotation.y = THREE.MathUtils.lerp(this.steer.rotation.y, -steerInput * 0.14, 1 - Math.exp(-10 * dt))
    }
    // Invulnerability blink on the cockpit
    if (this.templates.get('cockpit')) {
      this.templates.get('cockpit')!.visible = now > this.invulnUntil || Math.floor(now / 90) % 2 === 0
    }

    // Road scroll
    const move = this.speed * dt
    this.distance += move
    this.roadTex.offset.y = (this.roadTex.offset.y + (move / 400) * 40) % 1
    this.grassTex.offset.y = (this.grassTex.offset.y + (move / 400) * 60) % 1

    // Roadside props
    for (const p of this.props) {
      p.position.z += move
      if (p.position.z > 20) p.position.z -= 6 * 28
    }

    // Traffic
    const spawnEvery = Math.max(0.75, 1.9 - this.elapsed * 0.01)
    this.spawnAcc += dt
    if (this.spawnAcc > spawnEvery) {
      this.spawnAcc = 0
      this.spawnVehicle()
    }

    for (const v of this.vehicles) {
      if (!v.active) continue
      const rel = this.speed - v.speed
      v.root.position.z += rel * dt
      v.root.position.x = THREE.MathUtils.lerp(v.root.position.x, v.targetX, 1 - Math.exp(-2.2 * dt))
      v.phase += dt

      // Wheels spin at the vehicle's own ground speed
      for (const w of v.wheels) w.obj.rotation.x -= (v.speed / w.radius) * dt

      if (v.body) {
        if (v.kind === 'rickshaw') {
          // Qingqi wobble: roll + bounce + a little yaw
          v.body.rotation.z = Math.sin(v.phase * 5.2) * 0.045
          v.body.rotation.y = Math.sin(v.phase * 2.1) * 0.02
          v.body.position.y = Math.abs(Math.sin(v.phase * 7)) * 0.025
        } else if (v.kind === 'truck') {
          v.body.rotation.z = Math.sin(v.phase * 1.6) * 0.018
          v.body.position.y = Math.sin(v.phase * 3.1) * 0.012
        } else {
          v.body.rotation.x = Math.sin(v.phase * 4.3) * 0.008
          v.body.position.y = Math.sin(v.phase * 6.7) * 0.01
        }
        // Lean into lane changes
        v.body.rotation.z += (v.targetX - v.root.position.x) * -0.02
      }

      // Collision with the bike (bike sits at z≈0)
      const dz = v.root.position.z
      if (
        now > this.invulnUntil &&
        Math.abs(dz) < v.halfLength + 0.3 &&
        Math.abs(v.root.position.x - this.playerX) < v.halfWidth + PLAYER_HALF_WIDTH
      ) {
        this.crash(v, now)
      }

      if (dz > DESPAWN_Z || dz < SPAWN_Z - 40) {
        v.active = false
        v.root.visible = false
      }
    }

    // Fuel + score
    this.fuel = Math.max(0, this.fuel - DIFFICULTY.fuelDrainPerSec * 0.5 * dt)
    this.score = Math.floor(this.distance / 2)
    if (this.fuel <= 0) this.endRun()

    this.hudAcc += dt
    if (this.hudAcc > 0.1) {
      this.hudAcc = 0
      useGameStore.getState().patchRun({
        score: this.score,
        speedKmh: Math.round(this.speed * 3.6),
        fuel: this.fuel,
        dents: this.dents,
      })
    }
  }

  private crash(v: Vehicle, now: number) {
    this.dents -= 1
    this.invulnUntil = now + DIFFICULTY.invulnMs
    this.speed *= 0.45
    void hapticHeavy()
    hornSystem.play(v.kind === 'truck' ? 'truck' : v.kind === 'rickshaw' ? 'rickshaw' : 'bike',
      useGameStore.getState().settings.soundVolume)
    EventBus.emit('meme-popup', { text: v.kind === 'truck' ? 'Dekh magar pyar se!' : 'Oye! Dent pe dent!' })
    // Knock the vehicle aside so we don't hit it twice
    v.targetX = v.root.position.x + (v.root.position.x > this.playerX ? 1.5 : -1.5)
    if (this.dents <= 0) this.endRun()
  }

  private endRun() {
    if (this.gameOver) return
    this.gameOver = true
    const store = useGameStore.getState()
    store.patchRun({ score: this.score, dents: this.dents, fuel: this.fuel })
    store.setLastGameOverLine('3D test ride khatam — kaisa laga?')
    store.setLastScore(this.score)
    store.setBestIfHigher(this.score)
    store.setScreen('gameover')
  }

  // ---------------------------------------------------------------- teardown

  destroy() {
    cancelAnimationFrame(this.raf)
    EventBus.off('controls', this.onControls)
    EventBus.off('horn-press', this.onHornPress)
    EventBus.off('pause-request', this.onPause)
    EventBus.off('resume-request', this.onResume)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('resize', this.onResize)
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) {
        mesh.geometry?.dispose()
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        for (const m of mats) {
          const mm = m as THREE.MeshLambertMaterial
          mm.map?.dispose()
          m.dispose()
        }
      }
    })
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.fpsEl.remove()
  }
}
