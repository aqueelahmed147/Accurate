"use strict";

const DEFAULT_TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.bittor.pw:1337/announce",
  "udp://public.popcorn-tracker.org:6969/announce",
  "udp://tracker.dler.org:6969/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://open.demonii.si:1337/announce",
  "http://tracker.openbittorrent.com:80/announce",
];

const YTS_BASES = [
  "https://movies-api.accel.li/api/v2",
  "https://yts.mx/api/v2",
  "https://yts.bz/api/v2",
  "https://yts.gg/api/v2",
];

const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

function buildMagnet(infoHash, title) {
  const dn = encodeURIComponent(title || "Movie");
  const trs = DEFAULT_TRACKERS.map((t) => `tr=${encodeURIComponent(t)}`).join("&");
  return `magnet:?xt=urn:btih:${infoHash}&dn=${dn}&${trs}`;
}

async function fetchJson(url, timeoutMs = 6000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json, */*" },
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

async function resolveImdbAndMeta(rawId, isSeries) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();
  if (/^tt\d+$/.test(id)) return { imdb: id, title: "", year: "" };
  if (!/^\d+$/.test(id)) return { imdb: "", title: "", year: "" };

  const endpoint = isSeries ? "tv" : "movie";
  const meta = await fetchJson(
    `https://api.themoviedb.org/3/${endpoint}/${id}?api_key=${getTmdbKey()}&append_to_response=external_ids`,
    5000
  );
  if (!meta || typeof meta !== "object") return { imdb: "", title: "", year: "" };
  const imdb = meta.external_ids && /^tt\d+$/.test(String(meta.external_ids.imdb_id || ""))
    ? String(meta.external_ids.imdb_id)
    : "";
  const title = String(meta.name || meta.title || "");
  const year = String(meta.first_air_date || meta.release_date || "").slice(0, 4);
  return { imdb, title, year };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isSeries = isSeriesType(mediaType);
  const { imdb: cleanImdb, title, year } = await resolveImdbAndMeta(tmdbId, isSeries);
  if (!cleanImdb) return [];

  if (!isSeries) {
    for (const base of YTS_BASES) {
      const data = await fetchJson(`${base}/list_movies.json?query_term=${encodeURIComponent(cleanImdb)}`, 6000);
      if (!data || data.status !== "ok") continue;
      const movies = data.data && Array.isArray(data.data.movies) ? data.data.movies : [];
      if (!movies.length) continue;

      const movie = movies[0];
      const movieTitle = movie.title || title || "Movie";
      const movieYear = movie.year || year || "";
      const torrents = Array.isArray(movie.torrents) ? movie.torrents : [];
      const streams = [];

      for (const t of torrents) {
        const hash = String(t.hash || "").trim().toLowerCase();
        if (!hash) continue;
        const quality = String(t.quality || "HD");
        const qType = String(t.type || "");
        const size = String(t.size || "");
        const seeds = parseInt(t.seeds || 0, 10) || 0;

        const details = [quality];
        if (qType) details.push(qType.toUpperCase());
        if (size) details.push(size);

        const dn = `${movieTitle} (${movieYear}) [${quality}] [YTS]`;
        const magnet = buildMagnet(hash, dn);

        streams.push({
          name: `YTS ${quality}`,
          title: `${details.join(" | ")} | 👤 ${seeds}`,
          url: magnet,
          infoHash: hash,
          magnet,
          quality,
          size,
          seeders: seeds,
        });
      }
      if (streams.length) return streams;
    }
  }

  // Popcorn Time API (fusme.link) fallback
  const actualMedia = isSeries ? "show" : "movie";
  const data = await fetchJson(
    `https://fusme.link/${actualMedia}/${encodeURIComponent(cleanImdb)}?locale=en&contentLocale=en`,
    6000
  );
  if (!data || typeof data !== "object") return [];
  let torrentsDict = {};
  if (isSeries) {
    // Shows: torrents live on each episode, keyed by quality ("0" duplicates the best one).
    const sNum = parseInt(season, 10);
    const eNum = parseInt(episode, 10);
    const ep = (Array.isArray(data.episodes) ? data.episodes : []).find(
      (e) => e && parseInt(e.season, 10) === sNum && parseInt(e.episode, 10) === eNum
    );
    torrentsDict = Object.assign({}, (ep && ep.torrents) || {});
    delete torrentsDict["0"];
  } else {
    torrentsDict = (data.torrents && data.torrents.en) || {};
  }
  const streams = [];
  for (const [qual, item] of Object.entries(torrentsDict)) {
    if (!item || typeof item !== "object") continue;
    const magnet = String(item.url || "").replace(/&amp;/g, "&");
    const hMatch = magnet.match(/xt=urn:btih:([a-fA-F0-9]{40})/i);
    const infoHash = hMatch ? hMatch[1].toLowerCase() : "";
    if (!infoHash && !magnet) continue;

    const filesize = String(item.filesize || "");
    const seeders = parseInt(item.seed || item.seeds || 0, 10) || 0;
    const provider = String(item.provider || "Popcorn");
    const fileName = String(item.file || "");
    const stream = {
      name: `${provider} ${qual}`,
      title: `${fileName || item.title || qual}\n${qual} | 👤 ${seeders}${filesize ? ` | ${filesize}` : ""}`,
      url: magnet,
      infoHash,
      magnet,
      quality: qual,
      size: filesize,
      seeders,
    };
    // Season packs: tell the player which file inside the torrent is this episode.
    if (fileName) {
      stream.filename = fileName;
      stream.behaviorHints = { filename: fileName };
    }
    streams.push(stream);
  }
  return streams;
}

module.exports = { getStreams };
