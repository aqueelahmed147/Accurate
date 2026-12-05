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

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

async function fetchJson(url, timeoutMs = 8000) {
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

async function resolveImdbId(rawId, isSeries) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();
  if (/^tt\d+$/.test(id)) return id;
  if (!/^\d+$/.test(id)) return "";

  const endpoint = isSeries ? "tv" : "movie";
  const ext = await fetchJson(
    `https://api.themoviedb.org/3/${endpoint}/${id}/external_ids?api_key=${getTmdbKey()}`,
    5000
  );
  if (ext && /^tt\d+$/.test(String(ext.imdb_id || ""))) {
    return String(ext.imdb_id);
  }
  const meta = await fetchJson(
    `https://api.themoviedb.org/3/${endpoint}/${id}?api_key=${getTmdbKey()}&append_to_response=external_ids`,
    5000
  );
  const imdb = meta && meta.external_ids && String(meta.external_ids.imdb_id || "");
  return /^tt\d+$/.test(imdb) ? imdb : "";
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isSeries = isSeriesType(mediaType);
  if (isSeries && (season == null || episode == null)) return [];

  const targetImdb = await resolveImdbId(tmdbId, isSeries);
  if (!targetImdb) return [];

  const endpoint = isSeries
    ? `https://torrentio.strem.fun/stream/series/${targetImdb}:${Number(season)}:${Number(episode)}.json`
    : `https://torrentio.strem.fun/stream/movie/${targetImdb}.json`;

  const data = await fetchJson(endpoint, 10000);
  const rawStreams = data && Array.isArray(data.streams) ? data.streams : [];
  if (!rawStreams.length) return [];

  const trackerQuery = DEFAULT_TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join("");
  const out = [];

  for (const s of rawStreams) {
    if (!s || typeof s !== "object" || !s.infoHash) continue;
    const infoHash = String(s.infoHash).trim();
    const sName = String(s.name || "Torrentio");
    const sTitle = String(s.title || "");
    const fileIdx = s.fileIdx != null ? s.fileIdx : 0;

    let seeds = 0;
    const seedsM = sTitle.match(/👤\s*(\d+)/);
    if (seedsM) seeds = parseInt(seedsM[1], 10) || 0;

    let size = "";
    const sizeM = sTitle.match(/💾\s*([\d.]+\s*[KMGT]B)/i);
    if (sizeM) size = sizeM[1];

    const firstLine = (sTitle.split(/\r?\n/)[0] || sName).trim();
    const magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(firstLine)}${trackerQuery}`;

    const combined = `${sName} ${sTitle}`.toLowerCase();
    let quality = "1080p";
    if (combined.includes("2160p") || combined.includes("4k")) quality = "2160p";
    else if (combined.includes("1080p")) quality = "1080p";
    else if (combined.includes("720p")) quality = "720p";
    else if (combined.includes("480p")) quality = "480p";

    out.push({
      name: `Torrentio ${quality}`,
      title: sTitle || `Torrentio ${quality}`,
      url: magnet,
      magnet,
      infoHash,
      fileIdx,
      seeders: seeds,
      size,
      quality,
      behaviorHints: s.behaviorHints && typeof s.behaviorHints === "object" ? s.behaviorHints : {},
    });
  }
  return out;
}

module.exports = { getStreams };
