// Holt die Bahndaten (TLE) von CelesTrak und speichert sie für die Karte.
// Läuft per GitHub Actions alle 6 Stunden, gespeichert im Zweig „satelliten“ – so wird CelesTrak nur selten abgefragt.
import { writeFile, mkdir } from "node:fs/promises";

const GRUPPEN = ["stations", "visual", "gps-ops", "galileo", "weather"];

async function hole(gruppe) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${gruppe}&FORMAT=tle`;
  const r = await fetch(url, { headers: { "User-Agent": "kompass-karte (karte.kompassapps.de)" } });
  if (!r.ok) throw new Error(`CelesTrak ${gruppe}: HTTP ${r.status}`);
  const zeilen = (await r.text()).split(/\r?\n/).map(z => z.trim()).filter(Boolean);
  const liste = [];
  for (let i = 0; i + 2 < zeilen.length; i += 3) {
    if (zeilen[i + 1].startsWith("1 ") && zeilen[i + 2].startsWith("2 ")) {
      liste.push({ n: zeilen[i], a: zeilen[i + 1], b: zeilen[i + 2], g: gruppe });
    }
  }
  return liste;
}

await mkdir("out", { recursive: true });
const stand = new Date().toISOString();

const alle = [];
for (const g of GRUPPEN) {
  const l = await hole(g); // bei Fehler sofort abbrechen (Regel von CelesTrak)
  console.log(`${g}: ${l.length}`);
  alle.push(...l);
}
await writeFile("out/satelliten.json", JSON.stringify({ stand, sats: alle }));

const starlink = await hole("starlink");
console.log(`starlink: ${starlink.length}`);
await writeFile("out/starlink.json", JSON.stringify({ stand, sats: starlink }));
