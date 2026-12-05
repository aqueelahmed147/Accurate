const MAIN_URL = "https://api.hlowb.com";
const KEY_SUFFIX = [0x54, 0x21, 0x42, 0x67, 0x4a, 0x42]; // "T!BgJB"
let _cachedSecKey = null;
let _cachedSecKeyTime = 0;

function base64ToBytes(b64) {
  const clean = String(b64 || "").trim();
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(clean, "base64"));
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function deriveKey(apiKeyB64) {
  const apiBytes = base64ToBytes(apiKeyB64);
  const key = new Uint8Array(16);
  const combined = new Uint8Array(apiBytes.length + KEY_SUFFIX.length);
  combined.set(apiBytes, 0);
  combined.set(KEY_SUFFIX, apiBytes.length);
  key.set(combined.subarray(0, 16), 0);
  return key;
}

function decryptCastle(encryptedB64, apiKeyB64) {
  if (!encryptedB64 || !apiKeyB64) return "";
  try {
    const key = deriveKey(apiKeyB64);
    return aes128CbcDecrypt(encryptedB64, key, key);
  } catch {
    return "";
  }
}

async function getSecurityKey() {
  const now = Date.now();
  if (_cachedSecKey && now - _cachedSecKeyTime < 3600000) return _cachedSecKey;
  try {
    const data = JSON.parse(
      await httpGetText(`${MAIN_URL}/v0.1/system/getSecurityKey/1?channel=IndiaA&clientType=1&lang=en-US`, {
        Accept: "application/json, text/plain, */*",
      }, 5000)
    );
    if (data && data.data) {
      _cachedSecKey = data.data;
      _cachedSecKeyTime = now;
      return _cachedSecKey;
    }
  } catch {}
  return _cachedSecKey || "";
}

async function requestAndDecrypt(url, data = null, method = "GET", timeoutMs = 6000, retried = false) {
  const secKey = await getSecurityKey();
  if (!secKey) return null;
  const headers = { "User-Agent": DEFAULT_USER_AGENT, Accept: "application/json, text/plain, */*" };
  let body;
  if (data !== null) {
    headers["Content-Type"] = "application/json; charset=utf-8";
    body = typeof data === "string" ? data : JSON.stringify(data);
  }
  let raw = "";
  try {
    const resp = await fetchRaw(url, { method, headers, body }, timeoutMs);
    raw = (await resp.text()).trim();
  } catch {}
  if (!raw) {
    if (!retried) {
      _cachedSecKey = null;
      return await requestAndDecrypt(url, data, method, timeoutMs, true);
    }
    return null;
  }
  if (raw.startsWith("{") && raw.includes('"code":')) {
    try {
      const obj = JSON.parse(raw);
      if (typeof obj.data === "string") {
        const dec = decryptCastle(obj.data, secKey);
        if (dec) return JSON.parse(dec);
      }
      return obj;
    } catch {}
  }
  const dec = decryptCastle(raw, secKey);
  if (dec) {
    try {
      return JSON.parse(dec);
    } catch {}
  }
  if (!retried) {
    _cachedSecKey = null;
    return await requestAndDecrypt(url, data, method, timeoutMs, true);
  }
  return null;
}

