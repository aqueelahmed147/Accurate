"use strict";
// NetMirror provider for Nuvio / PopcornBox (port of PopcornBox's netmirror.py).
//
// Flow:
//   1. TMDB -> title, year, IMDb ID.
//   2. https://netmirror.live/search?q=<title> -> cards (/watch/<slug>-<sid>?dp=<dp>).
//   3. Each candidate's /play/<sid>?dp=..[&se=&ep=] page carries data-tmdbid /
//      data-imdb; a card is used ONLY if one of them equals the requested ID.
//   4. /api/variants-tmdb/... lists dubbed audio versions (Hindi, Tamil, ...).
//   5. /api/embed-tmdb/<tmdb>?type=..&se=&ep=&sid=&dp=&et=[&dub=&dubdp=] -> MP4 files
//      on MovieBox's CDN (*.hakunaymatata.com), which needs its own Referer.
//
// netmirror.live is DNS-blocked by some ISPs; PopcornBox's DNS-over-HTTPS
// option gets around that.

const BASE_URL = "https://netmirror.live";
const FALLBACK_TMDB_KEY = "68e094699525b18a70bab2f86b1fa706";
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
// The MovieBox CDN behind NetMirror answers 429 unless it sees this Referer
// (NetMirror's own browser extension sets it; it skips bcdnt.*).
const CDN_REFERER = "https://movieboxonline.net/";
const DUB_LANGUAGES = ["hindi", "tamil", "telugu", "malayalam", "kannada", "bengali", "marathi", "punjabi", "english"];
const LANGUAGE_NAMES = {
  en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", kn: "Kannada",
  bn: "Bengali", mr: "Marathi", pa: "Punjabi", gu: "Gujarati", ur: "Urdu", ko: "Korean",
  ja: "Japanese", zh: "Chinese", es: "Spanish", fr: "French", de: "German", it: "Italian",
  pt: "Portuguese", ru: "Russian", tr: "Turkish", ar: "Arabic", th: "Thai", id: "Indonesian",
};

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 12000) : null;
  try {
    return await fetch(url, Object.assign({}, options || {}, controller ? { signal: controller.signal } : {}));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getText(url, referer, timeoutMs) {
  const resp = await fetchWithTimeout(url, { headers: { "User-Agent": UA, Referer: referer || BASE_URL + "/" } }, timeoutMs);
  if (!resp.ok) throw new Error("HTTP " + resp.status);
  return resp.text();
}

function unescapeHtml(s) {
  return String(s || "")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseAttrs(tag) {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)(?:="([^"]*)"|='([^']*)')?/g;
  let m;
  while ((m = re.exec(tag))) attrs[m[1]] = unescapeHtml(m[2] != null ? m[2] : m[3] || "");
  return attrs;
}

// Search result cards: [{href, title, year, type}]
function parseCards(html) {
  const out = [];
  const seen = new Set();
  const re = /<a\s+class="(?:c-img )?js-card"([^>]*)>/gi;
  let m;
  while ((m = re.exec(html))) {
    const a = parseAttrs(m[1]);
    const href = (a.href || "").trim();
    if (!href.startsWith("/watch/")) continue;
    const sid = (a["data-id"] || "").trim();
    if (sid && seen.has(sid)) continue;
    if (sid) seen.add(sid);
    if (!(a["data-title"] || "").trim()) continue;
    out.push({ href, title: a["data-title"].trim(), year: (a["data-year"] || "").trim(), type: (a["data-type"] || "movie").toLowerCase() });
  }
  return out;
}

function watchToPlayUrl(href, season, episode) {
  const u = new URL(href, BASE_URL);
  const m = u.pathname.replace(/\/+$/, "").match(/-(\d+)$/);
  if (!m) return null;
  const params = [];
  const dp = u.searchParams.get("dp");
  if (dp) params.push("dp=" + encodeURIComponent(dp));
  if (season != null && episode != null) params.push("se=" + parseInt(season, 10), "ep=" + parseInt(episode, 10));
  return BASE_URL + "/play/" + m[1] + (params.length ? "?" + params.join("&") : "");
}

function parsePlayPage(html) {
  const attr = (name) => {
    const m = html.match(new RegExp("data-" + name + "=[\"']([^\"']*)[\"']"));
    return m ? unescapeHtml(m[1]).trim() : "";
  };
  return {
    tmdbId: attr("tmdbid"), imdbId: attr("imdb"), type: attr("type") || "movie", title: attr("title"),
    et: attr("et"), proxyBase: attr("proxy-base"), lang: attr("lang"),
  };
}

// "gajab-raat-english-w4IGTLiOfF8" names the English dub (the word before the code).
function languageFromDetailPath(path) {
  const parts = String(path || "").toLowerCase().split("-");
  if (parts.length > 2 && DUB_LANGUAGES.includes(parts[parts.length - 2])) {
    const w = parts[parts.length - 2];
    return w.charAt(0).toUpperCase() + w.slice(1);
  }
  return "";
}

