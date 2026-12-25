import test from 'node:test'
import assert from 'node:assert/strict'
import { createPostgresStore, normalizeStateSnapshot, StateRevisionConflictError } from '../postgres-store.js'

function createFakePool(initialRow = null) {
  let row = initialRow ? structuredClone(initialRow) : null
  const statements = []
  const pool = {
    statements,
    async query(sql, params = []) {
      statements.push(sql.trim().split(/\s+/).slice(0, 4).join(' '))
      if (sql.includes('CREATE TABLE')) return { rows: [], rowCount: 0 }
      if (sql.includes('INSERT INTO global_games_state')) {
        if (row) return { rows: [], rowCount: 0 }
        row = { id: 1, revision: 0, payload: JSON.parse(params[0]) }
        return { rows: [{ id: 1 }], rowCount: 1 }
      }
      if (sql.includes('SELECT revision, payload')) {
        return { rows: row ? [{ revision: String(row.revision), payload: structuredClone(row.payload) }] : [] }
      }
      throw new Error('Unexpected pool query: ' + sql)
    },
    async connect() {
      const client = {
        async query(sql, params = []) {
          statements.push(sql.trim().split(/\s+/).slice(0, 4).join(' '))
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 }
          if (sql.includes('SELECT revision FROM global_games_state')) {
            return { rows: row ? [{ revision: String(row.revision) }] : [] }
          }
          if (sql.includes('UPDATE global_games_state')) {
            if (!row || row.revision !== Number(params[1])) return { rows: [] }
            row = { ...row, payload: JSON.parse(params[0]), revision: row.revision + 1 }
            return { rows: [{ revision: String(row.revision) }], rowCount: 1 }
          }
          throw new Error('Unexpected client query: ' + sql)
        },
        release() {}
      }
      return client
    },
    async end() {}
  }
  return { pool, getRow: () => row }
}

test('normalizes JSON snapshots without discarding extension fields', () => {
  const input = { users: { 1: { id: 1 } }, tournaments: [{ id: 't' }], customField: 'kept' }
  const normalized = normalizeStateSnapshot(input)
  assert.deepEqual(normalized.users, input.users)
  assert.deepEqual(normalized.tournaments, input.tournaments)
  assert.equal(normalized.customField, 'kept')
  assert.deepEqual(normalized.globalAdmins, [])
  assert.deepEqual(normalized.auditLog, [])
  assert.notEqual(normalized, input)
})

test('rejects invalid snapshots', () => {
  assert.throws(() => normalizeStateSnapshot(null), TypeError)
  assert.throws(() => normalizeStateSnapshot([]), TypeError)
})

test('initializes an empty PostgreSQL state from the legacy JSON snapshot', async () => {
  const { pool, getRow } = createFakePool()
  const store = createPostgresStore({ pool })
  const legacy = { users: { 11: { id: 11 } }, tournaments: [{ id: 'legacy' }] }
  const result = await store.initialize(legacy)
  assert.equal(result.migratedFromJson, true)
  assert.deepEqual(result.state.users, legacy.users)
  assert.equal(getRow().revision, 0)
  assert.equal(getRow().payload.tournaments[0].id, 'legacy')
  await store.close()
})

test('existing PostgreSQL state wins over the legacy JSON snapshot', async () => {
  const { pool } = createFakePool({ id: 1, revision: 7, payload: { users: { 22: { id: 22 } }, tournaments: [] } })
  const store = createPostgresStore({ pool })
  const result = await store.initialize({ users: { 11: { id: 11 } } })
  assert.equal(result.migratedFromJson, false)
  assert.ok(result.state.users[22])
  assert.equal(result.state.users[11], undefined)
  assert.equal(store.getRevision(), 7)
})

test('saves state transactionally and increments the optimistic revision', async () => {
  const { pool, getRow } = createFakePool()
  const store = createPostgresStore({ pool })
  await store.initialize({ users: {}, tournaments: [] })
  const revision = await store.save({ users: { 1: { id: 1 } }, tournaments: [] })
  assert.equal(revision, 1)
  assert.equal(getRow().revision, 1)
  assert.ok(getRow().payload.users[1])
  assert.ok(pool.statements.some((sql) => sql.startsWith('BEGIN')))
  assert.ok(pool.statements.some((sql) => sql.startsWith('COMMIT')))
})

test('rejects stale writes from a different server instance', async () => {
  const { pool } = createFakePool()
  const storeA = createPostgresStore({ pool })
  const storeB = createPostgresStore({ pool })
  await storeA.initialize({ users: {}, tournaments: [] })
  await storeB.load()
  await storeA.save({ users: { 1: {} }, tournaments: [] })
  await assert.rejects(
    () => storeB.save({ users: { 2: {} }, tournaments: [] }),
    (error) => error instanceof StateRevisionConflictError && error.code === 'STATE_REVISION_CONFLICT'
  )
})
