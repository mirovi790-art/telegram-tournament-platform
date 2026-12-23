import { Bot, InlineKeyboard } from 'grammy'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

// ==== ДАННЫЕ ВЛАДЕЛЬЦА И ПРОЕКТА ====
const OWNER_ID = 7883953756
const OWNER_USERNAME = 'Dimo0nchik'
const WEBAPP_URL = 'https://bot-1798009298-9261-bart0s.bothost.tech'
const BOT_TOKEN = '9110688511:AAF7MPwR6joRu6732IrBuG8hPD0ZwEQ8fvQ'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.join(__dirname, 'dist')
const DATA_FILE = path.join(__dirname, 'data.json')

// Автосборка Mini App при запуске, если dist отсутствует
if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.log('Mini App не собран. Запускаю сборку (npm run build)...')
  try {
    execSync('npm run build', { cwd: __dirname, stdio: 'inherit' })
    console.log('Сборка Mini App завершена успешно.')
  } catch (err) {
    console.error('Ошибка сборки Mini App:', err)
  }
}

// ==== ХРАНИЛИЩЕ ====
function defaultDb() {
  return {
    users: {},
    tournaments: [
      {
        id: 'demo-1',
        title: 'Демо-турнир по колесу',
        description: 'Пробный турнир для проверки платформы.',
        rules: 'Правила будут утверждены отдельно.',
        gameType: 'wheel',
        status: 'open',
        startAt: new Date(Date.now() + 3600_000).toISOString(),
        endAt: null,
        createdBy: OWNER_ID,
        admins: [],
        participants: [],
        createdAt: new Date().toISOString(),
      },
    ],
    banned: [],
    announcements: [
      {
        id: 'ann-1',
        text: 'Добро пожаловать на платформу турниров!',
        createdAt: new Date().toISOString(),
      },
    ],
    auditLog: [],
  }
}

function loadDb() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))
    }
  } catch (e) {
    console.error('Ошибка чтения data.json:', e)
  }
  const fresh = defaultDb()
  fs.writeFileSync(DATA_FILE, JSON.stringify(fresh, null, 2), 'utf-8')
  return fresh
}

function saveDb(data) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8')
  } catch (e) {
    console.error('Ошибка записи data.json:', e)
  }
}

let db = loadDb()

// ==== ЖИВЫЕ ОБНОВЛЕНИЯ (SSE) ====
const sseClients = new Set()

function broadcastUpdate(type = 'update') {
  const payload = `event: update\ndata: ${JSON.stringify({ type, at: Date.now() })}\n\n`
  for (const client of sseClients) {
    try {
      client.write(payload)
    } catch {
      sseClients.delete(client)
    }
  }
}

function commit(type = 'update') {
  saveDb(db)
  broadcastUpdate(type)
}

setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': ping\n\n')
    } catch {
      sseClients.delete(client)
    }
  }
}, 25000)

function logAudit(actorId, action, details = {}) {
  db.auditLog.unshift({
    id: crypto.randomUUID(),
    actorId,
    action,
    details,
    createdAt: new Date().toISOString(),
  })
  if (db.auditLog.length > 500) db.auditLog.length = 500
}

// ==== ПРОВЕРКА TELEGRAM INITDATA ====
function validateInitData(initData) {
  if (!initData) return null
  try {
    const params = new URLSearchParams(initData)
    const hash = params.get('hash')
    if (!hash) return null
    params.delete('hash')

    const dataCheckString = [...params.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join('\n')

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest()
    const calculatedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex')

    if (calculatedHash !== hash) return null

    const userRaw = params.get('user')
    if (!userRaw) return null
    const user = JSON.parse(userRaw)
    if (!user?.id) return null
    return user
  } catch {
    return null
  }
}

function getAuthUser(req) {
  const initData = req.headers['x-telegram-init-data']
  const tgUser = validateInitData(initData)
  if (!tgUser) return null

  const id = tgUser.id
  const existing = db.users[id]
  const updated = {
    ...(existing || {}),
    id,
    firstName: tgUser.first_name || '',
    lastName: tgUser.last_name || '',
    username: tgUser.username || '',
    photoUrl: tgUser.photo_url || '',
    lastSeenAt: new Date().toISOString(),
  }

  const changed =
    !existing ||
    existing.firstName !== updated.firstName ||
    existing.username !== updated.username ||
    existing.lastName !== updated.lastName

  db.users[id] = updated
  if (changed) saveDb(db)
  return updated
}

function getRole(userId) {
  if (userId === OWNER_ID) return 'owner'
  if (db.banned.includes(userId)) return 'banned'
  const isAdmin = db.tournaments.some((t) => Array.isArray(t.admins) && t.admins.includes(userId))
  if (isAdmin) return 'admin'
  return 'participant'
}

function enrichTournament(t, viewerId) {
  const participantsInfo = t.participants.map((pid) => {
    const u = db.users[pid]
    return {
      id: pid,
      firstName: u?.firstName || `Игрок #${String(pid).slice(-4)}`,
      username: u?.username || '',
    }
  })
  return {
    ...t,
    participantsCount: t.participants.length,
    participantsInfo,
    joined: t.participants.includes(viewerId),
    canManage:
      viewerId === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(viewerId)),
  }
}

