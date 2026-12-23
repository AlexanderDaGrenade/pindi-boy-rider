import * as THREE from 'three'
import type { ModelLibrary, ModelName } from './models3d'
import { findWheels } from './models3d'

/** Lane centres in metres: four lanes, all one-way like a GT Road carriageway. */
export const LANES = [-2.7, -0.9, 0.9, 2.7] as const
export const ROAD_HALF = 3.8
const ROAD_LEN = 400
const ROAD_CENTER_Z = -150

function makeRoadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#34363f'
  g.fillRect(0, 0, 256, 512)
  for (let i = 0; i < 2500; i++) {
    const v = 40 + Math.random() * 30
    g.fillStyle = `rgb(${v},${v},${v + 6})`
    g.fillRect(Math.random() * 256, Math.random() * 512, 2, 2)
  }
  // patched tarmac
  for (let i = 0; i < 5; i++) {
    g.fillStyle = 'rgba(20,20,24,0.35)'
    g.fillRect(20 + Math.random() * 200, Math.random() * 480, 20 + Math.random() * 40, 14 + Math.random() * 30)
  }
  g.fillStyle = '#e9e9e9'
  g.fillRect(6, 0, 6, 512)
  g.fillRect(244, 0, 6, 512)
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

const HILL_DAY = new THREE.Color(0x6f9a8c)
const DAY = {
  sky: new THREE.Color(0x9fd4f0),
  // Same as the sky, so distance fades into the sky instead of a white wall
  fog: new THREE.Color(0x9fd4f0),
  hemi: 1.6,
  sun: 2.2,
}
const NIGHT = {
  sky: new THREE.Color(0x070912),
  fog: new THREE.Color(0x0b0d16),
  hemi: 0.12,
  sun: 0.0,
}

type Prop = { root: THREE.Object3D; kind: ModelName; side: -1 | 1 }

/** Ground, sky, light, and the stream of roadside dhabas, carts, poles and billboards. */
export class World3D {
  readonly roadTex = makeRoadTexture()
  readonly grassTex = makeGrassTexture()
  private hemi: THREE.HemisphereLight
  private sun: THREE.DirectionalLight
  private headlight: THREE.SpotLight
  private fog: THREE.Fog
  private props: Prop[] = []
  private night = 0 // 0 day … 1 full load-shedding dark
  private nightTarget = 0
  private scene: THREE.Scene
  private hillMat = new THREE.MeshBasicMaterial({ color: HILL_DAY.clone(), fog: false })

