import { Bot, InlineKeyboard } from 'grammy'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

const OWNER_ID = 7883953756
const OWNER_USERNAME = 'Dimo0nchik'
const WEBAPP_URL = 'https://bot-1798009298-9261-bart0s.bothost.tech/?v=8'
const BOT_TOKEN = '9110688511:AAF7MPwR6joRu6732IrBuG8hPD0ZwEQ8fvQ'

const TURN_TIME_MS = 60_000
const REVEAL_WINDOW_MS = 2500
const AUTO_NEXT_HAND_DELAY = 3000

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.join(__dirname, 'dist')
const DATA_FILE = path.join(__dirname, 'data.json')

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.log('Mini App не собран. Запускаю сборку (npm run build)...')
  try {
    execSync('npm run build', { cwd: __dirname, stdio: 'inherit' })
    console.log('Сборка Mini App завершена успешно.')
  } catch (err) {
    console.error('Ошибка сборки Mini App:', err)
  }
}

function defaultDb() {
  return {
    users: {},
    tournaments: [
      {
        id: 'demo-1',
        title: 'Демо-турнир по колесу',
        description: 'Пробный турнир для проверки платформы.',
        rules: '',
        gameType: 'wheel',
        status: 'open',
        visibility: 'public',
        joinRequests: [],
        startAt: new Date(Date.now() + 3600_000).toISOString(),
        endAt: null,
        createdBy: OWNER_ID,
        admins: [],
        participants: [],
        seated: [],
        chat: [],
        createdAt: new Date().toISOString(),
        pokerConfig: { startingStack: 1000, smallBlind: 10, bigBlind: 20 },
        pokerStacks: null,
        gameState: null,
        finalResults: null,
      },
    ],
    banned: [],
    muted: [],
    globalAdmins: [],
    announcements: [
      { id: 'ann-1', text: 'Добро пожаловать на платформу турниров!', createdAt: new Date().toISOString() },
    ],
    auditLog: [],
  }
}

function loadDb() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))
      return {
        ...defaultDb(),
        ...parsed,
        users: parsed.users || {},
        tournaments: (parsed.tournaments || []).map((t) => ({
          ...t,
          visibility: t.visibility || 'public',
          joinRequests: t.joinRequests || [],
          seated: t.seated || [],
          chat: t.chat || [],
          finalResults: t.finalResults || null,
        })),
        banned: parsed.banned || [],
        muted: parsed.muted || [],
        globalAdmins: parsed.globalAdmins || [],
        announcements: parsed.announcements || [],
        auditLog: parsed.auditLog || [],
      }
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

const sseClients = new Set()
function broadcastUpdate(type = 'update') {
  const payload = `event: update\ndata: ${JSON.stringify({ type, at: Date.now() })}\n\n`
  for (const client of sseClients) {
    try { client.write(payload) } catch { sseClients.delete(client) }
  }
}
function commit(type = 'update') {
  saveDb(db)
  broadcastUpdate(type)
}
setInterval(() => {
  for (const client of sseClients) {
    try { client.write(': ping\n\n') } catch { sseClients.delete(client) }
  }
}, 25000)

function logAudit(actorId, action, details = {}) {
  db.auditLog.unshift({ id: crypto.randomUUID(), actorId, action, details, createdAt: new Date().toISOString() })
  if (db.auditLog.length > 500) db.auditLog.length = 500
}

// ===================== AUTH =====================
function validateInitData(initData) {
  if (!initData) return null
  try {
    const params = new URLSearchParams(initData)
    const hash = params.get('hash')
    if (!hash) return null
    params.delete('hash')
    const authDate = Number(params.get('auth_date') || 0)
    if (!authDate || Date.now() / 1000 - authDate > 86400) return null
    const dataCheckString = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n')
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest()
    const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex')
    if (calculatedHash !== hash) return null
    const userRaw = params.get('user')
    if (!userRaw) return null
    const user = JSON.parse(userRaw)
    if (!user?.id) return null
    return user
  } catch { return null }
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
  const changed = !existing || existing.firstName !== updated.firstName || existing.username !== updated.username || existing.lastName !== updated.lastName || existing.photoUrl !== updated.photoUrl
  db.users[id] = updated
  if (changed) saveDb(db)
  return updated
}

function getRole(userId) {
  if (userId === OWNER_ID) return 'owner'
  if (db.banned.includes(userId)) return 'banned'
  if ((db.globalAdmins || []).includes(userId)) return 'admin'
  if (db.tournaments.some((t) => Array.isArray(t.admins) && t.admins.includes(userId))) return 'admin'
  return 'participant'
}

function isGlobalAdmin(userId) {
  return userId === OWNER_ID || (db.globalAdmins || []).includes(userId)
}

function userInfo(uid) {
  const u = db.users[uid]
  return {
    id: uid,
    firstName: u?.firstName || `Игрок #${String(uid).slice(-4)}`,
    username: u?.username || '',
    photoUrl: u?.photoUrl || '',
  }
}

function enrichTournament(t, viewerId) {
  const joinRequests = t.joinRequests || []
  const myRequest = joinRequests.find((r) => r.userId === viewerId)
  const canManage = viewerId === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(viewerId)) || t.createdBy === viewerId
  return {
    ...t,
    joinRequests: undefined,
    gameState: undefined,
    pokerStacks: undefined,
    chat: undefined,
    seated: undefined,
    seatedCount: (t.seated || []).length,
    seatedInfo: (t.seated || []).map(userInfo),
    participantsCount: t.participants.length,
    participantsInfo: t.participants.map(userInfo),
    adminsInfo: (t.admins || []).map(userInfo),
    joinRequestsCount: joinRequests.length,
    joinRequestsInfo: canManage
      ? joinRequests.map((r) => ({ ...userInfo(r.userId), createdAt: r.createdAt }))
      : undefined,
    myRequestStatus: myRequest ? 'pending' : null,
    joined: t.participants.includes(viewerId),
    mySeated: (t.seated || []).includes(viewerId),
    canManage,
    isCreator: t.createdBy === viewerId,
  }
}

function resolveUserQuery(rawQuery) {
  const q = String(rawQuery || '').trim()
  if (!q) return null
  if (/^\d+$/.test(q)) {
    const id = Number(q)
    if (!db.users[id]) {
      db.users[id] = { id, firstName: `Игрок #${String(id).slice(-4)}`, lastName: '', username: '', photoUrl: '', lastSeenAt: new Date().toISOString() }
    }
    return db.users[id]
  }
  const uname = q.replace(/^@/, '').toLowerCase()
  return Object.values(db.users).find((u) => (u.username || '').toLowerCase() === uname) || null
}

