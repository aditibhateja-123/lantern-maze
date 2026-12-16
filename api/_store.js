// Play-test storage for Vercel: a Redis list per kind, through Upstash's REST API.
// Vercel adds the URL and token when you connect an Upstash Redis database
// to the project (Storage tab). Without a database, records are dropped
// and the game still plays normally.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const KEYS = { event: 'lanternmaze:events', feedback: 'lanternmaze:feedback' };
const MAX_BODY = 10000;

const hasStore = () => Boolean(URL_ && TOKEN);

async function redis(command) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`Store error ${res.status}`);
  return (await res.json()).result;
}

async function append(kind, record) {
  if (!hasStore()) return false;
  await redis(['RPUSH', KEYS[kind], JSON.stringify(record)]);
  return true;
}

async function readAll(kind) {
  if (!hasStore()) return [];
  const rows = (await redis(['LRANGE', KEYS[kind], '0', '-1'])) || [];
  return rows.map((r) => { try { return JSON.parse(r); } catch (e) { return null; } }).filter(Boolean);
}

// Shared POST handler for /api/event and /api/feedback.
function saver(kind) {
  return async (req, res) => {
    if (req.method !== 'POST') return res.status(405).end();
    let record = req.body;
    if (typeof record === 'string') {
      try { record = JSON.parse(record); } catch (e) { record = null; }
    }
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        JSON.stringify(record).length > MAX_BODY) {
      return res.status(400).end();
    }
    record.received = new Date().toISOString();
    try {
      await append(kind, record);
    } catch (e) {
      return res.status(502).end();
    }
    return res.status(204).end();
  };
}

module.exports = { hasStore, readAll, saver };
