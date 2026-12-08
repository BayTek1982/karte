// Sammelt Schiffspositionen (AIS) von aisstream.io für etwa 75 Sekunden
// und speichert sie in data/schiffe.json. Läuft per GitHub Actions alle 15 Minuten.
// Der Schlüssel liegt als Geheimnis AISSTREAM_KEY im Repository (nie im Code).
import { readFile, writeFile, mkdir } from "node:fs/promises";

const KEY = process.env.AISSTREAM_KEY;
if (!KEY) {
  console.log("Kein AISSTREAM_KEY hinterlegt – Schiffe werden übersprungen.");
  process.exit(0);
}

const DAUER = 75_000;          // Sammelzeit
const BEHALTEN = 45 * 60_000;  // ältere Meldungen fliegen raus
// Gebiete: [[Süd, West], [Nord, Ost]]
const GEBIETE = [
  [[53.2, 3.0], [55.9, 9.2]],    // Nordsee / Deutsche Bucht / Elbe
  [[53.6, 9.2], [55.6, 15.0]],   // Ostsee
  [[47.4, 8.8], [47.9, 9.9]],    // Bodensee
  [[47.5, 6.0], [52.2, 8.8]],    // Rhein
  [[48.1, 9.9], [49.3, 13.9]],   // Donau und Main-Donau-Kanal in Bayern
];

await mkdir("data", { recursive: true });
const schiffe = new Map();
try {
  const alt = JSON.parse(await readFile("data/schiffe.json", "utf8"));
  for (const s of alt.schiffe || []) {
    if (Date.now() - new Date(s.t) < BEHALTEN) schiffe.set(s.m, s);
  }
} catch { /* erste Ausführung */ }

const statisch = new Map(); // MMSI -> {ty, d, l, n}
for (const s of schiffe.values()) statisch.set(s.m, { ty: s.ty, d: s.d, l: s.l, n: s.n });

let anzahl = 0;
await new Promise((fertig) => {
  const ws = new WebSocket("wss://stream.aisstream.io/v0/stream");
  ws.binaryType = "arraybuffer";
  const ende = setTimeout(() => { try { ws.close(); } catch {} fertig(); }, DAUER);
  ws.onopen = () => {
    ws.send(JSON.stringify({
      APIKey: KEY,
      BoundingBoxes: GEBIETE,
      FilterMessageTypes: ["PositionReport", "StandardClassBPositionReport", "ShipStaticData", "StaticDataReport"],
    }));
  };
  ws.onmessage = (ev) => {
    let msg;
    try {
      const text = typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data);
      msg = JSON.parse(text);
    } catch { return; }
    if (msg.error) { console.log("aisstream meldet:", msg.error); return; }
    const meta = msg.MetaData || {};
    const mmsi = String(meta.MMSI || "");
    if (!mmsi) return;
    anzahl++;
    const typ = msg.MessageType;
    const m = (msg.Message || {})[typ] || {};
    const st = statisch.get(mmsi) || {};
    const name = (meta.ShipName || st.n || "").trim();

    if (typ === "ShipStaticData") {
      const dim = m.Dimension || {};
      st.ty = m.Type; st.d = (m.Destination || "").trim(); st.l = (dim.A || 0) + (dim.B || 0) || undefined; st.n = (m.Name || name).trim();
      statisch.set(mmsi, st);
    } else if (typ === "StaticDataReport") {
      const b = m.ReportB || {}; const a = m.ReportA || {};
      if (b.ShipType) st.ty = b.ShipType;
      if (a.Name) st.n = a.Name.trim();
      statisch.set(mmsi, st);
    } else {
      const la = meta.latitude ?? m.Latitude, lo = meta.longitude ?? m.Longitude;
      if (la == null || lo == null || Math.abs(la) > 90 || Math.abs(lo) > 180) return;
      schiffe.set(mmsi, {
        m: mmsi, n: name, la: +la.toFixed(5), lo: +lo.toFixed(5),
        c: m.Cog != null && m.Cog < 360 ? Math.round(m.Cog) : null,
        s: m.Sog != null && m.Sog < 102.3 ? +m.Sog.toFixed(1) : null,
        h: m.TrueHeading != null && m.TrueHeading < 360 ? m.TrueHeading : null,
        t: new Date().toISOString(),
      });
    }
  };
  ws.onerror = (e) => { console.log("Verbindungsfehler", e?.message || ""); };
  ws.onclose = () => { clearTimeout(ende); fertig(); };
});

// Stammdaten (Typ, Ziel, Länge, Name) an die Positionen hängen
for (const s of schiffe.values()) {
  const st = statisch.get(s.m);
  if (st) { if (st.ty != null) s.ty = st.ty; if (st.d) s.d = st.d; if (st.l) s.l = st.l; if (!s.n && st.n) s.n = st.n; }
}

const liste = [...schiffe.values()].filter(s => Date.now() - new Date(s.t) < BEHALTEN);
await writeFile("data/schiffe.json", JSON.stringify({ stand: new Date().toISOString(), schiffe: liste }));
console.log(`${anzahl} Meldungen empfangen, ${liste.length} Schiffe gespeichert.`);
