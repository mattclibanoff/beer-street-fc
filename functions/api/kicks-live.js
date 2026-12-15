// Live NY Kicks standings and fixtures, read straight from the league site (NYC Footy on LeagueApps).
// The About page widget calls this on load, so the Kicks table is always current without a manual update.
// Results are cached for 30 minutes. If the league site can't be read, it answers {ok:false} and the
// widget keeps showing the copy stored in the page.

const PROGRAM = "5195490";
const TEAM = "New York Kicks";
const STANDINGS = `https://nycfooty.leagueapps.com/leagues/${PROGRAM}/standings`;
const SCHEDULE = `https://nycfooty.leagueapps.com/ajax/loadSchedule?origin=site&scope=program&publishedOnly=0&itemType=games_events&programId=${PROGRAM}`;
const TTL = 1800;

const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

function decode(s) {
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&rsquo;|&#8217;/g, "’")
    .replace(/&lsquo;|&#8216;/g, "‘")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&trade;/g, "™")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/\s+/g, " ")
    .trim();
}

async function get(url) {
  const r = await fetch(url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; beerstreetfc.com)" },
    cf: { cacheTtl: 600, cacheEverything: true },
  });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r.text();
}

// The standings page has one table per division, each after an <h4>Division X</h4>.
// Returns every division: [{division, rows}], the Kicks' own division first.
function parseStandings(html) {
  html = html.replace(/\s+/g, " ");
  const out = [];
  for (const b of html.split(/<h4>\s*/i).slice(1)) {
    const division = decode(b.slice(0, b.indexOf("<")));
    const end = b.indexOf("</table>");
    const body = b.slice(b.indexOf("</thead>"), end < 0 ? undefined : end);   // the rows sit after an empty <tbody>
    const rows = [];
    for (const tr of body.split(/<tr[\s>]/i).slice(1)) {
      const a = tr.match(/<a[^>]*>([\s\S]*?)<\/a>/i);
      const nums = [...tr.matchAll(/<td[^>]*>\s*(-?[\d.]+)\s*<\/td>/gi)].map((m) => +m[1]);
      if (!a || nums.length < 8) continue;
      const [gp, w, l, t, ps, psa, , pf] = nums;
      rows.push({ team: decode(a[1]), gp, w, l, t, ps, psa, pts: Math.round(pf) });
    }
    if (rows.length) out.push({ division, rows });
  }
  out.sort((x, y) => (y.rows.some((r) => r.team === TEAM) ? 1 : 0) - (x.rows.some((r) => r.team === TEAM) ? 1 : 0));
  return out.length ? out : null;
}

// The schedule feed is HTML: one <li id="game-…"> per game, grouped under week headers that carry the year.
function parseSchedule(html) {
  html = html.replace(/\s+/g, " ");
  const yearM = html.slice(Math.max(0, html.indexOf("Week "))).match(/\b(20\d\d)\b/);
  const startYear = yearM ? +yearM[1] : new Date().getFullYear();
  const firstMonth = (html.match(/class="date">\s*\w+,\s*(\w{3})/) || [])[1];
  const games = [];
  for (const g of html.split(/<li id="game-/).slice(1)) {
    if (!g.includes(TEAM)) continue;
    const dm = g.match(/class="date">\s*\w+,\s*(\w{3})\s+(\d+)/);
    if (!dm) continue;
    const mon = MONTHS[dm[1]];
    // a winter season starts in one year and ends in the next
    const year = firstMonth && MONTHS[firstMonth] >= 7 && mon < 7 ? startYear + 1 : startYear;
    const time = decode((g.match(/class="time">([\s\S]*?)<\/span>/) || [, ""])[1]) || "TBC";
    const sides = [...g.matchAll(/<a href="\/leagues\/\d+\/teams\/\d+"[^>]*>([\s\S]*?)<\/a>[\s\S]*?\((A|H)\)[\s\S]*?<strong[^>]*class="score"[^>]*>\s*(\d*)\s*<\/strong>/g)];
    const away = sides.find((s) => s[2] === "A"), home = sides.find((s) => s[2] === "H");
    if (!away || !home) continue;
    const field = (g.match(/\(Field (\d+)/) || [])[1];
    const type = decode((g.match(/class="schedule-tag game-type">([\s\S]*?)<\/span>/) || [, ""])[1]);
    const game = {
      date: `${year}-${String(mon).padStart(2, "0")}-${String(+dm[2]).padStart(2, "0")}`,
      time,
      field: field ? `Field ${field}` : "",
      home: decode(home[1]),
      away: decode(away[1]),
      hs: home[3] === "" ? null : +home[3],
      as: away[3] === "" ? null : +away[3],
    };
    if (/playoff/i.test(type)) { game.stage = "Playoffs"; game.label = type; }
    games.push(game);
  }
  return games.sort((a, b) => a.date.localeCompare(b.date));
}

export async function onRequestGet(context) {
  const cache = caches.default;
  const key = new Request(new URL("/api/kicks-live?v=2", context.request.url).toString());
  const hit = await cache.match(key);
  if (hit) return hit;
  let body;
  try {
    const [sHtml, gHtml] = await Promise.all([get(STANDINGS), get(SCHEDULE)]);
    const divs = parseStandings(sHtml), matches = parseSchedule(gHtml);
    if (!divs || !matches.length) throw new Error("could not read the league pages");
    body = { ok: true, division: divs[0].division, standings: divs[0].rows, divisions: divs, matches, fetched: new Date().toISOString() };
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String(e.message || e) }), {
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  const res = new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${TTL}` },
  });
  context.waitUntil(cache.put(key, res.clone()));
  return res;
}
