// Play-test results on Vercel: /api/results?key=RESULTS_KEY
// Add &csv=players or &csv=feedback to download a spreadsheet.
// The key keeps testers' names private; it is set as the RESULTS_KEY
// environment variable in the Vercel project.
const crypto = require('crypto');
const { hasStore, readAll } = require('./_store');

const LEVELS = 3;

// Times are shown in India time (UTC+5:30).
const ist = (iso) => (iso ? new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ') : '');

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function playersSummary(events) {
  const players = new Map();
  for (const e of events) {
    const pid = e.player || '?';
    if (!players.has(pid)) {
      players.set(pid, { name: '', first: e.received || '', runs: 0, furthest: 0, cleared: new Set(),
        stars: {}, best: 0, wins: 0, caught: 0, lantern: 0, device: '', eruns: 0, edepth: 0, epred: 0 });
    }
    const p = players.get(pid);
    p.name = e.name || p.name;
    const d = e.device || {};
    if (d.w) p.device = `${d.mobile ? 'Phone' : 'Computer'} ${d.w}x${d.h}`;
    const lvl = e.level || 0;
    switch (e.type) {
      case 'run_start': p.runs += 1; break;
      case 'level_start': p.furthest = Math.max(p.furthest, lvl); break;
      case 'caught': p.caught += 1; break;
      case 'level_clear':
        p.cleared.add(lvl);
        p.stars[lvl] = Math.max(p.stars[lvl] || 0, e.stars || 0);
        p.best = Math.max(p.best, e.score || 0);
        p.lantern += e.lanternUses || 0;
        break;
      case 'e_run_start': p.eruns += 1; break;
      case 'e_level_clear': p.edepth = Math.max(p.edepth, lvl); p.epred = e.predicted || p.epred; break;
      case 'win': p.wins += 1; p.best = Math.max(p.best, e.score || 0); break;
      case 'game_over':
      case 'quit': p.best = Math.max(p.best, e.score || 0); break;
      default: break;
    }
  }
  return [...players.values()]
    .sort((a, b) => a.first.localeCompare(b.first))
    .map((p) => ({
      'Name': p.name || '(no name)',
      'Runs': p.runs,
      'Furthest level': p.furthest,
      'Levels cleared': p.cleared.size,
      'Best stars': Object.values(p.stars).reduce((a, b) => a + b, 0),
      'Best score': p.best,
      'Won': p.wins ? 'Yes' : 'No',
      'Times caught': p.caught,
      'Lantern blow-outs': p.lantern,
      'Endless runs': p.eruns,
      'Endless depth': p.edepth,
      'Guards predicted %': p.edepth ? p.epred : '',
    }));
}

function feedbackRows(feedback) {
  return feedback.map((f) => {
    const a = f.answers || {};
    return {
      'Name': f.name || '(no name)',
      'Fun (1-5)': a.fun || '',
      'Rules clear': a.rules || '',
      'Guards felt': a.guards || '',
      'What to change': a.change || '',
      'Reached level': a.reachedLevel || '',
      'Score': a.score ?? '',
    };
  });
}

function toCsv(rows) {
  if (!rows.length) return '';
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = Object.keys(rows[0]);
  return [head.map(cell).join(','), ...rows.map((r) => head.map((k) => cell(r[k])).join(','))].join('\n') + '\n';
}

// Drop columns that are empty or all zeros (or all "No"), so the table stays easy to read.
function pruneEmpty(rows) {
  if (!rows.length) return rows;
  const dead = (v) => v === '' || v === null || v === undefined || v === 0 || v === '0' || v === 'No';
  const keep = Object.keys(rows[0]).filter((k) => k === 'Name' || rows.some((r) => !dead(r[k])));
  return rows.map((r) => Object.fromEntries(keep.map((k) => [k, r[k]])));
}

// Columns kept in the CSV download but not shown on the page, to keep it easy to read.
const HIDDEN = ['Lantern blow-outs', 'Endless runs', 'Endless depth', 'Guards predicted %'];
function hideDevColumns(row) {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !HIDDEN.includes(k)));
}

