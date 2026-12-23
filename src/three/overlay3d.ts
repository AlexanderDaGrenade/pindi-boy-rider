import * as THREE from 'three'

type Bubbled = { active: boolean; root: THREE.Object3D; bubble: string | null; bubbleUntil: number; halfL: number }

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s)

/**
 * DOM layer over the 3D canvas: FPS/status chip, speech bubbles pinned to
 * vehicles, wrong-way warning, siren flashes at the screen edges (the
 * "mirrors") and milk/puddle splashes.
 */
export class Overlay3D {
  private root: HTMLDivElement
  private status: HTMLDivElement
  private wrongWay: HTMLDivElement
  private sirenL: HTMLDivElement
  private sirenR: HTMLDivElement
  private splashEl: HTMLDivElement
  private speedLines: HTMLDivElement
  private speedLinesOn = -1
  private bubbles: HTMLDivElement[] = []
  private fpsFrames = 0
  private fpsAcc = 0
  private statusText = ''
  private fpsText = ''
  private v = new THREE.Vector3()

  constructor(host: HTMLElement) {
    this.root = document.createElement('div')
    css(this.root, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '5', overflow: 'hidden' })
    host.appendChild(this.root)

    this.status = document.createElement('div')
    css(this.status, {
      position: 'absolute',
      left: '50%',
      top: '118px',
      transform: 'translateX(-50%)',
      font: '600 11px system-ui',
      color: '#fff',
      background: 'rgba(0,0,0,0.45)',
      padding: '2px 6px',
      borderRadius: '6px',
      whiteSpace: 'nowrap',
      zIndex: '20',
    })
    this.root.appendChild(this.status)

    this.wrongWay = document.createElement('div')
    this.wrongWay.textContent = '⚠ WRONG WAY AHEAD'
    css(this.wrongWay, {
      position: 'absolute',
      left: '50%',
      top: '150px',
      transform: 'translateX(-50%)',
      font: '800 20px "Baloo 2", system-ui',
      color: '#ff006e',
      textShadow: '0 0 4px #000, 0 2px 0 #000',
      opacity: '0',
      transition: 'opacity 120ms',
      whiteSpace: 'nowrap',
    })
    this.root.appendChild(this.wrongWay)

    const edge = (side: 'left' | 'right') => {
      const d = document.createElement('div')
      css(d, { position: 'absolute', top: '0', bottom: '0', width: '22%', [side]: '0', opacity: '0' } as Partial<CSSStyleDeclaration>)
      this.root.appendChild(d)
      return d
    }
    this.sirenL = edge('left')
    this.sirenR = edge('right')

    // Speed streaks at the screen edges: a radial mask over thin conic stripes
    this.speedLines = document.createElement('div')
    css(this.speedLines, {
      position: 'absolute',
      inset: '-10%',
      opacity: '0',
      transition: 'opacity 300ms',
      background:
        'repeating-conic-gradient(from 0deg at 50% 46%, rgba(255,255,255,0.0) 0deg 3deg, rgba(255,255,255,0.55) 3deg 3.4deg, rgba(255,255,255,0) 3.4deg 7deg)',
      maskImage: 'radial-gradient(circle at 50% 46%, transparent 38%, black 75%)',
      webkitMaskImage: 'radial-gradient(circle at 50% 46%, transparent 38%, black 75%)',
    } as Partial<CSSStyleDeclaration>)
    this.root.appendChild(this.speedLines)

    this.splashEl = document.createElement('div')
    css(this.splashEl, { position: 'absolute', inset: '0', opacity: '0', transition: 'opacity 700ms ease-out' })
    this.root.appendChild(this.splashEl)
  }

  setStatus(text: string) {
    this.statusText = text
    this.renderStatus()
  }

  private renderStatus() {
    const t = this.statusText || this.fpsText
    this.status.textContent = t
    this.status.style.display = t ? 'block' : 'none'
  }

  tickFps(dt: number) {
    this.fpsFrames++
    this.fpsAcc += dt
    if (this.fpsAcc >= 0.5) {
      this.fpsText = `${Math.round(this.fpsFrames / this.fpsAcc)} fps · 3D beta`
      this.fpsFrames = 0
      this.fpsAcc = 0
      this.renderStatus()
    }
  }

  setWrongWay(on: boolean) {
    const o = on ? '1' : '0'
    if (this.wrongWay.style.opacity !== o) this.wrongWay.style.opacity = o
  }

  /** 0 = off, 1 = full turbo streaks. Flickers slightly so the streaks feel like they rush past. */
  setSpeedLines(strength: number) {
    const q = Math.round(strength * 10) / 10
    if (q <= 0) {
      if (this.speedLinesOn !== 0) this.speedLines.style.opacity = '0'
      this.speedLinesOn = 0
      return
    }
    this.speedLinesOn = q
    this.speedLines.style.opacity = String(q * (0.75 + Math.random() * 0.25))
    this.speedLines.style.transform = `rotate(${Math.random() * 6}deg)`
  }

  setSiren(color: 'red' | 'blue' | null) {
    const red = 'linear-gradient(90deg, rgba(255,0,40,0.55), rgba(255,0,40,0))'
    const blue = 'linear-gradient(270deg, rgba(0,90,255,0.55), rgba(0,90,255,0))'
    if (!color) {
      this.sirenL.style.opacity = '0'
      this.sirenR.style.opacity = '0'
      return
    }
    this.sirenL.style.background = red
    this.sirenR.style.background = blue
    this.sirenL.style.opacity = color === 'red' ? '1' : '0.15'
    this.sirenR.style.opacity = color === 'blue' ? '1' : '0.15'
  }

  splash(color: string) {
    this.splashEl.style.transition = 'none'
    this.splashEl.style.background = `radial-gradient(circle at 50% 70%, ${color}, transparent 75%)`
    this.splashEl.style.opacity = '1'
    // Next frame: fade out
    requestAnimationFrame(() => {
      this.splashEl.style.transition = 'opacity 900ms ease-out'
      this.splashEl.style.opacity = '0'
    })
  }

  /** Pin speech bubbles above the vehicles that are talking. */
  drawBubbles(items: Bubbled[], camera: THREE.Camera, canvas: HTMLCanvasElement, now: number) {
    let used = 0
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    for (const it of items) {
      if (!it.active || !it.bubble) continue
      if (now > it.bubbleUntil) {
        it.bubble = null
        continue
      }
      it.root.getWorldPosition(this.v)
      this.v.y += 2.4
      this.v.project(camera)
      if (this.v.z > 1 || this.v.z < -1) continue
      let el = this.bubbles[used]
      if (!el) {
        el = document.createElement('div')
        css(el, {
          position: 'absolute',
          transform: 'translate(-50%, -100%)',
          font: '700 12px "Baloo 2", system-ui',
          color: '#fff',
          background: 'rgba(0,0,0,0.7)',
          padding: '2px 7px',
          borderRadius: '9px',
          whiteSpace: 'nowrap',
        })
        this.root.appendChild(el)
        this.bubbles.push(el)
      }
      used++
      el.style.display = 'block'
      if (el.textContent !== it.bubble) el.textContent = it.bubble
      el.style.left = `${((this.v.x + 1) / 2) * w}px`
      el.style.top = `${((1 - this.v.y) / 2) * h}px`
    }
    for (let i = used; i < this.bubbles.length; i++) this.bubbles[i]!.style.display = 'none'
  }

  destroy() {
    this.root.remove()
  }
}
