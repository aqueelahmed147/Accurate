"use strict";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "of", "in", "on", "at", "to", "for",
  "with", "by", "from", "as", "is", "it", "its", "part", "vol", "volume",
]);

const NEGATIVE_MOVIE_KEYWORDS = new Set([
  "trailer", "teaser", "promo", "review", "reaction", "explained", "ending",
  "breakdown", "recap", "summary", "clip", "scene", "scenes", "deleted",
  "behind", "making", "interview", "soundtrack", "ost", "song", "songs",
  "music", "lyrics", "remix", "parody", "spoof", "fan", "tribute",
  "gameplay", "walkthrough", "mod", "unboxing", "comparison", "mashup",
  "audition", "bloopers", "gag", "preview", "announcement", "honest", "pitch",
  "shorts", "tiktok", "edit", "status", "whatsapp", "reels", "hindi dubbed review",
  "audio", "jukebox", "bgm", "theme", "ringtone", "karaoke", "cover",
  "tutorial", "how to", "top 10", "facts", "mistakes", "easter eggs",
  "theory", "analysis", "essay", "commentary", "podcast", "talk",
]);

const NEGATIVE_SERIES_KEYWORDS = new Set([
  "trailer", "teaser", "promo", "review", "reaction", "explained", "ending",
  "breakdown", "recap", "summary", "clip", "scene", "scenes", "deleted",
  "behind", "making", "interview", "soundtrack", "ost", "song", "songs",
  "music", "lyrics", "remix", "parody", "spoof", "fan", "tribute",
  "gameplay", "walkthrough", "bloopers", "gag", "preview", "announcement",
  "shorts", "tiktok", "edit", "status", "whatsapp", "reels",
  "audio", "jukebox", "bgm", "theme", "cover", "top 10", "facts",
  "mistakes", "easter eggs", "theory", "analysis", "commentary", "podcast",
]);

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

