"use strict";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const manifest = {
  id: "megaprovider",
  name: "MegaProvider",
  version: "1.0.0",
  resources: ["catalog"],
  catalogs: [
    { id: "popular_movies", name: "Popular Movies", type: "movie" },
    { id: "new_movies", name: "New Movies", type: "movie" },
    { id: "popular_series", name: "Popular Series", type: "series" },
    { id: "new_series", name: "New Series", type: "series" },
  ],
};

async function fetchJson(url, timeoutMs = 6000) {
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

async function getCatalog(catObj) {
  const cfg = typeof catObj === "object" && catObj ? catObj : { catalogId: catObj };
  const catalogId = String(cfg.catalogId || cfg.id || "popular_movies").toLowerCase();
  const mediaType = String(cfg.mediaType || cfg.type || "movie").toLowerCase();
  const isSeries = catalogId.includes("series") || ["series", "show", "tv"].includes(mediaType);
  const mtype = isSeries ? "series" : "movie";
  const catName = catalogId.includes("popular") ? "top" : "year";
  const query = String(cfg.query || "").trim();
  const page = Math.max(1, Number(cfg.page || 1) || 1);

  let url;
  if (query) {
    url = `https://v3-cinemeta.strem.io/catalog/${mtype}/top/search=${encodeURIComponent(query)}.json`;
  } else {
    const skip = (page - 1) * 50;
    url = `https://v3-cinemeta.strem.io/catalog/${mtype}/${catName}/skip=${skip}.json`;
  }

  const data = await fetchJson(url, 6000);
  const metas = (data && Array.isArray(data.metas)) ? data.metas : [];
  return metas
    .filter((m) => m && (m.imdb_id || m.id) && m.name)
    .map((m) => ({
      id: String(m.imdb_id || m.id),
      title: String(m.name),
      name: String(m.name),
      year: String(m.year || ""),
      poster: m.poster || "",
      background: m.background || "",
      type: mtype,
      genres: Array.isArray(m.genres) ? m.genres : [],
      rating: m.imdbRating ? String(m.imdbRating) : "",
    }));
}

async function search(query, mediaType = "movie", page = 1) {
  return getCatalog({ catalogId: mediaType === "tv" || mediaType === "series" ? "popular_series" : "popular_movies", query, mediaType, page });
}

async function getStreams() {
  return [];
}

module.exports = { manifest, getCatalog, search, getStreams };
