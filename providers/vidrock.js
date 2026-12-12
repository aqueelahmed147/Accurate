"use strict";
// VidRock provider for Nuvio / PopcornBox.
//
// Flow: GET https://vidrock.net/api/movie/<tmdb>  (or /api/tv/<tmdb>/<s>/<e>)
//   -> {"Nova": {"url": <enc>, "language": "English", ...}, "Lyra": {...}, ...}
// Each server's "url" is AES-256-GCM (12-byte IV | ciphertext | 16-byte tag,
// base64url) with a fixed key; it decrypts to an HLS playlist URL. That
// playlist is either a master playlist (several variants) or, for most
// servers, a media playlist of one quality (its segments are MPEG-TS even
// where they are named .jpg). Both are playable; the previous version kept
// only master playlists, so it dropped most servers (often every one).
//
// AES is implemented here in plain JS (CTR keystream only), so no WebCrypto
// or WebAssembly is needed and it runs in every Nuvio runtime.

const BASE_URL = "https://vidrock.net";
const FALLBACK_TMDB_KEY = "1865f43a0549ca50d341dd9ab8b29f49";
const STREAM_KEY_HEX = "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f";
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36",
  Referer: "https://vidrock.net/",
  Origin: "https://vidrock.net",
};
const QUALITY_RANK = { "4K": 6, "1440p": 5, "1080p": 4, "720p": 3, "480p": 2, "360p": 1, Auto: 0 };

// ---- AES-256 block encryption (enough for the GCM/CTR keystream) ----
const AES_SBOX = (() => {
  const sbox = new Uint8Array(256);
  const rotl8 = (x, s) => ((x << s) | (x >>> (8 - s))) & 0xff;
  let p = 1, q = 1;
  do {
    p = (p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0)) & 0xff;
    q ^= (q << 1) & 0xff;
    q ^= (q << 2) & 0xff;
    q ^= (q << 4) & 0xff;
    if (q & 0x80) q ^= 0x09;
    sbox[p] = (q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63) & 0xff;
  } while (p !== 1);
  sbox[0] = 0x63;
  return sbox;
})();
const xtime = (b) => ((b << 1) ^ (b & 0x80 ? 0x1b : 0)) & 0xff;

function aesExpandKey(key) {
  const nk = key.length / 4, nr = nk + 6, w = new Uint8Array(16 * (nr + 1));
  w.set(key);
  let rcon = 1;
  for (let i = nk; i < 4 * (nr + 1); i++) {
    let t = [w[4 * i - 4], w[4 * i - 3], w[4 * i - 2], w[4 * i - 1]];
    if (i % nk === 0) {
      t = [AES_SBOX[t[1]] ^ rcon, AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]];
      rcon = xtime(rcon);
    } else if (nk > 6 && i % nk === 4) {
      t = t.map((b) => AES_SBOX[b]);
    }
    for (let j = 0; j < 4; j++) w[4 * i + j] = w[4 * (i - nk) + j] ^ t[j];
  }
  return { w, nr };
}

function aesEncryptBlock(block, ks) {
  const s = Uint8Array.from(block), w = ks.w, t = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] ^= w[i];
  for (let round = 1; round <= ks.nr; round++) {
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) t[r + 4 * c] = s[r + 4 * ((c + r) % 4)];
    s.set(t);
    if (round !== ks.nr) {
      for (let c = 0; c < 4; c++) {
        const a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
        const all = a0 ^ a1 ^ a2 ^ a3;
        s[4 * c] ^= all ^ xtime(a0 ^ a1);
        s[4 * c + 1] ^= all ^ xtime(a1 ^ a2);
        s[4 * c + 2] ^= all ^ xtime(a2 ^ a3);
        s[4 * c + 3] ^= all ^ xtime(a3 ^ a0);
      }
    }
    for (let i = 0; i < 16; i++) s[i] ^= w[16 * round + i];
  }
  return s;
}

