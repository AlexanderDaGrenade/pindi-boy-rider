// Phase 4 check: every design beat of the 3D ride, end to end (dev server only).
// In the browser console, with a 3D ride running:
//   const src = (await import("/tools/tuning/beats3d.js?raw")).default
//   await new (Object.getPrototypeOf(async function () {}).constructor)(src)()
// Returns a JSON list of { beat, pass, detail }. Restores coins/settings afterwards.
const R = window.__ride
const { useGameStore } = await import('/src/store/gameStore.ts')
const { EventBus } = await import('/src/EventBus.ts')
const memes = await import('/src/game/data/memes.ts')
const store = () => useGameStore.getState()
const snap = JSON.parse(JSON.stringify(store()))
useGameStore.setState({ settings: { ...store().settings, soundVolume: 0, language: 'en' } })
const L = (m) => memes.localize(m, 'en')

const seen = []
const onMeme = (m) => seen.push(m.text)
const events = []
const onEv = (name) => (d) => events.push({ name, d })
const evs = ['chase-start', 'chase-end', 'naka-choice', 'game-over']
const handlers = evs.map((n) => [n, onEv(n)])
EventBus.on('meme-popup', onMeme)
handlers.forEach(([n, h]) => EventBus.on(n, h))
R.endRun = function (reason) { this.gameOver = true; this.endReason = reason }

const out = []
const check = (beat, pass, detail = '') => out.push({ beat, pass: !!pass, detail })
const step = (sec, extra) => { for (let i = 0; i < Math.round(sec * 60); i++) { R.update(1 / 60); if (extra) extra() } }
const fresh = () => {
  R.resetRun()
  for (const e of R.entities) R.release(e)
  R.entities = []
  R.dents = 99
  R.nextNakaAt = 1e12
  R.nextEidAt = 1e12
  R.loadShedUntil = 1e12
  seen.length = 0
  events.length = 0
}
const spawnAhead = (type, z = -20) => {
  R.spawnNpc(z, type)
  const e = R.entities[R.entities.length - 1]
  e.lane = 1
  e.targetX = -0.9
  e.root.position.x = -0.9
  e.speed = e.baseSpeed = R.speed // keep the gap
  R.playerX = -0.9
  return e
}

// ---- Horn reactions: a car ahead moves aside or answers back
fresh()
let moved = 0, back = 0
for (let i = 0; i < 20; i++) {
  for (const e of R.entities) R.release(e)
  R.entities = []
  const e = spawnAhead('mehran')
  R.doHorn()
  if (e.lane !== 1) moved++
  else if (memes.HORN_REACT_BACK.some((m) => L(m) === e.bubble)) back++
}
check('Horn: traffic reacts', moved > 0 && moved + back <= 20, `${moved}/20 moved aside, ${back}/20 honked back`)

// ---- Donkey ignores the horn
fresh()
{
  const d = spawnAhead('donkey')
  let lanes = 0
  for (let i = 0; i < 10; i++) { R.doHorn(); if (d.lane !== 1) lanes++ }
  check('Donkey ignores horn', lanes === 0 && /Dhenchu/.test(d.bubble || ''), `lane changes ${lanes}, says "${d.bubble}"`)
}

// ---- Trucks always honk back
fresh()
{
  let ok = 0
  for (let i = 0; i < 10; i++) {
    for (const e of R.entities) R.release(e)
    R.entities = []
    const t = spawnAhead('truck')
    R.doHorn()
    if (t.lane === 1 && memes.HORN_REACT_BACK.some((m) => L(m) === t.bubble)) ok++
  }
  check('Trucks always honk back', ok === 10, `${ok}/10`)
}

// ---- Horn Addict achievement from spamming the horn
fresh()
{
  const before = store().achievements?.includes?.('horn_addict')
  useGameStore.setState({ achievements: (store().achievements || []).filter((a) => a !== 'horn_addict') })
  for (let i = 0; i < 12; i++) R.doHorn()
  const got = (store().achievements || []).includes('horn_addict')
  check('Horn Addict', got && seen.includes(L(memes.HORN_ADDICT)), `achievement ${got}, meme ${seen.includes(L(memes.HORN_ADDICT))}${before ? ' (had it before)' : ''}`)
}

