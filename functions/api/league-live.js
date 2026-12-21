// Live standings and results for a whole NYC Footy league, read straight from LeagueApps.
// GET /api/league-live?program=5189138  →  {ok, divisions:[{division, rows}], games:[...], fetched}
// The site calls this on load so the tables and scores stay current between the daily updates.
// Cached for 30 minutes; if the league site can't be read it answers {ok:false}.

const ALLOWED = new Set(["5189138", "5195490"]);   // Beer Street's league and the NY Kicks' league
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
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; beerstreetfc.com)" }, cf: { cacheTtl: 600, cacheEverything: true } });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r.text();
}

function parseStandings(html) {
  html = html.replace(/\s+/g, " ");
  const out = [];
  for (const b of html.split(/<h4>\s*/i).slice(1)) {
    const division = decode(b.slice(0, b.indexOf("<")));
    const end = b.indexOf("</table>");
    const body = b.slice(b.indexOf("</thead>"), end < 0 ? undefined : end);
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
  return out;
}

function parseSchedule(html) {
  html = html.replace(/\s+/g, " ");
  const yearM = html.slice(Math.max(0, html.indexOf("Week "))).match(/\b(20\d\d)\b/);
  const startYear = yearM ? +yearM[1] : new Date().getFullYear();
  const firstMonth = (html.match(/class="date">\s*\w+,\s*(\w{3})/) || [])[1];
  const games = [];
  for (const g of html.split(/<li id="game-/).slice(1)) {
    const dm = g.match(/class="date">\s*\w+,\s*(\w{3})\s+(\d+)/);
    if (!dm) continue;
    const mon = MONTHS[dm[1]];
    const year = firstMonth && MONTHS[firstMonth] >= 7 && mon < 7 ? startYear + 1 : startYear;
    const time = decode((g.match(/class="time">([\s\S]*?)<\/span>/) || [, ""])[1]) || "TBC";
    const sides = [...g.matchAll(/<a href="\/leagues\/\d+\/teams\/\d+"[^>]*>([\s\S]*?)<\/a>[\s\S]*?\((A|H)\)[\s\S]*?<strong[^>]*class="score"[^>]*>\s*(\d*)\s*<\/strong>/g)];
    const away = sides.find((s) => s[2] === "A"), home = sides.find((s) => s[2] === "H");
    if (!away || !home) continue;
    const field = (g.match(/\(Field (\d+)/) || [])[1];
    const type = decode((g.match(/class="schedule-tag game-type">([\s\S]*?)<\/span>/) || [, ""])[1]);
    const game = {
      date: `${year}-${String(mon).padStart(2, "0")}-${String(+dm[2]).padStart(2, "0")}`,
      time, field: field ? `Field ${field}` : "",
      home: decode(home[1]), away: decode(away[1]),
      hs: home[3] === "" ? null : +home[3], as: away[3] === "" ? null : +away[3],
    };
    if (/playoff/i.test(type)) game.stage = "Playoffs";
    games.push(game);
  }
  return games.sort((a, b) => a.date.localeCompare(b.date));
}

export async function onRequestGet(context) {
  const program = new URL(context.request.url).searchParams.get("program") || "5189138";
  const json = (o, cc) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": cc } });
  if (!ALLOWED.has(program)) return json({ ok: false, error: "unknown league" }, "no-store");
  const cache = caches.default;
  const key = new Request(new URL(`/api/league-live?program=${program}&v=1`, context.request.url).toString());
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const [sHtml, gHtml] = await Promise.all([
      get(`https://nycfooty.leagueapps.com/leagues/${program}/standings`),
      get(`https://nycfooty.leagueapps.com/ajax/loadSchedule?origin=site&scope=program&publishedOnly=0&itemType=games_events&programId=${program}`),
    ]);
    const divisions = parseStandings(sHtml), games = parseSchedule(gHtml);
    if (!divisions.length || !games.length) throw new Error("could not read the league pages");
    const res = json({ ok: true, program, divisions, games, fetched: new Date().toISOString() }, `public, max-age=${TTL}`);
    context.waitUntil(cache.put(key, res.clone()));
    return res;
  } catch (e) {
    return json({ ok: false, error: String(e.message || e) }, "no-store");
  }
}
