// Holt die aktiven Brände der letzten 24 Stunden (NASA FIRMS, öffentliche Dateien ohne Schlüssel)
// und speichert sie verkleinert in out/feuer.json.
// Läuft per GitHub Actions alle 3 Stunden; die Datei landet im Zweig "feuer".
import { writeFile, mkdir } from "node:fs/promises";

const QUELLEN = [
  "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv",
  "https://firms.modaps.eosdis.nasa.gov/data/active_fire/modis-c6.1/csv/MODIS_C6_1_Global_24h.csv",
];
const RASTER = 0.05; // pro Rasterfeld (ca. 5 km) nur der stärkste Brand

const zellen = new Map();
let quelleOk = "";
for (const url of QUELLEN) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "kompass-karte (karte.kompassapps.de)" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const zeilen = (await r.text()).trim().split(/\r?\n/);
    const kopf = zeilen.shift().split(",");
    const i = n => kopf.indexOf(n);
    const iLa = i("latitude"), iLo = i("longitude"), iFrp = i("frp"), iConf = i("confidence"), iDat = i("acq_date"), iZeit = i("acq_time"), iDn = i("daynight");
    for (const z of zeilen) {
      const f = z.split(",");
      const conf = f[iConf];
      if (conf === "l" || (/^\d+$/.test(conf) && +conf < 30)) continue; // unsichere Meldungen weglassen
      const la = +f[iLa], lo = +f[iLo], frp = +f[iFrp] || 0;
      if (!isFinite(la) || !isFinite(lo)) continue;
      const k = `${Math.round(la / RASTER)}:${Math.round(lo / RASTER)}`;
      const alt = zellen.get(k);
      if (!alt || frp > alt[2]) {
        const zeit = (f[iZeit] || "").padStart(4, "0");
        zellen.set(k, [+la.toFixed(3), +lo.toFixed(3), Math.round(frp * 10) / 10, `${f[iDat]}T${zeit.slice(0, 2)}:${zeit.slice(2)}Z`, f[iDn] === "N" ? 1 : 0]);
      }
    }
    quelleOk = url.includes("VIIRS") ? "VIIRS (NOAA-20)" : "MODIS";
    console.log(`${url}: ${zeilen.length} Zeilen`);
    break; // erste funktionierende Quelle reicht
  } catch (e) {
    console.log(`Fehler bei ${url}: ${e.message}`);
  }
}
if (!zellen.size) { console.log("Keine Branddaten – nichts geschrieben."); process.exit(1); }

await mkdir("out", { recursive: true });
// Felder: [Breite, Länge, Stärke (FRP in MW), Zeit UTC, Nacht]
await writeFile("out/feuer.json", JSON.stringify({ stand: new Date().toISOString(), quelle: quelleOk, feuer: [...zellen.values()] }));
console.log(`${zellen.size} Brandstellen gespeichert.`);