// ---- Naka: approach, brake to a stop, popup
const toNaka = () => {
  R.spawnNaka()
  step(0.05)
  // Hold the throttle on the way in (the bike coasts to a stop otherwise)
  R.touch = { left: false, right: false, brake: false, horn: false, race: true }
  let guard = 0
  while (R.naka && R.nakaGateZ() < -40 && guard++ < 6000) step(1 / 60, () => { for (const e of R.entities) if (e.cat === 'npc') R.release(e) })
  R.touch.race = false
}
fresh()
toNaka()
R.touch = { left: false, right: false, brake: true, horn: false, race: false }
let n = 0
while (R.naka.state !== 'waiting' && n++ < 600) step(1 / 60)
R.touch.brake = false
check('Naka: stop gives the popup', R.naka.state === 'waiting' && store().screen === 'naka' && events.some((e) => e.name === 'naka-choice'), `state ${R.naka.state}, screen ${store().screen}`)

// papers
// The 3 s paper check runs on a real-time timer (the world is frozen meanwhile);
// background tabs throttle timers, so check it is armed and then let it fire
const timers0 = R.realTimers.length
R.resolveNaka('papers')
const armed = R.realTimers.length === timers0 + 1 && R.naka.state === 'waiting'
R.openGate()
check('Naka: papers waits then lets you go', armed && R.naka.state === 'open' && R.naka.armTarget > 1, `wait armed ${armed}, then ${R.naka.state}`)

// chai with money
fresh(); toNaka(); R.touch.brake = true; n = 0
while (R.naka.state !== 'waiting' && n++ < 600) step(1 / 60)
R.touch.brake = false
R.runCoins = 30
R.resolveNaka('chai')
check('Naka: chai costs Rs.20 and opens', R.runCoins === 10 && R.naka.state === 'open', `coins ${R.runCoins}, state ${R.naka.state}`)

// chai with no money
fresh(); toNaka(); R.touch.brake = true; n = 0
while (R.naka.state !== 'waiting' && n++ < 600) step(1 / 60)
R.touch.brake = false
R.runCoins = 0
const bank = store().totalCoins
useGameStore.setState({ totalCoins: 5 })
R.resolveNaka('chai')
check('Naka: chai without money falls back to papers', R.naka.state === 'waiting' && store().totalCoins === 5, `state ${R.naka.state}, savings ${store().totalCoins}`)
R.openGate()
useGameStore.setState({ totalCoins: bank })

// run → chase → escape
fresh(); toNaka(); R.touch.brake = true; n = 0
while (R.naka.state !== 'waiting' && n++ < 600) step(1 / 60)
R.touch.brake = false
R.resolveNaka('run')
const chased = R.chasing && events.some((e) => e.name === 'chase-start')
step(16, () => { if (R.police) R.police.root.position.z = 20 })
const esc = events.find((e) => e.name === 'chase-end')
check('Run → chase → escape', chased && esc && esc.d.escaped === true && seen.includes(L(memes.CHASE_ESCAPE)), `chased ${chased}, escaped ${esc && esc.d.escaped}`)

// blow through the naka → chase → caught
fresh(); toNaka()
R.touch = { left: false, right: false, brake: false, horn: false, race: true }
n = 0
// (no queue at the boom for this one, so nothing blocks you riding through)
while (!R.chasing && n++ < 600) step(1 / 60, () => { for (const e of R.entities) if (e.cat === 'npc') R.release(e) })
R.touch.race = false
const dents0 = R.dents
R.runCoins = 70
step(0.2)
// Police overtakes: it has been behind, now passes you on the side
R.policeBehind = true
R.police.root.position.z = -2.2
R.policeSpeed = R.speed + 6
step(0.2)
const caught = events.find((e) => e.name === 'chase-end')
check('No stop → chase → caught (chalan)', caught && caught.d.escaped === false && R.dents === dents0 - 1 && R.runCoins <= 21 && R.runCoins >= 20 && seen.includes(L(memes.CHALAN)), `escaped ${caught && caught.d.escaped}, dents ${dents0}→${R.dents}, coins 70→${R.runCoins}`)