// ===================== POKER CARDS =====================
const RANKS = ['2','3','4','5','6','7','8','9','T','J','Q','K','A']
const SUITS = ['s','h','d','c']
const RANK_VALUES = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 }

function createDeck() {
  const deck = []
  for (const r of RANKS) for (const s of SUITS) deck.push(r + s)
  return deck
}
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}
function parseCard(card) { return { rank: RANK_VALUES[card[0]], suit: card[1], str: card } }

function evaluate7(cards) {
  const parsed = cards.map(parseCard)
  const byRank = {}
  const bySuit = { s: [], h: [], d: [], c: [] }
  for (const c of parsed) {
    byRank[c.rank] = (byRank[c.rank] || 0) + 1
    bySuit[c.suit].push(c.rank)
  }
  let flushSuit = null
  for (const s of SUITS) if (bySuit[s].length >= 5) { flushSuit = s; break }
  let flushRanks = null
  if (flushSuit) flushRanks = bySuit[flushSuit].slice().sort((a, b) => b - a)

  function findStraight(ranks) {
    const uniq = [...new Set(ranks)].sort((a, b) => b - a)
    if (uniq.includes(14)) uniq.push(1)
    const sorted = [...new Set(uniq)].sort((a, b) => b - a)
    for (let i = 0; i < sorted.length - 4; i++) if (sorted[i] - sorted[i + 4] === 4) return sorted[i]
    return null
  }
  const straightHigh = findStraight(parsed.map((c) => c.rank))
  if (flushSuit) {
    const sfHigh = findStraight(bySuit[flushSuit])
    if (sfHigh) {
      const isRoyal = sfHigh === 14
      return { rank: isRoyal ? 9 : 8, kickers: [sfHigh], name: isRoyal ? 'Роял-флеш' : 'Стрит-флеш' }
    }
  }
  let fourRank = null
  let threeRanks = []
  let pairRanks = []
  for (const r of Object.keys(byRank)) {
    const cnt = byRank[r]
    const rv = Number(r)
    if (cnt === 4) fourRank = rv
    else if (cnt === 3) threeRanks.push(rv)
    else if (cnt === 2) pairRanks.push(rv)
  }
  threeRanks.sort((a, b) => b - a)
  pairRanks.sort((a, b) => b - a)
  if (fourRank) {
    const kicker = Math.max(...parsed.filter((c) => c.rank !== fourRank).map((c) => c.rank))
    return { rank: 7, kickers: [fourRank, kicker], name: 'Каре' }
  }
  if (threeRanks.length > 0 && (pairRanks.length > 0 || threeRanks.length > 1)) {
    const three = threeRanks[0]
    let pair = pairRanks[0]
    if (!pair && threeRanks.length > 1) pair = threeRanks[1]
    return { rank: 6, kickers: [three, pair], name: 'Фулл-хаус' }
  }
  if (flushRanks) return { rank: 5, kickers: flushRanks.slice(0, 5), name: 'Флеш' }
  if (straightHigh) return { rank: 4, kickers: [straightHigh], name: 'Стрит' }
  if (threeRanks.length > 0) {
    const three = threeRanks[0]
    const kickers = parsed.filter((c) => c.rank !== three).map((c) => c.rank).sort((a, b) => b - a).slice(0, 2)
    return { rank: 3, kickers: [three, ...kickers], name: 'Тройка' }
  }
  if (pairRanks.length >= 2) {
    const [p1, p2] = pairRanks
    const kicker = Math.max(...parsed.filter((c) => c.rank !== p1 && c.rank !== p2).map((c) => c.rank))
    return { rank: 2, kickers: [p1, p2, kicker], name: 'Две пары' }
  }
  if (pairRanks.length === 1) {
    const p = pairRanks[0]
    const kickers = parsed.filter((c) => c.rank !== p).map((c) => c.rank).sort((a, b) => b - a).slice(0, 3)
    return { rank: 1, kickers: [p, ...kickers], name: 'Пара' }
  }
  const high = parsed.map((c) => c.rank).sort((a, b) => b - a).slice(0, 5)
  return { rank: 0, kickers: high, name: 'Старшая карта' }
}

function compareHands(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank
  for (let i = 0; i < Math.max(a.kickers.length, b.kickers.length); i++) {
    const ka = a.kickers[i] || 0
    const kb = b.kickers[i] || 0
    if (ka !== kb) return ka - kb
  }
  return 0
}

// ===================== POKER LOGIC =====================
function activePlayers(t) {
  if (!t.gameState) return []
  return Object.keys(t.gameState.players).filter((id) => !t.gameState.players[id].folded)
}
function getNextActiveFrom(ids, fromId, players) {
  const startIdx = ids.indexOf(Number(fromId))
  if (startIdx === -1) {
    for (const pid of ids) {
      const p = players[pid]
      if (!p.folded && !p.allIn) return Number(pid)
    }
    return null
  }
  for (let i = 1; i <= ids.length; i++) {
    const idx = (startIdx + i) % ids.length
    const pid = ids[idx]
    const p = players[pid]
    if (!p.folded && !p.allIn) return Number(pid)
  }
  return null
}

function finalizeTournament(t) {
  if (t.finalResults) return
  const results = t.participants.map((id) => ({
    userId: id,
    stack: t.gameType === 'poker' ? (t.pokerStacks?.[id] ?? 0) : 0,
    place: 0,
  }))
  results.sort((a, b) => b.stack - a.stack)
  let lastStack = null
  let lastPlace = 0
  for (let i = 0; i < results.length; i++) {
    if (results[i].stack === lastStack) {
      results[i].place = lastPlace
    } else {
      results[i].place = i + 1
      lastPlace = i + 1
      lastStack = results[i].stack
    }
  }
  t.finalResults = results
}

