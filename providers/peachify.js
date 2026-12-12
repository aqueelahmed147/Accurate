"use strict";

const CryptoJS = require("crypto-js");

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PLAYER_ORIGIN = "https://player.moonflix.website";
const PLAYER_MEDIA_JS = `${PLAYER_ORIGIN}/player/media.js?v=20`;

const PRIMARY = ["Orion", "https://vidb-02at.onrender.com/api/stream", "https://embed.filmu.in/"];
const BACKUP = ["Vidzee", "https://vidzy-0aej.onrender.com/api/stream", "https://player.vidzee.wtf/"];

const NITNO_INDEX = "https://raw.githubusercontent.com/Watchout2025/api/refs/heads/main/hls";
const NITNO_REFERER = "https://vidout.pages.dev/";

const HEXON_SITE = "https://nxsha.space";
const HEXON_PASSPHRASE = "38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120";
const HEXON_MAX_PROVIDERS = 12;

const VIDY_API = "https://api.wecollege.net";
const VIDY_REFERER = "https://www.vidy.st/";
const VIDY_SERVER_GROUPS = [["Miami", "Boise"], ["Seattle"], ["Delhi"]];

const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";
const LOOKUP_BUDGET_MS = 15000; // PopcornBox stops a JS provider after 20 s, start-up included
const API_TIMEOUT_MS = 11000;
const CHECK_TIMEOUT_MS = 6000;
const PROBE_TIMEOUT_MS = 5000;
const PROBE_BYTES = 192 * 1024;
const MIN_DIRECT_BYTES = 40 * 1024 * 1024;
const DIRECT_FILE_RE = /\.(mp4|mkv|webm|m4v|mov)(?:$|[?#])/i;

const LANGUAGE_NAMES = new Set([
  "english", "hindi", "tamil", "telugu", "kannada", "malayalam", "bengali", "marathi", "punjabi",
  "gujarati", "urdu", "spanish", "french", "german", "italian", "portuguese", "japanese", "korean",
  "chinese", "russian", "arabic", "turkish", "polish", "dutch", "czech", "thai", "indonesian",
]);

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

function isHttpUrl(val) {
  if (typeof val !== "string") return false;
  try {
    const u = new URL(val.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.host);
  } catch {
    return false;
  }
}

function cdnHeaders(referer) {
  const u = new URL(referer);
  return {
    "User-Agent": USER_AGENT,
    Referer: referer,
    Origin: `${u.protocol}//${u.host}`,
  };
}

function budgetMs(deadline, capMs) {
  const rem = deadline - Date.now();
  return rem > 150 ? Math.min(capMs, rem) : 0;
}

async function fetchWithBudget(url, headers, deadline, capMs) {
  const timeout = budgetMs(deadline, capMs);
  if (!timeout) throw new Error("budget exhausted");
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : null;
  try {
    const resp = await fetch(url, {
      headers: Object.assign({ "User-Agent": USER_AGENT }, headers || {}),
      signal: controller ? controller.signal : undefined,
    });
    return resp;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchText(url, headers, deadline, capMs = CHECK_TIMEOUT_MS, maxBytes = 2000000) {
  const resp = await fetchWithBudget(url, headers, deadline, capMs);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const buf = new Uint8Array(await resp.arrayBuffer());
  const slice = buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
  return new TextDecoder().decode(slice).replace(/^\ufeff/, "");
}

async function apiJson(url, deadline) {
  const txt = await fetchText(
    url,
    {
      Accept: "application/json, */*;q=0.1",
      Origin: PLAYER_ORIGIN,
      Referer: `${PLAYER_ORIGIN}/`,
    },
    deadline,
    API_TIMEOUT_MS
  );
  const parsed = JSON.parse(txt);
  return parsed && typeof parsed === "object" ? parsed : {};
}

async function resolveMetadata(rawId, isSeries, deadline) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  let tmdb = /^\d{1,20}$/.test(id) ? id : "";
  let imdb = /^tt\d+$/.test(id) ? id : "";
  let title = "";
  let year = "";

  try {
    if (!tmdb && imdb) {
      const findTxt = await fetchText(
        `https://api.themoviedb.org/3/find/${imdb}?api_key=${getTmdbKey()}&external_source=imdb_id`,
        {},
        deadline,
        3500
      );
      const findData = JSON.parse(findTxt);
      const list = isSeries ? findData.tv_results : findData.movie_results;
      if (Array.isArray(list) && list.length && list[0].id) {
        tmdb = String(list[0].id);
        title = String(list[0].name || list[0].title || "");
        year = String(list[0].first_air_date || list[0].release_date || "").slice(0, 4);
      }
    } else if (tmdb) {
      const endpoint = isSeries ? "tv" : "movie";
      const metaTxt = await fetchText(
        `https://api.themoviedb.org/3/${endpoint}/${tmdb}?api_key=${getTmdbKey()}&append_to_response=external_ids`,
        {},
        deadline,
        3500
      );
      const meta = JSON.parse(metaTxt);
      title = String(meta.name || meta.title || "");
      year = String(meta.first_air_date || meta.release_date || "").slice(0, 4);
      if (meta.external_ids && /^tt\d+$/.test(String(meta.external_ids.imdb_id || ""))) {
        imdb = String(meta.external_ids.imdb_id);
      }
    }
  } catch {
    // Metadata lookup is best-effort for labels/IMDb enrichment
  }

  return { tmdb, imdb, title, year };
}

function createApiDiscoverer(deadline) {
  let cachePromise = null;
  return async () => {
    if (cachePromise) return cachePromise;
    cachePromise = (async () => {
      const out = {};
      try {
        const txt = await fetchText(PLAYER_MEDIA_JS, { Referer: `${PLAYER_ORIGIN}/` }, deadline, CHECK_TIMEOUT_MS, 400000);
        for (const [k, name] of [["primary", "STREAM_API_URL"], ["backup", "BACKUP_STREAM_API_URL"]]) {
          const m = txt.match(new RegExp(`\\b${name}\\s*=\\s*['"](https://[^'"]+)['"]`));
          if (m) out[k] = m[1];
        }
      } catch {
        // ignore discovery failures
      }
      return out;
    })();
    return cachePromise;
  };
}

async function apiJsonWithDiscovery(apiUrl, key, qs, discoverApis, deadline) {
  try {
    return await apiJson(`${apiUrl}?${qs}`, deadline);
  } catch (err) {
    const discovered = await discoverApis();
    const current = discovered[key];
    if (!current || current === apiUrl) throw err;
    return await apiJson(`${current}?${qs}`, deadline);
  }
}

async function primarySources(tmdb, isSeries, season, episode, discoverApis, deadline) {
  const [label, api, referer] = PRIMARY;
  const params = new URLSearchParams({ tmdb });
  if (isSeries) {
    params.set("s", String(season));
    params.set("e", String(episode));
  } else {
    params.set("type", "movie");
  }
  const data = await apiJsonWithDiscovery(api, "primary", params.toString(), discoverApis, deadline);
  if (data.available === false) return [];
  const found = [];
  for (const s of Array.isArray(data.sources) ? data.sources : []) {
    if (s && typeof s === "object" && isHttpUrl(s.url)) {
      found.push([label, s.url, String(s.quality || ""), referer]);
    }
  }
  if (!found.length && data.m3u8_path && data._base) {
    try {
      const u = new URL(String(data.m3u8_path), `${String(data._base).replace(/\/+$/, "")}/`).toString();
      if (isHttpUrl(u)) found.push([label, u, "", referer]);
    } catch {}
  }
  return found;
}

async function backupSources(tmdb, isSeries, season, episode, discoverApis, deadline) {
  const [label, api, referer] = BACKUP;
  const params = new URLSearchParams({ type: isSeries ? "tv" : "movie", tmdb });
  if (isSeries) {
    params.set("s", String(season));
    params.set("e", String(episode));
  }
  const data = await apiJsonWithDiscovery(api, "backup", params.toString(), discoverApis, deadline);
  if (data.available === false) return [];
  let url = data.m3u8;
  if (!isHttpUrl(url)) {
    const match = (Array.isArray(data.sources) ? data.sources : []).find((s) => s && typeof s === "object" && isHttpUrl(s.url));
    url = match ? match.url : null;
  }
  return isHttpUrl(url) ? [[label, url, "", referer]] : [];
}

async function nitnoSources(tmdb, isSeries, season, episode, deadline) {
  let url = "";
  if (isSeries) {
    const raw = await fetchText(`${NITNO_INDEX}/tv/${tmdb}/S${season}.json`, {}, deadline, CHECK_TIMEOUT_MS);
    const parsed = JSON.parse(raw);
    url = parsed && parsed[String(episode)];
  } else {
    url = (await fetchText(`${NITNO_INDEX}/movie/${tmdb}`, {}, deadline, CHECK_TIMEOUT_MS)).trim();
  }
  return isHttpUrl(url) ? [["Nitno", url, "", NITNO_REFERER]] : [];
}

// --- Hexon (nxsha.space) ---
function hexonEncode(payload) {
  const saltBytes = crypto.getRandomValues(new Uint8Array(5));
  const saltHex = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  const fullPayload = Object.assign({}, payload, { _req_ts: Date.now(), _req_salt: saltHex });
  const encrypted = CryptoJS.AES.encrypt(JSON.stringify(fullPayload), HEXON_PASSPHRASE).toString();
  return encrypted.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hexonDecode(text) {
  let b64 = String(text || "").replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) b64 += "=";
  const decrypted = CryptoJS.AES.decrypt(b64, HEXON_PASSPHRASE).toString(CryptoJS.enc.Utf8);
  return decrypted ? JSON.parse(decrypted) : {};
}

async function hexonGet(path, payload, referer, deadline) {
  const url = `${HEXON_SITE}${path}?q=${encodeURIComponent(hexonEncode(payload))}`;
  const raw = await fetchText(url, { Referer: referer, Accept: "*/*" }, deadline, CHECK_TIMEOUT_MS);
  const parsed = JSON.parse(raw);
  return hexonDecode(parsed && parsed._hash ? parsed._hash : "");
}

async function hexonSources(tmdb, isSeries, season, episode, imdb, deadline) {
  const kind = isSeries ? "tv" : "movie";
  const referer = `${HEXON_SITE}/embed/${kind}/${tmdb}` + (isSeries ? `/${season}/${episode}` : "");
  const query = {
    tmdbId: String(tmdb),
    imdb_id: imdb || "",
    type: kind,
    season: isSeries ? String(season) : "",
    episode: isSeries ? String(episode) : "",
  };
  const srvRes = await hexonGet("/api/servers", query, referer, deadline);
  const servers = (Array.isArray(srvRes.servers) ? srvRes.servers : [])
    .filter(
      (s) =>
        s &&
        typeof s === "object" &&
        s.scraper &&
        s.enabled !== false &&
        !s.disabled &&
        s.web_support !== false &&
        s.scraper !== "showbox-online"
    )
    .sort((a, b) => {
      const pa = Number.isFinite(Number(a.high_priority)) ? Number(a.high_priority) : Infinity;
      const pb = Number.isFinite(Number(b.high_priority)) ? Number(b.high_priority) : Infinity;
      return pa - pb;
    })
    .slice(0, HEXON_MAX_PROVIDERS);

  const groups = await Promise.all(
    servers.map(async (server) => {
      try {
        const data = await hexonGet(
          "/api/sources",
          Object.assign({}, query, { ex_lang: false, provider: server.scraper }),
          referer,
          deadline
        );
        const cleanName = String(server.name || server.scraper).replace(/\s*-?\s*\[.*?\]\s*/g, "").trim();
        const found = [];
        for (const src of Array.isArray(data.sources) ? data.sources : []) {
          const url = src && typeof src === "object" ? src.url : null;
          const stype = String((src && src.type) || "").toLowerCase();
          if (!isHttpUrl(url) || (src && src.isEmbed) || stype === "embed" || stype === "mp4") continue;
          found.push([`Hexon ${cleanName}`, url, String(src.quality || ""), `${HEXON_SITE}/`]);
        }
        return found;
      } catch {
        return [];
      }
    })
  );
  return groups.flat();
}

// --- Vidy (api.wecollege.net) ---
const GOLDEN = 0x9e3779b9;

function mix32(e) {
  e = e >>> 0;
  e = (e ^ (e >>> 16)) >>> 0;
  e = Math.imul(e, 2246822507) >>> 0;
  e = (e ^ (e >>> 13)) >>> 0;
  e = Math.imul(e, 3266489909) >>> 0;
  e = (e ^ (e >>> 16)) >>> 0;
  return e >>> 0;
}

function rotl32(e, t) {
  e = e >>> 0;
  t = t & 31;
  return t === 0 ? e : ((e << t) | (e >>> (32 - t))) >>> 0;
}

function vidyKeystream(seed, mediaId, length) {
  let fnv = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    fnv = Math.imul((fnv ^ seed.charCodeAt(i)) >>> 0, 16777619) >>> 0;
  }
  let s = mix32((mix32(fnv) ^ mix32(((mediaId >>> 0) ^ GOLDEN) >>> 0)) >>> 0);
  const table = new Map();
  for (let e = 0; e < 8; e++) {
    const slot = s % 61;
    s = rotl32((s + GOLDEN) >>> 0, 7 + (7 & e));
    table.set(slot, (s ^ mix32(s)) >>> 0);
    s = mix32((s + slot) >>> 0);
  }
  let acc = mix32((2779096485 ^ s) >>> 0);
  const out = new Uint8Array(length);
  let pos = 0;
  let counter = 0;
  while (pos < length) {
    const d = acc % 61;
    const has = table.has(d);
    const sv = ((has ? table.get(d) : 0) ^ Math.imul(GOLDEN, counter + 1)) >>> 0;
    const mask = has ? 0xffffffff : 0;
    let word = ((acc ^ sv) | (acc & sv & mask)) >>> 0;
    word = (rotl32((word + acc) >>> 0, d & 31) ^ rotl32(acc, Math.imul(d, 7) & 31)) >>> 0;
    acc = mix32((word + GOLDEN) >>> 0);
    table.set(d, acc);
    counter += 1;
    for (let k = 0; k < 4 && pos < length; k++) {
      out[pos++] = (acc >>> (k * 8)) & 0xff;
    }
  }
  return out;
}

function decodeBase64Url(str) {
  let b64 = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) b64 += "=";
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function vidyDecrypt(payload, seed, mediaId) {
  const data = decodeBase64Url(payload);
  const ks = vidyKeystream(seed, mediaId, data.length);
  for (let i = 0; i < data.length; i++) data[i] ^= ks[i];
  if (data[0] !== 0x6d || data[1] !== 0x76 || data[2] !== 0x6d || data[3] !== 0x31) {
    throw new Error("vidy payload did not decrypt");
  }
  return JSON.parse(new TextDecoder().decode(data.subarray(4)));
}

async function vidyGet(path, params, deadline) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== "") qs.set(k, String(v));
  }
  const url = `${VIDY_API}${path}?${qs.toString()}`;
  return await fetchText(
    url,
    {
      Origin: VIDY_REFERER.replace(/\/+$/, ""),
      Referer: VIDY_REFERER,
      Accept: "application/json, text/plain, */*",
    },
    deadline,
    CHECK_TIMEOUT_MS
  );
}

