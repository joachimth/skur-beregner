// ============================================================================
// Skur-beregner — Core type definitions
// Eurocode 5 (EN 1995-1-1) + Danish National Annex (DK NA)
// ============================================================================

/** Roof geometry type supported by the calculator. */
export type RoofType = "saddle" | "mono" | "hip" | "flat";
// sadeltag | pulttag | valmtag | fladt tag

/** True for roof types with a central ridge and two main slopes (saddle + hip). */
export function isDuopitch(t: RoofType): boolean {
  return t === "saddle" || t === "hip";
}
/** True for single-plane roofs (mono + flat). */
export function isMonoplane(t: RoofType): boolean {
  return t === "mono" || t === "flat";
}

/** Danish terrain category per EN 1991-1-4 DK NA (simplified to the practical set). */
export type TerrainCategory = "0" | "I" | "II" | "III" | "IV";

/** Roofing material — drives self-weight and minimum usable pitch. */
export type RoofingMaterial =
  | "tagpap" // roofing felt on boards
  | "staaltag" // steel/trapezoidal sheet
  | "tegl" // clay tiles
  | "betontegl" // concrete tiles
  | "fibercement"; // fibre-cement corrugated sheet

/** Timber strength class. C24 is the default DK construction timber. */
export type StrengthClass = "C18" | "C24" | "C30";

/** Service class per EN 1995-1-1 §2.3.1.3. Sheds are typically SC2 (covered, unheated). */
export type ServiceClass = 1 | 2 | 3;

/** Load-duration class for the governing action. */
export type LoadDuration = "permanent" | "long" | "medium" | "short" | "instant";

/** User-facing geometry input, all lengths in metres. */
export interface ShedGeometry {
  roofType: RoofType;
  /** Outer width (gable-to-gable span direction), m. */
  width: number;
  /** Outer length (eave direction), m. */
  length: number;
  /** Wall height at the eave (lower side for mono), m. */
  wallHeight: number;
  /** Roof pitch in degrees. */
  roofPitch: number;
  /** Centre-to-centre spacing of rafters, m. */
  rafterSpacing: number;
  /** Centre-to-centre spacing of posts along a wall, m. */
  postSpacing: number;
}

/** Environmental / site inputs. */
export interface SiteConditions {
  terrain: TerrainCategory;
  /** Basic wind velocity vb,0 [m/s]. DK: 24 (most), 27 (parts of N-Jylland/Bornholm). */
  basicWindVelocity: number;
  /** Characteristic ground snow load sk [kN/m²]. DK NA: 1.0. */
  groundSnowLoad: number;
  serviceClass: ServiceClass;
}

/** Material selections. */
export interface MaterialChoice {
  roofing: RoofingMaterial;
  strengthClass: StrengthClass;
}

/** Full input bundle. */
export interface CalcInput {
  geometry: ShedGeometry;
  site: SiteConditions;
  material: MaterialChoice;
}

/** A single characteristic load, kN/m² measured on plan (horizontal projection). */
export interface LoadResult {
  /** Permanent self-weight of roof build-up (roofing + battens + rafters), kN/m² of roof plane. */
  deadRoof: number;
  /** Characteristic snow load on plan projection, kN/m². */
  snow: number;
  /** Characteristic wind pressure (net, governing zone) on roof, kN/m² (suction negative). */
  windRoofSuction: number;
  windRoofPressure: number;
  /** Peak velocity pressure qp(z) [kN/m²]. */
  peakVelocityPressure: number;
  /** Snow shape coefficient μ used. */
  snowShapeCoeff: number;
}

/** Result of dimensioning one linear timber member. */
export interface MemberResult {
  name: string; // e.g. "Spær"
  /** Chosen section width b [mm]. */
  width: number;
  /** Chosen section height h [mm]. */
  height: number;
  /** Effective design span [m]. */
  span: number;
  /** Governing design bending utilisation (0..1). */
  bendingUtil: number;
  /** Governing shear utilisation (0..1). */
  shearUtil: number;
  /** Deflection utilisation against the applicable limit (0..1). */
  deflectionUtil: number;
  /**
   * Bending and force along the member together (0..1), EN 1995-1-1 §6.2.3-6.2.4
   * and §6.3.2. Only for members that carry both: posts and hip rafters.
   */
  combinedUtil?: number;
  /** Largest compression along the member [kN], design. */
  NEd?: number;
  /** Governing check name. */
  governing: "bending" | "shear" | "deflection" | "combined";
  /** Design moment MEd [kNm]. */
  MEd: number;
  /** Line load on the member wEd [kN/m] (design, ULS). */
  wEd: number;
  /** Whether the chosen section passes all checks. */
  ok: boolean;
}

/** Tie beam (bindbjælke) that holds the rafter feet together on ridged roofs. */
export interface ThrustResult {
  /** Chosen tie section b × h [mm]. */
  width: number;
  height: number;
  /** Tie length = shed width [m]. */
  length: number;
  /** Outward thrust per rafter pair, characteristic / design [kN]. */
  thrustChar: number;
  thrustDesign: number;
  /** Compression in the tie when wind lifts the roof, design [kN]. */
  compressionDesign: number;
  /** Highest utilisation of the tie (0..1 when it passes). */
  utilisation: number;
  /** 3.1×90 mm nails needed in each rafter/tie joint. */
  nailsPerJoint: number;
  ok: boolean;
  notes: string[];
}

/** Full calculation output. */
export interface CalcResult {
  loads: LoadResult;
  members: {
    rafter: MemberResult; // spær
    batten: MemberResult; // lægte / taglægte
    post: MemberResult; // stolpe
    wallPlate: MemberResult; // rem
    /** Gratspær — only on hip roofs. */
    hipRafter?: MemberResult;
  };
  /** Rafter thrust and tie beam — null for roofs without a ridge. */
  thrust: ThrustResult | null;
  /** Human-readable notes and DK-NA assumptions applied. */
  notes: string[];
  /** True if every member (and the tie beam, if any) passes. */
  allOk: boolean;
}
