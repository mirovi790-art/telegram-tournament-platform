import crypto from 'node:crypto'

export const BACKUP_FORMAT = 'global-games-state'
export const BACKUP_SCHEMA_VERSION = 1

export function validateBackupState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw new TypeError('Backup state must be a JSON object')
  }
  if (!state.users || typeof state.users !== 'object' || Array.isArray(state.users)) {
    throw new TypeError('Backup users must be an object')
  }
  if (!Array.isArray(state.tournaments)) {
    throw new TypeError('Backup tournaments must be an array')
  }
  const normalized = structuredClone(state)
  normalized.banned = Array.isArray(normalized.banned) ? normalized.banned : []
  normalized.globalAdmins = Array.isArray(normalized.globalAdmins) ? normalized.globalAdmins : []
  normalized.muted = Array.isArray(normalized.muted) ? normalized.muted : []
  normalized.announcements = Array.isArray(normalized.announcements) ? normalized.announcements : []
  normalized.auditLog = Array.isArray(normalized.auditLog) ? normalized.auditLog : []
  normalized.settings = normalized.settings && typeof normalized.settings === 'object' ? normalized.settings : {}
  return normalized
}

export function serializeBackup(state, createdAt = new Date().toISOString()) {
  const snapshot = validateBackupState(state)
  const canonicalState = JSON.stringify(snapshot)
  const checksum = crypto.createHash('sha256').update(canonicalState).digest('hex')
  return JSON.stringify({
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt,
    checksum,
    state: snapshot
  }, null, 2)
}

export function parseBackup(serialized) {
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > 100 * 1024 * 1024) {
    throw new TypeError('Backup file is too large or invalid')
  }
  let document
  try { document = JSON.parse(serialized) }
  catch { throw new TypeError('Backup file is not valid JSON') }
  if (!document || document.format !== BACKUP_FORMAT || document.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new TypeError('Unsupported backup format or schema version')
  }
  if (typeof document.createdAt !== 'string' || typeof document.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(document.checksum)) {
    throw new TypeError('Backup metadata is invalid')
  }
  const state = validateBackupState(document.state)
  const actual = crypto.createHash('sha256').update(JSON.stringify(state)).digest('hex')
  const expectedBuffer = Buffer.from(document.checksum, 'hex')
  const actualBuffer = Buffer.from(actual, 'hex')
  if (expectedBuffer.length !== actualBuffer.length || !crypto.timingSafeEqual(expectedBuffer, actualBuffer)) {
    throw new Error('Backup checksum verification failed')
  }
  return { createdAt: document.createdAt, state }
}

export function createBackupId(date = new Date(), suffix = crypto.randomBytes(4).toString('hex')) {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  return `global-games-${stamp}-${suffix}.json`
}

export function isValidBackupId(id) {
  return typeof id === 'string' && /^global-games-\d{8}T\d{6}Z-[a-f0-9]{8}\.json$/.test(id)
}

export function selectBackupIds(ids, keep = 20) {
  const valid = ids.filter(isValidBackupId).sort().reverse()
  return {
    keep: valid.slice(0, keep),
    remove: valid.slice(keep)
  }
}
