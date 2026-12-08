// Kompass Karte – kleiner Vermittler (Cloudflare Worker, kostenlos)
// Flugdienste und Windy erlauben keinen direkten Abruf aus dem Browser.
// Dieser Worker holt die Daten und gibt sie mit Freigabe an karte.kompassapps.de weiter.
// Optional: Unter Settings → Variables and Secrets ein Secret "WINDY_KEY" anlegen,
// dann laufen die Webcams auf allen Geräten ohne eigenen Schlüssel.
const ERLAUBT = ["https://karte.kompassapps.de"];
const FLUG = ["https://api.adsb.lol", "https://api.airplanes.live", "https://opendata.adsb.fi/api"];
const WINDY = "https://api.windy.com/webcams/api/v3";

export default {
  async fetch(request, env) {
    const herkunft = request.headers.get("Origin") || "";
    const kopf = {
      "Access-Control-Allow-Origin": ERLAUBT.includes(herkunft) ? herkunft : ERLAUBT[0],
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Content-Type": "application/json; charset=utf-8",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: kopf });
    const url = new URL(request.url);

    // ---- Flugzeuge: /v2/point/<breite>/<länge>/<radius>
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
      return new Response('{"fehler":"keine Flugquelle erreichbar"}', { status: 502, headers: kopf });
    }

    // ---- Webcams: /windy/webcams?... und /windy/webcams/<id>?...
    const w = url.pathname.match(/^\/windy\/webcams(\/\d+)?$/);
    if (w) {
      const p = new URLSearchParams(url.search);
      const key = env.WINDY_KEY || p.get("k") || "";
      p.delete("k");
      if (!key) return new Response('{"fehler":"kein Windy-Schlüssel"}', { status: 401, headers: kopf });
      const a = await fetch(`${WINDY}/webcams${w[1] || ""}?${p}`, {
        headers: { "x-windy-api-key": key, "Referer": "https://karte.kompassapps.de/", "Origin": "https://karte.kompassapps.de", "User-Agent": "kompass-karte" },
      });
      return new Response(a.body, { status: a.status, headers: { ...kopf, "Cache-Control": "no-store" } });
    }

    return new Response('{"fehler":"unbekannter Pfad"}', { status: 404, headers: kopf });
  },
};
