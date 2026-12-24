import * as THREE from 'three'

/**
 * Live parts of the first-person cockpit:
 *  - rear-view mirrors that show the road behind (one low-res render shared
 *    by both mirrors, refreshed every few frames to stay cheap on phones)
 *  - a speedometer whose needle follows the real speed, plus two lamps
 *    (green = Poyon turbo, orange = low fuel)
 *
 * Positions are in the `steer` node's space, measured from cockpit.glb.
 */

// Mirror glass faces (flat, facing the rider)
const MIRROR_X = 0.32
const MIRROR_Y = 0.4985
const MIRROR_Z = -0.071
const MIRROR_RX = 0.073
const MIRROR_RY = 0.066

// Speedo texture layout (512×320 face, needle pivot at the hub)
const TEX_W = 512
const TEX_H = 320
const HUB = { x: 256, y: 249 }
const ARC_START = (170 * Math.PI) / 180 // 0 km/h
const ARC_END = (10 * Math.PI) / 180 // 120 km/h
const MAX_KMH = 120

export class Cockpit3D {
  private rt: THREE.WebGLRenderTarget
  private rearCam: THREE.PerspectiveCamera
  private mirrors: THREE.Mesh[] = []
  private frame = 0
  /** Render the mirror view every N frames */
  mirrorEvery = 3

  private speedoCanvas: HTMLCanvasElement
  private speedoTex: THREE.CanvasTexture | null = null
  private face: HTMLCanvasElement
  private lastKmh = -1
  private lastLamps = ''

  constructor(bike: THREE.Object3D, steer: THREE.Object3D | null) {
    // ---- mirrors
    this.rt = new THREE.WebGLRenderTarget(256, 128)
    this.rt.texture.colorSpace = THREE.SRGBColorSpace
    // Looking back from the rider's shoulders, slightly down at the road
    this.rearCam = new THREE.PerspectiveCamera(30, 2, 0.5, 45)
    this.rearCam.position.set(0, 1.5, 0.7)
    this.rearCam.rotation.set(0, Math.PI, 0)
    this.rearCam.rotateX(-0.07)
    bike.add(this.rearCam)

    if (steer) {
      for (const side of [-1, 1]) {
        const geo = new THREE.CircleGeometry(1, 28)
        // Mirror image of the rear view: left glass shows the left half of what's behind
        const uv = geo.attributes.uv as THREE.BufferAttribute
        for (let i = 0; i < uv.count; i++) {
          const u = uv.getX(i)
          uv.setX(i, side < 0 ? 1 - 0.5 * u : 0.5 - 0.5 * u)
        }
        const mat = new THREE.MeshBasicMaterial({ map: this.rt.texture, color: 0xdfe8ef })
        const m = new THREE.Mesh(geo, mat)
        m.scale.set(MIRROR_RX, MIRROR_RY, 1)
        m.position.set(side * MIRROR_X, MIRROR_Y, MIRROR_Z)
        steer.add(m)
        this.mirrors.push(m)
      }
    }

    // ---- speedometer
    this.face = this.drawFace()
    this.speedoCanvas = document.createElement('canvas')
    this.speedoCanvas.width = TEX_W
    this.speedoCanvas.height = TEX_H
    const speedo = steer?.getObjectByName('steer_2') as THREE.Mesh | undefined
    const old = speedo?.material as THREE.MeshLambertMaterial | undefined
    if (speedo && old?.map) {
      const tex = new THREE.CanvasTexture(this.speedoCanvas)
      tex.flipY = old.map.flipY
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = 4
      old.map.dispose()
      old.map = tex
      old.needsUpdate = true
      this.speedoTex = tex
      this.setSpeed(0, false, false)
    }
  }

  /**
   * Repaint the bike in the garage colour. The cockpit model's paint is one
   * vertex colour (linear 0.64, 0, 0); every vertex with it takes the new colour.
   */
  static paint(cockpit: THREE.Object3D, hex: number) {
    const target = new THREE.Color(hex) // linear, like the vertex colours
    cockpit.traverse((o) => {
      const mesh = o as THREE.Mesh
      const col = mesh.isMesh ? (mesh.geometry.attributes.color as THREE.BufferAttribute | undefined) : undefined
      if (!col) return
      let changed = false
      for (let i = 0; i < col.count; i++) {
        if (Math.abs(col.getX(i) - 0.64) < 0.03 && col.getY(i) < 0.03 && col.getZ(i) < 0.03) {
          col.setXYZ(i, target.r, target.g, target.b)
          changed = true
        }
      }
      if (changed) col.needsUpdate = true
    })
  }

