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

// ---- base58 (Node has no built-in base58) ----
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function toBase58(buf) {
  let zeros = 0;
  while (zeros < buf.length && buf[zeros] === 0) zeros++;
  const digits = [0];
  for (let i = zeros; i < buf.length; i++) {
    let carry = buf[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  return '1'.repeat(zeros) + digits.reverse().map(d => B58[d]).join('');
}

// ---- helpers ----
async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* leave null */ }
  return { status: r.status, ok: r.ok, json: j, text };
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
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
      if (r.ok && r.json && !r.json.error) return r.json.result;
      lastErr = new Error((r.json && r.json.error && r.json.error.message) || ('RPC HTTP ' + r.status));
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Solana RPC failed');
}

function parseMintAccount(dataB64) {
  const b = Buffer.from(dataB64, 'base64');
  // Classic SPL mints are exactly 82 bytes; Token-2022 mints share the same
  // 82-byte base layout with extensions appended — parse the first 82 bytes.
  if (b.length < 82) return { isMint: false, reason: 'account data is ' + b.length + ' bytes, shorter than an 82-byte mint' };
  const mintOpt = b.readUInt32LE(0);
  const freezeOpt = b.readUInt32LE(46);
  return {
    isMint: true,
    mintAuthority: mintOpt === 1 ? { revoked: false, address: toBase58(b.subarray(4, 36)) } : { revoked: true, address: null },
    freezeAuthority: freezeOpt === 1 ? { revoked: false, address: toBase58(b.subarray(50, 82)) } : { revoked: true, address: null },
    supplyRaw: b.readBigUInt64LE(36).toString(),
    decimals: b[44],
    initialized: b[45] === 1,
  };
}

