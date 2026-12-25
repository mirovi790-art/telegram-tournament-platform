import crypto from 'node:crypto'

export const MAX_POKER_PLAYERS = 8
export const MAX_POKER_TOURNAMENT_PLAYERS = 100
export const AUTO_NEXT_HAND_DELAY = 4000

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
const SUITS = ['s', 'h', 'd', 'c']
const RANK_VALUES = { '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, T: 10, J: 11, Q: 12, K: 13, A: 14 }

export function normalizePokerConfig(tournament) {
  const old = tournament.pokerConfig || {}
  const startingStack = Number(old.startingStack)
  const smallBlind = Number(old.smallBlind)
  const bigBlind = Number(old.bigBlind)
  tournament.pokerConfig = {
    startingStack: Number.isSafeInteger(startingStack) && startingStack > 0 ? startingStack : 1000,
    smallBlind: Number.isSafeInteger(smallBlind) && smallBlind > 0 ? smallBlind : 10,
    bigBlind: Number.isSafeInteger(bigBlind) && bigBlind > 0 ? bigBlind : 20,
    maxPlayers: MAX_POKER_TOURNAMENT_PLAYERS,
  }
  if (tournament.pokerConfig.smallBlind >= tournament.pokerConfig.bigBlind) {
    tournament.pokerConfig.smallBlind = Math.max(1, Math.floor(tournament.pokerConfig.bigBlind / 2))
  }
  if (!Array.isArray(tournament.participants)) tournament.participants = []
  tournament.participants = [...new Set(tournament.participants.map(Number).filter(Number.isSafeInteger))]
  if (!Array.isArray(tournament.pokerHistory)) tournament.pokerHistory = []
  return tournament.pokerConfig
}

export function recoverPrematurelyFinishedTournament(tournament) {
  if (!tournament || tournament.gameType !== 'poker' || tournament.status !== 'finished') return false
  normalizePokerConfig(tournament)
  const noHandWasDealt = !tournament.gameState || !Number(tournament.gameState.handNumber)
  const noStacksWereCreated = !tournament.pokerStacks || typeof tournament.pokerStacks !== 'object' || Object.keys(tournament.pokerStacks).length === 0
  const zeroResultOnly = Array.isArray(tournament.finalStandings) && tournament.finalStandings.length > 0 && tournament.finalStandings.every((standing) => Number(standing.stack || 0) === 0)
  if (tournament.participants.length < 2 || !noHandWasDealt || !noStacksWereCreated || !zeroResultOnly) return false
  tournament.status = 'open'
  tournament.endAt = null
  tournament.finalStandings = null
  tournament.finishRequested = false
  tournament.pokerStacks = null
  tournament.gameState = null
  return true
}

export function initializePokerStacks(tournament) {
  const config = normalizePokerConfig(tournament)
  if (!tournament.pokerStacks || typeof tournament.pokerStacks !== 'object' || Array.isArray(tournament.pokerStacks)) {
    tournament.pokerStacks = {}
  }
  for (const id of tournament.participants) {
    const value = Number(tournament.pokerStacks[id])
    if (!Number.isSafeInteger(value) || value < 0) tournament.pokerStacks[id] = config.startingStack
  }
  return tournament.pokerStacks
}

export function updateStacksFromGame(tournament) {
  initializePokerStacks(tournament)
  if (Array.isArray(tournament.pokerTables?.tables)) {
    for (const table of tournament.pokerTables.tables) {
      for (const [id, player] of Object.entries(table.gameState?.players || {})) {
        tournament.pokerStacks[id] = Math.max(0, Math.floor(Number(player.stack) || 0))
      }
    }
    return
  }
  const game = tournament.gameState
  if (!game?.players) return
  for (const [id, player] of Object.entries(game.players)) {
    tournament.pokerStacks[id] = Math.max(0, Math.floor(Number(player.stack) || 0))
  }
}

function createDeck() {
  const deck = []
  for (const rank of RANKS) for (const suit of SUITS) deck.push(rank + suit)
  return deck
}

function shuffle(deck) {
  // Cryptographically strong Fisher-Yates shuffle.
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

function parseCard(card) {
  return { rank: RANK_VALUES[card[0]], suit: card[1], str: card }
}

export function evaluate7(cards) {
  if (!Array.isArray(cards) || cards.length < 5) throw new Error('Для оценки комбинации нужно минимум пять карт')
  const parsed = cards.map(parseCard)
  const byRank = new Map()
  const bySuit = { s: [], h: [], d: [], c: [] }
  for (const card of parsed) {
    byRank.set(card.rank, (byRank.get(card.rank) || 0) + 1)
    bySuit[card.suit].push(card.rank)
  }
  const uniqueDescending = (items) => [...new Set(items)].sort((a, b) => b - a)
  const findStraight = (ranks) => {
    const values = uniqueDescending(ranks)
    if (values.includes(14)) values.push(1)
    for (let i = 0; i <= values.length - 5; i++) {
      if (values[i] - values[i + 4] === 4) return values[i]
    }
    return null
  }

  const flushSuit = SUITS.find((suit) => bySuit[suit].length >= 5)
  if (flushSuit) {
    const straightFlush = findStraight(bySuit[flushSuit])
    if (straightFlush) return { rank: 8, kickers: [straightFlush], name: straightFlush === 14 ? 'Роял-флеш' : 'Стрит-флеш' }
  }

  const groups = [...byRank.entries()].map(([rank, count]) => ({ rank, count })).sort((a, b) => b.count - a.count || b.rank - a.rank)
  const quads = groups.find((g) => g.count === 4)
  const trips = groups.filter((g) => g.count >= 3)
  const pairs = groups.filter((g) => g.count >= 2)
  if (quads) return { rank: 7, kickers: [quads.rank, ...uniqueDescending(parsed.filter((c) => c.rank !== quads.rank).map((c) => c.rank)).slice(0, 1)], name: 'Каре' }
  if (trips.length) {
    const pair = groups.find((g) => g.rank !== trips[0].rank && g.count >= 2) || trips[1]
    if (pair) return { rank: 6, kickers: [trips[0].rank, pair.rank], name: 'Фулл-хаус' }
  }
  if (flushSuit) return { rank: 5, kickers: uniqueDescending(bySuit[flushSuit]).slice(0, 5), name: 'Флеш' }
  const straight = findStraight(parsed.map((c) => c.rank))
  if (straight) return { rank: 4, kickers: [straight], name: 'Стрит' }
  if (trips.length) return { rank: 3, kickers: [trips[0].rank, ...uniqueDescending(parsed.filter((c) => c.rank !== trips[0].rank).map((c) => c.rank)).slice(0, 2)], name: 'Тройка' }
  if (pairs.length >= 2) {
    const twoPairs = pairs.slice(0, 2)
    const kicker = uniqueDescending(parsed.filter((c) => !twoPairs.some((p) => p.rank === c.rank)).map((c) => c.rank))[0] || 0
    return { rank: 2, kickers: [twoPairs[0].rank, twoPairs[1].rank, kicker], name: 'Две пары' }
  }
  if (pairs.length === 1) return { rank: 1, kickers: [pairs[0].rank, ...uniqueDescending(parsed.filter((c) => c.rank !== pairs[0].rank).map((c) => c.rank)).slice(0, 3)], name: 'Пара' }
  return { rank: 0, kickers: uniqueDescending(parsed.map((c) => c.rank)).slice(0, 5), name: 'Старшая карта' }
}

export function compareHands(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank
  const max = Math.max(a.kickers.length, b.kickers.length)
  for (let i = 0; i < max; i++) {
    const diff = (a.kickers[i] || 0) - (b.kickers[i] || 0)
    if (diff) return diff
  }
  return 0
}

export function activePlayers(tournament) {
  const players = tournament.gameState?.players || {}
  return Object.entries(players).filter(([, player]) => !player.folded)
}

function seatAfter(ids, playerId) {
  if (!ids.length) return null
  const index = ids.indexOf(Number(playerId))
  return ids[(index < 0 ? 0 : index + 1) % ids.length]
}

function getNextAble(ids, fromId, players) {
  if (!ids.length) return null
  const index = ids.indexOf(Number(fromId))
  for (let offset = 1; offset <= ids.length; offset++) {
    const id = ids[(Math.max(index, -1) + offset) % ids.length]
    const player = players[id]
    if (player && !player.folded && !player.allIn && player.stack > 0) return id
  }
  return null
}

function dealNextStreet(game) {
  game.deck.pop() // burn a card
  if (game.phase === 'preflop') {
    game.phase = 'flop'
    game.communityCards.push(game.deck.pop(), game.deck.pop(), game.deck.pop())
  } else if (game.phase === 'flop') {
    game.phase = 'turn'
    game.communityCards.push(game.deck.pop())
  } else if (game.phase === 'turn') {
    game.phase = 'river'
    game.communityCards.push(game.deck.pop())
  } else if (game.phase === 'river') {
    return false
  }
  return true
}

function splitAmount(amount, winnerIds, players, winAmounts) {
  if (amount <= 0 || !winnerIds.length) return
  const share = Math.floor(amount / winnerIds.length)
  let remainder = amount - share * winnerIds.length
  for (const id of winnerIds) {
    const extra = remainder > 0 ? 1 : 0
    remainder -= extra
    const awarded = share + extra
    players[id].stack += awarded
    winAmounts[String(id)] = (winAmounts[String(id)] || 0) + awarded
  }
}

function settlePots(tournament, eligibleIds, hands) {
  const game = tournament.gameState
  const players = game.players
  const winAmounts = {}
  const allPlayers = Object.values(players)
  const totalContributions = allPlayers.reduce((sum, player) => sum + (player.totalContribution || 0), 0)

  // Backward compatibility: old saved hands have no per-player contribution history.
  if (totalContributions !== game.pot || allPlayers.some((p) => !Number.isFinite(p.totalContribution))) {
    let best = null
    let winners = []
    for (const id of eligibleIds) {
      const hand = hands[id]
      if (!best || compareHands(hand, best) > 0) { best = hand; winners = [Number(id)] }
      else if (compareHands(hand, best) === 0) winners.push(Number(id))
    }
    splitAmount(game.pot, winners, players, winAmounts)
    return { winners, winAmounts }
  }

  const levels = [...new Set(allPlayers.map((p) => p.totalContribution).filter((n) => n > 0))].sort((a, b) => a - b)
  let previous = 0
  const tournamentWinners = new Set()
  for (const level of levels) {
    const contributors = allPlayers.filter((p) => p.totalContribution >= level)
    const amount = (level - previous) * contributors.length
    previous = level
    if (amount <= 0) continue
    let contenders = contributors.filter((p) => !p.folded).map((p) => p.id)
    if (!contenders.length) contenders = eligibleIds.map(Number)
    let best = null
    let winners = []
    for (const id of contenders) {
      const hand = hands[id]
      if (!best || compareHands(hand, best) > 0) { best = hand; winners = [Number(id)] }
      else if (compareHands(hand, best) === 0) winners.push(Number(id))
    }
    splitAmount(amount, winners, players, winAmounts)
    winners.forEach((id) => tournamentWinners.add(id))
  }
  const winners = [...tournamentWinners]
  return { winners, winAmounts }
}


function recordPokerHandHistory(tournament, game, now = Date.now()) {
  if (!game || game.historySaved) return false
  if (!Array.isArray(tournament.pokerHistory)) tournament.pokerHistory = []
  const showdownHands = game.showdownHands || {}
  const players = Object.values(game.players || {}).map((player) => {
    const hand = showdownHands[player.id]
    return {
      id: Number(player.id),
      startingStack: Number(player.startingStack ?? 0),
      endingStack: Math.max(0, Math.floor(Number(player.stack) || 0)),
      totalContribution: Math.max(0, Math.floor(Number(player.totalContribution) || 0)),
      folded: !!player.folded,
      allIn: !!player.allIn,
      cards: hand ? [...(player.cards || [])] : null,
      handName: hand?.name || null,
    }
  })
  const totalPot = players.reduce((sum, player) => sum + player.totalContribution, 0)
  const hand = {
    id: `${tournament.id || 'tournament'}:${game.tableId || tournament.activePokerTableId || 'table-1'}:${Number(game.handNumber) || 1}`,
    handNumber: Number(game.handNumber) || 1,
    tableId: game.tableId || tournament.activePokerTableId || 'table-1',
    tableName: game.tableName || tournament.activePokerTableName || 'Стол №1',
    startedAt: Number(game.startedAt) || now,
    finishedAt: Number(game.finishedAt) || now,
    communityCards: [...(game.communityCards || [])],
    totalPot,
    winners: (game.winners || []).map(Number),
    winAmounts: { ...(game.winAmounts || {}) },
    handNames: Object.fromEntries(Object.entries(showdownHands).map(([id, value]) => [String(id), value?.name || ''])),
    players,
    actions: (game.actionHistory || []).map((action) => ({ ...action })),
  }
  tournament.pokerHistory.unshift(hand)
  if (tournament.pokerHistory.length > 1000) tournament.pokerHistory.length = 1000
  game.historySaved = true
  return true
}

export function finishShowdown(tournament, now = Date.now()) {
  const game = tournament.gameState
  if (!game || game.phase === 'finished') return false
  const active = activePlayers(tournament)
  if (!active.length) {
    game.phase = 'finished'
    game.finishedAt = now
    updateStacksFromGame(tournament)
    recordPokerHandHistory(tournament, game, now)
    return true
  }
  if (active.length === 1) {
    const [winnerId] = active[0]
    const amount = game.pot
    game.players[winnerId].stack += amount
    game.winners = [Number(winnerId)]
    game.winAmounts = { [String(winnerId)]: amount }
    game.pot = 0
    game.phase = 'finished'
    game.showdownHands = null
    game.finishedAt = now
    updateStacksFromGame(tournament)
    recordPokerHandHistory(tournament, game, now)
    return true
  }

  // If the hand ended by an all-in runout, all five board cards must exist.
  while (game.communityCards.length < 5) {
    if (!dealNextStreet(game)) break
  }
  const hands = {}
  for (const [id, player] of active) hands[id] = evaluate7([...player.cards, ...game.communityCards])
  const result = settlePots(tournament, active.map(([id]) => id), hands)
  game.winners = result.winners
  game.winAmounts = result.winAmounts
  game.showdownHands = hands
  game.pot = 0
  game.phase = 'finished'
  game.finishedAt = now
  updateStacksFromGame(tournament)
  recordPokerHandHistory(tournament, game, now)
  return true
}

function runOutBoard(tournament, now) {
  const game = tournament.gameState
  while (game.communityCards.length < 5 && game.phase !== 'finished') {
    if (!dealNextStreet(game)) break
  }
  finishShowdown(tournament, now)
}

function beginNextStreet(tournament, now) {
  const game = tournament.gameState
  if (activePlayers(tournament).length <= 1) return finishShowdown(tournament, now)
  if (game.phase === 'river') return finishShowdown(tournament, now)

  for (const player of Object.values(game.players)) {
    player.bet = 0
    player.acted = false
    player.canRaise = !player.folded && !player.allIn
    player.lastAction = null
  }
  game.currentBet = 0
  game.lastFullRaiseSize = tournament.pokerConfig.bigBlind
  if (!dealNextStreet(game)) return finishShowdown(tournament, now)

  const active = activePlayers(tournament).map(([id]) => Number(id))
  const able = active.filter((id) => !game.players[id].allIn && game.players[id].stack > 0)
  if (able.length <= 1) return runOutBoard(tournament, now)

  game.currentPlayerId = getNextAble(active, game.dealerId, game.players)
  game.turnStartedAt = now
  if (game.currentPlayerId == null) runOutBoard(tournament, now)
  return true
}

export function startPokerHand(tournament, userExists = () => true, now = Date.now()) {
  const config = normalizePokerConfig(tournament)
  initializePokerStacks(tournament)
  const registered = tournament.participants.filter((id) => userExists(id))
  if (registered.length < 2) throw new Error('Для старта покера нужны минимум 2 подтверждённых участника')
  if (registered.length > MAX_POKER_PLAYERS) throw new Error(`Для одного стола доступно не более ${MAX_POKER_PLAYERS} игроков`)

  const activeIds = registered.filter((id) => tournament.pokerStacks[id] > 0)
  if (activeIds.length < 2) throw new Error('Для новой раздачи нужны минимум 2 игрока с фишками')
  const previousGame = tournament.gameState
  const previousHand = Number(previousGame?.handNumber || 0)
  const ids = activeIds.slice().sort((a, b) => a - b)
  const deck = shuffle(createDeck())
  const players = {}
  for (const id of ids) {
    players[id] = {
      id,
      cards: [deck.pop(), deck.pop()],
      startingStack: tournament.pokerStacks[id],
      stack: tournament.pokerStacks[id],
      bet: 0,
      totalContribution: 0,
      folded: false,
      allIn: false,
      acted: false,
      lastAction: null,
      canRaise: true,
    }
  }

  let dealerId
  if (previousGame?.dealerId != null) dealerId = seatAfter(ids, previousGame.dealerId)
  else dealerId = ids[crypto.randomInt(ids.length)]
  const dealerIndex = ids.indexOf(dealerId)
  const headsUp = ids.length === 2
  const sbId = headsUp ? dealerId : ids[(dealerIndex + 1) % ids.length]
  const bbId = headsUp ? ids[(dealerIndex + 1) % ids.length] : ids[(dealerIndex + 2) % ids.length]
  const postBlind = (id, nominal) => {
    const player = players[id]
    const amount = Math.min(nominal, player.stack)
    player.stack -= amount
    player.bet += amount
    player.totalContribution += amount
    player.allIn = player.stack === 0
    return amount
  }
  const sbAmount = postBlind(sbId, config.smallBlind)
  const bbAmount = postBlind(bbId, config.bigBlind)
  const currentBet = Math.max(sbAmount, bbAmount)
  const firstActor = headsUp
    ? (players[dealerId].allIn ? getNextAble(ids, dealerId, players) : dealerId)
    : getNextAble(ids, bbId, players)

  tournament.gameState = {
    phase: 'preflop',
    deck,
    tableId: tournament.activePokerTableId || 'table-1',
    tableName: tournament.activePokerTableName || 'Стол №1',
    startedAt: now,
    actionHistory: [
      { playerId: Number(sbId), type: 'small_blind', amount: sbAmount, stackAfter: players[sbId].stack, betAfter: players[sbId].bet, potAfter: sbAmount, timestamp: now },
      { playerId: Number(bbId), type: 'big_blind', amount: bbAmount, stackAfter: players[bbId].stack, betAfter: players[bbId].bet, potAfter: sbAmount + bbAmount, timestamp: now },
    ],
    historySaved: false,
    communityCards: [],
    players,
    pot: sbAmount + bbAmount,
    currentBet,
    lastFullRaiseSize: config.bigBlind,
    currentPlayerId: firstActor,
    dealerId,
    sbId,
    bbId,
    turnStartedAt: now,
    winners: [],
    winAmounts: {},
    showdownHands: null,
    finishedAt: null,
    handNumber: previousHand + 1,
  }
  updateStacksFromGame(tournament)
  if (firstActor == null) runOutBoard(tournament, now)
  return tournament.gameState
}


function distributePokerPlayers(playerIds) {
  if (!playerIds.length) return []
  const tableCount = Math.ceil(playerIds.length / MAX_POKER_PLAYERS)
  const groups = Array.from({ length: tableCount }, () => [])
  playerIds.forEach((id, index) => groups[index % tableCount].push(id))
  return groups
}

export function getPokerTableForPlayer(tournament, playerId) {
  const tables = tournament?.pokerTables?.tables
  if (!Array.isArray(tables) || !tables.length) {
    return tournament?.gameState ? {
      id: 'table-1', name: 'Стол №1', playerIds: tournament.participants || [],
      gameState: tournament.gameState, index: 0, count: 1, finalTable: false
    } : null
  }
  const tableId = tournament.pokerTables.playerTable?.[String(playerId)]
  const index = tables.findIndex((table) => table.id === tableId)
  const selected = index >= 0 ? index : 0
  const table = tables[selected]
  return { ...table, index: selected, count: tables.length, finalTable: !!tournament.pokerTables.finalTable }
}

export function startPokerTournament(tournament, userExists = () => true, now = Date.now()) {
  normalizePokerConfig(tournament)
  initializePokerStacks(tournament)
  const participantIds = tournament.participants || []
  for (const id of participantIds) if (!userExists(id)) tournament.pokerStacks[id] = 0
  const registered = participantIds.filter((id) => userExists(id) && tournament.pokerStacks[id] > 0)
  if (registered.length < 2) throw new Error('Для старта покера нужны минимум 2 подтверждённых участника')
  if (registered.length > MAX_POKER_TOURNAMENT_PLAYERS) throw new Error(`В турнире может быть не более ${MAX_POKER_TOURNAMENT_PLAYERS} игроков`)

  if (registered.length <= MAX_POKER_PLAYERS && !Array.isArray(tournament.pokerTables?.tables)) {
    startPokerHand(tournament, userExists, now)
    return { multiTable: false, tableCount: 1 }
  }

  const groups = distributePokerPlayers(registered.slice().sort((a, b) => a - b))
  const previousTables = tournament.pokerTables?.tables || []
  const previousInitialCount = Number(tournament.pokerTables?.initialTableCount) || 0
  const tables = groups.map((playerIds, index) => {
    const previous = previousTables[index]
    const isFinalTable = groups.length === 1 && (previousTables.length > 1 || previousInitialCount > 1)
    return {
      id: previous?.id || `table-${index + 1}`,
      name: isFinalTable ? 'Финальный стол' : `Стол №${index + 1}`,
      playerIds,
      gameState: previous?.gameState || null,
    }
  })
  const playerTable = {}
  for (const table of tables) for (const id of table.playerIds) playerTable[String(id)] = table.id

  tournament.pokerTables = {
    version: 1,
    roundNumber: 1,
    initialTableCount: Math.max(previousInitialCount, tables.length),
    finalTable: tables.length === 1 && previousInitialCount > 1,
    tables,
    playerTable,
  }
  tournament.gameState = null

  for (const table of tables) {
    const subTournament = { ...tournament, participants: table.playerIds, pokerStacks: tournament.pokerStacks, gameState: table.gameState, pokerTables: undefined, activePokerTableId: table.id, activePokerTableName: table.name }
    startPokerHand(subTournament, userExists, now)
    table.gameState = subTournament.gameState
  }
  updateStacksFromGame(tournament)
  return { multiTable: true, tableCount: tables.length }
}

function maybeAutoStartMultiTablePoker(tournament, userExists, actorId, now, getUserInfo) {
  const multi = tournament.pokerTables
  if (!Array.isArray(multi?.tables) || !multi.tables.length) return false
  updateStacksFromGame(tournament)

  // A tournament round advances only after every table has finished its current hand.
  const games = multi.tables.map((table) => table.gameState)
  if (games.some((game) => game && game.phase !== 'finished')) return false
  if (games.some((game) => !game)) return false
  let latestFinish = 0
  for (const game of games) {
    const finishedAt = Number(game.finishedAt)
    if (!Number.isFinite(finishedAt) || finishedAt <= 0) {
      game.finishedAt = now
      return false
    }
    latestFinish = Math.max(latestFinish, finishedAt)
  }
  if (now - latestFinish < AUTO_NEXT_HAND_DELAY) return false

  if (tournament.finishRequested) {
    finalizePokerTournament(tournament, actorId, getUserInfo, now)
    tournament.finishRequested = false
    return true
  }

  const eligible = (tournament.participants || []).filter((id) => userExists(id) && tournament.pokerStacks[id] > 0)
  if (eligible.length < 2) {
    finalizePokerTournament(tournament, actorId, getUserInfo, now)
    return true
  }

  // Keep the previous table order stable, then spread survivors evenly across the new table count.
  const ordered = []
  const seen = new Set()
  for (const table of multi.tables) {
    for (const id of table.playerIds || []) {
      if (eligible.includes(id) && !seen.has(id)) { ordered.push(id); seen.add(id) }
    }
  }
  for (const id of eligible) if (!seen.has(id)) ordered.push(id)
  const groups = distributePokerPlayers(ordered)
  const oldTables = multi.tables
  const nextTables = groups.map((playerIds, index) => {
    const previous = oldTables[index]
    const isFinal = groups.length === 1 && (oldTables.length > 1 || multi.initialTableCount > 1)
    return {
      id: previous?.id || `table-${index + 1}`,
      name: isFinal ? 'Финальный стол' : `Стол №${index + 1}`,
      playerIds,
      gameState: previous?.gameState || null,
    }
  })
  const playerTable = {}
  for (const table of nextTables) for (const id of table.playerIds) playerTable[String(id)] = table.id
  multi.tables = nextTables
  multi.playerTable = playerTable
  multi.roundNumber = Math.max(1, Number(multi.roundNumber) || 1) + 1
  multi.finalTable = nextTables.length === 1 && (oldTables.length > 1 || multi.finalTable || multi.initialTableCount > 1)

  for (const table of nextTables) {
    const subTournament = { ...tournament, participants: table.playerIds, pokerStacks: tournament.pokerStacks, gameState: table.gameState, pokerTables: undefined, activePokerTableId: table.id, activePokerTableName: table.name }
    startPokerHand(subTournament, userExists, now)
    table.gameState = subTournament.gameState
  }
  updateStacksFromGame(tournament)
  return true
}

function advanceAfterAction(tournament, userId, now) {
  const game = tournament.gameState
  const active = activePlayers(tournament)
  if (active.length <= 1) return finishShowdown(tournament, now)

  const roundComplete = active.every(([, player]) => player.allIn || (player.acted && player.bet === game.currentBet))
  if (roundComplete) return beginNextStreet(tournament, now)

  const ids = Object.keys(game.players).map(Number).sort((a, b) => a - b)
  game.currentPlayerId = getNextAble(ids, userId, game.players)
  game.turnStartedAt = now
  if (game.currentPlayerId == null) return runOutBoard(tournament, now)
  return true
}

export function applyPokerAction(tournament, userId, action, amount, now = Date.now()) {
  if (Array.isArray(tournament.pokerTables?.tables)) {
    const table = tournament.pokerTables.tables.find((item) => item.id === tournament.pokerTables.playerTable?.[String(userId)])
    if (!table || !table.playerIds.includes(Number(userId))) throw new Error('Вы не назначены за игровой стол')
    const subTournament = { ...tournament, participants: table.playerIds, pokerStacks: tournament.pokerStacks, gameState: table.gameState, pokerTables: undefined, activePokerTableId: table.id, activePokerTableName: table.name }
    applyPokerAction(subTournament, userId, action, amount, now)
    table.gameState = subTournament.gameState
    tournament.pokerStacks = subTournament.pokerStacks
    updateStacksFromGame(tournament)
    return true
  }
  const game = tournament.gameState
  if (tournament.status !== 'live') throw new Error('Турнир сейчас не активен')
  if (!game || game.phase === 'finished') throw new Error('Раздача завершена')
  if (Number(game.currentPlayerId) !== Number(userId)) throw new Error('Сейчас ход другого игрока')
  const player = game.players[userId]
  if (!player || player.folded || player.allIn || player.stack <= 0) throw new Error('Сейчас вы не можете сделать ход')
  const toCall = Math.max(0, game.currentBet - player.bet)

  if (action === 'fold') {
    player.folded = true
    player.lastAction = { type: 'fold' }
  } else if (action === 'check') {
    if (toCall > 0) throw new Error('Нельзя чекнуть: сначала уравняйте ставку')
    player.acted = true
    player.canRaise = false
    player.lastAction = { type: 'check' }
  } else if (action === 'call') {
    if (toCall <= 0) throw new Error('Сейчас нечего уравнивать — используйте чек')
    const paid = Math.min(toCall, player.stack)
    player.stack -= paid
    player.bet += paid
    player.totalContribution += paid
    game.pot += paid
    player.allIn = player.stack === 0
    player.acted = true
    player.canRaise = false
    player.lastAction = { type: 'call', amount: paid, allIn: player.allIn || undefined }
  } else if (action === 'allin') {
    const paid = player.stack
    if (paid <= 0) throw new Error('Недостаточно фишек')
    const oldBet = game.currentBet
    player.stack = 0
    player.bet += paid
    player.totalContribution += paid
    game.pot += paid
    player.allIn = true
    player.acted = true
    player.canRaise = false
    const newBet = player.bet
    if (newBet > oldBet) {
      const raiseSize = newBet - oldBet
      game.currentBet = newBet
      if (raiseSize >= game.lastFullRaiseSize) {
        game.lastFullRaiseSize = raiseSize
        for (const [id, other] of Object.entries(game.players)) {
          if (Number(id) !== Number(userId) && !other.folded && !other.allIn) {
            other.acted = false
            other.canRaise = true
          }
        }
      }
      player.lastAction = { type: 'raise', amount: newBet, allIn: true }
    } else {
      player.lastAction = { type: 'call', amount: paid, allIn: true }
    }
  } else if (action === 'raise') {
    if (player.canRaise === false) throw new Error('Повторный рейз недоступен: предыдущий олл-ин был меньше полного рейза')
    const target = Math.round(Number(amount))
    const maxTarget = player.stack + player.bet
    const minTarget = game.currentBet + game.lastFullRaiseSize
    if (!Number.isSafeInteger(target) || target <= game.currentBet) throw new Error('Укажите корректный размер рейза')
    if (target > maxTarget) throw new Error(`Максимальная ставка: ${maxTarget}`)
    const isAllIn = target === maxTarget
    if (target < minTarget && !isAllIn) throw new Error(`Минимальный рейз до ${minTarget}`)
    const paid = target - player.bet
    player.stack -= paid
    player.bet = target
    player.totalContribution += paid
    game.pot += paid
    player.allIn = player.stack === 0
    player.acted = true
    player.canRaise = false
    const raiseSize = target - game.currentBet
    game.currentBet = target
    if (raiseSize >= game.lastFullRaiseSize) {
      game.lastFullRaiseSize = raiseSize
      for (const [id, other] of Object.entries(game.players)) {
        if (Number(id) !== Number(userId) && !other.folded && !other.allIn) {
          other.acted = false
          other.canRaise = true
        }
      }
    }
    player.lastAction = { type: 'raise', amount: target, allIn: player.allIn || undefined }
  } else {
    throw new Error('Неизвестное действие')
  }

  game.actionHistory = Array.isArray(game.actionHistory) ? game.actionHistory : []
  const actionInfo = player.lastAction || { type: action }
  game.actionHistory.push({
    playerId: Number(userId), type: actionInfo.type || action,
    amount: actionInfo.amount ?? (action === 'raise' ? Math.round(Number(amount)) : undefined),
    allIn: !!actionInfo.allIn, stackAfter: player.stack, betAfter: player.bet,
    potAfter: game.pot, timestamp: now,
  })
  updateStacksFromGame(tournament)
  advanceAfterAction(tournament, userId, now)
  return true
}

export function finalizePokerTournament(tournament, actorId, getUserInfo = (id) => ({ id, firstName: `Игрок #${String(id).slice(-4)}`, username: '', photoUrl: '' }), now = Date.now()) {
  if (tournament.status === 'finished') return false
  updateStacksFromGame(tournament)
  const stacks = tournament.pokerStacks || {}
  const participants = tournament.participants || []
  const standings = participants.map((id) => {
    const user = getUserInfo(id)
    return { ...user, stack: Math.max(0, Number(stacks[id]) || 0) }
  }).sort((a, b) => b.stack - a.stack)
  standings.forEach((standing, index) => { standing.place = index + 1 })
  tournament.finalStandings = standings
  tournament.status = 'finished'
  tournament.endAt = new Date(now).toISOString()
  tournament.finishedBy = actorId || null
  return true
}

export function maybeAutoStartPoker(tournament, userExists = () => true, actorId = null, now = Date.now(), getUserInfo) {
  if (tournament.gameType !== 'poker' || tournament.status !== 'live') return false
  if (Array.isArray(tournament.pokerTables?.tables)) return maybeAutoStartMultiTablePoker(tournament, userExists, actorId, now, getUserInfo)
  normalizePokerConfig(tournament)

  const game = tournament.gameState
  if (!game) {
    // Critical fix: seed initial stacks BEFORE counting players with chips.
    initializePokerStacks(tournament)
    const eligible = tournament.participants.filter((id) => userExists(id) && tournament.pokerStacks[id] > 0)
    if (eligible.length < 2 || eligible.length > MAX_POKER_TOURNAMENT_PLAYERS) return false
    startPokerTournament(tournament, userExists, now)
    return true
  }

  if (game.phase !== 'finished') return false
  let finishedAt = Number(game.finishedAt)
  if (!Number.isFinite(finishedAt) || finishedAt <= 0) {
    game.finishedAt = now
    finishedAt = now
  }
  if (now - finishedAt < AUTO_NEXT_HAND_DELAY) return false

  updateStacksFromGame(tournament)
  if (tournament.finishRequested) {
    finalizePokerTournament(tournament, actorId, getUserInfo, now)
    tournament.finishRequested = false
    return true
  }
  const eligible = tournament.participants.filter((id) => userExists(id) && tournament.pokerStacks[id] > 0)
  if (eligible.length < 2) {
    finalizePokerTournament(tournament, actorId, getUserInfo, now)
    return true
  }
  if (eligible.length > MAX_POKER_TOURNAMENT_PLAYERS) return false
  startPokerTournament(tournament, userExists, now)
  return true
}

export function forceFoldPlayer(tournament, userId, now = Date.now(), eliminate = true) {
  if (Array.isArray(tournament.pokerTables?.tables)) {
    const table = tournament.pokerTables.tables.find((item) => item.id === tournament.pokerTables.playerTable?.[String(userId)])
    if (!table) { if (eliminate) tournament.pokerStacks = { ...(tournament.pokerStacks || {}), [userId]: 0 }; return false }
    const subTournament = { ...tournament, participants: table.playerIds, pokerStacks: tournament.pokerStacks, gameState: table.gameState, pokerTables: undefined, activePokerTableId: table.id, activePokerTableName: table.name }
    const changed = forceFoldPlayer(subTournament, userId, now, eliminate)
    table.gameState = subTournament.gameState
    tournament.pokerStacks = subTournament.pokerStacks
    updateStacksFromGame(tournament)
    return changed
  }
  const game = tournament.gameState
  const player = game?.players?.[userId]
  if (!player || player.folded || game.phase === 'finished') return false
  player.folded = true
  player.lastAction = { type: 'fold', kicked: true }
  game.actionHistory = Array.isArray(game.actionHistory) ? game.actionHistory : []
  game.actionHistory.push({ playerId: Number(userId), type: 'fold', kicked: true, stackAfter: eliminate ? 0 : player.stack, betAfter: player.bet, potAfter: game.pot, timestamp: now })
  if (eliminate) { player.stack = 0; tournament.pokerStacks = tournament.pokerStacks || {}; tournament.pokerStacks[userId] = 0 }
  if (activePlayers(tournament).length <= 1) finishShowdown(tournament, now)
  else if (Number(game.currentPlayerId) === Number(userId)) advanceAfterAction(tournament, userId, now)
  else {
    const active = activePlayers(tournament)
    const roundComplete = active.every(([, p]) => p.allIn || (p.acted && p.bet === game.currentBet))
    if (roundComplete) beginNextStreet(tournament, now)
  }
  updateStacksFromGame(tournament)
  return true
}
