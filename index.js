import { Bot, InlineKeyboard } from 'grammy'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

const OWNER_ID = 7883953756
const OWNER_USERNAME = 'Dimo0nchik'
const WEBAPP_URL = 'https://bot-1798009298-9261-bart0s.bothost.tech/?v=7'
const BOT_TOKEN = '9110688511:AAF7MPwR6joRu6732IrBuG8hPD0ZwEQ8fvQ'
const TURN_TIME_MS = 60_000
const AUTO_NEXT_HAND_DELAY = 4000

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.join(__dirname, 'dist')
const DATA_FILE = path.join(__dirname, 'data.json')

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.log('Mini App не собран. Запускаю сборку...')
  try { execSync('npm run build', { cwd: __dirname, stdio: 'inherit' }) } catch (err) { console.error('Ошибка сборки:', err) }
}

function defaultDb() {
  return { users: {}, tournaments: [], banned: [], muted: [], announcements: [{ id: 'ann-1', text: 'Добро пожаловать на платформу турниров!', createdAt: new Date().toISOString() }], auditLog: [] }
}
function loadDb() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const p = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))
      return { ...defaultDb(), ...p, users: p.users || {}, tournaments: (p.tournaments || []).map((t) => ({ ...t, visibility: t.visibility || 'public', joinRequests: t.joinRequests || [], finalStandings: t.finalStandings || null })), banned: p.banned || [], muted: p.muted || [], announcements: p.announcements || [], auditLog: p.auditLog || [] }
    }
  } catch (e) { console.error('Ошибка чтения data.json:', e) }
  const f = defaultDb(); fs.writeFileSync(DATA_FILE, JSON.stringify(f, null, 2), 'utf-8'); return f
}
function saveDb(d) { try { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2), 'utf-8') } catch (e) { console.error('Ошибка записи:', e) } }
let db = loadDb()

const sseClients = new Set()
function broadcastUpdate(type = 'update') { const payload = `event: update\ndata: ${JSON.stringify({ type, at: Date.now() })}\n\n`; for (const c of sseClients) { try { c.write(payload) } catch { sseClients.delete(c) } } }
function commit(type = 'update') { saveDb(db); broadcastUpdate(type) }
setInterval(() => { for (const c of sseClients) { try { c.write(': ping\n\n') } catch { sseClients.delete(c) } } }, 25000)
function logAudit(actorId, action, details = {}) { db.auditLog.unshift({ id: crypto.randomUUID(), actorId, action, details, createdAt: new Date().toISOString() }); if (db.auditLog.length > 500) db.auditLog.length = 500 }

function validateInitData(initData) {
  if (!initData) return null
  try {
    const params = new URLSearchParams(initData); const hash = params.get('hash'); if (!hash) return null; params.delete('hash')
    const dcs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n')
    const sk = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest()
    const ch = crypto.createHmac('sha256', sk).update(dcs).digest('hex')
    if (ch !== hash) return null
    const u = params.get('user'); if (!u) return null
    const user = JSON.parse(u); if (!user?.id) return null
    return user
  } catch { return null }
}
function getAuthUser(req) {
  const tg = validateInitData(req.headers['x-telegram-init-data']); if (!tg) return null
  const id = tg.id; const ex = db.users[id]
  const upd = { ...(ex || {}), id, firstName: tg.first_name || '', lastName: tg.last_name || '', username: tg.username || '', photoUrl: tg.photo_url || '', lastSeenAt: new Date().toISOString() }
  const ch = !ex || ex.firstName !== upd.firstName || ex.username !== upd.username || ex.lastName !== upd.lastName || ex.photoUrl !== upd.photoUrl
  db.users[id] = upd; if (ch) saveDb(db); return upd
}
function getRole(uid) { if (uid === OWNER_ID) return 'owner'; if (db.banned.includes(uid)) return 'banned'; if (db.tournaments.some((t) => Array.isArray(t.admins) && t.admins.includes(uid))) return 'admin'; return 'participant' }
function userInfo(uid) { const u = db.users[uid]; return { id: uid, firstName: u?.firstName || `Игрок #${String(uid).slice(-4)}`, username: u?.username || '', photoUrl: u?.photoUrl || '' } }
function enrichTournament(t, vid) {
  const jr = t.joinRequests || []; const mr = jr.find((r) => r.userId === vid)
  const cm = vid === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(vid)) || t.createdBy === vid
  return { ...t, joinRequests: undefined, gameState: undefined, pokerStacks: undefined, participantsCount: t.participants.length, participantsInfo: t.participants.map(userInfo), adminsInfo: (t.admins || []).map(userInfo), creatorInfo: userInfo(t.createdBy), joinRequestsCount: jr.length, joinRequestsInfo: cm ? jr.map((r) => ({ ...userInfo(r.userId), createdAt: r.createdAt })) : undefined, myRequestStatus: mr ? 'pending' : null, joined: t.participants.includes(vid), canManage: cm, isCreator: t.createdBy === vid, finalStandings: t.finalStandings || null }
}
function resolveUserQuery(rq) {
  const q = String(rq || '').trim(); if (!q) return null
  if (/^\d+$/.test(q)) { const id = Number(q); if (!db.users[id]) db.users[id] = { id, firstName: `Игрок #${String(id).slice(-4)}`, lastName: '', username: '', photoUrl: '', lastSeenAt: new Date().toISOString() }; return db.users[id] }
  const un = q.replace(/^@/, '').toLowerCase()
  return Object.values(db.users).find((u) => (u.username || '').toLowerCase() === un) || null
}

