// PostgreSQL-backed Baileys auth state (table: wa_auth_state, created by Backend migration 006).
// Drop-in replacement for useMultiFileAuthState so a WhatsApp session survives restarts on
// hosts with ephemeral disks (e.g. Render free tier). Values are stored as BufferJSON-encoded JSONB.

const CREDS_KEY = 'creds';

// Pasted dashboard values often carry a leading space, quotes or a "DATABASE_URL=" prefix,
// any of which makes pg silently fall back to the host "base".
export function normalizeDatabaseUrl(raw) {
  return String(raw)
    .trim()
    .replace(/^DATABASE_URL\s*=\s*/i, '')
    .replace(/^(['"])(.*)\1$/s, '$2')
    .trim();
}

export async function createPgPool(rawConnectionString) {
  const connectionString = normalizeDatabaseUrl(rawConnectionString);
  let pg;
  try {
    pg = (await import('pg')).default;
  } catch {
    throw new Error(
      "WA_AUTH_STORE=postgres requires the 'pg' package. Run `npm install pg` in OpenWA (see CHANGE_REQUESTS.md CR-008)."
    );
  }
  const pool = new pg.Pool({
    connectionString,
    max: 3,
    ssl: /sslmode=require|supabase\.(co|com)/i.test(connectionString) ? { rejectUnauthorized: false } : undefined,
    // Drop idle connections before Supabase's pooler does, and keep TCP alive on the ones in use
    idleTimeoutMillis: 30000,
    keepAlive: true
  });
  // Without this listener, an idle connection that the database or pooler closes (restart, maintenance,
  // network blip) is an unhandled 'error' event and Node exits with status 1. The pool replaces it.
  pool.on('error', (err) => {
    console.error('[OpenWA] PostgreSQL idle connection error (pool will reconnect):', err.message);
  });
  // Same definition as Backend migration 006. Creating it here lets OpenWA start before the API has migrated.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS wa_auth_state (
      session_name VARCHAR(64) NOT NULL,
      key VARCHAR(255) NOT NULL,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (session_name, key)
    )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_wa_auth_session ON wa_auth_state (session_name)');
  return pool;
}

export async function usePostgresAuthState(pool, sessionName, baileys) {
  const { BufferJSON, initAuthCreds, proto } = baileys;

  const encode = (value) => JSON.parse(JSON.stringify(value, BufferJSON.replacer));
  const decode = (value) => JSON.parse(JSON.stringify(value), BufferJSON.reviver);

  const readData = async (key) => {
    const { rows } = await pool.query(
      'SELECT value FROM wa_auth_state WHERE session_name = $1 AND key = $2',
      [sessionName, key]
    );
    return rows.length ? decode(rows[0].value) : null;
  };

  const writeData = (client, key, value) =>
    client.query(
      `INSERT INTO wa_auth_state (session_name, key, value, updated_at)
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT (session_name, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [sessionName, key, JSON.stringify(encode(value))]
    );

  const creds = (await readData(CREDS_KEY)) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          if (!ids.length) return {};
          const { rows } = await pool.query(
            'SELECT key, value FROM wa_auth_state WHERE session_name = $1 AND key = ANY($2)',
            [sessionName, ids.map((id) => `${type}-${id}`)]
          );
          const byKey = new Map(rows.map((r) => [r.key, r.value]));
          const data = {};
          for (const id of ids) {
            const raw = byKey.get(`${type}-${id}`);
            if (raw === undefined) continue;
            let value = decode(raw);
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }
          return data;
        },
        set: async (data) => {
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            for (const category of Object.keys(data)) {
              for (const id of Object.keys(data[category])) {
                const key = `${category}-${id}`;
                const value = data[category][id];
                if (value) {
                  await writeData(client, key, value);
                } else {
                  await client.query('DELETE FROM wa_auth_state WHERE session_name = $1 AND key = $2', [sessionName, key]);
                }
              }
            }
            await client.query('COMMIT');
          } catch (err) {
            await client.query('ROLLBACK');
            throw err;
          } finally {
            client.release();
          }
        }
      }
    },
    // Baileys does not await this, so a rejected write must be caught here or it crashes the process
    saveCreds: () =>
      writeData(pool, CREDS_KEY, creds).catch((err) => {
        console.error('[OpenWA] Could not save WhatsApp credentials:', err.message);
      })
  };
}

export async function clearPostgresAuthState(pool, sessionName) {
  await pool.query('DELETE FROM wa_auth_state WHERE session_name = $1', [sessionName]);
}
