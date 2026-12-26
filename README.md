# Damp Proof

**Told it’s just condensation? Find out if the readings point to the air or the wall.**

[Open the live demo](https://shahaman098.github.io/damp-proof/) · Built for GenHacks 2026, Healthcare & Environmental track

![The result for the cold wall example: the room is no damper than a typical home, but would still need about 36% less moisture. A warmer wall does it with no cut.](docs/result.png)

A private, static screening aid for UK renters with a hygrometer and, optionally, an infrared thermometer. Compare room moisture with wall temperature and outdoor weather, explore a counterfactual, and prepare an editable evidence sheet. The results point to patterns; they never assign legal blame.

## Run

From this directory:

```sh
python3 -m http.server 8000
```

Visit `http://localhost:8000`. Opening `index.html` directly with `file://` cannot load ES modules and JSON reliably. There is no build, dependency installation, API key, account or backend. All assets use relative paths, including when hosted under a GitHub Pages sub-path.

## Test

Use a modern Node.js version with its built-in test runner (Node 20 or newer):

```sh
node --test
```

The tests cover published physics reference values, all five findings, missing readings, zero/saturated humidity, close indoor/outdoor temperatures, counterfactuals, CSV validation, UK daylight saving and UTC matching, request routing, API failures, the bundled examples, temperature-dependent humidity classes, monthly-mean caveats and the exact moisture cut (including an independent brute-force comparison). Tests use injected API responses and do not need the internet. Real bundled data are checked separately for completeness and provenance.

## Use

1. Try **Cold wall** or **Steamy room** for a result in one click. Indoor and wall readings are clearly labelled as invented. Matching outdoor weather is real downloaded model data.
2. Add at least three room readings, or paste/upload CSV. Optional wall temperature and paired outdoor temperature/RH columns are supported. Bad imports show row errors and leave the existing table untouched.
3. If needed, enter an outward code such as SO22 and find outdoor weather. Only missing outdoor values are filled. Errors never produce invented weather. Edit individual rows to enter outdoor values yourself.
4. Check the finding, supporting and conflicting readings, and unknowns. Without a wall temperature, the app cannot judge the wall.
5. Read **Moisture you would have to cut**, alongside the number still at or above 80% after warming the wall to 0.75 with no moisture cut. Then use the slider and warmer-wall checkbox. Examples scroll to the result and collapse the reading-entry form.
6. Edit the evidence letter and room notes, then print, copy or save. Printed sheets show up to 12 readings to fit one page and explicitly disclose truncation. Full text exports/copy and CSV contain every reading. Print at A4, 100% scale, with browser headers/footers off. Custom browser settings can change pagination.

The table, chart alternative and copied text provide exact values. SVG lines connect snapshots, not continuous measurements. Browser controls and labels support keyboard use; reduced motion is respected. On phone screens, data rows become labelled groups of values so neither tables nor the page need sideways scrolling.

## Method and limits

Read `method.html` for the formulas, exact decision rules, privacy, source links and assumptions. `SOURCES.md` maps claims to evidence. All cut-offs and operational limits live in `src/thresholds.js` with source comments or explicit judgement labels.

Magnus gives vapour pressure and dew point; the ideal-gas relation gives absolute humidity. Moisture excess is indoor minus outdoor vapour pressure, with the density difference also reported. Surface RH assumes indoor vapour pressure reaches the wall. Temperature factor is used only when indoors is at least 5°C warmer than outdoors.

ISO 13788:2012 section 5.3 uses 80% surface RH as a **monthly mean** criterion. One hour above 80% is not evidence of mould growth. The page and letter report the share at or above 80%, the arithmetic sample average, and a warning when the wall readings span less than about a month (30 days). Sparse records are not a time-weighted monthly mean, even over a longer period. The 0.75 factor is a dwelling design criterion (BRE IP 1/06, cited by a BRE-authored report), not a guarantee at any humidity.

Humidity-class bounds now depend on outdoor temperature: the older class 3 upper bound is 810 Pa and class 4 upper bound 1080 Pa at 0°C or below, both falling linearly to zero at 20°C. “Typical home” is our interpretation of readings at or below class 3’s upper bound, not a population average; “high” means above class 4’s bound. The edition matters: 2012 may place normally occupied and ventilated dwellings in class 2. Applying these classes hourly is a screening approximation. From 18°C outdoors our conservative guard omits the class comparison; the measured-physics slider still works. Sample count, recurrence, the 30-day warning and the 5°C factor gap are also our choices.

`minimumMoistureCut` solves the exact pressure inequality for every complete reading. It returns 0% when no cut is needed, a percentage up to 100%, “No cut is enough” if zero added moisture still fails, or an unavailable result if nothing can be modelled. Partial coverage is explicit. Equality at 80% does not pass: the function reports the algebraic crossing and the smallest representable JavaScript percentage that gets strictly below it in the slider calculation. The UI marks its one-decimal headline as approximate. This does not prescribe a practical ventilation rate.

The invented Cold wall uses 20°C / 60% room RH and wall factor about 0.50. Surface RH is about 84–88%, with moisture excess below the typical-home bound in every reading. All six readings fall below 80% at zero added moisture; a 0.75 wall also does so with no moisture cut. The downloaded outdoor data and physical formulas have not been tuned to produce an outcome.

This is a screening aid, not a survey. Spot readings do not establish duration, rule out leaks, measure wall construction, diagnose illness or assign legal responsibility. A below-threshold result does not make visible mould safe. The counterfactual holds temperatures and outdoor conditions fixed; it cannot prescribe ventilation or predict building work. Sensor accuracy and wall emissivity can matter substantially.

## Housing context and related tools

The English Housing Survey reports that 5% or 1.4 million dwellings in England had damp in 2024. The page quotes GOV.UK’s statement that blaming damp and mould on “lifestyle choices” is unreasonable. Source links are on the page and in `SOURCES.md`.

Awaab’s Law covers social housing in England from 27 October 2025. As at 26 December 2026, private renters are not yet covered; the extension consultation is open until 31 December 2026 following a deadline extension. The letter makes this distinction explicit.

The nearest related tool reviewed is [Humix Technical’s dew-point and surface-condensation calculator](https://humixtechnical.com/en/technical-resources/tools/dew-point/). That page has surface RH and fRsi, but no outdoor-humidity input or ventilation what-if. We do not claim to be first or unique.

## Weather and provenance

`api.postcodes.io/outcodes/{code}` supplies approximate coordinates. Open-Meteo supplies hourly temperature and RH, requested in UTC. Readings are matched to the containing UTC hour. Dates from the last five UTC days use the forecast endpoint with `start_date` / `end_date`; older dates use the archive endpoint. A period crossing the boundary generates two requests. Missing hours remain missing.

`data/weather-so22-2026-12-01.json` is the unmodified Open-Meteo response downloaded for SO22, 1–7 December 2026 (168 hours). The adjacent `.provenance.json` records its actual retrieval time, query URL, location lookup and licence. `data/examples.json` contains the invented room/wall readings. The data are local; examples work while external API access is disabled. A local/web server is still required. No service worker or first-load offline support is claimed.

Weather data: [Open-Meteo](https://open-meteo.com/), [CC BY 4.0](https://open-meteo.com/en/terms). Historical data are model/reanalysis estimates, with default model selection, not observations at the property. Postcode lookup: [Postcodes.io](https://postcodes.io/).

## Privacy and security

Readings and letter contents stay in browser memory and are lost on reload. Export before closing. There is no analytics, persistence or application upload. Optional weather calls send outward code, coordinates and dates to the two services, which also receive normal network metadata. The host sees normal page requests. The CSP restricts scripts/styles to local assets and connections to local files, Postcodes.io and Open-Meteo’s two endpoints. No user-controlled content is inserted as HTML. CSV imports are size/row bounded and numeric values are strictly validated.

## Files

- `index.html`, `styles.css`, `src/app.js`: interface and evidence sheet.
- `src/physics.js`, `src/diagnose.js`, `src/thresholds.js`: pure calculations and rules.
- `src/csv.js`, `src/time.js`, `src/weather.js`: validation and data matching.
- `src/chart.js`: accessible inline SVG and gap handling.
- `data/`: raw weather, provenance, invented examples and CSV template.
- `tests/`: dependency-free Node tests.
- `method.html`, `SOURCES.md`: public explanation and source register.

AI coding tools helped build this product. The method has not been independently validated by a building physicist or clinician.

## Verification evidence

Current unit-test output, browser checks and screenshots at 1280×800 and 360×800, PDF exports and verification notes live in `../evidence/`, outside the served product. `../evidence/previous-version/` holds the previous output, brief and verification report for reference. It is not evidence for the corrected version. The browser check script uses the locally available Playwright installation; the product itself has no dependencies.

## Licence

Software: MIT, copyright 2026 shahaman098. Downloaded weather data retain their separate CC BY 4.0 licence and attribution.