const RANKS = ['2','3','4','5','6','7','8','9','T','J','Q','K','A']
const SUITS = ['s','h','d','c']
const RANK_VALUES = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 }
function createDeck() { const d = []; for (const r of RANKS) for (const s of SUITS) d.push(r + s); return d }
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
function parseCard(c) { return { rank: RANK_VALUES[c[0]], suit: c[1], str: c } }

function evaluate7(cards) {
  const parsed = cards.map(parseCard); const byRank = {}; const bySuit = { s: [], h: [], d: [], c: [] }
  for (const c of parsed) { byRank[c.rank] = (byRank[c.rank] || 0) + 1; bySuit[c.suit].push(c.rank) }
  let fs = null; for (const s of SUITS) if (bySuit[s].length >= 5) { fs = s; break }
  let fr = null; if (fs) fr = bySuit[fs].slice().sort((a, b) => b - a)
  function findStraight(ranks) {
    const u = [...new Set(ranks)].sort((a, b) => b - a); if (u.includes(14)) u.push(1)
    const s = [...new Set(u)].sort((a, b) => b - a)
    for (let i = 0; i < s.length - 4; i++) if (s[i] - s[i + 4] === 4) return s[i]
    return null
  }
  const sh = findStraight(parsed.map((c) => c.rank))
  if (fs) { const sfh = findStraight(bySuit[fs]); if (sfh) { const roy = sfh === 14; return { rank: roy ? 9 : 8, kickers: [sfh], name: roy ? 'Роял-флеш' : 'Стрит-флеш' } } }
  let four = null; const threes = []; const pairs = []
  for (const r of Object.keys(byRank)) { const cnt = byRank[r]; const rv = Number(r); if (cnt === 4) four = rv; else if (cnt === 3) threes.push(rv); else if (cnt === 2) pairs.push(rv) }
  threes.sort((a, b) => b - a); pairs.sort((a, b) => b - a)
  if (four) { const k = Math.max(...parsed.filter((c) => c.rank !== four).map((c) => c.rank)); return { rank: 7, kickers: [four, k], name: 'Каре' } }
  if (threes.length > 0 && (pairs.length > 0 || threes.length > 1)) { const three = threes[0]; let p = pairs[0]; if (!p && threes.length > 1) p = threes[1]; return { rank: 6, kickers: [three, p], name: 'Фулл-хаус' } }
  if (fr) return { rank: 5, kickers: fr.slice(0, 5), name: 'Флеш' }
  if (sh) return { rank: 4, kickers: [sh], name: 'Стрит' }
  if (threes.length > 0) { const three = threes[0]; const k = parsed.filter((c) => c.rank !== three).map((c) => c.rank).sort((a, b) => b - a).slice(0, 2); return { rank: 3, kickers: [three, ...k], name: 'Тройка' } }
  if (pairs.length >= 2) { const [p1, p2] = pairs; const k = Math.max(...parsed.filter((c) => c.rank !== p1 && c.rank !== p2).map((c) => c.rank)); return { rank: 2, kickers: [p1, p2, k], name: 'Две пары' } }
  if (pairs.length === 1) { const p = pairs[0]; const k = parsed.filter((c) => c.rank !== p).map((c) => c.rank).sort((a, b) => b - a).slice(0, 3); return { rank: 1, kickers: [p, ...k], name: 'Пара' } }
  const h = parsed.map((c) => c.rank).sort((a, b) => b - a).slice(0, 5)
  return { rank: 0, kickers: h, name: 'Старшая карта' }
}
function compareHands(a, b) { if (a.rank !== b.rank) return a.rank - b.rank; for (let i = 0; i < Math.max(a.kickers.length, b.kickers.length); i++) { const ka = a.kickers[i] || 0; const kb = b.kickers[i] || 0; if (ka !== kb) return ka - kb } return 0 }