async function vidySources(tmdb, isSeries, season, episode, title, year, imdb, deadline) {
  if (!title) return [];
  const seedObj = JSON.parse(await vidyGet("/seed", { mediaId: tmdb }, deadline));
  const seed = seedObj.seed;
  if (!seed) return [];

  const query = {
    title: encodeURIComponent(title).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
    mediaType: isSeries ? "tv" : "movie",
    year: year || "",
    seasonId: isSeries ? season : 1,
    episodeId: isSeries ? episode : 1,
    tmdbId: tmdb,
    imdbId: imdb || "",
    enc: "2",
    seed,
  };

  const groups = await Promise.all(
    VIDY_SERVER_GROUPS.map(async (group) => {
      for (const name of group) {
        try {
          let raw = await vidyGet(`/${name.toLowerCase()}/sources`, query, deadline);
          try {
            raw = JSON.parse(raw);
          } catch {}
          const data = vidyDecrypt(raw, seed, Number(tmdb));
          const found = [];
          for (const src of Array.isArray(data.sources) ? data.sources : []) {
            if (src && typeof src === "object" && isHttpUrl(src.url)) {
              found.push([`Vidy ${name}`, src.url, String(src.quality || ""), VIDY_REFERER]);
            }
          }
          if (found.length) return found;
        } catch {
          // try next server in group
        }
      }
      return [];
    })
  );
  return groups.flat();
}

