# Skur-beregner

Web-baseret **statisk fordimensionering af skure** efter **Eurocode 5 (EN 1995-1-1)** med dansk nationalt anneks. Indtast skurets mål, tag og placering — få anbefalede tømmerdimensioner for spær, lægter, stolper og rem, samt målsatte tegninger og en roterbar 3D-model.

🔗 **Live:** https://joachimth.github.io/skur-beregner/

---

## Hvad den gør

- **Laster (karakteristiske):**
  - **Sne** efter EN 1991-1-3 + DK NA (sk = 1,0 kN/m², formfaktor μ efter taghældning).
  - **Vind** efter EN 1991-1-4 + DK NA (spidshastighedstryk qp via terrænkategori og referencehøjde, vb,0 24 m/s som standard).
  - **Egenlast** af valgt tagbeklædning + tømmerets egenvægt.
- **Dimensionering** af hvert bærende element med automatisk valg af letteste standardtværsnit der eftervises:
  - **Spær**, **gratspær** (valmtag), **taglægte**, **stolpe**, **rem** og **bindbjælke**.
  - Spær og stolper fordeles jævnt på længden, og alt regnes med den afstand, de faktisk får. En note fortæller det, når den ikke er den indtastede.
  - Stolper eftervises for vind og taglast på samme tid, også når vinden løfter. På pulttag og fladt tag regnes de med den høje sides højde.
  - Gratspær eftervises for bøjning og tryk på samme tid. Trækket i remmene ved hjørnerne vises, men hjørnesamlingen er ikke eftervist. Tallet er omtrentligt: på små valmtage med lav hældning giver 3D-modellen op til cirka 30 % mere.
  - Eftervisning af **bøjning**, **forskydning** (med kcr) og **nedbøjning** (inkl. krybning, kdef) efter EN 1995-1-1.
  - Partialkoefficienter γG = 1,2 / γQ = 1,5, γM = 1,3, kmod efter anvendelsesklasse og lastvarighed.
- **Punktfundamenter:** lodret last pr. stolpe → nødvendig kvadratisk fundamentsstørrelse mod jordens bæreevne (jordtype vælges), med dansk frostfri dybde (min. 0,9 m). Giver størrelse, dybde, jordtryk, betonmængde og antal.
- **Løft fra vind:** hjørne- og mellemfundamenter regnes hver for sig mod suget på taget og mod væltning (γ = 0,9 på egenvægt, 1,5 på vind). Giver også den kraft, stolpesko og bolte skal kunne trækkes op med.
- **Spærtryk:** på sadel- og valmtag skubber spærene remmene udad. Bindbjælker (én pr. spærfag) dimensioneres for trækket, for tryk når vinden løfter, og med antal søm i samlingen.
- **Vindafstivning:** vandret vindlast på gavl og langside (netto cp) → dimensionering af enten **trædiagonaler** (tryk med søjlevirkning, EN 1995) eller **vindkryds i stål** (trækstænger). Advarer og vejleder hvis ét felt ikke er nok.
- **Stykliste til indkøb:** antal og længder af hvert element rundet op til standard lagerlængder, tagareal + undertag, spildtillæg (10 % tømmer / 15 % tag) og samlet tømmervolumen.
- **Tegninger** (målsatte SVG): tværsnit, gavl, langside, tagplan og fundament+afstivning — alle med i print/PDF via `window.print()`.
- **3D-visning:** roterbar trækonstruktion (Three.js) med snapshot til print/PDF. Graceful fallback hvis WebGL mangler.
- **Simuleringer** af det skur, du har tastet ind (hentes først, når du ruller ned til dem):
  - **Vind, sne og jord:** Test vindløft, Test snelast, Test jordbund og Vis luftstrøm.
  - **Skelet:** Fjern bindbjælker og Prøv afstivning.
  - **Klima:** Følg solen, Test tagrende, Undgå kondens og Vejrscener.
- **Tagtyper:** sadeltag, pulttag, valmtag og fladt tag.

## ⚠️ Vigtigt

Resultatet er en **kvalificeret fordimensionering** til overslag og materialeindkøb — **ikke en stemplet statisk beregning**. Få den kontrolleret af en rådgivende ingeniør før udførelse. Beregningerne bruger analytiske pladetilnærmelser og forenklede lastenvelopper egnet til småbygninger.

### Det regner simuleringerne ikke med

- **Bolte, søm og beslag** er kun regnet som fjedre med en typisk stivhed. Om de holder, er ikke eftervist.
- **Vis luftstrøm** er regnet på forhånd for standardskuret (4 × 6 m, sadeltag, 20°) og følger ikke dine mål.
- **Test tagrende** bruger formlerne fra EN 12056-3. Den regnmængde, DS 432 kræver, er ikke med.
- **Undgå kondens** bruger vejret i 2019 ved 56° N, 10,5° Ø fra [NASA POWER](https://power.larc.nasa.gov/).

## Teknisk

| | |
|---|---|
| Stack | Vite + TypeScript, Three.js |
| Tests | Vitest (145 tests — laster, bjælker, dimensionering, stolper, gratspær, afstande, råd, geometri, fundamenter, spærtryk, afstivning, stykliste, tegninger, simuleringer) |
| Deploy | GitHub Actions → GitHub Pages (workflow-build, kun fra `main`) |

### Udvikling

```bash
bun install
bun run dev        # udviklingsserver
bun run test       # kør tests
bun run typecheck  # TypeScript-check
bun run build      # produktions-build (tsc + vite)
```

### Beregningskernen

Al ingeniørlogik ligger i `src/core/` og er ren, testbar TypeScript uden UI-afhængigheder:

- `loads.ts` — sne, vind, egenlast (EN 1991-1-3/1-4 + DK NA)
- `timber.ts` — materialeegenskaber (EN 338, C18/C24/C30), kmod, kdef, kh
- `beam.ts` — bjælke-eftervisning (bøjning, forskydning m. kcr, nedbøjning m. krybning)
- `dimension.ts` — auto-dimensionering af spær, lægter, stolper, rem
- `foundation.ts` — punktfundamenter (jordtryk, løft fra vind, frostdybde, betonvolumen)
- `post.ts` — stolper (bøjning og normalkraft, søjlevirkning)
- `hiprafter.ts` — gratspær i valmtag
- `advice.ts` — råd om, hvad der skal ændres, når skuret ikke holder
- `rafterthrust.ts` — spærtryk, bindbjælke og sømsamling
- `bracing.ts` — vindafstivning (trædiagonaler / stål-vindkryds, cp-netto)
- `billofmaterials.ts` — stykliste med standardlængder, spildtillæg, CSV-eksport
- `geometry.ts` — geometri (sadel-, pult-, valm- og fladt tag)
- `drawings.ts` — målsatte SVG-tegninger (tværsnit, gavl, langside, tagplan, fundament)
- `sim/` — simuleringerne: `frame3d.ts` (3D-rammeløser), `shedframe.ts` og `skeleton.ts` (skelettet), `windlift.ts`, `soil.ts`, `solar.ts`, `gutter.ts`, `condensation.ts` og `airflow.ts`. Visningen ligger i `src/ui/sim/`, færdige data i `src/data/`
- `types.ts` — fælles typer og hjælpefunktioner (RoofType, isDuopitch, isMonoplane)

Testet med Vitest — **145 tests** dækker laster, bjælker, dimensionering, stolper, gratspær, afstande, råd, geometri, fundamenter, spærtryk, afstivning, stykliste, tegninger og simuleringer.

## Licens

MIT