function activePlayers(t) { if (!t.gameState) return []; return Object.keys(t.gameState.players).filter((id) => !t.gameState.players[id].folded) }
function getNextActiveFrom(ids, fromId, players) {
  const si = ids.indexOf(Number(fromId))
  for (let i = 1; i <= ids.length; i++) { const idx = (si + i) % ids.length; const pid = ids[idx]; const p = players[pid]; if (!p.folded && !p.allIn) return pid }
  return null
}

function startPokerHand(t) {
  const participants = t.participants.filter((id) => db.users[id])
  if (participants.length < 2) throw new Error('Нужно минимум 2 участника')
  if (!t.pokerStacks) { t.pokerStacks = {}; for (const id of participants) t.pokerStacks[id] = t.pokerConfig.startingStack }
  const activeIds = participants.filter((id) => (t.pokerStacks[id] || 0) > 0)
  if (activeIds.length < 2) throw new Error('Нужно минимум 2 игрока с фишками')
  const prev = t.gameState?.handNumber || 0
  const deck = shuffle(createDeck()); const players = {}
  for (const id of activeIds) players[id] = { cards: [deck.pop(), deck.pop()], stack: t.pokerStacks[id], bet: 0, folded: false, allIn: false, acted: false, lastAction: null }
  const ids = Object.keys(players).map(Number).sort((a, b) => a - b)
  const di = Math.floor(Math.random() * ids.length); const dealerId = ids[di]
  const sbId = ids[(di + 1) % ids.length]; const bbId = ids[(di + 2) % ids.length]
  const sb = players[sbId]; const bb = players[bbId]
  const sbA = Math.min(t.pokerConfig.smallBlind, sb.stack); const bbA = Math.min(t.pokerConfig.bigBlind, bb.stack)
  sb.stack -= sbA; sb.bet = sbA; bb.stack -= bbA; bb.bet = bbA
  if (sb.stack === 0) sb.allIn = true; if (bb.stack === 0) bb.allIn = true
  const pot = sbA + bbA; const cb = bbA
  const fp = getNextActiveFrom(ids, bbId, players)
  t.gameState = { phase: 'preflop', deck, communityCards: [], players, pot, currentBet: cb, currentPlayerId: fp, dealerId, sbId, bbId, turnStartedAt: Date.now(), winners: [], winAmounts: {}, showdownHands: null, finishedAt: null, handNumber: prev + 1 }
}

function endStreet(t) {
  const gs = t.gameState
  for (const pid of Object.keys(gs.players)) { gs.players[pid].bet = 0; gs.players[pid].acted = false; gs.players[pid].lastAction = null }
  gs.currentBet = 0
  const active = activePlayers(t); if (active.length <= 1) { finishShowdown(t); return }
  if (gs.phase === 'preflop') { gs.phase = 'flop'; gs.communityCards.push(gs.deck.pop(), gs.deck.pop(), gs.deck.pop()) }
  else if (gs.phase === 'flop') { gs.phase = 'turn'; gs.communityCards.push(gs.deck.pop()) }
  else if (gs.phase === 'turn') { gs.phase = 'river'; gs.communityCards.push(gs.deck.pop()) }
  else if (gs.phase === 'river') { finishShowdown(t); return }
  const ids = Object.keys(gs.players).map(Number).sort((a, b) => a - b)
  gs.currentPlayerId = getNextActiveFrom(ids, gs.dealerId, gs.players)
  gs.turnStartedAt = Date.now()
}
function updateStacksFromGame(t) { const gs = t.gameState; if (!gs) return; t.pokerStacks = t.pokerStacks || {}; for (const pid of Object.keys(gs.players)) t.pokerStacks[pid] = gs.players[pid].stack }

function finishShowdown(t) {
  const gs = t.gameState; const active = activePlayers(t)
  if (active.length === 0) { gs.phase = 'finished'; gs.finishedAt = Date.now(); updateStacksFromGame(t); return }
  if (active.length === 1) { const w = Number(active[0]); const amt = gs.pot; gs.players[w].stack += amt; gs.winners = [w]; gs.winAmounts = { [String(w)]: amt }; gs.pot = 0; gs.phase = 'finished'; gs.showdownHands = null; gs.finishedAt = Date.now(); updateStacksFromGame(t); return }
  const hands = {}; for (const pid of active) { const p = gs.players[pid]; hands[pid] = evaluate7([...p.cards, ...gs.communityCards]) }
  let best = null; let winners = []
  for (const pid of active) { if (!best || compareHands(hands[pid], best) > 0) { best = hands[pid]; winners = [Number(pid)] } else if (compareHands(hands[pid], best) === 0) winners.push(Number(pid)) }
  const tp = gs.pot; const share = Math.floor(tp / winners.length); const wa = {}; let dist = 0
  for (const w of winners) { gs.players[w].stack += share; wa[String(w)] = share; dist += share }
  const rem = tp - dist; if (rem > 0 && winners.length > 0) { gs.players[winners[0]].stack += rem; wa[String(winners[0])] = (wa[String(winners[0])] || 0) + rem }
  gs.pot = 0; gs.winners = winners; gs.winAmounts = wa; gs.phase = 'finished'; gs.showdownHands = hands; gs.finishedAt = Date.now()
  updateStacksFromGame(t)
}