// --- HLS / MP4 Verification & SPS Quality Probing ---
async function probeDirect(url, referer, deadline) {
  try {
    const resp = await fetchWithBudget(url, Object.assign({}, cdnHeaders(referer), { Range: "bytes=0-1" }), deadline, CHECK_TIMEOUT_MS);
    if (!resp.ok) return null;
    const ctype = (resp.headers.get("content-type") || "").toLowerCase();
    if (ctype.includes("text/html")) return null;
    const cr = resp.headers.get("content-range") || "";
    const totalStr = cr.includes("/") ? cr.rsplit ? "" : cr.split("/").pop() : "";
    if (/^\d+$/.test(totalStr)) return Number(totalStr);
    const cl = resp.headers.get("content-length") || "0";
    return /^\d+$/.test(cl) ? Number(cl) : 0;
  } catch {
    return null;
  }
}

async function fetchPlaylist(url, referer, deadline) {
  try {
    const txt = await fetchText(url, Object.assign({}, cdnHeaders(referer), { Accept: "*/*" }), deadline, CHECK_TIMEOUT_MS, 512000);
    return txt.trimStart().startsWith("#EXTM3U") ? txt : null;
  } catch {
    return null;
  }
}

function parseMaster(text) {
  const variants = [];
  const audio = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      let uri = "";
      for (let j = i + 1; j < lines.length; j++) {
        const cand = lines[j].trim();
        if (cand && !cand.startsWith("#")) {
          uri = cand;
          break;
        }
      }
      if (!uri) continue;
      const resM = line.match(/RESOLUTION=\d+x(\d+)/);
      const bwM = line.match(/(?<![-A-Z])BANDWIDTH=(\d+)/);
      variants.push({
        uri,
        labelHeight: resM ? Number(resM[1]) : 0,
        bandwidth: bwM ? Number(bwM[1]) : 0,
        realHeight: 0,
        mbps: 0,
        refused: false,
      });
    } else if (line.startsWith("#EXT-X-MEDIA:") && line.includes("TYPE=AUDIO")) {
      const attrs = {};
      const attrRe = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
      let m;
      const sub = line.slice("#EXT-X-MEDIA:".length);
      while ((m = attrRe.exec(sub)) !== null) {
        attrs[m[1]] = m[2].replace(/^"|"$/g, "");
      }
      const name = String(attrs.NAME || attrs.LANGUAGE || "").replace(/^\d+\.\s*/, "").trim();
      if (name && !audio.includes(name)) audio.push(name);
    }
  }
  return { variants, audio };
}

