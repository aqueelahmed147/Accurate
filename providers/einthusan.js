"use strict";
// Einthusan provider for Nuvio / PopcornBox.
//
// Streams come from the Einthusan Stremio addon (einthusan.asaddon.com), one
// addon path per language, looked up by the title's IMDb ID (from TMDB).
// The addon answers with direct einthusan.io CDN links such as
//   https://cdn1.einthusan.io/d/etv/content/D0449.mp4?e=...&md5=...
// Those links are used as they are: the old rebuilt forms
// (/etv/content/D....mp4 and cdn2 /etv/content/B....mp4) answer 404 since
// Dec 2026, which is why every stream of the previous version failed.

const EINTHUSAN_BASE = "https://einthusan.asaddon.com";
const FALLBACK_TMDB_KEY = "439c478a771f35c05022f9feabcca01c";
const PROVIDER_NAME = "Einthusan";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const DEFAULT_HEADERS = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

// Setting key -> addon language path. Keys are unchanged from earlier
// versions so saved settings keep working.
const LANGUAGES = {
  langHindi: { path: "hindi", label: "Hindi 🇮🇳" },
  langTamil: { path: "tamil", label: "Tamil 🇮🇳" },
  langTelugu: { path: "telugu", label: "Telugu 🇮🇳" },
  langMalayalam: { path: "malayalam", label: "Malayalam 🇮🇳" },
  langKannada: { path: "kannada", label: "Kannada 🇮🇳" },
  langBengali: { path: "bengali", label: "Bengali 🇧🇩" },
};
const LANGUAGE_ORDER = ["hindi", "tamil", "telugu", "malayalam", "kannada", "bengali"];
const QUALITY_RANK = { "4K": 5, "2160p": 5, "1440p": 4, "1080p": 3, "720p": 2, "480p": 1, "360p": 0 };

