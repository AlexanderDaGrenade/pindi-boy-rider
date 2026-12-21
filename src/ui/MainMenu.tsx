import { useGameStore } from '../store/gameStore'
import { hornSystem } from '../game/systems/HornSystem'

export function MainMenu() {
  const setScreen = useGameStore((s) => s.setScreen)
  const bestScore = useGameStore((s) => s.bestScore)
  const totalCoins = useGameStore((s) => s.totalCoins)

  const play = (mode: '2d' | '3d' = '2d') => {
    hornSystem.unlock()
    useGameStore.getState().setRenderMode(mode)
    useGameStore.getState().resetRun()
    useGameStore.getState().bumpPlayId()
    setScreen('playing')
  }

  return (
    <div className="screen menu">
      <div className="menu-art" />
      <h1 className="brand">PINDI BOY RIDER</h1>
      <p className="menu-sub">First-person handlebar view. Honk responsibly.</p>
      <div className="menu-stats">
        <span>Best {bestScore}</span>
        <span>Rs. {totalCoins}</span>
      </div>
      <div className="menu-actions">
        <button type="button" className="btn primary" onClick={() => play('2d')}>
          PLAY
        </button>
        <button type="button" className="btn" onClick={() => play('3d')}>
          3D TEST RIDE (beta)
        </button>
        <button type="button" className="btn" onClick={() => setScreen('garage')}>
          GARAGE
        </button>
        <button type="button" className="btn" onClick={() => setScreen('settings')}>
          SETTINGS
        </button>
        <button type="button" className="btn" onClick={() => setScreen('credits')}>
          CREDITS
        </button>
      </div>
    </div>
  )
}
