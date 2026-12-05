const CNC_HEADERS_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.GatuNewTV v1.0";

let _cachedCookie = null;
let _cachedCookieTime = 0;
let _cachedApiBase = null;
let _cachedApiBaseTime = 0;
let _cachedUsertoken = null;
let _cachedUsertokenTime = 0;

async function getApiBase() {
  const now = Date.now();
  if (_cachedApiBase && now - _cachedApiBaseTime < 86400000) return _cachedApiBase;
  let base = "https://tv.imgcdn.kim";
  try {
    const res = JSON.parse(
      await httpGetText(
        "https://mobiledetects.com/checknewtv.php",
        {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.Gatu v1.0",
          Accept: "application/json, text/plain, */*",
        },
        4000
      )
    );
    if (res && res.token_hash) {
      const decoded = decodeBase64Str(res.token_hash).trim();
      if (decoded.startsWith("http")) base = decoded;
    }
  } catch {}
  _cachedApiBase = base;
  _cachedApiBaseTime = now;
  return base;
}

async function getCookie() {
  const now = Date.now();
  if (_cachedCookie && now - _cachedCookieTime < 86400000) return _cachedCookie;
  try {
    const uuid = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);
    const resp = await fetchRaw(
      "https://net52.cc/verify.php",
      {
        method: "POST",
        redirect: "manual",
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          Origin: "https://net22.cc",
          Referer: "https://net22.cc/verify2",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ "g-recaptcha-response": uuid }).toString(),
      },
      6000
    );
    const cookies =
      typeof resp.headers.getSetCookie === "function"
        ? resp.headers.getSetCookie()
        : resp.headers.get("set-cookie")
        ? [resp.headers.get("set-cookie")]
        : [];
    for (const c of cookies) {
      if (c.includes("t_hash_t=")) {
        const val = c.split("t_hash_t=")[1].split(";")[0];
        _cachedCookie = `t_hash_t=${val}`;
        _cachedCookieTime = now;
        return _cachedCookie;
      }
    }
  } catch {}
  return "";
}

async function getUsertoken() {
  const now = Date.now();
  if (_cachedUsertoken && now - _cachedUsertokenTime < 600000) return _cachedUsertoken;
  const apiBase = await getApiBase();
  try {
    const res = JSON.parse(
      await httpGetText(
        `${apiBase}/newtv/otp.php`,
        {
          Accept: "application/json, text/plain, */*",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Otp: "111111",
          Pragma: "no-cache",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.Gatu v1.0",
        },
        5000
      )
    );
    if (res && res.usertoken) {
      _cachedUsertoken = res.usertoken;
      _cachedUsertokenTime = now;
      return _cachedUsertoken;
    }
  } catch {}
  return "";
}

async function getCncHeaders(ott = "nf") {
  const cookie = await getCookie();
  return {
    "User-Agent": CNC_HEADERS_UA,
    Referer: "https://net52.cc/home",
    Cookie: cookie ? `${cookie}; hd=on; ott=${ott}` : `hd=on; ott=${ott}`,
    "X-Requested-With": "NetmirrorNewTV v1.0",
    Accept: "application/json, text/plain, */*",
    "Cache-Control": "no-cache, no-store, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    Ott: ott,
  };
}

async function getPlayerHeaders(ott = "nf") {
  const headers = await getCncHeaders(ott);
  headers.Referer = "https://net52.cc/";
  const token = await getUsertoken();
  if (token) headers.Usertoken = token;
  return headers;
}

