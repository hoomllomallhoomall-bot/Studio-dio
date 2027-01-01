import test from 'node:test';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import worker, { handle, validateMessages } from '../index.mjs';

const testOrigin = 'https://localhost';
const apiKey = 'test-openai-key-not-real';
const env = {
  DB: null,
  CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
  SESSION_SIGNING_KEY: Buffer.alloc(32, 9).toString('base64url'),
  ALLOWED_ORIGINS: 'https://localhost'
};

function fakeDatabase() {
  const records = new Map();
  return {
    records,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.startsWith('SELECT')) {
                const record = records.get(args[0]);
                return record?.expires_at > args[1] ? record : null;
              }
              return null;
            },
            async run() {
              if (sql.startsWith('INSERT')) {
                records.set(args[0], {
                  id: args[0], iv: args[1], api_key_ciphertext: args[2], created_at: args[3], expires_at: args[4]
                });
              } else if (sql.includes('WHERE id = ?')) {
                records.delete(args[0]);
              } else if (sql.includes('WHERE expires_at <= ?')) {
                for (const [id, record] of records) if (record.expires_at <= args[0]) records.delete(id);
              }
              return { success: true };
            }
          };
        }
      };
    }
  };
}

test('health endpoint reports backend readiness without exposing secrets', async () => {
  const response = await handle(new Request('https://worker.example/api/health', { headers: { Origin: testOrigin } }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.configured, false);
  assert.equal(JSON.stringify(body).includes(apiKey), false);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), testOrigin);
});

test('rejects origins not explicitly allowed', async () => {
  const response = await handle(new Request('https://worker.example/api/health', {
    headers: { Origin: 'https://attacker.example' }
  }), env);
  assert.equal(response.status, 403);
});

test('validates messages and limits size/count', () => {
  assert.deepEqual(validateMessages([{ role: 'user', content: 'hello' }]), [{ role: 'user', content: 'hello' }]);
  assert.equal(validateMessages([{ role: 'system', content: 'not allowed' }]), null);
  assert.equal(validateMessages(Array.from({ length: 31 }, () => ({ role: 'user', content: 'x' }))), null);
});

test('connect, list models, chat, and disconnect keep the OpenAI key server-side', async () => {
  const database = fakeDatabase();
  const configured = { ...env, DB: database };
  const fetchMock = mock.method(globalThis, 'fetch', async (input, init) => {
    const url = String(input);
    assert.equal(new Headers(init.headers).get('Authorization'), `Bearer ${apiKey}`);
    if (url.endsWith('/models')) {
      return Response.json({ data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-test-model' }] });
    }
    if (url.endsWith('/responses')) {
      const requestBody = JSON.parse(init.body);
      assert.equal(requestBody.store, false);
      return Response.json({ output_text: '{"message":"Ready","actions":[]}' });
    }
    throw new Error('Unexpected upstream URL');
  });

  try {
    const connectResponse = await handle(new Request('https://worker.example/api/connect', {
      method: 'POST',
      headers: { Origin: testOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey })
    }), configured);
    const connection = await connectResponse.json();
    assert.equal(connectResponse.status, 200);
    assert.equal(connection.connected, true);
    assert.equal(JSON.stringify(connection).includes(apiKey), false);
    assert.equal(database.records.size, 1);
    const stored = [...database.records.values()][0];
    assert.equal(stored.api_key_ciphertext.includes(apiKey), false);

    const authHeaders = { Origin: testOrigin, Authorization: `Bearer ${connection.token}` };
    const modelResponse = await handle(new Request('https://worker.example/api/models', { headers: authHeaders }), configured);
    assert.deepEqual((await modelResponse.json()).models, ['gpt-4o-mini', 'gpt-test-model']);

    const chatResponse = await handle(new Request('https://worker.example/api/chat', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'chat', model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Hello' }] })
    }), configured);
    assert.equal((await chatResponse.json()).text, '{"message":"Ready","actions":[]}');

    const disconnectResponse = await handle(new Request('https://worker.example/api/disconnect', {
      method: 'POST', headers: authHeaders
    }), configured);
    assert.equal((await disconnectResponse.json()).disconnected, true);
    assert.equal(database.records.size, 0);
    assert.equal(fetchMock.mock.callCount(), 3);
  } finally {
    mock.restoreAll();
  }
});

test('scheduled cleanup removes expired encrypted credentials', async () => {
  const database = fakeDatabase();
  database.records.set('expired', { id: 'expired', expires_at: 1 });
  let waited;
  worker.scheduled({}, { DB: database }, { waitUntil(promise) { waited = promise; } });
  await waited;
  assert.equal(database.records.has('expired'), false);
});
