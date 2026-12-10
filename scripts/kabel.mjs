// Holt die Karte der Unterseekabel (TeleGeography, submarinecablemap.com) einmal pro Woche
// und speichert sie verkleinert in out/kabel.json (Zweig "kabel").
import { writeFile, mkdir } from "node:fs/promises";
const UA = { "User-Agent": "kompass-karte (karte.kompassapps.de)" };
const r3 = x => Math.round(x * 1e3) / 1e3;
const geo = await (await fetch("https://www.submarinecablemap.com/api/v3/cable/cable-geo.json", { headers: UA })).json();
let lp = { features: [] };
try { lp = await (await fetch("https://www.submarinecablemap.com/api/v3/landing-point/landing-point-geo.json", { headers: UA })).json(); } catch {}
const runde = c => typeof c[0] === "number" ? [r3(c[0]), r3(c[1])] : c.map(runde);
const aus = { stand: new Date().toISOString(),
  kabel: geo.features.map(f => ({ id: f.properties.id, n: f.properties.name, f: f.properties.color, g: { type: f.geometry.type, coordinates: runde(f.geometry.coordinates) } })),
  lande: (lp.features || []).map(f => [r3(f.geometry.coordinates[1]), r3(f.geometry.coordinates[0]), f.properties.name]) };
if (!aus.kabel.length) throw new Error("keine Kabel");
await mkdir("out", { recursive: true });
await writeFile("out/kabel.json", JSON.stringify(aus));
console.log("Kabel:", aus.kabel.length, "Landepunkte:", aus.lande.length);
