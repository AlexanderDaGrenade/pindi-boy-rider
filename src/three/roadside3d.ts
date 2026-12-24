import * as THREE from 'three'
import type { ModelLibrary } from './models3d'
import { findWheels } from './models3d'

/**
 * Everything beside the road, laid out like a real Pakistani roadside:
 *  - electric poles every 12 m on the left; each pole model carries 6 m of
 *    wire either way, so at that spacing the wires join up pole to pole
 *  - shops in bazaars: 3–4 together, then open road, now and then a long
 *    bazaar on both sides; each shop has its own Urdu/English panaflex sign
 *  - gol gappay carts in front of the shops, and billboards with local ads
 *
 * Poles and shops are instanced (one draw call per part, however many
 * are on screen), which keeps mid-range phones smooth.
 */

const ROAD_HALF = 3.8
const POLE_SPACING = 12
const POLE_X = -(ROAD_HALF + 1.6)
const BEHIND = 45 // keep things this far behind for the mirrors
const AHEAD = 175 // build the street out to here
const MAX_SHOPS = 26
const SHOP_WIDTH = 4.7 // along the road
const SHOP_FRONT = 3.66 // model: shop front (porch edge) at local +x
const SHOP_SETBACK = 2.3 // porch edge this far off the road (poles stand in front)

// Panaflex shop signs: [English, Urdu, background, text]
const SHOPS: [string, string, string, string][] = [
  ['BUTT KARAHI HOUSE', 'بٹ کڑاہی ہاؤس', '#b3201b', '#fff6d5'],
  ['ALI MOBILE CENTER', 'علی موبائل سنٹر', '#1d4f9c', '#ffffff'],
  ['AL-MADINA CLOTH HOUSE', 'المدینہ کلاتھ ہاؤس', '#1f6b3a', '#fff3b0'],
  ['HAFIZ SWEETS & BAKERS', 'حافظ سویٹس اینڈ بیکرز', '#f2c230', '#5a1a00'],
  ['CHAUDHRY HARDWARE', 'چوہدری ہارڈویئر سٹور', '#e8e4d8', '#1b2a6b'],
  ['NEW PUNJAB TYRE SHOP', 'نیو پنجاب ٹائر شاپ', '#222222', '#ffd23f'],
  ['BISMILLAH GENERAL STORE', 'بسم اللہ جنرل سٹور', '#0f7a6a', '#ffffff'],
  ['PINDI CHAI POINT', 'پنڈی چائے پوائنٹ', '#7a3b12', '#ffe9c2'],
  ['REHMAT MEDICAL STORE', 'رحمت میڈیکل سٹور', '#ffffff', '#c1121f'],
  ['SHAN-E-POTHOHAR HOTEL', 'شانِ پوٹھوہار ہوٹل', '#5c2a7a', '#ffe08a'],
  ['USMAN AUTOS', 'عثمان آٹوز', '#c25e12', '#ffffff'],
  ['MADNI TAILORS', 'مدنی ٹیلرز', '#2b2f6b', '#f5f5f5'],
  ['JUTT MILK SHOP', 'جٹ ملک شاپ', '#e9f2f8', '#0d4c8a'],
  ['KHAN BAKERS', 'خان بیکرز', '#8a1c1c', '#ffdc73'],
  ['FAISAL ELECTRONICS', 'فیصل الیکٹرونکس', '#101820', '#4fd1ff'],
  ['SAJJAD HAIR CUTTING', 'سجاد ہیئر کٹنگ سیلون', '#d9d2c3', '#7a0f2a'],
]
const ATLAS_COLS = 2
const ATLAS_ROWS = 8

// Billboards with local-style ads (made-up brands): [headline, Urdu, tagline, bg, fg, accent]
const ADS: [string, string, string, string, string, string][] = [
  ['PINDI COLA', 'پنڈی کولا', 'Garmi ka pakka ilaaj', '#c8102e', '#ffffff', '#ffd23f'],
  ['CHAUDHRY CEMENT', 'چوہدری سیمنٹ', 'Mazboot bunyaad, pakki baat', '#5b6770', '#ffffff', '#f2a900'],
  ['BAHAR LAWN', 'بہار لان', 'Eid Sale — 50% OFF', '#e85d9c', '#ffffff', '#fff1a8'],
  ['AL-NOOR 4G', 'النور فور جی', 'Sasta internet — Rs.499 mahana', '#0b8a47', '#ffffff', '#c8ff4d'],
  ['SHAHI BASMATI', 'شاہی باسمتی', 'Har daana lamba, har niwala shahi', '#f4e6c3', '#6b2c00', '#b8860b'],
  ['MEHRAN AUTO PARTS', 'مہران آٹو پارٹس', 'Asli parts, asli bharosa', '#13294b', '#ffffff', '#e63946'],
]

