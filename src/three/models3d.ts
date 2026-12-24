import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

/**
 * Every .glb the 3D ride uses. Exported from the Blender sources with
 * tools/blender/export_all.sh. Missing files are skipped, so the game still
 * runs if one model fails to load.
 */
export const MODEL_NAMES = [
  'cockpit',
  // traffic
  'car_mehran',
  'rickshaw',
  'truck',
  'wagon',
  'donkey_cart',
  'doodh_wala',
  'one_wheel_boy',
  'wrong_way_bike',
  'bakra',
  'police_bike',
  // naka
  'thulla',
  'barricade',
  'boom_gate',
  'cone',
  'banner_naka',
  'banner_ahead',
  // pickups
  'coin',
  'fuel',
  'poyon_oil',
  'helmet',
  // hazards
  'pothole',
  'speed_breaker',
  'open_gutter',
  'puddle',
  // roadside
  'chai_dhaba',
  'gol_gappay',
  'electric_pole',
  'billboard',
] as const

export type ModelName = (typeof MODEL_NAMES)[number]

/** Cheaper material for mid-range phones; keeps colour, texture and glow. */
function toLambert(mat: THREE.Material): THREE.Material {
  const m = mat as THREE.MeshStandardMaterial
  const out = new THREE.MeshLambertMaterial({
    color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
    map: m.map ?? null,
    emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0),
    emissiveMap: m.emissiveMap ?? null,
    emissiveIntensity: m.emissiveIntensity ?? 1,
    vertexColors: m.vertexColors,
    transparent: m.transparent,
    opacity: m.opacity,
    alphaTest: m.alphaTest,
    side: m.side,
  })
  out.name = m.name
  // Glass/mirrors read better with a little fake shine
  if (/glass|mirror/i.test(m.name)) out.color.lerp(new THREE.Color(0xbfdcff), 0.35)
  return out
}

/**
 * Real-world paint, not toy colours: pull vertex colours part of the way to
 * grey and a touch darker. Painted textures (truck art, signs) are left alone.
 */
const DESATURATE = 0.32
const DARKEN = 0.93
function weather(col: THREE.BufferAttribute) {
  for (let i = 0; i < col.count; i++) {
    const r = col.getX(i)
    const g = col.getY(i)
    const b = col.getZ(i)
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    col.setXYZ(
      i,
      (r + (l - r) * DESATURATE) * DARKEN,
      (g + (l - g) * DESATURATE) * DARKEN,
      (b + (l - b) * DESATURATE) * DARKEN,
    )
  }
  col.needsUpdate = true
}

function prepModel(scene: THREE.Object3D, realistic: boolean) {
  const cache = new Map<THREE.Material, THREE.Material>()
  const swap = (mat: THREE.Material) => {
    let c = cache.get(mat)
    if (!c) {
      c = toLambert(mat)
      cache.set(mat, c)
    }
    return c
  }
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material)
    const col = mesh.geometry.attributes.color as THREE.BufferAttribute | undefined
    if (realistic && col) weather(col)
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.matrixAutoUpdate = true
  })
}

export type ModelLibrary = Map<ModelName, THREE.Object3D>

export async function loadModels(onProgress?: (done: number, total: number) => void): Promise<ModelLibrary> {
  const loader = new GLTFLoader()
  const lib: ModelLibrary = new Map()
  let done = 0
  await Promise.all(
    MODEL_NAMES.map(async (name) => {
      try {
        const g = await loader.loadAsync(`/assets/models/${name}.glb`)
        // The bike's own paint stays factory-fresh (and the garage repaints it)
        prepModel(g.scene, name !== 'cockpit')
        lib.set(name, g.scene)
      } catch (e) {
        console.warn('[3d] failed to load', name, e)
      } finally {
        done++
        onProgress?.(done, MODEL_NAMES.length)
      }
    }),
  )
  return lib
}

/** Named nodes the exporter produces: wheel_N, part_X, body, steer, tank. */
export function findWheels(root: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = []
  root.traverse((o) => {
    // Only the wheel node itself; glTF splits multi-material meshes into child primitives
    if (/^wheel_\d+$/.test(o.name)) out.push(o)
  })
  return out
}

/**
 * Give one clone its own copies of its materials, so tinting it (siren
 * flash, hit flash) doesn't recolour every other vehicle of the same kind.
 */
export function ownMaterials(root: THREE.Object3D): THREE.MeshLambertMaterial[] {
  const mats: THREE.MeshLambertMaterial[] = []
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const clone = (m: THREE.Material) => {
      const c = m.clone() as THREE.MeshLambertMaterial
      mats.push(c)
      return c
    }
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(clone) : clone(mesh.material)
  })
  return mats
}
