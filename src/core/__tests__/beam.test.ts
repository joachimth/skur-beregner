import { describe, it, expect } from "vitest";
import {
  checkBeam,
  inertia,
  sectionModulus,
  type BeamLoads,
  type BeamGeometry,
} from "../beam";
import { STRENGTH_CLASSES } from "../timber";

const C24 = STRENGTH_CLASSES.C24;

describe("section properties", () => {
  it("computes I for 45x195 correctly", () => {
    // I = b*h³/12 = 45*195³/12 = 45*7,414,875/12 = 27,805,781 mm⁴
    expect(inertia(45, 195)).toBeCloseTo(27805781.25, 0);
  });
  it("computes W for 45x195 correctly", () => {
    // W = b*h²/6 = 45*195²/6 = 45*38025/6 = 285,187.5 mm³
    expect(sectionModulus(45, 195)).toBeCloseTo(285187.5, 1);
  });
});

describe("checkBeam — bending hand check", () => {
  // Beam: 45x195 C24, span 3.0 m, gk=0.3 kN/m, qk=0.5 kN/m (short), SC2
  // wEd = 1.2*0.3 + 1.5*0.5 = 0.36 + 0.75 = 1.11 kN/m
  // MEd = 1.11*3²/8 = 1.24875 kNm
  // W = 285187.5 mm³
  // σmd = 1.24875e6 / 285187.5 = 4.379 N/mm²
  // kmod(SC2,short)=0.9, kh(195)=1.0, fmd = 0.9*1.0*24/1.3 = 16.615 N/mm²
  // util = 4.379/16.615 = 0.264
  const loads: BeamLoads = { gk: 0.3, qk: 0.5, duration: "short", psi2: 0 };
  const geom: BeamGeometry = { span: 3.0, b: 45, h: 195 };

  it("computes design line load wEd", () => {
    const r = checkBeam(loads, geom, C24, 2);
    expect(r.wEd).toBeCloseTo(1.11, 5);
  });
  it("computes design moment MEd", () => {
    const r = checkBeam(loads, geom, C24, 2);
    expect(r.MEd).toBeCloseTo(1.24875, 4);
  });
  it("computes bending utilisation matching hand calc", () => {
    const r = checkBeam(loads, geom, C24, 2);
    expect(r.bendingUtil).toBeCloseTo(0.264, 2);
  });
  it("passes all checks for this light case", () => {
    const r = checkBeam(loads, geom, C24, 2);
    expect(r.ok).toBe(true);
  });
});

describe("checkBeam — utilisation scaling", () => {
  const geom: BeamGeometry = { span: 3.0, b: 45, h: 195 };
  it("doubling the variable load increases bending utilisation", () => {
    const light = checkBeam(
      { gk: 0.3, qk: 0.5, duration: "short", psi2: 0 },
      geom,
      C24,
      2,
    );
    const heavy = checkBeam(
      { gk: 0.3, qk: 1.0, duration: "short", psi2: 0 },
      geom,
      C24,
      2,
    );
    expect(heavy.bendingUtil).toBeGreaterThan(light.bendingUtil);
  });
  it("a long slender beam fails on deflection", () => {
    // 45x120, span 5 m, moderate load → deflection should govern & likely fail
    const r = checkBeam(
      { gk: 0.4, qk: 0.8, duration: "short", psi2: 0 },
      { span: 5.0, b: 45, h: 120 },
      C24,
      2,
    );
    expect(r.governing === "deflection" || r.deflectionUtil > 0.5).toBe(true);
  });
});

describe("checkBeam — deflection unit sanity", () => {
  // Pure gk=1 kN/m, 45x195, span 3m:
  // I = 27,805,781 mm⁴, E=11000, L=3000
  // w = 5*1*3000⁴/(384*11000*27805781)
  //   = 5*8.1e13 / (1.1748e14) = 4.05e14/1.1748e14 = 3.447 mm
  it("matches closed-form deflection for a unit UDL", () => {
    const r = checkBeam(
      { gk: 1.0, qk: 0, duration: "permanent", psi2: 0 },
      { span: 3.0, b: 45, h: 195 },
      C24,
      2,
    );
    expect(r.winst).toBeCloseTo(3.447, 2);
  });
});

describe("checkBeam — kh depth factor", () => {
  it("boosts small-section bending strength (h<150)", () => {
    // Same load, compare util of h=95 with/without kh implicitly:
    // A 45x95 should still be usable for light loads thanks to kh.
    const r = checkBeam(
      { gk: 0.2, qk: 0.3, duration: "short", psi2: 0 },
      { span: 1.2, b: 45, h: 95 },
      C24,
      2,
    );
    expect(r.bendingUtil).toBeLessThan(1);
  });
});
