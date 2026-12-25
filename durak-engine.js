import crypto from 'node:crypto'

const SUITS = ['♠', '♥', '♦', '♣']
const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const rankValue = (rank) => RANKS.indexOf(rank)

function shuffledDeck(randomInt = crypto.randomInt) {
  const deck = SUITS.flatMap((suit) => RANKS.map((rank) => ({ id: rank + suit, rank, suit })))
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

function playerAt(game, index) {
  return game.players[((index % game.players.length) + game.players.length) % game.players.length]
}

function assertPlayer(game, playerId) {
  const player = game.players.find((p) => p.id === Number(playerId))
  if (!player) throw new Error('Игрок не найден')
  return player
}

function nextEligibleIndex(game, fromIndex, excluded = new Set()) {
  for (let step = 1; step <= game.players.length; step++) {
    const index = (fromIndex + step) % game.players.length
    const player = game.players[index]
    if (!excluded.has(player.id) && (player.hand.length > 0 || game.deck.length > 0)) return index
  }
  return fromIndex
}

function tableRanks(game) {
  return new Set(game.table.flatMap(({ attack, defense }) => [attack.rank, defense?.rank].filter(Boolean)))
}

function canThrow(game, card) {
  return game.table.length < game.maxAttackCards && tableRanks(game).has(card.rank)
}

function nextThrower(game) {
  while (game.throwCursor < game.throwOrder.length) {
    const id = game.throwOrder[game.throwCursor]
    const player = assertPlayer(game, id)
    if (player.hand.length && game.table.length < game.maxAttackCards) {
      game.currentPlayerId = id
      return true
    }
    game.throwCursor++
  }
  game.currentPlayerId = null
  return false
}

function refillHands(game, firstIndex) {
  for (let step = 0; step < game.players.length; step++) {
    const player = playerAt(game, firstIndex + step)
    while (player.hand.length < 6 && game.deck.length) player.hand.push(game.deck.pop())
  }
}

function finishIfOver(game) {
  if (game.deck.length > 0) return false
  const playing = game.players.filter((p) => p.hand.length > 0)
  if (playing.length > 1) return false
  game.phase = 'finished'
  game.currentPlayerId = null
  game.loserId = playing[0]?.id ?? null
  game.winnerIds = game.players.filter((p) => p.id !== game.loserId).map((p) => p.id)
  return true
}

function settleRound(game, defended) {
  const defenderIndex = game.defenderIndex
  const defender = playerAt(game, defenderIndex)
  const cards = game.table.flatMap((pair) => [pair.attack, pair.defense].filter(Boolean))
  if (defended) {
    game.discard.push(...cards)
    game.attackerIndex = defenderIndex
  } else {
    defender.hand.push(...cards)
    game.attackerIndex = nextEligibleIndex(game, defenderIndex, new Set([defender.id]))
  }
  game.table = []
  refillHands(game, game.attackerIndex)
  if (finishIfOver(game)) return game
  game.defenderIndex = nextEligibleIndex(game, game.attackerIndex, new Set([playerAt(game, game.attackerIndex).id]))
  game.maxAttackCards = Math.min(6, playerAt(game, game.defenderIndex).hand.length || 6)
  game.phase = 'attack'
  game.throwOrder = []
  game.throwCursor = 0
  game.currentPlayerId = playerAt(game, game.attackerIndex).id
  return game
}

export function createDurakGame(playerIds, { randomInt = crypto.randomInt } = {}) {
  const ids = [...new Set(playerIds.map(Number))]
  if (ids.length < 2 || ids.length > 6 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('Для игры в дурака нужно от 2 до 6 игроков с корректными ID')
  }
  const deck = shuffledDeck(randomInt)
  const players = ids.map((id) => ({ id, hand: [] }))
  for (let round = 0; round < 6; round++) for (const player of players) player.hand.push(deck.pop())
  const trumpCard = deck[0]
  const trumpSuit = trumpCard.suit
  const lowestTrump = players.flatMap((p) => p.hand.map((card) => ({ playerId: p.id, card })))
    .filter(({ card }) => card.suit === trumpSuit)
    .sort((a, b) => rankValue(a.card.rank) - rankValue(b.card.rank))[0]
  const firstAttacker = lowestTrump ? ids.indexOf(lowestTrump.playerId) : 0
  const provisional = { players, deck }
  const defenderIndex = nextEligibleIndex(provisional, firstAttacker, new Set([ids[firstAttacker]]))
  return {
    gameType: 'durak', phase: 'attack', players, deck, discard: [], trumpCard, trumpSuit,
    attackerIndex: firstAttacker, defenderIndex, currentPlayerId: ids[firstAttacker],
    table: [], winnerIds: [], loserId: null,
    maxAttackCards: Math.min(6, players[defenderIndex].hand.length),
    throwOrder: [], throwCursor: 0, createdAt: new Date().toISOString()
  }
}

export function playDurakCard(game, playerId, cardId, targetIndex = null) {
  if (game.phase === 'finished') throw new Error('Игра уже завершена')
  const player = assertPlayer(game, playerId)
  if (player.id !== game.currentPlayerId) throw new Error('Сейчас ход другого игрока')
  const cardIndex = player.hand.findIndex((card) => card.id === cardId)
  if (cardIndex < 0) throw new Error('Этой карты нет на руке')
  const card = player.hand[cardIndex]

  if (game.phase === 'attack') {
    if (player.id !== playerAt(game, game.attackerIndex).id) throw new Error('Атаковать может только назначенный игрок')
    player.hand.splice(cardIndex, 1)
    game.table.push({ attack: card, defense: null })
    game.phase = 'defend'
    game.currentPlayerId = playerAt(game, game.defenderIndex).id
    return game
  }

  if (game.phase === 'throw') {
    if (player.id === playerAt(game, game.defenderIndex).id) throw new Error('Защитник не может подкидывать карты')
    if (!canThrow(game, card)) throw new Error('Подкинуть можно только карту совпадающего достоинства')
    player.hand.splice(cardIndex, 1)
    game.table.push({ attack: card, defense: null })
    game.throwCursor++
    game.phase = 'defend'
    game.currentPlayerId = playerAt(game, game.defenderIndex).id
    return game
  }

  if (game.phase === 'defend') {
    if (player.id !== playerAt(game, game.defenderIndex).id) throw new Error('Сейчас ход защитника')
    if (!Number.isInteger(targetIndex) || !game.table[targetIndex] || game.table[targetIndex].defense) throw new Error('Выберите непокрытую карту')
    const attack = game.table[targetIndex].attack
    const beats = card.suit === attack.suit
      ? rankValue(card.rank) > rankValue(attack.rank)
      : card.suit === game.trumpSuit && attack.suit !== game.trumpSuit
    if (!beats) throw new Error('Эта карта не бьёт атакующую')
    player.hand.splice(cardIndex, 1)
    game.table[targetIndex].defense = card
    if (game.table.every((pair) => pair.defense)) {
      if (!game.throwOrder.length) {
        game.throwCursor = 0
        for (let step = 0; step < game.players.length; step++) {
          const index = (game.attackerIndex + step) % game.players.length
          const candidate = game.players[index]
          if (candidate.id !== playerAt(game, game.defenderIndex).id) game.throwOrder.push(candidate.id)
        }
      }
      game.phase = 'throw'
      if (!nextThrower(game)) settleRound(game, true)
    }
    return game
  }
  throw new Error('Недопустимая фаза игры')
}

export function passDurakTurn(game, playerId) {
  if (game.phase !== 'throw') throw new Error('Сейчас нельзя пропустить ход')
  if (Number(playerId) !== game.currentPlayerId) throw new Error('Сейчас ход другого игрока')
  game.throwCursor++
  if (!nextThrower(game)) settleRound(game, true)
  return game
}

export function takeDurakCards(game, playerId) {
  if (game.phase !== 'defend' || Number(playerId) !== playerAt(game, game.defenderIndex).id) {
    throw new Error('Взять карты может только защитник во время защиты')
  }
  return settleRound(game, false)
}

export function getDurakPublicState(game, viewerId) {
  return {
    gameType: 'durak', phase: game.phase, currentPlayerId: game.currentPlayerId,
    players: game.players.map((p) => ({
      id: p.id, cardsCount: p.hand.length,
      hand: p.id === Number(viewerId) ? p.hand.map((c) => ({ ...c })) : undefined
    })),
    table: game.table.map((pair) => ({ attack: pair.attack, defense: pair.defense })),
    trumpCard: game.trumpCard, trumpSuit: game.trumpSuit, deckCount: game.deck.length,
    winnerIds: [...game.winnerIds], loserId: game.loserId
  }
}
