import crypto from 'node:crypto'

const SUITS = ['♠', '♥', '♦', '♣']
const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const rankValue = Object.fromEntries(RANKS.map((r, i) => [r, i]))
const clone = (x) => structuredClone(x)

export function createDurakGame(playerIds, rng = Math.random) {
  const ids = [...new Set(playerIds.map(Number))]
  if (ids.length < 2 || ids.length > 6) throw new Error('В Дурака играют от 2 до 6 игроков')
  if (ids.some((id) => !Number.isSafeInteger(id))) throw new Error('Некорректный игрок')
  const deck = SUITS.flatMap(suit => RANKS.map(rank => ({ id: `${rank}${suit}`, rank, suit })))
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]
  }
  const trumpCard = deck[deck.length - 1]
  const players = Object.fromEntries(ids.map(id => [id, { id, hand: deck.splice(0, 6), finished: false }]))
  const first = ids.find(id => players[id].hand.some(c => c.suit === trumpCard.suit)) ?? ids[0]
  return { game: 'durak', phase: 'playing', players, order: ids, attackerId: first, defenderId: ids[(ids.indexOf(first) + 1) % ids.length], deck, trumpSuit: trumpCard.suit, trumpCard, table: [], discard: [], turn: 1, winnerId: null, loserId: null }
}
function player(g, id) { const p = g.players[id]; if (!p || p.finished) throw new Error('Игрок недоступен'); return p }
function active(g, id) { if (g.phase !== 'playing') throw new Error('Игра завершена'); if (g.attackerId !== id && g.defenderId !== id) throw new Error('Сейчас не ваш ход') }
function beats(a, d, trump) { return (a.suit === d.suit && rankValue[d.rank] > rankValue[a.rank]) || (d.suit === trump && a.suit !== trump) }
function refill(g) {
  const start = g.order.indexOf(g.attackerId)
  for (let n = 0; n < g.order.length; n++) {
    const id = g.order[(start + n) % g.order.length], p = g.players[id]
    while (p.hand.length < 6 && g.deck.length) p.hand.push(g.deck.shift())
  }
}
function nextAttacker(g, oldDefender) {
  const live = g.order.filter(id => !g.players[id].finished)
  if (live.length <= 1) {
    g.phase = 'finished'; g.winnerId = live[0] ?? null; g.loserId = oldDefender; return
  }
  const idx = live.indexOf(oldDefender)
  g.attackerId = live[(idx + 1) % live.length]
  g.defenderId = live[(live.indexOf(g.attackerId) + 1) % live.length]
  g.turn++
}
export function durakPlayAttack(g, id, cardId) {
  active(g,id); if (id !== g.attackerId) throw new Error('Атаковать может только атакующий')
  const p = player(g,id), card = p.hand.find(c => c.id === cardId)
  if (!card) throw new Error('Карты нет в руке')
  if (g.table.length && !g.table.some(pair => pair.attack.rank === card.rank || pair.defense?.rank === card.rank)) throw new Error('Можно подкидывать только карту совпадающего достоинства')
  if (g.table.length >= 6 || g.table.length >= g.players[g.defenderId].hand.length) throw new Error('Больше подкидывать нельзя')
  p.hand.splice(p.hand.indexOf(card),1); g.table.push({ attack: card, defense: null }); return g
}
export function durakDefend(g,id,attackCardId,defenseCardId) {
  active(g,id); if(id!==g.defenderId) throw new Error('Защищается только отбивающийся')
  const pair=g.table.find(x=>x.attack.id===attackCardId && !x.defense)
  if(!pair) throw new Error('Эта карта уже побита или не найдена')
  const p=player(g,id), card=p.hand.find(c=>c.id===defenseCardId)
  if(!card) throw new Error('Карты нет в руке')
  if(!beats(pair.attack,card,g.trumpSuit)) throw new Error('Этой картой нельзя побить')
  p.hand.splice(p.hand.indexOf(card),1); pair.defense=card; return g
}
export function durakTake(g,id) {
  active(g,id); if(id!==g.defenderId) throw new Error('Взять карты может только отбивающийся')
  const p=player(g,id); for(const pair of g.table){p.hand.push(pair.attack); if(pair.defense)p.hand.push(pair.defense)}
  g.table=[]; refill(g); const old=g.defenderId
  if(!g.deck.length && p.hand.length===0) p.finished=true
  nextAttacker(g,old); return g
}
export function durakPass(g,id) {
  active(g,id); if(id!==g.attackerId) throw new Error('Завершить атаку может только атакующий')
  if(!g.table.length || g.table.some(x=>!x.defense)) throw new Error('Сначала нужно побить все карты или взять')
  const old=g.defenderId
  g.discard.push(...g.table.flatMap(x=>[x.attack,x.defense])); g.table=[]; refill(g)
  const defender=g.players[old]; if(!g.deck.length && defender.hand.length===0) defender.finished=true
  nextAttacker(g,old); return g
}
export function publicDurakState(g,viewerId) {
  const out=clone(g)
  for(const id of out.order) if(id!==viewerId) out.players[id].handCount=out.players[id].hand.length, delete out.players[id].hand
  return out
}
