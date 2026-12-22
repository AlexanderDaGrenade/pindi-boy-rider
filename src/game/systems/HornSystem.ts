/**
 * Procedural horn pool via Web Audio API.
 * Real files in /public/assets/audio/ can override when loaded into Phaser.
 */

export type HornKind = 'bike' | 'rickshaw' | 'truck' | 'melody' | 'squeaky'

type HornDef = {
  kind: HornKind
  unlockable?: boolean
  play: (ctx: AudioContext, volume: number) => void
}

function envelope(
  ctx: AudioContext,
  gain: GainNode,
  volume: number,
  attack: number,
  hold: number,
  release: number,
) {
  const now = ctx.currentTime
  // Exponential ramps throw on 0 — a muted volume setting must not crash the game
  volume = Math.max(0.0001, volume)
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(volume, now + attack)
  gain.gain.setValueAtTime(volume, now + attack + hold)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + attack + hold + release)
}

function tone(
  ctx: AudioContext,
  freq: number,
  type: OscillatorType,
  volume: number,
  attack: number,
  hold: number,
  release: number,
  dest: AudioNode,
) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.value = freq
  osc.connect(gain)
  gain.connect(dest)
  envelope(ctx, gain, volume, attack, hold, release)
  const dur = attack + hold + release
  osc.start()
  osc.stop(ctx.currentTime + dur + 0.05)
}

const HORNS: HornDef[] = [
  {
    kind: 'bike',
    play: (ctx, vol) => {
      // Short "peeen"
      tone(ctx, 880, 'square', vol * 0.25, 0.01, 0.12, 0.18, ctx.destination)
      tone(ctx, 1320, 'square', vol * 0.12, 0.01, 0.1, 0.15, ctx.destination)
    },
  },
  {
    kind: 'rickshaw',
    play: (ctx, vol) => {
      // Double "pee-pee"
      tone(ctx, 740, 'sawtooth', vol * 0.22, 0.005, 0.06, 0.08, ctx.destination)
      setTimeout(() => {
        tone(ctx, 740, 'sawtooth', vol * 0.22, 0.005, 0.06, 0.08, ctx.destination)
      }, 120)
    },
  },
  {
    kind: 'truck',
    play: (ctx, vol) => {
      // Loud pressure horn
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const osc2 = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sawtooth'
      osc2.type = 'sawtooth'
      osc.frequency.value = 220
      osc2.frequency.value = 277
      osc.connect(gain)
      osc2.connect(gain)
      gain.connect(ctx.destination)
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, vol * 0.35), now + 0.05)
      gain.gain.setValueAtTime(vol * 0.35, now + 0.55)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85)
      osc.start()
      osc2.start()
      osc.stop(now + 0.9)
      osc2.stop(now + 0.9)
    },
  },
  {
    kind: 'melody',
    unlockable: true,
    play: (ctx, vol) => {
      // Ridiculous long melody horn
      const notes = [523, 659, 784, 880, 784, 659, 523, 392]
      notes.forEach((f, i) => {
        setTimeout(() => {
          tone(ctx, f, 'triangle', vol * 0.2, 0.01, 0.1, 0.08, ctx.destination)
        }, i * 140)
      })
    },
  },
  {
    kind: 'squeaky',
    unlockable: true,
    play: (ctx, vol) => {
      tone(ctx, 1600, 'sine', vol * 0.3, 0.005, 0.04, 0.2, ctx.destination)
      tone(ctx, 2100, 'sine', vol * 0.15, 0.005, 0.03, 0.15, ctx.destination)
    },
  },
]

export class HornSystem {
  private ctx: AudioContext | null = null
  private pressTimes: number[] = []
  private fileOverrides = new Map<HornKind, () => void>()

  ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext()
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
    return this.ctx
  }

  /** Call from first user gesture to unlock mobile audio. */
  unlock() {
    this.ensureContext()
  }

  registerFileOverride(kind: HornKind, playFn: () => void) {
    this.fileOverrides.set(kind, playFn)
  }

  playRandom(
    volume: number,
    unlocked: ('melody' | 'squeaky')[],
  ): { kind: HornKind; hornAddict: boolean } {
    const available = HORNS.filter(
      (h) =>
        !h.unlockable ||
        (h.kind === 'melody' && unlocked.includes('melody')) ||
        (h.kind === 'squeaky' && unlocked.includes('squeaky')),
    )
    const pick = available[Math.floor(Math.random() * available.length)]!
    this.play(pick.kind, volume)

    const now = performance.now()
    this.pressTimes.push(now)
    this.pressTimes = this.pressTimes.filter((t) => now - t < 3000)
    const hornAddict = this.pressTimes.length > 6

    return { kind: pick.kind, hornAddict }
  }

  play(kind: HornKind, volume: number) {
    const override = this.fileOverrides.get(kind)
    if (override) {
      override()
      return
    }
    const def = HORNS.find((h) => h.kind === kind)
    if (!def) return
    const ctx = this.ensureContext()
    def.play(ctx, Math.max(0.01, Math.min(1, volume)))
  }

  /** Police whistle for Horn Addict */
  playWhistle(volume: number) {
    const ctx = this.ensureContext()
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(1800, now)
    osc.frequency.linearRampToValueAtTime(2400, now + 0.15)
    osc.frequency.linearRampToValueAtTime(1800, now + 0.3)
    osc.connect(gain)
    gain.connect(ctx.destination)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * 0.3), now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4)
    osc.start()
    osc.stop(now + 0.45)
  }

  playSiren(volume: number, durationSec = 1) {
    const ctx = this.ensureContext()
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sawtooth'
    osc.frequency.setValueAtTime(600, now)
    osc.frequency.linearRampToValueAtTime(900, now + durationSec / 2)
    osc.frequency.linearRampToValueAtTime(600, now + durationSec)
    osc.connect(gain)
    gain.connect(ctx.destination)
    gain.gain.setValueAtTime(volume * 0.12, now)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)
    osc.start()
    osc.stop(now + durationSec + 0.05)
  }

  playScreech(volume: number) {
    const ctx = this.ensureContext()
    const bufferSize = ctx.sampleRate * 0.25
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize)
    }
    const src = ctx.createBufferSource()
    const filter = ctx.createBiquadFilter()
    const gain = ctx.createGain()
    filter.type = 'bandpass'
    filter.frequency.value = 1200
    src.buffer = buffer
    src.connect(filter)
    filter.connect(gain)
    gain.connect(ctx.destination)
    gain.gain.value = volume * 0.2
    src.start()
  }

  playCrash(volume: number) {
    const ctx = this.ensureContext()
    tone(ctx, 80, 'sawtooth', volume * 0.4, 0.01, 0.05, 0.3, ctx.destination)
    tone(ctx, 40, 'square', volume * 0.25, 0.01, 0.08, 0.4, ctx.destination)
  }
}

export const hornSystem = new HornSystem()
