// Tail Risk Desk — static demo API layer (GitHub Pages).
// Same UI/logic as public/index.html; /api/* calls are intercepted here and
// answered by calling public APIs directly from the browser, returning the
// exact same response shapes as server.js. No API key anywhere: pool data
// from GeckoTerminal public API (CoinGecko's DEX service), SOL price from
// CoinGecko public API, quotes from Jupiter lite-api, mint/wallet from
// Solana public RPC (jsonParsed). Paper trades live in localStorage.
'use strict';
(function () {
  const JUPITER = 'https://lite-api.jup.ag/swap/v1';
  const GT = 'https://api.geckoterminal.com/api/v2';
  const CG = 'https://api.coingecko.com/api/v3';
  const RPCS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
  const TOKEN_PROGRAMS = [
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ];
  const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const TRADES_KEY = 'tail-risk-desk-paper-trades';
  const addr = x => typeof x === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);

  function jsonRes(status, obj) {
    return new Response(JSON.stringify(obj), {
      status, headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  async function fetchJson(url, opts, timeoutMs) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs || 15000);
    try {
      const r = await fetch0(url, { ...(opts || {}), signal: ctl.signal });
      const text = await r.text();
      let j = null;
      try { j = JSON.parse(text); } catch (e) { /* leave null */ }
      return { status: r.status, ok: r.ok, json: j };
    } finally { clearTimeout(t); }
  }
  async function rpcCall(method, params, timeoutMs) {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    let lastErr = null;
    for (const u of RPCS) {
      try {
        const r = await fetchJson(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, timeoutMs || 20000);
        if (r.ok && r.json && !r.json.error && Object.prototype.hasOwnProperty.call(r.json, 'result') && r.json.result !== null) return r.json.result;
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
  function pickTop(pools, mint) {
    const base = pools.filter(p => p.baseToken && p.baseToken.split('_').pop() === mint);
    const list = base.length ? base : pools;
    list.sort((x, y) => y.liquidityUsd - x.liquidityUsd);
    const top = list[0] || null;
    if (top) top.tokenIsBase = base.length > 0;
    return { top, baseSide: base.length > 0, poolCount: pools.length };
  }
  async function getPools(mint) {
    const r = await fetchJson(`${GT}/networks/solana/tokens/${mint}/pools`, { headers: { accept: 'application/json' } }, 10000);
    if (!r.ok || !Array.isArray(r.json && r.json.data)) throw new Error('Pool data unavailable; retry later');
    const list = r.json.data.map(normPool).filter(p =>
      Number.isFinite(p.liquidityUsd) && p.liquidityUsd > 0 &&
      [p.baseToken, p.quoteToken].some(t => t && t.split('_').pop() === mint));
    const { top, baseSide, poolCount } = pickTop(list, mint);
    return { source: 'geckoterminal-public', pools: list, top, baseSide, poolCount };
  }
  async function getSolPrice() {
    try {
      const r = await fetchJson(CG + '/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true', { headers: { accept: 'application/json' } }, 8000);
      const sol = r.json && r.json.solana;
      if (r.ok && num(sol && sol.usd) > 0) return { solUsd: num(sol.usd), solChg: num(sol.usd_24h_change), solSource: 'coingecko-public' };
    } catch (e) { /* fall through to GeckoTerminal wSOL pool */ }
    try {
      const { top } = await getPools('So11111111111111111111111111111111111111112');
      if (top && top.tokenIsBase !== false && top.priceUsd > 0) return { solUsd: top.priceUsd, solChg: top.chg24h, solSource: 'geckoterminal-public' };
    } catch (e) { /* ticker may lag */ }
    return { solUsd: null, solChg: null, solSource: null };
  }

  function readTrades() {
    try {
      const j = JSON.parse(localStorage.getItem(TRADES_KEY) || '[]');
      return Array.isArray(j) ? j : [];
    } catch (e) { return []; }
  }

  async function handleApi(url, init) {
    const u = new URL(url, location.href);
    const method = ((init && init.method) || 'GET').toUpperCase();
    try {
      if (u.pathname.endsWith('/api/health')) {
        return jsonRes(200, {
          ok: true, keyConfigured: false, base: 'public', mode: 'static demo',
          poolSource: 'geckoterminal-public',
          jupiter: 'lite-api (quotes only, no key)',
          solanaRpc: 'public RPC + public fallback (browser direct)',
        });
      }
      if (u.pathname.endsWith('/api/jupiter/quote')) {
        const p = u.searchParams, i = p.get('inputMint'), o = p.get('outputMint'), a = p.get('amount');
        if (!addr(i) || !addr(o) || i === o || !(i === USDC_MINT || o === USDC_MINT) ||
            !a || !/^\d{1,20}$/.test(a) || BigInt(a) <= 0n || BigInt(a) > 18446744073709551615n) {
          return jsonRes(400, { ok: false, error: 'invalid quote parameters' });
        }
        const q = new URLSearchParams({ inputMint: i, outputMint: o, amount: a, slippageBps: '50', swapMode: 'ExactIn' });
        const r = await fetchJson(`${JUPITER}/quote?${q}`, {}, 15000);
        if (!r.ok || !r.json || typeof r.json !== 'object') {
          return jsonRes(r.status >= 400 && r.status < 600 ? r.status : 502,
            { ok: false, error: r.status === 429 ? 'Jupiter rate limited; retry later' : 'Jupiter quote unavailable' });
        }
        return jsonRes(200, r.json);
      }
      if (u.pathname.includes('/api/mint/')) {
        const mint = decodeURIComponent(u.pathname.split('/api/mint/')[1] || '');
        if (!addr(mint)) return jsonRes(400, { ok: false, error: 'not a base58 Solana address' });
        const acc = await rpcCall('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }], 10000);
        if (!acc || !Object.prototype.hasOwnProperty.call(acc, 'value')) throw new Error('Invalid RPC response');
        if (!acc.value) return jsonRes(200, { ok: true, exists: false });
        const v = acc.value, parsed = v.data && v.data.parsed, info = parsed && parsed.info;
        if (!TOKEN_PROGRAMS.includes(v.owner) || v.executable || !parsed || parsed.type !== 'mint' || !info) {
          return jsonRes(200, { ok: true, exists: true, isMint: false, reason: 'Not a verified parsed mint' });
        }
        const valid = Number.isInteger(info.decimals) && info.decimals >= 0 && info.decimals <= 255 &&
          typeof info.isInitialized === 'boolean' &&
          typeof info.supply === 'string' && /^\d+$/.test(info.supply) &&
          ['mintAuthority', 'freezeAuthority'].every(k =>
            Object.prototype.hasOwnProperty.call(info, k) && (info[k] === null || typeof info[k] === 'string'));
        if (!valid) return jsonRes(200, { ok: true, exists: true, isMint: false, reason: 'Invalid or incomplete parsed mint fields' });
        const program = v.owner === TOKEN_PROGRAMS[1] ? 'token-2022' : 'spl-token';
        const auth = k => ({ revoked: info[k] === null, address: info[k] });
        return jsonRes(200, {
          ok: true, exists: true, isMint: true, mint, program, lamports: v.lamports,
          initialized: info.isInitialized, decimals: info.decimals, supplyRaw: info.supply,
          mintAuthority: auth('mintAuthority'), freezeAuthority: auth('freezeAuthority'),
          supply: { amount: info.supply, decimals: info.decimals, uiAmount: Number(info.supply) / 10 ** info.decimals },
        });
      }
      if (u.pathname.endsWith('/api/pools')) {
        const mint = u.searchParams.get('mint') || '';
        if (!addr(mint)) return jsonRes(400, { ok: false, error: 'mint query param required' });
        const { source, pools, top, baseSide, poolCount } = await getPools(mint);
        return jsonRes(200, { ok: true, source, poolCount, baseSide, top: top || null, pools: pools.slice(0, 5) });
      }
      if (u.pathname.endsWith('/api/live')) {
        const mint = u.searchParams.get('mint') || '';
        let priceUsd = null, chg24h = null, poolSource = null;
        if (addr(mint)) {
          try {
            const { source, top } = await getPools(mint);
            poolSource = source;
            if (top && top.tokenIsBase !== false) { priceUsd = top.priceUsd; chg24h = top.chg24h; }
          } catch (e) { /* live price may lag; SOL price still returns */ }
        }
        const sol = await getSolPrice();
        return jsonRes(200, { ok: true, priceUsd, chg24h, poolSource, ...sol, ts: new Date().toISOString() });
      }
      if (u.pathname.includes('/api/wallet/')) {
        const w = decodeURIComponent(u.pathname.split('/api/wallet/')[1] || '');
        if (!addr(w)) return jsonRes(400, { ok: false, error: 'not a base58 Solana address' });
        const accs = await Promise.all(TOKEN_PROGRAMS.map(p =>
          rpcCall('getTokenAccountsByOwner', [w, { programId: p }, { encoding: 'jsonParsed' }]).catch(() => null)));
        const list = [];
        for (const acc of accs) {
          for (const a of (acc && acc.value || [])) {
            const info = a.account && a.account.data && a.account.data.parsed && a.account.data.parsed.info;
            if (!info || !info.tokenAmount) continue;
            list.push({ mint: info.mint, amount: info.tokenAmount.amount, decimals: info.tokenAmount.decimals, uiAmount: info.tokenAmount.uiAmount });
          }
        }
        const seen = new Set();
        const deduped = list.filter(a => {
          if (seen.has(a.mint) || Number(a.uiAmount) <= 0) return false;
          seen.add(a.mint); return true;
        });
        return jsonRes(200, { ok: true, address: w, count: deduped.length, accounts: deduped });
      }
      if (u.pathname.endsWith('/api/paper-trades')) {
        if (method === 'GET') return jsonRes(200, { ok: true, trades: readTrades().slice().reverse().slice(0, 100) });
        if (method === 'POST') {
          let t = null;
          try { t = JSON.parse((init && init.body) || ''); } catch (e) { return jsonRes(400, { ok: false, error: 'invalid JSON' }); }
          const str = (x, n) => typeof x === 'string' && x.length <= n;
          const money = x => Number.isFinite(x) && x >= 0 && x <= 1e9;
          const optMoney = x => x === null || money(x);
          if (!t || typeof t !== 'object' || Array.isArray(t) ||
              !str(t.mint, 44) || !addr(t.mint) ||
              !['ACCEPT', 'RESIZE', 'REJECT'].includes(t.decision) ||
              !money(t.proposedUsd) || t.proposedUsd <= 0 || !money(t.budgetUsd) ||
              !optMoney(t.maxSafeUsd) || !optMoney(t.modeledLossUsd) ||
              (t.maxSafeUsd !== null && t.maxSafeUsd > t.proposedUsd) ||
              !(t.symbol === null || str(t.symbol, 128)) || !str(t.note, 512) ||
              !Array.isArray(t.checks) || t.checks.length > 10 ||
              !t.checks.every(c => c && str(c.id, 32) && ['pass', 'warn', 'fail'].includes(c.status) && str(c.detail, 512))) {
            return jsonRes(400, { ok: false, error: 'invalid paper decision' });
          }
          const rec = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            ts: new Date().toISOString(),
            mint: t.mint, symbol: t.symbol, decision: t.decision,
            proposedUsd: t.proposedUsd, maxSafeUsd: t.maxSafeUsd,
            budgetUsd: t.budgetUsd, modeledLossUsd: t.modeledLossUsd,
            checks: t.checks.map(c => ({ id: c.id, status: c.status, detail: c.detail })),
            note: t.note, simulation: true, source: 'client-reported paper decision (static demo, localStorage)',
          };
          const trades = readTrades();
          trades.push(rec);
          try { localStorage.setItem(TRADES_KEY, JSON.stringify(trades.slice(-1000))); }
          catch (e) { return jsonRes(500, { ok: false, error: 'localStorage unavailable' }); }
          return jsonRes(200, { ok: true, trade: rec });
        }
        return jsonRes(405, { ok: false, error: 'method not allowed' });
      }
      return jsonRes(404, { ok: false, error: 'unknown endpoint' });
    } catch (e) {
      return jsonRes(502, { ok: false, error: 'Upstream service unavailable; retry later' });
    }
  }

  const fetch0 = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.startsWith('/api/') || url.includes('/api/')) return handleApi(url, init);
    return fetch0(input, init);
  };
})();
