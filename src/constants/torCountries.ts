/** Countries you can choose for the last Tor relay, the one sites see. */
export const TOR_EXIT_COUNTRIES = [
  { code: 'any', label: 'Any country (default)' },
  { code: 'US', label: 'United States' },
  { code: 'DE', label: 'Germany' },
  { code: 'NL', label: 'Netherlands' },
  { code: 'FR', label: 'France' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'CH', label: 'Switzerland' },
  { code: 'SE', label: 'Sweden' },
  { code: 'JP', label: 'Japan' },
  { code: 'CA', label: 'Canada' },
]

/** Roughly the middle of each country that hosts Tor relays, as [latitude, longitude]. */
export const COUNTRY_POINT: Record<string, [number, number]> = {
  US: [39, -98], CA: [56, -106], MX: [23, -102], PA: [9, -80], CR: [10, -84], CO: [4, -73], EC: [-1, -78], PE: [-10, -76], CL: [-33, -71], AR: [-34, -64], UY: [-33, -56], BR: [-10, -52],
  IS: [65, -18], IE: [53, -8], GB: [54, -2], PT: [39.5, -8], ES: [40, -4], FR: [46.5, 2], BE: [50.6, 4.6], NL: [52.4, 5], LU: [49.8, 6.1], DE: [51, 11], CH: [46.8, 8.2], AT: [47.5, 14], LI: [47.1, 9.5],
  IT: [42.5, 12.5], MT: [35.9, 14.4], DK: [56, 10], NO: [61, 9], SE: [62, 15], FI: [64, 26], EE: [59, 26], LV: [57, 25], LT: [55, 24], PL: [52, 20], CZ: [49.8, 15.5], SK: [48.7, 19.5], HU: [47, 20],
  SI: [46, 15], HR: [45, 16], BA: [44, 18], RS: [44, 21], ME: [42.8, 19.3], AL: [41, 20], MK: [41.6, 21.7], BG: [43, 25], RO: [46, 25], MD: [47, 29], UA: [49, 32], GR: [39, 22], CY: [35, 33], TR: [39, 35],
  RU: [58, 45], GE: [42, 43.5], AM: [40, 45], AZ: [40.5, 47.5], KZ: [48, 67], IL: [31.5, 35], AE: [24, 54], IN: [21, 78], NP: [28, 84], BD: [24, 90], TH: [15, 101], VN: [16, 107], MY: [4, 102], SG: [1.3, 103.8],
  ID: [-2, 118], PH: [13, 122], HK: [22.3, 114.2], TW: [23.7, 121], KR: [36.5, 128], JP: [36, 138], AU: [-25, 134], NZ: [-41, 174], ZA: [-29, 24], KE: [0, 38], NG: [9, 8], MA: [32, -6], TN: [34, 9], EG: [27, 30], SC: [-4.7, 55.5], MU: [-20.3, 57.5],
}
