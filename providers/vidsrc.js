"use strict";

// VidSrc provider for Nuvio / PopcornBox — rewritten for the 2026-12 vidsrc player.
//
// Flow (vidsrc.me / vidsrc.net etc. now redirect to vidsrc.sh):
//   1. GET  {site}/vs_src.php?type=..&id=..           -> {src: <player host>/embed/...?vs=<gate>}
//   2. GET  <src>                                      -> window.CFG.playerUrl
//   3. GET  <player host><playerUrl>                   -> window.CONFIG {api|streamBase, apiToken}
//   4. GET  data API &stream_urls&api_token=..          -> {data.stream_urls (ChaCha20, base64), vs.wasm_url}
//   5. decrypt stream_urls with the per-window WASM module (exports alloc/decrypt/memory)
//   6. GET  <stream host>/generate.php?api_token=..    -> playback token, appended as ?token=

const SITES = ["https://vidsrc.sh", "https://vidsrc.me"];
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const QUALITY_RE = /\b(2160p|4k|1080p|720p|480p|360p)\b/i;
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

function log(msg) {
  console.log("[VidSrc] " + msg);
}

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function originOf(url) {
  const m = String(url || "").match(/^https?:\/\/[^/?#]+/i);
  return m ? m[0] : "";
}

function base64ToBytes(b64) {
  const clean = String(b64 || "").trim();
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(clean, "base64"));
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToText(bytes) {
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  try {
    return decodeURIComponent(escape(s));
  } catch (_e) {
    return s;
  }
}

async function request(url, { referer, origin, accept, timeoutMs = 9000 } = {}) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const headers = { "User-Agent": UA };
    if (referer) headers.Referer = referer;
    if (origin) headers.Origin = origin;
    if (accept) headers.Accept = accept;
    const resp = await fetch(url, { headers, signal: controller ? controller.signal : undefined });
    if (!resp.ok) throw new Error("HTTP " + resp.status + " for " + url.split("?")[0]);
    return resp;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getText(url, opts) {
  return (await request(url, opts)).text();
}

async function getJson(url, opts) {
  return JSON.parse(await getText(url, Object.assign({ accept: "application/json" }, opts || {})));
}

// Reads `window.<name> = {...};` from an inline <script>.
function readWindowObject(html, name) {
  const re = new RegExp("window\\." + name + "\\s*=\\s*(\\{[\\s\\S]*?\\});\\s*(?:\\n|<\\/script>)");
  const m = String(html || "").match(re);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch (_e) {
    return null;
  }
}

async function decryptStreamUrls(vs, encrypted) {
  if (typeof WebAssembly === "undefined") {
    log("WebAssembly is not available in this runtime");
    return [];
  }
  let wasmBytes;
  if (vs.wasm) {
    wasmBytes = base64ToBytes(vs.wasm);
  } else {
    const resp = await request(vs.wasm_url, { timeoutMs: 8000 });
    wasmBytes = new Uint8Array(await resp.arrayBuffer());
  }
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const { memory, alloc, decrypt } = instance.exports;
  if (!memory || typeof alloc !== "function" || typeof decrypt !== "function") return [];

  const raw = base64ToBytes(encrypted);
  const ptr = alloc(raw.length) >>> 0;
  new Uint8Array(memory.buffer, ptr, raw.length).set(raw);
  const outLen = decrypt(ptr, raw.length) | 0;
  if (outLen <= 0) return [];
  // Output = plaintext written after the 12-byte nonce.
  return bytesToText(new Uint8Array(memory.buffer, ptr + 12, outLen))
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseToken(text) {
  const t = String(text || "").trim();
  if (t.charAt(0) === "{" || t.charAt(0) === "[" || t.charAt(0) === '"') {
    try {
      const j = JSON.parse(t);
      if (typeof j === "string") return j;
      if (j && typeof j === "object") return String(j.token || j.data || j.string || j.result || "");
    } catch (_e) {
      return "";
    }
  }
  return t;
}

// Static playlists (/pl/<P>) contain child URLs WITHOUT the token; the player must
// stamp ?token= onto every variant/segment request. PopcornBox's HLS proxy carries the
// master's query down to relative children. The legacy "/master.m3u8" form is
// equivalent server-side but lets players recognise the URL as HLS.
function normalizeStaticPl(url) {
  return url.replace(/(\/pl\/[A-Za-z0-9_-]{40,160})\/?(?=$|\?|#)/, "$1/master.m3u8");
}

function applyToken(url, token) {
  url = normalizeStaticPl(url);
  if (!token) return url;
  if (url.indexOf("__TOKEN__") !== -1) return url.split("__TOKEN__").join(token);
  const clean = url.replace(/([?&])(token|cast_token)=[^&]*&?/g, "$1").replace(/[?&]$/, "");
  return clean + (clean.indexOf("?") !== -1 ? "&" : "?") + "token=" + encodeURIComponent(token);
}

async function getMeta(tmdbId, isTv) {
  try {
    const kind = isTv ? "tv" : "movie";
    const meta = await getJson(
      "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + getTmdbKey() + "&append_to_response=external_ids",
      { timeoutMs: 5000 }
    );
    return {
      title: String(meta.name || meta.title || ""),
      year: String(meta.first_air_date || meta.release_date || "").slice(0, 4),
      imdb: String((meta.external_ids && meta.external_ids.imdb_id) || meta.imdb_id || ""),
    };
  } catch (_e) {
    return { title: "", year: "", imdb: "" };
  }
}

async function streamsFromSite(site, id, isTv, season, episode, meta) {
  const embedPath = isTv ? "/embed/tv/" + id + "/" + season + "/" + episode : "/embed/movie/" + id;
  const embedUrl = site + embedPath;
  const query = isTv
    ? "type=tv&id=" + encodeURIComponent(id) + "&season=" + season + "&episode=" + episode
    : "type=movie&id=" + encodeURIComponent(id);

  // 1. Gate handoff -> player host URL.
  const handoff = await getJson(site + "/vs_src.php?" + query, { referer: embedUrl });
  if (!handoff || !handoff.src) {
    log(site + ": no player url" + (handoff && handoff.error ? " (" + handoff.error + ")" : ""));
    return [];
  }
  const landingUrl = handoff.src;
  const playerOrigin = originOf(landingUrl);

  // 2. Landing page -> real player page.
  const landing = await getText(landingUrl, { referer: site + "/" });
  const cfgLanding = readWindowObject(landing, "CFG") || {};
  let playerHtml = landing;
  if (cfgLanding.playerUrl) {
    const pu = cfgLanding.playerUrl;
    playerHtml = await getText(/^https?:/i.test(pu) ? pu : playerOrigin + pu, { referer: landingUrl });
  }

  // 3. Player CONFIG -> data API + token.
  const cfg = readWindowObject(playerHtml, "CONFIG");
  if (!cfg) {
    log(site + ": player CONFIG not found");
    return [];
  }
  if (!cfg.apiToken || cfg.rateLimited) {
    log(site + ": player is captcha-gated or rate-limited");
    return [];
  }
  let apiUrl = cfg.api;
  if (!apiUrl && cfg.streamBase) {
    apiUrl = cfg.streamBase + (isTv ? "&season=" + season + "&episode=" + episode : "") + "&stream_urls";
  }
  if (!apiUrl) return [];
  if (apiUrl.indexOf("stream_urls") === -1) apiUrl += "&stream_urls";
  apiUrl += "&api_token=" + encodeURIComponent(cfg.apiToken);

  // 4. Stream data.
  const dataResp = await getJson(apiUrl, { referer: playerOrigin + "/", origin: playerOrigin });
  if (String(dataResp.status_code) !== "200" || !dataResp.data) {
    log(site + ": data api status " + dataResp.status_code);
    return [];
  }
  const data = dataResp.data;
  if (meta.imdb && data.imdb_id && String(data.imdb_id) !== meta.imdb) {
    log(site + ": imdb mismatch " + data.imdb_id + " != " + meta.imdb);
    return [];
  }

  // 5. Decrypt.
  let urls = [];
  const vs = dataResp.vs || dataResp.vp || dataResp.va || null;
  if (typeof data.stream_urls === "string") {
    if (!vs || !(vs.wasm || vs.wasm_url)) return [];
    urls = await decryptStreamUrls(vs, data.stream_urls);
  } else if (Array.isArray(data.stream_urls)) {
    urls = data.stream_urls.filter((u) => typeof u === "string");
  }
  urls = urls.filter((u) => /^https?:\/\//i.test(u));
  if (!urls.length) {
    log(site + ": no stream urls");
    return [];
  }

  const fileName = String(data.file_name || "");
  const qm = fileName.match(QUALITY_RE);
  const quality = qm ? qm[1].toLowerCase().replace("4k", "2160p") : "Auto";
  const name = meta.title || String(data.title || "");
  const label = isTv
    ? name + " S" + String(season).padStart(2, "0") + "E" + String(episode).padStart(2, "0")
    : name + (meta.year ? " (" + meta.year + ")" : "");
  const fileTail = fileName.split("/").pop();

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

  // 6. Per-host playback token.
  const tokens = {};
  const out = [];
  let index = 0;
  for (const raw of urls) {
    index += 1;
    const host = originOf(raw);
    if (!(host in tokens)) {
      try {
        tokens[host] = parseToken(
          await getText(host + "/generate.php?api_token=" + encodeURIComponent(cfg.apiToken), {
            referer: playerOrigin + "/",
            origin: playerOrigin,
            timeoutMs: 6000,
          })
        );
      } catch (e) {
        log("token from " + host + " failed: " + e.message);
        tokens[host] = "";
      }
    }
    if (!tokens[host]) continue;
    const headers = { "User-Agent": UA, Referer: playerOrigin + "/", Origin: playerOrigin };
    out.push({
      name: "VidSrc Server " + index + " " + quality,
      title: (label ? label + "\n" : "") + quality + " | HLS" + (fileTail ? " | " + fileTail : ""),
      url: applyToken(raw, tokens[host]),
      quality,
      headers,
      behaviorHints: { proxyHeaders: { request: headers } },
      subtitles,
    });
  }
  log(site + ": " + out.length + " stream(s)");
  return out;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const type = String(mediaType || "movie").toLowerCase();
  const isTv = type === "tv" || type === "series" || type === "show" || type === "anime";
  let id = String(tmdbId || "").trim().replace(/^tmdb[:/]/i, "").split(":")[0].split("/")[0];
  if (!id) return [];
  if (isTv && (season == null || episode == null)) return [];

  const meta = await getMeta(id, isTv);
  for (const site of SITES) {
    try {
      const streams = await streamsFromSite(site, id, isTv, season, episode, meta);
      if (streams.length) return streams;
    } catch (e) {
      log(site + " error: " + e.message);
    }
  }
  return [];
}

module.exports = { getStreams };
