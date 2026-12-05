"use strict";

// --- Shared Nuvio / CloudStream Helpers ---
const CryptoJS = require("crypto-js");

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

const POPULAR_GENRES = [
  "Action", "Adventure", "Animation", "Biography", "Comedy", "Crime", "Documentary",
  "Drama", "Family", "Fantasy", "History", "Horror", "Music",
  "Mystery", "Romance", "Sci-Fi", "Thriller", "War", "Western",
];

const BOLLYFLIX_GENRES = [
  "Action", "Adventure", "Animation", "Comedy", "Crime", "Drama",
  "Fantasy", "Historical", "Horror", "Mystery", "Political",
  "Romance", "Sci-Fi", "Thriller",
];

const POPULAR_YEARS = Array.from({ length: 12 }, (_, i) => String(2026 - i));
const BOLLYFLIX_YEARS = Array.from({ length: 26 }, (_, i) => String(2026 - i)).concat(["1880-2000"]);

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

function unescapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(str) {
  return String(str || "").replace(/<[^>]+>/g, " ");
}

function urlJoin(base, rel) {
  try {
    return new URL(String(rel), String(base)).toString();
  } catch {
    return String(rel || "");
  }
}

function safeUrl(url) {
  if (!url) return "";
  const s = String(url).trim();
  try {
    const u = new URL(s);
    return u.toString();
  } catch {
    return s.replace(/ /g, "%20");
  }
}

function convertRawGitUrl(url) {
  const m = String(url || "").match(/^https:\/\/raw\.githubusercontent\.com\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+)\/(.*)$/);
  if (!m) return null;
  const [, user, repo, rest] = m;
  const idx = rest.indexOf("/");
  const branch = idx === -1 ? rest : rest.slice(0, idx);
  const path = idx === -1 ? "" : rest.slice(idx + 1);
  return `https://cdn.jsdelivr.net/gh/${user}/${repo}@${branch}/${path}`;
}

async function fetchRaw(url, opts = {}, timeoutMs = 12000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const headers = Object.assign({ "User-Agent": DEFAULT_USER_AGENT, Accept: "*/*" }, opts.headers || {});
    return await fetch(safeUrl(url), {
      method: opts.method || "GET",
      headers,
      body: opts.body,
      redirect: opts.redirect || "follow",
      signal: controller ? controller.signal : undefined,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function httpGetText(url, headers = null, timeoutMs = 12000) {
  if (!url) return "";
  try {
    const resp = await fetchRaw(url, { headers: headers || {} }, timeoutMs);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.text();
  } catch (err) {
    const cdn = convertRawGitUrl(url);
    if (cdn) {
      try {
        const resp2 = await fetchRaw(cdn, { headers: headers || {} }, timeoutMs);
        if (resp2.ok) return await resp2.text();
      } catch {}
    }
    throw err;
  }
}

async function httpPostForm(url, formObj, headers = null, timeoutMs = 10000) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(formObj || {})) {
    body.set(k, v == null ? "" : String(v));
  }
  const hdrs = Object.assign({ "Content-Type": "application/x-www-form-urlencoded" }, headers || {});
  const resp = await fetchRaw(url, { method: "POST", headers: hdrs, body: body.toString() }, timeoutMs);
  return { ok: resp.ok, status: resp.status, headers: resp.headers, text: await resp.text(), url: resp.url };
}

async function resolveShortLink(url, timeoutMs = 5000) {
  try {
    const resp = await fetchRaw(url, { redirect: "manual" }, timeoutMs);
    const loc = resp.headers.get("location");
    return loc ? urlJoin(url, loc) : url;
  } catch {
    return url;
  }
}

let _dynamicDomainsCache = null;
let _dynamicDomainsCacheTime = 0;

async function getDynamicDomain(key, defaultUrl = null) {
  const now = Date.now();
  const kLower = String(key || "").toLowerCase();
  if (_dynamicDomainsCache && now - _dynamicDomainsCacheTime <= 3600000) {
    return _dynamicDomainsCache[kLower] || defaultUrl;
  }
  for (const url of [
    "https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json",
    "https://raw.githubusercontent.com/SaurabhKaperwan/Utils/refs/heads/main/urls.json",
  ]) {
    try {
      const txt = await httpGetText(url, null, 3500);
      const data = JSON.parse(txt);
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const map = {};
        for (const [k, v] of Object.entries(data)) {
          if (typeof v === "string" && v.startsWith("http")) {
            map[k.toLowerCase()] = v.replace(/\/+$/, "");
          }
        }
        _dynamicDomainsCache = map;
        _dynamicDomainsCacheTime = now;
        break;
      }
    } catch {}
  }
  return (_dynamicDomainsCache && _dynamicDomainsCache[kLower]) || defaultUrl;
}

function cleanMediaTitle(titleText) {
  if (!titleText) return { title: "", year: "" };
  let text = unescapeHtml(String(titleText)).trim();
  text = text.replace(/^(?:download|permanent link to|watch|stream|view)\s+/i, "").trim();
  text = text
    .replace(
      /\s*[-~|@]\s*(?:bollyflix|hdhub4u|moviesmod|moviesdrive|vegamovies|dudefilms|zinkmovies|cinestream|katmoviehd|luxmovies|topmovies|extrapost|filmyfly|filmyzilla|desiremovies|mkvking|allmovieshub|rogmovies|toonstream).*$/i,
      ""
    )
    .trim();
  const ym = text.match(/\b((?:19|20)\d{2})\b/);
  const year = ym ? ym[1] : "";

  const splitRe =
    /\s*(?:\[[^\]]*\]|\{[^}]*\}|\|.*$|\b(?:unrated|uncut|extended(?:\s+edition)?|director'?s\s+cut|theatrical(?:\s+cut)?|limited|proper|repack|remaster(?:ed)?|anniversary\s+edition|special\s+edition|blu[ .-]?ray|brrip|web[ .-]?dl|webrip|hdrip|hq-hdrip|dvdrip|hdtv|hdtc|hq-hdtc|ds4k|imax|predvd|hdcam|camrip|dvd|x26[45]|hevc|h26[45]|avc|esubs?|multi\s*subs?|atmos|eac3|dts|aac|ac3|(?:2160|1080|720|480)p|4k|dual\s*audio|multi\s*audio|full\s*movie|full\s*series|primevideo|netflix|amzn|disney\+?|hulu|zee5|sonyliv|hotstar|jiocinema|org|download)\b)/i;
  let base = text.split(splitRe, 1)[0].replace(/^[\s.\-_:|~()\[\]{}]+|[\s.\-_:|~()\[\]{}]+$/g, "");
  base = base.replace(/[\s(\[]*(?:19|20)\d{2}[)\]]*.*$/, "").replace(/^[\s.\-_:|~()\[\]{}]+|[\s.\-_:|~()\[\]{}]+$/g, "");
  let clean = base;
  while (true) {
    const prev = clean;
    clean = clean
      .replace(
        /[\s(\[]*(?:(?:19|20)\d{2}|Season\s*\d+(?:\s*[-–&,]\s*\d+)?|S\d{1,2}(?:\s*[-–&,]\s*S?\d{1,2})?|Complete\s*(?:Series)?|All\s*Episodes?|Episodes?\s*\d+(?:\s*[-–&,]\s*\d+)?)[)\]]*\s*$/i,
        ""
      )
      .replace(/^[\s.\-_:|~()\[\]{}]+|[\s.\-_:|~()\[\]{}]+$/g, "");
    clean = clean
      .replace(
        /[\s(\[]*(?:(?:hindi|tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|gujarati|urdu|english|korean|japanese|chinese|spanish|french|german|russian|italian|south)\s+(?:movie|film|series|web\s*series|drama|dubbed)|dual\s*audio|multi\s*audio|dubbed|subbed)[)\]]*\s*$/i,
        ""
      )
      .replace(/^[\s.\-_:|~()\[\]{}]+|[\s.\-_:|~()\[\]{}]+$/g, "");
    if (clean === prev) break;
  }
  clean = clean.replace(/\s+/g, " ").trim();
  return { title: clean || base || text, year };
}

function extractMediaYear(value, fallbackText = "") {
  for (const cand of [value, fallbackText]) {
    if (!cand) continue;
    const m = String(cand).match(/\b((?:19|20)\d{2})\b/);
    if (m) return Number(m[1]);
  }
  return null;
}

function normalizeStreamMediaType(val) {
  if (!val) return null;
  const s = String(val).toLowerCase().trim();
  if (s === "movie" || s === "movies") return "movie";
  if (["series", "tv", "show", "shows", "tvseries", "anime"].includes(s)) return "series";
  if (s === "live" || s === "livestream") return "live";
  return "other";
}

function isStrictTitleMatch(target, candidate) {
  if (!target || !candidate) return false;
  const t1 = String(target).toLowerCase().replace(/[^\w\s]/g, "").split(/\s+/).filter(Boolean);
  const t2 = String(candidate).toLowerCase().replace(/[^\w\s]/g, "").split(/\s+/).filter(Boolean);
  if (!t1.length || !t2.length) return false;
  const s1 = t1.join(" ");
  const s2 = t2.join(" ");
  return s1 === s2 || (s2.includes(s1) && t1.length >= 2);
}

