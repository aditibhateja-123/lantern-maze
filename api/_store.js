// Play-test storage for Vercel.
// Preferred: Vercel Blob (private store). Each record is its own small JSON file,
// so many players can save at once without overwriting each other.
// Vercel adds BLOB_READ_WRITE_TOKEN when a Blob store is connected to the project.
// Fallback: an Upstash Redis list (KV_REST_API_* or UPSTASH_REDIS_REST_*).
// With neither, records are dropped and the game still plays normally.
const crypto = require('crypto');

const BLOB = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const KEYS = { event: 'lanternmaze:events', feedback: 'lanternmaze:feedback' };
const FOLDERS = { event: 'events/', feedback: 'feedback/' };
const MAX_BODY = 10000;

const hasStore = () => BLOB || Boolean(URL_ && TOKEN);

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
  if (BLOB) {
    const { put } = require('@vercel/blob');
    // Time first, so names sort in the order records arrived.
    const name = `${FOLDERS[kind]}${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`;
    await put(name, JSON.stringify(record), {
      access: 'private',
      contentType: 'application/json',
      addRandomSuffix: false,
    });
    return true;
  }
  if (!hasStore()) return false;
  await redis(['RPUSH', KEYS[kind], JSON.stringify(record)]);
  return true;
}

async function readBlob(pathname) {
  const { get } = require('@vercel/blob');
  const r = await get(pathname, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  try { return JSON.parse(await new Response(r.stream).text()); } catch (e) { return null; }
}

async function readAll(kind) {
  if (BLOB) {
    const { list } = require('@vercel/blob');
    const names = [];
    let cursor;
    do {
      const page = await list({ prefix: FOLDERS[kind], cursor, limit: 1000 });
      page.blobs.forEach((b) => names.push(b.pathname));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    names.sort();
    const out = [];
    for (let i = 0; i < names.length; i += 20) { // read 20 at a time
      const batch = await Promise.all(names.slice(i, i + 20).map(readBlob));
      batch.forEach((r) => { if (r) out.push(r); });
    }
    return out;
  }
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
      console.error('save failed', e && e.message);
      return res.status(502).end();
    }
    return res.status(204).end();
  };
}

module.exports = { hasStore, readAll, saver };
