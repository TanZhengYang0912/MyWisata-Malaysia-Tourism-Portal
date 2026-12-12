#!/usr/bin/env node
// Copies MapLibre's module worker into public/maplibre as .js files. Hostinger's
// CDN serves .mjs as text/plain, which browsers refuse to run as a module (the
// site sends nosniff), so the map tiles never draw there. .js is served as
// JavaScript everywhere, so the files are renamed and the worker's import of
// the shared module is pointed at the renamed file.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const mapLibrePackage = require.resolve("maplibre-gl/package.json");
const sourceDirectory = path.join(path.dirname(mapLibrePackage), "dist");
const outputDirectory = path.join(process.cwd(), "public", "maplibre");

mkdirSync(outputDirectory, { recursive: true });
copyFileSync(path.join(sourceDirectory, "maplibre-gl-shared.mjs"), path.join(outputDirectory, "maplibre-gl-shared.js"));
const worker = readFileSync(path.join(sourceDirectory, "maplibre-gl-worker.mjs"), "utf8");
const rewritten = worker.replace(/(["'])\.\/maplibre-gl-shared\.mjs\1/g, "$1./maplibre-gl-shared.js$1");
if (rewritten === worker) throw new Error("MapLibre worker no longer imports ./maplibre-gl-shared.mjs; update scripts/copy-maplibre-worker.mjs");
writeFileSync(path.join(outputDirectory, "maplibre-gl-worker.js"), rewritten);
for (const old of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) rmSync(path.join(outputDirectory, old), { force: true });

console.log("Copied the installed MapLibre worker and shared module into public/maplibre.");