function spsHeight(sps) {
  const clean = [];
  for (let i = 0; i < sps.length; i++) {
    if (i >= 2 && sps[i] === 0x03 && sps[i - 1] === 0x00 && sps[i - 2] === 0x00) continue;
    clean.push(sps[i]);
  }
  let pos = 0;
  const u = (n) => {
    let val = 0;
    for (let i = 0; i < n; i++) {
      if ((pos >> 3) >= clean.length) throw new Error("eof");
      val = (val << 1) | ((clean[pos >> 3] >> (7 - (pos & 7))) & 1);
      pos++;
    }
    return val;
  };
  const ue = () => {
    let zeros = 0;
    while (u(1) === 0) {
      zeros++;
      if (zeros > 31) throw new Error("ue");
    }
    return (1 << zeros) - 1 + u(zeros);
  };
  const se = () => {
    const k = ue();
    return k & 1 ? (k + 1) >> 1 : -(k >> 1);
  };

  const profile = u(8);
  u(16);
  ue();
  let chroma = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    chroma = ue();
    if (chroma === 3) u(1);
    ue();
    ue();
    u(1);
    if (u(1)) {
      const lim = chroma !== 3 ? 8 : 12;
      for (let i = 0; i < lim; i++) {
        if (u(1)) {
          let last = 8;
          let nxt = 8;
          const cnt = i < 6 ? 16 : 64;
          for (let j = 0; j < cnt; j++) {
            if (nxt) nxt = (last + se() + 256) % 256;
            last = nxt || last;
          }
        }
      }
    }
  }
  ue();
  const poc = ue();
  if (poc === 0) ue();
  else if (poc === 1) {
    u(1);
    se();
    se();
    const n = ue();
    for (let i = 0; i < n; i++) se();
  }
  ue();
  u(1);
  ue();
  const mapUnits = ue() + 1;
  const frameMbsOnly = u(1);
  if (!frameMbsOnly) u(1);
  u(1);
  let height = (2 - frameMbsOnly) * mapUnits * 16;
  if (u(1)) {
    ue();
    ue();
    const top = ue();
    const bottom = ue();
    height -= (top + bottom) * (2 - frameMbsOnly) * (chroma === 1 ? 2 : 1);
  }
  return height;
}