async function onSettings() {
  const items = [{ type: "header", label: "Language Preferences" }];
  for (const key of Object.keys(LANGUAGES)) {
    items.push({ type: "toggle", key, label: "Enable " + LANGUAGES[key].label, defaultValue: true });
  }
  return items;
}

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 9000) : null;
  try {
    return await fetch(url, Object.assign({}, options || {}, controller ? { signal: controller.signal } : {}));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getTmdbMeta(tmdbId, isTv) {
  const kind = isTv ? "tv" : "movie";
  const url =
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + getTmdbKey() +
    "&append_to_response=external_ids";
  try {
    const resp = await fetchWithTimeout(url, {}, 6000);
    if (!resp.ok) return null;
    return await resp.json();
  } catch (_e) {
    return null;
  }
}

function isProxyUrl(url) {
  const s = String(url || "");
  return s.includes("workers.dev") || /[?&]url=/.test(s);
}

// Some addon links go through a redirector; follow it to the media URL
// without downloading the media itself.
async function resolveProxyUrl(url) {
  try {
    const resp = await fetchWithTimeout(url, { headers: Object.assign({}, DEFAULT_HEADERS, { Referer: url }) }, 8000);
    const finalUrl = resp.url || url;
    if ([".m3u8", ".mp4", ".mkv"].some((ext) => finalUrl.includes(ext))) {
      if (resp.body && resp.body.cancel) resp.body.cancel().catch(() => {});
      return finalUrl;
    }
    const type = resp.headers.get("content-type") || "";
    if (type.includes("text/plain")) return (await resp.text()).trim();
    if (type.includes("application/json")) {
      const j = await resp.json();
      return (j && (j.url || j.stream || j.link)) || null;
    }
    return finalUrl;
  } catch (_e) {
    return null;
  }
}

async function fetchAddonStreams(url) {
  try {
    const resp = await fetchWithTimeout(url, { headers: { "User-Agent": UA } }, 9000);
    if (!resp.ok) return [];
    const data = await resp.json();
    const streams = data && Array.isArray(data.streams) ? data.streams : [];
    return streams.filter((s) => s && typeof s.url === "string" && s.url.startsWith("https"));
  } catch (_e) {
    return [];
  }
}

// The addon's stream title reads like "🍿 3 Idiots (2009)\n🌐 Hindi\n💾 1.63 GB\n📺 1080p".
function qualityAndSize(raw) {
  const text = [raw.title, raw.name, raw.description].filter(Boolean).join("\n");
  const q = text.match(/\b(2160p|4k|1440p|1080p|720p|480p|360p)\b/i);
  const quality = q ? (q[1].toLowerCase() === "4k" ? "4K" : q[1].toLowerCase()) : "HD";
  const sz = text.match(/(\d+(?:\.\d+)?\s*(?:GB|MB))/i);
  return { quality, size: sz ? sz[1].toUpperCase().replace(/\s+/, " ") : "" };
}

function pad2(n) {
  return String(parseInt(n == null ? 0 : n, 10) || 0).padStart(2, "0");
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isTv = mediaType === "tv" || mediaType === "series";
  try {
    const settings = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) || {};
    const languages = Object.keys(LANGUAGES)
      .filter((key) => settings[key] !== false)
      .map((key) => LANGUAGES[key]);
    if (!languages.length) return [];

    const meta = await getTmdbMeta(tmdbId, isTv);
    if (!meta) return [];
    const imdbId = (meta.external_ids && meta.external_ids.imdb_id) || meta.imdb_id;
    if (!imdbId) return []; // ID only: the addon is keyed by IMDb ID

    const title = meta.title || meta.name || "";
    const year = String(meta.release_date || meta.first_air_date || "").slice(0, 4);
    const label = isTv
      ? title + " S" + pad2(season || 1) + "E" + pad2(episode || 1)
      : title + (year ? " (" + year + ")" : "");
    const suffix = isTv
      ? "/stream/series/" + imdbId + ":" + pad2(season || 1) + ":" + pad2(episode || 1) + ".json"
      : "/stream/movie/" + imdbId + ".json";

    const perLanguage = await Promise.all(
      languages.map(async (lang) => {
        const out = [];
        for (const raw of await fetchAddonStreams(EINTHUSAN_BASE + "/" + lang.path + suffix)) {
          if (raw.externalUrl || raw.url.includes("github.com")) continue;
          const url = isProxyUrl(raw.url) ? await resolveProxyUrl(raw.url) : raw.url;
          if (!url || !/^https?:\/\//.test(url)) continue;
          const { quality, size } = qualityAndSize(raw);
          const fmt = url.toLowerCase().includes(".m3u8") ? "HLS" : "MP4";
          const details = [quality, lang.label, fmt, size].filter(Boolean).join(" | ");
          out.push({
            name: PROVIDER_NAME + " | " + quality + " | " + lang.label,
            title: (label ? label + "\n" : "") + details,
            description: (label ? label + "\n" : "") + details,
            url,
            quality,
            size,
            headers: { "User-Agent": UA },
            langKey: lang.path,
            behaviorHints: raw.behaviorHints || {},
          });
        }
        return out;
      })
    );

    const seen = new Set();
    const streams = [];
    for (const s of [].concat(...perLanguage)) {
      if (seen.has(s.url)) continue;
      seen.add(s.url);
      streams.push(s);
    }
    streams.sort((a, b) => {
      const la = LANGUAGE_ORDER.indexOf(a.langKey), lb = LANGUAGE_ORDER.indexOf(b.langKey);
      if (la !== lb) return (la < 0 ? 99 : la) - (lb < 0 ? 99 : lb);
      return (QUALITY_RANK[b.quality] || 0) - (QUALITY_RANK[a.quality] || 0);
    });
    return streams;
  } catch (e) {
    console.error("[Einthusan] " + (e && e.message ? e.message : e));
    return [];
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams, onSettings };
} else {
  globalThis.getStreams = getStreams;
  globalThis.onSettings = onSettings;
}