function startPokerHand(t) {
  const seatedIds = (t.seated || []).filter((id) => db.users[id])
  if (seatedIds.length < 2) throw new Error('Нужно минимум 2 игрока за столом')
  if (!t.pokerStacks) {
    t.pokerStacks = {}
    for (const id of t.participants) t.pokerStacks[id] = t.pokerConfig.startingStack
  }
  for (const id of seatedIds) {
    if (t.pokerStacks[id] === undefined) t.pokerStacks[id] = t.pokerConfig.startingStack
  }
  const activeIds = seatedIds.filter((id) => (t.pokerStacks[id] || 0) > 0)
  if (activeIds.length < 2) throw new Error('Нужно минимум 2 игрока с фишками')

  const prevHandNumber = t.gameState?.handNumber || 0
  const deck = shuffle(createDeck())
  const players = {}
  for (const id of activeIds) {
    players[id] = {
      cards: [deck.pop(), deck.pop()],
      stack: t.pokerStacks[id],
      bet: 0,
      folded: false,
      allIn: false,
      acted: false,
      lastAction: null,
    }
  }
  const ids = Object.keys(players).map(Number).sort((a, b) => a - b)
  const prevDealer = t.gameState?.dealerId
  let dealerIdx
  if (prevDealer && ids.includes(prevDealer)) {
    const prevIdx = ids.indexOf(prevDealer)
    dealerIdx = (prevIdx + 1) % ids.length
  } else {
    dealerIdx = Math.floor(Math.random() * ids.length)
  }
  const dealerId = ids[dealerIdx]

  const isHeadsUp = ids.length === 2
  const sbId = isHeadsUp ? dealerId : ids[(dealerIdx + 1) % ids.length]
  const bbId = isHeadsUp ? ids[(dealerIdx + 1) % ids.length] : ids[(dealerIdx + 2) % ids.length]

  const sb = players[sbId]
  const bb = players[bbId]
  const sbAmount = Math.min(t.pokerConfig.smallBlind, sb.stack)
  const bbAmount = Math.min(t.pokerConfig.bigBlind, bb.stack)
  sb.stack -= sbAmount; sb.bet = sbAmount
  if (sb.stack === 0) sb.allIn = true
  bb.stack -= bbAmount; bb.bet = bbAmount
  if (bb.stack === 0) bb.allIn = true
  const pot = sbAmount + bbAmount
  const currentBet = bbAmount
  const firstPlayerId = isHeadsUp ? sbId : getNextActiveFrom(ids, bbId, players)

  t.gameState = {
    phase: 'preflop',
    deck,
    communityCards: [],
    players,
    pot,
    currentBet,
    currentPlayerId: firstPlayerId,
    dealerId, sbId, bbId,
    turnStartedAt: Date.now(),
    winners: [],
    winAmounts: {},
    showdownHands: null,
    finishedAt: null,
    handNumber: prevHandNumber + 1,
    revealDeadline: null,
    revealVotes: {},
    revealedPlayers: [],
    revealApplied: false,
  }
}

function endStreet(t) {
  const gs = t.gameState
  for (const pid of Object.keys(gs.players)) {
    gs.players[pid].bet = 0
    gs.players[pid].acted = false
    gs.players[pid].lastAction = null
  }
  gs.currentBet = 0
  const active = activePlayers(t)
  if (active.length <= 1) { finishShowdown(t); return }
  if (gs.phase === 'preflop') { gs.phase = 'flop'; gs.communityCards.push(gs.deck.pop(), gs.deck.pop(), gs.deck.pop()) }
  else if (gs.phase === 'flop') { gs.phase = 'turn'; gs.communityCards.push(gs.deck.pop()) }
  else if (gs.phase === 'turn') { gs.phase = 'river'; gs.communityCards.push(gs.deck.pop()) }
  else if (gs.phase === 'river') { finishShowdown(t); return }
  const ids = Object.keys(gs.players).map(Number).sort((a, b) => a - b)
  const next = getNextActiveFrom(ids, gs.dealerId, gs.players)
  if (next === null) {
    while (gs.phase !== 'river' && gs.phase !== 'finished') {
      if (gs.phase === 'preflop') { gs.phase = 'flop'; gs.communityCards.push(gs.deck.pop(), gs.deck.pop(), gs.deck.pop()) }
      else if (gs.phase === 'flop') { gs.phase = 'turn'; gs.communityCards.push(gs.deck.pop()) }
      else if (gs.phase === 'turn') { gs.phase = 'river'; gs.communityCards.push(gs.deck.pop()) }
    }
    finishShowdown(t)
    return
  }
  gs.currentPlayerId = next
  gs.turnStartedAt = Date.now()
}

function finishShowdown(t) {
  const gs = t.gameState
  const active = activePlayers(t)
  const now = Date.now()
  let showdownHands = null

  if (active.length === 1) {
    const winner = Number(active[0])
    const amount = gs.pot
    gs.players[winner].stack += amount
    gs.winners = [winner]
    gs.winAmounts = { [String(winner)]: amount }
    gs.pot = 0
  } else if (active.length > 1) {
    const hands = {}
    for (const pid of active) {
      const p = gs.players[pid]
      hands[pid] = evaluate7([...p.cards, ...gs.communityCards])
    }
    let best = null
    let winners = []
    for (const pid of active) {
      if (!best || compareHands(hands[pid], best) > 0) { best = hands[pid]; winners = [Number(pid)] }
      else if (compareHands(hands[pid], best) === 0) winners.push(Number(pid))
    }
    const totalPot = gs.pot
    const share = Math.floor(totalPot / winners.length)
    const winAmounts = {}
    let distributed = 0
    for (const w of winners) { gs.players[w].stack += share; winAmounts[String(w)] = share; distributed += share }
    const remainder = totalPot - distributed
    if (remainder > 0 && winners.length > 0) {
      gs.players[winners[0]].stack += remainder
      winAmounts[String(winners[0])] = (winAmounts[String(winners[0])] || 0) + remainder
    }
    gs.pot = 0
    gs.winners = winners
    gs.winAmounts = winAmounts
    showdownHands = hands
  } else {
    gs.winners = []
    gs.winAmounts = {}
  }

  gs.phase = 'finished'
  gs.showdownHands = showdownHands
  gs.finishedAt = now
  gs.revealDeadline = now + REVEAL_WINDOW_MS
  gs.revealVotes = {}
  gs.revealedPlayers = []
  gs.revealApplied = false
  updateStacksFromGame(t)
}

function updateStacksFromGame(t) {
  const gs = t.gameState
  if (!gs) return
  t.pokerStacks = t.pokerStacks || {}
  for (const pid of Object.keys(gs.players)) {
    t.pokerStacks[pid] = gs.players[pid].stack
  }
}

