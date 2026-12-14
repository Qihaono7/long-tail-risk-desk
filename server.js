// Tail Risk Desk — Exit-First Trading (Superteam x CoinGecko Long Tail, Trading track).
// Zero-dependency dev proxy + tiny JSON store for paper trades.
// Serves public/ and keeps every API key server-side — the key is NEVER
// exposed to the browser. No key => public APIs (CoinGecko market data +
// GeckoTerminal pool data, CoinGecko's own DEX service). With
// COINGECKO_API_KEY set => pro API (incl. onchain endpoints).
// Run: cp .env.example .env  (fill in the key)  &&  node server.js
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Minimal .env loader (no dependency).
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const PORT = Number(process.env.PORT || 3000);
const KEY = (process.env.COINGECKO_API_KEY || '').trim();
const BASE = KEY
  ? 'https://pro-api.coingecko.com/api/v3'
  : 'https://api.coingecko.com/api/v3';
// Jupiter v6 quote-api is unreachable from this host; the current Swap API
// (lite-api) works and needs no key. Quotes only — never execution.
const JUPITER = 'https://lite-api.jup.ag/swap/v1';
const GT = 'https://api.geckoterminal.com/api/v2'; // CoinGecko's DEX data service
const RPC_PRIMARY = (process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com').trim();
const RPC_FALLBACK = 'https://solana-rpc.publicnode.com';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const TOKEN_PROGRAMS = [TOKEN_PROGRAM, TOKEN_2022_PROGRAM];
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const WSOL_MINT = 'So11111111111111111111111111111111111111112';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const DATA_DIR = path.join(__dirname, 'data');
const TRADES_FILE = path.join(DATA_DIR, 'paper-trades.json');

// ---- helpers ----
async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const r = await fetch(url, { ...opts, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* leave null */ }
  return { status: r.status, ok: r.ok, json: j, text };
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(obj));
}

async function rpcCall(method, params, timeoutMs = 20000) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  const urls = [RPC_PRIMARY, RPC_FALLBACK];
  let lastErr = null;
  for (const u of urls) {
    try {
      const r = await fetchJson(u, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
      }, timeoutMs);
      if (r.ok && r.json && !r.json.error && Object.hasOwn(r.json, 'result') && r.json.result !== null) return r.json.result;
      lastErr = new Error('Solana RPC unavailable');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Solana RPC unavailable');
}

