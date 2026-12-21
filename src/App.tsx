import { lazy, Suspense, useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import PhaserGame from './PhaserGame'
import { useGameStore } from './store/gameStore'
import { Splash } from './ui/Splash'
import { MainMenu } from './ui/MainMenu'
import { Garage } from './ui/Garage'
import { Settings } from './ui/Settings'
import { Credits } from './ui/Credits'
import { HUD } from './ui/HUD'
import { TouchControls } from './ui/TouchControls'
import { PauseMenu } from './ui/PauseMenu'
import { GameOver } from './ui/GameOver'
import { NakaPopup } from './ui/NakaPopup'
import { EventBus } from './EventBus'
import { hornSystem } from './game/systems/HornSystem'

// Three.js is only downloaded when someone starts the 3D test ride
const ThreeGame = lazy(() => import('./three/ThreeGame').then((m) => ({ default: m.ThreeGame })))

function useNativeLifecycle() {
  useEffect(() => {
    let remove: (() => void) | undefined
    ;(async () => {
      if (!Capacitor.isNativePlatform()) return
      try {
        const { App } = await import('@capacitor/app')
        const { StatusBar, Style } = await import('@capacitor/status-bar')
        const { ScreenOrientation } = await import('@capacitor/screen-orientation')
        await StatusBar.setStyle({ style: Style.Dark })
        await StatusBar.setBackgroundColor({ color: '#1a0a2e' })
        await ScreenOrientation.lock({ orientation: 'portrait' })
        const sub = await App.addListener('appStateChange', ({ isActive }) => {
          if (!isActive) {
            EventBus.emit('pause-request')
            useGameStore.getState().setScreen('paused')
          }
        })
        remove = () => {
          void sub.remove()
        }
      } catch {
        /* web fallback */
      }
    })()

    const onBlur = () => {
      if (useGameStore.getState().screen === 'playing') {
        EventBus.emit('pause-request')
        useGameStore.getState().setScreen('paused')
      }
    }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) onBlur()
    })

    return () => {
      remove?.()
      window.removeEventListener('blur', onBlur)
    }
  }, [])
}

function useTiltControls() {
  const layout = useGameStore((s) => s.settings.controlLayout)
  const screen = useGameStore((s) => s.screen)

  useEffect(() => {
    if (layout !== 'tilt' || screen !== 'playing') return
    const onOrient = (e: DeviceOrientationEvent) => {
      const gamma = e.gamma ?? 0 // left-right in portrait
      EventBus.emit('controls', {
        left: gamma < -8,
        right: gamma > 8,
        brake: false,
        horn: false,
      })
    }
    window.addEventListener('deviceorientation', onOrient)
    return () => window.removeEventListener('deviceorientation', onOrient)
  }, [layout, screen])
}

export default function App() {
  const screen = useGameStore((s) => s.screen)
  const playId = useGameStore((s) => s.playId)
  const renderMode = useGameStore((s) => s.renderMode)
  const [meme, setMeme] = useState<string | null>(null)
  useNativeLifecycle()
  useTiltControls()

  useEffect(() => {
    const onMeme = (p: { text: string; duration?: number }) => {
      setMeme(p.text)
      window.setTimeout(() => setMeme(null), p.duration ?? 1600)
    }
    EventBus.on('meme-popup', onMeme)
    return () => {
      EventBus.off('meme-popup', onMeme)
    }
  }, [])

  // Unlock audio on first interaction anywhere
  useEffect(() => {
    const unlock = () => hornSystem.unlock()
    window.addEventListener('pointerdown', unlock, { once: true })
    return () => window.removeEventListener('pointerdown', unlock)
  }, [])

  const showGame =
    screen === 'playing' ||
    screen === 'paused' ||
    screen === 'gameover' ||
    screen === 'naka'

  return (
    <div className="app-shell">
      {screen === 'splash' && <Splash />}
      {screen === 'menu' && <MainMenu />}
      {screen === 'garage' && <Garage />}
      {screen === 'settings' && <Settings />}
      {screen === 'credits' && <Credits />}

      {showGame && (
        <div className="game-layer">
          {renderMode === '3d' ? (
            <Suspense fallback={null}>
              <ThreeGame key={playId} />
            </Suspense>
          ) : (
            <PhaserGame key={playId} />
          )}
          {(screen === 'playing' || screen === 'naka') && (
            <>
              <HUD />
              {screen === 'playing' && <TouchControls />}
            </>
          )}
          {screen === 'paused' && <PauseMenu />}
          {screen === 'gameover' && <GameOver />}
          {screen === 'naka' && <NakaPopup />}
          {meme && <div className="meme-toast">{meme}</div>}
        </div>
      )}
    </div>
  )
}