function table(rows, empty) {
  if (!rows.length) return `<p class="empty">${esc(empty)}</p>`;
  const head = Object.keys(rows[0]).map((k) => `<th>${esc(k)}</th>`).join('');
  const body = rows.map((r) => '<tr>' + Object.values(r).map((v) => `<td>${esc(v === 0 || v === '0' ? '' : v)}</td>`).join('') + '</tr>').join('');
  return `<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function page(players, fb, key) {
  const funs = fb.map((r) => Number(r['Fun (1-5)'])).filter((n) => n >= 1);
  const avgFun = funs.length ? (funs.reduce((a, b) => a + b, 0) / funs.length).toFixed(1) : '–';
  const wins = players.filter((p) => p.Won === 'Yes').length;
  const clear = fb.filter((r) => r['Rules clear'] === 'Yes').length;
  const count = (v) => fb.filter((r) => r['Guards felt'] === v).length;
  const guards = ['Too easy', 'Just right', 'Too hard'].map((v) => `${v}: ${count(v)}`).join(' · ');
  const k = encodeURIComponent(key);
  const note = hasStore() ? '' : '<p class="warn">No storage is connected yet, so nothing is being saved. Connect a Blob store in the Vercel project’s Storage tab, then redeploy.</p>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="20">
<title>Lantern Maze · Play-test results</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #07090E; color: #EEF2FA; font: 15px/1.5 "IBM Plex Sans", system-ui, sans-serif; }
  main { max-width: 1100px; margin: 0 auto; padding: 32px 20px 48px; }
  h1 { font-size: 28px; margin: 0 0 4px; }
  h2 { font-size: 19px; margin: 36px 0 12px; }
  .sub { color: #A7B2C7; margin: 0; }
  .warn { color: #FF9AA5; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-top: 24px; }
  .stat { background: #0C1120; border: 1px solid #22304A; border-radius: 14px; padding: 14px 16px; }
  .stat b { display: block; font-size: 28px; color: #FFC857; font-variant-numeric: tabular-nums; }
  .stat span { color: #A7B2C7; font-size: 14px; }
  .scroll { overflow-x: auto; border: 1px solid #22304A; border-radius: 14px; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #172036; vertical-align: top; }
  th { background: #0C1120; color: #A7B2C7; font-weight: 600; white-space: nowrap; }
  td { font-variant-numeric: tabular-nums; }
  tr:last-child td { border-bottom: 0; }
  a { color: #FFC857; }
  .empty, .links { color: #A7B2C7; }
  .links { margin-top: 10px; }
</style></head><body><main>
<h1>Lantern Maze · Play-test results</h1>
<p class="sub">First-cut user testing. Logged automatically by the game. Updated ${esc(ist(new Date().toISOString()))} IST.</p>
${note}
<div class="stats">
  <div class="stat"><b>${players.length}</b><span>Testers</span></div>
  <div class="stat"><b>${fb.length}</b><span>Feedback forms</span></div>
  <div class="stat"><b>${avgFun}</b><span>Average fun (out of 5)</span></div>
  <div class="stat"><b>${clear}/${fb.length}</b><span>Said the rules were clear</span></div>
</div>
<p class="links">Guards felt: ${esc(guards)}</p>
<h2>Testers</h2>
${table(pruneEmpty(players.map(hideDevColumns)), 'No one has played yet.')}
<p class="links"><a href="?key=${k}&csv=players">Download players.csv</a></p>
<h2>Feedback</h2>
${table(pruneEmpty(fb), 'No feedback yet.')}
<p class="links"><a href="?key=${k}&csv=feedback">Download feedback.csv</a></p>
</main></body></html>`;
}

function keyOk(given) {
  const want = process.env.RESULTS_KEY || '';
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const key = req.query.key;
  if (!keyOk(key)) return res.status(404).send('Not found');

  const [events, feedback] = await Promise.all([readAll('event'), readAll('feedback')]);
  const fb = feedbackRows(feedback);
  // Put each tester's latest feedback next to their play data, in one table.
  const latest = new Map();
  for (const f of fb) latest.set(f.Name, f);
  const players = playersSummary(events).map((p) => {
    const f = latest.get(p.Name) || {};
    return {
      ...p,
      'Fun (1-5)': f['Fun (1-5)'] || '',
      'Rules clear': f['Rules clear'] || '',
      'Guards felt': f['Guards felt'] || '',
      'Feedback written': f['What to change'] || '',
    };
  });

  if (req.query.csv === 'players' || req.query.csv === 'feedback') {
    const name = req.query.csv;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.status(200).send(toCsv(name === 'players' ? players : fb));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(page(players, fb, key));
};
