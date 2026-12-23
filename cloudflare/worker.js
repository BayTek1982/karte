// Kompass Karte – kleiner Vermittler (Cloudflare Worker, kostenlos)
// Flugdienste, Windy und OpenSky erlauben keinen direkten Abruf aus dem Browser.
// Dieser Worker holt die Daten und gibt sie mit Freigabe an karte.kompassapps.de weiter.
//
// Optionale Secrets (Settings → Variables and Secrets):
//   WINDY_KEY       – Webcams laufen dann auf allen Geräten ohne eigenen Schlüssel
//   OPENSKY_ID      – Client-ID von opensky-network.org (für „alle Flugzeuge der Welt“)
//   OPENSKY_SECRET  – das dazugehörige Client-Secret
//   GITHUB_TOKEN    – startet die Datenabrufe bei GitHub pünktlich (dazu Trigger → Cron „*/20 * * * *“)
const REPO = "BayTek1982/karte";
const ERLAUBT = ["https://karte.kompassapps.de"];
const FLUG = ["https://api.adsb.lol", "https://api.airplanes.live", "https://opendata.adsb.fi/api"];
const WINDY = "https://api.windy.com/webcams/api/v3";
const OPENSKY_TOKEN = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
let token = null, tokenBis = 0;

async function openskyToken(env) {
  if (!env.OPENSKY_ID || !env.OPENSKY_SECRET) return null;
  if (token && Date.now() < tokenBis) return token;
  const r = await fetch(OPENSKY_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: env.OPENSKY_ID, client_secret: env.OPENSKY_SECRET }),
  });
  if (!r.ok) return null;
  const j = await r.json();
  token = j.access_token; tokenBis = Date.now() + ((j.expires_in || 1800) - 60) * 1000;
  return token;
}

// ---- Pünktlicher Anstoß der GitHub-Abläufe (GitHubs eigener Zeitplan verspätet sich oft um Stunden)
async function anstossen(ablauf, env) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${ablauf}.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "kompass-karte", "X-GitHub-Api-Version": "2022-11-28" },
    body: JSON.stringify({ ref: "main" }),
  });
  if (!r.ok) throw new Error(`${ablauf}: GitHub antwortet ${r.status}`);
}

