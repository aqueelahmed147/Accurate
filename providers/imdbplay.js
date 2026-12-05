"use strict";

const VIDBOLT = "https://vidbolt.xyz";
// Fallback list; the live list is read from the embed page (window.__VB__.servers).
const SERVERS = ["orion", "callisto", "luna", "quantum", "vega", "dracula", "stray"];
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

async function fetchJson(url, headers = {}, timeoutMs = 10000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(url, {
      headers: Object.assign({ "User-Agent": USER_AGENT, Accept: "application/json, */*;q=0.1" }, headers),
      signal: controller ? controller.signal : undefined,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// The embed page carries a short-lived session token (window.__vbTok) that the
// site's own player sends as "x-vb-token" when calling /api/resolve.
async function loadEmbedSession(embedUrl) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;
  try {
    const resp = await fetch(embedUrl, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      signal: controller ? controller.signal : undefined,
    });
    if (!resp.ok) return null;
    let cookie = "";
    try {
      const raw =
        typeof resp.headers.getSetCookie === "function"
          ? resp.headers.getSetCookie()
          : [resp.headers.get("set-cookie") || ""];
      cookie = raw
        .filter(Boolean)
        .map((c) => String(c).split(";", 1)[0])
        .join("; ");
    } catch {
      cookie = "";
    }
    const html = await resp.text();
    const tokMatch = html.match(/window\.__vbTok\s*=\s*"([^"]+)"/);
    let servers = [];
    const vbMatch = html.match(/window\.__VB__\s*=\s*(\{[\s\S]*?\});\s*window\./);
    if (vbMatch) {
      try {
        const vb = JSON.parse(vbMatch[1]);
        servers = (Array.isArray(vb.servers) ? vb.servers : [])
          .map((x) => String((x && x.id) || "").toLowerCase())
          .filter(Boolean);
      } catch {
        servers = [];
      }
    }
    return { token: tokMatch ? tokMatch[1] : "", servers, cookie };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resolveTmdbAndLabel(rawId, isSeries, season, episode) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  let tmdb = /^\d+$/.test(id) ? id : "";
  let title = "";
  let year = "";

  if (!tmdb && /^tt\d+$/.test(id)) {
    const kind = isSeries ? "series" : "movie";
    const cinemeta = await fetchJson(`https://v3-cinemeta.strem.io/meta/${kind}/${id}.json`, {}, 5000);
    const meta = cinemeta && cinemeta.meta;
    if (meta && typeof meta === "object") {
      if (/^\d+$/.test(String(meta.moviedb_id || ""))) tmdb = String(meta.moviedb_id);
      title = String(meta.name || "");
      year = String(meta.releaseInfo || meta.year || "").slice(0, 4);
    }
    if (!tmdb) {
      const findRes = await fetchJson(
        `https://api.themoviedb.org/3/find/${id}?api_key=${getTmdbKey()}&external_source=imdb_id`,
        {},
        5000
      );
      const list = findRes && (isSeries ? findRes.tv_results : findRes.movie_results);
      if (Array.isArray(list) && list.length && list[0].id) {
        tmdb = String(list[0].id);
        title = title || String(list[0].name || list[0].title || "");
        year = year || String(list[0].first_air_date || list[0].release_date || "").slice(0, 4);
      }
    }
  } else if (tmdb) {
    const endpoint = isSeries ? "tv" : "movie";
    const meta = await fetchJson(`https://api.themoviedb.org/3/${endpoint}/${tmdb}?api_key=${getTmdbKey()}`, {}, 3500);
    if (meta && typeof meta === "object") {
      title = String(meta.name || meta.title || "");
      year = String(meta.first_air_date || meta.release_date || "").slice(0, 4);
    }
  }

  let label = "";
  if (isSeries) {
    const sStr = String(season).padStart(2, "0");
    const eStr = String(episode).padStart(2, "0");
    label = title ? `${title} S${sStr}E${eStr}` : `S${sStr}E${eStr}`;
  } else if (title) {
    label = year && /^\d{4}$/.test(year) ? `${title} (${year})` : title;
  }
  return { tmdb, label };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isSeries = isSeriesType(mediaType);
  let sNum = null;
  let eNum = null;
  if (isSeries) {
    sNum = Number(season);
    eNum = Number(episode);
    if (!Number.isInteger(sNum) || !Number.isInteger(eNum)) return [];
  }

  const { tmdb, label } = await resolveTmdbAndLabel(tmdbId, isSeries, sNum, eNum);
  if (!tmdb) return [];

  const baseParams = isSeries
    ? { type: "tv", id: tmdb, season: String(sNum), episode: String(eNum) }
    : { type: "movie", id: tmdb };
  const referer = isSeries
    ? `${VIDBOLT}/embed/tv/${tmdb}/${sNum}/${eNum}`
    : `${VIDBOLT}/embed/movie/${tmdb}`;
  const session = await loadEmbedSession(referer);
  // Same request the site's player makes with fetch() from the embed page.
  const reqHeaders = {
    Referer: referer,
    Accept: "*/*",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
  };
  if (session && session.token) reqHeaders["x-vb-token"] = session.token;
  if (session && session.cookie) reqHeaders.Cookie = session.cookie;
  const servers = session && session.servers.length ? session.servers : SERVERS;

  const results = await Promise.all(
    servers.map(async (server) => {
      const qs = new URLSearchParams(Object.assign({}, baseParams, { hevc: "0", prefer: server })).toString();
      const data = await fetchJson(`${VIDBOLT}/api/resolve?${qs}`, reqHeaders, 10000);
      const stream = data && typeof data === "object" ? data.stream : null;
      if (!stream || String(stream.server || "").toLowerCase() !== server) return null;
      return { server, stream };
    })
  );

  const out = [];
  const seen = new Set();
  const streamHeaders = {
    "User-Agent": USER_AGENT,
    Referer: `${VIDBOLT}/`,
    Origin: VIDBOLT,
  };

  for (const entry of results) {
    if (!entry) continue;
    const { server, stream } = entry;
    const subtitles = (Array.isArray(stream.subtitles) ? stream.subtitles : [])
      .filter((s) => s && typeof s === "object" && s.url)
      .map((s) => ({
        url: String(s.url),
        lang: String(s.lang || s.label || "und"),
        label: String(s.label || s.lang || "Subtitle"),
      }));

    for (const src of Array.isArray(stream.sources) ? stream.sources : []) {
      const url = src && typeof src === "object" ? src.url : null;
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const quality = String(src.quality || "Auto");
      const serverTitle = server.charAt(0).toUpperCase() + server.slice(1);
      out.push({
        name: `IMDbPlay ${serverTitle} ${quality}`,
        title: `${label ? `${label}\n` : ""}${[
          quality,
          String(src.kind || "").toLowerCase() === "mp4" || /\.mp4(\?|$)/i.test(url) ? "MP4" : "HLS",
          src.language ? String(src.language) : "",
          String(src.hevc).toLowerCase() === "true" ? "HEVC" : "",
        ]
          .filter(Boolean)
          .join(" | ")}`.trim(),
        url,
        quality,
        headers: Object.assign({}, streamHeaders),
        behaviorHints: { proxyHeaders: { request: Object.assign({}, streamHeaders) } },
        subtitles,
      });
    }
  }
  return out;
}

module.exports = { getStreams };
