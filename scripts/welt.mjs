// Sammelt kostenlose Welt-Daten für die Kompass Karte und speichert sie in out/welt.json:
//  - sanktion: von den USA (OFAC) sanktionierte Flugzeuge (Transponder-Code → Name)
//  - sturm:    aktive tropische Wirbelstürme mit Zugbahn und Vorhersagekegel (GDACS)
//  - vulkan:   Vulkane der Erde mit letztem Ausbruch (Smithsonian GVP)
//  - netz:     Internet-Ausfälle pro Land der letzten 24 Stunden (IODA)
//  - news:     Weltnachrichten der letzten Stunde mit Ort (GDELT)
// Jeder Teil wird einzeln abgefangen – fällt eine Quelle aus, bleiben die anderen erhalten.
// Läuft per GitHub Actions alle 30 Minuten; die Datei landet im Zweig "welt".
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const UA = { "User-Agent": "kompass-karte (karte.kompassapps.de)" };
const holen = async (url, art = "json", ms = 60000) => {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status} bei ${url}`);
  return art === "json" ? r.json() : art === "text" ? r.text() : Buffer.from(await r.arrayBuffer());
};
const aus = { stand: new Date().toISOString(), fehler: {} };
const r4 = x => Math.round(x * 1e4) / 1e4;

// Alte Datei als Ersatz, falls eine Quelle ausfällt
let alt = {};
try { alt = JSON.parse(await (await fetch("https://raw.githubusercontent.com/" + (process.env.GITHUB_REPOSITORY || "BayTek1982/karte") + "/welt/welt.json")).text()); } catch {}

async function teil(name, fn) {
  try { aus[name] = await fn(); console.log(name, "ok", Array.isArray(aus[name]) ? aus[name].length : Object.keys(aus[name]).length); }
  catch (e) { aus.fehler[name] = String(e.message || e); aus[name] = alt[name] || (name === "sanktion" || name === "laender" ? {} : []); console.log(name, "FEHLER", e.message); }
}

// Sprachen und Währungen auf Deutsch (aus der eingebauten Sprachdatenbank von Node)
function deutsch(art, code, sonst) { try { const n = new Intl.DisplayNames("de", { type: art, fallback: "none" }).of(art === "language" ? new Intl.Locale(code).toString() : code); return n || sonst; } catch { return sonst; } }

// ---------- CSV-Leser (mit Anführungszeichen) ----------
function csvZeilen(text) {
  const zeilen = []; let z = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ",") { z.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; z.push(f); zeilen.push(z); z = []; f = ""; }
    else f += c;
  }
  if (f || z.length) { z.push(f); zeilen.push(z); }
  return zeilen;
}

// ---------- 1. Sanktionierte Flugzeuge (OFAC SDN-Liste) ----------
await teil("sanktion", async () => {
  let text = "";
  for (const u of ["https://www.treasury.gov/ofac/downloads/sdn.csv", "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV"]) {
    try { text = await holen(u, "text", 90000); if (text.length > 100000) break; } catch (e) { console.log("OFAC", u, e.message); }
  }
  if (!text) throw new Error("OFAC-Liste nicht erreichbar");
  // Lange Bemerkungen stehen in einer zweiten Datei (sdn_comments.csv) – anhängen
  const mehr = {};
  try { for (const z of csvZeilen(await holen("https://www.treasury.gov/ofac/downloads/sdn_comments.csv", "text", 90000))) if (z[0]) mehr[z[0]] = (mehr[z[0]] || "") + (z[1] || ""); } catch (e) { console.log("OFAC-Kommentare", e.message); }
  const liste = { hex: {}, reg: {} }; let flugzeuge = 0;
  for (const z of csvZeilen(text)) {
    const [nr, name, typ, prog] = z; const bem = (z[11] || "") + (mehr[nr] || "");
    if (!/aircraft/i.test(typ || "")) continue;
    flugzeuge++;
    const m = bem.match(/Mode S Transponder Code\s+([0-9A-Fa-f]{6,8})/i);
    let code = m ? m[1] : "";
    if (code.length === 8 && /^[0-7]+$/.test(code)) code = parseInt(code, 8).toString(16).padStart(6, "0"); // oktal angegeben
    // Bei den meisten Flugzeugen ist der Name in der Liste das Kennzeichen (z. B. EP-GOL)
    const kz = (bem.match(/Tail Number\s+([A-Z0-9-]+)/i) || [])[1] || ((name || "").trim().match(/^[A-Z0-9]{1,3}-?[A-Z0-9]{2,5}$/) || [])[0] || "";
    const modell = (bem.match(/Aircraft Model\s+([^;]+)/i) || [])[1] || "";
    const betreiber = (bem.match(/Aircraft Operator\s+([^;]+)/i) || [])[1] || "";
    const eintrag = { n: (name || "").trim(), p: (prog || "").replace(/\]\s*\[/g, ", ").replace(/[\[\]]/g, "").trim(), k: kz, m: modell.trim(), b: betreiber.trim() };
    if (code.length === 6) liste.hex[code.toLowerCase()] = eintrag;
    if (kz) liste.reg[kz.replace(/-/g, "").toUpperCase()] = eintrag;
  }
  console.log("OFAC: Flugzeug-Einträge", flugzeuge, "mit Transponder", Object.keys(liste.hex).length, "mit Kennzeichen", Object.keys(liste.reg).length);
  if (!Object.keys(liste.reg).length && !Object.keys(liste.hex).length) throw new Error("keine Flugzeuge in der Liste gefunden");
  return liste;
});

// ---------- 2. Tropische Wirbelstürme (GDACS) ----------
await teil("sturm", async () => {
  const bis = new Date(), von = new Date(Date.now() - 10 * 864e5), d = x => x.toISOString().slice(0, 10);
  const roh = await holen(`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&fromdate=${d(von)}&todate=${d(bis)}&alertlevel=red;orange;green`, "text");
  const j = roh.trim() ? JSON.parse(roh) : { features: [] };
  const stuerme = [];
  for (const f of (j.features || [])) {
    const p = f.properties || {};
    if (p.iscurrent === "false" || p.iscurrent === false) continue;
    if (Date.now() - Date.parse(p.todate || p.fromdate || 0) > 3 * 864e5) continue;
    const s = { id: p.eventid, ep: p.episodeid, name: p.eventname || p.name, stufe: p.alertlevel, kmh: p.severitydata && p.severitydata.severity ? Math.round(p.severitydata.severity) : null,
      land: p.country, von: p.fromdate, bis: p.todate, link: p.url && p.url.report, pos: f.geometry && f.geometry.coordinates, geo: null };
    try {
      const g = await holen(`https://www.gdacs.org/gdacsapi/api/polygons/getgeometry?eventtype=TC&eventid=${p.eventid}&episodeid=${p.episodeid}`);
      s.geo = { type: "FeatureCollection", features: (g.features || []).map(x => ({ type: "Feature", geometry: kuerze(x.geometry),
        properties: { c: (x.properties && (x.properties.Class || x.properties.class)) || "", t: x.properties && (x.properties.trackdate || x.properties.polygondate || ""), w: x.properties && (x.properties.windspeed || x.properties.wind_speed || "") } })) };
    } catch (e) { console.log("Sturm-Geometrie", p.eventid, e.message); }
    stuerme.push(s);
  }
  // Zweite Quelle: NASA EONET – ergänzt Stürme, die GDACS nicht (oder noch nicht) meldet
  try {
    const e = await holen("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30&category=severeStorms");
    for (const x of e.events || []) {
      const spur = (x.geometry || []).filter(g => g.type === "Point"), l = spur[spur.length - 1];
      if (!l || Date.now() - Date.parse(l.date) > 3 * 864e5) continue;
      const [lo, la] = l.coordinates;
      if (stuerme.some(s => s.pos && Math.abs(s.pos[1] - la) < 6 && Math.abs(((s.pos[0] - lo + 540) % 360) - 180) < 6)) continue;
      const kmh = l.magnitudeValue ? Math.round(l.magnitudeValue * 1.852) : null;
      const linie = spur.map(g => [r4(g.coordinates[0]), r4(g.coordinates[1])]);
      stuerme.push({ id: x.id, name: x.title, stufe: kmh >= 178 ? "Red" : kmh >= 118 ? "Orange" : "Green", kmh, land: "", von: spur[0].date, bis: l.date, link: x.link, pos: [lo, la], q: "NASA EONET",
        geo: linie.length > 1 ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "LineString", coordinates: linie }, properties: { c: "Line" } }] } : null });
    }
  } catch (e) { console.log("EONET-Stürme", e.message); if (!roh.trim()) throw new Error("keine Sturmquelle erreichbar"); }
  return stuerme;
});
function kuerze(g) { // Koordinaten auf 4 Stellen runden, damit die Datei klein bleibt
  if (!g) return g; const r = c => typeof c[0] === "number" ? [r4(c[0]), r4(c[1])] : c.map(r);
  return { type: g.type, coordinates: r(g.coordinates) };
}

