const SESSION_TTL_SECONDS = 24 * 60 * 60;
const STUDIO_LINK_TTL_SECONDS = 60 * 60;
const ACCOUNT_SESSION_TTL_SECONDS = 24 * 60 * 60;
const REMEMBERED_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_MESSAGES = 30;
const MAX_MESSAGE_LENGTH = 8000;
const PASSWORD_ITERATIONS = 210000;
const OPENAI_API = 'https://api.openai.com/v1';

function json(data, status, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

function allowedOrigins(env) {
  return (env.ALLOWED_ORIGINS || 'https://localhost,capacitor://localhost')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function base64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

function decodeBase64url(value) {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function decodeSecret(value) {
  if (!value) throw new Error('Worker secrets are not configured.');
  const bytes = decodeBase64url(value);
  if (bytes.length !== 32) throw new Error('Worker secret must contain 32 random bytes encoded as base64url.');
  return bytes;
}

async function signSession(payload, env) {
  const key = await crypto.subtle.importKey('raw', decodeSecret(env.SESSION_SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const body = base64url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return `${body}.${base64url(new Uint8Array(signature))}`;
}

async function verifySession(token, env) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra) return null;
  try {
    const key = await crypto.subtle.importKey('raw', decodeSecret(env.SESSION_SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, decodeBase64url(signature), new TextEncoder().encode(body));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64url(body)));
    return typeof payload.id === 'string' && payload.exp > Date.now() / 1000 ? payload : null;
  } catch {
    return null;
  }
}

async function digestHex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function opaqueToken(size = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(size)));
}

async function checkRateLimit(request, env, scope, limit, windowSeconds = 60) {
  if (!env.DB) return false;
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await digestHex(clientIp);
  const rateKey = await digestHex(`${scope}:${ipHash}`);
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
  const result = await env.DB.prepare(
    'INSERT INTO auth_rate_limits (rate_key, window_start, attempts) VALUES (?, ?, 1) ' +
    'ON CONFLICT(rate_key) DO UPDATE SET ' +
    'attempts = CASE WHEN auth_rate_limits.window_start = excluded.window_start THEN auth_rate_limits.attempts + 1 ELSE 1 END, ' +
    'window_start = excluded.window_start RETURNING attempts'
  ).bind(rateKey, windowStart).first();
  return Number(result?.attempts || 0) <= limit;
}

async function derivePassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: decodeBase64url(salt), iterations: PASSWORD_ITERATIONS
  }, key, 256);
  return base64url(new Uint8Array(bits));
}

function validEmail(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 12 && value.length <= 256;
}

async function getAccountSession(request, env) {
  if (!env.DB) return { error: { status: 503, message: 'Backend storage is not configured.' } };
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const session = await verifySession(token, env);
  if (!session || session.purpose !== 'account') return null;
  const record = await env.DB.prepare(
    'SELECT account_id, expires_at FROM account_sessions WHERE id = ? AND expires_at > ?'
  ).bind(session.id, Math.floor(Date.now() / 1000)).first();
  if (!record) return null;
  const account = await env.DB.prepare(
    'SELECT id, email, display_name FROM accounts WHERE id = ?'
  ).bind(record.account_id).first();
  return account ? { session, record, account } : null;
}

async function startAccountSession(account, remember, env) {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const ttl = remember ? REMEMBERED_SESSION_TTL_SECONDS : ACCOUNT_SESSION_TTL_SECONDS;
  const exp = now + ttl;
  await env.DB.prepare('INSERT INTO account_sessions (id, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, account.id, exp, now).run();
  return {
    token: await signSession({ id, exp, purpose: 'account' }, env),
    expiresAt: exp,
    account: { id: account.id, email: account.email, displayName: account.display_name }
  };
}

async function encryptApiKey(apiKey, env) {
  const key = await crypto.subtle.importKey('raw', decodeSecret(env.CREDENTIAL_ENCRYPTION_KEY), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(apiKey));
  return { iv: base64url(iv), ciphertext: base64url(new Uint8Array(ciphertext)) };
}

async function decryptApiKey(record, env) {
  const key = await crypto.subtle.importKey('raw', decodeSecret(env.CREDENTIAL_ENCRYPTION_KEY), 'AES-GCM', false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decodeBase64url(record.iv) },
    key,
    decodeBase64url(record.api_key_ciphertext)
  );
  return new TextDecoder().decode(plaintext);
}

