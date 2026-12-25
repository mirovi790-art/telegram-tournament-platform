import pg from 'pg'

const { Pool } = pg

const TABLE_SQL = `
CREATE TABLE IF NOT EXISTS global_games_state (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  revision BIGINT NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`

export class StateRevisionConflictError extends Error {
  constructor(expected, actual) {
    super('Состояние уже изменено другим экземпляром сервера. Повторите запрос.')
    this.name = 'StateRevisionConflictError'
    this.code = 'STATE_REVISION_CONFLICT'
    this.expectedRevision = expected
    this.actualRevision = actual
  }
}

export function normalizeStateSnapshot(value) {
  const snapshot = typeof value === 'string' ? JSON.parse(value) : value
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new TypeError('PostgreSQL state payload must be a JSON object')
  }
  const normalized = structuredClone(snapshot)
  normalized.users = normalized.users && typeof normalized.users === 'object' && !Array.isArray(normalized.users) ? normalized.users : {}
  normalized.tournaments = Array.isArray(normalized.tournaments) ? normalized.tournaments : []
  normalized.banned = Array.isArray(normalized.banned) ? normalized.banned : []
  normalized.globalAdmins = Array.isArray(normalized.globalAdmins) ? normalized.globalAdmins : []
  normalized.muted = Array.isArray(normalized.muted) ? normalized.muted : []
  normalized.announcements = Array.isArray(normalized.announcements) ? normalized.announcements : []
  normalized.auditLog = Array.isArray(normalized.auditLog) ? normalized.auditLog : []
  normalized.settings = normalized.settings && typeof normalized.settings === 'object' ? normalized.settings : {}
  return normalized
}

export function createPostgresStore({
  connectionString,
  ssl = false,
  pool,
  poolOptions = {}
} = {}) {
  if (!pool && !connectionString) throw new Error('DATABASE_URL is required for PostgreSQL storage')

  const clientPool = pool || new Pool({
    connectionString,
    ssl: ssl ? { rejectUnauthorized: false } : undefined,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...poolOptions
  })

  let revision = null

  async function load() {
    const result = await clientPool.query(
      'SELECT revision, payload FROM global_games_state WHERE id = 1'
    )
    if (!result.rows.length) {
      revision = null
      return null
    }
    const row = result.rows[0]
    const payload = normalizeStateSnapshot(row.payload)
    revision = Number(row.revision)
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new Error('Invalid PostgreSQL state revision')
    }
    return payload
  }

  return {
    async initialize(initialState) {
      await clientPool.query(TABLE_SQL)
      const seed = normalizeStateSnapshot(initialState)
      const inserted = await clientPool.query(
        `INSERT INTO global_games_state (id, revision, payload)
         VALUES (1, 0, $1::jsonb)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [JSON.stringify(seed)]
      )
      const state = await load()
      return { state, migratedFromJson: inserted.rowCount === 1 }
    },

    load,

    async save(nextState) {
      if (revision === null) throw new Error('PostgreSQL store has not been initialized')
      const serialized = JSON.stringify(normalizeStateSnapshot(nextState))
      const client = await clientPool.connect()
      let inTransaction = false
      try {
        await client.query('BEGIN')
        inTransaction = true
        const current = await client.query(
          'SELECT revision FROM global_games_state WHERE id = 1 FOR UPDATE'
        )
        if (!current.rows.length) throw new Error('PostgreSQL state row is missing')
        const actualRevision = Number(current.rows[0].revision)
        if (actualRevision !== revision) {
          throw new StateRevisionConflictError(revision, actualRevision)
        }
        const updated = await client.query(
          `UPDATE global_games_state
             SET payload = $1::jsonb,
                 revision = revision + 1,
                 updated_at = NOW()
           WHERE id = 1 AND revision = $2
           RETURNING revision`,
          [serialized, revision]
        )
        if (!updated.rows.length) {
          throw new StateRevisionConflictError(revision, actualRevision + 1)
        }
        const nextRevision = Number(updated.rows[0].revision)
        await client.query('COMMIT')
        inTransaction = false
        revision = nextRevision
        return revision
      } catch (error) {
        if (inTransaction) {
          try { await client.query('ROLLBACK') } catch {}
        }
        throw error
      } finally {
        client.release()
      }
    },

    async close() {
      if (typeof clientPool.end === 'function') await clientPool.end()
    },

    getRevision() {
      return revision
    }
  }
}
