import type { BraceType, BracingResult } from "../../core/bracing";
import type { FoundationResult, SoilType } from "../../core/foundation";
import type { CalcInput, CalcResult, LoadResult } from "../../core/types";
import type { Stage } from "./stage";

/** Everything the calculator knows about the shed on the form. */
export interface SimContext {
  input: CalcInput;
  result: CalcResult;
  loads: LoadResult;
  foundation: FoundationResult;
  bracing: BracingResult;
  soil: SoilType;
  braceType: BraceType;
  bracedBaysLong: number;
  bracedBaysGable: number;
}

export type Value = number | string | boolean;
export type Values = Record<string, Value>;

export type Control =
  | {
      kind: "slider";
      id: string;
      label: string;
      min: number;
      max: number;
      step: number;
      value: number;
      format: (v: number) => string;
    }
  | {
      kind: "choice";
      id: string;
      label: string;
      options: Array<[string, string]>;
      value: string;
    }
  | { kind: "toggle"; id: string; label: string; value: boolean };

export type Level = "ok" | "warn" | "bad" | "info";

export interface Readout {
  level: Level;
  /** One sentence that says what is going on. */
  status: string;
  cells: Array<{ value: string; label: string; level?: Level }>;
  /** Short key to the colours in the picture. */
  legend?: Array<{ color: string; label: string }>;
  /** Caption under the picture, such as how much movements are enlarged. */
  caption?: string;
  /** A drawing or chart below the picture. */
  figure?: HTMLElement;
}

export interface RunningSim {
  update: (ctx: SimContext, values: Values) => Readout;
  /** Called on each animation frame while the picture moves. Seconds. */
  frame?: (time: number, dt: number) => void;
}

export interface Simulation {
  id: string;
  group: "Vind, sne og jord" | "Skelet" | "Klima";
  title: string;
  /** What you can try. */
  intro: string;
  /** What is calculated and what is not. */
  notes: string[];
  controls: (ctx: SimContext) => Control[];
  /** Why this simulation has nothing to show for this shed, if so. */
  unavailable?: (ctx: SimContext) => string | null;
  start: (stage: Stage) => RunningSim | Promise<RunningSim>;
}

export const fmt = (v: number, digits = 1) => v.toFixed(digits);
export const pct = (v: number) => `${Math.round(v * 100)} %`;
export const levelOf = (use: number): Level =>
  use > 1 ? "bad" : use > 0.85 ? "warn" : "ok";

/** The same colours as the bars in the results panel. */
export const COLOR = {
  ok: "#3d7a4e",
  warn: "#b8860b",
  bad: "#b23b2e",
  info: "#5c554a",
  wood: "#c79a5b",
  snow: "#f7fafc",
  water: "#257de0",
} as const;