// ---------- 3. Vulkane (Smithsonian Global Volcanism Program) ----------
await teil("vulkan", async () => {
  const j = await holen("https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0&request=GetFeature&typeName=GVP-VOTW:Smithsonian_VOTW_Holocene_Volcanoes&outputFormat=application/json", "json", 120000);
  const nimm = (p, ...n) => { for (const k of n) if (p[k] != null && p[k] !== "") return p[k]; return null; };
  return (j.features || []).filter(f => f.geometry).map(f => { const p = f.properties || {}, c = f.geometry.coordinates;
    return [r4(c[1]), r4(c[0]), nimm(p, "Volcano_Name", "VolcanoName", "name"), nimm(p, "Country", "country"), nimm(p, "Primary_Volcano_Type", "PrimaryVolcanoType"),
      nimm(p, "Last_Eruption_Year", "LastEruptionYear"), nimm(p, "Elevation", "elevation"), nimm(p, "Volcano_Number", "VolcanoNumber")]; });
});

// ---------- Länder-Steckbriefe (Datensatz mledoze/countries – Grundlage von REST Countries, dessen alte Schnittstelle abgeschaltet ist) ----------
await teil("laender", async () => {
  const j = await holen("https://raw.githubusercontent.com/mledoze/countries/master/countries.json", "json", 60000);
  const aus2 = {};
  for (const l of j) { if (!l.cca2 || !l.latlng) continue; const cur = Object.entries(l.currencies || {})[0]; if (cur) cur[1] = { ...cur[1], name: deutsch("currency", cur[0], cur[1].name) };
    aus2[l.cca2] = { n: (l.translations && l.translations.deu && l.translations.deu.common) || l.name.common, la: l.latlng[0], lo: l.latlng[1], h: (l.capital || [])[0] || "",
      f: l.area || null, w: cur ? `${cur[1].name}${cur[1].symbol ? " (" + cur[1].symbol + ")" : ""}` : "", s: Object.keys(l.languages || {}).slice(0, 4).map(k => deutsch("language", k, l.languages[k])).join(", "),
      v: l.idd && l.idd.root ? l.idd.root + ((l.idd.suffixes || []).length === 1 ? l.idd.suffixes[0] : "") : "", fl: l.flag || "" }; }
  if (!Object.keys(aus2).length) throw new Error("keine Länder");
  return aus2;
});