let keySchedule = null;

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function base64UrlToBytes(text) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = String(text).replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0, bits = 0, n = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = chars.indexOf(clean.charAt(i));
    if (v < 0) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (buffer >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

function utf8Decode(bytes) {
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  try {
    return decodeURIComponent(escape(s));
  } catch (_e) {
    return s;
  }
}

// AES-GCM decryption without tag check: CTR keystream from counter 2.
function decryptStreamUrl(encoded) {
  const raw = base64UrlToBytes(encoded);
  if (raw.length <= 12 + 16) throw new Error("ciphertext too short");
  if (!keySchedule) keySchedule = aesExpandKey(hexToBytes(STREAM_KEY_HEX));
  const ct = raw.subarray(12, raw.length - 16);
  const out = new Uint8Array(ct.length);
  const counter = new Uint8Array(16);
  counter.set(raw.subarray(0, 12), 0);
  let n = 2;
  for (let off = 0; off < ct.length; off += 16, n++) {
    counter[12] = (n >>> 24) & 0xff;
    counter[13] = (n >>> 16) & 0xff;
    counter[14] = (n >>> 8) & 0xff;
    counter[15] = n & 0xff;
    const ks = aesEncryptBlock(counter, keySchedule);
    for (let i = 0; i < 16 && off + i < ct.length; i++) out[off + i] = ct[off + i] ^ ks[i];
  }
  return utf8Decode(out);
}

// ---- helpers ----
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

function qualityFromHeight(height) {
  const h = Number(height) || 0;
  if (h >= 2000) return "4K";
  if (h >= 1400) return "1440p";
  if (h >= 1000) return "1080p";
  if (h >= 700) return "720p";
  if (h >= 470) return "480p";
  if (h >= 350) return "360p";
  return h > 0 ? h + "p" : "Auto";
}

// Returns {quality, master} for a playlist body, or null if it is no playlist.
function inspectPlaylist(body, url) {
  const text = String(body || "");
  if (!text.trimStart().startsWith("#EXTM3U")) return null;
  if (text.includes("#EXT-X-STREAM-INF")) {
    let best = 0;
    const re = /RESOLUTION=\d+x(\d+)/g;
    let m;
    while ((m = re.exec(text))) best = Math.max(best, parseInt(m[1], 10));
    return { quality: qualityFromHeight(best), master: true };
  }
  if (!text.includes("#EXTINF")) return null;
  // Media playlist of one quality: the host names it in the path (/720/index.m3u8).
  const m = url.match(/\/(2160|1440|1080|720|480|360)p?\//);
  return { quality: m ? qualityFromHeight(m[1]) : "Auto", master: false };
}

async function getMeta(tmdbId, isTv, season, episode) {
  try {
    const resp = await fetchWithTimeout(
      "https://api.themoviedb.org/3/" + (isTv ? "tv" : "movie") + "/" + tmdbId + "?api_key=" + getTmdbKey(),
      {},
      6000
    );
    if (!resp.ok) return "";
    const d = await resp.json();
    if (isTv) {
      return (d.name || "") + " S" + String(season).padStart(2, "0") + "E" + String(episode).padStart(2, "0");
    }
    const year = String(d.release_date || "").slice(0, 4);
    return (d.title || "") + (year ? " (" + year + ")" : "");
  } catch (_e) {
    return "";
  }
}

async function resolveTmdbId(id, isTv) {
  const s = String(id || "").trim().replace(/^tmdb[:/]/i, "").split(":")[0];
  if (/^tt\d+$/i.test(s)) {
    try {
      const resp = await fetchWithTimeout(
        "https://api.themoviedb.org/3/find/" + s + "?api_key=" + getTmdbKey() + "&external_source=imdb_id",
        {},
        6000
      );
      const d = await resp.json();
      const list = isTv ? d.tv_results : d.movie_results;
      return list && list.length ? String(list[0].id) : "";
    } catch (_e) {
      return "";
    }
  }
  return /^\d+$/.test(s) ? s : "";
}

async function buildStream(server, entry, label) {
  try {
    const url = decryptStreamUrl(entry.url);
    if (!/^https?:\/\//i.test(url)) return null;
    // Nova (the only server with a 1080p master) answers 403 at random, about
    // one request in six; retry quick refusals so it isn't dropped.
    let resp = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      resp = await fetchWithTimeout(url, { headers: HEADERS }, 8000);
      if (resp.ok || [403, 429, 500, 502, 503, 504].indexOf(resp.status) < 0) break;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
    if (!resp.ok) return null;
    const info = inspectPlaylist(await resp.text(), url);
    if (!info) return null;
    const language = String(entry.language || "").trim();
    const details = [info.quality, language, "HLS"].filter(Boolean).join(" | ");
    return {
      name: "VidRock " + info.quality + " [" + server + "]" + (language && language !== "English" ? " " + language : ""),
      title: (label ? label + "\n" : "") + details,
      url,
      quality: info.quality,
      headers: HEADERS,
      provider: "vidrock",
      subtitles: [],
      _language: language,
    };
  } catch (_e) {
    return null;
  }
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isTv = mediaType === "tv" || mediaType === "series";
  try {
    const id = await resolveTmdbId(tmdbId, isTv);
    if (!id) return [];
    if (isTv && (season == null || episode == null)) return [];
    const path = isTv ? "/api/tv/" + id + "/" + season + "/" + episode : "/api/movie/" + id;
    const resp = await fetchWithTimeout(BASE_URL + path, { headers: HEADERS }, 9000);
    if (!resp.ok) return [];
    const data = await resp.json().catch(() => null);
    if (!data || typeof data !== "object" || data.error) return [];

    const servers = Object.keys(data).filter((k) => data[k] && typeof data[k] === "object" && data[k].url);
    if (!servers.length) return [];
    const [label, built] = await Promise.all([
      getMeta(id, isTv, season, episode),
      Promise.all(servers.map((k) => buildStream(k, data[k], ""))),
    ]);

    const seen = new Set();
    const out = [];
    for (const s of built) {
      if (!s || seen.has(s.url)) continue;
      seen.add(s.url);
      if (label) s.title = label + "\n" + s.title;
      out.push(s);
    }
    // English first, then other languages; best quality first within each.
    out.sort((a, b) => {
      const ea = /^english$/i.test(a._language) ? 0 : 1, eb = /^english$/i.test(b._language) ? 0 : 1;
      if (ea !== eb) return ea - eb;
      return (QUALITY_RANK[b.quality] || 0) - (QUALITY_RANK[a.quality] || 0);
    });
    out.forEach((s) => delete s._language);
    return out;
  } catch (e) {
    console.error("[VidRock] " + (e && e.message ? e.message : e));
    return [];
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams };
} else {
  globalThis.getStreams = getStreams;
}
