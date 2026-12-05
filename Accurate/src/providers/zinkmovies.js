const PROVIDER = {
  id: "zinkmovies",
  name: "Zinkmovies",
  DEFAULT_BASE: "https://new2.zinkmovies.tattoo",

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", section: "Latest Movies", type: "movie" },
    { id: "latest-series", name: "Latest Series", section: "Latest Series", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("zinkmovies", this.DEFAULT_BASE);
  },

  async getMainPage(page = 1) {
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const pageUrl = Number(page || 1) <= 1 ? `${base}/` : `${base}/page/${Number(page)}/`;
    try {
      const pageHtml = await httpGetText(pageUrl, null, 8000);
      const movies = [];
      const series = [];
      const seen = new Set();
      const re = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>\s*<div class="poster-card"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/a>/gi;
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
        const item = {
          provider_id: this.id,
          data: `zinkmovies:${href}`,
          name: title,
          type: isSeries ? "series" : "movie",
          poster_url: poster,
          background_url: poster,
          year: yM ? Number(yM[1]) : null,
        };
        (isSeries ? series : movies).push(item);
      }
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
      const html = await httpGetText(`${base}/?s=${encodeURIComponent(cleanQ)}`, null, 6000);
      let matches = Array.from(html.matchAll(/<a\s+[^>]*href=["'](https?:\/\/[^"']+)["']\s+title=["']([^"']+)["']/g), (m) => [m[1], m[2]]);
      if (!matches.length) {
        matches = Array.from(html.matchAll(/<a\s+title=["']([^"']+)["']\s+href=["'](https?:\/\/[^"']+)["']/g), (m) => [m[2], m[1]]);
      }
      return matches.map(([href, rawTitle]) => {
        const cleanTitle = stripTags(rawTitle).trim();
        const ym = cleanTitle.match(/\((\d{4})\)/);
        return {
          provider_id: this.id,
          data: `zinkmovies:${href}`,
          name: cleanTitle,
          type: "movie",
          year: ym ? Number(ym[1]) : null,
        };
      });
    } catch {
      return [];
    }
  },

  async load(dataStr) {
    let href = String(dataStr).split("zinkmovies:").pop().trim();
    if (href.includes("#")) href = href.split("#", 1)[0].trim();
    let title = "Zinkmovies Media";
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
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*(?:file-dl|archives\/\d+)[^"']*)["']/g), (m) => m[1]);
      let archEps = {};
      if (archLinks.length) {
        try {
          const mHtml = await httpGetText(archLinks[0], { Referer: href }, 6000);
          archEps = parseArchiveEpisodes(mHtml);
        } catch {}
      }
      if (Object.keys(archEps).length) {
        for (const epNum of Object.keys(archEps).map(Number).sort((a, b) => a - b)) {
          episodes.push({
            name: `Episode ${epNum}`,
            season: seasonNum,
            episode: epNum,
            data: `zinkmovies:${href}#s=${seasonNum}&e=${epNum}`,
            poster_url: poster,
          });
        }
      } else {
        const seenEp = new Set();
        for (const em of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
          const eText = stripTags(em[2]).trim();
          const m = eText.match(/\b(?:Episode|EP|E)\s*(\d{1,3})\b/i);
          if (m) {
            const epNo = Number(m[1]);
            if (!seenEp.has(epNo)) {
              seenEp.add(epNo);
              episodes.push({
                name: `Episode ${epNo}`,
                season: seasonNum,
                episode: epNo,
                data: `zinkmovies:${href}#s=${seasonNum}&e=${epNo}`,
                poster_url: poster,
              });
            }
          }
        }
      }
    }

    const imdbM = html.match(/imdb\.com\/title\/(tt\d{7,9})/i);
    return {
      provider_id: this.id,
      data: dataStr,
      name: title,
      imdb_id: imdbM ? imdbM[1] : undefined,
      type: isSeries || episodes.length ? "series" : "movie",
      poster_url: poster,
      background_url: poster,
      episodes,
    };
  },

  async loadLinks(dataStr, season = null, episode = null) {
    let href = String(dataStr).split("zinkmovies:").pop().trim();
    let targetEpisode = episode != null ? Number(episode) : null;
    if (href.includes("#")) {
      const [baseHref, frag] = href.split("#", 2);
      href = baseHref;
      if (targetEpisode === null) {
        const em = frag.match(/\be=(\d+)\b/);
        if (em) targetEpisode = Number(em[1]);
      }
    }

    try {
      const html = await httpGetText(href, null, 8000);
      const targetLinks = [];
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*(?:file-dl|archives\/\d+)[^"']*)["']/g), (m) => m[1]);
      if (archLinks.length) {
        for (const archUrl of archLinks.slice(0, 2)) {
          try {
            const mHtml = await httpGetText(archUrl, { Referer: href }, 6000);
            const archEps = parseArchiveEpisodes(mHtml);
            if (targetEpisode && archEps[targetEpisode]) targetLinks.push(...archEps[targetEpisode]);
            else if (!targetEpisode) {
              for (const items of Object.values(archEps)) targetLinks.push(...items);
            }
          } catch {}
        }
      }

      if (!targetLinks.length) {
        for (const lm of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
          const tText = stripTags(lm[2]);
          if (targetEpisode) {
            const em = tText.match(/\b(?:Episode|EP|E)\s*(\d{1,3})\b/i);
            if (em && Number(em[1]) !== targetEpisode) continue;
          }
          targetLinks.push([lm[1], tText]);
        }
      }

      const uniqueUrls = [];
      const seen = new Set();
      for (const [u] of targetLinks) {
        if (u && !seen.has(u)) {
          seen.add(u);
          uniqueUrls.push(u);
          if (uniqueUrls.length >= 10) break;
        }
      }

      const groups = await Promise.all(
        uniqueUrls.map(async (targetUrl) => {
          const low = targetUrl.toLowerCase();
          if (["file-dl", "hubcloud.", "hubdrive.", "gdflix.", "vcloud."].some((k) => low.includes(k))) {
            return (await extractHubcloudSources(targetUrl, href)) || [];
          }
          return (await extractVideoStreams(targetUrl, href)) || [];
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
