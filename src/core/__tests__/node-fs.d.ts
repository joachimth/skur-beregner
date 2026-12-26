// The one Node function the tests use, so the app needs no Node types.
declare module "node:fs" {
  export function readFileSync(path: URL): Uint8Array;
}
