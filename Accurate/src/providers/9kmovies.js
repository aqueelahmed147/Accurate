const PROVIDER = {
  id: "9kmovies",
  name: "9kMovies",
  DEFAULT_BASE: "https://the9kmovies.com",

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", section: "Latest Movies", type: "movie" },
    { id: "latest-series", name: "Latest Series", section: "Latest Series", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("9kmovies", this.DEFAULT_BASE);
  },

  extractThumbs(pageHtml, baseUrl) {
    const movies = [];
    const series = [];
    const seen = new Set();
    let figures = Array.from(pageHtml.matchAll(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi), (m) => m[1]);
    if (!figures.length) {
      figures = Array.from(pageHtml.matchAll(/<div\b[^>]*class=["'][^"']*thumb[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi), (m) => m[1]);
    }

    for (const fig of figures) {
      const linkM = fig.match(/<a\b[^>]*href=["']([^"']+)["']/i);
      if (!linkM) continue;
      const href = urlJoin(`${baseUrl}/`, unescapeHtml(linkM[1]).trim());
      if (seen.has(href) || ["/category/", "/how-to", "/contact", "/dmca", "/privacy", "/terms"].some((s) => href.toLowerCase().includes(s))) {
        continue;
      }

      const imgM = fig.match(/<img\b[^>]*>/i);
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
      const tM = fig.match(/<figcaption\b[^>]*>[\s\S]*?<a\b[^>]*>(?:<p\b[^>]*>)?([\s\S]*?)(?:<\/p>)?<\/a>/i);
      const altM = imgTag.match(/\balt=["']([^"']+)["']/i);
      const titleAttr = imgTag.match(/\btitle=["']([^"']+)["']/i);
      if (tM) title = stripTags(tM[1]);
      else if (altM) title = altM[1];
      else if (titleAttr) title = titleAttr[1];

      title = unescapeHtml(title).trim().replace(/^(?:permanent link to|download)\s+/i, "").replace(/\s+/g, " ").trim();
      if (!title) continue;
      seen.add(href);

      const yM = title.match(/\b((?:19|20)\d{2})\b/);
      const year = yM ? Number(yM[1]) : null;
      const isSeries = /\b(?:season\b|series\b|s\d{1,2}(?:e\d{1,2})?|episodes?|ep\s*\d+)\b/i.test(title);
      const item = {
        provider_id: this.id,
        data: `9kmovies:${href}`,
        name: title,
        type: isSeries ? "series" : "movie",
        poster_url: poster,
        background_url: poster,
        description: title,
        year,
      };
      (isSeries ? series : movies).push(item);
    }
    return { movies, series };
  },

  async getMainPage(page = 1) {
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const pageUrl = Number(page || 1) <= 1 ? `${base}/` : `${base}/page/${Number(page)}/`;
    try {
      const pageHtml = await httpGetText(pageUrl, { Referer: `${base}/` }, 8000);
      const { movies, series } = this.extractThumbs(pageHtml, base);
      const sections = [];
      if (movies.length) sections.push(["Latest Movies", movies]);
      if (series.length) sections.push(["Latest Series", series]);
      return sections;
    } catch {
      return [];
    }
  },

  async search(query) {
    if (!query || !String(query).trim()) return [];
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const cleanQ = String(query).replace(/[^\w\s-]/g, " ").trim();
    try {
      const html = await httpGetText(`${base}/?s=${encodeURIComponent(cleanQ)}`, { Referer: `${base}/` }, 8000);
      const { movies, series } = this.extractThumbs(html, base);
      return [...movies, ...series];
    } catch {
      return [];
    }
  },

  async load(dataStr) {
    let href = String(dataStr).replace(/^9kmovies:/, "").trim();
    if (href.includes("#")) href = href.split("#", 1)[0].trim();
    const base = await this.getBaseUrl();
    try {
      const html = await httpGetText(href, { Referer: base }, 8000);
      const tMatch =
        html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ||
        html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) ||
        html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) ||
        html.match(/<figcaption\b[^>]*>[\s\S]*?<a\b[^>]*>(?:<p\b[^>]*>)?([\s\S]*?)(?:<\/p>)?<\/a>/i);
      const title = tMatch ? unescapeHtml(stripTags(tMatch[1])).trim() : "9kMovies Media";
      const imdbM = html.match(/imdb\.com\/title\/(tt\d{7,9})/i);
      const isSeries = /\b(?:season\b|series\b|s\d{1,2}(?:e\d{1,2})?|episodes?|ep\s*\d+)\b/i.test(title);
      return {
        provider_id: this.id,
        data: `9kmovies:${href}`,
        name: title,
        imdb_id: imdbM ? imdbM[1] : undefined,
        type: isSeries ? "series" : "movie",
        episodes: [],
      };
    } catch {
      return { provider_id: this.id, data: dataStr, name: "9kMovies Media", type: "movie", episodes: [] };
    }
  },

  async loadLinks(dataStr) {
    let cleanUrl = String(dataStr).replace(/^9kmovies:/, "").trim();
    if (cleanUrl.includes("#")) cleanUrl = cleanUrl.split("#", 1)[0].trim();
    const base = await this.getBaseUrl();
    let pageHtml = "";
    try {
      pageHtml = await httpGetText(cleanUrl, { Referer: base }, 10000);
    } catch {
      return [];
    }

    const intermediateUrls = [];
    for (const m of pageHtml.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = m[1];
      const cleanTxt = stripTags(m[2]).trim().toLowerCase();
      const hLow = href.toLowerCase();
      if (
        (["linksddr.", "uptobhai.", "/view/"].some((k) => hLow.includes(k)) ||
          ["download", "fastdl", "direct link", "watch online"].some((k) => cleanTxt.includes(k))) &&
        !["1cinevood", "the9kmovies", "9kmovies", "facebook", "telegram", "whatsapp", "/category/", "/how-to"].some((s) => hLow.includes(s))
      ) {
        if (!intermediateUrls.includes(href)) intermediateUrls.push(href);
      }
    }

    let validTargets = intermediateUrls.filter((u) => ["linksddr.", "uptobhai.", "/view/"].some((k) => u.toLowerCase().includes(k)));
    if (!validTargets.length) validTargets = intermediateUrls.slice(0, 3);

    const groups = await Promise.all(
      validTargets.slice(0, 3).map(async (targetUrl) => {
        const out = [];
        try {
          const unlocked = ["linksddr.", "uptobhai.", "/view/"].some((k) => targetUrl.toLowerCase().includes(k))
            ? await unlockLinksddr(targetUrl, cleanUrl)
            : [targetUrl];
          const supported = unlocked.filter((u) =>
            ["hubcloud.", "hubdrive.", "vcloud.", "fastdl.", "pixeldrain.", "voe.", "mixdrop.", "filemoon.", "streamtape.", "gdflix."].some((k) =>
              u.toLowerCase().includes(k)
            )
          );
          for (const destUrl of supported) {
            const st = await extractVideoStreams(destUrl, targetUrl);
            for (const s of st || []) {
              s.name = `9kMovies ${s.name}`;
              out.push(s);
            }
          }
        } catch {}
        return out;
      })
    );
    return groups.flat();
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
