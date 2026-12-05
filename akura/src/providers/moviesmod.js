const PROVIDER = {
  id: "moviesmod",
  name: "Moviesmod",
  DEFAULT_BASE: "https://moviesmod.tw",

  SECTION_PATHS: {
    "latest-movies": "/movies/",
    "hollywood": "/movies/hollywood/",
    "latest-released": "/movies/latest-released/",
    "dual-audio": "/dual-audio/",
    "multi-audio": "/multi-audio/",
    "latest-series": "/web-series/on-going/",
    "anime": "/animated-web-series/",
  },

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", type: "movie" },
    { id: "hollywood", name: "Hollywood", type: "movie" },
    { id: "latest-released", name: "Latest Released", type: "movie" },
    { id: "dual-audio", name: "Dual Audio", type: "movie" },
    { id: "multi-audio", name: "Multi Audio", type: "movie" },
    { id: "latest-series", name: "Latest Series", type: "series" },
    { id: "anime", name: "Anime", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("moviesmod", this.DEFAULT_BASE);
  },

  parseArticles(pageHtml, base, genre = null) {
    const items = [];
    const seen = new Set();
    for (const m of pageHtml.matchAll(/<article[^>]*>([\s\S]*?)<\/article>/gi)) {
      const art = m[1];
      const linkM = art.match(/<a\b[^>]*href=["']([^"']+)["']/i);
      if (!linkM) continue;
      const href = urlJoin(`${base}/`, unescapeHtml(linkM[1]).trim());
      if (seen.has(href)) continue;

      const imgM = art.match(/<img\b[^>]*>/i);
      const imgTag = imgM ? imgM[0] : "";
      let poster = null;
      for (const attr of ["data-src", "data-lazy-src", "data-original", "src"]) {
        const pm = imgTag.match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, "i"));
        if (pm && !pm[1].startsWith("data:")) {
          poster = unescapeHtml(pm[1]).trim();
          break;
        }
      }

      const cands = [];
      const hM = art.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
      if (hM) cands.push(hM[1]);
      const tM = art.match(/<a\b[^>]*title=["']([^"']+)["']/i);
      if (tM) cands.push(tM[1]);
      if (imgM) {
        const altM = imgTag.match(/\balt=["']([^"']+)["']/i);
        if (altM) cands.push(altM[1]);
      }

      let title = "";
      for (const c of cands) {
        const s = unescapeHtml(stripTags(c)).replace(/^Download\s+/i, "").replace(/\s+/g, " ").replace(/^[ .-|\t\r\n]+|[ .-|\t\r\n]+$/g, "");
        if (s) {
          title = s;
          break;
        }
      }
      if (!title) continue;
      seen.add(href);
      const yM = title.match(/\b((?:19|20)\d{2})\b/);
      const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
      items.push({
        provider_id: this.id,
        data: `moviesmod:${href}`,
        name: title,
        type: isSeries ? "series" : "movie",
        poster_url: poster,
        background_url: poster,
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
    const path = this.SECTION_PATHS[cid] || (mediaType === "movie" ? "/movies/" : "/web-series/on-going/");
    const pageUrl = p <= 1 ? `${base}${path}` : `${base}${path.replace(/\/+$/, "")}/page/${p}/`;
    try {
      const html = await httpGetText(pageUrl, null, 8000);
      let items = this.parseArticles(html, base, cleanG);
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
    try {
      const html = await httpGetText(`${base}/?s=${encodeURIComponent(cleanQ)}`, null, 8000);
      return this.parseArticles(html, base);
    } catch {
      return [];
    }
  },

  async load(dataStr) {
    let href = String(dataStr).split("moviesmod:").pop().trim();
    if (href.includes("#")) href = href.split("#", 1)[0].trim();
    let title = "Moviesmod Movie";
    let poster = null;
    let html = "";
    try {
      html = await httpGetText(href, null, 8000);
      const tM = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      if (tM) title = stripTags(tM[1]).trim();
      const imgM =
        html.match(/<img[^>]+(?:src|data-src)=["']([^"']+)["'][^>]*class=["'][^"']*wp-post-image/i) ||
        html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i);
      if (imgM) poster = unescapeHtml(imgM[1]).trim();
    } catch {}

    const isSeries = isCloudstreamSeries(title, href);
    const episodes = [];
    if (isSeries && html) {
      const sM = `${title} ${href}`.match(/\bseason\s*(\d{1,2})\b|\bS(\d{1,2})\b/i);
      const seasonNum = sM ? Number(sM[1] || sM[2]) : 1;
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*(?:episodes\.modpro|archives\/\d+)[^"']*)["']/g), (m) => m[1]);
      let archEps = {};
      if (archLinks.length) {
        try {
          const mHtml = await httpGetText(archLinks[0], { Referer: href }, 5000);
          archEps = parseArchiveEpisodes(mHtml);
        } catch {}
      }
      const epNumbers = Object.keys(archEps).length ? Object.keys(archEps).map(Number).sort((a, b) => a - b) : [1];
      for (const epNum of epNumbers) {
        episodes.push({
          name: `Episode ${epNum}`,
          season: seasonNum,
          episode: epNum,
          data: `moviesmod:${href}#s=${seasonNum}&e=${epNum}`,
          poster_url: poster,
        });
      }
    }

    const imdbM = html.match(/imdb\.com\/title\/(tt\d{7,9})/i);
    return {
      provider_id: this.id,
      data: dataStr,
      name: title,
      imdb_id: imdbM ? imdbM[1] : undefined,
      type: isSeries ? "series" : "movie",
      poster_url: poster,
      background_url: poster,
      episodes,
    };
  },

  async loadLinks(dataStr, season = null, episode = null) {
    let href = String(dataStr).split("moviesmod:").pop().trim();
    let targetSeason = season != null ? Number(season) : null;
    let targetEpisode = episode != null ? Number(episode) : null;
    if (href.includes("#")) {
      const [baseHref, frag] = href.split("#", 2);
      href = baseHref;
      const sM = frag.match(/\bs=(\d+)/);
      const eM = frag.match(/\be=(\d+)/);
      if (sM && targetSeason === null) targetSeason = Number(sM[1]);
      if (eM && targetEpisode === null) targetEpisode = Number(eM[1]);
    }

    try {
      const pageHtml = await httpGetText(href, null, 8000);
      const archiveUrls = [];
      const directUrls = [];
      for (const lm of pageHtml.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const u = unescapeHtml(lm[1].trim());
        const low = u.toLowerCase();
        if (["/category/", "/how-to-", "t.me", "telegram", "facebook", "twitter", "#respond"].some((b) => low.includes(b))) continue;
        if (low.includes("modpro") && low.includes("/archives/")) {
          if (!archiveUrls.includes(u)) archiveUrls.push(u);
        } else if (["hubcloud.", "hubdrive.", "nexdrive.", "fastdl.", "vcloud.", "thenaukriadda", "driveseed."].some((k) => low.includes(k))) {
          if (!directUrls.includes(u)) directUrls.push(u);
        }
      }

      const archResults = await Promise.all(
        archiveUrls.slice(0, 5).map(async (archUrl) => {
          const res = [];
          try {
            const mHtml = await httpGetText(archUrl, { Referer: href }, 8000);
            const candLinks =
              targetEpisode !== null
                ? (parseArchiveEpisodes(mHtml)[targetEpisode] || []).map(([h]) => h)
                : Array.from(mHtml.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["']/gi), (m) => m[1]);
            const epPfx = targetSeason && targetEpisode ? ` S${targetSeason}E${targetEpisode}` : "";
            for (const candU of candLinks) {
              const cLow = candU.toLowerCase();
              if (["wordpress", "wp-content", "wp-includes", "template", "archives/"].some((b) => cLow.includes(b))) continue;
              if (!["thenaukriadda", "driveseed", "hubcloud", "hubdrive", "nexdrive", "fastdl", "vcloud", "gdflix"].some((k) => cLow.includes(k))) continue;
              for (const s of (await extractVideoStreams(candU, archUrl)) || []) {
                res.push({
                  name: `Moviesmod${epPfx} (${s.name})`,
                  url: s.url,
                  headers: s.headers || { "User-Agent": DEFAULT_USER_AGENT },
                  is_hls: s.is_hls || String(s.url || "").includes(".m3u8"),
                  quality: s.quality || "720p",
                });
              }
            }
          } catch {}
          return res;
        })
      );

      const directResults = await Promise.all(
        directUrls.slice(0, 5).map(async (dUrl) => {
          const res = [];
          try {
            for (const s of (await extractVideoStreams(dUrl, href)) || []) {
              res.push({
                name: `Moviesmod (${s.name})`,
                url: s.url,
                headers: s.headers || { "User-Agent": DEFAULT_USER_AGENT },
                is_hls: s.is_hls || String(s.url || "").includes(".m3u8"),
                quality: s.quality || "720p",
              });
            }
          } catch {}
          return res;
        })
      );

      return [...archResults.flat(), ...directResults.flat()];
    } catch {
      return [];
    }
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
