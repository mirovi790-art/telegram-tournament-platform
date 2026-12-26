import { Bot, InlineKeyboard } from 'grammy'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { canViewTournament } from './security.js'
import { canCreateTournament, getUserRole } from './roles.js'
import { startScheduledTournament } from './schedule.js'
import { addToWaitlist, promoteFromWaitlist, removeFromWaitlist, tournamentCapacity } from './registration.js'
import { normalizePlaceRewards, normalizeTournamentDescription, normalizeTournamentRules } from './tournament-config.js'
import { archiveTournament, restoreTournament, permanentlyDeleteArchivedTournament } from './tournament-archive.js'
import { buildOwnerStatistics } from './owner-stats.js'
import { createPostgresStore } from './postgres-store.js'
import { createBackupId, isValidBackupId, parseBackup, selectBackupIds, serializeBackup } from './backup-manager.js'
import { defaultPlatformSettings, normalizePlatformSettings, updateGameAvailability, isGameEnabled } from './platform-settings.js'
import { createDurakGame, getDurakPublicState, playDurakCard, passDurakTurn, takeDurakCards } from './durak-engine.js'
import { createWheelGame, getWheelPublicState, getWheelStandings, spinWheel } from './wheel-engine.js'
import { MAX_POKER_PLAYERS, MAX_POKER_TOURNAMENT_PLAYERS, applyPokerAction, finalizePokerTournament, forceFoldPlayer, getPokerTableForPlayer, initializePokerStacks, maybeAutoStartPoker, normalizePokerConfig, recoverPrematurelyFinishedTournament, startPokerTournament, updateStacksFromGame } from './poker-engine.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Read local .env without an extra dependency. Environment variables from the host take priority.
function loadLocalEnv() {
  const envFile = path.join(__dirname, '.env')
  if (!fs.existsSync(envFile)) return
  for (const rawLine of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!match || process.env[match[1]]) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    process.env[match[1]] = value
  }
}
loadLocalEnv()

const OWNER_ID = 7883953756
const OWNER_USERNAME = 'Dimo0nchik'
const WEBAPP_URL = (() => {
  const raw = process.env.WEBAPP_URL || 'https://bot-1798009298-9261-bart0s.bothost.tech/?v=19'
  try {
    const url = new URL(raw)
    url.searchParams.set('v', '19')
    return url.toString()
  } catch {
    return raw
  }
})()
const BOT_TOKEN = String(process.env.BOT_TOKEN || '').trim()
const TURN_TIME_MS = 60_000
if (!BOT_TOKEN) {
  console.error('Не задан BOT_TOKEN. Создайте локальный файл .env по образцу .env.example и укажите прежний токен бота.')
  process.exit(1)
}

const DIST_DIR = path.join(__dirname, 'dist')
const DATA_FILE = path.join(__dirname, 'data.json')
const BACKUP_DIR = path.join(__dirname, 'backups')
const MAX_BACKUP_FILES = 20

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.log('Mini App не собран. Запускаю сборку...')
  try { execSync('npm run build', { cwd: __dirname, stdio: 'inherit' }) } catch (err) { console.error('Ошибка сборки:', err) }
}

function defaultDb() {
  return { users: {}, tournaments: [], banned: [], globalAdmins: [], settings: defaultPlatformSettings(), muted: [], announcements: [{ id: 'ann-1', text: 'Добро пожаловать на платформу турниров!', createdAt: new Date().toISOString() }], auditLog: [] }
}
function loadDb() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const p = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))
      let recoveredPrematureResults = false
      const tournaments = (p.tournaments || []).map((raw) => {
        const t = { ...raw, visibility: raw.visibility || 'public', joinRequests: raw.joinRequests || [], waitlist: Array.isArray(raw.waitlist) ? raw.waitlist : [], prizes: Array.isArray(raw.prizes) ? raw.prizes : [], finalStandings: raw.finalStandings || null, participants: Array.isArray(raw.participants) ? raw.participants : [] }
        if (t.gameType === 'poker' && recoverPrematurelyFinishedTournament(t)) {
          recoveredPrematureResults = true
        }
        return t
      })
      const restored = { ...defaultDb(), ...p, users: p.users || {}, tournaments, banned: p.banned || [], globalAdmins: Array.isArray(p.globalAdmins) ? [...new Set(p.globalAdmins.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0 && id !== OWNER_ID))] : [], settings: normalizePlatformSettings(p.settings), muted: p.muted || [], announcements: p.announcements || [], auditLog: p.auditLog || [] }
      if (recoveredPrematureResults) fs.writeFileSync(DATA_FILE, JSON.stringify(restored, null, 2), 'utf-8')
      return restored
    }
  } catch (e) { console.error('Ошибка чтения data.json:', e) }
  const f = defaultDb(); fs.writeFileSync(DATA_FILE, JSON.stringify(f, null, 2), 'utf-8'); return f
}
function saveDb(d) { const tmp = `${DATA_FILE}.tmp`; try { fs.writeFileSync(tmp, JSON.stringify(d, null, 2), 'utf-8'); fs.renameSync(tmp, DATA_FILE) } catch (e) { try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) } catch {} console.error('Ошибка записи:', e) } }
function normalizeRestoredDatabase(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.users || typeof raw.users !== 'object' || Array.isArray(raw.users) || !Array.isArray(raw.tournaments)) {
    throw new TypeError('В резервной копии отсутствуют обязательные данные пользователей или турниров')
  }
  const seenTournamentIds = new Set()
  const tournaments = raw.tournaments.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id.trim() || seenTournamentIds.has(item.id)) {
      throw new TypeError('Резервная копия содержит некорректный или повторяющийся турнир')
    }
    seenTournamentIds.add(item.id)
    return {
      ...item,
      visibility: item.visibility === 'private' ? 'private' : 'public',
      joinRequests: Array.isArray(item.joinRequests) ? item.joinRequests : [],
      waitlist: Array.isArray(item.waitlist) ? item.waitlist : [],
      prizes: Array.isArray(item.prizes) ? item.prizes : [],
      finalStandings: Array.isArray(item.finalStandings) ? item.finalStandings : null,
      participants: Array.isArray(item.participants) ? item.participants : []
    }
  })
  return {
    ...defaultDb(),
    ...raw,
    users: raw.users,
    tournaments,
    banned: Array.isArray(raw.banned) ? raw.banned : [],
    globalAdmins: Array.isArray(raw.globalAdmins) ? [...new Set(raw.globalAdmins.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0 && id !== OWNER_ID))] : [],
    settings: normalizePlatformSettings(raw.settings),
    muted: Array.isArray(raw.muted) ? raw.muted : [],
    announcements: Array.isArray(raw.announcements) ? raw.announcements : [],
    auditLog: Array.isArray(raw.auditLog) ? raw.auditLog.slice(0, 500) : []
  }
}

function listBackupFiles() {
  if (!fs.existsSync(BACKUP_DIR)) return []
  const ids = selectBackupIds(fs.readdirSync(BACKUP_DIR), MAX_BACKUP_FILES).keep
  return ids.map((id) => {
    try {
      const stat = fs.statSync(path.join(BACKUP_DIR, id))
      if (!stat.isFile()) return null
      return { id, size: stat.size, createdAt: stat.mtime.toISOString() }
    } catch { return null }
  }).filter(Boolean)
}

function createBackupFile() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const id = createBackupId(new Date())
  const target = path.join(BACKUP_DIR, id)
  const temporary = path.join(BACKUP_DIR, `.${id}.${process.pid}.tmp`)
  const contents = serializeBackup(db)
  if (Buffer.byteLength(contents, 'utf8') > 100 * 1024 * 1024) {
    throw new Error('Резервная копия превышает допустимый размер 100 МБ')
  }
  try {
    fs.writeFileSync(temporary, contents, { encoding: 'utf8', flag: 'wx' })
    fs.renameSync(temporary, target)
  } catch (error) {
    try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) } catch {}
    throw error
  }
  const retention = selectBackupIds(fs.readdirSync(BACKUP_DIR), MAX_BACKUP_FILES)
  for (const oldId of retention.remove) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, oldId)) }
    catch (error) { console.error('Не удалось удалить старую резервную копию:', oldId, error) }
  }
  const stat = fs.statSync(target)
  return { id, size: stat.size, createdAt: stat.mtime.toISOString() }
}
let db = loadDb()
let postgresStore = null

