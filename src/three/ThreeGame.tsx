import { useEffect, useRef } from 'react'
import { ThreeRide } from './ThreeRide'

/** Mounts the 3D test ride. Remounted per run (key = playId), like PhaserGame. */
export function ThreeGame() {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    const ride = new ThreeRide(host)
    void ride.load().then(() => {
      if (!cancelled) ride.start()
    })
    return () => {
      cancelled = true
      ride.destroy()
    }
  }, [])

  return <div ref={hostRef} className="phaser-host three-host" style={{ position: 'relative' }} />
}
