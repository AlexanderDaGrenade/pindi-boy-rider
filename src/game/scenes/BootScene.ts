import Phaser from 'phaser'
import { ASSET_MANIFEST } from '../assets'

/**
 * Optional audio files are probed before loading. A missing file in dev/PWA
 * comes back as index.html (SPA fallback), which Phaser then fails to decode,
 * so only files that really are audio get handed to the loader.
 */
async function findAvailableAudio(): Promise<string[]> {
  const audio = ASSET_MANIFEST.filter((a) => a.type === 'audio')
  const found = await Promise.all(
    audio.map(async (a) => {
      try {
        const res = await fetch(`/${a.path}`, { method: 'HEAD' })
        const type = res.headers.get('content-type') ?? ''
        return res.ok && type.startsWith('audio') ? a.key : null
      } catch {
        return null
      }
    }),
  )
  return found.filter((k): k is string => k !== null)
}

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot')
  }

  create() {
    // React (StrictMode / new run) can destroy the game while the probe is in flight
    let destroyed = false
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      destroyed = true
    })
    void findAvailableAudio().then((keys) => {
      if (destroyed) return
      this.registry.set('availableAudio', keys)
      this.scene.start('Preload')
    })
  }
}