class AsyncMutex {
  constructor() { this.tail = Promise.resolve() }
  async acquire() {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const previous = this.tail
    this.tail = previous.then(() => gate)
    await previous
    return release
  }
}
const stateMutex = new AsyncMutex()

if (process.env.DATABASE_URL) {
  postgresStore = createPostgresStore({
    connectionString: process.env.DATABASE_URL,
    ssl: String(process.env.DATABASE_SSL || '').toLowerCase() === 'true'
  })
  const initialized = await postgresStore.initialize(db)
  db = initialized.state
  const backupFile = `${DATA_FILE}.pre-postgres.bak`
  if (fs.existsSync(DATA_FILE) && !fs.existsSync(backupFile)) {
    try { fs.copyFileSync(DATA_FILE, backupFile, fs.constants.COPYFILE_EXCL) }
    catch (error) { console.error('Не удалось создать дополнительную копию data.json:', error) }
  }
  if (initialized.migratedFromJson) {
    console.log('Данные из data.json импортированы в PostgreSQL.')
  } else {
    console.log('Загружено актуальное состояние из PostgreSQL.')
  }
  saveDb(db)
} else {
  console.log('DATABASE_URL не задан — используется локальное хранилище data.json.')
}

const sseClients = new Set()
function broadcastUpdate(type = 'update') { const payload = `event: update\ndata: ${JSON.stringify({ type, at: Date.now() })}\n\n`; for (const c of sseClients) { try { c.write(payload) } catch { sseClients.delete(c) } } }
async function commit(type = 'update') {
  if (postgresStore) await postgresStore.save(db)
  saveDb(db)
  broadcastUpdate(type)
}
setInterval(() => { for (const c of sseClients) { try { c.write(': ping\n\n') } catch { sseClients.delete(c) } } }, 25000)
function logAudit(actorId, action, details = {}) { db.auditLog.unshift({ id: crypto.randomUUID(), actorId, action, details, createdAt: new Date().toISOString() }); if (db.auditLog.length > 500) db.auditLog.length = 500 }

function validateInitData(initData) {
  if (!initData) return null
  try {
    const params = new URLSearchParams(initData)
    const hash = params.get('hash')
    const authDate = Number(params.get('auth_date'))
    if (!hash || !/^[a-f0-9]{64}$/i.test(hash) || !Number.isFinite(authDate)) return null
    const now = Math.floor(Date.now() / 1000)
    if (authDate > now + 300 || now - authDate > 24 * 60 * 60) return null
    params.delete('hash')
    const dataCheckString = [...params.entries()].map(([key, value]) => `${key}=${value}`).sort().join('\n')
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest()
    const expected = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest()
    const supplied = Buffer.from(hash, 'hex')
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(expected, supplied)) return null
    const rawUser = params.get('user')
    if (!rawUser) return null
    const tgUser = JSON.parse(rawUser)
    const id = Number(tgUser?.id)
    if (!Number.isSafeInteger(id) || id <= 0) return null
    tgUser.id = id
    return tgUser
  } catch { return null }
}
async function getAuthUser(req) {
  const tg = validateInitData(req.headers['x-telegram-init-data']); if (!tg) return null
  const id = tg.id; const ex = db.users[id]
  const upd = { ...(ex || {}), id, firstName: tg.first_name || '', lastName: tg.last_name || '', username: tg.username || '', photoUrl: tg.photo_url || '', lastSeenAt: new Date().toISOString() }
  const ch = !ex || ex.firstName !== upd.firstName || ex.username !== upd.username || ex.lastName !== upd.lastName || ex.photoUrl !== upd.photoUrl
  db.users[id] = upd; if (ch) { if (postgresStore) await postgresStore.save(db); saveDb(db) } return upd
}
function getRole(uid) { return getUserRole(uid, { ownerId: OWNER_ID, banned: db.banned, globalAdmins: db.globalAdmins || [], tournaments: db.tournaments }) }
function userInfo(uid) { const u = db.users[uid]; return { id: uid, firstName: u?.firstName || `Игрок #${String(uid).slice(-4)}`, username: u?.username || '', photoUrl: u?.photoUrl || '' } }
function enrichTournament(t, vid) {
  if (t.gameType === 'poker') normalizePokerConfig(t)
  const jr = t.joinRequests || []; const mr = jr.find((r) => r.userId === vid)
  const wl = Array.isArray(t.waitlist) ? t.waitlist : []
  const myWaitIndex = wl.findIndex((entry) => Number(entry.userId) === Number(vid))
  const cm = vid === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(vid)) || t.createdBy === vid
  const prizes = Array.isArray(t.prizes) ? t.prizes : []
  const finalStandings = Array.isArray(t.finalStandings) ? t.finalStandings.map((standing) => ({
    ...standing,
    prize: prizes.find((item) => Number(item.place) === Number(standing.place))?.reward || null
  })) : null
  return { ...t, pokerTables: undefined, pokerHistory: undefined, gameEnabled: isGameEnabled(db.settings, t.gameType), prizes, maxPlayers: t.gameType === 'poker' ? (t.pokerConfig?.maxPlayers || MAX_POKER_TOURNAMENT_PLAYERS) : (t.maxPlayers || 50), joinRequests: undefined, waitlist: undefined, gameState: undefined, pokerStacks: undefined, participantsCount: t.participants.length, participantsInfo: t.participants.map(userInfo), adminsInfo: (t.admins || []).map(userInfo), creatorInfo: userInfo(t.createdBy), joinRequestsCount: jr.length, joinRequestsInfo: cm ? jr.map((r) => ({ ...userInfo(r.userId), createdAt: r.createdAt })) : undefined, waitlistCount: wl.length, waitlistInfo: cm ? wl.map((entry) => ({ ...userInfo(entry.userId), createdAt: entry.createdAt })) : undefined, waitlisted: myWaitIndex >= 0, waitlistPosition: myWaitIndex >= 0 ? myWaitIndex + 1 : null, myRequestStatus: mr ? 'pending' : null, joined: t.participants.includes(vid), canManage: cm, isCreator: t.createdBy === vid, finalStandings }
}
function resolveUserQuery(rq) {
  const q = String(rq || '').trim(); if (!q) return null
  if (/^\d+$/.test(q)) { const id = Number(q); if (!db.users[id]) db.users[id] = { id, firstName: `Игрок #${String(id).slice(-4)}`, lastName: '', username: '', photoUrl: '', lastSeenAt: new Date().toISOString() }; return db.users[id] }
  const un = q.replace(/^@/, '').toLowerCase()
  return Object.values(db.users).find((u) => (u.username || '').toLowerCase() === un) || null
}