type ShopSlot = { active: boolean; x: number; z: number; rotY: number; sign: number }
type Movable = { root: THREE.Object3D; active: boolean }

function makeSignAtlas(): THREE.CanvasTexture {
  const cw = 512
  const ch = 128
  const c = document.createElement('canvas')
  c.width = cw * ATLAS_COLS
  c.height = ch * ATLAS_ROWS
  const g = c.getContext('2d')!
  SHOPS.forEach(([en, ur, bg, fg], i) => {
    const x = (i % ATLAS_COLS) * cw
    const y = Math.floor(i / ATLAS_COLS) * ch
    g.fillStyle = bg
    g.fillRect(x, y, cw, ch)
    // Panaflex border and a little sun-fading
    g.strokeStyle = 'rgba(0,0,0,0.35)'
    g.lineWidth = 6
    g.strokeRect(x + 3, y + 3, cw - 6, ch - 6)
    g.fillStyle = fg
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = 'bold 50px "Noto Nastaliq Urdu", "Noto Naskh Arabic", "Geeza Pro", "Segoe UI", sans-serif'
    g.fillText(ur, x + cw / 2, y + 46, cw - 30)
    g.font = 'bold 30px "Arial Black", Arial, sans-serif'
    g.fillText(en, x + cw / 2, y + 100, cw - 30)
    g.fillStyle = 'rgba(255,255,255,0.08)'
    g.fillRect(x, y, cw, ch / 3)
  })
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  t.flipY = false
  return t
}

function makeAd(i: number): THREE.CanvasTexture {
  const [head, ur, tag, bg, fg, accent] = ADS[i % ADS.length]!
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = bg
  g.fillRect(0, 0, 512, 256)
  g.fillStyle = accent
  g.fillRect(0, 196, 512, 60)
  g.fillStyle = fg
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = 'bold 64px "Noto Nastaliq Urdu", "Noto Naskh Arabic", "Geeza Pro", sans-serif'
  g.fillText(ur, 256, 62, 480)
  g.font = '900 52px "Arial Black", Arial, sans-serif'
  g.fillText(head, 256, 140, 480)
  g.fillStyle = bg
  g.font = 'bold 28px Arial, sans-serif'
  g.fillText(tag, 256, 226, 490)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.flipY = false
  t.anisotropy = 4
  return t
}

export class Roadside {
  private scene: THREE.Scene
  private poles: THREE.InstancedMesh[] = []
  private poleLocal: THREE.Matrix4[] = []
  private poleCount = 0
  private poleOffset = 0

  private shops: ShopSlot[] = []
  private shopMeshes: { mesh: THREE.InstancedMesh; local: THREE.Matrix4; sign: boolean }[] = []
  private signUv: THREE.InstancedBufferAttribute | null = null
  private carts: Movable[] = []
  private boards: Movable[] = []
  /** The street is generated forward from here (z, negative = ahead) */
  private frontier = 30

  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private v = new THREE.Vector3()
  private one = new THREE.Vector3(1, 1, 1)
  private up = new THREE.Vector3(0, 1, 0)

  constructor(scene: THREE.Scene, lib: ModelLibrary) {
    this.scene = scene
    this.initPoles(lib)
    this.initShops(lib)
    const cart = lib.get('gol_gappay')
    for (let i = 0; cart && i < 4; i++) this.carts.push(this.addClone(cart))
    const board = lib.get('billboard')
    for (let i = 0; board && i < 4; i++) {
      const b = this.addClone(board)
      // Each board gets its own ad
      b.root.traverse((o) => {
        const mesh = o as THREE.Mesh
        const mat = mesh.material as THREE.MeshLambertMaterial | undefined
        if (!mesh.isMesh || !mat?.map) return
        const own = mat.clone()
        own.map = makeAd(i + Math.floor(Math.random() * ADS.length))
        mesh.material = own
      })
      this.boards.push(b)
    }
    this.fill()
  }

