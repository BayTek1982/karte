// Kompass Karte – kleiner Vermittler für Flugdaten (Cloudflare Worker, kostenlos)
// Die Flugdienste erlauben keinen direkten Abruf aus dem Browser. Dieser Worker holt
// die Daten und gibt sie mit Freigabe an karte.kompassapps.de weiter.
const ERLAUBT = ["https://karte.kompassapps.de"];
const QUELLEN = ["https://api.adsb.lol", "https://api.airplanes.live", "https://opendata.adsb.fi/api"];

export default {
  async fetch(request) {
    const herkunft = request.headers.get("Origin") || "";
    const kopf = {
      "Access-Control-Allow-Origin": ERLAUBT.includes(herkunft) ? herkunft : ERLAUBT[0],
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Cache-Control": "public, max-age=5",
      "Content-Type": "application/json; charset=utf-8",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: kopf });
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/v2\/point\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(\d{1,3})$/);
    if (!m) return new Response('{"fehler":"unbekannter Pfad"}', { status: 404, headers: kopf });
    const [, la, lo, r] = m;
    for (const q of QUELLEN) {
      const ziel = q.includes("adsb.fi")
        ? `${q}/v2/lat/${la}/lon/${lo}/dist/${Math.min(+r, 250)}`
        : `${q}/v2/point/${la}/${lo}/${Math.min(+r, 250)}`;
      try {
        const antwort = await fetch(ziel, { headers: { "User-Agent": "kompass-karte" }, cf: { cacheTtl: 5 } });
        if (antwort.ok) return new Response(antwort.body, { headers: { ...kopf, "X-Quelle": new URL(q).host } });
      } catch (e) { /* nächste Quelle */ }
    }
    return new Response('{"fehler":"keine Quelle erreichbar"}', { status: 502, headers: kopf });
  },
};