// Normalize a GeckoTerminal / CoinGecko-onchain pool record to one shape.
function normPool(p) {
  const a = p.attributes || {};
  const rel = p.relationships || {};
  return {
    address: a.address || null,
    name: a.name || null,
    dex: (rel.dex && rel.dex.data && rel.dex.data.id) || null,
    priceUsd: a.base_token_price_usd != null ? Number(a.base_token_price_usd) : null,
    fdvUsd: a.fdv_usd != null ? Number(a.fdv_usd) : null,
    marketCapUsd: a.market_cap_usd != null ? Number(a.market_cap_usd) : null,
    liquidityUsd: a.reserve_in_usd != null ? Number(a.reserve_in_usd) : null,
    volume24hUsd: a.volume_usd && a.volume_usd.h24 != null ? Number(a.volume_usd.h24) : null,
    chg24h: a.price_change_percentage && a.price_change_percentage.h24 != null
      ? Number(a.price_change_percentage.h24) : null,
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
  let list, source;
  if (KEY) {
    const r = await fetchJson(`${BASE}/onchain/networks/solana/tokens/${mint}/pools`, {
      headers: { accept: 'application/json', 'x-cg-pro-api-key': KEY },
    });
    if (!r.ok) throw new Error('CoinGecko onchain pools HTTP ' + r.status);
    list = (r.json && r.json.data || []).map(normPool).filter(p => p.liquidityUsd != null);
    source = 'coingecko-pro';
  } else {
    // No key: GeckoTerminal public API (CoinGecko's DEX data service, no key).
    const r = await fetchJson(`${GT}/networks/solana/tokens/${mint}/pools`);
    if (!r.ok) throw new Error('GeckoTerminal pools HTTP ' + r.status);
    list = (r.json && r.json.data || []).map(normPool).filter(p => p.liquidityUsd != null);
    source = 'geckoterminal-public';
  }
  const { top, baseSide, poolCount } = pickTop(list, mint);
  return { source, pools: list, top, baseSide, poolCount };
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
        solanaRpc: RPC_PRIMARY,
      });
      return;
    }

    // Proxy: /api/coingecko/<path>?<query> -> CoinGecko.
    if (url.pathname.startsWith('/api/coingecko/')) {
      const cgPath = url.pathname.replace('/api/coingecko/', '');
      const target = `${BASE}/${cgPath}${url.search}`;
      const headers = { accept: 'application/json' };
      if (KEY) headers['x-cg-pro-api-key'] = KEY;
      const r = await fetch(target, { headers, signal: AbortSignal.timeout(15000) });
      const body = await r.text();
      res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(body);
      return;
    }

    // Jupiter quotes only (no execution): /api/jupiter/quote?inputMint&outputMint&amount&slippageBps
    if (url.pathname === '/api/jupiter/quote') {
      const target = `${JUPITER}/quote${url.search}`;
      const r = await fetchJson(target, {}, 15000);
      sendJson(res, r.status, r.json || { error: r.text });
      return;
    }

    // Mint verification via Solana RPC: /api/mint/<address>
    if (url.pathname.startsWith('/api/mint/')) {
      const mint = decodeURIComponent(url.pathname.replace('/api/mint/', ''));
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        sendJson(res, 400, { ok: false, error: 'not a base58 Solana address' });
        return;
      }
      const acc = await rpcCall('getAccountInfo', [mint, { encoding: 'base64' }]);
      if (!acc || !acc.value) { sendJson(res, 200, { ok: true, exists: false }); return; }
      if (!TOKEN_PROGRAMS.includes(acc.value.owner)) {
        sendJson(res, 200, { ok: true, exists: true, isMint: false, reason: 'account is owned by ' + acc.value.owner + ', not a token program' });
        return;
      }
      const program = acc.value.owner === TOKEN_2022_PROGRAM ? 'token-2022' : 'spl-token';
      // Token-2022 mints share the same 82-byte base layout, plus extensions.
      const parsed = parseMintAccount(acc.value.data[0]);
      let supply = null;
      try {
        const s = await rpcCall('getTokenSupply', [mint]);
        if (s && s.value) supply = { amount: s.value.amount, decimals: s.value.decimals, uiAmount: s.value.uiAmount };
      } catch { /* non-fatal */ }
      sendJson(res, 200, { ok: true, exists: true, mint, program, lamports: acc.value.lamports, ...parsed, supply });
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
    // (Analyst WebSocket plugs in here when the key arrives — same shape.)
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
      let solUsd = null, solChg = null;
      try {
        const r = await fetchJson(`${BASE}/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true`);
        if (r.ok && r.json && r.json.solana) { solUsd = r.json.solana.usd; solChg = r.json.solana.usd_24h_change; }
      } catch { /* ignore */ }
      sendJson(res, 200, { ok: true, priceUsd, chg24h, solUsd, solChg, poolSource, ts: new Date().toISOString() });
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
        let body = '';
        for await (const chunk of req) body += chunk;
        let t = null;
        try { t = JSON.parse(body); } catch { sendJson(res, 400, { ok: false, error: 'invalid JSON' }); return; }
        if (!t || !t.mint || !t.decision) { sendJson(res, 400, { ok: false, error: 'mint and decision required' }); return; }
        const trades = readTrades();
        const rec = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          ts: new Date().toISOString(),
          mint: String(t.mint), symbol: t.symbol || null,
          decision: String(t.decision),
          proposedUsd: t.proposedUsd != null ? Number(t.proposedUsd) : null,
          maxSafeUsd: t.maxSafeUsd != null ? Number(t.maxSafeUsd) : null,
          budgetUsd: t.budgetUsd != null ? Number(t.budgetUsd) : null,
          modeledLossUsd: t.modeledLossUsd != null ? Number(t.modeledLossUsd) : null,
          checks: Array.isArray(t.checks) ? t.checks : [],
          note: t.note || null,
        };
        trades.push(rec);
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(TRADES_FILE, JSON.stringify(trades, null, 2));
        sendJson(res, 200, { ok: true, trade: rec });
        return;
      }
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }

    // Static files from public/.
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const filePath = path.join(__dirname, 'public', decodeURIComponent(file));
    if (!filePath.startsWith(path.join(__dirname, 'public'))) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (e) {
    sendJson(res, 502, { ok: false, error: String(e && e.message || e) });
  }
});

server.listen(PORT, () => {
  console.log(`Tail Risk Desk on http://localhost:${PORT} (CoinGecko: ${KEY ? 'pro (key set)' : 'public (no key — pools via GeckoTerminal public)'}; Jupiter: lite-api quotes only; Solana RPC: ${RPC_PRIMARY})`);
});