async function fetchPlayerLink(apiBase, itemId, ott) {
  const pUrl = `${apiBase}/newtv/player.php?id=${itemId}`;
  let pData = JSON.parse(await httpGetText(pUrl, await getPlayerHeaders(ott), 5000));
  let vlink = pData && pData.video_link;
  if (vlink && (!vlink.includes("?in=") || vlink.includes("stop abusing"))) {
    _cachedUsertoken = null;
    pData = JSON.parse(await httpGetText(pUrl, await getPlayerHeaders(ott), 5000));
    vlink = pData && pData.video_link;
  }
  return vlink && vlink.startsWith("http") && vlink.includes("?in=") && !vlink.includes("stop abusing") ? vlink : null;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const normType = normalizeStreamMediaType(mediaType) || "movie";
  const { title: rawTitle } = await resolveTmdbMetadata(tmdbId, normType);
  const { title: cleanTitle } = cleanMediaTitle(rawTitle);
  const queryTitle = cleanTitle || rawTitle;
  if (!queryTitle) return [];

  const t = Math.floor(Date.now() / 1000);
  const apiBase = await getApiBase();
  const ottCandidates = [
    ["nf", "/mobile/search.php", "/mobile/post.php", "/mobile/episodes.php"],
    ["pv", "/mobile/pv/search.php", "/mobile/pv/post.php", "/mobile/pv/episodes.php"],
    ["hs", "/mobile/hs/search.php", "/mobile/hs/post.php", "/mobile/hs/episodes.php"],
  ];

  for (const [ott, sPath, postPath, epPath] of ottCandidates) {
    try {
      const res = JSON.parse(
        await httpGetText(`https://net52.cc${sPath}?s=${encodeURIComponent(queryTitle)}&t=${t}`, await getCncHeaders(ott), 5000)
      );
      if (!res || res.status === "n" || res.head === "Top Searches") continue;
      const results = res.searchResult || [];
      let targetId = null;
      for (const cand of results) {
        if (cand && cand.t && isStrictTitleMatch(queryTitle, cand.t)) {
          targetId = cand.id;
          break;
        }
      }
      if (!targetId) continue;

      if (normType === "movie") {
        const vlink = await fetchPlayerLink(apiBase, targetId, ott);
        if (vlink) {
          const hdrs = { "User-Agent": CNC_HEADERS_UA, Referer: "https://net52.cc/" };
          return [{
            name: `CNC Verse [${ott.toUpperCase()} 1080p HLS]`,
            title: `${queryTitle} · ${ott.toUpperCase()} Multi-Audio HLS`,
            url: vlink,
            quality: "1080p",
            headers: hdrs,
            behaviorHints: { proxyHeaders: { request: hdrs } },
          }];
        }
      } else {
        const pData = JSON.parse(
          await httpGetText(`https://net52.cc${postPath}?id=${targetId}&t=${t}`, await getCncHeaders(ott), 5000)
        );
        const targetS = season != null ? Number(season) : 1;
        const targetE = episode != null ? Number(episode) : 1;
        let targetEpId = null;

        for (const sObj of pData.season || []) {
          if (String(sObj.s) === String(targetS)) {
            const epData = JSON.parse(
              await httpGetText(`https://net52.cc${epPath}?s=${sObj.id}&t=${t}`, await getCncHeaders(ott), 5000)
            );
            for (const ep of epData.episodes || []) {
              if (String(ep.ep || "").replace("E", "") === String(targetE)) {
                targetEpId = ep.id;
                break;
              }
            }
            break;
          }
        }
        if (!targetEpId && Array.isArray(pData.episodes)) {
          for (const ep of pData.episodes) {
            if (ep && String(ep.ep || "").replace("E", "") === String(targetE)) {
              targetEpId = ep.id;
              break;
            }
          }
        }
        if (targetEpId) {
          const vlink = await fetchPlayerLink(apiBase, targetEpId, ott);
          if (vlink) {
            const tag = `S${String(targetS).padStart(2, "0")}E${String(targetE).padStart(2, "0")}`;
            const hdrs = { "User-Agent": CNC_HEADERS_UA, Referer: "https://net52.cc/" };
            return [{
              name: `CNC Verse [${ott.toUpperCase()} ${tag} HLS]`,
              title: `${queryTitle} ${tag} · ${ott.toUpperCase()} Multi-Audio HLS`,
              url: vlink,
              quality: "1080p",
              headers: hdrs,
              behaviorHints: { proxyHeaders: { request: hdrs } },
            }];
          }
        }
      }
    } catch {}
  }
  return [];
}

module.exports = { getStreams };