function applyPokerAction(t, userId, action, amount) {
  const gs = t.gameState
  if (!gs || gs.phase === 'finished') throw new Error('Игра завершена')
  if (gs.currentPlayerId !== userId) throw new Error('Сейчас не ваш ход')
  const p = gs.players[userId]
  if (!p || p.folded) throw new Error('Вы не в игре')
  if (p.allIn) throw new Error('Вы уже в олл-ине')
  const toCall = gs.currentBet - p.bet

  if (action === 'fold') {
    p.folded = true
    p.lastAction = { type: 'fold' }
  } else if (action === 'check') {
    if (toCall !== 0) throw new Error('Нельзя чекнуть, нужно уравнять')
    p.lastAction = { type: 'check' }
  } else if (action === 'call') {
    if (toCall <= 0) throw new Error('Нечего уравнивать')
    const callAmt = Math.min(p.stack, toCall)
    p.stack -= callAmt
    p.bet += callAmt
    gs.pot += callAmt
    if (p.stack === 0) p.allIn = true
    p.lastAction = p.allIn
      ? { type: 'call', amount: callAmt, allIn: true }
      : { type: 'call', amount: callAmt }
  } else if (action === 'raise') {
    const minRaise = gs.currentBet + t.pokerConfig.bigBlind
    const maxRaise = p.stack + p.bet
    let raiseTo = Number(amount)
    if (!Number.isFinite(raiseTo)) raiseTo = minRaise
    raiseTo = Math.round(raiseTo)
    if (raiseTo > maxRaise) throw new Error(`Максимум: ${maxRaise}`)
    const isAllIn = raiseTo === maxRaise
    if (!isAllIn && raiseTo < minRaise) throw new Error(`Минимальный рейз: ${minRaise}`)
    const need = raiseTo - p.bet
    p.stack -= need
    p.bet = raiseTo
    gs.pot += need
    if (p.stack === 0) p.allIn = true
    if (raiseTo > gs.currentBet) {
      gs.currentBet = raiseTo
      for (const pid of Object.keys(gs.players)) {
        if (Number(pid) !== userId) gs.players[pid].acted = false
      }
    }
    p.lastAction = p.allIn
      ? { type: 'raise', amount: raiseTo, allIn: true }
      : { type: 'raise', amount: raiseTo }
  } else {
    throw new Error('Неизвестное действие')
  }

  p.acted = true
  const active = activePlayers(t)
  if (active.length <= 1) {
    finishShowdown(t)
    gs.turnStartedAt = Date.now()
    return
  }
  const allActed = active.every((pid) => {
    const pl = gs.players[pid]
    return pl.acted && (pl.bet === gs.currentBet || pl.allIn)
  })
  if (allActed) {
    endStreet(t)
    return
  }
  const ids = Object.keys(gs.players).map(Number).sort((a, b) => a - b)
  const next = getNextActiveFrom(ids, userId, gs.players)
  if (next === null) {
    while (gs.phase !== 'river' && gs.phase !== 'finished') {
      if (gs.phase === 'preflop') { gs.phase = 'flop'; gs.communityCards.push(gs.deck.pop(), gs.deck.pop(), gs.deck.pop()) }
      else if (gs.phase === 'flop') { gs.phase = 'turn'; gs.communityCards.push(gs.deck.pop()) }
      else if (gs.phase === 'turn') { gs.phase = 'river'; gs.communityCards.push(gs.deck.pop()) }
    }
    if (gs.phase !== 'finished') finishShowdown(t)
    gs.turnStartedAt = Date.now()
  } else {
    gs.currentPlayerId = next
    gs.turnStartedAt = Date.now()
  }
}

function maybeAutoStartPoker(t) {
  if (t.gameType !== 'poker') return false
  if (t.status !== 'live') return false
  const gs = t.gameState
  const seated = (t.seated || []).filter((id) => db.users[id])
  const stacks = t.pokerStacks || {}
  const withChips = seated.filter((id) => (stacks[id] ?? t.pokerConfig.startingStack) > 0)
  if (withChips.length < 2) return false
  if (gs && gs.phase !== 'finished') return false
  if (gs && gs.phase === 'finished') {
    if (!gs.revealApplied) return false
    if (gs.finishedAt && Date.now() - gs.finishedAt < AUTO_NEXT_HAND_DELAY) return false
  }
  try { startPokerHand(t); return true } catch { return false }
}

setInterval(() => {
  let changed = false
  const now = Date.now()
  for (const t of db.tournaments) {
    if (t.status === 'scheduled' && t.startAt && new Date(t.startAt).getTime() <= now) {
      let canStart = true
      if (t.gameType === 'poker') {
        const seated = (t.seated || []).filter((id) => db.users[id])
        const stacks = t.pokerStacks || {}
        const withChips = seated.filter((id) => (stacks[id] ?? t.pokerConfig.startingStack) > 0)
        canStart = withChips.length >= 2
      }
      if (canStart) {
        t.status = 'live'
        logAudit(null, 'tournament.auto_start', { tournamentId: t.id })
        changed = true
      }
    }

    const gs = t.gameState
    if (gs && gs.phase === 'finished' && !gs.revealApplied && gs.revealDeadline && now >= gs.revealDeadline) {
      const votes = gs.revealVotes || {}
      gs.revealedPlayers = Object.keys(votes).filter((pid) => votes[pid]).map(Number)
      gs.revealApplied = true
      changed = true
    }

    if (t.gameType === 'poker' && t.status === 'live') {
      if (gs && gs.phase === 'finished' && gs.revealApplied) {
        const stacks = t.pokerStacks || {}
        const withChips = t.participants.filter((id) => (stacks[id] ?? t.pokerConfig.startingStack) > 0)
        if (withChips.length < 2) {
          t.status = 'finished'
          if (!t.endAt) t.endAt = new Date().toISOString()
          finalizeTournament(t)
          logAudit(null, 'tournament.auto_finish', { tournamentId: t.id, winnerId: withChips[0] || null })
          changed = true
          continue
        }
      }
      if (maybeAutoStartPoker(t)) { changed = true; continue }
    }

    if (!gs || gs.phase === 'finished') continue
    if (now - gs.turnStartedAt > TURN_TIME_MS) {
      try {
        const pid = gs.currentPlayerId
        if (pid) {
          const p = gs.players[pid]
          if (p && !p.folded && !p.allIn) {
            const toCall = gs.currentBet - p.bet
            applyPokerAction(t, pid, toCall === 0 ? 'check' : 'fold')
            changed = true
          }
        }
      } catch {}
    }
  }
  if (changed) commit('poker')
}, 1000)

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk; if (body.length > 1_000_000) reject(new Error('Body too large')) })
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}) } catch { reject(new Error('Invalid JSON')) } })
    req.on('error', reject)
  })
}