const PROVIDER = {
  id: "castletv",
  name: "Castle TV",
  catalogSections: [
    { id: "featured", name: "Featured", section: "Featured", type: "all" },
    { id: "popular-movies", name: "Popular Movies", section: "Watch Popular Movies", type: "movie" },
    { id: "popular-series", name: "Popular Series", section: "Popular WebSeries", type: "series" },
    { id: "trending", name: "Trending Now", section: "Most Watching Trending Now", type: "all" },
    { id: "upcoming", name: "Upcoming", section: "Upcoming", type: "all" },
    { id: "international", name: "International Films", section: "Hottest International Film 🔥", type: "movie" },
    { id: "marvel", name: "Marvel Universe", section: "Marvel Universe", type: "all" },
  ],

  async getMainPage(page = 1) {
    const url = `${MAIN_URL}/film-api/v0.1/category/home?channel=IndiaA&clientType=1&clientType=1&lang=en-US&locationId=1001&mode=1&packageName=com.external.castle&page=${page}`;
    const res = await requestAndDecrypt(url);
    if (!res || res.code !== 200) return [];
    const sections = [];
    const allFeatured = [];
    for (const row of (res.data && res.data.rows) || []) {
      const secName = row.name || row.categoryName || "Featured";
      const items = [];
      for (const c of row.contents || []) {
        const mId = c.redirectId || c.id;
        const title = c.title;
        const mType = c.movieType;
        if (mId && title) {
          const item = {
            provider_id: this.id,
            data: JSON.stringify({ movieId: String(mId), title, movieType: mType }),
            name: title,
            type: mType === 2 ? "movie" : "series",
            poster_url: c.coverImage || c.coverVerticalImage,
            background_url: c.coverHorizontalImage || c.coverImage,
          };
          items.push(item);
          if (allFeatured.length < 30) allFeatured.push(item);
        }
      }
      if (items.length) sections.push([secName, items]);
    }
    if (allFeatured.length) sections.unshift(["Featured", allFeatured]);
    return sections;
  },

  async search(query) {
    if (!query || !String(query).trim()) return [];
    const cleanQ = String(query).trim();
    const url =
      `${MAIN_URL}/film-api/v1.1.0/movie/searchByKeyword` +
      `?channel=IndiaA&clientType=1&clientType=1&keyword=${encodeURIComponent(cleanQ)}` +
      `&lang=en-US&mode=1&packageName=com.external.castle&page=1&size=30`;
    const res = await requestAndDecrypt(url);
    if (!res || res.code !== 200) return [];
    const items = [];
    for (const r of (res.data && res.data.rows) || []) {
      const mId = r.id || r.redirectId;
      const title = r.title;
      const mType = r.movieType;
      if (mId && title && matchesAllQueryTerms(cleanQ, title)) {
        items.push({
          provider_id: this.id,
          data: JSON.stringify({ movieId: String(mId), title, movieType: mType }),
          name: title,
          type: mType === 2 ? "movie" : "series",
          poster_url: r.coverImage || r.coverVerticalImage,
          background_url: r.coverHorizontalImage || r.coverImage,
        });
      }
    }
    return items;
  },

  async load(dataStr) {
    let data;
    try {
      data = typeof dataStr === "string" && dataStr.startsWith("{") ? JSON.parse(dataStr) : { movieId: dataStr };
    } catch {
      data = { movieId: dataStr };
    }
    const movieId = String(data.movieId || data.id || "").trim();
    if (!movieId) return {};
    const res = await requestAndDecrypt(
      `${MAIN_URL}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&clientType=1&lang=en-US&movieId=${movieId}&packageName=com.external.castle`
    );
    if (!res || res.code !== 200) return {};
    const details = res.data || {};
    const title = details.title || data.title || "Castle TV Media";
    const movieType = details.movieType || data.movieType;
    const poster = details.coverImage || details.coverVerticalImage;
    const episodes = [];

    if (movieType === 2) {
      const eps = details.episodes || [];
      const epId = eps.length ? eps[0].id : movieId;
      episodes.push({ name: title, season: 1, episode: 1, data: `${movieId}_${epId}`, poster_url: poster });
    } else {
      const seasons = details.seasons || [];
      if (seasons.length > 1) {
        for (let i = 0; i < seasons.length; i++) {
          const s = seasons[i];
          const sNum = s.number || i + 1;
          const sMovieId = String(s.movieId || movieId);
          let sEps = details.episodes || [];
          if (sMovieId !== movieId) {
            const sRes = await requestAndDecrypt(
              `${MAIN_URL}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&clientType=1&lang=en-US&movieId=${sMovieId}&packageName=com.external.castle`
            );
            sEps = (sRes && sRes.data && sRes.data.episodes) || [];
          }
          for (let j = 0; j < sEps.length; j++) {
            const ep = sEps[j];
            const eNum = ep.episodeNo || ep.number || j + 1;
            episodes.push({
              name: ep.title || `Episode ${eNum}`,
              season: sNum,
              episode: eNum,
              data: `${sMovieId}_${ep.id}`,
              poster_url: ep.coverImage || poster,
            });
          }
        }
      } else {
        const eps = details.episodes || [];
        for (let j = 0; j < eps.length; j++) {
          const ep = eps[j];
          const eNum = ep.episodeNo || ep.number || j + 1;
          episodes.push({
            name: ep.title || `Episode ${eNum}`,
            season: 1,
            episode: eNum,
            data: `${movieId}_${ep.id}`,
            poster_url: ep.coverImage || poster,
          });
        }
      }
    }

    return {
      provider_id: this.id,
      data: movieType === 2 && episodes.length ? episodes[0].data : dataStr,
      name: `${title} (Castle TV)`,
      type: movieType === 2 ? "movie" : "series",
      poster_url: poster,
      background_url: details.coverHorizontalImage || poster,
      episodes,
    };
  },

  async loadLinks(dataStr) {
    const parts = String(dataStr).split("_");
    const movieId = parts[0];
    const episodeId = parts.length >= 2 ? parts[1] : parts[0];
    const seen = new Set();
    const results = await Promise.all(
      [
        ["3", "1080p"],
        ["2", "720p"],
        ["1", "480p"],
      ].map(async ([rVal, qLabel]) => {
        const payload = {
          mode: "1",
          appMarket: "GuanWang",
          clientType: "1",
          woolUser: "false",
          apkSignKey: "ED0955EB04E67A1D9F3305B95454FED485261475",
          androidVersion: "13",
          movieId: String(movieId),
          episodeId: String(episodeId),
          isNewUser: "true",
          resolution: rVal,
          packageName: "com.external.castle",
        };
        const res = await requestAndDecrypt(
          `${MAIN_URL}/film-api/v2.0.1/movie/getVideo2?clientType=1&packageName=com.external.castle&channel=IndiaA&lang=en-US`,
          payload,
          "POST"
        );
        if (!res || res.code !== 200) return null;
        const d = res.data || {};
        if (d.permissionDenied) return null;
        const vlink = d.videoUrl;
        if (!vlink || !vlink.startsWith("http") || seen.has(vlink)) return null;
        seen.add(vlink);
        return {
          name: `Castle TV [${qLabel.toUpperCase()} HLS]`,
          url: vlink,
          is_hls: true,
          quality: qLabel,
          headers: { "User-Agent": DEFAULT_USER_AGENT },
        };
      })
    );
    return results.filter(Boolean);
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
