const PROVIDER = {
  id: "vegamovies",
  name: "VegaMovies",
  DEFAULT_BASE: "https://vegamovies.lease",

  SECTION_PATHS: {
    "latest-movies": "/",
    "latest-series": "/category/web-series/",
    "netflix": "/category/web-series/netflix/",
    "hotstar": "/category/web-series/disney-plus-hotstar/",
    "amazon-prime": "/category/web-series/amazon-prime-video/",
    "mx-original": "/category/web-series/mx-original/",
    "anime": "/category/anime-series/",
    "korean": "/category/korean-series/",
  },

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", type: "movie" },
    { id: "latest-series", name: "Latest Series", type: "series" },
    { id: "netflix", name: "Netflix", type: "series" },
    { id: "hotstar", name: "Disney+ Hotstar", type: "series" },
    { id: "amazon-prime", name: "Amazon Prime", type: "series" },
    { id: "mx-original", name: "MX Original", type: "series" },
    { id: "anime", name: "Anime Series", type: "series" },
    { id: "korean", name: "Korean Series", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("vegamovies", this.DEFAULT_BASE);
  },

  parseCards(pageHtml, genre = null) {
    const items = [];
    const seen = new Set();
    const re = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>\s*(?:<meta[^>]*>\s*)*<div class="poster-card"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/a>/gi;
    for (const m of pageHtml.matchAll(re)) {
      const href = m[1];
      if (seen.has(href)) continue;
      seen.add(href);
      const cardHtml = m[2];

      const imgM = cardHtml.match(/<img\b[^>]*>/i);
      const imgTag = imgM ? imgM[0] : "";
      let poster = null;
      for (const attr of ["data-src", "data-lazy-src", "data-original", "src"]) {
        const pm = imgTag.match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, "i"));
        if (pm && !pm[1].startsWith("data:")) {
          poster = unescapeHtml(pm[1]).trim();
          break;
        }
      }

      let title = "";
      const pTitleM = cardHtml.match(/<p\b[^>]*class=["']poster-title["'][^>]*>([\s\S]*?)<\/p>/i);
      const altM = imgTag.match(/\balt=["']([^"']+)["']/i);
      if (pTitleM) title = unescapeHtml(stripTags(pTitleM[1])).trim();
      else if (altM) title = unescapeHtml(altM[1]).trim();
      title = title.replace(/\s+/g, " ").trim();
      if (!title) continue;

      const yM = title.match(/\b((?:19|20)\d{2})\b/);
      const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
      items.push({
        provider_id: this.id,
        data: `vegamovies:${href}`,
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

    let path;
    if (cleanG && ["latest-movies", "latest-series", "all", "trending", ""].includes(cid)) {
      path = `/movies-by-genres/${cleanG.toLowerCase().replace(/ /g, "-")}/`;
    } else {
      path = this.SECTION_PATHS[cid] || (mediaType === "movie" ? "/" : "/category/web-series/");
    }

    const pageUrl = p <= 1 ? `${base}${path}` : `${base}${path.replace(/\/+$/, "")}/page/${p}/`;
    try {
      const html = await httpGetText(pageUrl, null, 8000);
      let items = this.parseCards(html, cleanG);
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
      const data = JSON.parse(await httpGetText(`${base}/search.php?q=${encodeURIComponent(cleanQ)}&page=1`, null, 6000));
      for (const hit of data.hits || []) {
        const doc = hit.document || {};
        const pTitle = doc.title || doc.post_title || "";
        const slug = doc.slug || doc.permalink || "";
        if (!pTitle || !slug) continue;
        const fullHref = slug.startsWith("http") ? slug : `${base}/${slug.replace(/^\/+/, "")}`;
        const ym = pTitle.match(/\((\d{4})\)/);
        items.push({
          provider_id: this.id,
          data: `vegamovies:${fullHref}`,
          name: pTitle,
          type: pTitle.toLowerCase().includes("season") ? "series" : "movie",
          poster_url: doc.post_thumbnail,
          background_url: doc.post_thumbnail,
          year: ym ? Number(ym[1]) : null,
        });
      }
    } catch {}

    if (!items.length) {
      try {
        const html = await httpGetText(`${base}/?s=${encodeURIComponent(cleanQ)}`, null, 6000);
        for (const m of html.matchAll(/<article[^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
          const cleanTitle = stripTags(m[2]).trim();
          if (!cleanTitle || cleanTitle.includes("${title}")) continue;
          const ym = cleanTitle.match(/\((\d{4})\)/);
          items.push({
            provider_id: this.id,
            data: `vegamovies:${m[1]}`,
            name: cleanTitle,
            type: "movie",
            year: ym ? Number(ym[1]) : null,
          });
        }
      } catch {}
    }
    return items;
  },

  async load(dataStr) {
    let href = String(dataStr).split("vegamovies:").pop().trim();
    if (href.includes("#")) href = href.split("#", 1)[0].trim();
    let title = "VegaMovies Movie";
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
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*(?:nexdrive|fastdl|vcloud)[^"']*)["']/g), (m) => m[1]);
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
          data: `vegamovies:${href}#s=${seasonNum}&e=${epNum}`,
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
    let href = String(dataStr).split("vegamovies:").pop().trim();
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
      const html = await httpGetText(href, null, 8000);
      const links = Array.from(html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi), (m) => m[1]);
      const groups = await Promise.all(
        links.slice(0, 12).map(async (targetUrl) => {
          const out = [];
          try {
            if (["nexdrive.", "fastdl.", "vcloud.", "hubcloud.", "hubdrive."].some((k) => targetUrl.includes(k))) {
              if (targetEpisode !== null && targetUrl.includes("nexdrive.")) {
                const mHtml = await httpGetText(targetUrl, { Referer: href }, 6000);
                const arcEps = parseArchiveEpisodes(mHtml);
                for (const [epTarget] of arcEps[targetEpisode] || []) {
                  const hcRes = ["nexdrive.", "fastdl.", "vcloud.", "hubcloud.", "hubdrive."].some((k) => epTarget.includes(k))
                    ? await extractHubcloudSources(epTarget, targetUrl)
                    : await extractVideoStreams(epTarget, targetUrl);
                  const epPfx = targetSeason && targetEpisode ? ` S${targetSeason}E${targetEpisode}` : "";
                  for (const hs of hcRes || []) {
                    out.push(Object.assign({}, hs, { name: `VegaMovies${epPfx} (${hs.name || "Direct"})` }));
                  }
                }
              } else {
                out.push(...((await extractHubcloudSources(targetUrl, href)) || []));
              }
            } else {
              out.push(...((await extractVideoStreams(targetUrl, href)) || []));
            }
          } catch {}
          return out;
        })
      );
      return groups.flat();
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