  constructor(scene: THREE.Scene, bike: THREE.Object3D) {
    this.scene = scene
    scene.background = DAY.sky.clone()
    this.fog = new THREE.Fog(DAY.fog.clone(), 55, 170)
    scene.fog = this.fog

    this.hemi = new THREE.HemisphereLight(0xdff2ff, 0x6b5a3a, DAY.hemi)
    scene.add(this.hemi)
    this.sun = new THREE.DirectionalLight(0xfff1d6, DAY.sun)
    this.sun.position.set(-20, 30, 10)
    scene.add(this.sun)

    // Bike headlight: off in daylight, carries the scene during load shedding
    this.headlight = new THREE.SpotLight(0xfff2c4, 0, 60, 0.42, 0.55, 1.2)
    this.headlight.position.set(0, 1.1, -0.6)
    this.headlight.target.position.set(0, 0, -25)
    bike.add(this.headlight)
    bike.add(this.headlight.target)

    // Ground: drawn first and without depth so sunken potholes/gutters show
    // through the road surface instead of being hidden under it.
    const flat = (geo: THREE.PlaneGeometry, mat: THREE.Material, x: number, order: number) => {
      const m = new THREE.Mesh(geo, mat)
      m.rotation.x = -Math.PI / 2
      m.position.set(x, 0, ROAD_CENTER_Z)
      m.renderOrder = order
      mat.depthWrite = false
      scene.add(m)
      return m
    }
    flat(new THREE.PlaneGeometry(240, ROAD_LEN), new THREE.MeshLambertMaterial({ map: this.grassTex }), 0, -3)
    const shoulderMat = new THREE.MeshLambertMaterial({ color: 0xb39a6b })
    flat(new THREE.PlaneGeometry(1.6, ROAD_LEN), shoulderMat, -(ROAD_HALF + 0.8), -2)
    flat(new THREE.PlaneGeometry(1.6, ROAD_LEN), shoulderMat, ROAD_HALF + 0.8, -2)
    flat(new THREE.PlaneGeometry(ROAD_HALF * 2, ROAD_LEN), new THREE.MeshLambertMaterial({ map: this.roadTex }), 0, -1)

    // Distant Margalla-ish hills
    // Hazy blue-green ridge on the horizon; skips fog so it reads as distant hills, not a cloud
    const hillMat = this.hillMat
    for (let i = 0; i < 11; i++) {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), hillMat)
      hill.scale.set(28 + Math.random() * 26, 6 + Math.random() * 8, 10)
      hill.position.set(-160 + i * 32, -0.5, -205)
      scene.add(hill)
    }
  }

  /** Build the roadside pool once models are loaded. */
  initProps(lib: ModelLibrary) {
    const want: [ModelName, number][] = [
      ['electric_pole', 6],
      ['chai_dhaba', 4],
      ['gol_gappay', 3],
      ['billboard', 3],
    ]
    for (const [kind, n] of want) {
      const tpl = lib.get(kind)
      if (!tpl) continue
      for (let i = 0; i < n; i++) {
        const root = tpl.clone()
        root.visible = false
        this.scene.add(root)
        this.props.push({ root, kind, side: 1 })
      }
    }
    // Lay out the first stretch of road
    let z = -10
    while (z > -170) {
      this.placeNextProp(z)
      z -= 14 + Math.random() * 12
    }
  }

  private placeNextProp(z: number) {
    const free = this.props.filter((p) => !p.root.visible)
    if (!free.length) return
    // Poles line the left; shops, carts and boards either side
    const p = free[Math.floor(Math.random() * free.length)]!
    const side: -1 | 1 = p.kind === 'electric_pole' ? -1 : Math.random() < 0.5 ? -1 : 1
    p.side = side
    const r = p.root
    r.visible = true
    r.rotation.set(0, 0, 0)
    r.scale.setScalar(1)
    switch (p.kind) {
      case 'electric_pole':
        r.position.set(-(ROAD_HALF + 1.6), 0, z)
        break
      case 'chai_dhaba':
        // Shop front faces the road
        r.position.set(side * (ROAD_HALF + 5), 0, z)
        r.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2
        break
      case 'gol_gappay':
        r.position.set(side * (ROAD_HALF + 2.2), 0, z)
        r.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2
        for (const w of findWheels(r)) w.rotation.x = Math.random() * 6
        break
      case 'billboard':
        // Board stands angled toward oncoming riders
        r.position.set(side * (ROAD_HALF + 6), 0, z)
        r.rotation.y = side < 0 ? -0.35 : Math.PI + 0.35
        r.scale.setScalar(0.85)
        break
      default:
        r.position.set(side * (ROAD_HALF + 4), 0, z)
    }
  }

  setNight(on: boolean) {
    this.nightTarget = on ? 1 : 0
  }

  get isDark() {
    return this.night > 0.5
  }

  update(move: number, dt: number) {
    this.roadTex.offset.y = (this.roadTex.offset.y + (move / ROAD_LEN) * 40) % 1
    this.grassTex.offset.y = (this.grassTex.offset.y + (move / ROAD_LEN) * 60) % 1

    let farthest = 0
    for (const p of this.props) {
      if (!p.root.visible) continue
      p.root.position.z += move
      // Recycled once well behind the bike, out of the mirrors' range
      if (p.root.position.z > 45) p.root.visible = false
      else farthest = Math.min(farthest, p.root.position.z)
    }
    if (farthest > -150) this.placeNextProp(farthest - (14 + Math.random() * 12))

    // Fade into / out of load shedding
    if (this.night !== this.nightTarget) {
      const step = dt * 2.5
      this.night =
        this.nightTarget > this.night
          ? Math.min(this.nightTarget, this.night + step)
          : Math.max(this.nightTarget, this.night - step)
      const n = this.night
      ;(this.scene.background as THREE.Color).copy(DAY.sky).lerp(NIGHT.sky, n)
      this.fog.color.copy(DAY.fog).lerp(NIGHT.fog, n)
      this.fog.near = 55 - 40 * n
      this.fog.far = 170 - 115 * n
      this.hillMat.color.copy(HILL_DAY).lerp(NIGHT.sky, n * 0.9)
      this.hemi.intensity = DAY.hemi + (NIGHT.hemi - DAY.hemi) * n
      this.sun.intensity = DAY.sun + (NIGHT.sun - DAY.sun) * n
      this.headlight.intensity = 60 * n
    }
  }
}
