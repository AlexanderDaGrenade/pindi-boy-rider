import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { EventBus } from '../EventBus'
import { hornSystem } from '../game/systems/HornSystem'
import { hapticLight } from '../game/systems/Haptics'
import { useGameStore } from '../store/gameStore'

type PressState = { left: boolean; right: boolean; brake: boolean; horn: boolean; race: boolean }

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)

const ICONS = {
  left: (
    <Icon>
      <polyline points="15 5 8 12 15 19" />
    </Icon>
  ),
  right: (
    <Icon>
      <polyline points="9 5 16 12 9 19" />
    </Icon>
  ),
  // Brake warning lamp: (!)
  brake: (
    <Icon>
      <circle cx="12" cy="12" r="6" />
      <path d="M4.5 6.5a9 9 0 0 0 0 11M19.5 6.5a9 9 0 0 1 0 11" />
      <line x1="12" y1="9" x2="12" y2="12.5" />
      <line x1="12" y1="15.2" x2="12" y2="15.3" />
    </Icon>
  ),
  // Race: double chevron forward
  race: (
    <Icon>
      <polyline points="6 13 12 7 18 13" />
      <polyline points="6 19 12 13 18 19" />
    </Icon>
  ),
  horn: (
    <Icon>
      <path d="M3 10v4h4l6 4V6L7 10H3z" fill="currentColor" strokeWidth="1.5" />
      <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
    </Icon>
  ),
}

/**
 * Two-thumb layout: steer left/right side by side under the left thumb;
 * brake and race (throttle) under the right thumb, horn just above them.
 */
export function TouchControls() {
  const is3d = useGameStore((s) => s.renderMode === '3d')
  const state = useRef<PressState>({ left: false, right: false, brake: false, horn: false, race: false })

  const emit = useCallback(() => {
    EventBus.emit('controls', { ...state.current })
  }, [])

  const set = (key: keyof PressState, v: boolean) => {
    state.current[key] = v
    emit()
  }

  const onHorn = () => {
    hornSystem.unlock()
    void hapticLight()
    EventBus.emit('horn-press')
  }

  const bind = (key: keyof PressState) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      e.preventDefault()
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      if (key === 'horn') onHorn()
      else if (key === 'brake' || key === 'race') void hapticLight()
      set(key, true)
    },
    onPointerUp: (e: ReactPointerEvent) => {
      e.preventDefault()
      set(key, false)
    },
    onPointerCancel: () => set(key, false),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  })

  const btn = (key: keyof PressState, label: string, extra = '') => (
    <button type="button" className={`touch-btn ${key} ${extra}`} aria-label={label} {...bind(key)}>
      {ICONS[key]}
    </button>
  )

  return (
    <div className="touch-controls">
      <div className="touch-cluster">
        {btn('left', 'Steer left')}
        {btn('right', 'Steer right')}
      </div>
      <div className="touch-cluster right">
        <div className="touch-horn-row">{btn('horn', 'Horn', 'small')}</div>
        {btn('brake', 'Brake')}
        {is3d && btn('race', 'Race')}
      </div>
    </div>
  )
}