// ---------- Gerade gemeldete Ausbrüche (NASA EONET) ----------
await teil("ausbruch", async () => {
  const e = await holen("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=90&category=volcanoes");
  return (e.events || []).map(x => { const g = (x.geometry || []).filter(g => g.type === "Point").pop();
    return g ? { n: x.title.split(",")[0].replace(/ Volcano$/, ""), la: r4(g.coordinates[1]), lo: r4(g.coordinates[0]), z: g.date } : null; }).filter(Boolean);
});

// ---------- 4. Internet-Ausfälle pro Land (IODA, Georgia Tech) ----------
await teil("netz", async () => {
  const bis = Math.floor(Date.now() / 1000), von = bis - 24 * 3600;
  const j = await holen(`https://api.ioda.inetintel.cc.gatech.edu/v2/outages/summary?from=${von}&until=${bis}&entityType=country`);
  let orte = {};
  for (const [c, l] of Object.entries(aus.laender || {})) orte[c] = { ll: [l.la, l.lo], n: l.n };
  console.log("Länder:", Object.keys(orte).length);
  // „overall“ ist ein Produkt der Einzelwerte und nicht vergleichbar. Darum zählt der stärkste Einzelwert.
  // Der Wert „merit-nt“ allein schlägt auch bei großen, gesunden Netzen an (z. B. Deutschland) und reicht nicht.
  return (j.data || []).map(x => {
    const e = x.entity || {}, o = orte[(e.code || "").toUpperCase()]; if (!o || !o.ll) return null;
    const w = Object.entries(x.scores || {}).filter(([k, v]) => k !== "overall" && !k.startsWith("merit") && typeof v === "number" && v > 0).map(([, v]) => v);
    const wert = Math.max(0, ...w); if (wert < 10000) return null;
    return { land: o.n || e.name, code: e.code, la: o.ll[0], lo: o.ll[1], wert: Math.round(wert), anzahl: x.event_cnt || 0, stufe: w.length > 1 ? 3 : wert >= 18000 ? 2 : 1 };
  }).filter(Boolean).sort((a, b) => b.stufe - a.stufe || b.wert - a.wert);
});

