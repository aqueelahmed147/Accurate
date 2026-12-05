const PROVIDER = {
  id: "moviesdrive",
  name: "MoviesDrive",
  DEFAULT_BASE: "https://new1.moviesdrive.cyou",

  SECTION_PATHS: {
    "latest-movies": "/",
    "bollywood": "/category/bollywood/",
    "hollywood": "/category/hollywood/",
    "south": "/category/south/",
    "dual-audio": "/category/dual-audio/",
    "latest-series": "/category/web-series/",
    "amazon-prime": "/category/amzn-prime-video/",
    "netflix": "/category/netflix/",
    "hotstar": "/category/hotstar/",
    "anime": "/category/anime/",
    "korean-drama": "/category/k-drama/",
  },

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", type: "movie" },
    { id: "bollywood", name: "Bollywood", type: "movie" },
    { id: "hollywood", name: "Hollywood", type: "movie" },
    { id: "south", name: "South Indian", type: "movie" },
    { id: "dual-audio", name: "Dual Audio", type: "movie" },
    { id: "latest-series", name: "Latest Series", type: "series" },
    { id: "amazon-prime", name: "Prime Video", type: "series" },
    { id: "netflix", name: "Netflix", type: "series" },
    { id: "hotstar", name: "Hotstar", type: "series" },
    { id: "anime", name: "Anime", type: "series" },
    { id: "korean-drama", name: "K Drama", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("moviesdrive", this.DEFAULT_BASE);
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
        data: `moviesdrive:${href}`,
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
    const path = this.SECTION_PATHS[cid] || (mediaType === "movie" ? "/" : "/category/web-series/");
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
          data: `moviesdrive:${fullHref}`,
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
        let matches = Array.from(html.matchAll(/<article[^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));
        if (!matches.length) {
          matches = Array.from(html.matchAll(/<h[23][^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));
        }
        for (const m of matches) {
          const cleanTitle = stripTags(m[2]).trim();
          if (!cleanTitle || cleanTitle.toLowerCase().includes("moviesdrive") || cleanTitle.includes("${title}")) continue;
          const ym = cleanTitle.match(/\((\d{4})\)/);
          const fullHref = m[1].startsWith("http") ? m[1] : `${base}/${m[1].replace(/^\/+/, "")}`;
          items.push({
            provider_id: this.id,
            data: `moviesdrive:${fullHref}`,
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
    let href = String(dataStr).split("moviesdrive:").pop().trim();
    if (href.includes("#")) href = href.split("#", 1)[0].trim();
    let title = "MoviesDrive Movie";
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
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*mdrive\.[^"']*\/archive\/\d+\/[^"']*)["']/g), (m) => m[1]);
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
          data: `moviesdrive:${href}#s=${seasonNum}&e=${epNum}`,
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
    let href = String(dataStr).split("moviesdrive:").pop().trim();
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
      const archiveTasks = [];
      const directTasks = [];

      for (const lm of pageHtml.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const targetUrl = unescapeHtml(lm[1].trim());
        const cleanText = stripTags(lm[2]).trim();
        const low = targetUrl.toLowerCase();
        if (["/category/", "/how-to-", "t.me", "telegram", "facebook", "twitter"].some((b) => low.includes(b))) continue;

        let qualityStr = "";
        for (const q of ["2160p", "4k", "1080p", "720p", "480p"]) {
          if (cleanText.toLowerCase().includes(q) || low.includes(q)) {
            qualityStr = q.toUpperCase();
            break;
          }
        }
        if (low.includes("mdrive.") && low.includes("/archive/")) archiveTasks.push([targetUrl, qualityStr]);
        else if (["hubcloud.", "nexdrive.", "fastdl.", "vcloud.", "hubdrive.", "gdflix.", "only-apis.", "pixeldrain."].some((k) => low.includes(k))) {
          directTasks.push([targetUrl, qualityStr]);
        }
      }

      const archResults = await Promise.all(
        archiveTasks.slice(0, 6).map(async ([tUrl, qStr]) => {
          const res = [];
          try {
            const mHtml = await httpGetText(tUrl, { Referer: href }, 7000);
            const candLinks =
              targetEpisode !== null
                ? (parseArchiveEpisodes(mHtml)[targetEpisode] || []).map(([h]) => h)
                : Array.from(mHtml.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["']/g), (m) => m[1]);
            for (const cand of candLinks) {
              const cLow = cand.toLowerCase();
              let hc = [];
              if (["hubcloud.", "hubdrive.", "nexdrive.", "fastdl.", "vcloud."].some((k) => cLow.includes(k))) {
                hc = await extractHubcloudSources(cand, tUrl);
              } else if (["gdflix.", "only-apis.", "fastdlserver", "gdlink"].some((k) => cLow.includes(k))) {
                hc = await extractGdflixSources(cand, tUrl);
              } else if (["pixeldrain.", "mixdrop.", "gofile.io"].some((k) => cLow.includes(k))) {
                hc = await extractVideoStreams(cand, tUrl);
              }
              const epPfx = targetSeason && targetEpisode ? ` S${targetSeason}E${targetEpisode}` : "";
              for (const hs of hc || []) {
                res.push({
                  name: `MoviesDrive${epPfx} ${qStr} (${hs.name})`.trim(),
                  url: hs.url,
                  quality: qStr || hs.quality || "720p",
                  headers: hs.headers || { "User-Agent": DEFAULT_USER_AGENT },
                  is_hls: hs.is_hls || String(hs.url || "").includes(".m3u8"),
                });
              }
            }
          } catch {}
          return res;
        })
      );

      const directResults = await Promise.all(
        directTasks.slice(0, 6).map(async ([tUrl, qStr]) => {
          const res = [];
          try {
            const tLow = tUrl.toLowerCase();
            let streams = [];
            if (["hubcloud.", "nexdrive.", "fastdl.", "vcloud.", "hubdrive."].some((k) => tLow.includes(k))) {
              streams = await extractHubcloudSources(tUrl, href);
            } else if (["gdflix.", "only-apis.", "fastdlserver"].some((k) => tLow.includes(k))) {
              streams = await extractGdflixSources(tUrl, href);
            } else {
              streams = await extractVideoStreams(tUrl, href);
            }
            for (const s of streams || []) {
              res.push({
                name: `MoviesDrive ${qStr} (${s.name})`.trim(),
                url: s.url,
                quality: qStr || s.quality || "720p",
                headers: s.headers || { "User-Agent": DEFAULT_USER_AGENT },
                is_hls: s.is_hls || String(s.url || "").includes(".m3u8"),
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