  private addClone(tpl: THREE.Object3D): Movable {
    const root = tpl.clone()
    root.visible = false
    this.scene.add(root)
    return { root, active: false }
  }

  /** Meshes of a template with their transform relative to the template root. */
  private meshesOf(tpl: THREE.Object3D) {
    tpl.updateMatrixWorld(true)
    const inv = new THREE.Matrix4().copy(tpl.matrixWorld).invert()
    const out: { mesh: THREE.Mesh; local: THREE.Matrix4 }[] = []
    tpl.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) out.push({ mesh, local: new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld) })
    })
    return out
  }

  // ------------------------------------------------------------ poles

  private initPoles(lib: ModelLibrary) {
    const tpl = lib.get('electric_pole')
    if (!tpl) return
    this.poleCount = Math.ceil((AHEAD + BEHIND) / POLE_SPACING) + 2
    for (const { mesh, local } of this.meshesOf(tpl)) {
      const im = new THREE.InstancedMesh(mesh.geometry, mesh.material, this.poleCount)
      im.frustumCulled = false
      this.scene.add(im)
      this.poles.push(im)
      this.poleLocal.push(local)
    }
    this.placePoles()
  }

  private placePoles() {
    for (let i = 0; i < this.poleCount; i++) {
      const z = BEHIND - i * POLE_SPACING + this.poleOffset
      this.v.set(POLE_X, 0, z)
      this.m.makeTranslation(this.v.x, 0, this.v.z)
      this.poles.forEach((im, k) => {
        im.setMatrixAt(i, this.tmp.multiplyMatrices(this.m, this.poleLocal[k]!))
      })
    }
    for (const im of this.poles) im.instanceMatrix.needsUpdate = true
  }
  private tmp = new THREE.Matrix4()

  // ------------------------------------------------------------ shops

  private initShops(lib: ModelLibrary) {
    const tpl = lib.get('chai_dhaba')
    if (!tpl) return
    for (let i = 0; i < MAX_SHOPS; i++) this.shops.push({ active: false, x: 0, z: 0, rotY: 0, sign: 0 })
    const atlas = makeSignAtlas()
    this.signUv = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHOPS * 2), 2)
    for (const { mesh, local } of this.meshesOf(tpl)) {
      const mat = mesh.material as THREE.MeshLambertMaterial
      const isSign = !!mat.map && /sign/i.test(mat.name)
      let geometry = mesh.geometry
      let material: THREE.Material = mat
      if (isSign) {
        // One atlas of shop names; each instance picks its own cell
        geometry = mesh.geometry.clone()
        geometry.setAttribute('signCell', this.signUv)
        const sm = mat.clone()
        sm.map = atlas
        sm.onBeforeCompile = (sh) => {
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec2 signCell;')
            .replace(
              '#include <uv_vertex>',
              `#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = vMapUv * vec2(${(1 / ATLAS_COLS).toFixed(4)}, ${(1 / ATLAS_ROWS).toFixed(4)}) + signCell;\n#endif`,
            )
        }
        sm.customProgramCacheKey = () => 'shop-sign-atlas'
        material = sm
      }
      const im = new THREE.InstancedMesh(geometry, material, MAX_SHOPS)
      im.frustumCulled = false
      im.count = 0
      this.scene.add(im)
      this.shopMeshes.push({ mesh: im, local, sign: isSign })
    }
  }

  private addShop(x: number, z: number, side: -1 | 1) {
    const slot = this.shops.find((s) => !s.active)
    if (!slot) return
    slot.active = true
    slot.x = x
    slot.z = z
    // Shop front faces the road
    slot.rotY = side < 0 ? 0 : Math.PI
    slot.sign = Math.floor(Math.random() * SHOPS.length)
  }

  private writeShops() {
    if (!this.shopMeshes.length) return
    let n = 0
    for (const s of this.shops) {
      if (!s.active) continue
      this.q.setFromAxisAngle(this.up, s.rotY)
      this.v.set(s.x, 0, s.z)
      this.m.compose(this.v, this.q, this.one)
      for (const sm of this.shopMeshes) sm.mesh.setMatrixAt(n, this.tmp.multiplyMatrices(this.m, sm.local))
      if (this.signUv) {
        this.signUv.setXY(n, (s.sign % ATLAS_COLS) / ATLAS_COLS, Math.floor(s.sign / ATLAS_COLS) / ATLAS_ROWS)
      }
      n++
    }
    for (const sm of this.shopMeshes) {
      sm.mesh.count = n
      sm.mesh.instanceMatrix.needsUpdate = true
    }
    if (this.signUv) this.signUv.needsUpdate = true
  }

  // ------------------------------------------------------------ street plan

  /** Lay out the next stretch of street ahead of the frontier. */
  private generate() {
    const shopX = (side: -1 | 1) => side * (ROAD_HALF + SHOP_SETBACK + SHOP_FRONT)
    // Open road first: fields, a billboard maybe
    const gap = 35 + Math.random() * 60
    const boardAt = this.frontier - gap * (0.3 + Math.random() * 0.4)
    if (Math.random() < 0.6) this.placeBoard(boardAt)
    this.frontier -= gap

    const r = Math.random()
    if (r < 0.2) {
      // Long bazaar, both sides of the road
      const count = 9 + Math.floor(Math.random() * 6)
      for (let i = 0; i < count; i++) {
        const z = this.frontier - i * SHOP_WIDTH
        this.addShop(shopX(-1), z, -1)
        if (Math.random() < 0.85) this.addShop(shopX(1), z - 1.5, 1)
      }
      this.placeCart(this.frontier - count * SHOP_WIDTH * 0.4)
      this.frontier -= count * SHOP_WIDTH
    } else {
      // A little cluster of 3–4 shops, one side or both
      const count = 3 + Math.floor(Math.random() * 2)
      const side: -1 | 1 = Math.random() < 0.5 ? -1 : 1
      const both = Math.random() < 0.35
      for (let i = 0; i < count; i++) {
        const z = this.frontier - i * SHOP_WIDTH
        this.addShop(shopX(side), z, side)
        if (both) this.addShop(shopX(-side as -1 | 1), z - 2, -side as -1 | 1)
      }
      if (Math.random() < 0.6) this.placeCart(this.frontier - SHOP_WIDTH, side)
      this.frontier -= count * SHOP_WIDTH
    }
  }

  private placeCart(z: number, side: -1 | 1 = Math.random() < 0.5 ? -1 : 1) {
    const c = this.carts.find((x) => !x.active)
    if (!c) return
    c.active = true
    c.root.visible = true
    c.root.position.set(side * (ROAD_HALF + 1.1), 0, z)
    c.root.rotation.set(0, side < 0 ? Math.PI / 2 : -Math.PI / 2, 0)
    for (const w of findWheels(c.root)) w.rotation.x = Math.random() * 6
  }

  private placeBoard(z: number) {
    const b = this.boards.find((x) => !x.active)
    if (!b) return
    const side: -1 | 1 = Math.random() < 0.5 ? -1 : 1
    b.active = true
    b.root.visible = true
    // Angled toward riders coming down the road
    b.root.position.set(side * (ROAD_HALF + 6), 0, z)
    b.root.rotation.set(0, side < 0 ? -0.35 : Math.PI + 0.35, 0)
    b.root.scale.setScalar(0.85)
  }

  private fill() {
    let guard = 0
    while (this.frontier > -AHEAD && guard++ < 20) this.generate()
    this.writeShops()
  }

  update(move: number) {
    // Poles: a fixed rhythm, so just slide the whole row and wrap
    this.poleOffset = (this.poleOffset + move) % POLE_SPACING
    if (this.poles.length) this.placePoles()

    this.frontier += move
    for (const s of this.shops) {
      if (!s.active) continue
      s.z += move
      // Shops sit off to the side, out of the mirrors: drop them once passed
      if (s.z > 12) s.active = false
    }
    for (const list of [this.carts, this.boards]) {
      for (const it of list) {
        if (!it.active) continue
        it.root.position.z += move
        if (it.root.position.z > BEHIND) {
          it.active = false
          it.root.visible = false
        }
      }
    }
    if (this.frontier > -AHEAD) this.fill()
    else this.writeShops()
  }
}