// ---------- 5. Weltnachrichten mit Ort (GDELT, letzte Stunde) ----------
await teil("news", async () => {
  const letzt = await holen("http://data.gdeltproject.org/gdeltv2/lastupdate.txt", "text");
  const m = letzt.match(/(\d{14})\.export\.CSV\.zip/); if (!m) throw new Error("GDELT: keine aktuelle Datei");
  const t0 = Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8), +m[1].slice(8, 10), +m[1].slice(10, 12));
  const nachUrl = new Map();
  let geschafft = 0;
  for (let i = 0; i < 10 && geschafft < 4; i++) {
    const t = new Date(t0 - i * 15 * 60000), stempel = t.toISOString().replace(/[-:T]/g, "").slice(0, 12) + "00";
    try {
      const zip = await holen(`http://data.gdeltproject.org/gdeltv2/${stempel}.export.CSV.zip`, "bin");
      await writeFile("/tmp/gdelt.zip", zip); geschafft++;
      const csv = execFileSync("unzip", ["-p", "/tmp/gdelt.zip"], { maxBuffer: 200e6 }).toString("utf8");
      for (const z of csv.split("\n")) {
        const f = z.split("\t"); if (f.length < 61) continue;
        const la = +f[56], lo = +f[57], url = f[60]; if (!url || !isFinite(la) || !isFinite(lo) || (la === 0 && lo === 0)) continue;
        const artikel = +f[33] || 0, alt2 = nachUrl.get(url);
        if (!alt2 || artikel > alt2.a) nachUrl.set(url, { u: url, la: r4(la), lo: r4(lo), ort: f[52], land: f[53], code: f[28], quad: +f[29], ton: Math.round(+f[34] * 10) / 10, a: artikel, z: t.getTime() });
      }
    } catch (e) { console.log("GDELT", stempel, e.message); }
  }
  const titel = u => { try { const p = new URL(u); const teile = p.pathname.split("/").filter(Boolean); let s = teile.sort((a, b) => b.length - a.length)[0] || "";
      s = decodeURIComponent(s).replace(/\.(s?html?|php|aspx?)$/i, "").replace(/[-_+]+/g, " ").replace(/\b\d{5,}\b/g, "").replace(/\s+/g, " ")
        .replace(/^[\s.]+/, "").replace(/^(19|20)\d\d \d{1,2} \d{1,2}\s+/, "").replace(/^\d{1,2} \d{1,2} (19|20)\d\d\s+/, "").trim();
      return { t: s.length > 12 && /[a-zäöü]/i.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : "", q: p.hostname.replace(/^www\./, "") }; } catch { return { t: "", q: "" }; } };
  return [...nachUrl.values()].sort((a, b) => b.a - a.a).map(n => ({ ...n, ...titel(n.u) })).filter(n => n.t).slice(0, 500); // Meldungen ohne lesbaren Titel weglassen
});

await mkdir("out", { recursive: true });
await writeFile("out/welt.json", JSON.stringify(aus));
console.log("Fertig, Fehler:", aus.fehler);