// ==== ХЕЛПЕРЫ ====
function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(data))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 1_000_000) reject(new Error('Body too large'))
    })
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {})
      } catch {
        reject(new Error('Invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}

// ==== БОТ ====
const bot = new Bot(BOT_TOKEN)

bot.command('start', async (ctx) => {
  const firstName = ctx.from?.first_name || 'друг'
  const keyboard = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL)
  await ctx.reply(
    `Привет, ${firstName}! 👋\n\n` +
      `Добро пожаловать на платформу турниров.\n` +
      `Нажми кнопку ниже, чтобы открыть Mini App и посмотреть доступные турниры.`,
    { reply_markup: keyboard }
  )
})

bot.on('message', async (ctx) => {
  const keyboard = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL)
  await ctx.reply('Нажми кнопку ниже, чтобы открыть приложение 👇', {
    reply_markup: keyboard,
  })
})

bot.catch((err) => {
  console.error('Ошибка бота:', err)
})

// ==== MIME ====
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

// ==== HTTP СЕРВЕР ====
const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const pathname = urlObj.pathname

    // ==== SSE ПОДПИСКА НА ОБНОВЛЕНИЯ ====
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.write(`event: connected\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`)
      sseClients.add(res)
      req.on('close', () => {
        sseClients.delete(res)
      })
      return
    }

    // ==== API ====
    if (pathname.startsWith('/api/')) {
      const user = getAuthUser(req)

      if (pathname === '/api/me' && req.method === 'GET') {
        if (!user) {
          return sendJson(res, 200, {
            authenticated: false,
            role: 'guest',
            user: null,
            isOwner: false,
            ownerId: OWNER_ID,
          })
        }
        return sendJson(res, 200, {
          authenticated: true,
          role: getRole(user.id),
          isOwner: user.id === OWNER_ID,
          ownerId: OWNER_ID,
          user,
        })
      }

      if (!user) {
        return sendJson(res, 401, { error: 'Требуется авторизация Telegram' })
      }
      const role = getRole(user.id)
      if (role === 'banned') {
        return sendJson(res, 403, { error: 'Доступ к платформе ограничен владельцем' })
      }

      // GET /api/tournaments
      if (pathname === '/api/tournaments' && req.method === 'GET') {
        const list = db.tournaments
          .filter((t) => {
            if (role === 'owner' || role === 'admin') return true
            return t.status !== 'draft'
          })
          .map((t) => enrichTournament(t, user.id))
        return sendJson(res, 200, { tournaments: list })
      }

      // POST /api/tournaments
      if (pathname === '/api/tournaments' && req.method === 'POST') {
        if (user.id !== OWNER_ID) {
          return sendJson(res, 403, { error: 'Только владелец может создавать турниры' })
        }
        const body = await readJsonBody(req)
        const title = String(body.title || '').trim()
        if (!title) return sendJson(res, 400, { error: 'Укажите название турнира' })

        const allowedTypes = ['wheel', 'poker']
        const gameType = allowedTypes.includes(body.gameType) ? body.gameType : 'wheel'
        const allowedStatuses = ['draft', 'scheduled', 'open', 'live', 'finished', 'cancelled']
        const status = allowedStatuses.includes(body.status) ? body.status : 'open'

        const tournament = {
          id: crypto.randomUUID(),
          title,
          description: String(body.description || '').trim(),
          rules: String(body.rules || '').trim(),
          gameType,
          status,
          startAt: body.startAt ? new Date(body.startAt).toISOString() : new Date().toISOString(),
          endAt: body.endAt ? new Date(body.endAt).toISOString() : null,
          createdBy: user.id,
          admins: [],
          participants: [],
          createdAt: new Date().toISOString(),
        }
        db.tournaments.unshift(tournament)
        logAudit(user.id, 'tournament.create', { tournamentId: tournament.id, title })
        commit('tournaments')
        return sendJson(res, 201, { tournament: enrichTournament(tournament, user.id) })
      }

      // PATCH /api/tournaments/:id/status
      const statusMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/status$/)
      if (statusMatch && req.method === 'PATCH') {
        const id = decodeURIComponent(statusMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })

        const canManage =
          user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id))
        if (!canManage) return sendJson(res, 403, { error: 'Нет прав на управление турниром' })

        const body = await readJsonBody(req)
        const allowedStatuses = ['draft', 'scheduled', 'open', 'live', 'finished', 'cancelled']
        if (!allowedStatuses.includes(body.status)) {
          return sendJson(res, 400, { error: 'Недопустимый статус' })
        }
        t.status = body.status
        if (body.status === 'finished' && !t.endAt) {
          t.endAt = new Date().toISOString()
        }
        logAudit(user.id, 'tournament.status', { tournamentId: t.id, status: t.status })
        commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      // POST /api/tournaments/:id/join
      const joinMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/join$/)
      if (joinMatch && req.method === 'POST') {
        const id = decodeURIComponent(joinMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status !== 'open' && t.status !== 'scheduled') {
          return sendJson(res, 400, { error: 'Запись на этот турнир сейчас закрыта' })
        }
        if (!t.participants.includes(user.id)) {
          t.participants.push(user.id)
          logAudit(user.id, 'tournament.join', { tournamentId: t.id })
          commit('tournaments')
        }
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      // POST /api/tournaments/:id/leave
      const leaveMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/leave$/)
      if (leaveMatch && req.method === 'POST') {
        const id = decodeURIComponent(leaveMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status === 'live' || t.status === 'finished') {
          return sendJson(res, 400, { error: 'Нельзя выйти из идущего или завершённого турнира' })
        }
        t.participants = t.participants.filter((uid) => uid !== user.id)
        logAudit(user.id, 'tournament.leave', { tournamentId: t.id })
        commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      // DELETE /api/tournaments/:id
      const deleteMatch = pathname.match(/^\/api\/tournaments\/([^/]+)$/)
      if (deleteMatch && req.method === 'DELETE') {
        const id = decodeURIComponent(deleteMatch[1])
        const idx = db.tournaments.findIndex((x) => x.id === id)
        if (idx === -1) return sendJson(res, 404, { error: 'Турнир не найден' })
        const t = db.tournaments[idx]
        if (user.id !== OWNER_ID && !(Array.isArray(t.admins) && t.admins.includes(user.id))) {
          return sendJson(res, 403, { error: 'Нет прав на удаление' })
        }
        db.tournaments.splice(idx, 1)
        logAudit(user.id, 'tournament.delete', { tournamentId: id, title: t.title })
        commit('tournaments')
        return sendJson(res, 200, { ok: true })
      }

      // GET /api/owner/overview
      if (pathname === '/api/owner/overview' && req.method === 'GET') {
        if (user.id !== OWNER_ID) {
          return sendJson(res, 403, { error: 'Только для владельца' })
        }
        return sendJson(res, 200, {
          usersCount: Object.keys(db.users).length,
          tournamentsCount: db.tournaments.length,
          auditLog: db.auditLog.slice(0, 50),
          announcements: db.announcements,
        })
      }

      return sendJson(res, 404, { error: 'API route not found' })
    }

    // ==== СТАТИКА MINI APP ====
    const urlPath = decodeURIComponent(pathname)
    let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath)

    if (!filePath.startsWith(DIST_DIR)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html')
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<h1>Mini App ещё не собран</h1>')
      return
    }

    const ext = path.extname(filePath).toLowerCase()
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': contentType })
    fs.createReadStream(filePath).pipe(res)
  } catch (err) {
    console.error('HTTP error:', err)
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Internal Server Error' }))
    }
  }
})

const PORT = Number(process.env.PORT) || 3000
server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server started on port ${PORT}`)
  console.log(`Владелец: ${OWNER_USERNAME} (${OWNER_ID})`)
  console.log(`Mini App URL: ${WEBAPP_URL}`)
})

// ==== ЗАПУСК БОТА ====
bot.start({
  onStart: (botInfo) => {
    console.log(`Бот @${botInfo.username} запущен!`)
  },
})
