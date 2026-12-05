"use strict";

const BASE_API = "https://pal.hls.lol/fs/embed";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const REQUEST_HEADERS = {
  "User-Agent": USER_AGENT,
  Origin: "https://atlantic.bz",
  Referer: "https://atlantic.bz/",
};
const STREAM_HEADERS = {
  "User-Agent": USER_AGENT,
  Referer: "https://embedsun.cc/",
};
const TOTAL_TIMEOUT_MS = 12000;
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

function isSafeHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    const host = (u.hostname || "").toLowerCase();
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !host || u.username || u.password) return false;
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return false;
    return host.includes(".");
  } catch {
    return false;
  }
}

function remainingMs(deadline, capMs) {
  const rem = deadline - Date.now();
  return rem > 100 ? Math.min(capMs, rem) : 0;
}

async function fetchPage(url, deadline, headers = REQUEST_HEADERS, capMs = 3500) {
  if (!isSafeHttpUrl(url)) return "";
  const timeout = remainingMs(deadline, capMs);
  if (!timeout) return "";
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : null;
  try {
    const resp = await fetch(url, {
      headers,
      signal: controller ? controller.signal : undefined,
    });
    if (!resp.ok) return "";
    return await resp.text();
  } catch {
    return "";
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resolveTitleAndYear(rawId, isSeries, deadline) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  if (/^tt\d+$/.test(id)) {
    const kind = isSeries ? "series" : "movie";
    const txt = await fetchPage(`https://v3-cinemeta.strem.io/meta/${kind}/${id}.json`, deadline, REQUEST_HEADERS, 2500);
    try {
      const meta = (JSON.parse(txt) || {}).meta || {};
      return {
        title: String(meta.name || ""),
        year: String(meta.releaseInfo || meta.year || "").slice(0, 4),
      };
    } catch {
      return { title: "", year: "" };
    }
  }
  if (/^\d+$/.test(id)) {
    const ep = isSeries ? "tv" : "movie";
    const txt = await fetchPage(
      `https://api.themoviedb.org/3/${ep}/${id}?api_key=${getTmdbKey()}`,
      deadline,
      { "User-Agent": USER_AGENT },
      2500
    );
    try {
      const meta = JSON.parse(txt) || {};
      return {
        title: String(meta.name || meta.title || ""),
        year: String(meta.first_air_date || meta.release_date || "").slice(0, 4),
      };
    } catch {
      return { title: "", year: "" };
    }
  }
  return { title: "", year: "" };
}

async function detectQuality(masterUrl, deadline) {
  const content = await fetchPage(masterUrl, deadline, STREAM_HEADERS, 2000);
  if (!content) return "Auto";
  let maxW = 0;
  let maxH = 0;
  const re = /RESOLUTION=(\d+)x(\d+)/g;
  let m;
  while ((m = re.exec(content)) !== null) {
    maxW = Math.max(maxW, Number(m[1]));
    maxH = Math.max(maxH, Number(m[2]));
  }
  if (maxW >= 3800 || maxH >= 2100) return "4K";
  if (maxW >= 1900 || maxH >= 1000) return "1080p";
  if (maxW >= 1200 || maxH >= 700) return "720p";
  if (maxW >= 700 || maxH >= 400) return "480p";
  return "Auto";
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isTv = isSeriesType(mediaType);
  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  const { title, year } = await resolveTitleAndYear(tmdbId, isTv, deadline);
  if (!title) return [];

  const params = new URLSearchParams({
    title: title.trim(),
    type: isTv ? "tv" : "movie",
  });
  if (year) params.set("year", year.trim());
  if (isTv) {
    params.set("seasonId", String(Number(season) || 1));
    params.set("episodeId", String(Number(episode) || 1));
  }

  const respText = await fetchPage(`${BASE_API}?${params.toString()}`, deadline, REQUEST_HEADERS, 3500);
  if (!respText) return [];
  let data;
  try {
    data = JSON.parse(respText);
  } catch {
    return [];
  }
  if (!data || !data.found || !Array.isArray(data.embeds) || !data.embeds.length) return [];

  const streams = [];
  const seenUrls = new Set();

  for (const embed of data.embeds) {
    if (!remainingMs(deadline, 500)) break;
    if (!embed || typeof embed !== "object") continue;
    const embedName = String(embed.name || "FileSuN").trim();
    const embedUrl = String(embed.url || "").trim();
    if (!isSafeHttpUrl(embedUrl)) continue;

    const embedHtml = await fetchPage(
      embedUrl,
      deadline,
      { "User-Agent": USER_AGENT, Referer: "https://atlantic.bz/" },
      3000
    );
    if (!embedHtml) continue;

    let m3u8Url = null;
    const m = embedHtml.match(/sources:\s*\[\{\s*file:\s*['"]([^'"]+)['"]/);
    if (m && m[1].includes(".m3u8")) {
      m3u8Url = m[1];
    } else {
      const m2 = embedHtml.match(/https?:\/\/[^\s'"<>\\]+master\.m3u8[^\s'"<>\\]*/);
      if (m2) m3u8Url = m2[0];
    }
    if (!m3u8Url || !isSafeHttpUrl(m3u8Url) || seenUrls.has(m3u8Url)) continue;
    seenUrls.add(m3u8Url);

    const subtitles = [];
    const subRe = /['"](https?:\/\/[^\s'"<>\\]+\.(?:vtt|srt)[^\s'"<>\\]*)['"]/g;
    let sm;
    while ((sm = subRe.exec(embedHtml)) !== null) {
      const subUrl = sm[1];
      if (isSafeHttpUrl(subUrl)) {
        const langM = subUrl.match(/_([A-Za-z]+)\.(?:vtt|srt)/);
        const lang = langM ? langM[1] : "Sub";
        subtitles.push({ id: lang.toLowerCase().slice(0, 3), url: subUrl, lang });
      }
    }

    const quality = await detectQuality(m3u8Url, deadline);
    streams.push({
      name: `Atlantic ${quality}`,
      title: `${quality} | Atlantic (${embedName})`,
      url: m3u8Url,
      quality,
      headers: Object.assign({}, STREAM_HEADERS),
      behaviorHints: { proxyHeaders: { request: Object.assign({}, STREAM_HEADERS) } },
      subtitles,
    });

    if (streams.length >= 3) break;
  }

  return streams;
}

module.exports = { getStreams };
