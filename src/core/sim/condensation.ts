// ============================================================================
// Condensation under the roof, hour by hour through a real year. A simple heat
// and moisture balance: roof, walls, floor, inside air, a steel tool and timber
// that takes up and gives off moisture. Mould growth follows the VTT mould index
// (Hukka & Viitanen 1999), 0 = none, 1 = only under a microscope, 3 = visible.
//
// Weather: NASA POWER hourly data for 56° N, 10.5° E in 2019, packed one byte per
// value. The model is an estimate: use it to compare choices, not to promise a
// dry shed.
// ============================================================================

import { isDuopitch, type CalcInput, type RoofingMaterial } from "../types";

export const HOURS = 8760;

export interface Weather {
  /** Air temperature [°C], relative humidity [%], wind [m/s at 10 m]. */
  temperature: Float64Array;
  humidity: Float64Array;
  wind: Float64Array;
  /** Sunlight on the ground and heat from the sky [W/m²]. */
  sun: Float64Array;
  sky: Float64Array;
}

export function decodeWeather(bytes: Uint8Array): Weather {
  if (bytes.length !== 5 * HOURS) throw new Error("Vejrdata har forkert længde");
  const part = (k: number, offset: number, scale: number) =>
    Float64Array.from(bytes.subarray(k * HOURS, (k + 1) * HOURS), (v) => offset + v * scale);
  return {
    temperature: part(0, -20, 0.25),
    humidity: part(1, 0, 0.4),
    wind: part(2, 0, 0.1),
    sun: part(3, 0, 4),
    sky: part(4, 170, 1.1),
  };
}

export interface CondensationSetup {
  /** Air changes per hour. */
  airChange: number;
  /** Insulation under the roofing [mm]. */
  insulation: number;
  /** Moisture brought in each day [litres]. */
  moisture: number;
}

export interface CondensationResult {
  /** Hours with dew under the roof, in each month. */
  roof: number[];
  /** Hours with dew on cold steel tools, in each month. */
  steel: number[];
  roofHours: number;
  steelHours: number;
  /** Highest mould index under the roof, after two years with this weather. */
  mould: number;
  /** Mean relative humidity inside [%]. */
  humidity: number;
}

/** Heat capacity [J/m²K] and resistance [m²K/W] of the roofing itself. */
const ROOF_BUILD: Record<RoofingMaterial, { C: number; R: number }> = {
  tagpap: { C: 5.5 * 1500 + 0.012 * 500 * 1600, R: 0.12 }, // felt on 12 mm plywood
  staaltag: { C: 0.0006 * 7850 * 480, R: 0.001 },
  fibercement: { C: 14 * 1000, R: 0.015 },
  betontegl: { C: 45 * 900, R: 0.02 },
  tegl: { C: 42 * 850, R: 0.02 },
};

const saturation = (T: number) =>
  T >= 0
    ? 610.5 * Math.exp((17.269 * T) / (237.3 + T))
    : 610.5 * Math.exp((21.875 * T) / (265.5 + T));
/** Most vapour the air can hold [kg/m³]. */
const maxVapour = (T: number) => saturation(T) / (461.5 * (T + 273.15));

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const monthOfHour = (() => {
  const m = new Uint8Array(HOURS);
  let h = 0;
  MONTH_DAYS.forEach((d, k) => {
    m.fill(k, h, h + d * 24);
    h += d * 24;
  });
  return m;
})();

