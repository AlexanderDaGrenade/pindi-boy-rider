import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { BikeId } from '../game/data/bikes'
import { DIFFICULTY } from '../game/config/difficulty'

export type Screen =
  | 'splash'
  | 'menu'
  | 'garage'
  | 'settings'
  | 'credits'
  | 'playing'
  | 'paused'
  | 'gameover'
  | 'naka'

export type ControlLayout = 'buttons' | 'tilt'

export type Settings = {
  soundVolume: number
  musicVolume: number
  haptics: boolean
  controlLayout: ControlLayout
  language: 'en' | 'ur'
}

type RunStats = {
  score: number
  coins: number
  speedKmh: number
  fuel: number
  dents: number
  chaseRemaining: number | null
  hasHelmet: boolean
  turboActive: boolean
}

type GameStore = {
  screen: Screen
  setScreen: (s: Screen) => void

  settings: Settings
  setSettings: (partial: Partial<Settings>) => void

  bestScore: number
  totalCoins: number
  unlockedBikes: BikeId[]
  selectedBike: BikeId
  unlockedHorns: ('melody' | 'squeaky')[]
  achievements: string[]
  petrolPrice: number

  unlockBike: (id: BikeId, price: number) => boolean
  selectBike: (id: BikeId) => void
  addCoins: (n: number) => void
  spendCoins: (n: number) => boolean
  unlockHorn: (h: 'melody' | 'squeaky') => void
  addAchievement: (id: string) => void
  bumpPetrolPrice: () => void

  run: RunStats
  resetRun: () => void
  patchRun: (partial: Partial<RunStats>) => void
  setBestIfHigher: (score: number) => void

  lastGameOverLine: string
  setLastGameOverLine: (line: string) => void
  lastScore: number
  setLastScore: (n: number) => void

  /** Bump to force PhaserGame remount between runs */
  playId: number
  bumpPlayId: () => void

  /** '3d' = Three.js prototype renderer (not persisted) */
  renderMode: '2d' | '3d'
  setRenderMode: (m: '2d' | '3d') => void
}

const defaultRun = (): RunStats => ({
  score: 0,
  coins: 0,
  speedKmh: 0,
  fuel: DIFFICULTY.maxFuel,
  dents: DIFFICULTY.maxDents,
  chaseRemaining: null,
  hasHelmet: false,
  turboActive: false,
})

export const useGameStore = create<GameStore>()(
  persist(
    (set, get) => ({
      screen: 'splash',
      setScreen: (screen) => set({ screen }),

      settings: {
        soundVolume: 0.8,
        musicVolume: 0.5,
        haptics: true,
        controlLayout: 'buttons',
        language: 'ur',
      },
      setSettings: (partial) =>
        set((s) => ({ settings: { ...s.settings, ...partial } })),

      bestScore: 0,
      totalCoins: 0,
      unlockedBikes: ['cd70'],
      selectedBike: 'cd70',
      unlockedHorns: [],
      achievements: [],
      petrolPrice: 280,

      unlockBike: (id, price) => {
        const s = get()
        if (s.unlockedBikes.includes(id)) return true
        if (s.totalCoins < price) return false
        set({
          totalCoins: s.totalCoins - price,
          unlockedBikes: [...s.unlockedBikes, id],
          selectedBike: id,
        })
        return true
      },
      selectBike: (id) => {
        if (get().unlockedBikes.includes(id)) set({ selectedBike: id })
      },
      addCoins: (n) => set((s) => ({ totalCoins: s.totalCoins + n })),
      spendCoins: (n) => {
        const s = get()
        if (s.totalCoins < n) return false
        set({ totalCoins: s.totalCoins - n })
        return true
      },
      unlockHorn: (h) => {
        const s = get()
        if (!s.unlockedHorns.includes(h)) {
          set({ unlockedHorns: [...s.unlockedHorns, h] })
        }
      },
      addAchievement: (id) => {
        const s = get()
        if (!s.achievements.includes(id)) {
          set({ achievements: [...s.achievements, id] })
        }
      },
      bumpPetrolPrice: () =>
        set((s) => ({ petrolPrice: s.petrolPrice + 5 + Math.floor(Math.random() * 10) })),

      run: defaultRun(),
      resetRun: () => set({ run: defaultRun() }),
      patchRun: (partial) => set((s) => ({ run: { ...s.run, ...partial } })),
      setBestIfHigher: (score) =>
        set((s) => (score > s.bestScore ? { bestScore: score } : {})),

      lastGameOverLine: '',
      setLastGameOverLine: (line) => set({ lastGameOverLine: line }),
      lastScore: 0,
      setLastScore: (n) => set({ lastScore: n }),

      playId: 0,
      bumpPlayId: () => set((s) => ({ playId: s.playId + 1 })),
      renderMode: '2d',
      setRenderMode: (renderMode) => set({ renderMode }),
    }),
    {
      name: 'pindi-boy-rider',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        bestScore: s.bestScore,
        totalCoins: s.totalCoins,
        unlockedBikes: s.unlockedBikes,
        selectedBike: s.selectedBike,
        unlockedHorns: s.unlockedHorns,
        achievements: s.achievements,
        settings: s.settings,
        petrolPrice: s.petrolPrice,
      }),
    },
  ),
)
