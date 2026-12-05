const PROVIDER = {
  id: "hdhub4u",
  name: "HDhub4u",
  DEFAULT_BASE: "https://new12.hdhub4u.cl",

  SECTION_PATHS: {
    "latest-movies": "/",
    "bollywood": "/category/bollywood-movies/",
    "hollywood": "/category/hollywood-movies/",
    "hindi-dubbed": "/category/hindi-dubbed/",
    "south-hindi": "/category/south-hindi-movies/",
    "latest-series": "/category/category/web-series/",
  },

  catalogSections: [
    { id: "latest-movies", name: "Latest Movies", type: "movie" },
    { id: "bollywood", name: "Bollywood", type: "movie" },
    { id: "hollywood", name: "Hollywood", type: "movie" },
    { id: "hindi-dubbed", name: "Hindi Dubbed", type: "movie" },
    { id: "south-hindi", name: "South Hindi Dubbed", type: "movie" },
    { id: "latest-series", name: "Latest Series", type: "series" },
  ],

  async getBaseUrl() {
    return await getDynamicDomain("hdhub4u", this.DEFAULT_BASE);
  },

  parseBlocks(pageHtml, base, genre = null) {
    const items = [];
    const seen = new Set();
    const blocks = [];
    for (const pat of [
      /<div\b[^>]*class=["'][^"']*thumb[^"']*["'][^>]*>[\s\S]*?<\/div>\s*<\/div>/gi,
      /<figure\b[^>]*>[\s\S]*?<\/figure>/gi,
      /<article\b[^>]*>[\s\S]*?<\/article>/gi,
      /<li\b[^>]*>[\s\S]*?<\/li>/gi,
      /<a\b[^>]*>[\s\S]*?<\/a\s*>/gi,
    ]) {
      for (const m of pageHtml.matchAll(pat)) blocks.push(m[0]);
    }

    for (const block of blocks) {
      const linkM = block.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/i);
      if (!linkM) continue;
      const href = urlJoin(`${base}/`, unescapeHtml(linkM[1]).trim());
      if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;

      const imgM = block.match(/<(?:img|source)\b[^>]*>/i);
      const imgTag = imgM ? imgM[0] : "";
      let poster = null;
      for (const attr of ["data-src", "data-lazy-src", "data-original", "src"]) {
        const pm = imgTag.match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, "i"));
        if (pm) {
          poster = unescapeHtml(pm[1]).trim();
          break;
        }
      }

      const cands = [];
      const hM = block.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
      if (hM) cands.push(hM[1]);
      const tM = block.match(/<a\b[^>]*title\s*=\s*["']([^"']+)["']/i);
      if (tM) cands.push(tM[1]);
      const altM = imgTag.match(/\balt\s*=\s*["']([^"']+)["']/i);
      if (altM) cands.push(altM[1]);
      const txtM = block.match(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/i);
      if (txtM) cands.push(txtM[1]);

      let title = "";
      for (const c of cands) {
        const s = unescapeHtml(stripTags(c.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")))
          .replace(/\s+/g, " ")
          .replace(/^[ .-|\t\r\n]+|[ .-|\t\r\n]+$/g, "");
        if (s && !["home", "latest releases", "latest movies", "latest series", "search"].includes(s.toLowerCase())) {
          title = s;
          break;
        }
      }
      if (!title) continue;
      const yM = title.match(/\b((?:18|19|20)\d{2})\b/);
      const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
      if (!poster && !yM && !isSeries) continue;
      seen.add(href);
      items.push({
        provider_id: this.id,
        data: `hdhub4u:${href}`,
        name: title,
        type: isSeries ? "series" : "movie",
        poster_url: poster ? urlJoin(`${base}/`, poster) : null,
        background_url: poster ? urlJoin(`${base}/`, poster) : null,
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
      path = `/category/${cleanG.toLowerCase().replace(/ /g, "-")}-movies/`;
    } else {
      path = this.SECTION_PATHS[cid] || (mediaType === "movie" ? "/" : "/category/category/web-series/");
    }

    const pageUrl = p <= 1 ? `${base}${path}` : `${base}${path.replace(/\/+$/, "")}/page/${p}/`;
    try {
      const html = await httpGetText(pageUrl, null, 8000);
      let items = this.parseBlocks(html, base, cleanG);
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
      const encoded = encodeURIComponent(cleanQ);
      const apiUrl =
        `https://search.pingora.fyi/collections/post/documents/search?q=${encoded}` +
        `&query_by=post_title,category,stars,director,imdb_id&query_by_weights=4,2,2,2,4` +
        `&sort_by=sort_by_date:desc&limit=15&highlight_fields=none&use_cache=true&page=1`;
      const data = JSON.parse(
        await httpGetText(apiUrl, { Referer: `${base}/search.html?q=${encoded}`, Origin: base }, 8000)
      );
      for (const hit of data.hits || []) {
        const doc = hit.document || {};
        const pTitle = doc.post_title || "";
        let permalink = doc.permalink || "";
        if (!permalink && doc.slug) permalink = `${base}/${doc.slug.replace(/^\/+/, "")}`;
        else if (permalink.startsWith("/")) permalink = `${base}${permalink}`;
        else if (!permalink.startsWith("http")) permalink = `${base}/${permalink.replace(/^\/+/, "")}`;
        if (!permalink.startsWith(base)) {
          try {
            permalink = `${base}${new URL(permalink).pathname}`;
          } catch {}
        }
        const yM = pTitle.match(/\b((?:18|19|20)\d{2})\b/);
        const isSeries = /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(pTitle);
        items.push({
          provider_id: this.id,
          data: `hdhub4u:${permalink}`,
          name: pTitle,
          imdb_code: doc.imdb_id,
          type: isSeries ? "series" : "movie",
          poster_url: doc.post_thumbnail,
          background_url: doc.post_thumbnail,
          year: yM ? Number(yM[1]) : null,
        });
      }
    } catch {}

    if (!items.length) {
      try {
        const html = await httpGetText(`${base}/?s=${encodeURIComponent(cleanQ)}`, null, 8000);
        return this.parseBlocks(html, base);
      } catch {}
    }
    return items;
  },

  async load(dataStr) {
    const href = String(dataStr).split("hdhub4u:").pop().trim();
    const base = await this.getBaseUrl();
    let title = "HDhub4u Video";
    let poster = null;
    const episodes = [];
    let imdbId;
    try {
      const html = await httpGetText(href, null, 8000);
      const tM = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      if (tM) title = unescapeHtml(stripTags(tM[1])).trim();
      const imgM = html.match(/<img[^>]+src=["']([^"']+)["'][^>]*class=["'][^"']*wp-post-image/i);
      if (imgM) poster = urlJoin(`${base}/`, unescapeHtml(imgM[1]));
      const imdbM = html.match(/imdb\.com\/title\/(tt\d{7,9})/i);
      if (imdbM) imdbId = imdbM[1];

      const pageSeasonM = title.match(/\bseason\s*(\d{1,2})\b|\bS(\d{1,2})\b/i);
      const pageSeason = pageSeasonM ? Number(pageSeasonM[1] || pageSeasonM[2]) : null;
      const seenEps = new Set();

      for (const anchor of html.matchAll(/<a\b([^>]*)href\s*=\s*["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
        const attrs = `${anchor[1]} ${anchor[3]}`;
        let epName = unescapeHtml(stripTags(anchor[4])).replace(/\s+/g, " ").trim();
        const titleAttr = attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i);
        if (titleAttr) epName = unescapeHtml(titleAttr[1]).trim() || epName;

        let sNum, eNum;
        const epM = epName.match(/\bS(\d{1,2})\s*[-_. ]*E(\d{1,2})\b|\b(\d{1,2})x(\d{1,2})\b/i);
        if (epM && epM[1] != null) {
          sNum = Number(epM[1]);
          eNum = Number(epM[2]);
        } else if (epM && epM[3] != null) {
          sNum = Number(epM[3]);
          eNum = Number(epM[4]);
        } else {
          const longEp = epName.match(/\bSeason\s*(\d{1,2}).*?Episode\s*(\d{1,2})\b/i);
          const shortEp = epName.match(/\bEpisode\s*(\d{1,2})\b/i);
          if (longEp) {
            sNum = Number(longEp[1]);
            eNum = Number(longEp[2]);
          } else if (shortEp && pageSeason !== null) {
            sNum = pageSeason;
            eNum = Number(shortEp[1]);
          } else {
            continue;
          }
        }
        const epHref = urlJoin(href, unescapeHtml(anchor[2]).trim());
        try {
          if (new URL(epHref).host.toLowerCase() !== new URL(base).host.toLowerCase()) continue;
        } catch {
          continue;
        }
        const key = `${sNum}:${eNum}:${epHref}`;
        if (seenEps.has(key)) continue;
        seenEps.add(key);
        episodes.push({
          name: epName || `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`,
          season: sNum,
          episode: eNum,
          data: `hdhub4u:${epHref}`,
          poster_url: poster,
        });
      }
      if (!episodes.length) {
        const de = title.match(/\bS(\d{1,2})\s*[-_. ]*E(\d{1,2})\b|\b(\d{1,2})x(\d{1,2})\b/i);
        if (de) {
          episodes.push({
            name: title,
            season: Number(de[1] || de[3]),
            episode: Number(de[2] || de[4]),
            data: dataStr,
            poster_url: poster,
          });
        }
      }
    } catch {}

    const isSeries = episodes.length > 0 || /\bseason\b|\bseries\b|\bS\d{1,2}(?:E\d{1,2})?\b/i.test(title);
    return {
      provider_id: this.id,
      data: dataStr,
      name: title,
      imdb_id: imdbId,
      type: isSeries ? "series" : "movie",
      poster_url: poster,
      background_url: poster,
      episodes,
    };
  },

  async loadLinks(dataStr) {
    const href = String(dataStr).split("hdhub4u:").pop().trim();
    const base = (await this.getBaseUrl()).replace(/\/+$/, "");
    const sources = [];
    try {
      const html = await httpGetText(href, { Referer: `${base}/`, "Accept-Language": "en-US,en;q=0.9" }, 12000);
      const links = Array.from(html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi), (m) => [m[1], m[2]]);
      const knownRe =
        /https?:\/\/[^\s"'<>]+(?:hubcdn|hubdrive|hubcloud|playdrive|nexdrive|fastdl|vcloud|gdflix|hblinks)[^\s"'<>]*|https?:\/\/[^\s"'<>]*?(?:greenmotors|greenmountmotors|hblinks|hubcloud|hubdrive)[^\s"'<>]*/gi;
      for (const m of html.matchAll(knownRe)) links.push([m[0], ""]);

      const seenLinks = new Set();
      const seenSources = new Set();
      const tasks = [];

      for (const [rawUrl, rawText] of links) {
        const targetUrl = urlJoin(href, unescapeHtml(String(rawUrl || "")).trim());
        if (!/^https?:\/\//i.test(targetUrl) || seenLinks.has(targetUrl)) continue;
        seenLinks.add(targetUrl);
        const low = targetUrl.toLowerCase();
        const cleanText = unescapeHtml(stripTags(rawText)).trim();

        let qualityStr = "";
        for (const q of ["2160p", "4k", "1080p", "720p", "480p"]) {
          if (cleanText.toLowerCase().includes(q) || low.includes(q)) {
            qualityStr = q.toUpperCase();
            break;
          }
        }
        const qVal = qualityStr || "720p";

        if ([".m3u8", ".mp4", ".mpd", ".mkv"].some((ext) => low.endsWith(ext) || low.includes(`${ext}?`))) {
          if (!seenSources.has(targetUrl)) {
            seenSources.add(targetUrl);
            sources.push({
              name: `HDhub4u ${qualityStr || cleanText || "Direct"}`,
              url: targetUrl,
              quality: qVal,
              headers: { "User-Agent": DEFAULT_USER_AGENT, Referer: href },
              is_hls: low.includes(".m3u8"),
            });
          }
          continue;
        }

        if (
          [
            "greenmotors.", "greenmountmotors.", "hblinks.", "hubdrive.", "hubcloud.",
            "hubcdn.", "nexdrive.", "fastdl.", "vcloud.", "playdrive.", "gdflix.",
            "pixeldrain.", "streamtape.", "dood.", "doodstream.", "streamwish.",
            "vidhide.", "filemoon.", "fastream.", "gofile.",
          ].some((h) => low.includes(h)) ||
          (low.includes("?id=") && !low.includes("hdhub"))
        ) {
          tasks.push([targetUrl, qualityStr, qVal]);
        }
      }

      const workerResults = await Promise.all(
        tasks.slice(0, 12).map(async ([tUrl, qStr, qVal]) => {
          const lUrl = tUrl.toLowerCase();
          let extracted = [];
          try {
            if (lUrl.includes("greenmotors.") || lUrl.includes("greenmountmotors.") || (lUrl.includes("?id=") && !lUrl.includes("hdhub"))) {
              const dest = await resolveHdhub4uShortLink(tUrl);
              if (dest) {
                const dLow = dest.toLowerCase();
                if (dLow.includes("hblinks.")) extracted = await extractHblinksSources(dest, tUrl);
                else if (["hubcloud.", "hubdrive.", "nexdrive."].some((h) => dLow.includes(h))) extracted = await extractHubcloudSources(dest, tUrl);
                else if ([".m3u8", ".mp4", ".mpd", ".mkv"].some((e) => dLow.endsWith(e) || dLow.includes(`${e}?`))) {
                  extracted = [{ name: "Direct Stream", url: dest, headers: { Referer: tUrl } }];
                } else {
                  extracted = await extractVideoStreams(dest, tUrl);
                }
              }
            } else if (lUrl.includes("hblinks.")) {
              extracted = await extractHblinksSources(tUrl, href);
            } else if (lUrl.includes("hubcdn.")) {
              const direct = await extractHubcdnDirect(tUrl, href);
              if (direct) extracted = [{ name: "HubCDN Direct", url: direct, headers: { Referer: tUrl } }];
            } else if (["hubdrive.", "hubcloud.", "nexdrive.", "fastdl.", "vcloud."].some((h) => lUrl.includes(h))) {
              extracted = await extractHubcloudSources(tUrl, href);
            } else if (lUrl.includes("playdrive.") || lUrl.includes("gdflix.")) {
              const resolved = await resolveShortLink(tUrl, 8000);
              const rLow = (resolved || "").toLowerCase();
              if (resolved && resolved !== tUrl) {
                if (rLow.includes("hubcdn.")) {
                  const d = await extractHubcdnDirect(resolved, tUrl);
                  if (d) extracted = [{ name: "HubCDN Direct", url: d, headers: { Referer: resolved } }];
                } else if (["hubdrive.", "hubcloud.", "nexdrive.", "fastdl.", "vcloud."].some((h) => rLow.includes(h))) {
                  extracted = await extractHubcloudSources(resolved, tUrl);
                } else if ([".m3u8", ".mp4", ".mpd", ".mkv"].some((e) => rLow.endsWith(e) || rLow.includes(`${e}?`))) {
                  extracted = [{ name: "PlayDrive Direct", url: resolved, headers: { Referer: tUrl } }];
                } else {
                  extracted = await extractVideoStreams(resolved, tUrl);
                }
              }
            } else {
              extracted = await extractVideoStreams(tUrl, href);
            }
          } catch {}
          return [qStr, qVal, extracted || []];
        })
      );

      for (const [qStr, qVal, extracted] of workerResults) {
        for (const entry of extracted) {
          const sUrl = String(entry.url || "").trim();
          if (!sUrl || seenSources.has(sUrl)) continue;
          seenSources.add(sUrl);
          sources.push({
            name: `HDhub4u ${qStr} (${entry.name || "Direct"})`.trim(),
            url: sUrl,
            quality: qVal,
            headers: entry.headers || { "User-Agent": DEFAULT_USER_AGENT, Referer: href },
            is_hls: sUrl.toLowerCase().includes(".m3u8"),
          });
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