let timerBusy = false
setInterval(async () => {
  if (timerBusy) return
  timerBusy = true
  const release = await stateMutex.acquire()
  try {
    if (postgresStore) db = await postgresStore.load() || db
    let changed = false
    const now = Date.now()
  for (const tournament of db.tournaments) {
    if (tournament.archivedAt) continue
    if (tournament.status === 'scheduled') {
      try {
        if (startScheduledTournament(tournament, { now, userExists: (pid) => !!db.users[pid] && !db.banned.includes(Number(pid)), enabledGames: db.settings?.enabledGames })) {
          logAudit(tournament.createdBy || OWNER_ID, 'tournament.auto_start', { tournamentId: tournament.id, gameType: tournament.gameType, status: tournament.status })
          changed = true
          if (tournament.status === 'live') continue
        }
      } catch (error) {
        console.error(`Не удалось автоматически запустить турнир ${tournament.id}:`, error)
        tournament.status = 'open'
        logAudit(tournament.createdBy || OWNER_ID, 'tournament.auto_start_failed', { tournamentId: tournament.id })
        changed = true
      }
    }
    if (tournament.gameType === 'poker' && tournament.status === 'live') {
      try {
        if (maybeAutoStartPoker(tournament, (pid) => !!db.users[pid] && !db.banned.includes(Number(pid)), OWNER_ID, now, userInfo)) {
          changed = true
          continue
        }
      } catch (error) {
        console.error(`Ошибка автоматического хода турнира ${tournament.id}:`, error)
      }
    }
    if (tournament.gameType !== 'poker') continue
    const games = Array.isArray(tournament.pokerTables?.tables)
      ? tournament.pokerTables.tables.map((table) => table.gameState).filter(Boolean)
      : [tournament.gameState].filter(Boolean)
    for (const game of games) {
      if (game.phase === 'finished' || !game.currentPlayerId) continue
      if (now - Number(game.turnStartedAt || now) > TURN_TIME_MS) {
        try {
          const player = game.players[game.currentPlayerId]
          if (player && !player.folded && !player.allIn) {
            const toCall = Math.max(0, game.currentBet - player.bet)
            applyPokerAction(tournament, Number(game.currentPlayerId), toCall === 0 ? 'check' : 'fold', undefined, now)
            changed = true
          }
        } catch (error) {
          console.error(`Не удалось обработать таймаут хода в турнире ${tournament.id}:`, error)
        }
      }
    }
  }
    if (changed) await commit('tournaments')
  } catch (error) {
    console.error('Ошибка фоновой обработки турниров:', error)
  } finally {
    release()
    timerBusy = false
  }
}, 1000)

function sendMutationError(res, error, fallback) {
  const conflict = error?.code === 'STATE_REVISION_CONFLICT'
  return sendJson(res, conflict ? 409 : 400, { error: conflict ? error.message : (error?.message || fallback) })
}
function sendBackupError(res, error, fallback) {
  if (error?.code === 'STATE_REVISION_CONFLICT') return sendJson(res, 409, { error: error.message })
  const invalidBackup = error instanceof TypeError || /checksum|unsupported backup|backup file|backup state|backup users|backup tournaments/i.test(String(error?.message || ''))
  return sendJson(res, invalidBackup ? 400 : 500, { error: invalidBackup ? error.message : fallback })
}
function sendJson(res, status, data) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)) }
function readJsonBody(req) { return new Promise((res, rej) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1_000_000) rej(new Error('Body too large')) }); req.on('end', () => { try { res(b ? JSON.parse(b) : {}) } catch { rej(new Error('Invalid JSON')) } }); req.on('error', rej) }) }

const bot = new Bot(BOT_TOKEN)
bot.command('start', async (ctx) => { const fn = ctx.from?.first_name || 'друг'; const kb = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL); await ctx.reply(`Привет, ${fn}! 👋\n\nНажми кнопку ниже, чтобы открыть Mini App.`, { reply_markup: kb }) })
bot.on('message', async (ctx) => { const kb = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL); await ctx.reply('Нажми кнопку ниже 👇', { reply_markup: kb }) })
bot.catch((err) => console.error('Ошибка бота:', err))

const MIME_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf' }