function findStartCode(buf, from) {
  for (let i = from; i <= buf.length - 3; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1) return i;
  }
  return -1;
}

function tsHeight(data) {
  if (data.length <= 377) return 0;
  let start = -1;
  const limit = Math.min(data.length - 377, 4096);
  for (let o = 0; o < limit; o++) {
    if (data[o] === 0x47 && data[o + 188] === 0x47 && data[o + 376] === 0x47) {
      start = o;
      break;
    }
  }
  if (start === -1) return 0;

  const streams = new Map();
  for (let p = start; p <= data.length - 188; p += 188) {
    if (data[p] !== 0x47) break;
    const pid = ((data[p + 1] & 0x1f) << 8) | data[p + 2];
    const afc = (data[p + 3] >> 4) & 3;
    const body = p + 4 + (afc & 2 ? 1 + data[p + 4] : 0);
    if ((afc & 1) && body < p + 188) {
      let arr = streams.get(pid);
      if (!arr) {
        arr = [];
        streams.set(pid, arr);
      }
      for (let k = body; k < p + 188; k++) arr.push(data[k]);
    }
  }

  for (const payload of streams.values()) {
    let idx = findStartCode(payload, 0);
    while (idx !== -1 && idx + 4 < payload.length) {
      if ((payload[idx + 3] & 0x1f) === 7) {
        const end = findStartCode(payload, idx + 4);
        try {
          const h = spsHeight(payload.slice(idx + 4, end !== -1 ? end : payload.length));
          if (h >= 64 && h <= 4320) return h;
        } catch {}
      }
      idx = findStartCode(payload, idx + 3);
    }
  }
  return 0;
}