  /** Static dial: everything except the needle and lamp glow. */
  private drawFace() {
    const c = document.createElement('canvas')
    c.width = TEX_W
    c.height = TEX_H
    const g = c.getContext('2d')!
    g.fillStyle = '#141418'
    g.fillRect(0, 0, TEX_W, TEX_H)
    g.fillStyle = '#f0eee1'
    g.beginPath()
    g.roundRect(20, 20, TEX_W - 40, TEX_H - 40, 34)
    g.fill()

    for (let v = 0; v <= MAX_KMH; v += 10) {
      const a = this.angleFor(v)
      const major = v % 20 === 0
      const r0 = major ? 172 : 180
      const r1 = 203
      g.strokeStyle = '#20201f'
      g.lineWidth = major ? 9 : 6
      g.beginPath()
      g.moveTo(HUB.x + Math.cos(a) * r0, HUB.y - Math.sin(a) * r0)
      g.lineTo(HUB.x + Math.cos(a) * r1, HUB.y - Math.sin(a) * r1)
      g.stroke()
      if (major) {
        g.fillStyle = '#2b2b29'
        g.font = 'bold 30px system-ui, sans-serif'
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(String(v), HUB.x + Math.cos(a) * 140, HUB.y - Math.sin(a) * 136)
      }
    }
    g.fillStyle = '#55554f'
    g.font = 'bold 22px system-ui, sans-serif'
    g.textAlign = 'center'
    g.fillText('km/h', HUB.x, HUB.y - 42)
    return c
  }

  private angleFor(kmh: number) {
    const t = THREE.MathUtils.clamp(kmh / MAX_KMH, 0, 1.04)
    return ARC_START + (ARC_END - ARC_START) * t
  }

  /** Redraws only when the shown value changes (1 km/h steps). */
  setSpeed(kmh: number, turbo: boolean, lowFuel: boolean) {
    if (!this.speedoTex) return
    const k = Math.round(kmh)
    const lamps = `${turbo}${lowFuel}`
    if (k === this.lastKmh && lamps === this.lastLamps) return
    this.lastKmh = k
    this.lastLamps = lamps
    const g = this.speedoCanvas.getContext('2d')!
    g.drawImage(this.face, 0, 0)

    const lamp = (x: number, on: boolean, color: string, dim: string) => {
      g.fillStyle = on ? color : dim
      g.beginPath()
      g.arc(x, 270, 15, 0, Math.PI * 2)
      g.fill()
      if (on) {
        g.fillStyle = 'rgba(255,255,255,0.6)'
        g.beginPath()
        g.arc(x - 4, 266, 5, 0, Math.PI * 2)
        g.fill()
      }
    }
    lamp(60, turbo, '#28c850', '#2f5a3a')
    lamp(452, lowFuel, '#ffa000', '#6a5428')

    const a = this.angleFor(k)
    g.strokeStyle = '#e61e1e'
    g.lineWidth = 8
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(HUB.x - Math.cos(a) * 18, HUB.y + Math.sin(a) * 18)
    g.lineTo(HUB.x + Math.cos(a) * 192, HUB.y - Math.sin(a) * 192)
    g.stroke()
    g.fillStyle = '#141414'
    g.beginPath()
    g.arc(HUB.x, HUB.y, 17, 0, Math.PI * 2)
    g.fill()
    this.speedoTex.needsUpdate = true
  }

  /** Call before the main render. */
  renderMirrors(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    if (!this.mirrors.length) return
    if (this.frame++ % this.mirrorEvery !== 0) return
    for (const m of this.mirrors) m.visible = false
    const prev = renderer.getRenderTarget()
    renderer.setRenderTarget(this.rt)
    renderer.render(scene, this.rearCam)
    renderer.setRenderTarget(prev)
    for (const m of this.mirrors) m.visible = true
  }

  destroy() {
    this.rt.dispose()
    this.speedoTex?.dispose()
    for (const m of this.mirrors) {
      m.geometry.dispose()
      ;(m.material as THREE.Material).dispose()
    }
  }
}