function finalizePokerTournament(t) {
  if (t.status === 'finished') return
  const stacks = t.pokerStacks || {}
  const standings = t.participants.map((pid) => { const u = userInfo(pid); return { ...u, stack: stacks[pid] || 0 } }).sort((a, b) => b.stack - a.stack)
  standings.forEach((s, i) => { s.place = i + 1 })
  t.finalStandings = standings; t.status = 'finished'
  if (!t.endAt) t.endAt = new Date().toISOString()
  logAudit(OWNER_ID, 'tournament.finalize', { tournamentId: t.id })
}

function applyPokerAction(t, userId, action, amount) {
  const gs = t.gameState
  if (!gs || gs.phase === 'finished') throw new Error('Игра завершена')
  if (gs.currentPlayerId !== userId) throw new Error('Не ваш ход')
  const p = gs.players[userId]; if (!p || p.folded) throw new Error('Вы не в игре')
  const toCall = gs.currentBet - p.bet
  if (action === 'fold') { p.folded = true; p.lastAction = { type: 'fold' } }
  else if (action === 'check') { if (toCall !== 0) throw new Error('Нельзя чекнуть'); p.lastAction = { type: 'check' } }
  else if (action === 'call') {
    if (toCall <= 0) throw new Error('Нечего уравнивать')
    if (p.stack < toCall) throw new Error('Недостаточно фишек')
    p.stack -= toCall; p.bet += toCall; gs.pot += toCall
    if (p.stack === 0) p.allIn = true
    p.lastAction = p.allIn ? { type: 'call', amount: toCall, allIn: true } : { type: 'call', amount: toCall }
  } else if (action === 'allin') {
    if (p.stack <= 0) throw new Error('Нет фишек')
    const aa = p.stack; p.stack = 0; p.bet += aa; gs.pot += aa; p.allIn = true
    if (p.bet > gs.currentBet) { gs.currentBet = p.bet; for (const pid of Object.keys(gs.players)) if (Number(pid) !== userId) gs.players[pid].acted = false; p.lastAction = { type: 'raise', amount: p.bet, allIn: true } }
    else p.lastAction = { type: 'call', amount: aa, allIn: true }
  } else if (action === 'raise') {
    const minR = gs.currentBet + t.pokerConfig.bigBlind; const maxR = p.stack + p.bet
    let rt = Number(amount); if (!Number.isFinite(rt)) rt = minR; rt = Math.round(rt)
    if (rt < minR && rt !== maxR) throw new Error(`Минимальный рейз: ${minR}`)
    if (rt > maxR) throw new Error(`Максимум: ${maxR}`)
    const need = rt - p.bet; p.stack -= need; p.bet = rt; gs.pot += need
    if (p.stack === 0) p.allIn = true
    if (rt > gs.currentBet) { gs.currentBet = rt; for (const pid of Object.keys(gs.players)) if (Number(pid) !== userId) gs.players[pid].acted = false }
    p.lastAction = p.allIn ? { type: 'raise', amount: rt, allIn: true } : { type: 'raise', amount: rt }
  } else throw new Error('Неизвестное действие')
  p.acted = true
  const active = activePlayers(t); if (active.length <= 1) { finishShowdown(t); gs.turnStartedAt = Date.now(); return }
  const allActed = active.every((pid) => { const pl = gs.players[pid]; return pl.acted && (pl.bet === gs.currentBet || pl.allIn) })
  if (allActed) endStreet(t)
  else { const ids = Object.keys(gs.players).map(Number).sort((a, b) => a - b); gs.currentPlayerId = getNextActiveFrom(ids, userId, gs.players); gs.turnStartedAt = Date.now() }
}

function maybeAutoStartPoker(t) {
  if (t.gameType !== 'poker' || t.status !== 'live') return false
  const gs = t.gameState
  if (gs && gs.phase !== 'finished') return false
  if (gs && gs.phase === 'finished' && gs.finishedAt && Date.now() - gs.finishedAt < AUTO_NEXT_HAND_DELAY) return false
  const stacks = t.pokerStacks || {}
  const wc = t.participants.filter((id) => (stacks[id] || 0) > 0)
  if (wc.length < 2) { finalizePokerTournament(t); return true }
  try { startPokerHand(t); return true } catch { return false }
}

