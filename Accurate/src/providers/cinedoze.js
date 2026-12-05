const PROVIDER = {
  id: "cinedoze",
  name: "CineDozeProvider",
  DEFAULT_BASE: "https://cinedoze.tv",

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", section: "Latest Movies", type: "movie" },
    { id: "latest-series", name: "Latest Series", section: "Latest Series", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("cinedoze", this.DEFAULT_BASE);
  },

  parseArticles(pageHtml, base) {
    const items = [];
    const seen = new Set();
    for (const m of pageHtml.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)) {
      const art = m[1];
      const linkM = art.match(/<a\b[^>]*href=["']([^"']+)["']/i);
      if (!linkM) continue;
      const href = urlJoin(`${base}/`, unescapeHtml(linkM[1]).trim());
      if (seen.has(href) || ["/genre/", "/tag/", "/category/"].some((s) => href.includes(s))) continue;

      const imgM = art.match(/<img\b[^>]*>/i);
      const imgTag = imgM ? imgM[0] : "";
      let poster = null;
      for (const attr of ["data-src", "data-lazy-src", "src"]) {
        const pm = imgTag.match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, "i"));
        if (pm && !pm[1].startsWith("data:")) {
          poster = unescapeHtml(pm[1]).trim();
          break;
        }
      }

      let title = "";
      const hM = art.match(/<(?:h[1-6]|div)\b[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/(?:h[1-6]|div)>/i);
      const altM = imgTag.match(/\balt=["']([^"']+)["']/i);
      if (hM) title = stripTags(hM[1]);
      else if (altM) title = altM[1];
      title = unescapeHtml(title).replace(/^(?:download|watch)\s+/i, "").replace(/\s+/g, " ").trim();
      if (!title) continue;

      seen.add(href);
      const yM = title.match(/\b((?:19|20)\d{2})\b/);
      const isSeries =
        /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title) || href.includes("/series/") || href.includes("/tvshows/");
      items.push({
        provider_id: this.id,
        data: `cinedoze:${href}`,
        name: title,
        type: isSeries ? "series" : "movie",
        poster_url: poster,
        background_url: poster,
        year: yM ? Number(yM[1]) : null,
      });
    }
    return items;
  },

  async getMainPage(page = 1) {
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const pageUrl = Number(page || 1) <= 1 ? `${base}/` : `${base}/page/${Number(page)}/`;
    try {
      const html = await httpGetText(pageUrl, null, 10000);
      const all = this.parseArticles(html, base);
      const movies = all.filter((it) => it.type !== "series");
      const series = all.filter((it) => it.type === "series");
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
    try {
      const html = await httpGetText(`${base}/?s=${encodeURIComponent(String(query).trim())}`, null, 10000);
      return this.parseArticles(html, base);
    } catch {
      return [];
    }
  },

  async load(dataStr) {
    const cleanUrl = String(dataStr).replace(/^cinedoze:/, "").trim();
    let html = "";
    try {
      html = await httpGetText(cleanUrl, null, 10000);
    } catch {}
    let title = "";
    const ogT = html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
    if (ogT) title = unescapeHtml(ogT[1]).trim();
    if (!title) {
      const hM = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
      if (hM) title = stripTags(hM[1]).trim();
    }
    const ogImg = html.match(/<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i);
    const poster = ogImg ? unescapeHtml(ogImg[1]).trim() : null;
    const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title) || cleanUrl.includes("/series/");

    const episodes = [];
    if (isSeries) {
      for (const m of html.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']*\/episodes?\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const epTxt = stripTags(m[2]).trim();
        const sM = epTxt.match(/S(\d+)/i);
        const eM = epTxt.match(/E(\d+)/i);
        const sNum = sM ? Number(sM[1]) : 1;
        const eNum = eM ? Number(eM[1]) : 1;
        episodes.push({
          data: `cinedoze:${m[1]}`,
          name: epTxt || `Episode ${eNum}`,
          season: sNum,
          episode: eNum,
          poster_url: poster,
        });
      }
    }
    const imdbM = html.match(/imdb\.com\/title\/(tt\d{7,9})/i);
    return {
      provider_id: this.id,
      data: dataStr,
      name: title || "CineDoze Media",
      imdb_id: imdbM ? imdbM[1] : undefined,
      type: isSeries ? "series" : "movie",
      poster_url: poster,
      background_url: poster,
      episodes,
    };
  },

  async loadLinks(dataStr) {
    const cleanUrl = String(dataStr).replace(/^cinedoze:/, "").trim();
    const base = await this.getBaseUrl();
    let pageHtml = "";
    try {
      pageHtml = await httpGetText(cleanUrl, { Referer: base }, 10000);
    } catch {
      return [];
    }

    const targetLinks = [];
    for (const trM of pageHtml.matchAll(/<tr\b[^>]*id=["']link-\d+["'][^>]*>([\s\S]*?)<\/tr>/gi)) {
      const lm = trM[1].match(/<a\b[^>]*href=["']([^"']+)["']/i);
      const qm = trM[1].match(/<strong\b[^>]*class=["']quality["'][^>]*>([^<]+)<\/strong>/i);
      if (lm) targetLinks.push([lm[1], qm ? qm[1].trim() : ""]);
    }
    if (!targetLinks.length) {
      for (const m of pageHtml.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']*(?:\/links\/|savelinks|multicloud|gdflix)[^"']*)["']/gi)) {
        targetLinks.push([m[1], ""]);
      }
    }

    const groups = await Promise.all(
      targetLinks.slice(0, 6).map(async ([linkUrl, qLabel]) => {
        const out = [];
        try {
          if (linkUrl.includes("cinedoze.tv/links/")) {
            const interHtml = await httpGetText(linkUrl, { Referer: cleanUrl }, 8000);
            for (const em of interHtml.matchAll(/href=["'](https?:\/\/[^"']*(?:multicloudlinks|gdflix|gdxfiles|filepress|pixeldrain)[^"']*)["']/gi)) {
              for (const s of (await extractVideoStreams(em[1], linkUrl)) || []) {
                if (qLabel && !String(s.name || "").includes(qLabel)) s.name = `CineDoze [${qLabel}] ${s.name}`;
                out.push(s);
              }
            }
          } else {
            for (const s of (await extractVideoStreams(linkUrl, cleanUrl)) || []) {
              if (qLabel && !String(s.name || "").includes(qLabel)) s.name = `CineDoze [${qLabel}] ${s.name}`;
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
