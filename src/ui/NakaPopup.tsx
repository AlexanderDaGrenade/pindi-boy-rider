import { EventBus } from '../EventBus'
import { NAKA_CHOICES, localize } from '../game/data/memes'
import { useGameStore } from '../store/gameStore'

export function NakaPopup() {
  const lang = useGameStore((s) => s.settings.language)
  // Chai pani needs Rs.20 between this run's coins and savings
  const canPay = useGameStore((s) => s.run.coins + s.totalCoins >= 20)

  const choose = (choice: 'papers' | 'chai' | 'run') => {
    EventBus.emit('naka-decision', { choice })
  }

  return (
    <div className="overlay naka-overlay">
      <div className="panel naka-panel">
        <h2>POLICE NAKA</h2>
        <p>Mamay rok rahe hain…</p>
        <button type="button" className="btn" onClick={() => choose('papers')}>
          {localize(NAKA_CHOICES.papers, lang)}
        </button>
        <button type="button" className="btn" disabled={!canPay} onClick={() => choose('chai')}>
          {localize(NAKA_CHOICES.chai, lang)} {canPay ? '(−20 coins)' : '(not enough coins)'}
        </button>
        <button type="button" className="btn danger" onClick={() => choose('run')}>
          {localize(NAKA_CHOICES.run, lang)}
        </button>
      </div>
    </div>
  )
}