function matchesAllQueryTerms(query, candidate) {
  if (!query || !candidate) return false;
  const qWords = (String(query).toLowerCase().match(/\w+/g) || []).filter((w) => w.length > 1);
  if (!qWords.length) return false;
  const cLower = String(candidate).toLowerCase();
  return qWords.every((w) => cLower.includes(w));
}

function isCloudstreamSeries(title, url = "") {
  const combo = `${title || ""} ${url || ""}`.toLowerCase();
  return /\b(season\b|series\b|tvshow|s\d{1,2}(?:e\d{1,2})?|episodes?|ep\s*\d+)\b/.test(combo);
}

function parseArchiveEpisodes(html) {
  if (!html) return {};
  const episodes = {};
  const hostHints = [
    "hubcloud", "fastdl", "nexdrive", "drive", "filebee", "gdflix",
    "pixeldrain", "only-apis", "dl.", "vcloud", "gofile", "mixdrop",
    "streamwish", "vidhide", "streamtape", "dood", "thenaukriadda", "fastdlserver",
  ];
  const hasHostOrExt = (u) => {
    const low = u.toLowerCase();
    return hostHints.some((k) => low.includes(k)) || [".mkv", ".mp4", ".m3u8", ".mpd"].some((e) => low.endsWith(e) || low.includes(`${e}?`));
  };
  const addEp = (epNum, href, label) => {
    if (!episodes[epNum]) episodes[epNum] = [];
    if (!episodes[epNum].some(([eh]) => eh === href)) {
      episodes[epNum].push([href, label]);
    }
  };

  const splitRe = /(?:<(?:h[1-6]|strong|b|p|span)[^>]*>\s*(?:EP|Episode|E)\.?\s*(\d{1,4})|-?:\s*Episodes?:\s*(\d{1,4})\s*:-?)/gi;
  const parts = String(html).split(splitRe);
  if (parts.length > 1) {
    for (let i = 1; i + 2 < parts.length; i += 3) {
      const epStr = parts[i] || parts[i + 1];
      const block = parts[i + 2] || "";
      if (epStr && /^\d+$/.test(epStr)) {
        const epNum = Number(epStr);
        const linkRe = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        let m;
        while ((m = linkRe.exec(block)) !== null) {
          const hClean = m[1].trim();
          if (hasHostOrExt(hClean)) addEp(epNum, hClean, stripTags(m[2]).trim());
        }
      }
    }
  }

  const anchorRe = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let am;
  while ((am = anchorRe.exec(html)) !== null) {
    const h = am[1].trim();
    const cleanT = stripTags(am[2]).trim();
    const epM = cleanT.match(/\b(?:EP|Episode|E)\.?\s*(\d{1,4})\b/i);
    if (epM && hasHostOrExt(h)) {
      addEp(Number(epM[1]), h, cleanT);
    }
  }
  return episodes;
}