// ---- Helmet free pass
fresh()
R.collect({ type: 'helmet' })
const had = R.hasHelmet
toNaka()
R.touch = { left: false, right: false, brake: false, horn: false, race: true }
let helmetState = null
n = 0
while (R.naka && R.nakaGateZ() < 0 && n++ < 900) { step(1 / 60, () => { for (const e of R.entities) if (e.cat === 'npc') R.release(e) }); helmetState = R.naka && R.naka.state }
check('Helmet: free pass through the naka', had && !R.hasHelmet && helmetState === 'open' && !R.chasing && seen.includes(L(memes.HELMET_PASS)), `had ${had}, state at the boom ${helmetState}, chasing ${R.chasing}`)

// ---- POYON turbo → gum
fresh()
R.touch = { left: false, right: false, brake: false, horn: false, race: true }
// Empty road, so only the Poyon changes the speed
const clear = () => { for (const e of R.entities) if (e.cat !== 'pickup') R.release(e) }
step(20, clear)
const cruise = R.speed
R.collect({ type: 'poyon' })
step(4.5, clear)
const turbo = R.speed
step(1.6, clear)
const gumMeme = seen.includes(L(memes.POYON_GUM))
step(1.4, clear)
const gum = R.speed
check('POYON turbo then gum slowdown', turbo > cruise * 1.25 && gum < turbo * 0.85 && gumMeme, `cruise ${Math.round(cruise * 3.6)} → turbo ${Math.round(turbo * 3.6)} → gum ${Math.round(gum * 3.6)} km/h`)

// ---- Petrol price joke
fresh()
const price0 = store().petrolPrice
R.fuel = 30
R.collect({ type: 'fuel' })
check('Petrol price joke', store().petrolPrice > price0 && R.fuel === 70 && seen.some((t) => t.includes(L(memes.PETROL_PRICE)) && t.includes('Rs.')), `price ${price0}→${store().petrolPrice}, fuel 30→${R.fuel}`)

// ---- Eid goats
fresh()
R.nextEidAt = R.now * 1000 + 10
step(0.1)
let goats = 0
for (let i = 0; i < 400; i++) if (R.pickNpcType() === 'goat') goats++
const eidOn = R.eidUntil > R.now
R.eidUntil = 0
let goatsNormal = 0
for (let i = 0; i < 400; i++) if (R.pickNpcType() === 'goat') goatsNormal++
check('Eid mode: more goats', eidOn && goats > goatsNormal * 2 && seen.includes(L(memes.EID_MODE)), `goats per 400 spawns: Eid ${goats}, normal ${goatsNormal}`)

// ---- Delivery Rider coin magnet
fresh()
{
  const prevBike = store().selectedBike
  useGameStore.setState({ selectedBike: 'delivery' })
  R.playerX = -2.7
  R.spawnPickup('coin')
  const coin = R.entities[R.entities.length - 1]
  coin.root.position.set(-0.3, 0.55, -30)
  const c0 = R.runCoins
  R.touch = { left: false, right: false, brake: false, horn: false, race: true }
  step(3, () => { for (const e of R.entities) if (e.cat !== 'pickup') R.release(e) })
  const gotMagnet = R.runCoins > c0
  useGameStore.setState({ selectedBike: 'cd70' })
  fresh()
  R.playerX = -2.7
  R.spawnPickup('coin')
  const coin2 = R.entities[R.entities.length - 1]
  coin2.root.position.set(-0.3, 0.55, -30)
  const c1 = R.runCoins
  step(3, () => { for (const e of R.entities) if (e.cat !== 'pickup') R.release(e) })
  const gotPlain = R.runCoins > c1
  useGameStore.setState({ selectedBike: prevBike })
  check('Delivery Rider coin magnet', gotMagnet && !gotPlain, `coin 2.4 m away: delivery ${gotMagnet ? 'collected' : 'missed'}, CD-70 ${gotPlain ? 'collected' : 'missed'}`)
}

// ---- clean up
EventBus.off('meme-popup', onMeme)
handlers.forEach(([nm, h]) => EventBus.off(nm, h))
useGameStore.setState({
  settings: snap.settings,
  totalCoins: snap.totalCoins,
  petrolPrice: snap.petrolPrice,
  achievements: snap.achievements,
  screen: 'playing',
})
R.resetRun()
return JSON.stringify(out)