const server = http.createServer(async (req, res) => {
  let releaseStateLock = null
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const pathname = urlObj.pathname
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
      res.write(`event: connected\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`)
      sseClients.add(res); req.on('close', () => sseClients.delete(res)); return
    }
    if (pathname.startsWith('/api/')) {
      releaseStateLock = await stateMutex.acquire()
      if (postgresStore) db = await postgresStore.load() || db
      const user = await getAuthUser(req)
      if (pathname === '/api/me' && req.method === 'GET') {
        if (!user) return sendJson(res, 200, { authenticated: false, role: 'guest', user: null, isOwner: false, ownerId: OWNER_ID })
        return sendJson(res, 200, { authenticated: true, role: getRole(user.id), isOwner: user.id === OWNER_ID, ownerId: OWNER_ID, user })
      }
      if (!user) return sendJson(res, 401, { error: 'Требуется авторизация' })
      const role = getRole(user.id); if (role === 'banned') return sendJson(res, 403, { error: 'Доступ ограничен' })

      if (pathname === '/api/announcements' && req.method === 'GET') return sendJson(res, 200, { announcements: db.announcements.slice(0, 20) })
      if (pathname === '/api/announcements' && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const b = await readJsonBody(req); const text = String(b.text || '').trim(); if (!text) return sendJson(res, 400, { error: 'Пустой текст' })
        const a = { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() }
        db.announcements.unshift(a); logAudit(user.id, 'announcement.create', { id: a.id }); await commit('announcements'); return sendJson(res, 201, { announcement: a })
      }
      const adm = pathname.match(/^\/api\/announcements\/([^/]+)$/)
      if (adm && req.method === 'DELETE') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const id = decodeURIComponent(adm[1]); db.announcements = db.announcements.filter((a) => a.id !== id); logAudit(user.id, 'announcement.delete', { id }); await commit('announcements'); return sendJson(res, 200, { ok: true })
      }
      if (pathname === '/api/tournaments' && req.method === 'GET') {
        const list = db.tournaments
          .filter((t) => {
            if (t.archivedAt) return false
            const canManage = user.id === OWNER_ID || t.createdBy === user.id || (Array.isArray(t.admins) && t.admins.includes(user.id))
            // A global tournament-admin role must not expose every private tournament.
            return canViewTournament(t, user.id, OWNER_ID) && (t.status !== 'draft' || canManage)
          })
          .map((t) => enrichTournament(t, user.id))
        return sendJson(res, 200, { tournaments: list })
      }
      if (pathname === '/api/tournaments' && req.method === 'POST') {
        if (!canCreateTournament(user.id, OWNER_ID, db.globalAdmins || [])) return sendJson(res, 403, { error: 'Создавать турниры может только владелец или глобальный администратор' })
        const b = await readJsonBody(req); const title = String(b.title || '').trim(); if (!title) return sendJson(res, 400, { error: 'Укажите название' })
        const gt = ['poker', 'durak', 'wheel'].includes(b.gameType) ? b.gameType : 'wheel'; const vis = b.visibility === 'private' ? 'private' : 'public'
        if (!isGameEnabled(db.settings, gt)) return sendJson(res, 403, { error: 'Этот игровой режим временно отключён владельцем' })
        const parsedStart = b.startAt ? new Date(b.startAt) : new Date()
        if (Number.isNaN(parsedStart.getTime())) return sendJson(res, 400, { error: 'Некорректная дата начала турнира' })
        const prizes = normalizePlaceRewards(b.prizes, gt)
        const rules = normalizeTournamentRules(b.rules)
        const description = normalizeTournamentDescription(b.description)
        const rawPokerConfig = b.pokerConfig && typeof b.pokerConfig === 'object' ? b.pokerConfig : {}
        const pokerConfig = {
          startingStack: rawPokerConfig.startingStack == null ? 1000 : Number(rawPokerConfig.startingStack),
          smallBlind: rawPokerConfig.smallBlind == null ? 10 : Number(rawPokerConfig.smallBlind),
          bigBlind: rawPokerConfig.bigBlind == null ? 20 : Number(rawPokerConfig.bigBlind),
          maxPlayers: MAX_POKER_TOURNAMENT_PLAYERS
        }
        if (gt === 'poker' && (!Number.isSafeInteger(pokerConfig.startingStack) || pokerConfig.startingStack < 1 || pokerConfig.startingStack > 1000000 || !Number.isSafeInteger(pokerConfig.smallBlind) || pokerConfig.smallBlind < 1 || pokerConfig.smallBlind > 1000000 || !Number.isSafeInteger(pokerConfig.bigBlind) || pokerConfig.bigBlind < 2 || pokerConfig.bigBlind > 1000000 || pokerConfig.smallBlind >= pokerConfig.bigBlind)) {
          return sendJson(res, 400, { error: 'Проверьте стек и блайнды: все значения должны быть целыми положительными числами, малый блайнд меньше большого' })
        }
        const t = { id: crypto.randomUUID(), title, description, rules, prizes, gameType: gt, status: parsedStart.getTime() > Date.now() ? 'scheduled' : 'open', visibility: vis, joinRequests: [], startAt: parsedStart.toISOString(), endAt: null, createdBy: user.id, admins: [], participants: [], createdAt: new Date().toISOString(), maxPlayers: gt === 'poker' ? MAX_POKER_TOURNAMENT_PLAYERS : gt === 'durak' ? 6 : 50, pokerConfig, pokerStacks: null, gameState: null, finalStandings: null }
        db.tournaments.unshift(t); logAudit(user.id, 'tournament.create', { tournamentId: t.id, title }); await commit('tournaments'); return sendJson(res, 201, { tournament: enrichTournament(t, user.id) })
      }
      const stm = pathname.match(/^\/api\/tournaments\/([^/]+)\/status$/)
      if (stm && req.method === 'PATCH') {
        const id = decodeURIComponent(stm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        const canManage = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!canManage) return sendJson(res, 403, { error: 'Нет прав' })
        const b = await readJsonBody(req)
        const allowed = ['draft', 'scheduled', 'open', 'live', 'finished', 'cancelled']
        if (!allowed.includes(b.status)) return sendJson(res, 400, { error: 'Недопустимый статус' })
        if (t.status === 'finished') return sendJson(res, 400, { error: 'Завершённый турнир нельзя запустить повторно' })

        if (b.status === 'live') {
          if (!isGameEnabled(db.settings, t.gameType)) return sendJson(res, 403, { error: 'Этот игровой режим временно отключён владельцем' })
          if (t.status === 'live') return sendJson(res, 409, { error: 'Турнир уже запущен' })
          if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Сначала откройте регистрацию' })
          if (t.gameType === 'durak') {
            if (t.participants.length < 2 || t.participants.length > 6) return sendJson(res, 400, { error: 'Для запуска «Дурака» нужно от 2 до 6 участников' })
            try { t.gameState = createDurakGame(t.participants) } catch (error) { return sendJson(res, 400, { error: error.message || 'Не удалось начать игру' }) }
          }
          if (t.gameType === 'wheel') {
            if (t.participants.length < 2 || t.participants.length > 50) return sendJson(res, 400, { error: 'Для запуска колеса нужно от 2 до 50 участников' })
            try { t.gameState = createWheelGame(t.participants) } catch (error) { return sendJson(res, 400, { error: error.message || 'Не удалось запустить колесо' }) }
          }
          if (t.gameType === 'poker') {
            normalizePokerConfig(t)
            if (t.participants.length < 2) return sendJson(res, 400, { error: 'Для запуска покера нужно минимум 2 участника' })
            if (t.participants.length > MAX_POKER_TOURNAMENT_PLAYERS) return sendJson(res, 400, { error: `В турнире может быть не более ${MAX_POKER_TOURNAMENT_PLAYERS} игроков` })
            try {
              initializePokerStacks(t)
              startPokerTournament(t, (pid) => !!db.users[pid] && !db.banned.includes(Number(pid)))
            } catch (error) { return sendJson(res, 400, { error: error.message || 'Не удалось начать раздачу' }) }
          }
          t.status = 'live'
        } else if (b.status === 'finished') {
          if ((t.gameType === 'durak' || t.gameType === 'wheel') && t.status === 'live' && t.gameState?.phase !== 'finished') return sendJson(res, 400, { error: 'Игра ещё не завершена. Используйте отмену турнира для досрочной остановки.' })
          if (t.gameType === 'poker') {
            const pokerGames = Array.isArray(t.pokerTables?.tables) ? t.pokerTables.tables.map((table) => table.gameState).filter(Boolean) : [t.gameState].filter(Boolean)
            if (!pokerGames.some((game) => Number(game.handNumber))) return sendJson(res, 400, { error: 'Турнир ещё не начался. Для остановки используйте отмену.' })
            if (pokerGames.some((game) => game.phase !== 'finished')) {
              t.finishRequested = true
              logAudit(user.id, 'tournament.finish_requested', { tournamentId: t.id })
              await commit('tournaments')
              return sendJson(res, 202, { finishRequested: true, message: 'Турнир завершится после текущей раздачи', tournament: enrichTournament(t, user.id) })
            }
            updateStacksFromGame(t)
            finalizePokerTournament(t, user.id, userInfo)
          } else {
            t.status = 'finished'
            t.endAt = new Date().toISOString()
            if (!t.finalStandings) {
              const standings = t.participants.map((pid) => ({ ...userInfo(pid), stack: 0 }))
              standings.forEach((standing, index) => { standing.place = index + 1 })
              t.finalStandings = standings
            }
          }
        } else if (b.status === 'cancelled') {
          t.status = 'cancelled'
          t.endAt = new Date().toISOString()
        } else {
          if (t.status === 'live') return sendJson(res, 400, { error: 'Нельзя вернуть запущенный турнир к регистрации' })
          if (b.status === 'open' && (t.status === 'draft' || t.status === 'scheduled')) t.status = 'open'
          else if (b.status === 'scheduled' && (t.status === 'draft' || t.status === 'open')) t.status = 'scheduled'
          else if (b.status !== t.status) return sendJson(res, 400, { error: 'Недопустимый переход статуса' })
        }
        logAudit(user.id, 'tournament.status', { tournamentId: t.id, status: t.status })
        await commit(t.gameType === 'poker' && t.status === 'live' ? 'poker' : 'tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const jm = pathname.match(/^\/api\/tournaments\/([^/]+)\/join$/)
      if (jm && req.method === 'POST') {
        const id = decodeURIComponent(jm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!isGameEnabled(db.settings, t.gameType)) return sendJson(res, 400, { error: 'Регистрация в этот игровой режим временно отключена' })
        if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Запись закрыта' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (t.visibility === 'private' && !cm) return sendJson(res, 403, { error: 'Закрытый турнир. Подайте заявку.' })
        t.waitlist = Array.isArray(t.waitlist) ? t.waitlist : []
        const capacity = tournamentCapacity(t, MAX_POKER_TOURNAMENT_PLAYERS)
        const promotedIds = []
        while (t.participants.length < capacity && t.waitlist.length) {
          const promotedId = promoteFromWaitlist(t, { pokerMax: MAX_POKER_TOURNAMENT_PLAYERS, eligible: (uid) => !db.banned.includes(uid), canPromote: (item) => isGameEnabled(db.settings, item.gameType) })
          if (!promotedId) break
          promotedIds.push(promotedId)
        }
        for (const promotedId of promotedIds) {
          logAudit(user.id, 'tournament.waitlist.promote', { tournamentId: t.id, targetId: promotedId })
          void bot.api.sendMessage(promotedId, `Освободилось место в турнире «${t.title}». Вы автоматически зарегистрированы.`).catch(() => {})
        }
        if (!t.participants.includes(user.id) && t.participants.length >= capacity) {
          if (t.visibility !== 'public') return sendJson(res, 400, { error: 'Свободных мест в закрытом турнире больше нет' })
          const queued = addToWaitlist(t, user.id)
          logAudit(user.id, queued.added ? 'tournament.waitlist.join' : 'tournament.waitlist.already', { tournamentId: t.id, position: queued.position })
          await commit('waitlist')
          return sendJson(res, 202, { waitlisted: true, position: queued.position, tournament: enrichTournament(t, user.id) })
        }
        if (!t.participants.includes(user.id)) {
          removeFromWaitlist(t, user.id)
          t.participants.push(user.id)
          logAudit(user.id, 'tournament.join', { tournamentId: t.id })
        }
        await commit('tournaments')
        return sendJson(res, 200, { waitlisted: false, tournament: enrichTournament(t, user.id) })
      }
      const apm = pathname.match(/^\/api\/tournaments\/([^/]+)\/apply$/)
      if (apm && req.method === 'POST') {
        const id = decodeURIComponent(apm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!isGameEnabled(db.settings, t.gameType)) return sendJson(res, 400, { error: 'Регистрация в этот игровой режим временно отключена' })
        if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Запись закрыта' })
        if (t.visibility !== 'private') return sendJson(res, 400, { error: 'Открытый турнир, вступайте напрямую' })
        if (t.participants.includes(user.id)) return sendJson(res, 400, { error: 'Вы уже участник' })
        t.joinRequests = t.joinRequests || []
        if (t.joinRequests.some((r) => r.userId === user.id)) return sendJson(res, 400, { error: 'Заявка уже отправлена' })
        const maxPlayers = t.gameType === 'poker' ? MAX_POKER_TOURNAMENT_PLAYERS : Number(t.maxPlayers) || 50
        if (t.participants.length + t.joinRequests.length >= maxPlayers) return sendJson(res, 400, { error: 'Свободных мест больше нет' })
        t.joinRequests.push({ userId: user.id, createdAt: new Date().toISOString() }); logAudit(user.id, 'tournament.apply', { tournamentId: t.id }); await commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const rqm = pathname.match(/^\/api\/tournaments\/([^/]+)\/requests\/([^/]+)\/(approve|reject)$/)
      if (rqm && req.method === 'POST') {
        const id = decodeURIComponent(rqm[1]); const tid = Number(decodeURIComponent(rqm[2])); const act = rqm[3]
        const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!cm) return sendJson(res, 403, { error: 'Нет прав' })
        if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Регистрация уже закрыта' })
        const maxPlayers = t.gameType === 'poker' ? MAX_POKER_TOURNAMENT_PLAYERS : Number(t.maxPlayers) || 50
        if (act === 'approve' && !isGameEnabled(db.settings, t.gameType)) return sendJson(res, 400, { error: 'Регистрация в этот игровой режим временно отключена' })
        if (act === 'approve' && !t.participants.includes(tid) && t.participants.length >= maxPlayers) return sendJson(res, 400, { error: 'Нет свободных мест' })
        t.joinRequests = (t.joinRequests || []).filter((r) => r.userId !== tid)
        if (act === 'approve') { if (!t.participants.includes(tid)) t.participants.push(tid); logAudit(user.id, 'tournament.request.approve', { tournamentId: id, targetId: tid }) }
        else logAudit(user.id, 'tournament.request.reject', { tournamentId: id, targetId: tid })
        await commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const km = pathname.match(/^\/api\/tournaments\/([^/]+)\/kick$/)
      if (km && req.method === 'POST') {
        const id = decodeURIComponent(km[1]); const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!cm) return sendJson(res, 403, { error: 'Нет прав' })
        const b = await readJsonBody(req); const tid = Number(b.userId); if (!tid) return sendJson(res, 400, { error: 'Неверный ID' })
        if (tid === OWNER_ID) return sendJson(res, 400, { error: 'Нельзя кикнуть владельца' })
        if (t.status !== 'live') {
          const wasParticipant = t.participants.includes(tid)
          t.participants = t.participants.filter((uid) => uid !== tid)
          if (wasParticipant) {
            const promotedId = promoteFromWaitlist(t, { pokerMax: MAX_POKER_TOURNAMENT_PLAYERS, eligible: (uid) => !db.banned.includes(uid) })
            if (promotedId) {
              logAudit(user.id, 'tournament.waitlist.promote', { tournamentId: t.id, targetId: promotedId })
              void bot.api.sendMessage(promotedId, `Освободилось место в турнире «${t.title}». Вы автоматически зарегистрированы.`).catch(() => {})
            }
          }
        }
        removeFromWaitlist(t, tid)
        t.admins = (t.admins || []).filter((uid) => uid !== tid)
        t.joinRequests = (t.joinRequests || []).filter((r) => r.userId !== tid)
        if (t.gameType === 'poker' && t.status === 'live') {
          t.pokerStacks = t.pokerStacks || {}
          const tableStates = Array.isArray(t.pokerTables?.tables) ? t.pokerTables.tables : []
          const singlePlayer = t.gameState?.players?.[tid]
          const hasActiveHand = (singlePlayer && t.gameState.phase !== 'finished') ||
            tableStates.some((table) => table.gameState?.players?.[tid] && table.gameState.phase !== 'finished')
          if (hasActiveHand) forceFoldPlayer(t, tid, Date.now(), true)
          t.pokerStacks[tid] = 0
          if (singlePlayer) { singlePlayer.stack = 0; singlePlayer.folded = true }
          for (const table of tableStates) {
            const player = table.gameState?.players?.[tid]
            if (player) { player.stack = 0; player.folded = true }
          }
        } else if (t.pokerStacks) delete t.pokerStacks[tid]
        logAudit(user.id, 'tournament.kick', { tournamentId: t.id, targetId: tid }); await commit('tournaments'); return sendJson(res, 200, { ok: true })
      }
      const lvm = pathname.match(/^\/api\/tournaments\/([^/]+)\/leave$/)
      if (lvm && req.method === 'POST') {
        const id = decodeURIComponent(lvm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        const wasParticipant = t.participants.includes(user.id)
        if (wasParticipant && (t.status === 'live' || t.status === 'finished')) return sendJson(res, 400, { error: 'Нельзя выйти из уже начавшегося турнира' })
        const wasWaitlisted = removeFromWaitlist(t, user.id)
        if (!wasParticipant && !wasWaitlisted) return sendJson(res, 400, { error: 'Вы не зарегистрированы и не находитесь в очереди' })
        if (wasParticipant) {
          t.participants = t.participants.filter((uid) => uid !== user.id)
          const promotedId = promoteFromWaitlist(t, { pokerMax: MAX_POKER_TOURNAMENT_PLAYERS, eligible: (uid) => !db.banned.includes(uid) })
          if (promotedId) {
            logAudit(user.id, 'tournament.waitlist.promote', { tournamentId: t.id, targetId: promotedId })
            void bot.api.sendMessage(promotedId, `Освободилось место в турнире «${t.title}». Вы автоматически зарегистрированы.`).catch(() => {})
          }
        }
        logAudit(user.id, wasParticipant ? 'tournament.leave' : 'tournament.waitlist.leave', { tournamentId: t.id })
        await commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id), wasWaitlisted })
      }
      const adm2 = pathname.match(/^\/api\/tournaments\/([^/]+)\/admins$/)
      if (adm2 && req.method === 'PATCH') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const id = decodeURIComponent(adm2[1]); const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        const b = await readJsonBody(req); const act = b.action === 'remove' ? 'remove' : 'add'; const tg = resolveUserQuery(b.query)
        if (!tg) return sendJson(res, 404, { error: 'Пользователь не найден' })
        if (tg.id === OWNER_ID) return sendJson(res, 400, { error: 'Владелец не нуждается' })
        t.admins = t.admins || []
        if (act === 'add') { if (!t.admins.includes(tg.id)) t.admins.push(tg.id); logAudit(user.id, 'tournament.admin.add', { tournamentId: t.id, targetId: tg.id }) }
        else { t.admins = t.admins.filter((x) => x !== tg.id); logAudit(user.id, 'tournament.admin.remove', { tournamentId: t.id, targetId: tg.id }) }
        await commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const restoreMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/restore$/)
      if (restoreMatch && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Восстановить турнир может только владелец' })
        const id = decodeURIComponent(restoreMatch[1])
        const t = db.tournaments.find((item) => item.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const result = restoreTournament(t)
        if (!result.ok) return sendJson(res, 400, { error: result.error })
        logAudit(user.id, 'tournament.restore', { tournamentId: id, title: t.title })
        await commit('tournaments')
        return sendJson(res, 200, { ok: true, tournament: enrichTournament(t, user.id) })
      }
      const permanentMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/permanent$/)
      if (permanentMatch && req.method === 'DELETE') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Окончательно удалить турнир может только владелец' })
        const id = decodeURIComponent(permanentMatch[1])
        const result = permanentlyDeleteArchivedTournament(db.tournaments, id)
        if (!result.ok) return sendJson(res, result.code === 'not_found' ? 404 : 400, { error: result.error })
        logAudit(user.id, 'tournament.delete_permanent', { tournamentId: id, title: result.tournament.title })
        await commit('tournaments')
        return sendJson(res, 200, { ok: true })
      }
      const dm = pathname.match(/^\/api\/tournaments\/([^/]+)$/)
      if (dm && req.method === 'DELETE') {
        const id = decodeURIComponent(dm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t || t.archivedAt) return sendJson(res, 404, { error: 'Турнир не найден' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!cm) return sendJson(res, 403, { error: 'Нет прав' })
        const result = archiveTournament(t, user.id)
        if (!result.ok) return sendJson(res, 400, { error: result.error })
        logAudit(user.id, 'tournament.archive', { tournamentId: id, title: t.title })
        await commit('tournaments')
        return sendJson(res, 200, { ok: true, archived: true })
      }
      const lbm = pathname.match(/^\/api\/tournaments\/([^/]+)\/lobby$/)
      if (lbm && req.method === 'GET') {
        const id = decodeURIComponent(lbm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Лобби только для покера' })
        const pokerConfig = normalizePokerConfig(t)
        updateStacksFromGame(t)
        const stacks = t.pokerStacks || {}
        const viewerTable = getPokerTableForPlayer(t, user.id)
        const gs = viewerTable?.gameState || t.gameState || null
        const gameTables = Array.isArray(t.pokerTables?.tables) ? t.pokerTables.tables : [{
          id: 'table-1', name: 'Стол №1', playerIds: t.participants || [], gameState: t.gameState || null
        }]
        const tablePlayers = new Map()
        for (const table of gameTables) {
          for (const [pid, player] of Object.entries(table.gameState?.players || {})) tablePlayers.set(Number(pid), player)
        }
        const lb = t.participants.map((pid) => {
          const u = userInfo(pid); const st = Number(stacks[pid] ?? pokerConfig.startingStack) || 0
          const player = tablePlayers.get(Number(pid))
          let status = 'active'
          if (st <= 0) status = 'eliminated'
          else if (player?.folded) status = 'folded'
          return { ...u, stack: st, status }
        }).sort((a, b) => b.stack - a.stack)
        const tables = gameTables.map((table, index) => {
          const game = table.gameState
          const playerIds = Array.isArray(table.playerIds) ? table.playerIds : Object.keys(game?.players || {}).map(Number)
          return {
            id: table.id || `table-${index + 1}`,
            name: table.name || `Стол №${index + 1}`,
            status: t.status === 'live' ? (game && game.phase !== 'finished' ? 'hand_in_progress' : 'active') : 'waiting',
            playersCount: playerIds.filter((pid) => (stacks[pid] ?? pokerConfig.startingStack) > 0).length,
            maxSeats: MAX_POKER_PLAYERS,
            smallBlind: pokerConfig.smallBlind,
            bigBlind: pokerConfig.bigBlind,
            finalTable: !!t.pokerTables?.finalTable,
          }
        })
        return sendJson(res, 200, {
          tournament: enrichTournament(t, user.id), tables, leaderboard: lb, pokerConfig,
          maxPlayers: pokerConfig.maxPlayers,
          activeHand: gs ? { handNumber: gs.handNumber || 1, phase: gs.phase, pot: gs.pot, currentPlayerId: gs.currentPlayerId } : null,
          tableId: viewerTable?.id || null, tableName: viewerTable?.name || null,
          remainingWithChips: t.participants.filter((pid) => (stacks[pid] ?? 0) > 0).length
        })
      }
      const dsm = pathname.match(/^\/api\/tournaments\/([^/]+)\/durak\/state$/)
      if (dsm && req.method === 'GET') {
        const id = decodeURIComponent(dsm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'durak') return sendJson(res, 400, { error: 'Это не турнир по «Дураку»' })
        return sendJson(res, 200, { gameState: t.gameState ? getDurakPublicState(t.gameState, user.id) : null })
      }
      const dam = pathname.match(/^\/api\/tournaments\/([^/]+)\/durak\/action$/)
      if (dam && req.method === 'POST') {
        const id = decodeURIComponent(dam[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!t.participants.includes(user.id)) return sendJson(res, 403, { error: 'Вы не участник этого турнира' })
        if (t.gameType !== 'durak') return sendJson(res, 400, { error: 'Это не турнир по «Дураку»' })
        if (t.status !== 'live' || !t.gameState) return sendJson(res, 400, { error: 'Игра не запущена' })
        const b = await readJsonBody(req)
        try {
          if (b.action === 'play') playDurakCard(t.gameState, user.id, String(b.cardId || ''), b.targetIndex == null ? null : Number(b.targetIndex))
          else if (b.action === 'pass') passDurakTurn(t.gameState, user.id)
          else if (b.action === 'take') takeDurakCards(t.gameState, user.id)
          else return sendJson(res, 400, { error: 'Неизвестное действие' })
          if (t.gameState.phase === 'finished') {
            t.status = 'finished'
            t.endAt = new Date().toISOString()
            const winners = t.gameState.winnerIds || []
            t.finalStandings = winners.map((pid) => ({ ...userInfo(pid), stack: 0, place: 1 }))
            if (t.gameState.loserId != null) t.finalStandings.push({ ...userInfo(t.gameState.loserId), stack: 0, place: winners.length + 1 })
            logAudit(user.id, 'durak.finish', { tournamentId: t.id, loserId: t.gameState.loserId })
          }
          logAudit(user.id, 'durak.action', { tournamentId: t.id, action: b.action })
          await commit('durak')
          return sendJson(res, 200, { ok: true, gameState: getDurakPublicState(t.gameState, user.id) })
        } catch (error) { return sendMutationError(res, error, 'Действие не выполнено') }
      }
      const wsm = pathname.match(/^\/api\/tournaments\/([^/]+)\/wheel\/state$/)
      if (wsm && req.method === 'GET') {
        const id = decodeURIComponent(wsm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'wheel') return sendJson(res, 400, { error: 'Это не турнир колеса фортуны' })
        return sendJson(res, 200, { gameState: t.gameState ? getWheelPublicState(t.gameState) : null })
      }
      const wsm2 = pathname.match(/^\/api\/tournaments\/([^/]+)\/wheel\/spin$/)
      if (wsm2 && req.method === 'POST') {
        const id = decodeURIComponent(wsm2[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!t.participants.includes(user.id)) return sendJson(res, 403, { error: 'Вы не участник этого турнира' })
        if (t.gameType !== 'wheel') return sendJson(res, 400, { error: 'Это не турнир колеса фортуны' })
        if (t.status !== 'live' || !t.gameState) return sendJson(res, 400, { error: 'Колесо не запущено' })
        try {
          const spin = spinWheel(t.gameState, user.id)
          if (t.gameState.phase === 'finished') {
            t.status = 'finished'
            t.endAt = new Date().toISOString()
            t.finalStandings = getWheelStandings(t.gameState).map((standing) => ({
              ...userInfo(standing.id), stack: standing.points, points: standing.points, place: standing.place
            }))
            logAudit(user.id, 'wheel.finish', { tournamentId: t.id, winnerIds: t.finalStandings.filter((standing) => standing.place === 1).map((standing) => standing.id) })
          }
          logAudit(user.id, 'wheel.spin', { tournamentId: t.id, points: spin.points, segmentIndex: spin.segmentIndex })
          await commit('wheel')
          return sendJson(res, 200, { ok: true, gameState: getWheelPublicState(t.gameState) })
        } catch (error) { return sendMutationError(res, error, 'Не удалось прокрутить колесо') }
      }
      const phm = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/history$/)
      if (phm && req.method === 'GET') {
        const t = db.tournaments.find((item) => item.id === decodeURIComponent(phm[1]) && !item.archivedAt)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'История доступна только для покера' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        const rawLimit = Number(urlObj.searchParams.get('limit') || 50)
        const limit = Number.isSafeInteger(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 50
        const rawOffset = Number(urlObj.searchParams.get('offset') || 0)
        const offset = Number.isSafeInteger(rawOffset) ? Math.max(0, rawOffset) : 0
        const tableId = String(urlObj.searchParams.get('tableId') || '').trim()
        const allHands = Array.isArray(t.pokerHistory) ? t.pokerHistory : []
        const filtered = tableId ? allHands.filter((hand) => hand.tableId === tableId) : allHands
        const hands = filtered.slice(offset, offset + limit).map((hand) => ({
          ...hand,
          players: (hand.players || []).map((player) => ({ ...userInfo(Number(player.id)), ...player })),
          actions: (hand.actions || []).map((action) => ({
            ...action,
            player: userInfo(Number(action.playerId)),
          })),
        }))
        return sendJson(res, 200, { hands, total: filtered.length, offset, nextOffset: offset + hands.length, hasMore: offset + hands.length < filtered.length })
      }

      const psm = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/state$/)
      if (psm && req.method === 'GET') {
        const id = decodeURIComponent(psm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        const viewerTable = getPokerTableForPlayer(t, user.id)
        const gs = viewerTable?.gameState || t.gameState
        const pokerConfig = normalizePokerConfig(t)
        if (!gs) return sendJson(res, 200, { gameState: null, tableId: viewerTable?.id || null, tableName: viewerTable?.name || null, tableIndex: viewerTable?.index ?? 0, tableCount: viewerTable?.count ?? 1, finalTable: !!viewerTable?.finalTable })
        const myId = user.id; const mp = gs.players[myId]; const sh = gs.phase === 'finished'
        const hnames = {}; if (gs.showdownHands) for (const pid of Object.keys(gs.showdownHands)) hnames[pid] = gs.showdownHands[pid].name
        const players = Object.keys(gs.players).map((pid) => {
          const p = gs.players[pid]; const u = userInfo(Number(pid))
          let c = null; if ((sh && !p.folded) || Number(pid) === myId) c = p.cards; else if (gs.showdownHands && gs.showdownHands[pid]) c = p.cards
          return { ...u, stack: p.stack, bet: p.bet, folded: p.folded, cards: c, allIn: !!p.allIn, isCurrent: gs.currentPlayerId === Number(pid), isDealer: gs.dealerId === Number(pid), isSB: gs.sbId === Number(pid), isBB: gs.bbId === Number(pid), lastAction: p.lastAction || null, canRaise: p.canRaise !== false }
        })
        const stacks = t.pokerStacks || {}
        const remainingWithChips = t.participants.filter((pid) => (stacks[pid] || 0) > 0).length
        const totalParticipants = t.participants.length
        const myBet = mp ? mp.bet : 0
        return sendJson(res, 200, { gameState: {
          phase: gs.phase, communityCards: gs.communityCards, pot: gs.pot, currentBet: gs.currentBet,
          currentPlayerId: gs.currentPlayerId, turnStartedAt: gs.turnStartedAt, turnLimitMs: TURN_TIME_MS,
          minRaiseTo: gs.currentBet + (gs.lastFullRaiseSize || pokerConfig.bigBlind),
          smallBlind: pokerConfig.smallBlind, bigBlind: pokerConfig.bigBlind,
          winners: gs.winners, winAmounts: gs.winAmounts || {}, handNames: hnames,
          handNumber: gs.handNumber || 1, finishedAt: gs.finishedAt, myCards: mp ? mp.cards : [],
          myTurn: gs.currentPlayerId === myId, myFolded: mp ? mp.folded : false,
          myAllIn: mp ? !!mp.allIn : false, myBet, remainingWithChips, totalParticipants, players,
          tableId: viewerTable?.id || 'table-1', tableName: viewerTable?.name || 'Стол №1',
          tableIndex: viewerTable?.index ?? 0, tableCount: viewerTable?.count ?? 1,
          finalTable: !!viewerTable?.finalTable,
        } })
      }
      const pam = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/action$/)
      if (pam && req.method === 'POST') {
        const id = decodeURIComponent(pam[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!canViewTournament(t, user.id, OWNER_ID)) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (!t.participants.includes(user.id)) return sendJson(res, 403, { error: 'Вы не участник этого турнира' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Не покер' })
        if (t.status !== 'live') return sendJson(res, 400, { error: 'Турнир не идёт' })
        const b = await readJsonBody(req); const act = String(b.action || ''); const amt = b.amount !== undefined ? Number(b.amount) : undefined
        try { applyPokerAction(t, user.id, act, amt); await commit('poker'); return sendJson(res, 200, { ok: true }) } catch (e) { return sendMutationError(res, e, 'Действие не выполнено') }
      }
      const pst = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/start$/)
      if (pst && req.method === 'POST') {
        const id = decodeURIComponent(pst[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Не покер' })
        const canManage = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!canManage) return sendJson(res, 403, { error: 'Нет прав' })
        if (t.status !== 'live') return sendJson(res, 400, { error: 'Турнир должен быть в статусе «Идёт»' })
        if ((t.gameState && t.gameState.phase !== 'finished') || (t.pokerTables?.tables || []).some((table) => table.gameState && table.gameState.phase !== 'finished')) return sendJson(res, 400, { error: 'На одном из столов ещё идёт раздача' })
        try {
          initializePokerStacks(t)
          startPokerTournament(t, (pid) => !!db.users[pid] && !db.banned.includes(Number(pid)))
          logAudit(user.id, 'poker.start', { tournamentId: t.id })
          await commit('poker')
          return sendJson(res, 200, { ok: true })
        } catch (e) { return sendJson(res, 400, { error: e.message }) }
      }
      if (pathname === '/api/owner/admins' && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец может назначать глобальных администраторов' })
        const b = await readJsonBody(req)
        const action = b.action
        if (!['add', 'remove'].includes(action)) return sendJson(res, 400, { error: 'Недопустимое действие' })
        const target = resolveUserQuery(b.query || b.userId)
        if (!target) return sendJson(res, 404, { error: 'Пользователь не найден' })
        if (target.id === OWNER_ID) return sendJson(res, 400, { error: 'Владелец не может быть назначен администратором' })
        db.globalAdmins = Array.isArray(db.globalAdmins) ? db.globalAdmins : []
        if (action === 'add') {
          if (db.banned.includes(target.id)) return sendJson(res, 400, { error: 'Сначала снимите блокировку с пользователя' })
          if (!db.globalAdmins.includes(target.id)) db.globalAdmins.push(target.id)
          logAudit(user.id, 'global_admin.add', { targetId: target.id })
        } else {
          db.globalAdmins = db.globalAdmins.filter((id) => id !== target.id)
          logAudit(user.id, 'global_admin.remove', { targetId: target.id })
        }
        await commit('admins')
        return sendJson(res, 200, { ok: true, globalAdmins: db.globalAdmins })
      }
      if (pathname === '/api/owner/backups' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        return sendJson(res, 200, { backups: listBackupFiles(), storage: postgresStore ? 'postgresql' : 'json' })
      }
      if (pathname === '/api/owner/backups' && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        try {
          const backup = createBackupFile()
          logAudit(user.id, 'backup.create', { backupId: backup.id, size: backup.size })
          await commit('backups')
          return sendJson(res, 201, { ok: true, backup, backups: listBackupFiles() })
        } catch (error) {
          console.error('Ошибка создания резервной копии:', error)
          return sendBackupError(res, error, 'Не удалось создать резервную копию')
        }
      }
      const backupRestoreMatch = pathname.match(/^\/api\/owner\/backups\/([^/]+)\/restore$/)
      if (backupRestoreMatch && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const id = decodeURIComponent(backupRestoreMatch[1])
        if (!isValidBackupId(id)) return sendJson(res, 400, { error: 'Некорректный идентификатор копии' })
        const filename = path.join(BACKUP_DIR, id)
        if (!fs.existsSync(filename)) return sendJson(res, 404, { error: 'Резервная копия не найдена' })
        try {
          const stat = fs.statSync(filename)
          if (!stat.isFile() || stat.size > 100 * 1024 * 1024) return sendJson(res, 413, { error: 'Резервная копия слишком большая' })
          const restored = parseBackup(fs.readFileSync(filename, 'utf8'))
          const restoredDb = normalizeRestoredDatabase(restored.state)
          const currentOwner = db.users[user.id]
          if (currentOwner && !restoredDb.users[user.id]) restoredDb.users[user.id] = currentOwner
          const safetyBackup = createBackupFile()
          db = restoredDb
          logAudit(user.id, 'backup.restore', {
            backupId: id,
            backupCreatedAt: restored.createdAt,
            safetyBackupId: safetyBackup.id
          })
          await commit('restore')
          return sendJson(res, 200, {
            ok: true,
            restoredBackup: id,
            restoredAt: restored.createdAt,
            safetyBackup
          })
        } catch (error) {
          console.error('Ошибка восстановления резервной копии:', error)
          return sendBackupError(res, error, 'Не удалось восстановить резервную копию')
        }
      }
      if (pathname === '/api/owner/game-settings' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        return sendJson(res, 200, { settings: normalizePlatformSettings(db.settings) })
      }
      if (pathname === '/api/owner/game-settings' && req.method === 'PATCH') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const b = await readJsonBody(req)
        const result = updateGameAvailability(db.settings, b.gameType, b.enabled)
        if (!result.ok) return sendJson(res, 400, { error: result.error })
        db.settings = result.settings
        logAudit(user.id, 'game.availability', { gameType: b.gameType, enabled: b.enabled })
        const promotedPlayers = []
        if (b.enabled) {
          for (const tournament of db.tournaments) {
            if (tournament.archivedAt || tournament.gameType !== b.gameType || tournament.visibility === 'private' || !['open', 'scheduled'].includes(tournament.status)) continue
            tournament.waitlist = Array.isArray(tournament.waitlist) ? tournament.waitlist : []
            while ((tournament.participants || []).length < tournamentCapacity(tournament, MAX_POKER_TOURNAMENT_PLAYERS) && tournament.waitlist.length) {
              const promotedId = promoteFromWaitlist(tournament, {
                pokerMax: MAX_POKER_TOURNAMENT_PLAYERS,
                eligible: (uid) => !db.banned.includes(uid),
                canPromote: (item) => isGameEnabled(db.settings, item.gameType)
              })
              if (!promotedId) break
              promotedPlayers.push({ userId: promotedId, tournamentId: tournament.id, title: tournament.title })
              logAudit(user.id, 'tournament.waitlist.promote', { tournamentId: tournament.id, targetId: promotedId, reason: 'game_reenabled' })
            }
          }
        }
        await commit('settings')
        for (const promoted of promotedPlayers) {
          void bot.api.sendMessage(promoted.userId, `Игровой режим снова доступен. Вы автоматически зарегистрированы в турнире «${promoted.title}».`).catch(() => {})
        }
        return sendJson(res, 200, { ok: true, settings: db.settings, promotedCount: promotedPlayers.length })
      }
      if (pathname === '/api/owner/stats' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        return sendJson(res, 200, { statistics: buildOwnerStatistics(db) })
      }
      if (pathname === '/api/owner/archive' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const archived = db.tournaments
          .filter((t) => !!t.archivedAt)
          .sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)))
          .map((t) => enrichTournament(t, user.id))
        return sendJson(res, 200, { tournaments: archived })
      }
      if (pathname === '/api/owner/users' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase(); if (/^\\d+$/.test(q)) resolveUserQuery(q); let list = Object.values(db.users)
        if (q) { const uq = q.replace(/^@/, ''); list = list.filter((u) => String(u.id).includes(uq) || (u.username || '').toLowerCase().includes(uq) || `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase().includes(q)) }
        list = list.sort((a, b) => (b.lastSeenAt || '').localeCompare(a.lastSeenAt || '')).slice(0, 40)
        return sendJson(res, 200, { users: list.map((u) => ({ id: u.id, firstName: u.firstName || `Игрок #${String(u.id).slice(-4)}`, lastName: u.lastName || '', username: u.username || '', photoUrl: u.photoUrl || '', banned: db.banned.includes(u.id), muted: (db.muted || []).includes(u.id), globalAdmin: (db.globalAdmins || []).includes(u.id), isOwner: u.id === OWNER_ID })) })
      }
      const bm = pathname.match(/^\/api\/owner\/users\/([^/]+)\/ban$/)
      if (bm && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const tid = Number(decodeURIComponent(bm[1])); if (!tid) return sendJson(res, 400, { error: 'Неверный ID' }); if (tid === OWNER_ID) return sendJson(res, 400, { error: 'Владельца нельзя' })
        const b = await readJsonBody(req); const banned = !!b.banned
        if (banned) {
          if (!db.banned.includes(tid)) db.banned.push(tid)
          db.globalAdmins = (db.globalAdmins || []).filter((id) => id !== tid)
          for (const tournament of db.tournaments) {
            tournament.admins = (tournament.admins || []).filter((id) => id !== tid)
            if (tournament.gameType !== 'poker' || tournament.status !== 'live') continue
            const tables = Array.isArray(tournament.pokerTables?.tables) ? tournament.pokerTables.tables : []
            const inSingle = !!tournament.gameState?.players?.[tid]
            const inMulti = tables.some((table) => !!table.gameState?.players?.[tid])
            if (!inSingle && !inMulti) continue
            const active = (inSingle && tournament.gameState.phase !== 'finished') ||
              tables.some((table) => table.gameState?.players?.[tid] && table.gameState.phase !== 'finished')
            if (active) forceFoldPlayer(tournament, tid, Date.now(), true)
            tournament.pokerStacks = tournament.pokerStacks || {}
            tournament.pokerStacks[tid] = 0
            if (tournament.gameState?.players?.[tid]) {
              tournament.gameState.players[tid].stack = 0
              tournament.gameState.players[tid].folded = true
            }
            for (const table of tables) {
              const player = table.gameState?.players?.[tid]
              if (player) { player.stack = 0; player.folded = true }
            }
          }
          logAudit(user.id, 'user.ban', { targetId: tid })
        } else {
          db.banned = db.banned.filter((x) => x !== tid)
          logAudit(user.id, 'user.unban', { targetId: tid })
        }
        await commit('users'); return sendJson(res, 200, { ok: true })
      }
      const mm = pathname.match(/^\/api\/owner\/users\/([^/]+)\/mute$/)
      if (mm && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const tid = Number(decodeURIComponent(mm[1])); if (!tid) return sendJson(res, 400, { error: 'Неверный ID' })
        const b = await readJsonBody(req); const muted = !!b.muted; db.muted = db.muted || []
        if (muted) { if (!db.muted.includes(tid)) db.muted.push(tid); logAudit(user.id, 'user.mute', { targetId: tid }) } else { db.muted = db.muted.filter((x) => x !== tid); logAudit(user.id, 'user.unmute', { targetId: tid }) }
        await commit('users'); return sendJson(res, 200, { ok: true })
      }
      if (pathname === '/api/owner/audit' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        return sendJson(res, 200, { auditLog: db.auditLog.slice(0, 50) })
      }
      return sendJson(res, 404, { error: 'API route not found' })
    }
    const urlPath = decodeURIComponent(pathname)
    let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath)
    if (!filePath.startsWith(DIST_DIR)) { res.writeHead(403); res.end('Forbidden'); return }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(DIST_DIR, 'index.html')
    if (!fs.existsSync(filePath)) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h1>Mini App ещё не собран</h1>'); return }
    const ext = path.extname(filePath).toLowerCase()
    const isHtml = ext === '.html' || urlPath === '/' || urlPath === '/index.html'
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': isHtml ? 'no-cache, no-store, must-revalidate' : 'public, max-age=31536000, immutable', Pragma: 'no-cache', Expires: '0' })
    fs.createReadStream(filePath).pipe(res)
  } catch (err) {
    console.error('HTTP error:', err)
    if (!res.headersSent) {
      const conflict = err?.code === 'STATE_REVISION_CONFLICT'
      res.writeHead(conflict ? 409 : 500, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: conflict ? err.message : 'Internal Server Error' }))
    }
  } finally {
    releaseStateLock?.()
  }
})

const PORT = Number(process.env.PORT) || 3000
server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server started on port ${PORT}`)
  console.log(`Mini App version: v19`)
  console.log(`Владелец: ${OWNER_USERNAME} (${OWNER_ID})`)
})

bot.start({ onStart: (botInfo) => console.log(`Бот @${botInfo.username} запущен!`) })
