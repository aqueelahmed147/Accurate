"use strict";

const SITE_URL = "https://cinejoy.pk";
const API_URL = "https://api.wing.st";
const WASM_SHA256 = "40c923580779e2a850fc5ab3f0046be565ed717883cf4547ed3a87de2450bdcf";
const VERIFIED_SERVERS = new Set(["light", "nebula", "sirius", "solara", "lisbon"]);
const BASE_HEADERS = {
  "User-Agent": "Mozilla/5.0",
  "Origin": SITE_URL,
  "Referer": `${SITE_URL}/`,
};
const TOTAL_TIMEOUT_MS = 18000;
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

let _cachedWasmBytes = null;

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function isSeriesType(mediaType) {
  const m = String(mediaType || "movie").trim().toLowerCase();
  return m === "tv" || m === "series" || m === "show" || m === "shows" || m === "anime";
}

function remainingMs(deadline, capMs = 3000) {
  const rem = deadline - Date.now();
  return rem > 50 ? Math.min(capMs, rem) : 0;
}

function isSafeHttpsUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    const host = (u.hostname || "").toLowerCase();
    if (u.protocol !== "https:" || !host || u.username || u.password) return false;
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return false;
    return host.includes(".");
  } catch {
    return false;
  }
}

async function fetchRaw(url, deadline, opts = {}, capMs = 3000) {
  if (!isSafeHttpsUrl(url)) return null;
  const timeout = remainingMs(deadline, capMs);
  if (!timeout) return null;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : null;
  try {
    const headers = Object.assign({}, BASE_HEADERS, opts.headers || {});
    if (opts.contentType) headers["Content-Type"] = opts.contentType;
    const resp = await fetch(url, {
      method: opts.method || "GET",
      headers,
      body: opts.body,
      redirect: "manual",
      signal: controller ? controller.signal : undefined,
    });
    if (resp.status < 200 || resp.status >= 300) return null;
    const buf = new Uint8Array(await resp.arrayBuffer());
    return {
      bytes: buf,
      url: resp.url || url,
      contentType: resp.headers.get("content-type") || "",
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchJson(url, deadline, capMs = 2500) {
  const res = await fetchRaw(url, deadline, {}, capMs);
  if (!res) return {};
  try {
    const parsed = JSON.parse(new TextDecoder().decode(res.bytes));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function resolveTmdbAndLabel(rawId, isSeries, season, episode, deadline) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  let tmdb = /^\d+$/.test(id) ? id : "";
  let title = "";
  let year = "";

  if (!tmdb && /^tt\d+$/.test(id)) {
    const kind = isSeries ? "series" : "movie";
    const cinemeta = await fetchJson(`https://v3-cinemeta.strem.io/meta/${kind}/${id}.json`, deadline, 2500);
    const meta = cinemeta && cinemeta.meta;
    if (meta && typeof meta === "object") {
      if (/^\d+$/.test(String(meta.moviedb_id || ""))) {
        tmdb = String(meta.moviedb_id);
      }
      title = String(meta.name || "");
      year = String(meta.releaseInfo || meta.year || "").slice(0, 4);
    }
    if (!tmdb) {
      const findRes = await fetchJson(
        `https://api.themoviedb.org/3/find/${id}?api_key=${getTmdbKey()}&external_source=imdb_id`,
        deadline,
        2500
      );
      const list = isSeries ? findRes.tv_results : findRes.movie_results;
      if (Array.isArray(list) && list.length && list[0].id) {
        tmdb = String(list[0].id);
        title = title || String(list[0].name || list[0].title || "");
        year = year || String(list[0].first_air_date || list[0].release_date || "").slice(0, 4);
      }
    }
  } else if (tmdb && remainingMs(deadline, 1500) > 500) {
    const endpoint = isSeries ? "tv" : "movie";
    const meta = await fetchJson(
      `https://api.themoviedb.org/3/${endpoint}/${tmdb}?api_key=${getTmdbKey()}`,
      deadline,
      2000
    );
    title = String(meta.name || meta.title || "");
    year = String(meta.first_air_date || meta.release_date || "").slice(0, 4);
  }

  let label = "";
  if (isSeries) {
    const sStr = String(season).padStart(2, "0");
    const eStr = String(episode).padStart(2, "0");
    label = title ? `${title} S${sStr}E${eStr}` : `S${sStr}E${eStr}`;
  } else if (title) {
    label = year && /^\d{4}$/.test(year) ? `${title} (${year})` : title;
  }
  return { tmdb, label };
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function getWasmBytes(deadline) {
  if (_cachedWasmBytes) return _cachedWasmBytes;
  const res = await fetchRaw(`${API_URL}/crush.wasm`, deadline, {}, 4000);
  if (!res || !res.bytes.length) return null;
  const hash = await sha256Hex(res.bytes);
  if (hash !== WASM_SHA256) return null;
  _cachedWasmBytes = res.bytes;
  return _cachedWasmBytes;
}

async function sealRequest(wasmBytes, path, payload) {
  try {
    const body = new TextEncoder().encode(JSON.stringify({ path, payload }));
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const { memory, alloc, seal_request: seal } = instance.exports;
    if (!memory || typeof alloc !== "function" || typeof seal !== "function") return null;

    const seed = crypto.getRandomValues(new Uint8Array(44));
    const capacity = body.length + 512;
    const bodyPtr = alloc(body.length) >>> 0;
    const seedPtr = alloc(seed.length) >>> 0;
    const outputPtr = alloc(capacity) >>> 0;
    if (!bodyPtr || !seedPtr || !outputPtr) return null;

    new Uint8Array(memory.buffer, bodyPtr, body.length).set(body);
    new Uint8Array(memory.buffer, seedPtr, seed.length).set(seed);
    const length = seal(bodyPtr, body.length, seedPtr, seed.length, outputPtr, capacity) | 0;
    if (length <= 98 || length > capacity) return null;

    return new Uint8Array(memory.buffer.slice(outputPtr, outputPtr + length));
  } catch {
    return null;
  }
}

async function decryptWire(sealed, wire) {
  if (!sealed || sealed.length <= 98 || !wire || wire.length < 28) return null;
  try {
    const responseKey = sealed.subarray(0, 32);
    const keyId = sealed[32];
    const ephemeralPublic = sealed.subarray(33, 98);
    const prefix = new TextEncoder().encode("lumen-gate-v2");
    const aad = new Uint8Array(prefix.length + 3 + ephemeralPublic.length);
    aad.set(prefix, 0);
    aad[prefix.length] = 0;
    aad[prefix.length + 1] = 2;
    aad[prefix.length + 2] = keyId;
    aad.set(ephemeralPublic, prefix.length + 3);

    const key = await crypto.subtle.importKey("raw", responseKey, { name: "AES-GCM" }, false, ["decrypt"]);
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: wire.subarray(0, 12), additionalData: aad },
      key,
      wire.subarray(12)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function extractCandidates(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.stream)) return [];
  const candidates = [];
  for (const stream of data.stream) {
    if (!stream || typeof stream !== "object") continue;
    const playlist = String(stream.playlist || "");
    if (playlist.startsWith("https://")) {
      candidates.push([playlist, "Auto"]);
      continue;
    }
    if (stream.type === "file" && stream.qualities && typeof stream.qualities === "object") {
      const entries = Object.entries(stream.qualities).sort((a, b) => {
        const na = /^\d+$/.test(a[0]) ? Number(a[0]) : -1;
        const nb = /^\d+$/.test(b[0]) ? Number(b[0]) : -1;
        return nb - na;
      });
      for (const [q, item] of entries) {
        if (item && typeof item === "object" && item.url) {
          candidates.push([String(item.url), `${q}p`]);
        }
      }
    }
  }
  return candidates;
}

function firstPlaylistUri(playlistText) {
  for (const rawLine of playlistText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line && !line.startsWith("#")) return line;
  }
  return "";
}

async function isPlayable(rawUrl, deadline) {
  let current = rawUrl;
  for (let hop = 0; hop < 3; hop++) {
    const res = await fetchRaw(current, deadline, {}, 4000);
    if (!res) return false;
    const text = new TextDecoder().decode(res.bytes);
    if (!text.trimStart().startsWith("#EXTM3U")) return false;
    const baseUrl = res.url || current;
    const media = firstPlaylistUri(text);
    if (!media) return false;
    if (text.includes("#EXT-X-STREAM-INF:")) {
      current = new URL(media, baseUrl).toString();
      continue;
    }
    const segUrl = new URL(media, baseUrl).toString();
    const seg = await fetchRaw(segUrl, deadline, { headers: { Range: "bytes=0-65535" } }, 4000);
    if (!seg || seg.bytes.length < 188) return false;
    const sample = new TextDecoder().decode(seg.bytes.subarray(0, 100)).toLowerCase().trimStart();
    if (sample.startsWith("<!doctype") || sample.startsWith("<html") || sample.startsWith("{")) return false;
    if (seg.contentType.toLowerCase().includes("text/html")) return false;
    const b = seg.bytes;
    if (
      (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
      (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) ||
      (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

async function tryServer(wasmBytes, serverName, mediaKind, params, deadline) {
  const sealed = await sealRequest(wasmBytes, `/${serverName}/${mediaKind}`, params);
  if (!sealed) return null;
  const resp = await fetchRaw(
    `${API_URL}/g`,
    deadline,
    { method: "POST", body: sealed.subarray(98), contentType: "text/plain;charset=UTF-8" },
    6000
  );
  if (!resp) return null;
  const envelope = await decryptWire(sealed, resp.bytes);
  if (!envelope || !(Number(envelope.status) >= 200 && Number(envelope.status) < 300)) return null;

  const data = envelope.data;
  const candidates = extractCandidates(data);

  if (!candidates.length && data && typeof data === "object" && Array.isArray(data.stream)) {
    for (const st of data.stream.slice(0, 2)) {
      if (!st || typeof st !== "object" || !st.id) continue;
      if (typeof st.id !== "string" && typeof st.id !== "number") continue;
      const nestedParams = Object.assign({}, params, { embed: st.id });
      const nestedSealed = await sealRequest(wasmBytes, `/${serverName}/${mediaKind}`, nestedParams);
      if (!nestedSealed) continue;
      const nestedResp = await fetchRaw(
        `${API_URL}/g`,
        deadline,
        { method: "POST", body: nestedSealed.subarray(98), contentType: "text/plain;charset=UTF-8" },
        2500
      );
      if (!nestedResp) continue;
      const nestedEnv = await decryptWire(nestedSealed, nestedResp.bytes);
      if (nestedEnv) {
        candidates.push(...extractCandidates(nestedEnv.data));
      }
      if (candidates.length) break;
    }
  }

  for (const [url, quality] of candidates) {
    if (isSafeHttpsUrl(url) && (await isPlayable(url, deadline))) {
      return [url, quality];
    }
  }
  return null;
}

function qualityLabel(width, height) {
  let w = width;
  if (!w) w = Math.round((height * 16) / 9);
  if (w >= 3200 || height >= 1800) return "2160p";
  if (w >= 1700 || height >= 1000) return "1080p";
  if (w >= 1100 || height >= 650) return "720p";
  if (w >= 700 || height >= 420) return "480p";
  return "360p";
}

async function fetchMasterVariants(masterUrl, deadline) {
  const res = await fetchRaw(masterUrl, deadline, {}, 3500);
  if (!res) return [];
  const text = new TextDecoder().decode(res.bytes);
  const variants = [];
  const seen = new Set();
  const re = /#EXT-X-STREAM-INF:([^\n]*)\r?\n\s*([^#\s][^\r\n]*)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const attrs = m[1];
    const uri = m[2].trim();
    const resMatch = attrs.match(/RESOLUTION=(\d+)x(\d+)/);
    if (!resMatch || seen.has(uri)) continue;
    seen.add(uri);
    const hdr = attrs.includes("VIDEO-RANGE=PQ") || attrs.includes("VIDEO-RANGE=HLG");
    variants.push([Number(resMatch[1]), Number(resMatch[2]), uri, hdr]);
  }
  return variants;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const isSeries = isSeriesType(mediaType);
  let sNum = null;
  let eNum = null;
  if (isSeries) {
    sNum = Number(season);
    eNum = Number(episode);
    if (!Number.isInteger(sNum) || !Number.isInteger(eNum) || sNum < 1 || eNum < 1) return [];
  }

  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  const { tmdb, label } = await resolveTmdbAndLabel(tmdbId, isSeries, sNum, eNum, deadline);
  if (!tmdb || !/^\d+$/.test(tmdb)) return [];

  const [wasmBytes, serversData] = await Promise.all([
    getWasmBytes(deadline),
    fetchJson(`${API_URL}/servers`, deadline, 3000),
  ]);
  if (!wasmBytes || !Array.isArray(serversData.servers)) return [];

  const servers = serversData.servers
    .filter(
      (item) =>
        item &&
        typeof item === "object" &&
        String(item.status || "").toLowerCase() === "ok" &&
        VERIFIED_SERVERS.has(String(item.name || "").toLowerCase())
    )
    .map((item) => String(item.name));

  if (!servers.length) return [];

  const kind = isSeries ? "series" : "movie";
  const params = isSeries ? { tmdb, season: String(sNum), episode: String(eNum) } : { tmdb };

  // Race servers for the first playable stream
  const winner = await new Promise((resolve) => {
    let pending = servers.length;
    let settled = false;
    for (const server of servers) {
      tryServer(wasmBytes, server, kind, params, deadline)
        .then((res) => {
          if (!settled && res) {
            settled = true;
            resolve(res);
          }
        })
        .catch(() => {})
        .finally(() => {
          pending -= 1;
          if (!settled && pending === 0) resolve(null);
        });
    }
  });

  if (!winner) return [];
  const [url, quality] = winner;

  const makeStream = (streamUrl, q, extra = "") => ({
    name: `CineJoy ${q}`,
    title: `${label ? `${label}\n` : ""}${q}${extra ? ` ${extra}` : ""} | Cinejoy`,
    url: streamUrl,
    quality: q,
    headers: Object.assign({}, BASE_HEADERS),
    behaviorHints: { proxyHeaders: { request: Object.assign({}, BASE_HEADERS) } },
  });

  const variants = await fetchMasterVariants(url, deadline);
  if (!variants.length) return [makeStream(url, quality)];

  variants.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  return variants.map(([w, h, uri, hdr]) => {
    const q = qualityLabel(w, h);
    const extra = [hdr ? "HDR" : "", w ? `(${w}x${h})` : ""].filter(Boolean).join(" ");
    return makeStream(`${url}#pb-variant=${uri}`, q, extra);
  });
}

module.exports = { getStreams };
