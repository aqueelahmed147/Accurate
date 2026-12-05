"use strict";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const FALLBACK_TMDB_KEY = "b030404650f279792a8d3287232358e3";

const COLLECTIONS = {
  featured: "feature_films",
  classic_films: "classic_tv",
  sci_fi: "SciFi_Horror",
};

const manifest = {
  id: "internet_archive",
  name: "Internet Archive",
  version: "1.0.0",
  resources: ["stream", "catalog"],
  catalogs: [
    { id: "featured", name: "Featured Public Domain Movies", type: "movie" },
    { id: "classic_films", name: "Classic Feature Films", type: "movie" },
    { id: "sci_fi", name: "Sci-Fi & Horror Classics", type: "movie" },
  ],
};

function getTmdbKey() {
  return (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY) || FALLBACK_TMDB_KEY;
}

async function fetchJson(url, timeoutMs = 10000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json, */*" },
      signal: controller ? controller.signal : undefined,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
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
  const words = (String(query).toLowerCase().match(/\w+/g) || []).filter((w) => w.length > 1);
  if (!words.length) return false;
  const cLower = String(candidate).toLowerCase();
  return words.every((w) => cLower.includes(w));
}

async function resolveTitle(rawId) {
  let id = String(rawId || "").trim();
  if (id.toLowerCase().startsWith("tmdb:") || id.toLowerCase().startsWith("tmdb/")) {
    id = id.slice(5);
  }
  id = id.split(":", 1)[0].split("/", 1)[0].trim();

  if (/^tt\d+$/.test(id)) {
    const res = await fetchJson(`https://v3-cinemeta.strem.io/meta/movie/${id}.json`, 5000);
    return (res && res.meta && res.meta.name) || "";
  }
  if (/^\d+$/.test(id)) {
    const res = await fetchJson(`https://api.themoviedb.org/3/movie/${id}?api_key=${getTmdbKey()}`, 5000);
    return (res && (res.title || res.name)) || "";
  }
  return "";
}

async function getCatalog(catObj) {
  const cfg = typeof catObj === "object" && catObj ? catObj : { catalogId: catObj };
  const page = Math.max(1, Number(cfg.page || 1) || 1);
  const query = String(cfg.query || "").trim();
  const catalogId = String(cfg.catalogId || cfg.id || "featured").toLowerCase();
  const rows = 40;

  let url;
  if (query) {
    url =
      `https://archive.org/advancedsearch.php?q=title:(%22${encodeURIComponent(query)}%22)+AND+mediatype:(movies)` +
      `&fl[]=identifier,title,description,year&sort[]=downloads+desc&rows=${rows}&page=${page}&output=json`;
  } else {
    const coll = COLLECTIONS[catalogId] || "feature_films";
    url =
      `https://archive.org/advancedsearch.php?q=collection:(${coll})+AND+mediatype:(movies)` +
      `&fl[]=identifier,title,description,year&sort[]=downloads+desc&rows=${rows}&page=${page}&output=json`;
  }

  const data = await fetchJson(url, 10000);
  const docs = (data && data.response && data.response.docs) || [];
  return docs
    .filter((d) => d && d.identifier)
    .map((d) => ({
      id: `ia:${d.identifier}`,
      title: String(d.title || d.identifier),
      name: String(d.title || d.identifier),
      year: String(d.year || ""),
      poster: `https://archive.org/services/img/${d.identifier}`,
      background: `https://archive.org/services/img/${d.identifier}`,
      type: "movie",
      genres: ["Classic", "Public Domain"],
    }));
}

async function search(query, mediaType = "movie", page = 1) {
  return getCatalog({ catalogId: "featured", query, mediaType, page });
}

async function getStreams(tmdbId, mediaType) {
  const m = String(mediaType || "movie").toLowerCase();
  if (m === "tv" || m === "series") return [];

  const rawStr = String(tmdbId || "").trim();
  let ident = null;

  if (rawStr.startsWith("ia:")) {
    ident = rawStr.slice(3);
  } else {
    const title = await resolveTitle(rawStr);
    if (!title) return [];
    const url =
      `https://archive.org/advancedsearch.php?q=title:(%22${encodeURIComponent(title.trim())}%22)+AND+mediatype:(movies)` +
      `&fl[]=identifier,title,year&sort[]=downloads+desc&rows=5&output=json`;
    const data = await fetchJson(url, 8000);
    const docs = (data && data.response && data.response.docs) || [];
    for (const d of docs) {
      const dTitle = String(d.title || "");
      if (matchesAllQueryTerms(title, dTitle) || isStrictTitleMatch(title, dTitle)) {
        ident = d.identifier;
        break;
      }
    }
  }

  if (!ident) return [];
  const meta = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(ident)}`, 10000);
  const files = (meta && Array.isArray(meta.files)) ? meta.files : [];
  const out = [];

  for (const f of files) {
    const fname = String((f && f.name) || "");
    const fLower = fname.toLowerCase();
    if (!/\.(mp4|mkv|webm|m3u8)$/.test(fLower)) continue;

    const encodedFile = fname.split("/").map((seg) => encodeURIComponent(seg)).join("/");
    const directUrl = `https://archive.org/download/${encodeURIComponent(ident)}/${encodedFile}`;
    let q = "720p";
    if (fLower.includes("1080")) q = "1080p";
    else if (fLower.includes("480") || fLower.includes("360")) q = "480p";

    const fmt = String(f.format || "Video");
    out.push({
      name: `Archive.org ${q} (${fmt})`,
      title: `${fname}${f.size ? ` [${f.size} bytes]` : ""}`,
      url: directUrl,
      quality: q,
      headers: { "User-Agent": USER_AGENT },
    });
  }
  return out;
}

module.exports = { manifest, getCatalog, search, getStreams };
