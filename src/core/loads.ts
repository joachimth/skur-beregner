// ============================================================================
// Load calculation — EN 1991-1-3 (snow), EN 1991-1-4 (wind), EN 1991-1-1 (dead)
// with Danish National Annex values.
//
// All characteristic loads returned in kN/m². Angles in degrees on input.
// ============================================================================

import type {
  CalcInput,
  LoadResult,
  RoofingMaterial,
  TerrainCategory,
} from "./types";

const deg2rad = (d: number) => (d * Math.PI) / 180;

// ---------------------------------------------------------------------------
// DEAD LOAD (self-weight of the roof build-up), kN/m² of the roof PLANE.
// Values are characteristic self-weights incl. a battens allowance.
// Rafter self-weight is added later in dimensioning (depends on section).
// ---------------------------------------------------------------------------
const ROOFING_SELF_WEIGHT: Record<RoofingMaterial, number> = {
  // kN/m² of roof plane, incl. underlay + battens allowance
  tagpap: 0.15, // felt on 22mm boards ~0.15
  staaltag: 0.10, // steel sheet + battens
  tegl: 0.55, // clay tiles ~0.5 + battens
  betontegl: 0.50, // concrete tiles
  fibercement: 0.20, // fibre-cement corrugated
};

/** Minimum sensible roof pitch (deg) for a roofing material. */
export const MIN_PITCH: Record<RoofingMaterial, number> = {
  tagpap: 3,
  staaltag: 5,
  tegl: 25,
  betontegl: 25,
  fibercement: 10,
};

export function roofingSelfWeight(m: RoofingMaterial): number {
  return ROOFING_SELF_WEIGHT[m];
}

// ---------------------------------------------------------------------------
// SNOW LOAD — EN 1991-1-3 §5.2 + DK NA.
//   s = μi · Ce · Ct · sk         [kN/m² on horizontal projection]
// DK NA: sk = 1.0 kN/m² (whole country). Ce = 1.0 (normal), Ct = 1.0.
// Monopitch (§5.3.2): μ1 = 0.8 for 0..30°, then linearly to 0 at 60°.
// Duopitch (§5.3.3) undrifted: same μ1 curve applied to both slopes.
// We take the (conservative) uniform undrifted case, which governs member
// design for symmetric shapes typical of sheds.
// ---------------------------------------------------------------------------
export function snowShapeCoefficient(pitchDeg: number): number {
  const a = Math.max(0, pitchDeg);
  if (a <= 30) return 0.8;
  if (a >= 60) return 0.0;
  // linear 0.8 -> 0 between 30 and 60
  return 0.8 * ((60 - a) / 30);
}

export function snowLoadOnPlan(sk: number, pitchDeg: number): number {
  const Ce = 1.0; // exposure — normal topography (DK NA default)
  const Ct = 1.0; // thermal
  const mu = snowShapeCoefficient(pitchDeg);
  return mu * Ce * Ct * sk;
}

// ---------------------------------------------------------------------------
// WIND LOAD — EN 1991-1-4 + DK NA (simplified, low-rise shed regime).
//
// Peak velocity pressure qp(z) via the DK-NA exposure factor ce(z).
// We use closed-form terrain-category parameters (z0, zmin) and the standard
// EC procedure:
//   vm(z)   = cr(z)·co·vb ,  cr = kr·ln(z/z0),  kr = 0.19·(z0/z0,II)^0.07
//   Iv(z)   = kI / (co·ln(z/z0))
//   qp(z)   = (1 + 7·Iv)·0.5·ρ·vm²
// with ρ = 1.25 kg/m³ (DK NA), co = 1.0 (orography), kI = 1.0.
// vb = cdir·cseason·vb,0 ; cdir = cseason = 1.0 (conservative).
// ---------------------------------------------------------------------------

interface TerrainParams {
  z0: number; // roughness length [m]
  zmin: number; // minimum height [m]
}

// EN 1991-1-4 Table 4.1 terrain categories.
const TERRAIN: Record<TerrainCategory, TerrainParams> = {
  "0": { z0: 0.003, zmin: 1 }, // sea / coastal
  I: { z0: 0.01, zmin: 1 },
  II: { z0: 0.05, zmin: 2 },
  III: { z0: 0.3, zmin: 5 },
  IV: { z0: 1.0, zmin: 10 },
};