// --- JsUnpacker (Dean Edwards P.A.C.K.E.R.) ---
class JsUnpacker {
  constructor(packedJs = "") {
    this.packedJs = packedJs || "";
  }
  detect(text = null) {
    const target = text === null ? this.packedJs : String(text || "");
    const js = target.replace(/\s+/g, "");
    return /eval\(function\(p,a,c,k,e,[rd]/.test(js);
  }
  unpack(text = null) {
    const target = text === null ? this.packedJs : String(text || "");
    if (!target) return "";
    let match = target.match(/}\s*\('([\s\S]*?)',\s*(\d+|[a-zA-Z0-9]+),\s*(\d+),\s*'([^']*)'\.split\('\|'\)/);
    if (!match) {
      match = target.match(/}\s*\(\s*"([\s\S]*?)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*"([^"]*)"\.split\('\|'\)/);
    }
    if (!match) return "";
    const [, payload, radixStr, , symtabStr] = match;
    const radix = /^\d+$/.test(radixStr) ? Number(radixStr) : 36;
    const symtab = symtabStr.split("|");
    const ALPHABET_62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

    const unbase = (word) => {
      if (radix <= 36) {
        const val = parseInt(word, radix);
        return Number.isNaN(val) ? null : val;
      }
      let ret = 0;
      for (let i = 0; i < word.length; i++) {
        const c = word[word.length - 1 - i];
        const v = ALPHABET_62.indexOf(c);
        if (v < 0 || v >= radix) return null;
        ret += v * Math.pow(radix, i);
      }
      return ret;
    };

    return payload.replace(/\b[a-zA-Z0-9_]+\b/g, (w) => {
      const idx = unbase(w);
      if (idx !== null && idx >= 0 && idx < symtab.length && symtab[idx]) {
        return symtab[idx];
      }
      return w;
    });
  }
}

function getAndUnpack(str) {
  if (!str) return "";
  const m = String(str).match(/eval\(function\(p,a,c,k,e,[\s\S]*?\)\)/);
  if (m) {
    const out = new JsUnpacker(m[0]).unpack();
    if (out) return out;
  }
  const u = new JsUnpacker(str);
  if (u.detect()) {
    const out = u.unpack();
    if (out) return out;
  }
  return String(str);
}

function rot13(str) {
  return String(str).replace(/[a-zA-Z]/g, (c) => {
    const base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function decodeBase64Str(b64) {
  let clean = String(b64 || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4 !== 0) clean += "=";
  if (typeof Buffer !== "undefined") {
    return Buffer.from(clean, "base64").toString("utf8");
  }
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function bytesToWordArray(bytes) {
  const words = [];
  for (let i = 0; i < bytes.length; i += 4) {
    words.push(
      ((bytes[i] || 0) << 24) |
        ((bytes[i + 1] || 0) << 16) |
        ((bytes[i + 2] || 0) << 8) |
        (bytes[i + 3] || 0)
    );
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}

function aes128CbcDecrypt(cipherB64OrBytes, keyBytes, ivBytes) {
  try {
    const ctWords =
      typeof cipherB64OrBytes === "string"
        ? CryptoJS.enc.Base64.parse(cipherB64OrBytes)
        : bytesToWordArray(cipherB64OrBytes);
    const keyWords = bytesToWordArray(keyBytes);
    const ivWords = bytesToWordArray(ivBytes);
    const dec = CryptoJS.AES.decrypt({ ciphertext: ctWords }, keyWords, {
      iv: ivWords,
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    });
    return dec.toString(CryptoJS.enc.Utf8);
  } catch {
    return "";
  }
}

// --- Video Locker Extractors ---

async function resolveHdhub4uShortLink(targetUrl, timeoutMs = 8000) {
  try {
    const html = await httpGetText(targetUrl, null, timeoutMs);
    let m = html.match(/s\('o','([A-Za-z0-9+/=]+)'/);
    if (!m) m = html.match(/ck\('_wp_http_\d+','([^']+)'/);
    if (m) {
      const d1 = decodeBase64Str(m[1]);
      const d2 = decodeBase64Str(d1);
      const d3 = rot13(d2);
      const d4 = decodeBase64Str(d3);
      const obj = JSON.parse(d4);
      const o = obj.o || obj.data;
      if (o) return decodeBase64Str(o);
    }
  } catch {}
  return null;
}

async function extractHblinksSources(targetUrl, referer = null) {
  try {
    const html = await httpGetText(targetUrl, { Referer: referer || targetUrl }, 8000);
    const re = /href\s*=\s*["'](https?:\/\/[^"']*(?:hubcloud|hubdrive|hubcdn|gdflix|vcloud|nexdrive|fastdl|pixeldrain|dood|streamtape|streamwish|vidhide)[^"']*)["']/gi;
    const links = [];
    let m;
    while ((m = re.exec(html)) !== null) links.push(m[1]);
    const results = await Promise.all(links.slice(0, 6).map((h) => extractVideoStreams(h, targetUrl)));
    return results.flat();
  } catch {
    return [];
  }
}

async function resolveLinkpilotShortLink(targetUrl, timeoutMs = 10000) {
  try {
    const html = await httpGetText(targetUrl, null, timeoutMs);
    let m = html.match(/name=["']_lp_http["']\s+value=["']([^"']+)["']/);
    if (!m) m = html.match(/value=["']([^"']+)["']\s+name=["']_lp_http["']/);
    if (!m) return null;
    const u = new URL(targetUrl);
    const base = `${u.protocol}//${u.host}`;
    const r1 = await httpPostForm(`${base}/`, { _lp_http: m[1] }, { Referer: targetUrl }, timeoutMs);
    const inputs2 = {};
    for (const inp of r1.text.matchAll(/<input\b[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)) {
      inputs2[inp[1]] = inp[2];
    }
    const actM = r1.text.match(/<form\b[^>]*action=["']([^"']+)["']/i);
    if (!actM || !Object.keys(inputs2).length) return null;
    const actUrl = urlJoin(base, actM[1]);
    const r2 = await httpPostForm(actUrl, inputs2, { Referer: `${base}/` }, timeoutMs);
    const cm = r2.text.match(/sc\(["']([^"']+)["'],\s*["']([^"']+)["']/);
    if (!cm) return null;
    const html3 = await httpGetText(`${base}/?lp_go=${encodeURIComponent(cm[1])}`, {
      Cookie: `${cm[1]}=${cm[2]}`,
      Referer: actUrl,
    }, timeoutMs);
    const dm = html3.match(/window\.location\.replace\(["']([^"']+)["']/);
    return dm ? dm[1].replace(/\\\//g, "/") : null;
  } catch {
    return null;
  }
}

async function extractDriveseedSources(targetUrl, referer = null) {
  const sources = [];
  try {
    let curUrl = targetUrl;
    if (curUrl.includes("/r?") || curUrl.includes("key=")) {
      const rHtml = await httpGetText(curUrl, { Referer: referer || "" }, 6000);
      const mr = rHtml.match(/window\.location\.replace\(["']([^"']+)["']/);
      if (mr) curUrl = urlJoin(curUrl, mr[1].replace(/\\\//g, "/"));
    }
    const fileHtml = await httpGetText(curUrl, { Referer: targetUrl }, 8000);
    const qM = fileHtml.match(/(\d{3,4})[pP]/);
    const qVal = qM ? `${qM[1]}p` : "720p";
    const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(fileHtml)) !== null) {
      const hClean = m[1].trim();
      const tClean = stripTags(m[2]).trim();
      const tUpper = tClean.toUpperCase();
      if (["CLOUD DOWNLOAD", "INSTANT DOWNLOAD", "INSTANT DOWNLOAD V2", "DIRECT DOWNLOAD"].some((k) => tUpper.includes(k))) {
        const fullUrl = urlJoin(curUrl, hClean);
        if (fullUrl.startsWith("http://") || fullUrl.startsWith("https://")) {
          sources.push({
            name: `DriveSeed [${tClean}]`,
            url: fullUrl,
            quality: qVal,
            headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: curUrl },
            is_hls: fullUrl.includes(".m3u8"),
          });
        }
      }
    }
  } catch {}
  return sources;
}

function extractJwplayerStreams(scriptOrHtml, sourceName = "Stream", mainUrl = "", headers = null) {
  if (!scriptOrHtml) return [];
  const reqHeaders = Object.assign({}, headers || {});
  if (mainUrl && !reqHeaders.Referer) reqHeaders.Referer = mainUrl;
  if (!reqHeaders["User-Agent"]) reqHeaders["User-Agent"] = DEFAULT_USER_AGENT;

  const streams = [];
  const seen = new Set();
  const re1 = /[:=]\s*["'](https?:\/\/[^"'\s]+(?:\.m3u8|master\.txt)[^"'\s]*)["']/g;
  let matches = Array.from(scriptOrHtml.matchAll(re1), (m) => m[1]);
  if (!matches.length) {
    matches = Array.from(scriptOrHtml.matchAll(/["'](https?:\/\/[^"'\s]+(?:\.m3u8|master\.txt)[^"'\s]*)["']/g), (m) => m[1]);
  }
  for (const u of matches) {
    const cUrl = u.replace(/\\\//g, "/");
    if (!seen.has(cUrl)) {
      seen.add(cUrl);
      streams.push({ name: sourceName, url: cUrl, headers: reqHeaders, is_hls: true });
    }
  }
  for (const m of scriptOrHtml.matchAll(/["']?file["']?\s*:\s*["'](https?:\/\/[^"'\s]+)["']/g)) {
    const cUrl = m[1].replace(/\\\//g, "/");
    if (!seen.has(cUrl)) {
      seen.add(cUrl);
      streams.push({ name: sourceName, url: cUrl, headers: reqHeaders, is_hls: cUrl.includes(".m3u8") || cUrl.includes(".txt") });
    }
  }
  return streams;
}

function extractPixeldrainStream(url) {
  if (!url) return [];
  let m = String(url).match(/pixeldrain\.(?:com|dev)\/u\/([a-zA-Z0-9_-]+)/);
  if (!m) m = String(url).match(/\/api\/file\/([a-zA-Z0-9_-]+)/);
  if (!m) return [];
  return [{
    name: "PixelDrain",
    url: `https://pixeldrain.com/api/file/${m[1]}?download`,
    headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: url },
    is_hls: false,
  }];
}

async function extractDoodstream(url) {
  if (!url) return [];
  const embedUrl = String(url).replace(/\/d\/([a-zA-Z0-9_-]+)/, "/e/$1");
  try {
    const html = await httpGetText(embedUrl, { Referer: url }, 7000);
    const mMd5 = html.match(/\/pass_md5\/([^'"]+)/);
    if (!mMd5) return [];
    const token = mMd5[1];
    const u = new URL(embedUrl);
    const md5Resp = (await httpGetText(`${u.protocol}//${u.host}/pass_md5/${token}`, { Referer: embedUrl }, 7000)).trim();
    if (!md5Resp) return [];
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let randStr = "";
    for (let i = 0; i < 10; i++) randStr += chars[Math.floor(Math.random() * chars.length)];
    return [{
      name: "DoodStream",
      url: `${md5Resp}${randStr}?token=${token}`,
      headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: embedUrl },
      is_hls: false,
    }];
  } catch {
    return [];
  }
}

async function extractStreamtape(url) {
  if (!url) return [];
  try {
    const html = await httpGetText(url, { Referer: url }, 7000);
    const u = new URL(url);
    const base = `${u.protocol}//${u.host}`;
    let m = html.match(/getElementById\(["'](?:no)?robotlink["']\)\.innerHTML\s*=\s*["']([^"']+)["']\s*\+\s*\(["']([^"']+)["']\)\.substring\((\d+)\)(?:\.substring\((\d+)\))?/);
    if (m) {
      let path = m[1] + m[2].slice(Number(m[3])).slice(m[4] ? Number(m[4]) : 0);
      if (path.startsWith("//")) path = `${u.protocol}${path}`;
      else if (!path.startsWith("http")) path = `${base}${path}`;
      return [{ name: "StreamTape", url: path, headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: url }, is_hls: false }];
    }
    m = html.match(/id=["']norobotlink["'][^>]*>([^<]+)</);
    if (m) {
      let path = m[1].trim();
      if (path.startsWith("//")) path = `${u.protocol}${path}`;
      else if (!path.startsWith("http")) path = `${base}${path}`;
      return [{ name: "StreamTape", url: path, headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: url }, is_hls: false }];
    }
  } catch {}
  return [];
}

async function extractMixdrop(url) {
  if (!url) return [];
  let embedUrl = String(url).replace(/\/(?:f|e)\/([a-zA-Z0-9_-]+)/, "/e/$1");
  if (!embedUrl.includes("/e/")) {
    const m = String(url).match(/\/([a-zA-Z0-9_-]+)$/);
    if (m) embedUrl = `https://mixdrop.co/e/${m[1]}`;
  }
  try {
    const html = await httpGetText(embedUrl, { Referer: url }, 7000);
    let m = html.match(/(?:wurl|vsurl)\s*=\s*["'](https?:)?(\/\/[^"']+)["']/);
    if (!m) {
      for (const sm of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
        if (sm[1].includes("eval(function(p,a,c,k,e,")) {
          const unpacked = getAndUnpack(sm[1]);
          m = unpacked.match(/(?:wurl|vsurl)\s*=\s*["'](https?:)?(\/\/[^"']+)["']/);
          if (m) break;
        }
      }
    }
    if (m) {
      const streamUrl = m[1] ? `${m[1]}${m[2]}` : `https:${m[2]}`;
      return [{ name: "MixDrop", url: streamUrl, headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: embedUrl }, is_hls: false }];
    }
  } catch {}
  return [];
}

async function extractJwHost(url, sourceName) {
  if (!url) return [];
  try {
    const html = await httpGetText(url, { Referer: url }, 7000);
    let streams = extractJwplayerStreams(html, sourceName, url);
    if (!streams.length && html.includes("eval(function(p,a,c,k,e,")) {
      streams = extractJwplayerStreams(getAndUnpack(html), sourceName, url);
    }
    return streams;
  } catch {
    return [];
  }
}

async function extractGofile(url) {
  if (!url) return [];
  const m = String(url).match(/gofile\.io\/(?:d\/|download\/)?([a-zA-Z0-9_-]+)/);
  if (!m) return [];
  try {
    const tokData = JSON.parse(await httpGetText("https://api.gofile.io/accounts", null, 6000));
    const token = tokData && tokData.data && tokData.data.token;
    if (!token) return [];
    const cData = JSON.parse(
      await httpGetText(`https://api.gofile.io/contents/${m[1]}?wt=4fd6sg89d7s6`, { Authorization: `Bearer ${token}` }, 8000)
    );
    const files = (cData && cData.data && cData.data.children) || {};
    return Object.values(files)
      .filter((f) => f && f.link)
      .map((f) => ({
        name: `GoFile (${f.name || "GoFile"})`,
        url: f.link,
        headers: { "User-Agent": DEFAULT_USER_AGENT, Cookie: `accountToken=${token}` },
        is_hls: false,
      }));
  } catch {
    return [];
  }
}

async function extractVoe(url) {
  if (!url) return [];
  try {
    let cur = url;
    let html = await httpGetText(cur, { Referer: cur }, 7000);
    const m = html.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/);
    if (m) {
      cur = m[1];
      html = await httpGetText(cur, { Referer: cur }, 7000);
    }
    const mHls = html.match(/['"](?:hls|file)['"]\s*:\s*['"](https?:\/\/[^'"]+master\.m3u8[^'"]*)['"]/);
    if (mHls) {
      return [{ name: "VOE", url: mHls[1], headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: cur }, is_hls: true }];
    }
  } catch {}
  return [];
}

async function extractHubcdnDirect(hubcdnUrl, referer = null) {
  try {
    const html = await httpGetText(hubcdnUrl, { Referer: referer || hubcdnUrl }, 8000);
    const m = html.match(/var\s+reurl\s*=\s*["']([^"']+)["']/);
    if (m && m[1].includes("?r=")) {
      const b64 = m[1].split("?r=")[1].split("&")[0];
      const dec = decodeBase64Str(b64);
      if (dec.includes("link=")) return dec.split("link=")[1].split("&")[0];
    }
  } catch {}
  return null;
}

async function resolveHubcloudRedirect(url) {
  try {
    let cur = url;
    for (let i = 0; i < 5; i++) {
      const resp = await fetchRaw(cur, { redirect: "manual" }, 5000);
      const hx = resp.headers.get("hx-redirect");
      if (hx) {
        cur = urlJoin(cur, hx.trim());
        continue;
      }
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location");
        if (!loc) break;
        cur = urlJoin(cur, loc.trim());
        if (cur.includes("link=")) {
          const u = new URL(cur);
          if (u.searchParams.has("link")) return u.searchParams.get("link");
        }
        continue;
      }
      break;
    }
    return cur;
  } catch {
    return url;
  }
}

async function extractHubcloudSources(url, referer = null) {
  const sources = [];
  try {
    let curUrl = String(url);
    let curRef = referer || curUrl;
    const low = curUrl.toLowerCase();

    if (["nexdrive.", "fastdl.", "vcloud."].some((k) => low.includes(k))) {
      const html = await httpGetText(curUrl, { Referer: curRef }, 6000);
      if (low.includes("nexdrive.")) {
        const mf = html.match(/href=["'](https?:\/\/fastdl\.[^"']+)["']/);
        if (mf) return await extractHubcloudSources(mf[1], curUrl);
      }
      const ml = html.match(/link=(https?:\/\/[^"'\s;]+)/);
      if (ml) {
        return [{ name: "Direct Google CDN", url: ml[1], headers: { "User-Agent": DEFAULT_USER_AGENT }, is_hls: false }];
      }
    }

    if (low.includes("hubdrive.")) {
      const html = await httpGetText(curUrl, { Referer: curRef }, 8000);
      const m = html.match(/<a[^>]+href=["'](https?:\/\/hubcloud\.[^"']+)["']/);
      if (!m) return [];
      curUrl = m[1];
      curRef = curUrl;
    }

    if (curUrl.toLowerCase().includes("hubcloud.") && !curUrl.toLowerCase().includes("hubcloud.php")) {
      const html = await httpGetText(curUrl, { Referer: curRef }, 8000);
      let m =
        html.match(/<a[^>]+id=["']download["'][^>]+href=["']([^"']+)["']/i) ||
        html.match(/<a[^>]+href=["']([^"']+)["'][^>]+id=["']download["']/i) ||
        html.match(/<a[^>]+href=["'](https?:\/\/[^"']*hubcloud\.php[^"']*)["']/i) ||
        html.match(/<a[^>]+href=["']([^"']*(?:\/download\/|\/drive\/|hubcloud\.php)[^"']*)["']/i);
      if (!m) return [];
      curUrl = urlJoin(curUrl, m[1].trim());
      curRef = curUrl;
    }

    const html = await httpGetText(curUrl, { Referer: curRef }, 8000);
    const dlMatches = Array.from(html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));

    await Promise.all(
      dlMatches.map(async (m) => {
        const dlHref = m[1];
        const dlClean = stripTags(m[2]).trim();
        const dlUpper = dlClean.toUpperCase();
        const fullDl = urlJoin(curUrl, dlHref.trim());
        const fullLower = fullDl.toLowerCase();

        if (
          dlUpper.includes("TELEGRAM") ||
          dlUpper.includes("LOGIN") ||
          ["t.me/", "telegram.me/", "telegram.org/", "adminv2/add.php", "/login"].some((b) => fullLower.includes(b))
        ) {
          return;
        }

        if (dlUpper.includes("PIXELDRAIN") || fullLower.includes("pixeldrain.")) {
          sources.push(...extractPixeldrainStream(fullDl));
        } else if (dlUpper.includes("GOFILE") || fullLower.includes("gofile.")) {
          sources.push(...(await extractGofile(fullDl)));
        } else if (
          ["FAST CLOUD", "DOWNLOAD", "FSL", "DIRECT"].some((k) => dlUpper.includes(k)) ||
          ["/drive/", "/download/", "workers.dev"].some((k) => fullLower.includes(k))
        ) {
          const resolved = await resolveHubcloudRedirect(fullDl);
          const resLower = (resolved || "").toLowerCase();
          if (!resolved || ["t.me/", "telegram.me/", "pages.dev/"].some((b) => resLower.includes(b))) return;
          if (resLower.includes("hubcdn.")) {
            const direct = await extractHubcdnDirect(resolved, curUrl);
            if (direct) {
              sources.push({
                name: `HubCloud [${dlClean || "Direct"}]`,
                url: direct,
                headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: resolved },
                is_hls: direct.includes(".m3u8"),
              });
            }
          } else if (resLower.includes("gofile.")) {
            sources.push(...(await extractGofile(resolved)));
          } else if (resolved.startsWith("http://") || resolved.startsWith("https://")) {
            sources.push({
              name: `HubCloud [${dlClean || "Server"}]`,
              url: resolved,
              headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: curUrl },
              is_hls: resolved.includes(".m3u8"),
            });
          }
        }
      })
    );
  } catch {}
  return sources;
}

async function extractMultiupMirrors(multiupUrl, referer = null) {
  if (!multiupUrl) return [];
  const sources = [];
  try {
    const html = await httpGetText(String(multiupUrl).trim(), { Referer: referer || "" }, 8000);
    const links = new Set();
    for (const m of html.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) links.add(m[1]);
    for (const m of html.matchAll(/https?:\/\/(?:www\.)?(?:mixdrop|pixeldrain|streamtape|filelions|vidhide)[^\s"'<>]+/gi)) links.add(m[0]);
    const res = await Promise.all(
      Array.from(links).slice(0, 8).map(async (link) => {
        const low = link.toLowerCase();
        if (low.includes("mixdrop.") || low.includes("mdy48tn97.com")) return extractMixdrop(link);
        if (low.includes("pixeldrain.")) return extractPixeldrainStream(link);
        if (low.includes("streamtape.") || low.includes("watchadsontape.")) return extractStreamtape(link);
        if (low.includes("filelions.") || low.includes("vidhide.")) return extractJwHost(link, "VidHide");
        return [];
      })
    );
    sources.push(...res.flat());
  } catch {}
  return sources;
}

async function extractGdflixSources(url, referer = null) {
  if (!url) return [];
  let targetUrl = unescapeHtml(String(url).trim());
  if (targetUrl.includes("fastdlserver") || targetUrl.includes("dl.")) {
    const loc = await resolveShortLink(targetUrl, 5000);
    if (loc && loc !== targetUrl) targetUrl = loc;
  }

  const candidateUrls = [targetUrl];
  try {
    const u = new URL(targetUrl);
    const dynHost = (await getDynamicDomain("gdflix", "https://new9.gdflix.io")).replace(/\/+$/, "");
    if (u.host && dynHost) {
      const alt = `${dynHost}${u.pathname}${u.search}`;
      if (alt !== targetUrl) candidateUrls.push(alt);
    }
  } catch {}

  let html = "";
  for (const cUrl of candidateUrls) {
    try {
      html = await httpGetText(cUrl, { Referer: referer || "" }, 8000);
      if (html) {
        targetUrl = cUrl;
        break;
      }
    } catch {}
  }
  if (!html) return [];

  const qM = html.match(/(\d{3,4})[pP]/);
  const qVal = qM ? `${qM[1]}p` : "720p";
  const sources = [];
  const anchors = Array.from(html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));

  await Promise.all(
    anchors.map(async (m) => {
      const link = unescapeHtml(m[1].trim());
      const tClean = stripTags(m[2]).trim();
      const tUpper = tClean.toUpperCase();

      if (link.toUpperCase().includes("PIXELDRA")) {
        for (const s of extractPixeldrainStream(link)) {
          s.quality = qVal;
          s.name = "GDFlix [PixelDrain]";
          sources.push(s);
        }
      } else if (["DIRECT DL", "DIRECT SERVER", "FSL V2", "CLOUD DOWNLOAD [R2]", "CLOUD DOWNLOAD"].some((k) => tUpper.includes(k))) {
        const pm = link.match(/[?&]url=([^&]+)/);
        const realUrl = urlJoin(targetUrl, pm ? decodeURIComponent(pm[1]) : link);
        if (realUrl.startsWith("http")) {
          sources.push({
            name: `GDFlix [${tClean}]`,
            url: realUrl,
            quality: qVal,
            headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: targetUrl },
            is_hls: realUrl.includes(".m3u8"),
          });
        }
      } else if (link.includes("/cflare/") || tUpper.includes("FAST CLOUD") || tUpper.includes("ZIPDISK")) {
        try {
          let gdBase = targetUrl;
          if (targetUrl.includes("fastdlserver") || targetUrl.includes("dl.fastdl")) {
            gdBase = (await getDynamicDomain("gdflix", "https://new10.gdflix.io")).replace(/\/+$/, "");
          }
          const mGd = html.match(/href=["'](https?:\/\/(?:new\d+\.)?gdflix\.[^"'/]+)/i);
          if (mGd) gdBase = mGd[1].replace(/\/+$/, "");
          const cfTarget = link.startsWith("/") ? urlJoin(gdBase, link) : urlJoin(targetUrl, link);
          const cfHtml = await httpGetText(cfTarget, { Referer: targetUrl }, 6000);
          for (const cm of cfHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
            const cHref = cm[1];
            const cClean = stripTags(cm[2]).trim();
            const cUpper = cClean.toUpperCase();
            if (
              ["CLOUD RESUME", "QUICK DOWNLOAD", "DIRECT DOWNLOAD"].some((k) => cUpper.includes(k)) ||
              ["workers.dev", "cloudpaglu", "r2.dev"].some((k) => cHref.toLowerCase().includes(k))
            ) {
              const fullCf = urlJoin(cfTarget, cHref);
              if (fullCf.startsWith("http")) {
                sources.push({
                  name: `GDFlix [${cClean}]`,
                  url: fullCf,
                  quality: qVal,
                  headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: cfTarget },
                  is_hls: fullCf.includes(".m3u8"),
                });
              }
            }
          }
        } catch {}
      }
    })
  );
  return sources;
}

async function extractMulticloudlinksSources(url, referer = null) {
  if (!url) return [];
  const sources = [];
  try {
    const cleanUrl = String(url).trim();
    const watchUrl = cleanUrl.includes("/view/") ? cleanUrl.replace("/view/", "/watch/") : cleanUrl;
    const html = await httpGetText(watchUrl, { Referer: referer || "" }, 8000);
    const ms = html.match(/const\s+streamSrc\s*=\s*["']([^"']+)["']/);
    if (ms) {
      sources.push({
        name: "MultiCloud [Direct Stream]",
        url: ms[1],
        headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: watchUrl },
        is_hls: ms[1].includes(".m3u8"),
      });
    }
    const pm = html.match(/href=["'](https?:\/\/[^"']*multicloudlinks\.com\/player\.php[^'"]*)["']/);
    if (pm) {
      try {
        const pHtml = await httpGetText(pm[1], { Referer: watchUrl }, 6000);
        const pms = pHtml.match(/const\s+streamSrc\s*=\s*["']([^"']+)["']/);
        if (pms) {
          sources.push({
            name: "MultiCloud [Watch]",
            url: pms[1],
            headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: pm[1] },
            is_hls: pms[1].includes(".m3u8"),
          });
        }
      } catch {}
    }
    for (const lm of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const h = lm[1];
      const tClean = stripTags(lm[2]).trim();
      if (h.toLowerCase().includes("pixeldra") || tClean.toLowerCase().includes("pixeldrain")) {
        sources.push(...(await extractVideoStreams(h, watchUrl)));
      } else if (tClean.toLowerCase().includes("turbo download") || tClean.toLowerCase().includes("direct download")) {
        sources.push({
          name: `MultiCloud [${tClean}]`,
          url: h,
          headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: watchUrl },
          is_hls: h.includes(".m3u8"),
        });
      }
    }
  } catch {}
  return sources;
}

async function unlockLinksddr(url, referer = null, timeoutMs = 8000) {
  if (!url) return [];
  const cleanUrl = String(url).trim();
  const skipTokens = ["linksddr.", "uptobhai.", "facebook.", "whatsapp.", "telegram.", "/register", "/login", "/money", "/contact", "/faqs", "/page/"];
  try {
    const cookies = new Map();
    const saveCookies = (resp) => {
      const list = typeof resp.headers.getSetCookie === "function" ? resp.headers.getSetCookie() : (resp.headers.get("set-cookie") ? [resp.headers.get("set-cookie")] : []);
      for (const entry of list) {
        const pair = String(entry).split(";", 1)[0];
        const eq = pair.indexOf("=");
        if (eq > 0) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    };
    const cookieStr = () => Array.from(cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
    const r1 = await fetchRaw(cleanUrl, { headers: referer ? { Referer: referer } : {} }, timeoutMs);
    saveCookies(r1);
    const html = await r1.text();
    const formM = html.match(/<form\b[^>]*>([\s\S]*?)<\/form>/i);
    if (!formM) {
      return Array.from(html.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi), (m) => m[1])
        .filter((l) => l.startsWith("http") && !skipTokens.some((s) => l.toLowerCase().includes(s)));
    }
    const inputs = {};
    for (const m of formM[1].matchAll(/<input\b[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)) inputs[m[1]] = m[2];
    for (const m of formM[1].matchAll(/<input\b[^>]*value=["']([^"']*)["'][^>]*name=["']([^"']+)["']/gi)) {
      if (!(m[2] in inputs)) inputs[m[2]] = m[1];
    }
    const actM = formM[0].match(/action=["']([^"']+)["']/i);
    const actionUrl = actM && actM[1] ? urlJoin(cleanUrl, actM[1]) : cleanUrl;
    const postHdrs = { Referer: cleanUrl };
    if (cookieStr()) postHdrs.Cookie = cookieStr();
    const r2 = await httpPostForm(actionUrl, inputs, postHdrs, timeoutMs);
    const targetLinks = [];
    for (const m of r2.text.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)) {
      const l = m[1];
      if (l.startsWith("http") && !skipTokens.some((s) => l.toLowerCase().includes(s)) && !targetLinks.includes(l)) {
        targetLinks.push(l);
      }
    }
    return targetLinks;
  } catch {
    return [];
  }
}

async function extractVideoStreams(url, referer = null) {
  if (!url) return [];
  const u = String(url).toLowerCase();
  if (["hubcloud.", "hubdrive.", "nexdrive.", "fastdl.", "vcloud."].some((k) => u.includes(k))) {
    return await extractHubcloudSources(url, referer);
  }
  if (["gdflix.", "fastdlserver", "gdlink"].some((k) => u.includes(k))) {
    return await extractGdflixSources(url, referer);
  }
  if (u.includes("pixeldrain.")) return extractPixeldrainStream(url);
  if (u.includes("dood.") || u.includes("doodstream.")) return await extractDoodstream(url);
  if (u.includes("streamtape.")) return await extractStreamtape(url);
  if (u.includes("mixdrop.") || u.includes("mdy48tn97.com")) return await extractMixdrop(url);
  if (u.includes("streamwish.")) return await extractJwHost(url, "StreamWish");
  if (u.includes("vidhide.")) return await extractJwHost(url, "VidHide");
  if (u.includes("filemoon.")) return await extractJwHost(url, "FileMoon");
  if (u.includes("fastream.")) return await extractJwHost(url, "Fastream");
  if (u.includes("gofile.io")) return await extractGofile(url);
  if (u.includes("voe.sx") || (u.includes("/e/") && u.includes("voe"))) return await extractVoe(url);
  if (u.includes("multiup.")) return await extractMultiupMirrors(url, referer);
  if (u.includes("multicloudlinks.")) return await extractMulticloudlinksSources(url, referer);
  if (u.includes("hblinks.")) return await extractHblinksSources(url, referer);
  if (u.includes("greenmotors.") || u.includes("greenmountmotors.")) {
    const dest = await resolveHdhub4uShortLink(url);
    return dest ? await extractVideoStreams(dest, referer) : [];
  }
  if (u.includes("thenaukriadda")) {
    const ds = await resolveLinkpilotShortLink(url);
    return ds ? await extractDriveseedSources(ds, url) : [];
  }
  if (u.includes("driveseed.") || u.includes("seedtg.")) {
    return await extractDriveseedSources(url, referer);
  }
  return [];
}

// --- TMDB / Cinemeta Metadata Resolution ---
async function resolveTmdbMetadata(rawId, mediaType) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) id = id.slice(5);
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  const isSeries = normalizeStreamMediaType(mediaType) === "series";
  let tmdb = /^\d+$/.test(id) ? id : "";
  let imdb = /^tt\d+$/.test(id) ? id : "";
  let title = "";
  let year = "";

  try {
    if (tmdb) {
      const ep = isSeries ? "tv" : "movie";
      const data = JSON.parse(
        await httpGetText(`https://api.themoviedb.org/3/${ep}/${tmdb}?api_key=${getTmdbKey()}&append_to_response=external_ids`, null, 4500)
      );
      title = String(data.name || data.title || "");
      year = String(data.first_air_date || data.release_date || "").slice(0, 4);
      const extImdb = data.external_ids && String(data.external_ids.imdb_id || "");
      if (/^tt\d+$/.test(extImdb)) imdb = extImdb;
    } else if (imdb) {
      const kind = isSeries ? "series" : "movie";
      const cin = JSON.parse(await httpGetText(`https://v3-cinemeta.strem.io/meta/${kind}/${imdb}.json`, null, 4500));
      const meta = cin && cin.meta;
      if (meta) {
        title = String(meta.name || "");
        year = String(meta.releaseInfo || meta.year || "").slice(0, 4);
        if (/^\d+$/.test(String(meta.moviedb_id || ""))) tmdb = String(meta.moviedb_id);
      }
    }
  } catch {}

  return { tmdb, imdb, title, year };
}

function formatStreamOutput(s, pName) {
  const q = String(s.quality || "720p");
  const sName = String(s.name || pName);
  const headers = s.headers || { "User-Agent": DEFAULT_USER_AGENT };
  return {
    name: sName,
    title: s.title || `${sName} ${q}`.trim(),
    url: s.url,
    quality: q,
    headers,
    behaviorHints: { proxyHeaders: { request: headers } },
    subtitles: Array.isArray(s.subtitles) ? s.subtitles : [],
  };
}

// --- Universal Stream & Catalog Execution Engine ---
async function executeProviderStreams(provider, rawId, mediaType = "movie", season = null, episode = null) {
  const pName = provider.name || "Scraper";
  const pId = provider.id || `custom.${pName.toLowerCase()}`;
  const sId = String(rawId || "").trim();

  // 1. Direct provider card/URL invocation
  let targetData = null;
  const pPrefix = pName.toLowerCase().replace(/ /g, "").replace(/provider/g, "");
  const pIdClean = pId.toLowerCase().replace(/^custom\./, "");
  if (
    sId.startsWith("http") ||
    sId.startsWith("{") ||
    sId.toLowerCase().includes(`${pPrefix}:`) ||
    sId.toLowerCase().includes(`${pIdClean}:`) ||
    sId.toLowerCase().includes(pId.toLowerCase())
  ) {
    targetData = sId.includes(":") && !sId.startsWith("http") && !sId.startsWith("{") ? sId.split(":", 2)[1] : sId;
  }

  const normType = normalizeStreamMediaType(mediaType) || "movie";

  if (targetData) {
    if (typeof provider.load === "function" && typeof provider.loadLinks === "function") {
      try {
        const loaded = await provider.load(targetData);
        if (loaded && typeof loaded === "object") {
          const episodes = Array.isArray(loaded.episodes) ? loaded.episodes : [];
          let targetEpData = null;
          if (normType === "series" && season != null && episode != null) {
            const epMatch = episodes.find((ep) => Number(ep.season || 1) === Number(season) && Number(ep.episode || 1) === Number(episode));
            if (epMatch) targetEpData = epMatch.data;
          }
          if (!targetEpData && episodes.length) targetEpData = episodes[0].data;
          if (targetEpData) {
            const sources = (await provider.loadLinks(targetEpData, season, episode)) || [];
            const out = sources.filter((s) => s && s.url).map((s) => formatStreamOutput(s, pName));
            if (out.length) return out;
          }
        }
      } catch {}
    }
    if (typeof provider.loadLinks === "function") {
      try {
        const sources = (await provider.loadLinks(targetData, season, episode)) || [];
        const out = sources.filter((s) => s && s.url).map((s) => formatStreamOutput(s, pName));
        if (out.length) return out;
      } catch {}
    }
    return [];
  }

  // 2. TMDB / IMDb ID lookup -> search & verify
  const { imdb, title: metaTitle, year: metaYear } = await resolveTmdbMetadata(sId, normType);
  if (!metaTitle) return [];

  const { title: cleanTitle, year: extractedYear } = cleanMediaTitle(metaTitle);
  const searchTitle = cleanTitle || metaTitle;
  const yearStr = metaYear || extractedYear;
  const requestedYear = extractMediaYear(yearStr, searchTitle);

  if (typeof provider.search !== "function" || typeof provider.load !== "function" || typeof provider.loadLinks !== "function") {
    return [];
  }

  const queries = [searchTitle];
  if (requestedYear) queries.push(`${searchTitle} ${requestedYear}`);
  if (normType === "series" && season != null && episode != null) {
    queries.push(`${searchTitle} S${String(Number(season)).padStart(2, "0")}E${String(Number(episode)).padStart(2, "0")}`);
  }
  if (metaTitle !== searchTitle) queries.push(metaTitle);

  const uniqueQueries = Array.from(new Set(queries));
  const attemptedData = new Set();

  for (const query of uniqueQueries) {
    let searchItems = [];
    try {
      searchItems = (await provider.search(query)) || [];
    } catch {
      continue;
    }
    if (!searchItems.length) continue;

    const scored = [];
    for (let order = 0; order < searchItems.length; order++) {
      const item = searchItems[order];
      if (!item || typeof item !== "object" || !item.data) continue;
      const dataKey = String(item.data);
      if (attemptedData.has(dataKey)) continue;
      const candName = String(item.name || "").trim();
      const candYear = extractMediaYear(item.year, candName);
      if (requestedYear && candYear && candYear !== requestedYear) continue;

      const titleMatches =
        isStrictTitleMatch(searchTitle, candName) ||
        isStrictTitleMatch(metaTitle, candName) ||
        matchesAllQueryTerms(searchTitle, candName);
      if (!titleMatches && !(imdb && dataKey.includes(imdb))) continue;

      let score = imdb && dataKey.includes(imdb) ? 100 : candName.toLowerCase() === metaTitle.toLowerCase() ? 60 : 40;
      if (requestedYear && candYear === requestedYear) score += 25;
      scored.push({ score, order, item });
    }

    scored.sort((a, b) => b.score - a.score || a.order - b.order);

    for (const { item: match } of scored.slice(0, 3)) {
      const matchData = String(match.data || "");
      if (!matchData || attemptedData.has(matchData)) continue;
      attemptedData.add(matchData);

      let loaded;
      try {
        loaded = await provider.load(matchData);
      } catch {
        continue;
      }
      if (!loaded || typeof loaded !== "object") continue;

      // Safety: if loaded metadata reports a conflicting IMDb ID, skip it
      const loadedImdb = String(loaded.imdb_id || loaded.imdbId || "");
      if (imdb && loadedImdb && loadedImdb !== imdb) continue;

      let linkData = matchData;
      if (normType === "series") {
        const episodes = Array.isArray(loaded.episodes) ? loaded.episodes : [];
        const reqS = season != null ? Number(season) : 1;
        const reqE = episode != null ? Number(episode) : 1;
        for (const ep of episodes) {
          const epS = ep.season != null ? Number(ep.season) : null;
          const epE = ep.episode != null ? Number(ep.episode) : null;
          if ((epS === reqS || epS === null || reqS === 1) && epE === reqE) {
            linkData = ep.data || matchData;
            break;
          }
        }
      } else {
        const singleEpData =
          Array.isArray(loaded.episodes) && loaded.episodes.length === 1 ? loaded.episodes[0].data : null;
        linkData = (loaded.data && loaded.data !== matchData ? loaded.data : singleEpData) || loaded.data || matchData;
      }

      try {
        const sources = (await provider.loadLinks(linkData, season, episode)) || [];
        const out = sources.filter((s) => s && s.url).map((s) => formatStreamOutput(s, pName));
        if (out.length) return out;
      } catch {}
    }
  }
  return [];
}

async function executeProviderCatalog(provider, catObj) {
  const cfg = typeof catObj === "object" && catObj ? catObj : { catalogId: catObj };
  const catalogId = String(cfg.catalogId || cfg.id || "latest-movies");
  const mediaType = String(cfg.mediaType || cfg.type || "movie");
  const page = Math.max(1, Number(cfg.page || 1) || 1);
  const genre = String(cfg.genre || "");
  const query = String(cfg.query || "").trim();
  const year = String(cfg.year || "");

  let items = [];
  if (query && typeof provider.search === "function") {
    try {
      items = (await provider.search(query)) || [];
    } catch {}
  }
  if (!items.length && typeof provider.getCatalogItems === "function") {
    try {
      items = (await provider.getCatalogItems({ catalogId, mediaType, genre, page, query, year })) || [];
    } catch {}
  }
  if (!items.length && typeof provider.getMainPage === "function") {
    try {
      const sections = (await provider.getMainPage(page)) || [];
      const catMeta = (provider.catalogSections || []).find((s) => s.id === catalogId || s.id.replace(/-/g, "_") === catalogId.replace(/-/g, "_"));
      const wanted = String((catMeta && (catMeta.section || catMeta.name)) || catalogId).toLowerCase();
      for (const sec of sections) {
        const sName = String(Array.isArray(sec) ? sec[0] : (sec.title || sec.name || "")).toLowerCase();
        const secItems = Array.isArray(sec) ? sec[1] : (sec.items || sec.results || []);
        if (sName === wanted || (wanted && (sName.includes(wanted) || wanted.includes(sName)))) {
          items = Array.isArray(secItems) ? secItems : [];
          if (sName === wanted) break;
        }
      }
      if (!items.length && sections.length && ["featured", "all", "popular", "home", "default", "main"].includes(wanted)) {
        const first = sections[0];
        items = Array.isArray(first) ? first[1] : (first.items || first.results || []);
      }
    } catch {}
  }

  return (items || [])
    .filter((it) => it && typeof it === "object" && (it.title || it.name))
    .slice(0, 50)
    .map((it) => {
      const rawTitle = it.title || it.name;
      const { title: cleanTitle, year: extY } = cleanMediaTitle(rawTitle);
      const finalTitle = cleanTitle || rawTitle;
      const finalYear = String(it.year || extY || "");
      const itemId = String(it.data || it.id || `${provider.name}:${finalTitle}`);
      const mtype = normalizeStreamMediaType(it.type) || normalizeStreamMediaType(mediaType) || "movie";
      const poster = it.poster_url || it.medium_cover_image || it.poster || "";
      return {
        id: itemId,
        title: finalTitle,
        name: finalTitle,
        year: finalYear,
        poster,
        background: it.background_url || it.background || poster,
        type: mtype,
        genres: Array.isArray(it.genres) ? it.genres : [],
        rating: it.rating ? String(it.rating) : "",
      };
    });
}

// --- Provider Implementation ---
const PROVIDER = {
  id: "hdhub4u",
  name: "HDhub4u",
  DEFAULT_BASE: "https://new12.hdhub4u.cl",

  SECTION_PATHS: {
    "latest-movies": "/",
    "bollywood": "/category/bollywood-movies/",
    "hollywood": "/category/hollywood-movies/",
    "hindi-dubbed": "/category/hindi-dubbed/",
    "south-hindi": "/category/south-hindi-movies/",
    "latest-series": "/category/category/web-series/",
  },

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", type: "movie" },
    { id: "bollywood", name: "Bollywood", type: "movie" },
    { id: "hollywood", name: "Hollywood", type: "movie" },
    { id: "hindi-dubbed", name: "Hindi Dubbed", type: "movie" },
    { id: "south-hindi", name: "South Hindi Dubbed", type: "movie" },
    { id: "latest-series", name: "Latest Series", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("hdhub4u", this.DEFAULT_BASE);
  },

  parseBlocks(pageHtml, base, genre = null) {
    const items = [];
    const seen = new Set();
    const blocks = [];
    for (const pat of [
      /<div\b[^>]*class=["'][^"']*thumb[^"']*["'][^>]*>[\s\S]*?<\/div>\s*<\/div>/gi,
      /<figure\b[^>]*>[\s\S]*?<\/figure>/gi,
      /<article\b[^>]*>[\s\S]*?<\/article>/gi,
      /<li\b[^>]*>[\s\S]*?<\/li>/gi,
      /<a\b[^>]*>[\s\S]*?<\/a\s*>/gi,
    ]) {
      for (const m of pageHtml.matchAll(pat)) blocks.push(m[0]);
    }

    for (const block of blocks) {
      const linkM = block.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/i);
      if (!linkM) continue;
      const href = urlJoin(`${base}/`, unescapeHtml(linkM[1]).trim());
      if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;

      const imgM = block.match(/<(?:img|source)\b[^>]*>/i);
      const imgTag = imgM ? imgM[0] : "";
      let poster = null;
      for (const attr of ["data-src", "data-lazy-src", "data-original", "src"]) {
        const pm = imgTag.match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, "i"));
        if (pm) {
          poster = unescapeHtml(pm[1]).trim();
          break;
        }
      }

      const cands = [];
      const hM = block.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
      if (hM) cands.push(hM[1]);
      const tM = block.match(/<a\b[^>]*title\s*=\s*["']([^"']+)["']/i);
      if (tM) cands.push(tM[1]);
      const altM = imgTag.match(/\balt\s*=\s*["']([^"']+)["']/i);
      if (altM) cands.push(altM[1]);
      const txtM = block.match(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/i);
      if (txtM) cands.push(txtM[1]);

      let title = "";
      for (const c of cands) {
        const s = unescapeHtml(stripTags(c.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")))
          .replace(/\s+/g, " ")
          .replace(/^[ .-|\t\r\n]+|[ .-|\t\r\n]+$/g, "");
        if (s && !["home", "latest releases", "latest movies", "latest series", "search"].includes(s.toLowerCase())) {
          title = s;
          break;
        }
      }
      if (!title) continue;
      const yM = title.match(/\b((?:18|19|20)\d{2})\b/);
      const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
      if (!poster && !yM && !isSeries) continue;
      seen.add(href);
      items.push({
        provider_id: this.id,
        data: `hdhub4u:${href}`,
        name: title,
        type: isSeries ? "series" : "movie",
        poster_url: poster ? urlJoin(`${base}/`, poster) : null,
        background_url: poster ? urlJoin(`${base}/`, poster) : null,
        year: yM ? Number(yM[1]) : null,
        genres: genre ? [genre] : [],
      });
    }
    return items;
  },

  async getCatalogItems({ catalogId = "latest-movies", mediaType = "movie", genre = "", page = 1, query = "", year = "" } = {}) {
    if (query && query.trim()) return await this.search(query);
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const cleanG = genre && !["all", "all genres", "genre", "genres"].includes(genre.toLowerCase()) ? genre.trim() : null;
    const cleanY = year && !["all", "all years", "year", "years"].includes(year.toLowerCase()) ? year.trim() : null;
    const p = Number(page || 1) || 1;
    const cid = String(catalogId || "latest-movies").toLowerCase().replace(/_/g, "-");

    let path;
    if (cleanG && ["latest-movies", "latest-series", "all", "trending", ""].includes(cid)) {
      path = `/category/${cleanG.toLowerCase().replace(/ /g, "-")}-movies/`;
    } else {
      path = this.SECTION_PATHS[cid] || (mediaType === "movie" ? "/" : "/category/category/web-series/");
    }

    const pageUrl = p <= 1 ? `${base}${path}` : `${base}${path.replace(/\/+$/, "")}/page/${p}/`;
    try {
      const html = await httpGetText(pageUrl, null, 8000);
      let items = this.parseBlocks(html, base, cleanG);
      if (cleanY) {
        const f = items.filter((it) => String(it.year || "") === cleanY);
        if (f.length) items = f;
      }
      return items;
    } catch {
      return [];
    }
  },

  async search(query) {
    if (!query || !String(query).trim()) return [];
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const cleanQ = String(query).replace(/[^\w\s-]/g, " ").trim();
    const items = [];

    try {
      const encoded = encodeURIComponent(cleanQ);
      const apiUrl =
        `https://search.pingora.fyi/collections/post/documents/search?q=${encoded}` +
        `&query_by=post_title,category,stars,director,imdb_id&query_by_weights=4,2,2,2,4` +
        `&sort_by=sort_by_date:desc&limit=15&highlight_fields=none&use_cache=true&page=1`;
      const data = JSON.parse(
        await httpGetText(apiUrl, { Referer: `${base}/search.html?q=${encoded}`, Origin: base }, 8000)
      );
      for (const hit of data.hits || []) {
        const doc = hit.document || {};
        const pTitle = doc.post_title || "";
        let permalink = doc.permalink || "";
        if (!permalink && doc.slug) permalink = `${base}/${doc.slug.replace(/^\/+/, "")}`;
        else if (permalink.startsWith("/")) permalink = `${base}${permalink}`;
        else if (!permalink.startsWith("http")) permalink = `${base}/${permalink.replace(/^\/+/, "")}`;
        if (!permalink.startsWith(base)) {
          try {
            permalink = `${base}${new URL(permalink).pathname}`;
          } catch {}
        }
        const yM = pTitle.match(/\b((?:18|19|20)\d{2})\b/);
        const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(pTitle);
        items.push({
          provider_id: this.id,
          data: `hdhub4u:${permalink}`,
          name: pTitle,
          imdb_code: doc.imdb_id,
          type: isSeries ? "series" : "movie",
          poster_url: doc.post_thumbnail,
          background_url: doc.post_thumbnail,
          year: yM ? Number(yM[1]) : null,
        });
      }
    } catch {}

    if (!items.length) {
      try {
        const html = await httpGetText(`${base}/?s=${encodeURIComponent(cleanQ)}`, null, 8000);
        return this.parseBlocks(html, base);
      } catch {}
    }
    return items;
  },

  async load(dataStr) {
    const href = String(dataStr).split("hdhub4u:").pop().trim();
    const base = await this.getBaseUrl();
    let title = "HDhub4u Video";
    let poster = null;
    const episodes = [];
    let imdbId;
    try {
      const html = await httpGetText(href, null, 8000);
      const tM = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      if (tM) title = unescapeHtml(stripTags(tM[1])).trim();
      const imgM = html.match(/<img[^>]+src=["']([^"']+)["'][^>]*class=["'][^"']*wp-post-image/i);
      if (imgM) poster = urlJoin(`${base}/`, unescapeHtml(imgM[1]));
      const imdbM = html.match(/imdb\.com\/title\/(tt\d{7,9})/i);
      if (imdbM) imdbId = imdbM[1];

      const pageSeasonM = title.match(/\bseason\s*(\d{1,2})\b|\bS(\d{1,2})\b/i);
      const pageSeason = pageSeasonM ? Number(pageSeasonM[1] || pageSeasonM[2]) : null;
      const seenEps = new Set();

      for (const anchor of html.matchAll(/<a\b([^>]*)href\s*=\s*["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
        const attrs = `${anchor[1]} ${anchor[3]}`;
        let epName = unescapeHtml(stripTags(anchor[4])).replace(/\s+/g, " ").trim();
        const titleAttr = attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i);
        if (titleAttr) epName = unescapeHtml(titleAttr[1]).trim() || epName;

        let sNum, eNum;
        const epM = epName.match(/\bS(\d{1,2})\s*[-_. ]*E(\d{1,2})\b|\b(\d{1,2})x(\d{1,2})\b/i);
        if (epM && epM[1] != null) {
          sNum = Number(epM[1]);
          eNum = Number(epM[2]);
        } else if (epM && epM[3] != null) {
          sNum = Number(epM[3]);
          eNum = Number(epM[4]);
        } else {
          const longEp = epName.match(/\bSeason\s*(\d{1,2}).*?Episode\s*(\d{1,2})\b/i);
          const shortEp = epName.match(/\bEpisode\s*(\d{1,2})\b/i);
          if (longEp) {
            sNum = Number(longEp[1]);
            eNum = Number(longEp[2]);
          } else if (shortEp && pageSeason !== null) {
            sNum = pageSeason;
            eNum = Number(shortEp[1]);
          } else {
            continue;
          }
        }
        const epHref = urlJoin(href, unescapeHtml(anchor[2]).trim());
        try {
          if (new URL(epHref).host.toLowerCase() !== new URL(base).host.toLowerCase()) continue;
        } catch {
          continue;
        }
        const key = `${sNum}:${eNum}:${epHref}`;
        if (seenEps.has(key)) continue;
        seenEps.add(key);
        episodes.push({
          name: epName || `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`,
          season: sNum,
          episode: eNum,
          data: `hdhub4u:${epHref}`,
          poster_url: poster,
        });
      }
      if (!episodes.length) {
        const de = title.match(/\bS(\d{1,2})\s*[-_. ]*E(\d{1,2})\b|\b(\d{1,2})x(\d{1,2})\b/i);
        if (de) {
          episodes.push({
            name: title,
            season: Number(de[1] || de[3]),
            episode: Number(de[2] || de[4]),
            data: dataStr,
            poster_url: poster,
          });
        }
      }
    } catch {}

    const isSeries = episodes.length > 0 || /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
    return {
      provider_id: this.id,
      data: dataStr,
      name: title,
      imdb_id: imdbId,
      type: isSeries ? "series" : "movie",
      poster_url: poster,
      background_url: poster,
      episodes,
    };
  },

  async loadLinks(dataStr) {
    const href = String(dataStr).split("hdhub4u:").pop().trim();
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const sources = [];
    try {
      const html = await httpGetText(href, { Referer: `${base}/`, "Accept-Language": "en-US,en;q=0.9" }, 12000);
      const links = Array.from(html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi), (m) => [m[1], m[2]]);
      const knownRe =
        /https?:\/\/[^\s"'<>]+(?:hubcdn|hubdrive|hubcloud|playdrive|nexdrive|fastdl|vcloud|gdflix|hblinks)[^\s"'<>]*|https?:\/\/[^\s"'<>]*?(?:greenmotors|greenmountmotors|hblinks|hubcloud|hubdrive)[^\s"'<>]*/gi;
      for (const m of html.matchAll(knownRe)) links.push([m[0], ""]);

      const seenLinks = new Set();
      const seenSources = new Set();
      const tasks = [];

      for (const [rawUrl, rawText] of links) {
        const targetUrl = urlJoin(href, unescapeHtml(String(rawUrl || "")).trim());
        if (!/^https?:\/\//i.test(targetUrl) || seenLinks.has(targetUrl)) continue;
        seenLinks.add(targetUrl);
        const low = targetUrl.toLowerCase();
        const cleanText = unescapeHtml(stripTags(rawText)).trim();

        let qualityStr = "";
        for (const q of ["2160p", "4k", "1080p", "720p", "480p"]) {
          if (cleanText.toLowerCase().includes(q) || low.includes(q)) {
            qualityStr = q.toUpperCase();
            break;
          }
        }
        const qVal = qualityStr || "720p";

        if ([".m3u8", ".mp4", ".mpd", ".mkv"].some((ext) => low.endsWith(ext) || low.includes(`${ext}?`))) {
          if (!seenSources.has(targetUrl)) {
            seenSources.add(targetUrl);
            sources.push({
              name: `HDhub4u ${qualityStr || cleanText || "Direct"}`,
              url: targetUrl,
              quality: qVal,
              headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: href },
              is_hls: low.includes(".m3u8"),
            });
          }
          continue;
        }

        if (
          [
            "greenmotors.", "greenmountmotors.", "hblinks.", "hubdrive.", "hubcloud.",
            "hubcdn.", "nexdrive.", "fastdl.", "vcloud.", "playdrive.", "gdflix.",
            "pixeldrain.", "streamtape.", "dood.", "doodstream.", "streamwish.",
            "vidhide.", "filemoon.", "fastream.", "gofile.",
          ].some((h) => low.includes(h)) ||
          (low.includes("?id=") && !low.includes("hdhub"))
        ) {
          tasks.push([targetUrl, qualityStr, qVal]);
        }
      }

      const workerResults = await Promise.all(
        tasks.slice(0, 12).map(async ([tUrl, qStr, qVal]) => {
          const lUrl = tUrl.toLowerCase();
          let extracted = [];
          try {
            if (lUrl.includes("greenmotors.") || lUrl.includes("greenmountmotors.") || (lUrl.includes("?id=") && !lUrl.includes("hdhub"))) {
              const dest = await resolveHdhub4uShortLink(tUrl);
              if (dest) {
                const dLow = dest.toLowerCase();
                if (dLow.includes("hblinks.")) extracted = await extractHblinksSources(dest, tUrl);
                else if (["hubcloud.", "hubdrive.", "nexdrive."].some((h) => dLow.includes(h))) extracted = await extractHubcloudSources(dest, tUrl);
                else if ([".m3u8", ".mp4", ".mpd", ".mkv"].some((e) => dLow.endsWith(e) || dLow.includes(`${e}?`))) {
                  extracted = [{ name: "Direct Stream", url: dest, headers: { Referer: tUrl } }];
                } else {
                  extracted = await extractVideoStreams(dest, tUrl);
                }
              }
            } else if (lUrl.includes("hblinks.")) {
              extracted = await extractHblinksSources(tUrl, href);
            } else if (lUrl.includes("hubcdn.")) {
              const direct = await extractHubcdnDirect(tUrl, href);
              if (direct) extracted = [{ name: "HubCDN Direct", url: direct, headers: { Referer: tUrl } }];
            } else if (["hubdrive.", "hubcloud.", "nexdrive.", "fastdl.", "vcloud."].some((h) => lUrl.includes(h))) {
              extracted = await extractHubcloudSources(tUrl, href);
            } else if (lUrl.includes("playdrive.") || lUrl.includes("gdflix.")) {
              const resolved = await resolveShortLink(tUrl, 8000);
              const rLow = (resolved || "").toLowerCase();
              if (resolved && resolved !== tUrl) {
                if (rLow.includes("hubcdn.")) {
                  const d = await extractHubcdnDirect(resolved, tUrl);
                  if (d) extracted = [{ name: "HubCDN Direct", url: d, headers: { Referer: resolved } }];
                } else if (["hubdrive.", "hubcloud.", "nexdrive.", "fastdl.", "vcloud."].some((h) => rLow.includes(h))) {
                  extracted = await extractHubcloudSources(resolved, tUrl);
                } else if ([".m3u8", ".mp4", ".mpd", ".mkv"].some((e) => rLow.endsWith(e) || rLow.includes(`${e}?`))) {
                  extracted = [{ name: "PlayDrive Direct", url: resolved, headers: { Referer: tUrl } }];
                } else {
                  extracted = await extractVideoStreams(resolved, tUrl);
                }
              }
            } else {
              extracted = await extractVideoStreams(tUrl, href);
            }
          } catch {}
          return [qStr, qVal, extracted || []];
        })
      );

      for (const [qStr, qVal, extracted] of workerResults) {
        for (const entry of extracted) {
          const sUrl = String(entry.url || "").trim();
          if (!sUrl || seenSources.has(sUrl)) continue;
          seenSources.add(sUrl);
          sources.push({
            name: `HDhub4u ${qStr} (${entry.name || "Direct"})`.trim(),
            url: sUrl,
            quality: qVal,
            headers: entry.headers || { "User-Agent": DEFAULT_USER_AGENT, Referer: href },
            is_hls: sUrl.toLowerCase().includes(".m3u8"),
          });
        }
      }
    } catch {}
    return sources;
  },
};

const manifest = {
  id: PROVIDER.id,
  name: PROVIDER.name,
  version: "1.0.0",
  resources: ["stream", "catalog"],
  catalogs: PROVIDER.catalogSections,
};

async function getCatalog(catObj) {
  return await executeProviderCatalog(PROVIDER, catObj);
}

async function search(query, mediaType = "movie", page = 1) {
  return await executeProviderCatalog(PROVIDER, { query, mediaType, page });
}

async function getStreams(tmdbId, mediaType, season, episode) {
  return await executeProviderStreams(PROVIDER, tmdbId, mediaType, season, episode);
}

module.exports = { manifest, getCatalog, search, getStreams };
