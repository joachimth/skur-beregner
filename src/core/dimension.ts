// ============================================================================
// Member dimensioning — turns loads into recommended timber sections.
// Auto-selects the lightest standard section that passes all EN 1995-1-1
// checks for each structural member of the shed.
// ============================================================================

import { checkBeam, type BeamLoads } from "./beam";
import { deriveFrame } from "./geometry";
import { computeLoads } from "./loads";
import { dimensionHipRafter } from "./hiprafter";
import { dimensionPost } from "./post";
import { dimensionRafterThrust } from "./rafterthrust";
import {
  BATTEN_SECTIONS,
  STD_HEIGHTS,
  STD_WIDTHS,
  STRENGTH_CLASSES,
  selfWeightPerMetre,
} from "./timber";
import type { CalcInput, CalcResult, MemberResult } from "./types";
import { isDuopitch } from "./types";

const deg2rad = (d: number) => (d * Math.PI) / 180;

// ψ2 for snow (DK NA, altitude < 1000 m) = 0.
const PSI2_SNOW = 0.0;

/**
 * Auto-size a beam: search standard sections (ascending area) and return the
 * first that passes. Falls back to the largest section (flagged not-ok) if none
 * pass, so the UI can still show the closest attempt.
 */
function autoSize(
  loadsFor: (b: number, h: number) => BeamLoads,
  span: number,
  props: (typeof STRENGTH_CLASSES)["C24"],
  sc: 1 | 2 | 3,
  name: string,
  candidates: Array<[number, number]>,
): MemberResult {
  const p = props;
  let best: MemberResult | null = null;

  for (const [b, h] of candidates) {
    const loads = loadsFor(b, h);
    const chk = checkBeam(loads, { span, b, h }, p, sc);
    const result: MemberResult = {
      name,
      width: b,
      height: h,
      span,
      bendingUtil: chk.bendingUtil,
      shearUtil: chk.shearUtil,
      deflectionUtil: chk.deflectionUtil,
      governing: chk.governing,
      MEd: chk.MEd,
      wEd: chk.wEd,
      ok: chk.ok,
    };
    if (chk.ok) return result;
    // keep the largest-area attempt as fallback
    if (!best || b * h > best.width * best.height) best = result;
  }
  return best!;
}

/** All standard rectangular sections sorted by cross-sectional area, ascending. */
function sortedSections(): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const b of STD_WIDTHS) for (const h of STD_HEIGHTS) out.push([b, h]);
  out.sort((x, y) => x[0] * x[1] - y[0] * y[1]);
  return out;
}