const Z0_II = 0.05;
const RHO_AIR = 1.25; // kg/m³, DK NA
const K_I = 1.0; // turbulence factor

/** Peak velocity pressure qp(z) in kN/m². */
export function peakVelocityPressure(
  vb0: number,
  terrain: TerrainCategory,
  z: number,
): number {
  const { z0, zmin } = TERRAIN[terrain];
  const co = 1.0;
  const vb = vb0; // cdir·cseason = 1
  const zEff = Math.max(z, zmin);
  const kr = 0.19 * Math.pow(z0 / Z0_II, 0.07);
  const cr = kr * Math.log(zEff / z0);
  const vm = cr * co * vb;
  const Iv = K_I / (co * Math.log(zEff / z0));
  const qp_Pa = (1 + 7 * Iv) * 0.5 * RHO_AIR * vm * vm; // Pa
  return qp_Pa / 1000; // kN/m²
}

// ---------------------------------------------------------------------------
// Roof external pressure coefficients cpe — EN 1991-1-4 §7.2.3/7.2.4.
// For member (rather than cladding) design we use cpe,10 for the general zone.
// Duopitch, wind on the long face, angle θ=0:
//   windward slope cpe,10 ranges roughly -0.7..+0.7 with pitch;
//   we take an envelope: worst uplift and worst downward.
// These are simplified envelopes adequate for shed member dimensioning; the
// dominant vertical actions for the rafter are dead+snow, with wind uplift
// checked as an alternate (net upward) combination.
// ---------------------------------------------------------------------------
export function roofPressureCoefficients(pitchDeg: number): {
  cpeSuction: number;
  cpePressure: number;
} {
  // Interpolated envelope of cpe,10 (windward, zone G/H) for duopitch.
  // Uplift (suction) is strongest at low pitch, downward pressure grows w/ pitch.
  const a = Math.max(0, Math.min(60, pitchDeg));
  // suction: -0.9 at 5°, easing to -0.2 at 45°
  const cpeSuction = -0.9 + (0.7 * (a - 5)) / 40;
  // downward: 0.0 at <=15°, +0.7 at 45°
  const cpePressure = a <= 15 ? 0.0 : (0.7 * (a - 15)) / 30;
  return {
    cpeSuction: Math.min(-0.2, cpeSuction),
    cpePressure: Math.max(0, cpePressure),
  };
}

/** Internal pressure coefficient cpi envelope (±0.3 for shed with dominant openings unknown). */
const CPI = 0.3;

// ---------------------------------------------------------------------------
// Assemble all characteristic loads for the given input.
// ---------------------------------------------------------------------------
export function computeLoads(input: CalcInput): LoadResult {
  const { geometry, site, material } = input;

  // Reference height ≈ ridge height for a shed = wall + rise.
  const rise =
    geometry.roofType === "saddle"
      ? (geometry.width / 2) * Math.tan(deg2rad(geometry.roofPitch))
      : geometry.width * Math.tan(deg2rad(geometry.roofPitch));
  const refHeight = geometry.wallHeight + rise;

  const qp = peakVelocityPressure(
    site.basicWindVelocity,
    site.terrain,
    refHeight,
  );

  const deadRoof = roofingSelfWeight(material.roofing);
  const snow = snowLoadOnPlan(site.groundSnowLoad, geometry.roofPitch);
  const mu = snowShapeCoefficient(geometry.roofPitch);

  const { cpeSuction, cpePressure } = roofPressureCoefficients(
    geometry.roofPitch,
  );
  // Net cp = cpe - cpi (worst-case combinations)
  const windRoofSuction = qp * (cpeSuction - CPI); // most negative (uplift)
  const windRoofPressure = qp * (cpePressure + CPI); // most positive (down)

  return {
    deadRoof,
    snow,
    windRoofSuction,
    windRoofPressure,
    peakVelocityPressure: qp,
    snowShapeCoeff: mu,
  };
}