setInterval(() => {
  let ch = false
  for (const t of db.tournaments) {
    if (t.gameType === 'poker' && t.status === 'live') { if (maybeAutoStartPoker(t)) { ch = true; continue } }
    if (!t.gameState || t.gameState.phase === 'finished') continue
    if (Date.now() - t.gameState.turnStartedAt > TURN_TIME_MS) {
      try { const pid = t.gameState.currentPlayerId; if (pid) { const p = t.gameState.players[pid]; const tc = t.gameState.currentBet - p.bet; applyPokerAction(t, pid, tc === 0 ? 'check' : 'fold'); ch = true } } catch {}
    }
  }
  if (ch) commit('poker')
}, 3000)

function sendJson(res, status, data) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)) }
function readJsonBody(req) { return new Promise((res, rej) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1_000_000) rej(new Error('Body too large')) }); req.on('end', () => { try { res(b ? JSON.parse(b) : {}) } catch { rej(new Error('Invalid JSON')) } }); req.on('error', rej) }) }

const bot = new Bot(BOT_TOKEN)
bot.command('start', async (ctx) => { const fn = ctx.from?.first_name || 'друг'; const kb = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL); await ctx.reply(`Привет, ${fn}! 👋\n\nНажми кнопку ниже, чтобы открыть Mini App.`, { reply_markup: kb }) })
bot.on('message', async (ctx) => { const kb = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL); await ctx.reply('Нажми кнопку ниже 👇', { reply_markup: kb }) })
bot.catch((err) => console.error('Ошибка бота:', err))

