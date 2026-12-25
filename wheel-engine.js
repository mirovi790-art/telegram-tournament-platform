import crypto from 'node:crypto'

export const WHEEL_SEGMENTS = [0, 10, 20, 50, 100, 150, 200, 300, 500, 1000]

export function createWheelGame(playerIds, { randomInt = crypto.randomInt } = {}) {
  const ids = [...new Set(playerIds.map(Number))]
  if (ids.length < 2 || ids.length > 50 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('Для колеса фортуны нужно от 2 до 50 игроков с корректными ID')
  }
  const firstIndex = randomInt(ids.length)
  const turnOrder = ids.slice(firstIndex).concat(ids.slice(0, firstIndex))
  return {
    gameType: 'wheel',
    phase: 'active',
    players: ids.map((id) => ({ id, points: 0, hasSpun: false, lastSpin: null })),
    turnOrder,
    turnIndex: 0,
    currentPlayerId: turnOrder[0],
    history: [],
    lastSpin: null,
    createdAt: new Date().toISOString()
  }
}

export function spinWheel(game, playerId, { randomInt = crypto.randomInt, now = Date.now() } = {}) {
  if (!game || game.phase !== 'active') throw new Error('Колесо уже завершено')
  const id = Number(playerId)
  if (id !== game.currentPlayerId) throw new Error('Сейчас очередь другого игрока')
  const player = game.players.find((item) => item.id === id)
  if (!player || player.hasSpun) throw new Error('Вы уже крутили колесо')
  const segmentIndex = randomInt(WHEEL_SEGMENTS.length)
  const points = WHEEL_SEGMENTS[segmentIndex]
  const spin = {
    spinNumber: game.history.length + 1,
    playerId: id,
    segmentIndex,
    points,
    spunAt: new Date(now).toISOString()
  }
  player.points = points
  player.hasSpun = true
  player.lastSpin = spin
  game.history.push(spin)
  game.lastSpin = spin
  game.turnIndex++
  if (game.turnIndex >= game.turnOrder.length) {
    game.phase = 'finished'
    game.currentPlayerId = null
  } else {
    game.currentPlayerId = game.turnOrder[game.turnIndex]
  }
  return spin
}

export function getWheelStandings(game) {
  const sorted = [...game.players].sort((a, b) => b.points - a.points || a.id - b.id)
  let previousPoints = null
  let place = 0
  return sorted.map((player, index) => {
    if (player.points !== previousPoints) place = index + 1
    previousPoints = player.points
    return { id: player.id, points: player.points, place, hasSpun: player.hasSpun }
  })
}

export function getWheelPublicState(game) {
  if (!game) return null
  return {
    gameType: 'wheel',
    phase: game.phase,
    currentPlayerId: game.currentPlayerId,
    segments: [...WHEEL_SEGMENTS],
    players: game.players.map((player) => ({
      id: player.id,
      points: player.points,
      hasSpun: player.hasSpun,
      lastSpin: player.lastSpin ? { ...player.lastSpin } : null
    })),
    history: game.history.map((spin) => ({ ...spin })),
    lastSpin: game.lastSpin ? { ...game.lastSpin } : null,
    standings: getWheelStandings(game)
  }
}