async function parseBody(request) {
  const declaredSize = Number(request.headers.get('Content-Length') || 0);
  if (declaredSize > MAX_BODY_BYTES) throw new Error('Request body is too large.');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new Error('Request body is too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

async function getSession(request, env) {
  if (!env.DB) return { error: { status: 503, message: 'Backend storage is not configured.' } };
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const session = await verifySession(token, env);
  if (!session) return { error: { status: 401, message: 'Connection expired. Connect OpenAI again.' } };
  const record = await env.DB.prepare('SELECT id, iv, api_key_ciphertext FROM api_credentials WHERE id = ? AND expires_at > ?')
    .bind(session.id, Math.floor(Date.now() / 1000)).first();
  if (!record) return { error: { status: 401, message: 'Connection expired. Connect OpenAI again.' } };
  return { session, record };
}

async function openAIRequest(apiKey, path, body) {
  return fetch(`${OPENAI_API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}

async function connect(request, env, headers) {
  if (!env.DB || !env.CREDENTIAL_ENCRYPTION_KEY || !env.SESSION_SIGNING_KEY) {
    return json({ error: 'Backend secrets or D1 storage are not configured.' }, 503, headers);
  }
  const body = await parseBody(request);
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (apiKey.length < 10 || apiKey.length > 500) {
    return json({ error: 'Enter a valid OpenAI API key.' }, 400, headers);
  }
  const modelsResponse = await openAIRequest(apiKey, '/models');
  if (!modelsResponse.ok) {
    return json({ error: modelsResponse.status === 401 ? 'OpenAI rejected this API key.' : 'Could not verify the OpenAI connection.' },
      modelsResponse.status === 401 ? 401 : 502, headers);
  }

  const encrypted = await encryptApiKey(apiKey, env);
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SESSION_TTL_SECONDS;
  await env.DB.prepare('INSERT INTO api_credentials (id, iv, api_key_ciphertext, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, encrypted.iv, encrypted.ciphertext, now, exp).run();
  await env.DB.prepare('DELETE FROM api_credentials WHERE expires_at <= ?').bind(now).run();
  const token = await signSession({ id, exp }, env);
  return json({ connected: true, token, expiresAt: exp }, 200, headers);
}

async function listModels(apiKey) {
  const response = await openAIRequest(apiKey, '/models');
  if (!response.ok) return { response, models: [] };
  const data = await response.json();
  const models = Array.isArray(data.data)
    ? data.data.filter(model => typeof model.id === 'string').map(model => model.id).sort()
    : [];
  return { response, models };
}

function validateMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) return null;
  const messages = [];
  let total = 0;
  for (const item of input) {
    if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') return null;
    const content = item.content.trim();
    if (!content || content.length > MAX_MESSAGE_LENGTH) return null;
    total += content.length;
    if (total > MAX_BODY_BYTES) return null;
    messages.push({ role: item.role, content });
  }
  return messages;
}

function assistantInstructions(mode) {
  if (mode === 'edit') {
    return [
      'You are the Studio Dio project editing assistant. The app is a touch-friendly 2D editor and does not run Luau.',
      'Return one JSON object with exactly the keys "message" (string) and "actions" (array).',
      'Only propose actions supported by the user request. Supported action types:',
      '{"type":"add_part","name":string,"x":number,"y":number,"width":number,"height":number,"color":"#RRGGBB"}',
      '{"type":"update_object","id":string,"fields":{"name"?:string,"x"?:number,"y"?:number,"width"?:number,"height"?:number,"rotation"?:number,"color"?:string}}',
      '{"type":"delete_object","id":string}',
      '{"type":"create_script","name":string,"source":string}',
      '{"type":"rename_project","name":string}',
      'Use only object IDs provided in workspace context. Never claim actions were applied; they require user confirmation in the app.',
      'Do not include code fences or additional properties. Do not invent IDs. Keep action count at 20 or fewer.'
    ].join(' ');
  }
  return 'You are the Studio Dio assistant. Explain Roblox Studio concepts helpfully. Studio Dio is currently a 2D editor: do not claim it has a full 3D game engine, Luau execution, cloud collaboration, or publishing. Do not claim to have changed the project.';
}

async function resolveProjectOwner(request, env) {
  const bearer = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const tokenPayload = await verifySession(bearer, env);
  if (tokenPayload?.purpose === 'studio' && typeof tokenPayload.studioId === 'string') {
    return { kind: 'studio', id: tokenPayload.studioId, projectId: tokenPayload.projectId };
  }
  const account = await getAccountSession(request, env);
  if (account?.error) return { error: account.error };
  if (account) return { kind: 'account', id: account.account.id };
  const ai = await getSession(request, env);
  if (ai.error) return { error: ai.error };
  return { kind: 'ai', id: ai.session.id };
}

function secureTouchCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => alphabet[byte & 31]).join('');
}

async function createStudioSession(request, env, headers) {
  if (!env.DB) return json({ error: 'Backend storage is not configured.' }, 503, headers);
  const owner = await resolveProjectOwner(request, env);
  if (owner.error) return json({ error: 'Log in or connect AI before creating a Studio session.' }, owner.error.status, headers);
  const body = await parseBody(request);
  const projectId = typeof body.projectId === 'string' ? body.projectId.slice(0, 128) : '';
  const projectName = typeof body.projectName === 'string' ? body.projectName.slice(0, 80) : 'Untitled Project';
  const project = body.project && typeof body.project === 'object' ? body.project : null;
  if (!projectId || !project) return json({ error: 'A valid project is required.' }, 400, headers);
  const projectJson = JSON.stringify(project);
  if (new TextEncoder().encode(projectJson).length > 30000) return json({ error: 'Project is too large for a Studio session.' }, 413, headers);
  const id = opaqueToken(32);
  const idHash = await digestHex(id);
  let touchCode = '';
  for (let attempt = 0; attempt < 10; attempt++) {
    touchCode = secureTouchCode();
    const touchCodeHash = await digestHex(touchCode);
    const existing = await env.DB.prepare('SELECT id FROM studio_sessions WHERE touch_code = ?').bind(touchCodeHash).first();
    if (!existing) break;
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = now + STUDIO_LINK_TTL_SECONDS;
  const touchCodeHash = await digestHex(touchCode);
  await env.DB.prepare(
    'INSERT INTO studio_sessions (id, touch_code, project_id, project_name, project_json, expires_at, created_at, owner_kind, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(idHash, touchCodeHash, projectId, projectName, projectJson, exp, now, owner.kind, owner.id).run();
  const url = new URL(request.url);
  const appUrl = new URL(env.APP_BASE_URL || url.origin);
  appUrl.pathname = `/connect/${encodeURIComponent(id)}`;
  return json({
    id,
    touchCode,
    expiresAt: exp,
    link: appUrl.toString()
  }, 200, headers);
}

async function joinStudioSession(request, env, headers) {
  if (!env.DB) return json({ error: 'Backend storage is not configured.' }, 503, headers);
  if (!await checkRateLimit(request, env, 'studio-session-join', 12)) {
    return json({ error: 'Too many connection attempts. Wait a minute and try again.' }, 429, headers);
  }
  const body = await parseBody(request);
  const id = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 256) : '';
  const touchCode = typeof body.touchCode === 'string' ? body.touchCode.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 12) : '';
  let record;
  if (id) {
    const idHash = await digestHex(id);
    record = await env.DB.prepare(
      'SELECT id, touch_code, project_id, project_name, project_json, expires_at FROM studio_sessions WHERE id = ?'
    ).bind(idHash).first();
  } else if (/^[A-HJ-NP-Z2-9]{12}$/.test(touchCode)) {
    const touchCodeHash = await digestHex(touchCode);
    record = await env.DB.prepare(
      'SELECT id, touch_code, project_id, project_name, project_json, expires_at FROM studio_sessions WHERE touch_code = ?'
    ).bind(touchCodeHash).first();
  }
  if (!record || record.expires_at <= Math.floor(Date.now() / 1000)) {
    return json({ error: 'Studio session is missing or expired.' }, 404, headers);
  }
  const access = await signSession({
    id: crypto.randomUUID(),
    exp: record.expires_at,
    purpose: 'studio',
    studioId: record.id,
    projectId: record.project_id
  }, env);
  return json({
    id: record.id,
    accessToken: access,
    touchCode: '',
    projectId: record.project_id,
    projectName: record.project_name,
    project: JSON.parse(record.project_json),
    expiresAt: record.expires_at
  }, 200, headers);
}

async function updateStudioSession(request, env, headers) {
  if (!env.DB) return json({ error: 'Backend storage is not configured.' }, 503, headers);
  const owner = await resolveProjectOwner(request, env);
  if (owner.error) return json({ error: owner.error.message }, owner.error.status, headers);
  const body = await parseBody(request);
  const id = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 256) : '';
  const project = body.project && typeof body.project === 'object' ? body.project : null;
  if (!id || !project) return json({ error: 'A valid Studio session and project are required.' }, 400, headers);
  const idHash = owner.kind === 'studio' ? owner.id : await digestHex(id);
  const projectJson = JSON.stringify(project);
  if (new TextEncoder().encode(projectJson).length > 30000) return json({ error: 'Project is too large for a Studio session.' }, 413, headers);
  const now = Math.floor(Date.now() / 1000);
  const record = await env.DB.prepare(
    'SELECT id FROM studio_sessions WHERE id = ? AND project_id = ? AND expires_at > ? AND owner_kind = ? AND owner_id = ?'
  ).bind(idHash, project.id, now, owner.kind, owner.id).first();
  if (!record) return json({ error: 'Studio session is not authorized for this project.' }, 403, headers);
  await env.DB.prepare(
    'UPDATE studio_sessions SET project_name = ?, project_json = ? WHERE id = ?'
  ).bind(typeof project.name === 'string' ? project.name.slice(0, 80) : 'Untitled Project', projectJson, idHash).run();
  return json({ updated: true }, 200, headers);
}

async function revokeStudioSession(request, env, headers) {
  if (!env.DB) return json({ error: 'Backend storage is not configured.' }, 503, headers);
  const owner = await resolveProjectOwner(request, env);
  if (owner.error) return json({ error: owner.error.message }, owner.error.status, headers);
  const body = await parseBody(request);
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 256) : '';
  if (!sessionId) return json({ error: 'Studio session is required.' }, 400, headers);
  const idHash = await digestHex(sessionId);
  const result = await env.DB.prepare(
    'DELETE FROM studio_sessions WHERE id = ? AND owner_kind = ? AND owner_id = ?'
  ).bind(idHash, owner.kind, owner.id).run();
  if (!result?.meta?.changes && !result?.changes) {
    return json({ error: 'Studio session not found or not authorized.' }, 404, headers);
  }
  return json({ revoked: true }, 200, headers);
}

async function createAccount(request, env, headers) {
  if (!env.DB || !env.SESSION_SIGNING_KEY) return json({ error: 'Account storage is not configured.' }, 503, headers);
  if (!await checkRateLimit(request, env, 'account-create', 5)) {
    return json({ error: 'Too many account requests. Try again in a minute.' }, 429, headers);
  }
  const body = await parseBody(request);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 60) : '';
  const password = body.password;
  if (!validEmail(email)) return json({ error: 'Enter a valid email address.' }, 400, headers);
  if (!displayName) return json({ error: 'Enter a display name.' }, 400, headers);
  if (!validPassword(password)) return json({ error: 'Password must be 12 to 256 characters.' }, 400, headers);
  const existing = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
  if (existing) return json({ error: 'An account with that email already exists.' }, 409, headers);
  const account = {
    id: crypto.randomUUID(),
    email,
    display_name: displayName,
    password_salt: base64url(crypto.getRandomValues(new Uint8Array(16))),
    created_at: Math.floor(Date.now() / 1000)
  };
  const passwordHash = await derivePassword(password, account.password_salt);
  await env.DB.prepare(
    'INSERT INTO accounts (id, email, display_name, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(account.id, account.email, account.display_name, account.password_salt, passwordHash, account.created_at).run();
  return json({ created: true, ...await startAccountSession(account, body.remember === true, env) }, 201, headers);
}

async function loginAccount(request, env, headers) {
  if (!env.DB || !env.SESSION_SIGNING_KEY) return json({ error: 'Account storage is not configured.' }, 503, headers);
  if (!await checkRateLimit(request, env, 'account-login', 10)) {
    return json({ error: 'Too many login attempts. Try again in a minute.' }, 429, headers);
  }
  const body = await parseBody(request);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const account = await env.DB.prepare(
    'SELECT id, email, display_name, password_salt, password_hash FROM accounts WHERE email = ?'
  ).bind(email).first();
  if (!account || !password || password.length > 256) {
    return json({ error: 'Email or password is incorrect.' }, 401, headers);
  }
  const candidate = await derivePassword(password, account.password_salt);
  if (candidate !== account.password_hash) return json({ error: 'Email or password is incorrect.' }, 401, headers);
  return json(await startAccountSession(account, body.remember === true, env), 200, headers);
}

async function logoutAccount(request, env, headers) {
  const auth = await getAccountSession(request, env);
  if (auth?.error) return json({ error: auth.error.message }, auth.error.status, headers);
  if (auth) {
    await env.DB.prepare('DELETE FROM account_sessions WHERE id = ?').bind(auth.session.id).run();
  }
  return json({ loggedOut: true }, 200, headers);
}

async function forgotPassword(request, env, headers) {
  if (!env.DB) return json({ error: 'Account storage is not configured.' }, 503, headers);
  if (!await checkRateLimit(request, env, 'password-reset', 5)) {
    return json({ error: 'Too many reset requests. Try again in a minute.' }, 429, headers);
  }
  const body = await parseBody(request);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (validEmail(email) && env.RESEND_API_KEY && env.APP_BASE_URL && env.AUTH_FROM_EMAIL) {
    const account = await env.DB.prepare('SELECT id, display_name FROM accounts WHERE email = ?').bind(email).first();
    if (account) {
      const token = opaqueToken(32);
      const tokenHash = await digestHex(token);
      const now = Math.floor(Date.now() / 1000);
      const expiresAt = now + 30 * 60;
      await env.DB.prepare('DELETE FROM password_resets WHERE account_id = ?').bind(account.id).run();
      await env.DB.prepare('INSERT INTO password_resets (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
        .bind(tokenHash, account.id, expiresAt, now).run();
      const resetUrl = new URL('/', env.APP_BASE_URL);
      resetUrl.searchParams.set('reset', token);
      const mail = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env.AUTH_FROM_EMAIL,
          to: [email],
          subject: 'Reset your Studio Dio password',
          text: `Hello ${account.display_name},\n\nReset your Studio Dio password using this link (valid for 30 minutes):\n${resetUrl}\n\nIf you did not request this, ignore this message.`
        })
      });
      if (!mail.ok) {
        console.error('Password reset email delivery failed:', mail.status);
        return json({ error: 'Password reset email could not be delivered.' }, 502, headers);
      }
    }
  }
  return json({ message: 'If an account exists and email delivery is configured, a reset link has been sent.' }, 200, headers);
}

async function resetPassword(request, env, headers) {
  if (!env.DB) return json({ error: 'Account storage is not configured.' }, 503, headers);
  if (!await checkRateLimit(request, env, 'password-reset-confirm', 10)) {
    return json({ error: 'Too many reset attempts. Try again in a minute.' }, 429, headers);
  }
  const body = await parseBody(request);
  if (typeof body.token !== 'string' || !validPassword(body.password)) {
    return json({ error: 'A valid reset token and a 12 to 256 character password are required.' }, 400, headers);
  }
  const tokenHash = await digestHex(body.token);
  const now = Math.floor(Date.now() / 1000);
  const reset = await env.DB.prepare(
    'SELECT account_id FROM password_resets WHERE token_hash = ? AND expires_at > ?'
  ).bind(tokenHash, now).first();
  if (!reset) return json({ error: 'Reset link is invalid or expired.' }, 400, headers);
  const salt = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const passwordHash = await derivePassword(body.password, salt);
  await env.DB.prepare('UPDATE accounts SET password_salt = ?, password_hash = ? WHERE id = ?')
    .bind(salt, passwordHash, reset.account_id).run();
  await env.DB.prepare('DELETE FROM password_resets WHERE account_id = ?').bind(reset.account_id).run();
  await env.DB.prepare('DELETE FROM account_sessions WHERE account_id = ?').bind(reset.account_id).run();
  return json({ reset: true }, 200, headers);
}

async function accountStatus(request, env, headers) {
  const auth = await getAccountSession(request, env);
  if (auth?.error) return json({ error: auth.error.message }, auth.error.status, headers);
  if (!auth) return json({ authenticated: false }, 200, headers);
  return json({ authenticated: true, account: { id: auth.account.id, email: auth.account.email, displayName: auth.account.display_name } }, 200, headers);
}

async function chat(request, env, headers) {
  const auth = await getSession(request, env);
  if (auth.error) return json({ error: auth.error.message }, auth.error.status, headers);
  const body = await parseBody(request);
  const messages = validateMessages(body.messages);
  if (!messages) return json({ error: 'Messages are missing or invalid.' }, 400, headers);
  const mode = body.mode === 'edit' ? 'edit' : 'chat';
  const model = typeof body.model === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(body.model) ? body.model : '';
  if (!model) return json({ error: 'Choose a model from the connected account.' }, 400, headers);
  const projectContext = mode === 'edit' && typeof body.workspace === 'string'
    ? body.workspace.slice(0, 12000)
    : '';
  const instructions = `${assistantInstructions(mode)}${projectContext ? ` Workspace context: ${projectContext}` : ''}`;
  let apiKey;
  try {
    apiKey = await decryptApiKey(auth.record, env);
  } catch {
    return json({ error: 'Could not read the encrypted OpenAI credential.' }, 500, headers);
  }
  const response = await openAIRequest(apiKey, '/responses', {
    model,
    instructions,
    input: messages,
    store: false,
    max_output_tokens: 2048,
    ...(mode === 'edit' ? { text: { format: { type: 'json_object' } } } : {})
  });
  if (!response.ok) {
    return json({ error: response.status === 401 ? 'OpenAI rejected the stored API key. Reconnect it in Settings.' : 'OpenAI could not complete the request.' },
      response.status === 401 ? 401 : 502, headers);
  }
  const result = await response.json();
  const text = result.output_text || (result.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === 'output_text')
    .map(item => item.text)
    .join('\n');
  return json({ text }, 200, headers);
}

async function handle(request, env) {
  const headers = corsHeaders(request, env);
  const origin = request.headers.get('Origin');
  if (origin && !headers['Access-Control-Allow-Origin']) return json({ error: 'Origin is not allowed.' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  const url = new URL(request.url);
  if (url.pathname === '/api/health' && request.method === 'GET') {
    return json({ service: 'Studio Dio AI proxy', configured: Boolean(env.DB && env.CREDENTIAL_ENCRYPTION_KEY && env.SESSION_SIGNING_KEY) }, 200, headers);
  }
  if (url.pathname === '/api/connect' && request.method === 'POST') {
    return connect(request, env, headers).catch(error => {
      console.error('AI connection setup failed:', error.message);
      return json({ error: 'Could not set up the OpenAI connection.' }, 500, headers);
    });
  }
  if (url.pathname === '/api/session/create' && request.method === 'POST') {
    return createStudioSession(request, env, headers).catch(error => {
      console.error('Studio session creation failed:', error.message);
      return json({ error: 'Could not create the Studio session.' }, 500, headers);
    });
  }
  if (url.pathname === '/api/session/join' && request.method === 'POST') {
    return joinStudioSession(request, env, headers).catch(error => {
      console.error('Studio session join failed:', error.message);
      return json({ error: 'Could not join the Studio session.' }, 500, headers);
    });
  }
  if (url.pathname === '/api/session/update' && request.method === 'POST') {
    return updateStudioSession(request, env, headers).catch(error => {
      console.error('Studio session update failed:', error.message);
      return json({ error: 'Could not update the Studio session.' }, 500, headers);
    });
  }
  if (url.pathname === '/api/models' && request.method === 'GET') {
    const auth = await getSession(request, env);
    if (auth.error) return json({ error: auth.error.message }, auth.error.status, headers);
    try {
      const apiKey = await decryptApiKey(auth.record, env);
      const result = await listModels(apiKey);
      if (!result.response.ok) return json({ error: 'Could not load models from OpenAI.' }, 502, headers);
      return json({ models: result.models }, 200, headers);
    } catch {
      return json({ error: 'Could not load models from OpenAI.' }, 502, headers);
    }
  }
  if (url.pathname === '/api/test' && request.method === 'POST') {
    const auth = await getSession(request, env);
    if (auth.error) return json({ error: auth.error.message }, auth.error.status, headers);
    try {
      const apiKey = await decryptApiKey(auth.record, env);
      const result = await listModels(apiKey);
      if (!result.response.ok) return json({ error: 'OpenAI connection test failed.' }, 502, headers);
      return json({ connected: true, modelCount: result.models.length }, 200, headers);
    } catch {
      return json({ error: 'OpenAI connection test failed.' }, 502, headers);
    }
  }
  if (url.pathname === '/api/chat' && request.method === 'POST') {
    return chat(request, env, headers).catch(error => {
      console.error('AI request failed:', error.message);
      return json({ error: 'The AI request could not be completed.' }, 500, headers);
    });
  }
  if (url.pathname === '/api/disconnect' && request.method === 'POST') {
    const auth = await getSession(request, env);
    if (auth.error) return json({ disconnected: true }, 200, headers);
    await env.DB.prepare('DELETE FROM api_credentials WHERE id = ?').bind(auth.session.id).run();
    return json({ disconnected: true }, 200, headers);
  }
  return json({ error: 'Not found.' }, 404, headers);
}

export { assistantInstructions, handle, validateMessages };
export default {
  fetch: handle,
  scheduled(_event, env, ctx) {
    const now = Math.floor(Date.now() / 1000);
    ctx.waitUntil(Promise.all([
      env.DB.prepare('DELETE FROM api_credentials WHERE expires_at <= ?').bind(now).run(),
      env.DB.prepare('DELETE FROM studio_sessions WHERE expires_at <= ?').bind(now).run()
    ]));
  }
};