function parseDuration(lengthStr) {
  if (!lengthStr) return 0;
  const parts = String(lengthStr).trim().split(":").map((p) => parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

function formatDuration(dur) {
  if (dur >= 3600) {
    const h = Math.floor(dur / 3600);
    const m = String(Math.floor((dur % 3600) / 60)).padStart(2, "0");
    const s = String(dur % 60).padStart(2, "0");
    return `${h}:${m}:${s}`;
  }
  const m = Math.floor(dur / 60);
  const s = String(dur % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function isTitleMatch(targetTitle, videoTitle) {
  if (!targetTitle || !videoTitle) return false;
  const cleanTarget = String(targetTitle).toLowerCase().replace(/[^a-z0-9\s]/g, " ");
  const cleanVideo = String(videoTitle).toLowerCase().replace(/[^a-z0-9\s]/g, " ");
  const targetTokens = cleanTarget.split(/\s+/).filter(Boolean).filter((w) => !STOP_WORDS.has(w));
  const videoTokens = new Set(cleanVideo.split(/\s+/).filter(Boolean));
  if (!targetTokens.length) {
    const raw = cleanTarget.split(/\s+/).filter(Boolean);
    return raw.length > 0 && raw.every((t) => videoTokens.has(t));
  }
  const matched = targetTokens.filter((t) => videoTokens.has(t)).length;
  return targetTokens.length === 1 ? matched === 1 : matched / targetTokens.length >= 0.7;
}

async function fetchText(url, timeoutMs = 6000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9" },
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

async function resolveMetadata(rawId, isSeries) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  if (/^tt\d+$/.test(id)) {
    const kind = isSeries ? "series" : "movie";
    const txt = await fetchText(`https://v3-cinemeta.strem.io/meta/${kind}/${id}.json`, 4500);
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
    const txt = await fetchText(`https://api.themoviedb.org/3/${ep}/${id}?api_key=${getTmdbKey()}`, 4500);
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

function collectRenderers(obj, out = []) {
  if (!obj || typeof obj !== "object") return out;
  if (Array.isArray(obj)) {
    for (const item of obj) collectRenderers(item, out);
    return out;
  }
  if (obj.videoRenderer && typeof obj.videoRenderer === "object") {
    out.push(obj.videoRenderer);
  }
  for (const v of Object.values(obj)) collectRenderers(v, out);
  return out;
}

async function searchInnertube(query) {
  const html = await fetchText(`https://www.youtube.com/results?search_query=${encodeURIComponent(query.trim())}`, 6000);
  if (!html) return [];
  const m = html.match(/var\s+ytInitialData\s*=\s*(\{.*?\});\s*<\/script>/s);
  if (!m) return [];
  try {
    const data = JSON.parse(m[1]);
    const renderers = collectRenderers(data);
    const out = [];
    const seen = new Set();
    for (const vr of renderers) {
      const vid = vr.videoId;
      if (!vid || !/^[a-zA-Z0-9_-]{11}$/.test(vid) || seen.has(vid)) continue;
      seen.add(vid);
      const runs = (vr.title && vr.title.runs) || [];
      const title = runs.map((r) => r.text || "").join("") || (vr.title && vr.title.simpleText) || "";
      if (!title) continue;
      const lengthStr = (vr.lengthText && vr.lengthText.simpleText) || "";
      const channel =
        ((vr.ownerText && vr.ownerText.runs && vr.ownerText.runs[0] && vr.ownerText.runs[0].text) ||
          (vr.shortBylineText && vr.shortBylineText.runs && vr.shortBylineText.runs[0] && vr.shortBylineText.runs[0].text) ||
          "YouTube");
      const views = (vr.viewCountText && vr.viewCountText.simpleText) || "";
      const badges = (vr.badges || [])
        .map((b) => b && b.metadataBadgeRenderer && b.metadataBadgeRenderer.label)
        .filter(Boolean);
      const thumbs = (vr.thumbnail && vr.thumbnail.thumbnails) || [];
      const poster = thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      out.push({
        id: vid,
        title,
        length_str: lengthStr,
        duration: parseDuration(lengthStr),
        channel,
        views,
        badges,
        poster,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchInvidious(query) {
  for (const host of ["https://inv.nadeko.net", "https://invidious.nerdvpn.de", "https://yewtu.be"]) {
    const txt = await fetchText(`${host}/api/v1/search?q=${encodeURIComponent(query.trim())}&type=video`, 4000);
    if (!txt) continue;
    try {
      const data = JSON.parse(txt);
      if (!Array.isArray(data)) continue;
      const items = [];
      for (const v of data.slice(0, 15)) {
        const vid = v && v.videoId;
        if (!vid || !/^[a-zA-Z0-9_-]{11}$/.test(vid)) continue;
        const dur = Number(v.lengthSeconds || 0) || 0;
        items.push({
          id: vid,
          title: v.title || "YouTube Video",
          length_str: formatDuration(dur),
          duration: dur,
          channel: v.author || "YouTube",
          views: v.viewCount ? `${v.viewCount} views` : "",
          badges: [],
          poster: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        });
      }
      if (items.length) return items;
    } catch {}
  }
  return [];
}

async function queryVideos(query) {
  let items = await searchInnertube(query);
  if (!items.length) items = await searchInvidious(query);
  return items;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isSeries = isSeriesType(mediaType) || (season != null && episode != null);
  const { title, year } = await resolveMetadata(tmdbId, isSeries);
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return [];

  const rawItems = [];
  const seenIds = new Set();
  const scored = [];

  if (isSeries) {
    const sNum = Number(season) || 1;
    const eNum = Number(episode) || 1;
    const sPad = String(sNum).padStart(2, "0");
    const ePad = String(eNum).padStart(2, "0");
    const queries = [
      `"${cleanTitle}" S${sPad}E${ePad} -review -trailer`,
      `"${cleanTitle}" Season ${sNum} Episode ${eNum} full episode -review`,
      `"${cleanTitle}" Episode ${eNum} full -review`,
      `"${cleanTitle}" S${sPad}E${ePad}`,
      `${cleanTitle} S${sPad}E${ePad}`,
    ];
    for (const q of queries) {
      const items = await queryVideos(q);
      for (const it of items) {
        if (!seenIds.has(it.id)) {
          seenIds.add(it.id);
          rawItems.push(it);
        }
      }
      if (rawItems.length >= 15) break;
    }

    const epRe = new RegExp(`(?:ep|episode|part|e)[\\s._-]*0*${eNum}\\b`, "i");
    const otherEpRe = /(?:ep|episode|e)[\s._-]*0*(\d+)\b/gi;
    const sRe = new RegExp(`(?:s|season)[\\s._-]*0*${sNum}\\b`, "i");
    const otherSRe = /(?:s|season)[\s._-]*0*(\d+)\b/gi;

    for (const it of rawItems) {
      const vTitle = it.title;
      const vLower = vTitle.toLowerCase();
      const dur = it.duration || 0;
      if (dur > 0 && dur < 180) continue;
      if (!isTitleMatch(cleanTitle, vTitle)) continue;
      if (/\breview[a-z]*\b/i.test(vLower) && !cleanTitle.toLowerCase().includes("review")) continue;

      let hasNeg = false;
      for (const neg of NEGATIVE_SERIES_KEYWORDS) {
        if (cleanTitle.toLowerCase().includes(neg)) continue;
        if (new RegExp(`\\b${neg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(vLower)) {
          hasNeg = true;
          break;
        }
      }
      if (hasNeg) continue;

      const foundEps = Array.from(vLower.matchAll(otherEpRe), (m) => Number(m[1]));
      if (!epRe.test(vLower) && foundEps.length && !foundEps.includes(eNum)) continue;

      const foundSeasons = Array.from(vLower.matchAll(otherSRe), (m) => Number(m[1]));
      if (!sRe.test(vLower) && foundSeasons.length && !foundSeasons.includes(sNum)) continue;

      let score = epRe.test(vLower) ? 50 : 10;
      if (sRe.test(vLower)) score += 30;
      if (["full episode", "full ep", "complete episode"].some((k) => vLower.includes(k))) score += 20;
      if (dur >= 600) score += 15;
      if ((it.badges || []).some((b) => b === "4K" || b === "HD")) score += 10;
      scored.push([score, it]);
    }
  } else {
    const queries = [];
    if (year) queries.push(`"${cleanTitle}" ${year} full movie -review -trailer`);
    queries.push(`"${cleanTitle}" full movie -review -trailer`);
    queries.push(`"${cleanTitle}" full length -review`);
    if (year) queries.push(`"${cleanTitle}" ${year} full movie`);
    queries.push(`"${cleanTitle}" full movie`);
    queries.push(`${cleanTitle} full movie`);

    for (const q of queries) {
      const items = await queryVideos(q);
      for (const it of items) {
        if (!seenIds.has(it.id)) {
          seenIds.add(it.id);
          rawItems.push(it);
        }
      }
      if (rawItems.length >= 15) break;
    }

    const tWordsRaw = cleanTitle.toLowerCase().match(/\b[a-z0-9]+\b/g) || [];
    const tWords = tWordsRaw.filter((w) => !STOP_WORDS.has(w));
    const tSet = new Set(tWords.length ? tWords : tWordsRaw);

    for (const it of rawItems) {
      const vTitle = it.title;
      const vLower = vTitle.toLowerCase();
      const dur = it.duration || 0;
      if (dur > 0 && dur < 1800) continue;
      if (!isTitleMatch(cleanTitle, vTitle)) continue;
      if (/\breview[a-z]*\b/i.test(vLower) && !cleanTitle.toLowerCase().includes("review")) continue;

      let hasNeg = false;
      for (const neg of NEGATIVE_MOVIE_KEYWORDS) {
        if (cleanTitle.toLowerCase().includes(neg)) continue;
        if (new RegExp(`\\b${neg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(vLower)) {
          hasNeg = true;
          break;
        }
      }
      if (hasNeg) continue;

      const vWords = new Set(vLower.match(/\b[a-z0-9]+\b/g) || []);
      let overlap = 0;
      for (const w of tSet) if (vWords.has(w)) overlap++;
      if (tSet.size > 0 && overlap / tSet.size < 0.35) continue;

      let score = tSet.size > 0 ? Math.floor(40 * (overlap / tSet.size)) : 0;
      if (year && vTitle.includes(year)) score += 25;
      else if (year) {
        const otherYears = vTitle.match(/\b(?:19|20)\d{2}\b/g) || [];
        if (otherYears.length && !otherYears.includes(year)) score -= 20;
      }
      if (["full movie", "full length", "complete movie", "entire movie"].some((k) => vLower.includes(k))) score += 20;
      if (dur >= 3600) score += 20;
      if (dur >= 4800) score += 10;
      if ((it.badges || []).some((b) => b === "4K" || b === "HD")) score += 10;
      scored.push([score, it]);
    }
  }

  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, 8).map(([, it]) => {
    let quality = "1080p";
    if ((it.badges || []).some((b) => String(b).toLowerCase().includes("4k")) || it.title.toLowerCase().includes("4k")) {
      quality = "4K";
    } else if (it.title.includes("720")) {
      quality = "720p";
    }
    const fn =
      isSeries && season != null && episode != null
        ? `${cleanTitle}.S${String(Number(season)).padStart(2, "0")}E${String(Number(episode)).padStart(2, "0")}.mp4`
        : `${cleanTitle}${year ? ` (${year})` : ""}.mp4`;
    const lengthStr = it.length_str || "Full Video";
    const titleLine = `YouTube • ${it.channel || "YouTube"} • ${lengthStr}${it.views ? ` • ${it.views}` : ""}`;
    return {
      name: `YouTube [${quality}]`,
      title: `${titleLine}\n${it.title}`,
      url: `https://www.youtube.com/watch?v=${it.id}`,
      ytId: it.id,
      quality,
      size: lengthStr,
      behaviorHints: { filename: fn, notWebReady: false },
    };
  });
}

module.exports = { getStreams };
