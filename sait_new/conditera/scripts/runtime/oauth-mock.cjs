// Mock Yandex/VK/Google OAuth-провайдеров для приёмочных тестов (scripts/e2e-oauth.cjs).
// Контракты реальные: authorize -> 302 с code; token — form-urlencoded; профиль; VK/Google — PKCE S256; Google — nonce.
// Управление: POST /config {profile, nonceMode}; GET /stats; порт 3099.
const http = require('node:http');
const { createHash, randomBytes } = require('node:crypto');

const MOCK_PORT = 3099;

process.on('uncaughtException', (e) => { console.error('[oauth-mock] uncaught:', e.message); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error('[oauth-mock] rejection:', e); });

const stats = { pkceOk: 0, pkceFail: 0, tokens: 0 };
let currentProfile = null;   // профиль, выдаваемый следующим кодам
let nonceMode = 'good';      // good | bad (подменённый nonce в id_token)
const codes = new Map();     // code → { profile, redirect, state, nonce, challenge, provider }

function b64url(buf) { return Buffer.from(buf).toString('base64url'); }

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
  const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (req.method === 'POST' && u.pathname === '/config') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const cfg = JSON.parse(body || '{}');
      currentProfile = cfg.profile ?? null;
      nonceMode = cfg.nonceMode ?? 'good';
      send(200, { ok: true });
    });
    return;
  }
  if (u.pathname === '/stats') return send(200, stats);

  const m = u.pathname.match(/^\/(yandex|vk|google)\/(authorize|token|info|userinfo)$/);
  if (!m) { res.writeHead(404); return res.end(); }
  const [, provider, step] = m;

  if (step === 'authorize') {
    if (!currentProfile) { send(400, { error: 'no_profile_configured' }); return; }
    const code = randomBytes(12).toString('hex');
    codes.set(code, {
      profile: currentProfile, provider,
      redirect: u.searchParams.get('redirect_uri') ?? '',
      state: u.searchParams.get('state') ?? '',
      nonce: u.searchParams.get('nonce') ?? '',
      challenge: u.searchParams.get('code_challenge') ?? '',
    });
    res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(u.searchParams.get('state') ?? '')}` });
    return res.end();
  }

  if (step === 'token') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const form = new URLSearchParams(body);
      const rec = codes.get(form.get('code') ?? '');
      if (!rec) return send(400, { error: 'unknown_code' });
      if (provider !== 'yandex') {
        // PKCE S256: verifier обязателен и должен совпасть с challenge authorize-запроса
        const v = form.get('code_verifier') ?? '';
        const ok = rec.challenge && v && createHash('sha256').update(v).digest('base64url') === rec.challenge;
        if (!ok) { stats.pkceFail++; return send(400, { error: 'pkce_mismatch' }); }
        stats.pkceOk++;
      }
      stats.tokens++;
      const out = { access_token: `at-${rec.provider}-${rec.profile.id ?? rec.profile.sub}` };
      if (provider === 'google') {
        const payloadNonce = nonceMode === 'bad' ? 'broken-nonce-value' : rec.nonce;
        const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
        const payload = b64url(JSON.stringify({ sub: rec.profile.sub, email: rec.profile.email, name: rec.profile.name, nonce: payloadNonce }));
        out.id_token = `${header}.${payload}.mock-signature`;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    });
    return;
  }

  if (provider === 'yandex' && step === 'info') {
    const auth = req.headers.authorization ?? '';
    const id = auth.replace('OAuth at-yandex-', '');
    const rec = [...codes.entries()].find(([, r]) => r.profile.id === id);
    if (!rec) return send(401, { error: 'bad_token' });
    const p = rec[1].profile;
    return send(200, { id: p.id, login: p.email, default_email: p.email, real_name: p.name });
  }
  if (provider === 'vk' && step === 'userinfo') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const data = JSON.parse(body || '{}');
      const id = String(data.access_token ?? '').replace('at-vk-', '');
      const rec = [...codes.entries()].find(([, r]) => r.profile.id === id);
      if (!rec) return send(401, { error: 'bad_token' });
      const p = rec[1].profile;
      const [first, ...rest] = String(p.name).split(' ');
      send(200, { user: { user_id: p.id, first_name: first, last_name: rest.join(' '), email: p.email } });
    });
    return;
  }
  if (provider === 'google' && step === 'userinfo') {
    const auth = req.headers.authorization ?? '';
    const sub = auth.replace('Bearer at-google-', '');
    const rec = [...codes.entries()].find(([, r]) => r.profile.sub === sub);
    if (!rec) return send(401, { error: 'bad_token' });
    const p = rec[1].profile;
    return send(200, { sub: p.sub, email: p.email, name: p.name });
  }
  res.writeHead(404); res.end();
});



server.listen(MOCK_PORT, '127.0.0.1', () => console.log('[oauth-mock] провайдеры на 127.0.0.1:' + MOCK_PORT));
