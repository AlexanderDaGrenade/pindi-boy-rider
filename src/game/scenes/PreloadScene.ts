import Phaser from 'phaser'
import { ASSET_MANIFEST } from '../assets'
import { generatePlaceholders } from '../systems/PlaceholderArt'
import { EventBus } from '../../EventBus'

/**
 * Placeholders always generate.
 * Any real file present under /public/assets/ (listed in assets.ts) loads and overrides.
 */
export class PreloadScene extends Phaser.Scene {
  constructor() {
    super('Preload')
  }

  preload() {
    this.cameras.main.setBackgroundColor('#1a0a2e')
    this.add
      .text(180, 300, 'PINDI BOY RIDER', {
        fontFamily: 'Baloo 2, system-ui',
        fontSize: '22px',
        color: '#ffbe0b',
      })
      .setOrigin(0.5)

    const availableAudio = (this.registry.get('availableAudio') as string[] | undefined) ?? []
    for (const asset of ASSET_MANIFEST) {
      if (asset.type === 'image') {
        this.load.image(asset.key, `/${asset.path}`)
      } else if (asset.type === 'audio' && availableAudio.includes(asset.key)) {
        this.load.audio(asset.key, `/${asset.path}`)
      }
    }

    this.load.on('loaderror', (file: Phaser.Loader.File) => {
      console.info(`[assets] ${file.key} missing — placeholder stays`)
    })
  }

  create() {
    generatePlaceholders(this)
    EventBus.emit('game-ready')
    this.scene.start('Game')
  }
}