export default {
  async scheduled(ereignis, env, ctx) {
    if (!env.GITHUB_TOKEN) throw new Error("Secret GITHUB_TOKEN fehlt");
    const t = new Date(ereignis.scheduledTime), h = t.getUTCHours(), min = t.getUTCMinutes();
    const liste = ["verkehr", "welt"];
    if (min < 20 && h % 3 === 0) liste.push("feuer");
    if (min >= 20 && min < 40 && h % 6 === 0) liste.push("satelliten");
    ctx.waitUntil(Promise.all(liste.map(a => anstossen(a, env))));
  },
  async fetch(request, env) {
    const herkunft = request.headers.get("Origin") || "";
    const kopf = {
      "Access-Control-Allow-Origin": ERLAUBT.includes(herkunft) ? herkunft : ERLAUBT[0],
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Expose-Headers": "X-Quelle, X-Alter",
      "Content-Type": "application/json; charset=utf-8",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: kopf });
    const url = new URL(request.url);
    const fehler = (text, status) => new Response(JSON.stringify({ fehler: text }), { status, headers: kopf });

    // ---- Flugzeuge im Umkreis: /v2/point/<breite>/<länge>/<radius>
    const m = url.pathname.match(/^\/v2\/point\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(\d{1,3})$/);
    if (m) {
      const [, la, lo, r] = m;
      for (const q of FLUG) {
        const ziel = q.includes("adsb.fi")
          ? `${q}/v2/lat/${la}/lon/${lo}/dist/${Math.min(+r, 250)}`
          : `${q}/v2/point/${la}/${lo}/${Math.min(+r, 250)}`;
        try {
          const a = await fetch(ziel, { headers: { "User-Agent": "kompass-karte" }, cf: { cacheTtl: 5 } });
          if (a.ok) return new Response(a.body, { headers: { ...kopf, "Cache-Control": "public, max-age=5", "X-Quelle": new URL(q).host } });
        } catch (e) { /* nächste Quelle */ }
      }
      return fehler("keine Flugquelle erreichbar", 502);
    }

    // ---- Flug suchen: /v2/suche/<callsign|reg|hex>/<text>
    const s = url.pathname.match(/^\/v2\/suche\/(callsign|reg|hex)\/([A-Za-z0-9-]{2,10})$/);
    if (s) {
      for (const q of FLUG.slice(0, 2)) {
        try {
          const a = await fetch(`${q}/v2/${s[1]}/${s[2]}`, { headers: { "User-Agent": "kompass-karte" }, cf: { cacheTtl: 10 } });
          if (a.ok) return new Response(a.body, { headers: { ...kopf, "X-Quelle": new URL(q).host } });
        } catch (e) { /* nächste Quelle */ }
      }
      return fehler("Suche gerade nicht möglich", 502);
    }

    // ---- Militärflugzeuge weltweit: /v2/mil
    if (url.pathname === "/v2/mil") {
      for (const q of FLUG.slice(0, 2)) {
        try {
          const a = await fetch(`${q}/v2/mil`, { headers: { "User-Agent": "kompass-karte" }, cf: { cacheTtl: 30 } });
          if (a.ok) return new Response(a.body, { headers: { ...kopf, "Cache-Control": "public, max-age=30", "X-Quelle": new URL(q).host } });
        } catch (e) { /* nächste Quelle */ }
      }
      return fehler("Militär-Daten gerade nicht erreichbar", 502);
    }

    // ---- Flugweg eines Flugzeugs (OpenSky): /v2/spur/<hex>
    const sp = url.pathname.match(/^\/v2\/spur\/([0-9a-fA-F]{6})$/);
    if (sp) {
      const t = await openskyToken(env);
      const a = await fetch(`https://opensky-network.org/api/tracks/all?icao24=${sp[1].toLowerCase()}&time=0`, {
        headers: t ? { Authorization: `Bearer ${t}` } : {}, cf: { cacheTtl: 60, cacheEverything: true },
      });
      if (!a.ok) return fehler("kein Flugweg verfügbar", a.status === 404 ? 404 : 502);
      return new Response(a.body, { headers: { ...kopf, "Cache-Control": "public, max-age=60" } });
    }

    // ---- Flugroute (von – nach) über adsbdb: /v2/route/<Rufzeichen>
    const ro = url.pathname.match(/^\/v2\/route\/([A-Za-z0-9]{3,8})$/);
    if (ro) {
      const a = await fetch(`https://api.adsbdb.com/v0/callsign/${ro[1].toUpperCase()}`, { headers: { "User-Agent": "kompass-karte" }, cf: { cacheTtl: 3600, cacheEverything: true } });
      return new Response(a.status === 404 ? "{}" : a.body, { status: a.ok || a.status === 404 ? 200 : 502, headers: { ...kopf, "Cache-Control": "public, max-age=3600" } });
    }

    // ---- Alle Flugzeuge der Welt (OpenSky): /v2/welt
    if (url.pathname === "/v2/welt") {
      const t = await openskyToken(env);
      const ttl = t ? 120 : 900; // mit Konto alle 2 Minuten, ohne alle 15 Minuten
      const a = await fetch("https://opensky-network.org/api/states/all", {
        headers: t ? { Authorization: `Bearer ${t}` } : {},
        cf: { cacheTtl: ttl, cacheEverything: true },
      });
      if (!a.ok) return fehler(a.status === 429 ? "OpenSky-Kontingent aufgebraucht" : "OpenSky nicht erreichbar", a.status);
      return new Response(a.body, { headers: { ...kopf, "Cache-Control": `public, max-age=${Math.min(ttl, 120)}`, "X-Quelle": t ? "opensky-konto" : "opensky-anonym" } });
    }

    // ---- Webcams: /windy/webcams?... und /windy/webcams/<id>?...
    const w = url.pathname.match(/^\/windy\/webcams(\/\d+)?$/);
    if (w) {
      const p = new URLSearchParams(url.search);
      const key = env.WINDY_KEY || p.get("k") || "";
      p.delete("k");
      if (!key) return fehler("kein Windy-Schlüssel", 401);
      const a = await fetch(`${WINDY}/webcams${w[1] || ""}?${p}`, {
        headers: { "x-windy-api-key": key, "Referer": "https://karte.kompassapps.de/", "Origin": "https://karte.kompassapps.de", "User-Agent": "kompass-karte" },
      });
      return new Response(a.body, { status: a.status, headers: { ...kopf, "Cache-Control": "no-store" } });
    }

    return fehler("unbekannter Pfad", 404);
  },
};