export function dimensionShed(input: CalcInput): CalcResult {
  const { geometry, site, material } = input;
  const props = STRENGTH_CLASSES[material.strengthClass];
  const sc = site.serviceClass;
  const loads = computeLoads(input);
  const notes: string[] = [];

  const pitch = geometry.roofPitch;
  const cosP = Math.cos(deg2rad(pitch));
  const sections = sortedSections();

  // ---- Geometry helpers ----
  // Rafter span along the slope (duopitch: half-width / cos; monoplane: width / cos)
  const horizRun = isDuopitch(geometry.roofType)
    ? geometry.width / 2
    : geometry.width;
  const rafterSpan = horizRun / cosP; // m along slope
  // The distances they really stand at, not the ones asked for.
  const { rafterSpacing, postSpacing } = deriveFrame(geometry);

  // =====================================================================
  // 1) RAFTER (spær) — carries roof dead + snow over its slope span.
  //    Tributary width = rafter spacing. Loads act per m² of roof plane.
  //    Convert plan snow (kN/m² on plan) to load along slope tributary.
  // =====================================================================
  const rafter = autoSize(
    (b, h) => {
      const selfW = selfWeightPerMetre(b, h, props.rho_mean); // kN/m
      // dead: roofing (per roof plane) × tributary width  + rafter self-wt
      const gk = loads.deadRoof * rafterSpacing + selfW; // kN/m along slope
      // snow given on plan; line load on slope = s_plan × spacing (already on plan),
      // acting vertically — for a slope beam the component along the member's
      // strong axis is s_plan×spacing×cos... but span is along slope, so the
      // vertical UDL over slope length integrates to s_plan×spacing×horizRun.
      // Equivalent UDL along slope = s_plan × spacing × cos(pitch).
      const qk = loads.snow * rafterSpacing * cosP; // kN/m along slope
      return { gk, qk, duration: "short", psi2: PSI2_SNOW };
    },
    rafterSpan,
    props,
    sc,
    "Spær",
    sections,
  );

  // =====================================================================
  // 2) BATTEN / TAGLÆGTE (lægte) — spans between rafters (span = rafterSpacing).
  //    Carries roofing dead + snow over tributary = its own spacing.
  //    Batten spacing assumed 0.35 m (tile gauge) — conservative for felt/steel.
  // =====================================================================
  const battenSpacing = 0.35; // m
  const batten = autoSize(
    (b, h) => {
      const selfW = selfWeightPerMetre(b, h, props.rho_mean);
      const gk = loads.deadRoof * battenSpacing + selfW;
      const qk = loads.snow * battenSpacing * cosP;
      return { gk, qk, duration: "short", psi2: PSI2_SNOW };
    },
    rafterSpacing,
    props,
    sc,
    "Taglægte",
    BATTEN_SECTIONS,
  );

  // =====================================================================
  // 3) WALL PLATE / REM (rem) — spans between posts (span = postSpacing),
  //    carries the eave reaction from rafters over a length of postSpacing.
  //    The two long walls carry the whole roof between them, so each takes
  //    half the shed width — for ridged roofs too, since the ridge is only
  //    held up by the rafters leaning on each other (no ridge beam).
  // =====================================================================
  const roofPlanLoad_g = loads.deadRoof / cosP; // dead per m² of plan
  const roofPlanLoad_q = loads.snow; // snow already per m² plan
  // eave reaction per metre of wall = (plan load)×(width)/2  [kN/m of wall]
  const eaveLine_g = (roofPlanLoad_g * geometry.width) / 2;
  const eaveLine_q = (roofPlanLoad_q * geometry.width) / 2;
  const wallPlate = autoSize(
    (b, h) => {
      const selfW = selfWeightPerMetre(b, h, props.rho_mean);
      const gk = eaveLine_g + selfW;
      const qk = eaveLine_q;
      return { gk, qk, duration: "short", psi2: PSI2_SNOW };
    },
    postSpacing,
    props,
    sc,
    "Rem",
    sections,
  );

  // =====================================================================
  // 4) POST (stolpe) — wind across the wall together with the load from the roof.
  // =====================================================================
  const post = dimensionPost(input, loads, wallPlate, sections);

  // =====================================================================
  // 5) TIE BEAM (bindbjælke) — holds the rafter feet together on ridged roofs.
  // =====================================================================
  const thrust = dimensionRafterThrust(input, loads, rafter);

  // =====================================================================
  // 6) HIP RAFTER (gratspær) — carries the ends of the shorter rafters.
  // =====================================================================
  const hip = dimensionHipRafter(input, loads, rafter, sections);

  // ---- Notes / assumptions surfaced to the user ----
  notes.push(
    `Beregnet efter Eurocode 5 (EN 1995-1-1) med dansk nationalt anneks. Materiale: ${material.strengthClass}, anvendelsesklasse ${sc}.`,
  );
  notes.push(
    `Snelast: sk = ${site.groundSnowLoad.toFixed(1)} kN/m² (DK), formfaktor μ = ${loads.snowShapeCoeff.toFixed(2)} ved ${pitch}° taghældning.`,
  );
  notes.push(
    `Vind: vb,0 = ${site.basicWindVelocity} m/s, terrænkategori ${site.terrain}, spidshastighedstryk qp = ${loads.peakVelocityPressure.toFixed(2)} kN/m².`,
  );
  notes.push(
    `Egenlast tag (${material.roofing}): ${loads.deadRoof.toFixed(2)} kN/m² tagplan. Partialkoeff.: γG = 1,2 / γQ = 1,5.`,
  );
  const moved = [
    ["Spærene", rafterSpacing, geometry.rafterSpacing] as const,
    ["Stolperne", postSpacing, geometry.postSpacing] as const,
  ].filter(([, real, asked]) => Math.abs(real - asked) > 0.005);
  for (const [who, real, asked] of moved)
    notes.push(
      `${who} fordeles jævnt på længden og står derfor med ${real.toFixed(2)} m mellem sig, ikke ${asked.toFixed(2)} m. Der er regnet med ${real.toFixed(2)} m.`,
    );
  notes.push(
    "Stolperne er regnet for vind på væggen og last fra taget på samme tid. Det kræver, at beklædning eller løsholter holder dem sidelæns for mindst hver 1,2 m.",
  );
  if (hip) notes.push(...hip.notes);
  notes.push(
    "Dette er en kvalificeret fordimensionering til vejledning — ikke en stemplet statisk beregning. Få den kontrolleret af en rådgivende ingeniør før udførelse.",
  );

  const allOk =
    rafter.ok &&
    batten.ok &&
    post.ok &&
    wallPlate.ok &&
    (hip?.member.ok ?? true) &&
    (thrust?.ok ?? true);
  if (!allOk) {
    notes.push(
      "⚠️ Mindst ét element kunne ikke eftervises med standardtværsnit — overvej mindre spænd/afstand eller kraftigere dimension.",
    );
  }

  return {
    loads,
    members: { rafter, batten, post, wallPlate, ...(hip && { hipRafter: hip.member }) },
    thrust,
    notes,
    allOk,
  };
}