function childUrl(parentUrl, ref) {
  let url = new URL(ref, parentUrl).toString();
  if (parentUrl.includes("?") && !ref.includes("?") && !ref.includes("://")) {
    url += `?${parentUrl.split("?", 2)[1]}`;
  }
  return url;
}

async function probeVariant(variantUrl, referer, deadline) {
  const playlist = await fetchPlaylist(variantUrl, referer, deadline);
  if (!playlist || playlist.includes("#EXT-X-MAP")) return { realHeight: 0, mbps: 0, refused: false };
  let duration = 0;
  let segment = "";
  for (const line of playlist.split(/\r?\n/)) {
    if (line.startsWith("#EXTINF:")) {
      const val = parseFloat(line.slice(8).split(",", 1)[0]);
      if (Number.isFinite(val)) duration = val;
    } else if (line.trim() && !line.startsWith("#")) {
      segment = line.trim();
      break;
    }
  }
  if (!segment) return { realHeight: 0, mbps: 0, refused: false };
  const segUrl = childUrl(variantUrl, segment);
  try {
    const resp = await fetchWithBudget(
      segUrl,
      Object.assign({}, cdnHeaders(referer), { Range: `bytes=0-${PROBE_BYTES - 1}` }),
      deadline,
      PROBE_TIMEOUT_MS
    );
    if (!resp.ok) {
      return { realHeight: 0, mbps: 0, refused: resp.status === 401 || resp.status === 403 || resp.status === 410 };
    }
    const buf = new Uint8Array(await resp.arrayBuffer());
    const slice = buf.length > PROBE_BYTES ? buf.subarray(0, PROBE_BYTES) : buf;
    const cr = resp.headers.get("content-range") || "";
    const totalStr = cr.includes("/") ? cr.split("/").pop() : "";
    const mbps = /^\d+$/.test(totalStr) && duration > 0 ? (Number(totalStr) * 8) / duration / 1e6 : 0;
    return { realHeight: tsHeight(slice), mbps, refused: false };
  } catch {
    return { realHeight: 0, mbps: 0, refused: false };
  }
}

