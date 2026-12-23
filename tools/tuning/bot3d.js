// Human-ish bot rider for tuning the 3D ride (dev server only).
// In the browser console, with a 3D ride running:
//   const src = (await import("/tools/tuning/bot3d.js?raw")).default
//   window.__botCfg = { runs: 20 }
//   await new (Object.getPrototypeOf(async function () {}).constructor)(src)()
// Config: runs, lapse (chance to miss a decision), horizon (m), react (s), cap (s)
const cfg = Object.assign({ runs: 20, lapse: 0.1, horizon: 30, react: 0.22, cap: 600, dt: 1 / 30 }, window.__botCfg || {})
const R = window.__ride
const { useGameStore } = await import('/src/store/gameStore.ts')
const snap = JSON.parse(JSON.stringify(useGameStore.getState()))
const vol0 = snap.settings.soundVolume
useGameStore.setState({ settings: { ...useGameStore.getState().settings, soundVolume: 0 } })
R.endRun = function (reason) { this.gameOver = true; this.endReason = reason }
const LANES = [-2.7, -0.9, 0.9, 2.7]
const results = []
for (let run = 0; run < cfg.runs; run++) {
  R.resetRun()
  let think = 0, target = R.playerX, brake = false, nakaPlan = null
  while (!R.gameOver && R.elapsed < cfg.cap) {
    think -= cfg.dt
    if (think <= 0) {
      think = cfg.react
      if (Math.random() >= cfg.lapse) {
        const v = R.speed
        const score = LANES.map((lx) => {
          let ttc = 99, bonus = 0
          for (const e of R.entities) {
            if (!e.active) continue
            const z = e.root.position.z
            if (z < -cfg.horizon || z > e.halfL + 0.5) continue
            const closing = e.cat === 'npc' ? Math.max(0.5, v - e.speed) : Math.max(0.5, v)
            const t = Math.max(0, (-z - e.halfL) / closing)
            let ex = e.root.position.x
            if (e.type === 'goat') ex += e.crossDir * 1.3 * t
            else if (e.cat === 'npc') ex = e.targetX
            const hit = Math.abs(ex - lx) < e.halfW + 0.45
            if (!hit) continue
            if (e.cat === 'npc' || e.type === 'gutter') ttc = Math.min(ttc, t)
            else if (e.cat === 'pickup') bonus += e.type === 'fuel' ? (R.fuel < 50 ? 3 : 0.5) : 0.6
            else if (e.type === 'pothole') bonus -= 0.3
          }
          const move = Math.abs(lx - R.playerX) / 3.6
          return { lx, ttc, val: Math.min(ttc, 6) - move * 1.2 + bonus }
        })
        // Crossing lanes on the way there must be clear for the time it takes
        for (const sc of score) {
          const lo = Math.min(sc.lx, R.playerX), hi = Math.max(sc.lx, R.playerX)
          for (const o of score) {
            if (o === sc || o.lx < lo - 0.1 || o.lx > hi + 0.1) continue
            const tCross = Math.abs(o.lx - R.playerX) / 5
            if (o.ttc < tCross + 0.4) sc.val = Math.min(sc.val, o.ttc - 1)
          }
        }
        score.sort((a, b) => b.val - a.val)
        target = score[0].lx
        const here = score.find((s) => Math.abs(s.lx - R.playerX) < 0.9) || score[0]
        brake = score[0].ttc < 0.9 && here.ttc < 1.2
      }
    }
    // Naka: decide once per naka
    if (R.naka && R.naka.state === 'approach') {
      if (!nakaPlan) nakaPlan = Math.random() < 0.65 ? 'stop' : 'run'
    } else if (!R.naka) nakaPlan = null
    const nakaStop = nakaPlan === 'stop' && R.naka && R.naka.state === 'approach' && R.nakaGateZ() > -40
    const dx = target - R.playerX
    R.touch = { left: dx < -0.12, right: dx > 0.12, brake: brake || nakaStop, horn: false, race: !(brake || nakaStop) }
    R.update(cfg.dt)
    if (R.naka && R.naka.state === 'waiting' && !R.__resolving) {
      const r = Math.random()
      R.resolveNaka(r < 0.5 ? 'papers' : r < 0.8 ? 'chai' : 'run')
      // papers waits 3 s real time; skip the wait
      if (R.naka && R.naka.state === 'waiting') R.openGate()
    }
  }
  const st = R.runStats()
  results.push({ s: Math.round(st.seconds), end: st.endReason || 'cap', dents: st.dentLog.join(','), score: st.score, fuel: Math.round(st.fuel) })
}
useGameStore.setState({ ...snap, settings: { ...snap.settings, soundVolume: vol0 } })
const secs = results.map((r) => r.s).sort((a, b) => a - b)
const dentCount = {}
results.forEach((r) => r.dents.split(',').filter(Boolean).forEach((d) => (dentCount[d] = (dentCount[d] || 0) + 1)))
const ends = {}
results.forEach((r) => (ends[r.end] = (ends[r.end] || 0) + 1))
return JSON.stringify({ median: secs[secs.length >> 1], p25: secs[Math.floor(secs.length * 0.25)], p75: secs[Math.floor(secs.length * 0.75)], secs, ends, dentCount })
