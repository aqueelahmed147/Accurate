const PROVIDER = {
  id: "fourkhdhub",
  name: "FourKHDHub",
  DEFAULT_BASE: "https://4khdhub.one",

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", type: "movie" },
    { id: "latest-series", name: "Latest Series", type: "series" },
    { id: "hindi-movies", name: "Hindi Movies", type: "movie" },
    { id: "english-movies", name: "English Movies", type: "movie" },
    { id: "fourk-hdr", name: "4K HDR", type: "movie" },
    { id: "top-imdb", name: "Top IMDb", type: "movie" },
    { id: "korean-series", name: "Korean", type: "series" },
    { id: "drama-series", name: "Drama", type: "series" },
    { id: "hindi-series", name: "Hindi Series", type: "series" },
    { id: "english-series", name: "English Series", type: "series" },
    { id: "netflix", name: "Netflix", type: "series" },
    { id: "amazon-prime", name: "Amazon Prime Video", type: "series" },
    { id: "jiohotstar", name: "JioHotstar", type: "series" },
    { id: "disney", name: "Disney+", type: "series" },
    { id: "apple-tv", name: "Apple TV+", type: "series" },
    { id: "hbo-max", name: "HBO Max", type: "series" },
    { id: "hulu", name: "Hulu", type: "series" },
    { id: "crave", name: "Crave", type: "series" },
    { id: "anime", name: "Anime", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("4khdhub", await getDynamicDomain("fourkhdhub", this.DEFAULT_BASE));
  },

  parseMovieCards(html, base) {
    const items = [];
    const seen = new Set();
    const re = /<a\b[^>]*href=['"](\/[^'"]+)['"][^>]*class=['"][^'"]*movie-card[^'"]*['"][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const fullHref = urlJoin(`${base.replace(/\/+$/, "")}/`, m[1].replace(/^\/+/, ""));
      if (seen.has(fullHref)) continue;
      seen.add(fullHref);

      const inner = m[2];
      const tM =
        inner.match(/<h3\b[^>]*class=['"][^'"]*movie-card-title[^'"]*['"][^>]*>([\s\S]*?)<\/h3>/i) ||
        inner.match(/<[^>]*class=['"][^'"]*(?:movie-)?card-title[^'"]*['"][^>]*>([\s\S]*?)<\/[^>]+>/i);
      let title = tM ? unescapeHtml(stripTags(tM[1])).trim() : "";
      if (!title) {
        const alM = inner.match(/aria-label=['"]([^'"]+)['"]/i);
        if (alM) title = alM[1].replace(" details", "").trim();
        else {
          const altM = inner.match(/<img\b[^>]*alt=['"]([^'"]+)['"]/i);
          if (altM) title = altM[1].trim();
        }
      }
      if (!title) continue;

      const imgM = inner.match(/<img\b[^>]*src=['"]([^'"]+)['"]/i);
      const poster = imgM ? urlJoin(`${base}/`, imgM[1].trim()) : null;
      const yM =
        inner.match(/<p\b[^>]*class=['"][^'"]*movie-card-meta[^'"]*['"][^>]*>([\s\S]*?)<\/p>/i) ||
        inner.match(/<[^>]*class=['"][^'"]*(?:movie-)?card-year[^'"]*['"][^>]*>([\s\S]*?)<\/[^>]+>/i);
      const yTxt = yM ? stripTags(yM[1]).trim() : "";
      const yMatch = (yTxt || title).match(/\b((?:18|19|20)\d{2})\b/);
      const year = yMatch ? Number(yMatch[1]) : null;
      const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title) || fullHref.includes("/series/");

      items.push({
        provider_id: this.id,
        data: `fourkhdhub:${fullHref}`,
        name: title,
        type: isSeries ? "series" : "movie",
        poster_url: poster,
        background_url: poster,
        description: title,
        year,
      });
    }
    return items;
  },

  async getCatalogItems({ catalogId = "latest-movies", genre = "", page = 1, query = "", year = "" } = {}) {
    if (query && query.trim()) return await this.search(query);
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const pathMap = {
      "latest-movies": "/category/movies/",
      "latest-series": "/category/series/",
      "fourk-hdr": "/category/2160p-HDR/",
      "hindi-movies": "/category/hindi-movies/",
      "english-movies": "/category/english-movies/",
      "top-imdb": "/category/imdb/",
      "korean-series": "/category/korean-series/",
      "drama-series": "/category/drama-series/",
      "hindi-series": "/category/hindi-series/",
      "english-series": "/category/english-series/",
      "netflix": "/category/netflix/",
      "amazon-prime": "/category/amazon_prime_video/",
      "jiohotstar": "/category/jiohotstar/",
      "disney": "/category/disney/",
      "apple-tv": "/category/apple_tv/",
      "hbo-max": "/category/hbo_max/",
      "hulu": "/category/hulu/",
      "crave": "/category/crave/",
      "anime": "/category/anime/",
    };
    const cid = String(catalogId || "").trim().toLowerCase();
    const secPath = pathMap[cid] || "/category/movies/";
    const p = Number(page || 1) || 1;
    const targetYear = year && !["all", "all years", "year", "years"].includes(year.toLowerCase()) ? year.trim() : null;
    const cleanG = genre && !["all", "all genres", "genre", "genres"].includes(genre.toLowerCase()) ? genre.trim() : null;

    const pageUrl =
      targetYear && !cleanG && cid.startsWith("latest-")
        ? p <= 1
          ? `${base}/?s=${encodeURIComponent(targetYear)}`
          : `${base}/page/${p}/?s=${encodeURIComponent(targetYear)}`
        : p <= 1
        ? `${base}${secPath}`
        : `${base}${secPath}?pagex=${p}`;

    let items = [];
    try {
      const html = await httpGetText(pageUrl, null, 8000);
      items = this.parseMovieCards(html, base);
    } catch {}

    if (targetYear) {
      const f = items.filter((it) => String(it.year || "") === targetYear || String(it.name || "").includes(targetYear));
      if (f.length) items = f;
    }
    if (cleanG) {
      const cg = cleanG.toLowerCase();
      const f = items.filter((it) => String(it.name || "").toLowerCase().includes(cg));
      if (f.length) items = f;
    }
    return items;
  },

  async search(query) {
    if (!query || !String(query).trim()) return [];
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const cleanQ = String(query).replace(/[^\w\s-]/g, " ").trim();
    try {
      const html = await httpGetText(`${base}/?s=${encodeURIComponent(cleanQ)}`, null, 8000);
      return this.parseMovieCards(html, base);
    } catch {
      return [];
    }
  },

  async load(dataStr) {
    const href = String(dataStr).split("fourkhdhub:").pop().split("#")[0].trim();
    const base = await this.getBaseUrl();
    try {
      const html = await httpGetText(href, null, 8000);
      const tM =
        html.match(/<h1[^>]*class=['"][^'"]*movie-title[^'"]*['"][^>]*>([\s\S]*?)<\/h1>/i) ||
        html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ||
        html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      let title = tM ? unescapeHtml(stripTags(tM[1])).trim() : "4KHDHub Video";
      title = title.replace(/\s*[-|–]\s*4[kK]HDHub.*$/i, "").trim();

      const imgM =
        html.match(/<div class=['"][^'"]*movie-poster[^'"]*['"][^>]*>[\s\S]*?<img[^>]+src=['"]([^'"]+)['"]/i) ||
        html.match(/<meta\b[^>]*property=['"]og:image['"][^>]*content=['"]([^'"]+)['"]/i);
      const poster = imgM ? urlJoin(`${base}/`, unescapeHtml(imgM[1])) : null;

      const episodes = [];
      const seenEps = new Set();
      for (const itM of html.matchAll(/<div class=['"]episode-download-item['"]>([\s\S]*?)<\/div>\s*<\/div>/gi)) {
        const it = itM[1];
        const mEp = it.match(/Episode-(\d+)/i);
        let epNum = mEp ? Number(mEp[1]) : null;
        const mS = it.match(/\bS(\d{1,2})\b/i);
        let sNum = mS ? Number(mS[1]) : 1;
        if (epNum === null) {
          const mSe = it.match(/\bS(\d{1,2})E(\d{1,2})\b/i);
          if (mSe) {
            sNum = Number(mSe[1]);
            epNum = Number(mSe[2]);
          }
        }
        if (epNum !== null) {
          const key = `${sNum}:${epNum}`;
          if (!seenEps.has(key)) {
            seenEps.add(key);
            const mTitle = it.match(/<div class=['"]episode-file-title['"]>([\s\S]*?)<\/div>/i);
            const epName = mTitle ? stripTags(mTitle[1]).trim() : `S${String(sNum).padStart(2, "0")}E${String(epNum).padStart(2, "0")}`;
            episodes.push({
              name: epName,
              season: sNum,
              episode: epNum,
              data: `fourkhdhub:${href}#S${sNum}E${epNum}`,
              poster_url: poster,
            });
          }
        }
      }
      const isSeries = episodes.length > 0 || href.includes("/series/") || /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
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
    } catch {
      return { provider_id: this.id, data: dataStr, name: "4KHDHub Video", type: "movie", episodes: [] };
    }
  },

  async loadLinks(dataStr, season = null, episode = null) {
    const parts = String(dataStr).split("fourkhdhub:").pop().split("#");
    const href = parts[0].trim();
    const epTag = parts[1] ? parts[1].trim() : "";
    let targetE = episode != null ? Number(episode) : null;
    if (epTag && targetE === null) {
      const mSe = epTag.match(/S(\d+)E(\d+)/i);
      if (mSe) targetE = Number(mSe[2]);
    }
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const sources = [];
    try {
      const html = await httpGetText(href, { Referer: `${base}/`, "Accept-Language": "en-US,en;q=0.9" }, 10000);
      let mediatorLinks = [];
      if (targetE !== null) {
        for (const itM of html.matchAll(/<div class=['"]episode-download-item['"]>([\s\S]*?)<\/div>\s*<\/div>/gi)) {
          const it = itM[1];
          const mEp = it.match(/Episode-(\d+)/i);
          if (mEp && Number(mEp[1]) === targetE) {
            mediatorLinks.push(...Array.from(it.matchAll(/href=['"](https?:\/\/[^'"]+)['"]/g), (m) => m[1]));
          }
        }
      }
      if (!mediatorLinks.length) {
        mediatorLinks = Array.from(
          html.matchAll(/https?:\/\/[^\s'"<>]*(?:greenmotors|greenmountmotors|hblinks|hubcloud|hubdrive|fastdl|pixeldrain|hubcdn)[^\s'"<>]*/gi),
          (m) => m[0]
        );
      }

      const uniqueLinks = [];
      const seenLinks = new Set();
      for (const rawU of mediatorLinks) {
        const u = unescapeHtml(rawU).trim();
        if (u.startsWith("http") && !seenLinks.has(u)) {
          seenLinks.add(u);
          uniqueLinks.push(u);
          if (uniqueLinks.length >= 8) break;
        }
      }

      const seenUrls = new Set();
      const resolvedGroups = await Promise.all(
        uniqueLinks.map(async (u) => {
          try {
            let dest = u;
            if (u.toLowerCase().includes("greenmotors.") || u.toLowerCase().includes("greenmountmotors.")) {
              dest = await resolveHdhub4uShortLink(u, 6000);
              if (!dest) return [];
            }
            const dLow = dest.toLowerCase();
            if (["hblinks", "hubcloud", "hubdrive", "fastdl", "pixeldrain", "hubcdn", ".m3u8", ".mp4"].some((k) => dLow.includes(k))) {
              const ext = dLow.includes("hblinks") ? await extractHblinksSources(dest, href) : await extractVideoStreams(dest, href);
              return (ext || []).map((s) => {
                const copy = Object.assign({}, s);
                const sName = copy.name || "Direct";
                if (!sName.startsWith("4KHDHub")) copy.name = `4KHDHub ${sName}`;
                return copy;
              });
            }
          } catch {}
          return [];
        })
      );
      for (const grp of resolvedGroups) {
        for (const s of grp) {
          const sUrl = String(s.url || "").trim();
          if (sUrl && !seenUrls.has(sUrl)) {
            seenUrls.add(sUrl);
            sources.push(s);
          }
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
