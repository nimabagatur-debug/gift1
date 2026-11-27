// Vercel serverless function: draws a random gift from a shared pool when someone claims.
// Database: Upstash Redis (Vercel Marketplace). It provides KV_REST_API_URL and KV_REST_API_TOKEN.
// Optional: set ADMIN_KEY in Vercel > Settings > Environment Variables to see who got what:
//   https://YOUR-SITE.vercel.app/api/claim?admin=YOUR_ADMIN_KEY
//   https://YOUR-SITE.vercel.app/api/claim?admin=YOUR_ADMIN_KEY&reset=yes   (starts over, use after testing)

const GIFTS = ["Cup of coffee","Cinema ticket","Chocolate","Book","Lucky red envelope (10,000₮)","Lunch coupon with Nyambaatar","Drink","Ice cream"];
// The pool: gift numbers (same order as GIFTS). 6 lunch coupons + 3 of every other gift = 27.
const POOL = [5,5,5,5,5,5, 0,0,0, 1,1,1, 2,2,2, 3,3,3, 4,4,4, 6,6,6, 7,7,7];
// Valid personal links (code: name). Must match PEOPLE in index.html.
const PEOPLE = {
  "55494": "Davaasuren",
  "uhxsy": "Tuvshinjargal",
  "3a5hn": "Ariunbold",
  "5wdjs": "Lkhagvasuren",
  "s8hr3": "Purevdavaa",
  "wrhfe": "Munkhbat",
  "d5k8u": "Narangerel",
  "8b65r": "Bat-Oyun",
  "2gpty": "Amartuvshin",
  "5ebaw": "Ariunsan",
  "umzgc": "Nasanbat",
  "2s6z9": "Tsolmonbayar",
  "8y8x8": "Munkhjargal",
  "4rfe3": "Bolorchimeg",
  "qdw2w": "Bat-Erdene",
  "m5e2t": "Davaakhuu",
  "zkztf": "Jaina",
  "v8s74": "Nemuun",
  "dj88q": "Shagai",
  "nwt2w": "Enkhzorig",
  "hucjh": "Nyamdorj",
  "gn9xg": "Ankhbayar",
  "3wuj8": "Buyanpurev",
  "g9ntt": "Jantsanzaimar",
  "cy7vg": "Otgonbat",
  "xr3ba": "Enerelt",
  "utvhe": "Ganbaatar"
};

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const K = { claims: "ny27:claims", pool: "ny27:pool", log: "ny27:log", init: "ny27:init" };
const crypto = require("crypto");

async function redis(cmd) {
  const r = await fetch(URL_, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

// Runs inside the database in one step, so two people can never get the same last gift.
const DRAW = `
if redis.call('EXISTS', KEYS[4]) == 0 then
  for g in string.gmatch(ARGV[4], '[^,]+') do redis.call('RPUSH', KEYS[2], g) end
  redis.call('SET', KEYS[4], '1')
end
local have = redis.call('HGET', KEYS[1], ARGV[1])
if have then return {have, 1} end
local n = redis.call('LLEN', KEYS[2])
if n == 0 then return {'-1', 0} end
local i = tonumber(ARGV[2]) % n
local gift = redis.call('LINDEX', KEYS[2], i)
redis.call('LSET', KEYS[2], i, '__taken__')
redis.call('LREM', KEYS[2], 1, '__taken__')
redis.call('HSET', KEYS[1], ARGV[1], gift)
redis.call('HSET', KEYS[3], ARGV[1], ARGV[3])
return {gift, 0}`;

const flat = x => Array.isArray(x) ? x : Object.entries(x || {}).flat();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!URL_ || !TOKEN) return res.status(500).json({ ok: false, error: "Database not connected" });
    const q = req.query || {};

    // ----- Organizer view -----
    if (q.admin !== undefined) {
      if (!process.env.ADMIN_KEY || q.admin !== process.env.ADMIN_KEY) return res.status(403).send("Forbidden");
      if (q.reset === "yes") { await redis(["DEL", K.claims, K.pool, K.log, K.init]); return res.send("Reset done. All gifts are back in the pool."); }
      const claims = flat(await redis(["HGETALL", K.claims]));
      const log = flat(await redis(["HGETALL", K.log]));
      const left = (await redis(["LRANGE", K.pool, 0, -1])) || [];
      const when = {}; for (let i = 0; i < log.length; i += 2) when[log[i]] = log[i + 1];
      let rows = "";
      for (let i = 0; i < claims.length; i += 2) rows += `<tr><td>${esc(PEOPLE[claims[i]] || claims[i])}</td><td>${esc(GIFTS[+claims[i + 1]] || "?")}</td><td>${esc(when[claims[i]] || "")}</td></tr>`;
      const claimedCodes = claims.filter((_, i) => i % 2 === 0);
      const notYet = Object.keys(PEOPLE).filter(c => !claimedCodes.includes(c)).map(c => esc(PEOPLE[c])).join(", ");
      const exists = await redis(["EXISTS", K.init]);
      const remaining = exists ? left : POOL.map(String);
      const count = {}; remaining.forEach(g => count[g] = (count[g] || 0) + 1);
      const leftRows = GIFTS.map((g, i) => `<tr><td>${esc(g)}</td><td>${count[i] || 0}</td></tr>`).join("");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gift claims</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:24px;color:#1a1a1a}table{border-collapse:collapse;margin:8px 0 24px}td,th{border:1px solid #ddd;padding:6px 10px;text-align:left}th{background:#f4f1ea}</style>
<h2>Claimed: ${claims.length / 2} of ${Object.keys(PEOPLE).length}</h2><table><tr><th>Name</th><th>Gift</th><th>Time</th></tr>${rows}</table>
<h2>Gifts left in the pool</h2><table><tr><th>Gift</th><th>Left</th></tr>${leftRows}</table>
<h2>Not claimed yet</h2><p>${notYet || "Everyone has claimed!"}</p>`);
    }

    // ----- Claim -----
    const code = String(q.code || "").trim().toLowerCase();
    if (!PEOPLE[code]) return res.status(400).json({ ok: false, error: "Unknown link" });
    const stamp = new Date().toLocaleString("en-GB", { timeZone: "Asia/Ulaanbaatar" });
    const [gift, already] = await redis(["EVAL", DRAW, "4", K.claims, K.pool, K.log, K.init,
      code, String(crypto.randomInt(0, 1e9)), stamp, POOL.join(",")]);
    if (gift === "-1") return res.status(409).json({ ok: false, error: "No gifts left" });
    return res.json({ ok: true, gift: Number(gift), already: already === 1 });
  } catch (e) {
    return res.status(500).json({ ok: false, error: "Server error" });
  }
};