export function condensationTest(
  input: CalcInput,
  w: Weather,
  s: CondensationSetup,
): CondensationResult {
  const g = input.geometry;
  const pitch = (g.roofPitch * Math.PI) / 180;
  const rise = (isDuopitch(g.roofType) ? g.width / 2 : g.width) * Math.tan(pitch);
  const floor = g.width * g.length;
  const Ar = floor / Math.cos(pitch);
  const Aw = 2 * (g.width + g.length) * g.wallHeight + g.width * rise;
  const V = floor * (g.wallHeight + rise / 2);
  const buffer = 1.5 * Ar + 1.5 * Aw; // timber surface that takes up moisture
  const build = ROOF_BUILD[input.material.roofing];
  const Rroof = build.R / 2 + s.insulation / 1000 / 0.038 + 0.13;
  const Rwall = 0.03 / 0.13;
  const Cwall = 0.03 * 480 * 1600;

  const T = w.temperature;
  let Tr = T[0];
  let Tw = T[0];
  let Tf = T[0];
  let Ti = T[0];
  let Tt = T[0];
  let store = 0.8;
  let film = 0;
  let mould = 0;
  let dryHours = 0;
  const steps = 6;
  const dt = 3600 / steps;
  const roof = new Array<number>(12).fill(0);
  const steel = new Array<number>(12).fill(0);
  let peak = 0;
  let rhSum = 0;

  for (let year = 0; year < 2; year++) {
    for (let i = 0; i < HOURS; i++) {
      const To = T[i];
      const outside = (maxVapour(To) * w.humidity[i]) / 100;
      const he = 5.7 + 1.9 * w.wind[i];
      const ground = 9.5 + 6 * Math.sin(2 * Math.PI * (i / HOURS - 0.36));
      let Ts = Tr;
      let vapour = outside;
      for (let k = 0; k < steps; k++) {
        // Heat: each surface solved implicitly, with radiation to the sky linearised.
        const kr = 4 * 0.9 * 5.67e-8 * (Tr + 273.15) ** 3;
        const lossR = 0.9 * (w.sky[i] - 5.67e-8 * (Tr + 273.15) ** 4);
        Tr =
          ((build.C / dt) * Tr +
            0.85 * w.sun[i] +
            lossR +
            kr * Tr +
            he * To +
            Ti / Rroof) /
          (build.C / dt + kr + he + 1 / Rroof);
        const kw = 4 * 0.9 * 5.67e-8 * (Tw + 273.15) ** 3;
        const around = 0.5 * w.sky[i] + 0.5 * 5.67e-8 * (To + 273.15) ** 4;
        const lossW = 0.9 * (around - 5.67e-8 * (Tw + 273.15) ** 4);
        const hw = (0.7 * he) / (1 + 0.35 * he * Rwall);
        const gw = 1 / (Rwall / 2 + 0.13);
        Tw =
          ((Cwall / dt) * Tw + 0.27 * w.sun[i] + lossW + kw * Tw + hw * To + gw * Ti) /
          (Cwall / dt + kw + hw + gw);
        Tf += (dt / 60000) * ((Ti - Tf) / 0.17 + (ground - Tf) / 0.5);
        const air = (s.airChange * V * 1.2 * 1006) / 3600;
        const gr = Ar / Rroof;
        const gW = gw * Aw;
        const gf = floor / 0.17;
        const sunIn = 0.19 * w.sun[i]; // through one small window
        Ti = (gr * Tr + gW * Tw + gf * Tf + air * To + sunIn) / (gr + gW + gf + air);
        Tt += (dt / ((0.01 * 7850 * 480) / 12)) * (Ti - Tt);
        Ts = Ti - ((Ti - Tr) / Rroof) * 0.13;

        // Moisture: air exchange, timber, daily supply and dew on the ceiling.
        const kv = (s.airChange * V) / 3600;
        const kb = 5.2e-4 * buffer;
        const hm = 0.0028 * Ar;
        const wood = store * maxVapour(Ti);
        const sat = maxVapour(Ts);
        const supply = kv * outside + s.moisture / 86400 + kb * wood;
        let v = supply / (kv + kb);
        let dew = 0;
        if (v > sat || film > 0) {
          const wet = (supply + hm * sat) / (kv + kb + hm);
          dew = Math.max(hm * (wet - sat) * dt, -film);
          if (film + dew > 0) v = wet;
        }
        film = Math.min(film + dew, 0.15 * Ar);
        vapour = Math.min(v, maxVapour(Ti));
        store += (kb * (vapour - wood) * dt) / (buffer * 0.002 * 450 * 0.18);
        store = Math.min(Math.max(store, 0.05), 1);
      }
      const rhCeiling = Math.min(100, (100 * vapour) / maxVapour(Ts));
      if (year === 1) {
        if (vapour >= 0.9999 * maxVapour(Ts)) roof[monthOfHour[i]]++;
        if (vapour >= maxVapour(Tt)) steel[monthOfHour[i]]++;
        rhSum += (100 * vapour) / maxVapour(Ti);
      }
      // Mould index (pine, clean surface).
      const critical =
        Ts < 20 ? -0.00267 * Ts ** 3 + 0.16 * Ts ** 2 - 3.13 * Ts + 100 : 80;
      if (Ts > 0 && rhCeiling > critical) {
        dryHours = 0;
        const r = (critical - rhCeiling) / (critical - 100);
        const most = 1 + 7 * r - 2 * r * r;
        const lnT = Math.log(Ts);
        const lnH = Math.log(rhCeiling);
        const weeks = Math.exp(-0.68 * lnT - 13.9 * lnH + 66.02);
        const visible = Math.exp(-0.74 * lnT - 15.53 * lnH + 75.736);
        const k1 = mould < 1 ? 1 : 2 / (visible / weeks - 1);
        const k2 = Math.max(1 - Math.exp(2.3 * (mould - most)), 0);
        mould += (k1 * k2) / (7 * weeks) / 24;
      } else {
        dryHours++;
        mould = Math.max(
          0,
          mould - (dryHours <= 6 ? 0.00133 : dryHours <= 24 ? 0 : 0.000667),
        );
      }
      peak = Math.max(peak, mould);
    }
  }
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  return {
    roof,
    steel,
    roofHours: sum(roof),
    steelHours: sum(steel),
    mould: peak,
    humidity: rhSum / HOURS,
  };
}
