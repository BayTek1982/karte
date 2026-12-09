// Holt Baustellen, Verkehrsmeldungen und Sperrungen aller Autobahnen (Autobahn GmbH des Bundes)
// und speichert sie verkleinert in out/verkehr.json. Läuft per GitHub Actions alle 20 Minuten.
import { writeFile, mkdir } from "node:fs/promises";

const BASIS = "https://verkehr.autobahn.de/o/autobahn";
const ARTEN = [["roadworks", 0], ["warning", 1], ["closure", 2]];
const kopf = { "User-Agent": "kompass-karte (karte.kompassapps.de)", Accept: "application/json" };

async function hole(url) {
  for (let v = 0; v < 2; v++) {
    try {
      const r = await fetch(url, { headers: kopf, signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.json();
    } catch { /* noch ein Versuch */ }
  }
  return null;
}

const liste = await hole(`${BASIS}/`);
if (!liste || !liste.roads) { console.log("Autobahn-Liste nicht erreichbar."); process.exit(1); }
const strassen = [...new Set(liste.roads.map(s => s.trim()).filter(s => /^A\d+$/.test(s)))];
const aufgaben = strassen.flatMap(s => ARTEN.map(([art, nr]) => ({ s, art, nr })));
const eintraege = []; const gesehen = new Set();

async function arbeiter() {
  for (let a; (a = aufgaben.pop());) {
    const j = await hole(`${BASIS}/${a.s}/services/${a.art}`);
    for (const e of (j && j[a.art]) || []) {
      const la = +e.coordinate?.lat, lo = +e.coordinate?.long;
      if (!isFinite(la) || !isFinite(lo) || gesehen.has(e.identifier)) continue;
      gesehen.add(e.identifier);
      const text = (e.description || []).filter(Boolean).join(" · ").slice(0, 260);
      eintraege.push([a.nr, +la.toFixed(4), +lo.toFixed(4), (e.title || a.s).slice(0, 90), (e.subtitle || "").trim().slice(0, 90), text, e.isBlocked === "true" || e.isBlocked === true ? 1 : 0]);
    }
  }
}
await Promise.all(Array.from({ length: 8 }, arbeiter));
if (!eintraege.length) { console.log("Keine Verkehrsdaten erhalten."); process.exit(1); }

await mkdir("out", { recursive: true });
// Felder: [Art (0 Baustelle, 1 Meldung, 2 Sperrung), Breite, Länge, Titel, Untertitel, Text, gesperrt]
await writeFile("out/verkehr.json", JSON.stringify({ stand: new Date().toISOString(), e: eintraege }));
console.log(`${strassen.length} Autobahnen, ${eintraege.length} Einträge gespeichert.`);
