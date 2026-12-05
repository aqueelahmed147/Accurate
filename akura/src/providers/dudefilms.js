const PROVIDER = {
  id: "dudefilms",
  name: "DudeFilms",
  DEFAULT_BASE: "https://new1.dudefilms.church",

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", section: "Latest Movies", type: "movie" },
    { id: "latest-series", name: "Latest Series", section: "Latest Series", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("dudefilms", this.DEFAULT_BASE);
  },

  async getMainPage(page = 1) {
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const pageUrl = Number(page || 1) <= 1 ? `${base}/` : `${base}/page/${Number(page)}/`;
    try {
      const pageHtml = await httpGetText(pageUrl, null, 8000);
      const movies = [];
      const series = [];
      const seen = new Set();

      for (const m of pageHtml.matchAll(/<div\b[^>]*class=["'][^"']*simple-grid-grid-post[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/gi)) {
        const post = m[1];
        const linkM = post.match(/<a\b[^>]*href=["']([^"']+)["']/i);
        if (!linkM) continue;
        const href = urlJoin(`${base}/`, unescapeHtml(linkM[1]).trim());
        if (seen.has(href)) continue;

        const imgM = post.match(/<img\b[^>]*>/i);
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
        const tM = post.match(/<a\b[^>]*title=["']([^"']+)["']/i);
        const hM = post.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
        const altM = imgTag.match(/\balt=["']([^"']+)["']/i);
        if (tM) title = tM[1];
        else if (hM) title = stripTags(hM[1]);
        else if (altM) title = altM[1];

        title = unescapeHtml(title).replace(/^(?:permanent link to|download)\s+/i, "").replace(/\s+/g, " ").trim();
        if (!title) continue;
        seen.add(href);

        const yM = title.match(/\b((?:19|20)\d{2})\b/);
        const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
        const item = {
          provider_id: this.id,
          data: `dudefilms:${href}`,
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
      const items = [];
      for (const m of html.matchAll(/<h[23][^>]*><a[^>]+href=["']([^"']+)["'][^>]*>([^<]+)<\/a>/g)) {
        const cleanTitle = stripTags(m[2]).trim();
        const ym = cleanTitle.match(/\((\d{4})\)/);
        items.push({
          provider_id: this.id,
          data: `dudefilms:${m[1]}`,
          name: cleanTitle,
          type: "movie",
          year: ym ? Number(ym[1]) : null,
        });
      }
      return items;
    } catch {
      return [];
    }
  },

  async load(dataStr) {
    let href = String(dataStr).split("dudefilms:").pop().trim();
    if (href.includes("#")) href = href.split("#", 1)[0].trim();
    let title = "DudeFilms Media";
    let poster = null;
    let html = "";
    try {
      html = await httpGetText(href, null, 8000);
      const tM = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      if (tM) title = stripTags(tM[1]).trim();
      const imgM =
        html.match(/<img\b[^>]*class=["'][^"']*wp-post-image[^"']*["'][^>]*>/i) ||
        html.match(/<img\b[^>]*>/i);
      if (imgM) {
        for (const attr of ["data-src", "data-lazy-src", "data-original", "src"]) {
          const pm = imgM[0].match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, "i"));
          if (pm && !pm[1].startsWith("data:")) {
            poster = unescapeHtml(pm[1]).trim();
            break;
          }
        }
      }
    } catch {}

    const isSeries = isCloudstreamSeries(title, href);
    const episodes = [];
    if (isSeries && html) {
      const sM = `${title} ${href}`.match(/\bseason\s*(\d{1,2})\b|\bS(\d{1,2})\b/i);
      const seasonNum = sM ? Number(sM[1] || sM[2]) : 1;
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*(?:dflinks|archives\/\d+)[^"']*)["']/g), (m) => m[1]);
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
            data: `dudefilms:${href}#s=${seasonNum}&e=${epNum}`,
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
                data: `dudefilms:${href}#s=${seasonNum}&e=${epNo}`,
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
    let href = String(dataStr).split("dudefilms:").pop().trim();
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
      const archLinks = Array.from(html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']*(?:dflinks|archives\/\d+)[^"']*)["']/g), (m) => m[1]);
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

      const uniqueTargets = [];
      const seenUrls = new Set();
      for (const [targetUrl] of targetLinks) {
        if (targetUrl && !seenUrls.has(targetUrl)) {
          if (["dflinks.", "hubcloud.", "hubdrive.", "gdflix.", "fastdl.", "pixeldrain."].some((k) => targetUrl.toLowerCase().includes(k))) {
            seenUrls.add(targetUrl);
            uniqueTargets.push(targetUrl);
            if (uniqueTargets.length >= 8) break;
          }
        }
      }

      const groups = await Promise.all(
        uniqueTargets.map(async (targetUrl) => {
          const out = [];
          try {
            const low = targetUrl.toLowerCase();
            if (low.includes("dflinks.")) {
              const subHtml = await httpGetText(targetUrl, null, 5000);
              for (const m of subHtml.matchAll(/<a[^>]+href=["']([^"']+)["']/g)) {
                const hcLink = m[1];
                if (hcLink.includes("hubcloud.") || hcLink.includes("hubdrive.")) {
                  out.push(...((await extractHubcloudSources(hcLink, targetUrl)) || []));
                } else {
                  out.push(...((await extractVideoStreams(hcLink, targetUrl)) || []));
                }
              }
            } else if (low.includes("hubcloud.") || low.includes("hubdrive.")) {
              out.push(...((await extractHubcloudSources(targetUrl, href)) || []));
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
