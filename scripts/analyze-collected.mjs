#!/usr/bin/env node
//
// analyze-collected.mjs
//
// Analitza un dataset capturat per collect-snapshots.mjs i compara cada
// predicció GTFS amb la realitat observada.
//
// Ús:
//   node scripts/analyze-collected.mjs <tag>
//   # ex: node scripts/analyze-collected.mjs 20260518-1238
//
// Per defecte agafa la sessió més recent.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const TZ = "Europe/Madrid";

function fmtTime(ms) {
  return new Intl.DateTimeFormat("ca-ES", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

function findLatestTag() {
  const files = readdirSync("/tmp").filter((f) => f.match(/^fgc-\d{8}-\d{4}-meta\.json$/));
  if (files.length === 0) throw new Error("No collected sessions found");
  files.sort();
  return files[files.length - 1].replace(/^fgc-/, "").replace(/-meta\.json$/, "");
}

const tag = process.argv[2] || findLatestTag();
const META_FILE = `/tmp/fgc-${tag}-meta.json`;
const PRED_FILE = `/tmp/fgc-${tag}-predictions.json`;
const SNAP_FILE = `/tmp/fgc-${tag}-snapshots.jsonl`;

const meta = JSON.parse(readFileSync(META_FILE, "utf8"));
const predictions = JSON.parse(readFileSync(PRED_FILE, "utf8"));
const snapshots = readFileSync(SNAP_FILE, "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l));

console.log(`Tag: ${tag}`);
console.log(`Start: ${meta.startIso}`);
console.log(`Snapshots: ${snapshots.length}`);
console.log(`Predictions: ${predictions.length}`);
console.log(`Span: ${snapshots.length > 0 ? ((snapshots[snapshots.length-1].t - snapshots[0].t)/60000).toFixed(0) : 0} min observed\n`);

// Build per-ut timelines de l'observació
const utTimelines = new Map();
for (const snap of snapshots) {
  for (const tr of snap.trains) {
    if (!utTimelines.has(tr.ut)) utTimelines.set(tr.ut, []);
    const tl = utTimelines.get(tr.ut);
    const sig = `${tr.lin}|${tr.desti}|${tr.estacionat_a}|${tr.nc}`;
    const last = tl[tl.length - 1];
    if (!last || last.sig !== sig) {
      tl.push({ t: snap.t, sig, ...tr });
    }
  }
}

// Anàlisi per predicció
let ok = { inboundObs: 0, inboundNc: 0, outboundObs: 0, outboundNc: 0, utOverlap: 0, ncOverlap: 0 };

for (const p of predictions) {
  const prTime = new Date(p.prAtIso).getTime();
  const depTime = new Date(p.depAtIso).getTime();

  // Cerca observacions:
  //   inbound: lin == p.inRoute && estacionat_a == "PR" && desti == "PC", dins ±4 min de prTime
  //   outbound: lin == p.depRoute && estacionat_a == "PC" && desti != "PC", dins ±4 min de depTime
  const inObs = [];
  const outObs = [];
  for (const snap of snapshots) {
    for (const tr of snap.trains) {
      const dtIn = (snap.t - prTime) / 60_000;
      if (Math.abs(dtIn) <= 4 && tr.lin === p.inRoute && tr.estacionat_a === "PR" && tr.desti === "PC") {
        inObs.push({ ...tr, t: snap.t, dt: dtIn });
      }
      const dtOut = (snap.t - depTime) / 60_000;
      if (
        Math.abs(dtOut) <= 4 &&
        tr.lin === p.depRoute &&
        tr.estacionat_a === "PC" &&
        tr.desti !== "PC"
      ) {
        outObs.push({ ...tr, t: snap.t, dt: dtOut });
      }
    }
  }

  const inNcMatch = inObs.find((o) => o.nc === p.inNc);
  const outNcMatch = outObs.find((o) => o.nc === p.depNc);
  const inUts = [...new Set(inObs.map((o) => o.ut))];
  const outUts = [...new Set(outObs.map((o) => o.ut))];
  const utOverlap = inUts.filter((u) => outUts.includes(u));
  const ncOverlap = inNcMatch && outNcMatch && inNcMatch.ut === outNcMatch.ut;

  if (inObs.length > 0) ok.inboundObs++;
  if (inNcMatch) ok.inboundNc++;
  if (outObs.length > 0) ok.outboundObs++;
  if (outNcMatch) ok.outboundNc++;
  if (utOverlap.length > 0) ok.utOverlap++;
  if (ncOverlap) ok.ncOverlap++;

  const inDelay =
    inObs.length > 0
      ? inObs.reduce((a, b) => (Math.abs(a.dt) < Math.abs(b.dt) ? a : b)).dt.toFixed(1)
      : null;
  const outDelay =
    outObs.length > 0
      ? outObs.reduce((a, b) => (Math.abs(a.dt) < Math.abs(b.dt) ? a : b)).dt.toFixed(1)
      : null;

  console.log(
    `## ${p.prArr.slice(0,5)} PR | ${p.inRoute} ← ${p.inOriginName.slice(0,20)} → ${p.dep.slice(0,5)} ${p.depStop} ${p.depRoute} (rebot ${p.rebotMin}min)`
  );
  console.log(
    `  IN  ${inObs.length > 0 ? "✓" : "✗"}` +
      (inDelay !== null ? ` (delay ${inDelay >= 0 ? "+" : ""}${inDelay}min)` : "") +
      `  nc ${inNcMatch ? "✓" : "✗"} (${p.inNc}) uts=${inUts.join(",") || "-"}`
  );
  console.log(
    `  OUT ${outObs.length > 0 ? "✓" : "✗"}` +
      (outDelay !== null ? ` (delay ${outDelay >= 0 ? "+" : ""}${outDelay}min)` : "") +
      `  nc ${outNcMatch ? "✓" : "✗"} (${p.depNc}) uts=${outUts.join(",") || "-"}`
  );
  console.log(
    `  ut overlap (rebot fisic): ${utOverlap.length > 0 ? "✓ " + utOverlap.join(",") : "✗"}`
  );
  if (inNcMatch && outNcMatch) {
    console.log(
      `  nc-pair match (mateix ut a in+out): ${ncOverlap ? "✓" : "✗ in.ut=" + inNcMatch.ut + " out.ut=" + outNcMatch.ut}`
    );
  }
  console.log();
}

console.log("# Summary");
const n = predictions.length;
console.log(`  Inbound observed:           ${ok.inboundObs}/${n}`);
console.log(`  Inbound nc match (GTFS):    ${ok.inboundNc}/${n}`);
console.log(`  Outbound observed:          ${ok.outboundObs}/${n}`);
console.log(`  Outbound nc match (GTFS):   ${ok.outboundNc}/${n}`);
console.log(`  UT overlap inbound↔outbound: ${ok.utOverlap}/${n}`);
console.log(`  nc-pair amb mateix ut:      ${ok.ncOverlap}/${n}`);