const MIME_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf' }

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const pathname = urlObj.pathname
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
      res.write(`event: connected\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`)
      sseClients.add(res); req.on('close', () => sseClients.delete(res)); return
    }
    if (pathname.startsWith('/api/')) {
      const user = getAuthUser(req)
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
        db.announcements.unshift(a); logAudit(user.id, 'announcement.create', { id: a.id }); commit('announcements'); return sendJson(res, 201, { announcement: a })
      }
      const adm = pathname.match(/^\/api\/announcements\/([^/]+)$/)
      if (adm && req.method === 'DELETE') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const id = decodeURIComponent(adm[1]); db.announcements = db.announcements.filter((a) => a.id !== id); logAudit(user.id, 'announcement.delete', { id }); commit('announcements'); return sendJson(res, 200, { ok: true })
      }
      if (pathname === '/api/tournaments' && req.method === 'GET') {
        const list = db.tournaments.filter((t) => (role === 'owner' || role === 'admin' ? true : t.status !== 'draft')).map((t) => enrichTournament(t, user.id))
        return sendJson(res, 200, { tournaments: list })
      }
      if (pathname === '/api/tournaments' && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const b = await readJsonBody(req); const title = String(b.title || '').trim(); if (!title) return sendJson(res, 400, { error: 'Укажите название' })
        const gt = b.gameType === 'poker' ? 'poker' : 'wheel'; const vis = b.visibility === 'private' ? 'private' : 'public'
        const t = { id: crypto.randomUUID(), title, description: String(b.description || '').trim(), rules: '', gameType: gt, status: 'open', visibility: vis, joinRequests: [], startAt: b.startAt ? new Date(b.startAt).toISOString() : new Date().toISOString(), endAt: null, createdBy: user.id, admins: [], participants: [], createdAt: new Date().toISOString(), pokerConfig: { startingStack: 1000, smallBlind: 10, bigBlind: 20 }, pokerStacks: null, gameState: null, finalStandings: null }
        db.tournaments.unshift(t); logAudit(user.id, 'tournament.create', { tournamentId: t.id, title }); commit('tournaments'); return sendJson(res, 201, { tournament: enrichTournament(t, user.id) })
      }
      const stm = pathname.match(/^\/api\/tournaments\/([^/]+)\/status$/)
      if (stm && req.method === 'PATCH') {
        const id = decodeURIComponent(stm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!cm) return sendJson(res, 403, { error: 'Нет прав' })
        const b = await readJsonBody(req); const al = ['draft', 'open', 'live', 'finished', 'cancelled', 'scheduled']
        if (!al.includes(b.status)) return sendJson(res, 400, { error: 'Недопустимый статус' })
        t.status = b.status
        if (b.status === 'finished') {
          if (!t.endAt) t.endAt = new Date().toISOString()
          if (!t.finalStandings) {
            const stacks = t.pokerStacks || {}
            const st = t.participants.map((pid) => { const u = userInfo(pid); return { ...u, stack: stacks[pid] || 0 } }).sort((a, b) => b.stack - a.stack)
            st.forEach((s, i) => { s.place = i + 1 }); t.finalStandings = st
          }
        }
        if (b.status === 'live' && t.gameType === 'poker') maybeAutoStartPoker(t)
        logAudit(user.id, 'tournament.status', { tournamentId: t.id, status: t.status }); commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const jm = pathname.match(/^\/api\/tournaments\/([^/]+)\/join$/)
      if (jm && req.method === 'POST') {
        const id = decodeURIComponent(jm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Запись закрыта' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (t.visibility === 'private' && !cm) return sendJson(res, 403, { error: 'Закрытый турнир. Подайте заявку.' })
        if (!t.participants.includes(user.id)) { t.participants.push(user.id); logAudit(user.id, 'tournament.join', { tournamentId: t.id }); commit('tournaments') }
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const apm = pathname.match(/^\/api\/tournaments\/([^/]+)\/apply$/)
      if (apm && req.method === 'POST') {
        const id = decodeURIComponent(apm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Запись закрыта' })
        if (t.visibility !== 'private') return sendJson(res, 400, { error: 'Открытый турнир, вступайте напрямую' })
        if (t.participants.includes(user.id)) return sendJson(res, 400, { error: 'Вы уже участник' })
        t.joinRequests = t.joinRequests || []
        if (t.joinRequests.some((r) => r.userId === user.id)) return sendJson(res, 400, { error: 'Заявка уже отправлена' })
        t.joinRequests.push({ userId: user.id, createdAt: new Date().toISOString() }); logAudit(user.id, 'tournament.apply', { tournamentId: t.id }); commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const rqm = pathname.match(/^\/api\/tournaments\/([^/]+)\/requests\/([^/]+)\/(approve|reject)$/)
      if (rqm && req.method === 'POST') {
        const id = decodeURIComponent(rqm[1]); const tid = Number(decodeURIComponent(rqm[2])); const act = rqm[3]
        const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!cm) return sendJson(res, 403, { error: 'Нет прав' })
        t.joinRequests = (t.joinRequests || []).filter((r) => r.userId !== tid)
        if (act === 'approve') { if (!t.participants.includes(tid)) t.participants.push(tid); logAudit(user.id, 'tournament.request.approve', { tournamentId: id, targetId: tid }) }
        else logAudit(user.id, 'tournament.request.reject', { tournamentId: id, targetId: tid })
        commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const km = pathname.match(/^\/api\/tournaments\/([^/]+)\/kick$/)
      if (km && req.method === 'POST') {
        const id = decodeURIComponent(km[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!cm) return sendJson(res, 403, { error: 'Нет прав' })
        const b = await readJsonBody(req); const tid = Number(b.userId); if (!tid) return sendJson(res, 400, { error: 'Неверный ID' })
        if (tid === OWNER_ID) return sendJson(res, 400, { error: 'Нельзя кикнуть владельца' })
        t.participants = t.participants.filter((uid) => uid !== tid); t.admins = (t.admins || []).filter((uid) => uid !== tid); t.joinRequests = (t.joinRequests || []).filter((r) => r.userId !== tid)
        if (t.pokerStacks) delete t.pokerStacks[tid]
        if (t.gameState && t.gameState.players && t.gameState.players[tid]) {
          const p = t.gameState.players[tid]; p.folded = true; p.lastAction = { type: 'fold' }; p.stack = 0
          if (t.gameState.currentPlayerId === tid) { const ids = Object.keys(t.gameState.players).map(Number).sort((a, b) => a - b); const nx = getNextActiveFrom(ids, tid, t.gameState.players); if (nx) { t.gameState.currentPlayerId = nx; t.gameState.turnStartedAt = Date.now() } else finishShowdown(t) }
          const act = activePlayers(t); if (act.length <= 1 && t.gameState.phase !== 'finished') finishShowdown(t)
        }
        logAudit(user.id, 'tournament.kick', { tournamentId: t.id, targetId: tid }); commit('tournaments'); return sendJson(res, 200, { ok: true })
      }
      const lvm = pathname.match(/^\/api\/tournaments\/([^/]+)\/leave$/)
      if (lvm && req.method === 'POST') {
        const id = decodeURIComponent(lvm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status === 'live' || t.status === 'finished') return sendJson(res, 400, { error: 'Нельзя выйти' })
        t.participants = t.participants.filter((uid) => uid !== user.id); logAudit(user.id, 'tournament.leave', { tournamentId: t.id }); commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const adm2 = pathname.match(/^\/api\/tournaments\/([^/]+)\/admins$/)
      if (adm2 && req.method === 'PATCH') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const id = decodeURIComponent(adm2[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const b = await readJsonBody(req); const act = b.action === 'remove' ? 'remove' : 'add'; const tg = resolveUserQuery(b.query)
        if (!tg) return sendJson(res, 404, { error: 'Пользователь не найден' })
        if (tg.id === OWNER_ID) return sendJson(res, 400, { error: 'Владелец не нуждается' })
        t.admins = t.admins || []
        if (act === 'add') { if (!t.admins.includes(tg.id)) t.admins.push(tg.id); logAudit(user.id, 'tournament.admin.add', { tournamentId: t.id, targetId: tg.id }) }
        else { t.admins = t.admins.filter((x) => x !== tg.id); logAudit(user.id, 'tournament.admin.remove', { tournamentId: t.id, targetId: tg.id }) }
        commit('tournaments'); return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }
      const dm = pathname.match(/^\/api\/tournaments\/([^/]+)$/)
      if (dm && req.method === 'DELETE') {
        const id = decodeURIComponent(dm[1]); const idx = db.tournaments.findIndex((x) => x.id === id); if (idx === -1) return sendJson(res, 404, { error: 'Турнир не найден' })
        const t = db.tournaments[idx]; const cm = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!cm) return sendJson(res, 403, { error: 'Нет прав' })
        db.tournaments.splice(idx, 1); logAudit(user.id, 'tournament.delete', { tournamentId: id, title: t.title }); commit('tournaments'); return sendJson(res, 200, { ok: true })
      }
      const lbm = pathname.match(/^\/api\/tournaments\/([^/]+)\/lobby$/)
      if (lbm && req.method === 'GET') {
        const id = decodeURIComponent(lbm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Лобби только для покера' })
        const gs = t.gameState; const stacks = {}
        for (const pid of t.participants) { if (gs && gs.players && gs.players[pid]) stacks[pid] = gs.players[pid].stack; else if (t.pokerStacks && typeof t.pokerStacks[pid] === 'number') stacks[pid] = t.pokerStacks[pid]; else stacks[pid] = t.pokerConfig.startingStack }
        const lb = t.participants.map((pid) => { const u = userInfo(pid); const st = stacks[pid] ?? 0; const ih = gs && gs.players && !!gs.players[pid]; const f = ih ? gs.players[pid].folded : false; let s = 'active'; if (st <= 0) s = 'eliminated'; else if (f) s = 'folded'; return { ...u, stack: st, status: s } }).sort((a, b) => b.stack - a.stack)
        const sc = gs && gs.players ? Object.keys(gs.players).length : t.participants.filter((pid) => (t.pokerStacks?.[pid] ?? t.pokerConfig.startingStack) > 0).length
        const tables = [{ id: 'table-1', name: 'Стол №1', status: t.status === 'live' ? (gs && gs.phase !== 'finished' ? 'hand_in_progress' : 'active') : 'waiting', playersCount: sc, maxSeats: 8, smallBlind: t.pokerConfig.smallBlind, bigBlind: t.pokerConfig.bigBlind }]
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id), tables, leaderboard: lb, pokerConfig: t.pokerConfig, activeHand: gs ? { handNumber: gs.handNumber || 1, phase: gs.phase, pot: gs.pot, currentPlayerId: gs.currentPlayerId } : null, remainingWithChips: t.participants.filter((pid) => (stacks[pid] ?? 0) > 0).length })
      }
      const psm = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/state$/)
      if (psm && req.method === 'GET') {
        const id = decodeURIComponent(psm[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const gs = t.gameState; if (!gs) return sendJson(res, 200, { gameState: null })
        const myId = user.id; const mp = gs.players[myId]; const sh = gs.phase === 'finished'
        const hnames = {}; if (gs.showdownHands) for (const pid of Object.keys(gs.showdownHands)) hnames[pid] = gs.showdownHands[pid].name
        const players = Object.keys(gs.players).map((pid) => {
          const p = gs.players[pid]; const u = userInfo(Number(pid))
          let c = null; if ((sh && !p.folded) || Number(pid) === myId) c = p.cards; else if (gs.showdownHands && gs.showdownHands[pid]) c = p.cards
          return { ...u, stack: p.stack, bet: p.bet, folded: p.folded, cards: c, allIn: !!p.allIn, isCurrent: gs.currentPlayerId === Number(pid), isDealer: gs.dealerId === Number(pid), isSB: gs.sbId === Number(pid), isBB: gs.bbId === Number(pid), lastAction: p.lastAction || null }
        })
        const stacks = t.pokerStacks || {}
        const remainingWithChips = t.participants.filter((pid) => (stacks[pid] || 0) > 0).length
        const totalParticipants = t.participants.length
        const myBet = mp ? mp.bet : 0
        return sendJson(res, 200, { gameState: { phase: gs.phase, communityCards: gs.communityCards, pot: gs.pot, currentBet: gs.currentBet, currentPlayerId: gs.currentPlayerId, turnStartedAt: gs.turnStartedAt, turnLimitMs: TURN_TIME_MS, smallBlind: t.pokerConfig.smallBlind, bigBlind: t.pokerConfig.bigBlind, winners: gs.winners, winAmounts: gs.winAmounts || {}, handNames: hnames, handNumber: gs.handNumber || 1, finishedAt: gs.finishedAt, myCards: mp ? mp.cards : [], myTurn: gs.currentPlayerId === myId, myFolded: mp ? mp.folded : false, myAllIn: mp ? !!mp.allIn : false, myBet, remainingWithChips, totalParticipants, players } })
      }
      const pam = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/action$/)
      if (pam && req.method === 'POST') {
        const id = decodeURIComponent(pam[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Не покер' })
        const b = await readJsonBody(req); const act = String(b.action || ''); const amt = b.amount !== undefined ? Number(b.amount) : undefined
        try { applyPokerAction(t, user.id, act, amt); commit('poker'); return sendJson(res, 200, { ok: true }) } catch (e) { return sendJson(res, 400, { error: e.message }) }
      }
      const pst = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/start$/)
      if (pst && req.method === 'POST') {
        const id = decodeURIComponent(pst[1]); const t = db.tournaments.find((x) => x.id === id); if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Не покер' })
        if (t.status !== 'live') return sendJson(res, 400, { error: 'Турнир должен быть в статусе «Идёт»' })
        if (t.gameState && t.gameState.phase !== 'finished') return sendJson(res, 400, { error: 'Раздача уже идёт' })
        try { startPokerHand(t); logAudit(user.id, 'poker.start', { tournamentId: t.id }); commit('poker'); return sendJson(res, 200, { ok: true }) } catch (e) { return sendJson(res, 400, { error: e.message }) }
      }
      if (pathname === '/api/owner/users' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase(); let list = Object.values(db.users)
        if (q) { const uq = q.replace(/^@/, ''); list = list.filter((u) => String(u.id).includes(uq) || (u.username || '').toLowerCase().includes(uq) || `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase().includes(q)) }
        list = list.sort((a, b) => (b.lastSeenAt || '').localeCompare(a.lastSeenAt || '')).slice(0, 40)
        return sendJson(res, 200, { users: list.map((u) => ({ id: u.id, firstName: u.firstName || `Игрок #${String(u.id).slice(-4)}`, lastName: u.lastName || '', username: u.username || '', photoUrl: u.photoUrl || '', banned: db.banned.includes(u.id), muted: (db.muted || []).includes(u.id), isOwner: u.id === OWNER_ID })) })
      }
      const bm = pathname.match(/^\/api\/owner\/users\/([^/]+)\/ban$/)
      if (bm && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const tid = Number(decodeURIComponent(bm[1])); if (!tid) return sendJson(res, 400, { error: 'Неверный ID' }); if (tid === OWNER_ID) return sendJson(res, 400, { error: 'Владельца нельзя' })
        const b = await readJsonBody(req); const banned = !!b.banned
        if (banned) { if (!db.banned.includes(tid)) db.banned.push(tid); logAudit(user.id, 'user.ban', { targetId: tid }) } else { db.banned = db.banned.filter((x) => x !== tid); logAudit(user.id, 'user.unban', { targetId: tid }) }
        commit('users'); return sendJson(res, 200, { ok: true })
      }
      const mm = pathname.match(/^\/api\/owner\/users\/([^/]+)\/mute$/)
      if (mm && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const tid = Number(decodeURIComponent(mm[1])); if (!tid) return sendJson(res, 400, { error: 'Неверный ID' })
        const b = await readJsonBody(req); const muted = !!b.muted; db.muted = db.muted || []
        if (muted) { if (!db.muted.includes(tid)) db.muted.push(tid); logAudit(user.id, 'user.mute', { targetId: tid }) } else { db.muted = db.muted.filter((x) => x !== tid); logAudit(user.id, 'user.unmute', { targetId: tid }) }
        commit('users'); return sendJson(res, 200, { ok: true })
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
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: 'Internal Server Error' })) }
  }
})

const PORT = Number(process.env.PORT) || 3000
server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server started on port ${PORT}`)
  console.log(`Mini App version: v7`)
  console.log(`Владелец: ${OWNER_USERNAME} (${OWNER_ID})`)
})

bot.start({ onStart: (botInfo) => console.log(`Бот @${botInfo.username} запущен!`) })