function qualityLabel(height) {
  if (!height) return "Auto";
  return height >= 2000 ? "4K" : `${height}p`;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isSeries = isSeriesType(mediaType);
  let sNum = null;
  let eNum = null;
  if (isSeries) {
    sNum = Number(season);
    eNum = Number(episode);
    if (!Number.isInteger(sNum) || !Number.isInteger(eNum) || sNum < 0 || eNum < 1) return [];
  }

  const deadline = Date.now() + LOOKUP_BUDGET_MS;
  const { tmdb, imdb, title, year } = await resolveMetadata(tmdbId, isSeries, deadline);
  if (!tmdb) return [];

  let mediaLabel = title.replace(/\s+/g, " ").trim();
  if (mediaLabel) {
    if (isSeries) {
      mediaLabel += ` S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
    } else if (/^\d{4}$/.test(year)) {
      mediaLabel += ` (${year})`;
    }
  }

  const discoverApis = createApiDiscoverer(deadline);
  const settled = await Promise.allSettled([
    primarySources(tmdb, isSeries, sNum, eNum, discoverApis, deadline),
    backupSources(tmdb, isSeries, sNum, eNum, discoverApis, deadline),
    nitnoSources(tmdb, isSeries, sNum, eNum, deadline),
    vidySources(tmdb, isSeries, sNum, eNum, title, year, imdb, deadline),
    hexonSources(tmdb, isSeries, sNum, eNum, imdb, deadline),
  ]);

  const byUrl = new Map();
  for (const res of settled) {
    if (res.status === "fulfilled" && Array.isArray(res.value)) {
      for (const item of res.value) {
        if (!byUrl.has(item[1])) byUrl.set(item[1], item);
      }
    }
  }
  const unique = Array.from(byUrl.values());
  if (!unique.length) return [];

  const directCandidates = [];
  const hlsCandidates = [];
  for (const c of unique) {
    let pathname = "";
    try {
      pathname = new URL(c[1]).pathname;
    } catch {}
    if (DIRECT_FILE_RE.test(`${pathname}?`)) directCandidates.push(c);
    else hlsCandidates.push(c);
  }

  const streams = [];
  const seenCards = new Set();

  // Direct MP4 files
  const directSizes = await Promise.all(
    directCandidates.map(([, url, , referer]) => probeDirect(url, referer, deadline))
  );
  for (let i = 0; i < directCandidates.length; i++) {
    const [server, url, apiQuality, referer] = directCandidates[i];
    const size = directSizes[i];
    if (size === null || (size && size < MIN_DIRECT_BYTES)) continue;
    const hint = String(apiQuality || "").match(/(\d{3,4})p/i);
    const height = hint ? Number(hint[1]) : 0;
    const quality = qualityLabel(height);
    const cardKey = `${server}:${height}:file`;
    if (seenCards.has(cardKey)) continue;
    seenCards.add(cardKey);

    const details = [quality];
    if (size) {
      details.push(size >= 1024 ** 3 ? `${(size / 1024 ** 3).toFixed(2)} GB` : `${Math.round(size / 1024 ** 2)} MB`);
    }
    details.push("MP4");
    const desc = (mediaLabel ? `${mediaLabel}\n` : "") + details.join(" | ");
    const hdrs = cdnHeaders(referer);
    const entry = {
      name: `Peachify · ${server} · ${quality}`,
      title: desc,
      url,
      quality,
      headers: hdrs,
      behaviorHints: { proxyHeaders: { request: hdrs } },
    };
    if (size) entry.behaviorHints.videoSize = size;
    streams.push(entry);
  }

  // HLS playlists
  const playlistTexts = await Promise.all(
    hlsCandidates.map(([, url, , referer]) => fetchPlaylist(url, referer, deadline))
  );
  const masters = [];
  for (let i = 0; i < hlsCandidates.length; i++) {
    const text = playlistTexts[i];
    if (!text) continue;
    const cand = hlsCandidates[i];
    let { variants, audio } = parseMaster(text);
    if (!variants.length && text.includes("#EXTINF")) {
      const hint = String(cand[2] || "").match(/(\d{3,4})p/i);
      variants = [{
        uri: cand[1],
        labelHeight: hint ? Number(hint[1]) : 0,
        bandwidth: 0,
        realHeight: 0,
        mbps: 0,
        refused: false,
        single: true,
      }];
    }
    masters.push({ cand, variants, audio });
  }

  // Probe variants in parallel
  await Promise.all(
    masters.flatMap(({ cand, variants }) =>
      variants.map(async (v) => {
        const res = await probeVariant(childUrl(cand[1], v.uri), cand[3], deadline);
        v.realHeight = res.realHeight;
        v.mbps = res.mbps;
        v.refused = res.refused;
      })
    )
  );

  for (const { cand, variants: rawVariants, audio } of masters) {
    const [server, url, apiQuality, referer] = cand;
    if (rawVariants.length && rawVariants.every((v) => v.refused)) continue;
    const variants = rawVariants.filter((v) => !v.refused);

    const options = [];
    if (variants.length > 1) {
      const byHeight = new Map();
      for (const v of variants) {
        const h = v.realHeight || v.labelHeight;
        if (h && (!byHeight.has(h) || v.mbps > byHeight.get(h).mbps)) {
          byHeight.set(h, v);
        }
      }
      const heights = Array.from(byHeight.keys()).sort((a, b) => b - a);
      for (const h of heights) {
        const v = byHeight.get(h);
        const pin = new URLSearchParams({ "pb-variant": v.uri.split("?", 1)[0] }).toString();
        options.push([h, v.mbps || 0, Boolean(v.realHeight), `${url}#${pin}`]);
      }
    }
    if (options.length < 2) {
      let best = null;
      for (const v of variants) {
        if (!best || (v.realHeight || v.labelHeight) > (best.realHeight || best.labelHeight)) best = v;
      }
      if (!best) {
        options.push([0, 0, false, url]);
      } else {
        options.push([
          best.realHeight || best.labelHeight,
          best.mbps || 0,
          Boolean(best.realHeight || best.single),
          url,
        ]);
      }
    }

    const hintWords = (String(apiQuality || "").toLowerCase().match(/[a-z]+/g) || []);
    const langWord = hintWords.find((w) => LANGUAGE_NAMES.has(w));
    const language = langWord ? langWord.charAt(0).toUpperCase() + langWord.slice(1) : "";

    for (const [height, mbps, measured, streamUrl] of options) {
      const quality = height ? qualityLabel(height) : "Auto";
      const details = [measured || !height ? quality : `${quality}?`];
      if (mbps) details.push(`~${mbps.toFixed(1)} Mbps`);
      details.push("HLS");
      if (audio.length) {
        details.push(`🔊 ${audio.slice(0, 6).join(", ")}${audio.length > 6 ? "…" : ""}`);
      } else if (language) {
        details.push(`🔊 ${language}`);
      }
      const desc = (mediaLabel ? `${mediaLabel}\n` : "") + details.join(" | ");

      const k1 = `s:${server}:${height}`;
      const k2 = mbps ? `m:${height}:${mbps.toFixed(1)}` : null;
      if (seenCards.has(k1) || (k2 && seenCards.has(k2))) continue;
      seenCards.add(k1);
      if (k2) seenCards.add(k2);

      const hdrs = cdnHeaders(referer);
      streams.push({
        name: `Peachify · ${server} · ${quality}` + (language ? ` · ${language}` : ""),
        title: desc,
        url: streamUrl,
        quality,
        headers: hdrs,
        behaviorHints: { proxyHeaders: { request: hdrs } },
      });
    }
  }

  return streams;
}

module.exports = { getStreams };
