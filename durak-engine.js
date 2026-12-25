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

function assertPlayer(game, playerId) {
  const player = game.players.find((p) => p.id === Number(playerId))
  if (!player) throw new Error('Игрок не найден')
  return player
}

function isAttackRankAllowed(game, rank) {
  if (game.table.length === 0) return true
  return game.table.some((pair) => pair.attack.rank === rank || pair.defense?.rank === rank)
}

function nextPlayerIndex(game, fromIndex) {
  for (let step = 1; step <= game.players.length; step++) {
    const index = (fromIndex + step) % game.players.length
    if (game.players[index].hand.length || game.deck.length) return index
  }
  return fromIndex
}

function refillHands(game, attackerIndex, defenderIndex) {
  const order = []
  for (let step = 0; step < game.players.length; step++) order.push((attackerIndex + step) % game.players.length)
  for (const index of order) {
    const player = game.players[index]
    while (player.hand.length < 6 && game.deck.length) player.hand.push(game.deck.pop())
  }
  return { attackerIndex, defenderIndex }
}

function settleRound(game, defended) {
  const attackerIndex = game.attackerIndex
  const defenderIndex = game.defenderIndex
  const defender = game.players[defenderIndex]
  if (!defended) {
    defender.hand.push(...game.table.flatMap((pair) => [pair.attack, pair.defense].filter(Boolean)))
    game.table = []
    game.attackerIndex = nextPlayerIndex(game, defenderIndex)
    game.defenderIndex = nextPlayerIndex(game, game.attackerIndex)
  } else {
    game.discard.push(...game.table.flatMap((pair) => [pair.attack, pair.defense].filter(Boolean)))
    game.table = []
    game.attackerIndex = nextPlayerIndex(game, defenderIndex)
    game.defenderIndex = nextPlayerIndex(game, game.attackerIndex)
  }
  refillHands(game, game.attackerIndex, game.defenderIndex)
  const stillPlaying = game.players.map((p, index) => ({ p, index })).filter(({ p }) => p.hand.length > 0 || game.deck.length > 0)
  if (game.deck.length === 0 && game.players.filter((p) => p.hand.length > 0).length <= 1) {
    const loser = game.players.find((p) => p.hand.length > 0)
    game.phase = 'finished'
    game.winnerIds = game.players.filter((p) => p !== loser).map((p) => p.id)
    game.loserId = loser?.id ?? null
  } else {
    game.phase = 'attack'
    game.currentPlayerId = game.players[game.attackerIndex].id
  }
  return stillPlaying.length
}

export function createDurakGame(playerIds, { randomInt = crypto.randomInt } = {}) {
  const ids = [...new Set(playerIds.map(Number))]
  if (ids.length < 2 || ids.length > 6 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('Для игры в дурака нужно от 2 до 6 игроков с корректными ID')
  }
  const deck = shuffledDeck(randomInt)
  const players = ids.map((id) => ({ id, hand: [] }))
  for (let round = 0; round < 6; round++) for (const player of players) player.hand.push(deck.pop())
  const trumpCard = deck[deck.length - 1]
  const trumpSuit = trumpCard.suit
  const lowestTrump = players.flatMap((p) => p.hand.map((card) => ({ playerId: p.id, card })))
    .filter(({ card }) => card.suit === trumpSuit)
    .sort((a, b) => rankValue(a.card.rank) - rankValue(b.card.rank))[0]
  const firstAttacker = lowestTrump ? ids.indexOf(lowestTrump.playerId) : 0
  const game = {
    gameType: 'durak', phase: 'attack', players, deck, discard: [], trumpCard, trumpSuit,
    attackerIndex: firstAttacker, defenderIndex: nextPlayerIndex({ players, deck }, firstAttacker),
    currentPlayerId: ids[firstAttacker], table: [], winnerIds: [], loserId: null,
    maxAttackCards: Math.min(6, players[1].hand.length), createdAt: new Date().toISOString()
  }
  return game
}

export function playDurakCard(game, playerId, cardId, targetIndex = null) {
  if (game.phase === 'finished') throw new Error('Игра уже завершена')
  const player = assertPlayer(game, playerId)
  const cardIndex = player.hand.findIndex((card) => card.id === cardId)
  if (cardIndex < 0) throw new Error('Этой карты нет на руке')
  const card = player.hand[cardIndex]
  if (game.phase === 'attack') {
    if (player.id !== game.currentPlayerId) throw new Error('Сейчас ход другого игрока')
    if (game.table.length >= game.maxAttackCards || !isAttackRankAllowed(game, card.rank)) throw new Error('Эту карту нельзя подкинуть')
    if (game.table.length && player.id !== game.players[game.attackerIndex].id && !game.table.length) throw new Error('Нельзя атаковать')
    player.hand.splice(cardIndex, 1)
    game.table.push({ attack: card, defense: null })
    game.phase = 'defend'
    game.currentPlayerId = game.players[game.defenderIndex].id
    return game
  }
  if (game.phase === 'defend') {
    if (player.id !== game.players[game.defenderIndex].id) throw new Error('Сейчас ход защитника')
    if (!Number.isInteger(targetIndex) || !game.table[targetIndex] || game.table[targetIndex].defense) throw new Error('Выберите непокрытую карту')
    const attack = game.table[targetIndex].attack
    const beats = card.suit === attack.suit
      ? rankValue(card.rank) > rankValue(attack.rank)
      : card.suit === game.trumpSuit && attack.suit !== game.trumpSuit
    if (!beats) throw new Error('Эта карта не бьёт атакующую')
    player.hand.splice(cardIndex, 1)
    game.table[targetIndex].defense = card
    if (game.table.every((pair) => pair.defense)) {
      game.phase = 'round_end'
      game.currentPlayerId = null
    }
    return game
  }
  throw new Error('Недопустимая фаза игры')
}

export function finishDurakRound(game, playerId, decision) {
  if (game.phase !== 'round_end' || !['take', 'beat'].includes(decision)) throw new Error('Сейчас нельзя завершить раунд')
  if (Number(playerId) !== game.players[game.defenderIndex].id) throw new Error('Решение принимает защитник')
  settleRound(game, decision === 'beat')
  return game
}

export function getDurakPublicState(game, viewerId) {
  return {
    gameType: 'durak', phase: game.phase, currentPlayerId: game.currentPlayerId,
    players: game.players.map((p) => ({ id: p.id, cardsCount: p.hand.length, hand: p.id === Number(viewerId) ? p.hand.map((c) => ({ ...c })) : undefined })),
    table: game.table.map((pair) => ({ attack: pair.attack, defense: pair.defense })),
    trumpCard: game.trumpCard, trumpSuit: game.trumpSuit, deckCount: game.deck.length,
    winnerIds: [...game.winnerIds], loserId: game.loserId
  }
}