function needsCdnReferer(url) {
  const m = String(url).match(/^https?:\/\/([^/?#]+)/i);
  const host = m ? m[1].toLowerCase() : "";
  return host.endsWith("hakunaymatata.com") && !host.startsWith("bcdnt.");
}

function formatSize(bytes) {
  const n = Number(bytes);
  if (!n || n <= 0) return "";
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB";
  return Math.round(n / 1048576) + " MB";
}

async function probeOk(url, referer) {
  try {
    const resp = await fetchWithTimeout(url, { headers: { "User-Agent": UA, Referer: referer, Range: "bytes=0-1" } }, 5000);
    if (resp.body && resp.body.cancel) resp.body.cancel().catch(() => {});
    return resp.status === 200 || resp.status === 206;
  } catch (_e) {
    return false;
  }
}

async function getTmdbMeta(tmdbId, isTv) {
  try {
    const resp = await fetchWithTimeout(
      "https://api.themoviedb.org/3/" + (isTv ? "tv" : "movie") + "/" + tmdbId + "?api_key=" + getTmdbKey() +
        "&append_to_response=external_ids",
      {},
      6000
    );
    if (!resp.ok) return null;
    const d = await resp.json();
    return {
      title: d.title || d.name || "",
      originalTitle: d.original_title || d.original_name || "",
      year: String(d.release_date || d.first_air_date || "").slice(0, 4),
      imdbId: (d.external_ids && d.external_ids.imdb_id) || d.imdb_id || "",
    };
  } catch (_e) {
    return null;
  }
}

// Finds the title's play page, proven by its TMDB or IMDb ID.
async function findPlayContext(meta, tmdbId, season, episode) {
  const queries = [meta.title];
  if (meta.originalTitle && meta.originalTitle !== meta.title) queries.push(meta.originalTitle);
  const tried = new Set();
  for (const q of queries) {
    let cards;
    try {
      cards = parseCards(await getText(BASE_URL + "/search?q=" + encodeURIComponent(q.trim()), null, 12000));
    } catch (_e) {
      continue;
    }
    for (const card of cards.slice(0, 5)) {
      const playUrl = watchToPlayUrl(card.href, season, episode);
      if (!playUrl || tried.has(playUrl)) continue;
      tried.add(playUrl);
      let info;
      try {
        info = parsePlayPage(await getText(playUrl, null, 12000));
      } catch (_e) {
        continue;
      }
      if (info.tmdbId === String(tmdbId) || (meta.imdbId && info.imdbId === meta.imdbId)) {
        const u = new URL(playUrl);
        return { playUrl, sid: u.pathname.replace(/\/+$/, "").split("/").pop(), dp: u.searchParams.get("dp") || "", info };
      }
    }
  }
  return null;
}

async function dubVariants(ctx, isTv, se, ep) {
  const url =
    BASE_URL + "/api/variants-tmdb/" + (isTv ? "tv" : "movie") + "/" + ctx.info.tmdbId +
    "?se=" + se + "&ep=" + ep + "&sid=" + encodeURIComponent(ctx.sid) + "&dp=" + encodeURIComponent(ctx.dp);
  try {
    const data = JSON.parse(await getText(url, ctx.playUrl, 10000));
    const out = [];
    for (const v of data.variants || []) {
      const vid = String(v.dubSubjectId || ""), vdp = String(v.detailPath || "");
      const m = String(v.language || "").match(/^\s*(.+?)\s+dub\s*$/i);
      if (!vid || !vdp || !m || vid === ctx.sid) continue;
      const lang = m[1].trim().toLowerCase();
      if (DUB_LANGUAGES.includes(lang)) out.push({ vid, vdp, lang: lang.charAt(0).toUpperCase() + lang.slice(1) });
    }
    return out;
  } catch (_e) {
    return [];
  }
}

// Streams for one audio: the title's own (dub = null) or a dub {vid, vdp}.
async function streamsForAudio(ctx, isTv, se, ep, label, language, dub, dubNames) {
  const info = ctx.info;
  let url =
    BASE_URL + "/api/embed-tmdb/" + info.tmdbId + "?type=" + (isTv ? "tv" : "movie") + "&se=" + se + "&ep=" + ep +
    (dub ? "&dub=" + encodeURIComponent(dub.vid) + "&dubdp=" + encodeURIComponent(dub.vdp) : "") +
    "&sid=" + encodeURIComponent(ctx.sid) + "&dp=" + encodeURIComponent(ctx.dp) + "&et=" + encodeURIComponent(info.et);
  let data;
  try {
    data = JSON.parse(await getText(url, ctx.playUrl, 12000));
  } catch (_e) {
    return { served: "", streams: [] };
  }
  if (!data.ok || !Array.isArray(data.streams) || !data.streams.length) return { served: "", streams: [] };
  const served = String(data.subjectId || "");
  // A dub the site can't find falls back to the original audio: not listed twice.
  if (dub && served && served !== dub.vid) return { served: "", streams: [] };
  if (!dub) {
    const fromPath = languageFromDetailPath(data.detailPath || (served === "" || served === ctx.sid ? ctx.dp : ""));
    if (served && served !== ctx.sid) language = dubNames[served] || fromPath;
    else if (fromPath) language = fromPath;
  }

  const proxyBase = info.proxyBase || BASE_URL + "/api/proxy/video";
  const subtitles = [];
  for (const cap of data.captions || []) {
    if (!cap || !cap.url) continue;
    subtitles.push({ url: cap.url.startsWith("/") ? BASE_URL + cap.url : cap.url, lang: cap.lang || "en", label: cap.name || cap.lang || "Subtitle" });
  }

  const candidates = [];
  for (const s of data.streams) {
    if (!s || !s.url) continue;
    const size = parseInt(s.size || 0, 10) || 0;
    if (size > 0 && size < 5 * 1024 * 1024) continue; // the site sometimes lists a broken stub file
    const quality = s.resolution ? s.resolution + "p" : "720p";
    let finalUrl, referer;
    if (needsCdnReferer(s.url)) {
      finalUrl = s.url; // the site's proxies get 429 from this CDN; play it directly
      referer = CDN_REFERER;
    } else if (!data.direct && data.sig) {
      finalUrl = proxyBase.replace(/\/+$/, "") + (proxyBase.startsWith("http") ? "/?" : "?") +
        "url=" + encodeURIComponent(s.url) + "&exp=" + data.exp + "&sig=" + encodeURIComponent(String(data.sig));
      referer = BASE_URL + "/";
    } else {
      finalUrl = s.url;
      referer = BASE_URL + "/";
    }
    candidates.push({ quality, size: formatSize(size), url: finalUrl, referer });
  }
  if (!candidates.length) return { served: "", streams: [] };
  // The best file must answer, or the links are rate-limited / expired.
  const best = candidates[candidates.length - 1];
  if (!(await probeOk(best.url, best.referer))) return { served: "", streams: [] };

  const streams = candidates.reverse().map((c) => {
    const details = [c.quality, language, "MP4", c.size].filter(Boolean).join(" | ");
    return {
      name: "NetMirror " + c.quality + (language ? " (" + language + ")" : ""),
      title: label + "\n" + details,
      url: c.url,
      quality: c.quality,
      size: c.size || undefined,
      headers: { "User-Agent": UA, Referer: c.referer },
      subtitles,
    };
  });
  return { served: served || (dub ? dub.vid : ctx.sid), streams };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isTv = mediaType === "tv" || mediaType === "series";
  try {
    const id = String(tmdbId || "").trim().replace(/^tmdb[:/]/i, "").split(":")[0];
    if (!/^\d+$/.test(id)) return [];
    if (isTv && (season == null || episode == null)) return [];
    const meta = await getTmdbMeta(id, isTv);
    if (!meta || !meta.title) return [];

    const ctx = await findPlayContext(meta, id, isTv ? season : null, isTv ? episode : null);
    if (!ctx || !ctx.info.tmdbId || !ctx.info.et || !ctx.sid || !ctx.dp) return [];

    const se = isTv ? parseInt(season, 10) || 1 : 1;
    const ep = isTv ? parseInt(episode, 10) || 1 : 1;
    const label = isTv
      ? (ctx.info.title || meta.title) + " S" + String(se).padStart(2, "0") + "E" + String(ep).padStart(2, "0")
      : (ctx.info.title || meta.title) + (meta.year ? " (" + meta.year + ")" : "");

    const dubs = await dubVariants(ctx, isTv, se, ep);
    const dubNames = {};
    for (const d of dubs) dubNames[d.vid] = d.lang;
    const original = LANGUAGE_NAMES[String(ctx.info.lang || "").toLowerCase()] || "";
    const results = await Promise.all(
      [streamsForAudio(ctx, isTv, se, ep, label, original, null, dubNames)].concat(
        dubs.map((d) => streamsForAudio(ctx, isTv, se, ep, label, d.lang, d, dubNames))
      )
    );
    // One file once: the default and a dub can be the same file.
    const out = [];
    const seen = new Set();
    for (const r of results) {
      if (r.served && seen.has(r.served)) continue;
      seen.add(r.served);
      out.push(...r.streams);
    }
    return out;
  } catch (e) {
    console.error("[NetMirror] " + (e && e.message ? e.message : e));
    return [];
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams };
} else {
  globalThis.getStreams = getStreams;
}