function num(x) {
  if (x === null || x === undefined || (typeof x !== 'number' && typeof x !== 'string') || String(x).trim() === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}
const nonNeg = x => { const n = num(x); return n !== null && n >= 0 ? n : null; };

// Normalize a GeckoTerminal / CoinGecko-onchain pool record to one shape.
function normPool(p) {
  const a = p.attributes || {};
  const rel = p.relationships || {};
  return {
    address: a.address || null,
    name: a.name || null,
    dex: (rel.dex && rel.dex.data && rel.dex.data.id) || null,
    priceUsd: nonNeg(a.base_token_price_usd),
    fdvUsd: nonNeg(a.fdv_usd),
    marketCapUsd: nonNeg(a.market_cap_usd),
    liquidityUsd: nonNeg(a.reserve_in_usd),
    volume24hUsd: nonNeg(a.volume_usd && a.volume_usd.h24),
    chg24h: num(a.price_change_percentage && a.price_change_percentage.h24),
    createdAt: a.pool_created_at || null,
    baseToken: (rel.base_token && rel.base_token.data && rel.base_token.data.id) || null,
    quoteToken: (rel.quote_token && rel.quote_token.data && rel.quote_token.data.id) || null,
  };
}

// Pools for a mint: prefer pools where the mint is the BASE token (so the
// price and reserve describe the token itself). Quote-side pools (e.g. SOL as
// the quote asset in every pair) are a fallback and flagged as such.
function pickTop(pools, mint) {
  const base = pools.filter(p => p.baseToken && p.baseToken.split('_').pop() === mint);
  const list = base.length ? base : pools;
  list.sort((x, y) => y.liquidityUsd - x.liquidityUsd);
  const top = list[0] || null;
  if (top) top.tokenIsBase = base.length > 0;
  return { top, baseSide: base.length > 0, poolCount: pools.length };
}

async function getPools(mint) {
  const suffix = `/networks/solana/tokens/${mint}/pools`;
  const candidates = KEY
    ? [[`${BASE}/onchain${suffix}`, { 'x-cg-pro-api-key': KEY }, 'coingecko-pro'],
       [`${GT}${suffix}`, {}, 'geckoterminal-public']]
    : [[`${GT}${suffix}`, {}, 'geckoterminal-public']];
  for (const [url, headers, source] of candidates) {
    try {
      const r = await fetchJson(url, { headers: { accept: 'application/json', ...headers } }, 6000);
      if (!r.ok || !Array.isArray(r.json && r.json.data)) continue; // Pro 401/403/429/bad shape -> public fallback
      const list = r.json.data.map(normPool).filter(p =>
        Number.isFinite(p.liquidityUsd) && p.liquidityUsd > 0 &&
        [p.baseToken, p.quoteToken].some(t => t && t.split('_').pop() === mint));
      const { top, baseSide, poolCount } = pickTop(list, mint);
      return { source, pools: list, top, baseSide, poolCount };
    } catch { /* try public fallback */ }
  }
  throw new Error('Pool data unavailable; retry later');
}

async function getSolPrice() {
  const suffix = '/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true';
  const candidates = KEY
    ? [[BASE, { 'x-cg-pro-api-key': KEY }, 'coingecko-pro'],
       ['https://api.coingecko.com/api/v3', {}, 'coingecko-public']]
    : [[BASE, {}, 'coingecko-public']];
  for (const [base, headers, source] of candidates) {
    try {
      const r = await fetchJson(base + suffix, { headers: { accept: 'application/json', ...headers } }, 6000);
      const sol = r.json && r.json.solana;
      if (r.ok && num(sol && sol.usd) > 0) {
        return { solUsd: num(sol.usd), solChg: num(sol.usd_24h_change), solSource: source };
      }
    } catch { /* try public fallback */ }
  }
  return { solUsd: null, solChg: null, solSource: null };
}

function readTrades() {
  try {
    if (!fs.existsSync(TRADES_FILE)) return [];
    const j = JSON.parse(fs.readFileSync(TRADES_FILE, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch { return []; }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    // Health: key presence as booleans only — never echo the key.
    if (url.pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        keyConfigured: Boolean(KEY),
        base: KEY ? 'pro' : 'public',
        poolSource: KEY ? 'coingecko-pro' : 'geckoterminal-public',
        jupiter: 'lite-api (quotes only, no key)',
        solanaRpc: 'configured primary + public fallback',
      });
      return;
    }

    // No generic CoinGecko proxy: only the fixed endpoints below are exposed,
    // so the server-side key cannot be spent through arbitrary paths.

    // Jupiter quotes only (no execution): /api/jupiter/quote?inputMint&outputMint&amount
    if (url.pathname === '/api/jupiter/quote') {
      const p = url.searchParams, i = p.get('inputMint'), o = p.get('outputMint'), a = p.get('amount');
      const addr = x => typeof x === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
      if (!addr(i) || !addr(o) || i === o || !(i === USDC_MINT || o === USDC_MINT) ||
          !a || !/^\d{1,20}$/.test(a) || BigInt(a) <= 0n || BigInt(a) > 18446744073709551615n) {
        sendJson(res, 400, { ok: false, error: 'invalid quote parameters' });
        return;
      }
      const q = new URLSearchParams({ inputMint: i, outputMint: o, amount: a, slippageBps: '50', swapMode: 'ExactIn' });
      const r = await fetchJson(`${JUPITER}/quote?${q}`, {}, 15000);
      if (!r.ok || !r.json || typeof r.json !== 'object') {
        sendJson(res, r.status >= 400 && r.status < 600 ? r.status : 502,
          { ok: false, error: r.status === 429 ? 'Jupiter rate limited; retry later' : 'Jupiter quote unavailable' });
        return;
      }
      sendJson(res, 200, r.json);
      return;
    }

    // Mint verification via Solana RPC: /api/mint/<address>
    if (url.pathname.startsWith('/api/mint/')) {
      const mint = decodeURIComponent(url.pathname.replace('/api/mint/', ''));
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        sendJson(res, 400, { ok: false, error: 'not a base58 Solana address' });
        return;
      }
      const acc = await rpcCall('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }], 6000);
      if (!acc || !Object.hasOwn(acc, 'value')) throw new Error('Invalid RPC response');
      if (!acc.value) { sendJson(res, 200, { ok: true, exists: false }); return; }
      const v = acc.value, parsed = v.data && v.data.parsed, info = parsed && parsed.info;
      if (!TOKEN_PROGRAMS.includes(v.owner) || v.executable || !parsed || parsed.type !== 'mint' || !info) {
        sendJson(res, 200, { ok: true, exists: true, isMint: false, reason: 'Not a verified parsed mint' });
        return;
      }
      const valid = Number.isInteger(info.decimals) && info.decimals >= 0 && info.decimals <= 255 &&
        typeof info.isInitialized === 'boolean' &&
        typeof info.supply === 'string' && /^\d+$/.test(info.supply) &&
        ['mintAuthority', 'freezeAuthority'].every(k =>
          Object.hasOwn(info, k) && (info[k] === null || typeof info[k] === 'string'));
      if (!valid) {
        sendJson(res, 200, { ok: true, exists: true, isMint: false, reason: 'Invalid or incomplete parsed mint fields' });
        return;
      }
      const program = v.owner === TOKEN_2022_PROGRAM ? 'token-2022' : 'spl-token';
      const auth = k => ({ revoked: info[k] === null, address: info[k] });
      sendJson(res, 200, {
        ok: true, exists: true, isMint: true, mint, program, lamports: v.lamports,
        initialized: info.isInitialized, decimals: info.decimals, supplyRaw: info.supply,
        mintAuthority: auth('mintAuthority'), freezeAuthority: auth('freezeAuthority'),
        supply: { amount: info.supply, decimals: info.decimals, uiAmount: Number(info.supply) / 10 ** info.decimals },
      });
      return;
    }

    // Top pools for a mint: /api/pools?mint=...
    if (url.pathname === '/api/pools') {
      const mint = url.searchParams.get('mint') || '';
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        sendJson(res, 400, { ok: false, error: 'mint query param required' });
        return;
      }
      const { source, pools, top, baseSide, poolCount } = await getPools(mint);
      sendJson(res, 200, { ok: true, source, poolCount, baseSide, top: top || null, pools: pools.slice(0, 5) });
      return;
    }

    // Live strip: token price + SOL price, polled by the client every 20s.
    // 20s polling; no WebSocket implemented.
    if (url.pathname === '/api/live') {
      const mint = url.searchParams.get('mint') || '';
      let priceUsd = null, chg24h = null, poolSource = null;
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        try {
          const { source, top } = await getPools(mint);
          poolSource = source;
          if (top && top.tokenIsBase !== false) { priceUsd = top.priceUsd; chg24h = top.chg24h; }
        } catch { /* live price may lag; SOL price still returns */ }
      }
      const sol = await getSolPrice();
      sendJson(res, 200, { ok: true, priceUsd, chg24h, poolSource, ...sol, ts: new Date().toISOString() });
      return;
    }

    // Read-only wallet context: /api/wallet/<address> — token accounts, no signing.
    if (url.pathname.startsWith('/api/wallet/')) {
      const addr = decodeURIComponent(url.pathname.replace('/api/wallet/', ''));
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) {
        sendJson(res, 400, { ok: false, error: 'not a base58 Solana address' });
        return;
      }
      const accs = await Promise.all(TOKEN_PROGRAMS.map(p =>
        rpcCall('getTokenAccountsByOwner', [addr, { programId: p }, { encoding: 'jsonParsed' }]).catch(() => null)));
      const list = [];
      for (const acc of accs) {
        for (const a of (acc && acc.value || [])) {
          const info = a.account && a.account.data && a.account.data.parsed && a.account.data.parsed.info;
          if (!info || !info.tokenAmount) continue;
          list.push({
            mint: info.mint,
            amount: info.tokenAmount.amount,
            decimals: info.tokenAmount.decimals,
            uiAmount: info.tokenAmount.uiAmount,
          });
        }
      }
      const seen = new Set();
      const deduped = list.filter(a => {
        if (seen.has(a.mint) || Number(a.uiAmount) <= 0) return false;
        seen.add(a.mint); return true;
      });
      sendJson(res, 200, { ok: true, address: addr, count: deduped.length, accounts: deduped });
      return;
    }

    // Paper trades (decision log): GET list, POST create.
    if (url.pathname === '/api/paper-trades') {
      if (req.method === 'GET') {
        const trades = readTrades().slice().reverse().slice(0, 100);
        sendJson(res, 200, { ok: true, trades });
        return;
      }
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && origin !== 'http://127.0.0.1:' + PORT && origin !== 'http://localhost:' + PORT) {
          sendJson(res, 403, { ok: false, error: 'invalid origin' }); return;
        }
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
          sendJson(res, 415, { ok: false, error: 'JSON required' }); return;
        }
        const chunks = []; let bytes = 0;
        for await (const c of req) {
          bytes += c.length;
          if (bytes > 32768) { sendJson(res, 413, { ok: false, error: 'body too large' }); return; }
          chunks.push(c);
        }
        let t = null;
        try { t = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { sendJson(res, 400, { ok: false, error: 'invalid JSON' }); return; }
        const str = (x, n) => typeof x === 'string' && x.length <= n;
        const money = x => Number.isFinite(x) && x >= 0 && x <= 1e9;
        const optMoney = x => x === null || money(x);
        if (!t || typeof t !== 'object' || Array.isArray(t) ||
            !str(t.mint, 44) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t.mint) ||
            !['ACCEPT', 'RESIZE', 'REJECT'].includes(t.decision) ||
            !money(t.proposedUsd) || t.proposedUsd <= 0 || !money(t.budgetUsd) ||
            !optMoney(t.maxSafeUsd) || !optMoney(t.modeledLossUsd) ||
            (t.maxSafeUsd !== null && t.maxSafeUsd > t.proposedUsd) ||
            !(t.symbol === null || str(t.symbol, 128)) || !str(t.note, 512) ||
            !Array.isArray(t.checks) || t.checks.length > 10 ||
            !t.checks.every(c => c && str(c.id, 32) && ['pass', 'warn', 'fail'].includes(c.status) && str(c.detail, 512))) {
          sendJson(res, 400, { ok: false, error: 'invalid paper decision' }); return;
        }
        const trades = readTrades();
        const rec = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          ts: new Date().toISOString(),
          mint: t.mint, symbol: t.symbol, decision: t.decision,
          proposedUsd: t.proposedUsd, maxSafeUsd: t.maxSafeUsd,
          budgetUsd: t.budgetUsd, modeledLossUsd: t.modeledLossUsd,
          checks: t.checks.map(c => ({ id: c.id, status: c.status, detail: c.detail })),
          note: t.note, simulation: true, source: 'client-reported paper decision',
        };
        trades.push(rec);
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(TRADES_FILE + '.tmp', JSON.stringify(trades.slice(-1000), null, 2));
        fs.renameSync(TRADES_FILE + '.tmp', TRADES_FILE); // atomic replace
        sendJson(res, 200, { ok: true, trade: rec });
        return;
      }
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }

    // Static files from public/.
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const publicDir = path.join(__dirname, 'public');
    let filePath;
    try { filePath = path.resolve(publicDir, '.' + decodeURIComponent(file)); }
    catch { res.writeHead(400); res.end('bad request'); return; }
    if (filePath !== publicDir && !filePath.startsWith(publicDir + path.sep)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(filePath).pipe(res);
  } catch (e) {
    sendJson(res, 502, { ok: false, error: 'Upstream service unavailable; retry later' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Tail Risk Desk on http://127.0.0.1:${PORT} (CoinGecko: ${KEY ? 'pro (key set)' : 'public (no key — pools via GeckoTerminal public)'}; Jupiter: lite-api quotes only)`);
});