// ===================== BOT =====================
const bot = new Bot(BOT_TOKEN)
bot.command('start', async (ctx) => {
  const firstName = ctx.from?.first_name || 'друг'
  const keyboard = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL)
  await ctx.reply(`Привет, ${firstName}! 👋\n\nДобро пожаловать на платформу турниров.\nНажми кнопку ниже, чтобы открыть Mini App.`, { reply_markup: keyboard })
})
bot.on('message', async (ctx) => {
  const keyboard = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL)
  await ctx.reply('Нажми кнопку ниже, чтобы открыть приложение 👇', { reply_markup: keyboard })
})
bot.catch((err) => console.error('Ошибка бота:', err))

// ===================== HTTP =====================
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const pathname = urlObj.pathname

    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
      res.write(`event: connected\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`)
      sseClients.add(res)
      req.on('close', () => sseClients.delete(res))
      return
    }

    if (pathname.startsWith('/api/')) {
      const user = getAuthUser(req)
      if (pathname === '/api/me' && req.method === 'GET') {
        if (!user) return sendJson(res, 200, { authenticated: false, role: 'guest', user: null, isOwner: false, ownerId: OWNER_ID })
        return sendJson(res, 200, { authenticated: true, role: getRole(user.id), isOwner: user.id === OWNER_ID, isGlobalAdmin: isGlobalAdmin(user.id), ownerId: OWNER_ID, user })
      }
      if (!user) return sendJson(res, 401, { error: 'Требуется авторизация Telegram' })
      const role = getRole(user.id)
      if (role === 'banned') return sendJson(res, 403, { error: 'Доступ к платформе ограничен владельцем' })

      if (pathname === '/api/announcements' && req.method === 'GET') return sendJson(res, 200, { announcements: db.announcements.slice(0, 20) })
      if (pathname === '/api/announcements' && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const body = await readJsonBody(req)
        const text = String(body.text || '').trim()
        if (!text) return sendJson(res, 400, { error: 'Пустой текст' })
        const ann = { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() }
        db.announcements.unshift(ann)
        logAudit(user.id, 'announcement.create', { id: ann.id })
        commit('announcements')
        return sendJson(res, 201, { announcement: ann })
      }
      const annDeleteMatch = pathname.match(/^\/api\/announcements\/([^/]+)$/)
      if (annDeleteMatch && req.method === 'DELETE') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const id = decodeURIComponent(annDeleteMatch[1])
        db.announcements = db.announcements.filter((a) => a.id !== id)
        logAudit(user.id, 'announcement.delete', { id })
        commit('announcements')
        return sendJson(res, 200, { ok: true })
      }

      if (pathname === '/api/tournaments' && req.method === 'GET') {
        const list = db.tournaments
          .filter((t) => (role === 'owner' || role === 'admin' ? true : t.status !== 'draft'))
          .map((t) => enrichTournament(t, user.id))
        return sendJson(res, 200, { tournaments: list })
      }

      if (pathname === '/api/tournaments' && req.method === 'POST') {
        if (!isGlobalAdmin(user.id)) return sendJson(res, 403, { error: 'Только владелец или глобальный админ' })
        const body = await readJsonBody(req)
        const title = String(body.title || '').trim()
        if (!title) return sendJson(res, 400, { error: 'Укажите название' })
        const gameType = body.gameType === 'poker' ? 'poker' : 'wheel'
        const visibility = body.visibility === 'private' ? 'private' : 'public'

        let status = 'open'
        let startAtIso = new Date().toISOString()
        if (body.startAt) {
          const parsed = new Date(body.startAt)
          if (!isNaN(parsed.getTime())) {
            startAtIso = parsed.toISOString()
            if (parsed > new Date()) status = 'scheduled'
          }
        }

        const tournament = {
          id: crypto.randomUUID(), title,
          description: String(body.description || '').trim(),
          rules: '',
          gameType, status, visibility,
          joinRequests: [],
          startAt: startAtIso,
          endAt: null, createdBy: user.id, admins: [], participants: [], seated: [], chat: [],
          createdAt: new Date().toISOString(),
          pokerConfig: { startingStack: 1000, smallBlind: 10, bigBlind: 20 },
          pokerStacks: null,
          gameState: null,
          finalResults: null,
        }
        db.tournaments.unshift(tournament)
        logAudit(user.id, 'tournament.create', { tournamentId: tournament.id, title })
        commit('tournaments')
        return sendJson(res, 201, { tournament: enrichTournament(tournament, user.id) })
      }

      const statusMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/status$/)
      if (statusMatch && req.method === 'PATCH') {
        const id = decodeURIComponent(statusMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const canManage = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!canManage) return sendJson(res, 403, { error: 'Нет прав' })
        const body = await readJsonBody(req)
        const allowed = ['draft', 'open', 'live', 'finished', 'scheduled']
        if (!allowed.includes(body.status)) return sendJson(res, 400, { error: 'Недопустимый статус' })
        t.status = body.status
        if (body.status === 'finished') {
          if (!t.endAt) t.endAt = new Date().toISOString()
          finalizeTournament(t)
        }
        if (body.status === 'live' && t.gameType === 'poker') maybeAutoStartPoker(t)
        logAudit(user.id, 'tournament.status', { tournamentId: t.id, status: t.status })
        commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      const joinMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/join$/)
      if (joinMatch && req.method === 'POST') {
        const id = decodeURIComponent(joinMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Запись закрыта' })
        const canManage = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (t.visibility === 'private' && !canManage) return sendJson(res, 403, { error: 'Это закрытый турнир. Подайте заявку.' })
        if (!t.participants.includes(user.id)) {
          t.participants.push(user.id)
          logAudit(user.id, 'tournament.join', { tournamentId: t.id })
          commit('tournaments')
        }
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      const applyMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/apply$/)
      if (applyMatch && req.method === 'POST') {
        const id = decodeURIComponent(applyMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status !== 'open' && t.status !== 'scheduled') return sendJson(res, 400, { error: 'Запись закрыта' })
        if (t.visibility !== 'private') return sendJson(res, 400, { error: 'Открытый турнир, вступайте напрямую' })
        if (t.participants.includes(user.id)) return sendJson(res, 400, { error: 'Вы уже участник' })
        t.joinRequests = t.joinRequests || []
        if (t.joinRequests.some((r) => r.userId === user.id)) return sendJson(res, 400, { error: 'Заявка уже отправлена' })
        t.joinRequests.push({ userId: user.id, createdAt: new Date().toISOString() })
        logAudit(user.id, 'tournament.apply', { tournamentId: t.id })
        commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      const requestMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/requests\/([^/]+)\/(approve|reject)$/)
      if (requestMatch && req.method === 'POST') {
        const id = decodeURIComponent(requestMatch[1])
        const targetId = Number(decodeURIComponent(requestMatch[2]))
        const action = requestMatch[3]
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const canManage = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!canManage) return sendJson(res, 403, { error: 'Нет прав' })
        t.joinRequests = (t.joinRequests || []).filter((r) => r.userId !== targetId)
        if (action === 'approve') {
          if (!t.participants.includes(targetId)) t.participants.push(targetId)
          logAudit(user.id, 'tournament.request.approve', { tournamentId: id, targetId })
        } else {
          logAudit(user.id, 'tournament.request.reject', { tournamentId: id, targetId })
        }
        commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      const seatMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/(seat|unseat)$/)
      if (seatMatch && req.method === 'POST') {
        const id = decodeURIComponent(seatMatch[1])
        const action = seatMatch[2]
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Только для покера' })

        if (action === 'seat') {
          if (t.status === 'finished' || t.status === 'cancelled') return sendJson(res, 400, { error: 'Турнир завершён' })
          if (t.pokerStacks && t.pokerStacks[user.id] === 0) return sendJson(res, 400, { error: 'Вы выбыли из турнира' })
          if (!t.participants.includes(user.id)) {
            if (t.visibility === 'private') return sendJson(res, 403, { error: 'Это закрытый турнир. Подайте заявку.' })
            t.participants.push(user.id)
          }
          t.seated = t.seated || []
          if (!t.seated.includes(user.id)) t.seated.push(user.id)
          if (t.pokerStacks && t.pokerStacks[user.id] === undefined) {
            t.pokerStacks[user.id] = t.pokerConfig.startingStack
          }
          if (t.status === 'open' && t.seated.length >= 2) {
            t.status = 'live'
            logAudit(user.id, 'tournament.auto_start', { tournamentId: t.id })
          }
          if (t.status === 'live') maybeAutoStartPoker(t)
          commit('tournaments')
          return sendJson(res, 200, { ok: true, seated: true, tournament: enrichTournament(t, user.id) })
        } else {
          if (t.gameState && t.gameState.phase !== 'finished' && t.gameState.players && t.gameState.players[user.id]) {
            return sendJson(res, 400, { error: 'Нельзя выйти во время раздачи' })
          }
          t.seated = (t.seated || []).filter((x) => x !== user.id)
          commit('tournaments')
          return sendJson(res, 200, { ok: true, seated: false, tournament: enrichTournament(t, user.id) })
        }
      }

      const kickMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/kick$/)
      if (kickMatch && req.method === 'POST') {
        const id = decodeURIComponent(kickMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const canManage = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!canManage) return sendJson(res, 403, { error: 'Нет прав' })
        const body = await readJsonBody(req)
        const targetId = Number(body.userId)
        if (!targetId) return sendJson(res, 400, { error: 'Неверный ID' })
        if (targetId === OWNER_ID) return sendJson(res, 400, { error: 'Нельзя кикнуть владельца' })
        t.participants = t.participants.filter((uid) => uid !== targetId)
        t.seated = (t.seated || []).filter((uid) => uid !== targetId)
        t.admins = (t.admins || []).filter((uid) => uid !== targetId)
        t.joinRequests = (t.joinRequests || []).filter((r) => r.userId !== targetId)
        if (t.pokerStacks) delete t.pokerStacks[targetId]
        if (t.gameState && t.gameState.players && t.gameState.players[targetId]) {
          const p = t.gameState.players[targetId]
          p.folded = true
          p.lastAction = { type: 'fold' }
          p.stack = 0
          if (t.gameState.currentPlayerId === targetId) {
            const ids = Object.keys(t.gameState.players).map(Number).sort((a, b) => a - b)
            const next = getNextActiveFrom(ids, targetId, t.gameState.players)
            if (next) { t.gameState.currentPlayerId = next; t.gameState.turnStartedAt = Date.now() }
            else { finishShowdown(t) }
          }
          const active = activePlayers(t)
          if (active.length <= 1 && t.gameState.phase !== 'finished') finishShowdown(t)
        }
        logAudit(user.id, 'tournament.kick', { tournamentId: t.id, targetId })
        commit('tournaments')
        return sendJson(res, 200, { ok: true })
      }

      const leaveMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/leave$/)
      if (leaveMatch && req.method === 'POST') {
        const id = decodeURIComponent(leaveMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status === 'live' || t.status === 'finished') return sendJson(res, 400, { error: 'Нельзя выйти' })
        t.participants = t.participants.filter((uid) => uid !== user.id)
        t.seated = (t.seated || []).filter((uid) => uid !== user.id)
        logAudit(user.id, 'tournament.leave', { tournamentId: t.id })
        commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      const adminMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/admins$/)
      if (adminMatch && req.method === 'PATCH') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только владелец' })
        const id = decodeURIComponent(adminMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const body = await readJsonBody(req)
        const action = body.action === 'remove' ? 'remove' : 'add'
        const target = resolveUserQuery(body.query)
        if (!target) return sendJson(res, 404, { error: 'Пользователь не найден' })
        if (target.id === OWNER_ID) return sendJson(res, 400, { error: 'Владелец не нуждается' })
        t.admins = t.admins || []
        if (action === 'add') { if (!t.admins.includes(target.id)) t.admins.push(target.id); logAudit(user.id, 'tournament.admin.add', { tournamentId: t.id, targetId: target.id }) }
        else { t.admins = t.admins.filter((x) => x !== target.id); logAudit(user.id, 'tournament.admin.remove', { tournamentId: t.id, targetId: target.id }) }
        commit('tournaments')
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id) })
      }

      const deleteMatch = pathname.match(/^\/api\/tournaments\/([^/]+)$/)
      if (deleteMatch && req.method === 'DELETE') {
        const id = decodeURIComponent(deleteMatch[1])
        const idx = db.tournaments.findIndex((x) => x.id === id)
        if (idx === -1) return sendJson(res, 404, { error: 'Турнир не найден' })
        const t = db.tournaments[idx]
        const canManage = user.id === OWNER_ID || (Array.isArray(t.admins) && t.admins.includes(user.id)) || t.createdBy === user.id
        if (!canManage) return sendJson(res, 403, { error: 'Нет прав' })
        db.tournaments.splice(idx, 1)
        logAudit(user.id, 'tournament.delete', { tournamentId: id, title: t.title })
        commit('tournaments')
        return sendJson(res, 200, { ok: true })
      }

      const chatMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/chat$/)
      if (chatMatch) {
        const id = decodeURIComponent(chatMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (chatMatch && req.method === 'GET') {
          const messages = (t.chat || []).slice(-80).map((m) => ({ ...m, ...userInfo(m.userId) }))
          return sendJson(res, 200, { messages })
        }
        if (req.method === 'POST') {
          if ((db.muted || []).includes(user.id)) return sendJson(res, 403, { error: 'Вы замучены' })
          const body = await readJsonBody(req)
          const text = String(body.text || '').trim().slice(0, 200)
          if (!text) return sendJson(res, 400, { error: 'Пустое сообщение' })
          t.chat = t.chat || []
          const msg = { id: crypto.randomUUID(), userId: user.id, text, createdAt: new Date().toISOString() }
          t.chat.push(msg)
          if (t.chat.length > 100) t.chat = t.chat.slice(-100)
          commit('chat')
          return sendJson(res, 201, { message: { ...msg, ...userInfo(user.id) } })
        }
      }

      if (pathname === '/api/results' && req.method === 'GET') {
        const list = db.tournaments
          .filter((t) => t.status === 'finished')
          .filter((t) => role === 'owner' || role === 'admin' || t.participants.includes(user.id))
          .map((t) => enrichTournament(t, user.id))
        return sendJson(res, 200, { results: list })
      }

      const resultsMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/results$/)
      if (resultsMatch && req.method === 'GET') {
        const id = decodeURIComponent(resultsMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.status !== 'finished') return sendJson(res, 400, { error: 'Турнир ещё не завершён' })
        const results = (t.finalResults || []).map((r) => ({ ...userInfo(r.userId), stack: r.stack, place: r.place }))
        return sendJson(res, 200, { tournament: enrichTournament(t, user.id), results })
      }

      const lobbyMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/lobby$/)
      if (lobbyMatch && req.method === 'GET') {
        const id = decodeURIComponent(lobbyMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Лобби только для покера' })
        const gs = t.gameState
        const stacks = {}
        for (const pid of t.participants) {
          if (gs && gs.players && gs.players[pid]) stacks[pid] = gs.players[pid].stack
          else if (t.pokerStacks && typeof t.pokerStacks[pid] === 'number') stacks[pid] = t.pokerStacks[pid]
          else stacks[pid] = t.pokerConfig.startingStack
        }
        const leaderboard = t.participants.map((pid) => {
          const u = userInfo(pid)
          const stack = stacks[pid] ?? 0
          const inHand = gs && gs.players && !!gs.players[pid]
          const folded = inHand ? gs.players[pid].folded : false
          let status = 'active'
          if (stack <= 0) status = 'eliminated'
          else if (folded) status = 'folded'
          return { ...u, stack, status, seated: (t.seated || []).includes(pid) }
        }).sort((a, b) => b.stack - a.stack)
        const seatedInfo = (t.seated || []).map(userInfo)
        const seatedCount = (t.seated || []).length
        const tables = [{
          id: 'table-1', name: 'Стол №1',
          status: t.status === 'live' ? (gs && gs.phase !== 'finished' ? 'hand_in_progress' : 'active') : 'waiting',
          playersCount: seatedCount, maxSeats: 8,
          smallBlind: t.pokerConfig.smallBlind, bigBlind: t.pokerConfig.bigBlind,
        }]
        const finalResults = (t.finalResults || []).map((r) => ({ ...userInfo(r.userId), stack: r.stack, place: r.place }))
        return sendJson(res, 200, {
          tournament: enrichTournament(t, user.id),
          tables, leaderboard, pokerConfig: t.pokerConfig,
          activeHand: gs ? { handNumber: gs.handNumber || 1, phase: gs.phase, pot: gs.pot, currentPlayerId: gs.currentPlayerId } : null,
          remainingWithChips: t.participants.filter((pid) => (stacks[pid] ?? 0) > 0).length,
          finalResults: t.status === 'finished' ? finalResults : null,
          seatedCount, seatedInfo,
          mySeated: (t.seated || []).includes(user.id),
        })
      }

      const pokerStateMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/state$/)
      if (pokerStateMatch && req.method === 'GET') {
        const id = decodeURIComponent(pokerStateMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const gs = t.gameState
        if (!gs) return sendJson(res, 200, { gameState: null })
        const myId = user.id
        const myPlayer = gs.players[myId]
        const revealApplied = !!gs.revealApplied
        const revealedPlayers = gs.revealedPlayers || []
        const handNames = {}
        if (gs.showdownHands) for (const pid of Object.keys(gs.showdownHands)) handNames[pid] = gs.showdownHands[pid].name
        const players = Object.keys(gs.players).map((pid) => {
          const p = gs.players[pid]
          const u = userInfo(Number(pid))
          let cards = null
          if (Number(pid) === myId) cards = p.cards
          else if (gs.phase === 'finished' && revealApplied && revealedPlayers.includes(Number(pid))) cards = p.cards
          return {
            ...u, stack: p.stack, bet: p.bet, folded: p.folded, cards,
            allIn: !!p.allIn,
            isCurrent: gs.currentPlayerId === Number(pid),
            isDealer: gs.dealerId === Number(pid),
            isSB: gs.sbId === Number(pid),
            isBB: gs.bbId === Number(pid),
            lastAction: p.lastAction || null,
          }
        })
        return sendJson(res, 200, {
          gameState: {
            phase: gs.phase, communityCards: gs.communityCards, pot: gs.pot, currentBet: gs.currentBet,
            currentPlayerId: gs.currentPlayerId, turnStartedAt: gs.turnStartedAt, turnLimitMs: TURN_TIME_MS,
            smallBlind: t.pokerConfig.smallBlind, bigBlind: t.pokerConfig.bigBlind,
            winners: gs.winners, winAmounts: gs.winAmounts || {}, handNames,
            handNumber: gs.handNumber || 1, finishedAt: gs.finishedAt,
            myCards: myPlayer ? myPlayer.cards : [], myTurn: gs.currentPlayerId === myId,
            myFolded: myPlayer ? myPlayer.folded : false,
            myAllIn: myPlayer ? !!myPlayer.allIn : false,
            revealDeadline: gs.revealDeadline || null,
            revealApplied,
            myRevealVote: !!(gs.revealVotes && gs.revealVotes[myId]),
            revealedPlayers,
            players,
          },
        })
      }

      const pokerActionMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/action$/)
      if (pokerActionMatch && req.method === 'POST') {
        const id = decodeURIComponent(pokerActionMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        if (t.gameType !== 'poker') return sendJson(res, 400, { error: 'Не покер' })
        const body = await readJsonBody(req)
        const action = String(body.action || '')
        const amount = body.amount !== undefined ? Number(body.amount) : undefined
        try {
          applyPokerAction(t, user.id, action, amount)
          commit('poker')
          return sendJson(res, 200, { ok: true })
        } catch (e) { return sendJson(res, 400, { error: e.message }) }
      }

      const pokerRevealMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/poker\/reveal$/)
      if (pokerRevealMatch && req.method === 'POST') {
        const id = decodeURIComponent(pokerRevealMatch[1])
        const t = db.tournaments.find((x) => x.id === id)
        if (!t) return sendJson(res, 404, { error: 'Турнир не найден' })
        const gs = t.gameState
        if (!gs || gs.phase !== 'finished' || gs.revealApplied) return sendJson(res, 400, { error: 'Сейчас нельзя' })
        const body = await readJsonBody(req)
        const show = body.show !== false
        gs.revealVotes = gs.revealVotes || {}
        if (show) gs.revealVotes[user.id] = true
        else delete gs.revealVotes[user.id]
        commit('poker')
        return sendJson(res, 200, { ok: true })
      }

      // ===== ГЛОБАЛЬНЫЕ АДМИНЫ =====
      if (pathname === '/api/owner/admins' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
        return sendJson(res, 200, { admins: (db.globalAdmins || []).map(userInfo) })
      }
      if (pathname === '/api/owner/admins' && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
        const body = await readJsonBody(req)
        const target = resolveUserQuery(body.query)
        if (!target) return sendJson(res, 404, { error: 'Пользователь не найден' })
        if (target.id === OWNER_ID) return sendJson(res, 400, { error: 'Владелец не нуждается' })
        db.globalAdmins = db.globalAdmins || []
        if (!db.globalAdmins.includes(target.id)) {
          db.globalAdmins.push(target.id)
          logAudit(user.id, 'globalAdmin.add', { targetId: target.id })
          commit('users')
        }
        return sendJson(res, 200, { admins: db.globalAdmins.map(userInfo) })
      }
      const globalAdminDeleteMatch = pathname.match(/^\/api\/owner\/admins\/([^/]+)$/)
      if (globalAdminDeleteMatch && req.method === 'DELETE') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
        const targetId = Number(decodeURIComponent(globalAdminDeleteMatch[1]))
        if (!targetId) return sendJson(res, 400, { error: 'Неверный ID' })
        db.globalAdmins = (db.globalAdmins || []).filter((x) => x !== targetId)
        logAudit(user.id, 'globalAdmin.remove', { targetId })
        commit('users')
        return sendJson(res, 200, { ok: true })
      }

      if (pathname === '/api/owner/overview' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
        return sendJson(res, 200, { usersCount: Object.keys(db.users).length, tournamentsCount: db.tournaments.length, announcements: db.announcements })
      }
      if (pathname === '/api/owner/users' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase()
        let list = Object.values(db.users)
        if (q) {
          const unameQ = q.replace(/^@/, '')
          list = list.filter((u) => String(u.id).includes(unameQ) || (u.username || '').toLowerCase().includes(unameQ) || `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase().includes(q))
        }
        list = list.sort((a, b) => (b.lastSeenAt || '').localeCompare(a.lastSeenAt || '')).slice(0, 40)
        return sendJson(res, 200, { users: list.map((u) => ({ id: u.id, firstName: u.firstName || `Игрок #${String(u.id).slice(-4)}`, lastName: u.lastName || '', username: u.username || '', photoUrl: u.photoUrl || '', banned: db.banned.includes(u.id), muted: (db.muted || []).includes(u.id), isOwner: u.id === OWNER_ID, isGlobalAdmin: (db.globalAdmins || []).includes(u.id) })) })
      }
      const banMatch = pathname.match(/^\/api\/owner\/users\/([^/]+)\/ban$/)
      if (banMatch && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
        const targetId = Number(decodeURIComponent(banMatch[1]))
        if (!targetId) return sendJson(res, 400, { error: 'Неверный ID' })
        if (targetId === OWNER_ID) return sendJson(res, 400, { error: 'Владельца нельзя' })
        const body = await readJsonBody(req)
        const banned = !!body.banned
        if (banned) { if (!db.banned.includes(targetId)) db.banned.push(targetId); logAudit(user.id, 'user.ban', { targetId }) }
        else { db.banned = db.banned.filter((x) => x !== targetId); logAudit(user.id, 'user.unban', { targetId }) }
        commit('users')
        return sendJson(res, 200, { ok: true })
      }
      const muteMatch = pathname.match(/^\/api\/owner\/users\/([^/]+)\/mute$/)
      if (muteMatch && req.method === 'POST') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
        const targetId = Number(decodeURIComponent(muteMatch[1]))
        if (!targetId) return sendJson(res, 400, { error: 'Неверный ID' })
        const body = await readJsonBody(req)
        const muted = !!body.muted
        db.muted = db.muted || []
        if (muted) { if (!db.muted.includes(targetId)) db.muted.push(targetId); logAudit(user.id, 'user.mute', { targetId }) }
        else { db.muted = db.muted.filter((x) => x !== targetId); logAudit(user.id, 'user.unmute', { targetId }) }
        commit('users')
        return sendJson(res, 200, { ok: true })
      }
      if (pathname === '/api/owner/audit' && req.method === 'GET') {
        if (user.id !== OWNER_ID) return sendJson(res, 403, { error: 'Только для владельца' })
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
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': isHtml ? 'no-cache, no-store, must-revalidate' : 'public, max-age=31536000, immutable',
      'Pragma': 'no-cache',
      'Expires': '0',
    })
    fs.createReadStream(filePath).pipe(res)
  } catch (err) {
    console.error('HTTP error:', err)
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: 'Internal Server Error' })) }
  }
})

const PORT = Number(process.env.PORT) || 3000
server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server started on port ${PORT}`)
  console.log(`Mini App version: v8`)
  console.log(`Владелец: ${OWNER_USERNAME} (${OWNER_ID})`)
  console.log(`Mini App URL: ${WEBAPP_URL}`)
})

bot.start({ onStart: (botInfo) => console.log(`Бот @${botInfo.username} запущен!`) })
