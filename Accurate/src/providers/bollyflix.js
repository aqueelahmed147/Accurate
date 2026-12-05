const PROVIDER = {
  id: "bollyflix",
  name: "Bollyflix",
  DEFAULT_BASE: "https://bollyflix.church",

  SECTION_PATHS: {
    "latest-movies": "/movies/",
    "bollywood": "/movies/bollywood/",
    "hollywood": "/movies/hollywood/",
    "south-hindi": "/movies/south-hindi-dubbed/",
    "dual-audio": "/movies/dual-audio-movies/",
    "hindi-dubbed": "/movies/hindi-dubbed-movies-480p-720p/",
    "multi-audio": "/movies/multi-audio/",
    "punjabi": "/movies/punjabi/",
    "bengali": "/movies/bengali/",
    "latest-series": "/web-series/",
    "netflix": "/web-series/netflix/",
    "amazon-prime": "/web-series/amazon-prime-video/",
    "korean-drama": "/web-series/korean-drama/",
    "hindi-dubbed-series": "/web-series/hindi-dubbed-web-series/",
    "hotstar": "/web-series/hotstar/",
    "hulu": "/web-series/hulu/",
    "mx-player": "/web-series/mx-player-originals/",
    "voot": "/web-series/voot-select/",
    "ongoing-series": "/web-series/ongoing-series/",
    "anime": "/anime/",
    "tv-shows": "/tv-shows/",
  },

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", type: "movie" },
    { id: "bollywood", name: "Bollywood", type: "movie" },
    { id: "hollywood", name: "Hollywood", type: "movie" },
    { id: "south-hindi", name: "South Hindi Dubbed", type: "movie" },
    { id: "dual-audio", name: "Dual Audio", type: "movie" },
    { id: "latest-series", name: "Latest Series", type: "series" },
    { id: "netflix", name: "Netflix", type: "series" },
    { id: "amazon-prime", name: "Amazon Prime Video", type: "series" },
    { id: "korean-drama", name: "Korean Drama", type: "series" },
    { id: "anime", name: "Anime", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("bollyflix", this.DEFAULT_BASE);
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

      const tCands = [];
      const hM = art.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
      if (hM) tCands.push(hM[1]);
      const tM = art.match(/<a\b[^>]*title=["']([^"']+)["']/i);
      if (tM) tCands.push(tM[1]);
      if (imgM) {
        const altM = imgTag.match(/\balt=["']([^"']+)["']/i);
        if (altM) tCands.push(altM[1]);
      }

      let title = "";
      for (const cand of tCands) {
        const c = unescapeHtml(stripTags(cand)).replace(/^Download\s+/i, "").replace(/\s+/g, " ").replace(/^[ .-|\t\r\n]+|[ .-|\t\r\n]+$/g, "");
        if (c) {
          title = c;
          break;
        }
      }
      if (!title) continue;
      seen.add(href);
      const yM = title.match(/\b((?:19|20)\d{2})\b/);
      const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
      items.push({
        provider_id: this.id,
        data: `bollyflix:${href}`,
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
      path = `/movies-by-genre/${cleanG.toLowerCase().replace(/ /g, "-")}/`;
    } else if (cleanY && ["latest-movies", "latest-series", "all", "trending", ""].includes(cid)) {
      path = `/movies-by-year/${cleanY}/`;
    } else {
      path = this.SECTION_PATHS[cid] || (mediaType === "movie" ? "/movies/" : "/web-series/");
    }

    const pageUrl = p <= 1 ? `${base}${path}` : `${base}${path.replace(/\/+$/, "")}/page/${p}/`;
    try {
      const html = await httpGetText(pageUrl, null, 8000);
      let items = this.parseArticles(html, base, cleanG);
      if (cleanY && !path.startsWith("/movies-by-year/")) {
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
    try {
      const html = await httpGetText(`${base}/?s=${encodeURIComponent(String(query).trim())}`, null, 8000);
      return this.parseArticles(html, base);
    } catch {
      return [];
    }
  },

  async load(dataStr) {
    let href = String(dataStr).split("bollyflix:").pop().trim();
    if (href.includes("#")) href = href.split("#", 1)[0].trim();
    let html = "";
    let title = "Bollyflix Movie";
    let poster = null;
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
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*(?:fxlinks|linksmod|elinks)[^"']*)["']/g), (m) => m[1]);
      let archEps = {};
      if (archLinks.length) {
        try {
          const mHtml = await httpGetText(archLinks[0], { Referer: href }, 5000);
          archEps = parseArchiveEpisodes(mHtml);
        } catch {}
      }
      const epNumbers = Object.keys(archEps).length
        ? Object.keys(archEps).map(Number).sort((a, b) => a - b)
        : [1];
      for (const epNum of epNumbers) {
        episodes.push({
          name: `Episode ${epNum}`,
          season: seasonNum,
          episode: epNum,
          data: `bollyflix:${href}#s=${seasonNum}&e=${epNum}`,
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
    let href = String(dataStr).split("bollyflix:").pop().trim();
    let targetSeason = season != null ? Number(season) : null;
    let targetEpisode = episode != null ? Number(episode) : null;
    if (href.includes("#")) {
      const [baseHref, fragment] = href.split("#", 2);
      href = baseHref.trim();
      const sM = fragment.match(/\bs=(\d+)/);
      const eM = fragment.match(/\be=(\d+)/);
      if (sM && targetSeason === null) targetSeason = Number(sM[1]);
      if (eM && targetEpisode === null) targetEpisode = Number(eM[1]);
    }

    try {
      const pageHtml = await httpGetText(href, null, 8000);
      const headingMatches = Array.from(pageHtml.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi));
      const sections = [];
      for (let i = 0; i < headingMatches.length; i++) {
        const hm = headingMatches[i];
        const hText = stripTags(hm[1]).trim();
        const start = hm.index + hm[0].length;
        const end = i + 1 < headingMatches.length ? headingMatches[i + 1].index : pageHtml.length;
        sections.push([hText, pageHtml.slice(start, end)]);
      }
      if (!sections.length) sections.push(["", pageHtml]);

      const tasks = [];
      for (const [hText, chunk] of sections) {
        let qualityStr = "";
        for (const q of ["2160p", "1080p", "720p", "480p"]) {
          if (hText.toLowerCase().includes(q)) {
            qualityStr = q;
            break;
          }
        }
        for (const lm of chunk.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
          const targetUrl = unescapeHtml(lm[1].trim());
          const cleanText = stripTags(lm[2]).trim();
          const low = targetUrl.toLowerCase();
          if (["/movies-by-quality/", "/movies-by-size/", "/category/", "/how-to-download/", "/join/", "1xbetflix", "t.me", "telegram"].some((b) => low.includes(b))) {
            continue;
          }
          let itemQ = qualityStr;
          if (!itemQ) {
            for (const q of ["2160p", "1080p", "720p", "480p"]) {
              if (cleanText.toLowerCase().includes(q) || low.includes(q)) {
                itemQ = q;
                break;
              }
            }
          }
          const qLabel = itemQ || "720p";
          if (low.includes("linksmod.") && low.includes("/view/")) {
            tasks.push({ kind: "locker", url: targetUrl, qLabel });
          } else if (["fastdlserver", "gdflix", "gdlink"].some((k) => low.includes(k))) {
            tasks.push({ kind: "gdflix", url: targetUrl, qLabel });
          } else if ((low.includes("fxlinks.") || low.includes("/elinks/")) && targetEpisode !== null) {
            tasks.push({ kind: "fxlinks", url: targetUrl, qLabel });
          } else if (low.includes("hubcloud.")) {
            tasks.push({ kind: "hubcloud", url: targetUrl, qLabel });
          }
        }
      }

      const results = await Promise.all(
        tasks.slice(0, 10).map(async ({ kind, url: tUrl, qLabel }) => {
          const res = [];
          try {
            if (kind === "locker") {
              const lHtml = await httpGetText(tUrl, { Referer: href }, 6000);
              const subLinks = new Set();
              for (const m of lHtml.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']+)["']/gi)) subLinks.add(m[1]);
              for (const m of lHtml.matchAll(/https?:\/\/(?:www\.)?(?:mixdrop|pixeldrain|streamtape|filelions|vidhide|gofile|fastdlserver|gdflix)[^\s"'<>]+/gi)) subLinks.add(m[0]);
              for (const subH of subLinks) {
                for (const s of await extractVideoStreams(unescapeHtml(subH), tUrl)) {
                  res.push(Object.assign({}, s, { name: `Bollyflix ${qLabel} (${s.name})`.trim(), quality: qLabel }));
                }
              }
            } else if (kind === "gdflix") {
              for (const s of await extractGdflixSources(tUrl, href)) {
                res.push(Object.assign({}, s, { name: `Bollyflix ${qLabel} (${s.name})`.trim(), quality: qLabel }));
              }
            } else if (kind === "hubcloud") {
              for (const s of await extractHubcloudSources(tUrl, href)) {
                res.push(Object.assign({}, s, { name: `Bollyflix ${qLabel} (${s.name})`.trim(), quality: qLabel }));
              }
            } else if (kind === "fxlinks" && targetEpisode !== null) {
              const lHtml = await httpGetText(tUrl, { Referer: href }, 6000);
              const arcEps = parseArchiveEpisodes(lHtml);
              const epUrls = arcEps[targetEpisode] || [];
              const epPfx = targetSeason && targetEpisode ? ` S${targetSeason}E${targetEpisode}` : "";
              for (const [epU] of epUrls) {
                let ext = await extractVideoStreams(epU, tUrl);
                if (!ext.length && ["fastdlserver", "gdflix", "gdlink"].some((k) => epU.toLowerCase().includes(k))) {
                  ext = await extractGdflixSources(epU, tUrl);
                }
                for (const s of ext) {
                  res.push(Object.assign({}, s, { name: `Bollyflix${epPfx} ${qLabel} (${s.name})`.trim(), quality: qLabel }));
                }
              }
            }
          } catch {}
          return res;
        })
      );

      const deduped = [];
      const seen = new Set();
      for (const s of results.flat()) {
        const u = String(s.url || "").trim();
        const key = `${u.split("?", 1)[0].replace(/\/+$/, "").toLowerCase()}|${s.quality}`;
        if (u && !seen.has(key)) {
          seen.add(key);
          deduped.push(s);
        }
      }
      return deduped;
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
