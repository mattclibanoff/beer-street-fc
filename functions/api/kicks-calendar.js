// /api/kicks-calendar — a live calendar feed of every NY Kicks game, built from the site's own data.
// Subscribe in Google Calendar (by URL) or Apple/Outlook (webcal://); it refreshes as fixtures and results change.
const esc = t => String(t ?? "").replace(/[\\,;]/g, c => "\\" + c).replace(/\n/g, "\\n");
const tmin = s => { const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(s || ""); if (!m) return null; let h = +m[1] % 12; if ((m[3] || "").toUpperCase() === "PM") h += 12; return h * 60 + +m[2]; };
const stamp = (d, mins) => `${d.replace(/-/g, "")}T${String(Math.floor(mins / 60)).padStart(2, "0")}${String(mins % 60).padStart(2, "0")}00`;

export async function onRequestGet({ request, env }) {
  const page = await (env.ASSETS ? env.ASSETS.fetch(new URL("/", request.url)) : fetch(new URL("/", request.url))).then(r => r.text());
  const line = page.split("\n").find(l => l.startsWith("const DATA = {"));
  if (!line) return new Response("Calendar unavailable", { status: 503 });
  const K = (JSON.parse(line.slice("const DATA = ".length, line.lastIndexOf(";"))).kicks) || {};
  // prefer the live fixtures straight from the league site, keeping the stored playoff placeholder until real playoff games appear
  try {
    const live = await fetch(new URL("/api/kicks-live", request.url)).then(r => r.json());
    if (live.ok && live.matches && live.matches.length) {
      const po = (K.matches || []).filter(m => m.stage && m.home === "TBD");
      K.matches = live.matches.concat(live.matches.some(m => m.stage) ? [] : po);
    }
  } catch (e) {}
  const name = K.name || "New York Kicks", now = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const ev = (K.matches || []).map(m => {
    const home = m.home === name, opp = home ? m.away : m.home, t = tmin(m.time);
    const played = m.hs != null && m.as != null, f = home ? m.hs : m.as, a = home ? m.as : m.hs;
    const title = m.stage ? `NY Kicks: ${m.label || m.stage}` : `NY Kicks ${home ? "vs" : "@"} ${opp}${played ? ` (${f > a ? "W" : f < a ? "L" : "D"} ${f}–${a})` : ""}`;
    const when = t == null ? [`DTSTART;VALUE=DATE:${m.date.replace(/-/g, "")}`] : [`DTSTART;TZID=America/New_York:${stamp(m.date, t)}`, `DTEND;TZID=America/New_York:${stamp(m.date, t + 50)}`];
    return ["BEGIN:VEVENT", `UID:kicks-${m.date}-${t ?? "tbc"}@beerstreetfc.com`, `DTSTAMP:${now}`, ...when, `SUMMARY:${esc(title)}`,
      `LOCATION:${esc((K.venue || "") + (m.field ? ` · ${m.field}` : ""))}`, `DESCRIPTION:${esc(`Beer Street FC practice squad · ${K.division || ""}\nbeerstreetfc.com/#about`)}`, "END:VEVENT"];
  }).flat();
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Beer Street FC//NY Kicks//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:NY Kicks (Beer Street FC practice squad)", "X-WR-TIMEZONE:America/New_York", "REFRESH-INTERVAL;VALUE=DURATION:PT12H", "X-PUBLISHED-TTL:PT12H",
    "BEGIN:VTIMEZONE", "TZID:America/New_York", "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD", "END:VTIMEZONE",
    ...ev, "END:VCALENDAR"].join("\r\n");
  return new Response(ics, { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'inline; filename="ny-kicks.ics"', "cache-control": "public, max-age=3600" } });
}
