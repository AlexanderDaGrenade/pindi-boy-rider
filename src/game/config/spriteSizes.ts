/**
 * How tall each world sprite is (in screen px) when it is right at the
 * player (perspective factor 1). The projection shrinks this toward the
 * horizon. Sizes are independent of the PNG's pixel size, so any art
 * resolution (or the procedural placeholder) ends up the same size on road.
 *
 * Reference: one lane is ~87px wide at the player; a Mehran should fill most of it.
 */
export const NEAR_HEIGHT_PX: Record<string, number> = {
  // Traffic
  car_mehran: 85,
  rickshaw: 90,
  truck: 140,
  wagon: 105,
  donkey_cart: 90,
  wrongway_bike: 90,
  onewheel_bike: 90,
  doodh_wala: 90,
  goat: 55,
  police_bike: 95,
  thulla: 110,

  // Naka
  naka_barrier: 110,
  naka_cone: 35,

  // Hazards (flat on the road; speedbreaker spans the road)
  speedbreaker: 50,
  pothole: 14,
  gutter: 18,
  puddle: 24,

  // Pickups
  fuel: 42,
  poyon_oil: 42,
  coin: 34,
  helmet: 38,

  // Roadside
  dhaba: 170,
  thela: 110,
  billboard: 190,
  pole: 230,
}

/** Placeholder texture → the real asset key it stands in for. */
const PLACEHOLDER_ALIAS: Record<string, string> = {
  ph_mehran: 'car_mehran',
  ph_rickshaw: 'rickshaw',
  ph_truck: 'truck',
  ph_wagon: 'wagon',
  ph_donkey: 'donkey_cart',
  ph_wrongway: 'wrongway_bike',
  ph_onewheel: 'onewheel_bike',
  ph_doodh: 'doodh_wala',
  ph_goat: 'goat',
  ph_police: 'police_bike',
  ph_cone: 'naka_barrier',
  ph_speedbreaker: 'speedbreaker',
  ph_pothole: 'pothole',
  ph_gutter: 'gutter',
  ph_puddle: 'puddle',
  ph_fuel: 'fuel',
  ph_poyon: 'poyon_oil',
  ph_coin: 'coin',
  ph_helmet: 'helmet',
  ph_dhaba: 'dhaba',
  ph_thela: 'thela',
  ph_billboard: 'billboard',
  ph_pole: 'pole',
}

const DEFAULT_NEAR_HEIGHT = 80

export function nearHeightFor(textureKey: string): number {
  const key = PLACEHOLDER_ALIAS[textureKey] ?? textureKey
  return NEAR_HEIGHT_PX[key] ?? DEFAULT_NEAR_HEIGHT
}
