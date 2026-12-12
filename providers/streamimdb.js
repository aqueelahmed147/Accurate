"use strict";

const SITES = ["https://player.imdb.su", "https://imdb.su", "https://streamimdb.ru"];
const IOS_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const PLAYER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const QUALITY_RE = /\b(2160p|4k|1080p|720p|480p|360p)\b/i;
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

function base64ToBytes(b64) {
  const clean = String(b64 || "").trim();
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(clean, "base64"));
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

class CookieSession {
  constructor() {
    this.cookies = new Map();
  }

  _storeCookies(resp) {
    let rawList = [];
    if (typeof resp.headers.getSetCookie === "function") {
      rawList = resp.headers.getSetCookie();
    } else {
      const single = resp.headers.get("set-cookie");
      if (single) rawList = [single];
    }
    for (const entry of rawList) {
      const pair = String(entry).split(";", 1)[0];
      const eq = pair.indexOf("=");
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  }

  _cookieHeader() {
    if (!this.cookies.size) return "";
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  async getBytes(url, { referer, origin, accept, timeoutMs = 10000 } = {}) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const headers = { "User-Agent": IOS_UA };
      if (referer) headers.Referer = referer;
      if (origin) headers.Origin = origin;
      if (accept) headers.Accept = accept;
      const cookieHdr = this._cookieHeader();
      if (cookieHdr) headers.Cookie = cookieHdr;

      const resp = await fetch(url, {
        headers,
        signal: controller ? controller.signal : undefined,
      });
      this._storeCookies(resp);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return new Uint8Array(await resp.arrayBuffer());
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async getText(url, opts = {}) {
    const bytes = await this.getBytes(url, opts);
    return new TextDecoder().decode(bytes);
  }
}

async function decryptStreamUrls(session, va, encrypted) {
  const wasmBytes = va.wasm ? base64ToBytes(va.wasm) : await session.getBytes(va.wasm_url, { timeoutMs: 8000 });
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const { memory, alloc, decrypt } = instance.exports;
  if (!memory || typeof alloc !== "function" || typeof decrypt !== "function") return [];

  const raw = base64ToBytes(encrypted);
  const ptr = alloc(raw.length) >>> 0;
  new Uint8Array(memory.buffer, ptr, raw.length).set(raw);
  const outLen = decrypt(ptr, raw.length) | 0;
  if (outLen <= 0) return [];
  const text = new TextDecoder().decode(new Uint8Array(memory.buffer, ptr + 12, outLen));
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseToken(text) {
  const t = String(text || "").trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try {
      const j = JSON.parse(t);
      if (typeof j === "string") return j;
      if (j && typeof j === "object") {
        return String(j.token || j.data || j.string || j.result || "");
      }
    } catch {
      return "";
    }
  }
  return t.replace(/^"+|"+$/g, "");
}

async function resolveIdsAndLabel(rawId, isSeries, season, episode) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  let imdb = /^tt\d{7,9}$/.test(id) ? id : "";
  let tmdb = /^\d+$/.test(id) ? id : "";
  let title = "";
  let year = "";

  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
    try {
      if (tmdb) {
        const ep = isSeries ? "tv" : "movie";
        const resp = await fetch(
          `https://api.themoviedb.org/3/${ep}/${tmdb}?api_key=${getTmdbKey()}&append_to_response=external_ids`,
          { signal: controller ? controller.signal : undefined }
        );
        if (resp.ok) {
          const meta = await resp.json();
          title = String(meta.name || meta.title || "");
          year = String(meta.first_air_date || meta.release_date || "").slice(0, 4);
          const extImdb = meta.external_ids && String(meta.external_ids.imdb_id || "");
          if (/^tt\d{7,9}$/.test(extImdb)) imdb = extImdb;
        }
      } else if (imdb) {
        const kind = isSeries ? "series" : "movie";
        const resp = await fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${imdb}.json`, {
          signal: controller ? controller.signal : undefined,
        });
        if (resp.ok) {
          const j = await resp.json();
          const meta = j && j.meta;
          if (meta) {
            title = String(meta.name || "");
            year = String(meta.releaseInfo || meta.year || "").slice(0, 4);
          }
        }
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    // best-effort metadata lookup
  }

  return { imdb, mediaId: imdb || tmdb, title, year };
}

async function streamsFromSite(site, path, imdb, isSeries, season, episode, title, year) {
  const session = new CookieSession();
  const embedUrl = site + path;
  await session.getText(embedUrl, { referer: `${site}/`, timeoutMs: 7000 });

  const handoffText = await session.getText(
    `${site}/embed/va_src.php?path=${encodeURIComponent(path)}`,
    { referer: embedUrl, accept: "application/json", timeoutMs: 7000 }
  );
  const handoff = JSON.parse(handoffText);
  const playerUrl = handoff && typeof handoff === "object" ? handoff.src : null;
  if (!playerUrl) return [];

  const originMatch = String(playerUrl).match(/^https?:\/\/[^/]+/);
  if (!originMatch) return [];
  const playerOrigin = originMatch[0];

  const page = await session.getText(playerUrl, { referer: embedUrl, timeoutMs: 8000 });
  const cfgMatch = page.match(/const\s+CONFIG\s*=\s*(\{[\s\S]*?\});/);
  if (!cfgMatch) return [];
  const cfg = JSON.parse(cfgMatch[1]);
  const apiToken = cfg.apiToken;
  if (!apiToken || cfg.rateLimited) return [];

  const params = new URLSearchParams();
  params.set(cfg.idType === "imdb" ? "imdb" : "tmdb", String(cfg.mediaId));
  params.set("type", String(cfg.mediaType));
  if (cfg.mediaType === "tv") {
    params.set("season", String(cfg.season));
    params.set("episode", String(cfg.episode));
  }
  const apiBase = cfg.streamDataApiUrl || "https://streamdata.vaplayer.ru/api.php";
  const apiUrl = `${apiBase}?${params.toString()}&stream_urls&api_token=${encodeURIComponent(apiToken)}`;

  const dataResp = JSON.parse(
    await session.getText(apiUrl, {
      referer: `${playerOrigin}/`,
      origin: playerOrigin,
      accept: "application/json",
      timeoutMs: 8000,
    })
  );
  if (String(dataResp.status_code) !== "200") return [];
  const data = dataResp.data || {};

  const foundImdb = String(data.imdb_id || "");
  if (imdb && foundImdb && foundImdb !== imdb) return [];
  if (
    isSeries &&
    (String(data.season || season) !== String(season) || String(data.episode || episode) !== String(episode))
  ) {
    return [];
  }

  const encrypted = data.stream_urls;
  const va = dataResp.vp || dataResp.va || {};
  let urls = [];
  if (typeof encrypted === "string") {
    if (!va || typeof va !== "object" || !(va.wasm || va.wasm_url)) return [];
    urls = await decryptStreamUrls(session, va, encrypted);
  } else if (Array.isArray(encrypted)) {
    urls = encrypted.filter((u) => typeof u === "string");
  }

  const fileName = String(data.file_name || "");
  const qMatch = fileName.match(QUALITY_RE);
  const quality = qMatch ? qMatch[1].toLowerCase().replace("4k", "2160p") : "Auto";
  const displayTitle = title || String(data.title || "");
  const label = isSeries
    ? `${displayTitle ? `${displayTitle} ` : ""}S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`
    : displayTitle && year
    ? `${displayTitle} (${year})`
    : displayTitle;

  const subtitles = [];
  for (const sub of Array.isArray(dataResp.default_subs) ? dataResp.default_subs : []) {
    if (sub && typeof sub === "object" && (sub.url || sub.file)) {
      subtitles.push({
        url: String(sub.url || sub.file),
        lang: String(sub.lang || sub.language || "und"),
        label: String(sub.label || sub.lang || "Subtitle"),
      });
    }
  }

  const hostTokens = new Map();
  const out = [];
  let index = 0;
  for (const rawUrl of urls) {
    index += 1;
    if (!rawUrl.startsWith("http")) continue;
    const hostMatch = rawUrl.match(/^https?:\/\/[^/]+/);
    if (!hostMatch) continue;
    const host = hostMatch[0];
    if (!hostTokens.has(host)) {
      try {
        const tokText = await session.getText(
          `${host}/generate.php?api_token=${encodeURIComponent(apiToken)}`,
          { referer: `${playerOrigin}/`, origin: playerOrigin, timeoutMs: 6000 }
        );
        hostTokens.set(host, parseToken(tokText));
      } catch {
        hostTokens.set(host, "");
      }
    }
    const token = hostTokens.get(host);
    if (!token) continue;

    const u = new URL(rawUrl);
    u.searchParams.delete("token");
    u.searchParams.delete("cast_token");
    u.searchParams.append("token", token);

    const streamHeaders = {
      "User-Agent": PLAYER_UA,
      Referer: `${playerOrigin}/`,
      Origin: playerOrigin,
    };
    const fileTail = fileName.split("/").pop();
    out.push({
      name: `StreamIMDB Server ${index} ${quality}`,
      title: `${label ? `${label}\n` : ""}${quality} | HLS${fileTail ? ` | ${fileTail}` : ""}`.trim(),
      url: u.toString(),
      quality,
      headers: streamHeaders,
      behaviorHints: { proxyHeaders: { request: streamHeaders } },
      subtitles,
    });
  }
  return out;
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

  const { imdb, mediaId, title, year } = await resolveIdsAndLabel(tmdbId, isSeries, sNum, eNum);
  if (!mediaId) return [];

  const path = isSeries ? `/embed/tv/${mediaId}/${sNum}/${eNum}` : `/embed/movie/${mediaId}`;

  for (const site of SITES) {
    try {
      const streams = await streamsFromSite(site, path, imdb, isSeries, sNum, eNum, title, year);
      if (streams && streams.length) return streams;
    } catch {
      // try next mirror
    }
  }
  return [];
}

module.exports = { getStreams };
