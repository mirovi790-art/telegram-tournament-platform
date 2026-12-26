import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import WebApp from '@twa-dev/sdk'

type Role = 'owner' | 'admin' | 'tournament_admin' | 'participant' | 'banned' | 'guest'
interface TgUser { id: number; firstName?: string; lastName?: string; username?: string; photoUrl?: string }
interface MeResponse { authenticated: boolean; role: Role; isOwner: boolean; ownerId: number; user: TgUser | null }
interface ParticipantInfo { id: number; firstName: string; username: string; photoUrl?: string }
interface FinalStanding extends ParticipantInfo { stack?: number; points?: number; place?: number; prize?: string | null }
interface JoinRequestInfo extends ParticipantInfo { createdAt: string }
interface Tournament {
  id: string; title: string; description: string; rules: string
  gameType: 'wheel' | 'poker' | 'durak'; status: 'draft' | 'scheduled' | 'open' | 'live' | 'finished' | 'cancelled'
  visibility?: 'public' | 'private'; gameEnabled?: boolean
  pokerConfig?: { startingStack: number; smallBlind: number; bigBlind: number; maxPlayers?: number }
  prizes?: { place: number; reward: string }[]
  joinRequestsCount?: number; joinRequestsInfo?: JoinRequestInfo[]; waitlistCount?: number; waitlisted?: boolean; waitlistPosition?: number | null; waitlistInfo?: JoinRequestInfo[]; myRequestStatus?: string | null; finishRequested?: boolean
  startAt: string; endAt: string | null; createdBy: number; admins: number[]; participants: number[]; createdAt: string
  participantsCount?: number; maxPlayers?: number; participantsInfo?: ParticipantInfo[]; adminsInfo?: ParticipantInfo[]; creatorInfo?: ParticipantInfo
  joined?: boolean; canManage?: boolean; isCreator?: boolean; finalStandings?: FinalStanding[] | null; archivedAt?: string; archivedBy?: number
}
interface Announcement { id: string; text: string; createdAt: string }
interface OwnerUser { id: number; firstName: string; lastName: string; username: string; photoUrl?: string; banned: boolean; muted?: boolean; globalAdmin?: boolean; isOwner: boolean }
interface PlatformSettings { enabledGames: { poker: boolean; durak: boolean; wheel: boolean } }
interface BackupEntry { id: string; size: number; createdAt: string }
interface OwnerStatistics {
  generatedAt: string
  usersCount: number
  bannedUsersCount: number
  globalAdminsCount: number
  announcementsCount: number
  tournaments: {
    total: number; active: number; archived: number
    byStatus: Record<'draft' | 'scheduled' | 'open' | 'live' | 'finished' | 'cancelled', number>
  }
  byGame: { poker: number; durak: number; wheel: number }
  registrations: number
  uniqueParticipants: number
}
interface AuditEntry { id: string; actorId: number; action: string; details: Record<string, any>; createdAt: string }
interface LobbyLeaderboardEntry extends ParticipantInfo { stack: number; status: 'active' | 'folded' | 'eliminated' }
interface LobbyTable { id: string; name: string; status: string; playersCount: number; maxSeats: number; smallBlind: number; bigBlind: number; finalTable?: boolean }
interface LobbyData { tournament: Tournament; tables: LobbyTable[]; tableId?: string | null; tableName?: string | null; leaderboard: LobbyLeaderboardEntry[]; pokerConfig: { startingStack: number; smallBlind: number; bigBlind: number }; activeHand: { handNumber: number; phase: string; pot: number; currentPlayerId: number | null } | null; remainingWithChips: number }
interface LastAction { type: 'check' | 'call' | 'raise' | 'fold'; amount?: number; allIn?: boolean }
interface PokerPlayer extends ParticipantInfo { stack: number; bet: number; folded: boolean; cards: string[] | null; allIn?: boolean; isCurrent: boolean; isDealer: boolean; isSB: boolean; isBB: boolean; lastAction?: LastAction | null; canRaise?: boolean }
interface PokerState { phase: string; communityCards: string[]; pot: number; currentBet: number; minRaiseTo?: number; tableId?: string; tableName?: string; tableIndex?: number; tableCount?: number; finalTable?: boolean; currentPlayerId: number | null; turnStartedAt: number; turnLimitMs: number; smallBlind: number; bigBlind: number; winners: number[]; winAmounts: Record<string, number>; handNames: Record<string, string>; handNumber: number; finishedAt: number | null; myCards: string[]; myTurn: boolean; myFolded: boolean; myAllIn?: boolean; myBet?: number; remainingWithChips?: number; totalParticipants?: number; players: PokerPlayer[] }
interface DurakCard { id: string; rank: string; suit: string }
interface DurakState {
  gameType: 'durak'; phase: 'attack' | 'defend' | 'throw' | 'finished'; currentPlayerId: number | null
  players: { id: number; cardsCount: number; hand?: DurakCard[] }[]
  table: { attack: DurakCard; defense: DurakCard | null }[]
  trumpCard: DurakCard; trumpSuit: string; deckCount: number; winnerIds: number[]; loserId: number | null
}
interface WheelSpin { spinNumber: number; playerId: number; segmentIndex: number; points: number; spunAt: string }
interface WheelState {
  gameType: 'wheel'; phase: 'active' | 'finished'; currentPlayerId: number | null
  segments: number[]
  players: { id: number; points: number; hasSpun: boolean; lastSpin: WheelSpin | null }[]
  history: WheelSpin[]; lastSpin: WheelSpin | null
  standings: { id: number; points: number; place: number; hasSpun: boolean }[]
}
interface PokerHistoryPlayer extends ParticipantInfo {
  startingStack: number; endingStack: number; totalContribution: number
  folded: boolean; allIn: boolean; cards: string[] | null; handName: string | null
}
interface PokerHistoryAction {
  playerId: number; type: string; amount?: number; allIn?: boolean; kicked?: boolean
  stackAfter: number; betAfter: number; potAfter: number; timestamp: number
  player?: ParticipantInfo
}
interface PokerHandHistory {
  id: string; handNumber: number; tableId: string; tableName: string
  startedAt: number; finishedAt: number; communityCards: string[]; totalPot: number
  winners: number[]; winAmounts: Record<string, number>; handNames: Record<string, string>
  players: PokerHistoryPlayer[]; actions: PokerHistoryAction[]
}
interface ConfirmState { open: boolean; title: string; message: string; onConfirm: () => void | Promise<void> }

const APP_VERSION = 'v19'
const STATUS_LABELS: Record<Tournament['status'], string> = { draft: 'Черновик', scheduled: 'Запланирован', open: 'Регистрация', live: 'Идёт', finished: 'Завершён', cancelled: 'Отменён' }
const GAME_LABELS: Record<Tournament['gameType'], string> = { wheel: 'Колесо фортуны', poker: 'Texas Hold’em', durak: 'Дурак' }
const POKER_HISTORY_ACTION_LABELS: Record<string, string> = { small_blind: 'Малый блайнд', big_blind: 'Большой блайнд', check: 'Чек', call: 'Колл', raise: 'Рейз', fold: 'Фолд', allin: 'Олл-ин' }
type TournamentViewFilter = 'all' | 'open' | 'live' | 'scheduled' | 'mine' | 'favorites'
type TournamentGameFilter = 'all' | 'poker' | 'durak' | 'wheel'
const ACTION_LABELS: Record<string, string> = { 'tournament.create': 'Создан турнир', 'tournament.status': 'Изменён статус', 'tournament.join': 'Вступление', 'tournament.leave': 'Выход', 'tournament.delete': 'Удалён турнир', 'tournament.archive': 'Турнир перемещён в архив', 'tournament.restore': 'Турнир восстановлен', 'tournament.delete_permanent': 'Турнир удалён навсегда', 'game.availability': 'Изменена доступность игрового режима', 'backup.create': 'Создана резервная копия', 'backup.restore': 'Восстановлены данные из резервной копии', 'tournament.admin.add': 'Назначен админ', 'tournament.admin.remove': 'Снят админ', 'user.ban': 'Бан', 'user.unban': 'Разбан', 'user.mute': 'Мут', 'user.unmute': 'Размут', 'announcement.create': 'Объявление создано', 'announcement.delete': 'Объявление удалено', 'poker.start': 'Старт покера', 'tournament.apply': 'Подана заявка', 'tournament.request.approve': 'Заявка одобрена', 'tournament.request.reject': 'Заявка отклонена', 'tournament.kick': 'Кик', 'tournament.finalize': 'Турнир завершён', 'global_admin.add': 'Назначен глобальный администратор', 'global_admin.remove': 'Снят глобальный администратор', 'durak.action': 'Ход в Дураке', 'durak.finish': 'Дурак завершён', 'wheel.spin': 'Вращение колеса', 'wheel.finish': 'Колесо завершено', 'tournament.auto_start': 'Автоматический запуск турнира', 'tournament.auto_start_failed': 'Не удалось запустить турнир автоматически', 'tournament.waitlist.join': 'Вход в очередь ожидания', 'tournament.waitlist.already': 'Повторный запрос очереди', 'tournament.waitlist.leave': 'Выход из очереди', 'tournament.waitlist.promote': 'Игрок приглашён из очереди' }

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const initData = WebApp.initData || ''
  const res = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(initData ? { 'X-Telegram-Init-Data': initData } : {}), ...(options.headers || {}) } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || `Ошибка (${res.status})`)
  return data as T
}
function formatDate(iso: string | null) { if (!iso) return '—'; try { return new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return iso } }
function initials(name: string) { const p = (name || '').trim().split(/\s+/); if (!p.length) return '?'; if (p.length === 1) return p[0].slice(0, 2).toUpperCase(); return (p[0][0] + p[1][0]).toUpperCase() }
function parseDateInput(s: string) { const t = s.trim(); if (!t) return null; let sep = '.'; if (t.includes('-')) sep = '-'; else if (t.includes('/')) sep = '/'; const p = t.split(sep); if (p.length !== 3) return null; const d = Number(p[0]); const m = Number(p[1]); let y = Number(p[2]); if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(y)) return null; if (y < 100) y += 2000; if (d < 1 || d > 31 || m < 1 || m > 12 || y < 2020 || y > 2100) return null; return { d, m, y } }
function parseTimeInput(s: string) { const t = s.trim(); if (!t) return null; const p = t.split(':'); if (p.length > 2) return null; const h = Number(p[0]); const mi = p[1] !== undefined ? Number(p[1]) : 0; if (!Number.isInteger(h) || !Number.isInteger(mi)) return null; if (h < 0 || h > 23 || mi < 0 || mi > 59) return null; return { h, mi } }
function formatDateInput(raw: string) { let d = ''; for (const ch of raw) if (ch >= '0' && ch <= '9') d += ch; d = d.slice(0, 8); let o = ''; for (let i = 0; i < d.length; i++) { if (i === 2 || i === 4) o += '.'; o += d[i] } return o }
function formatTimeInput(raw: string) { let d = ''; for (const ch of raw) if (ch >= '0' && ch <= '9') d += ch; d = d.slice(0, 4); let o = ''; for (let i = 0; i < d.length; i++) { if (i === 2) o += ':'; o += d[i] } return o }
function buildStandings(t: Tournament): FinalStanding[] { if (t.finalStandings && t.finalStandings.length) return [...t.finalStandings].sort((a, b) => (a.place || 999) - (b.place || 999)); return (t.participantsInfo || []).map((p, i) => ({ ...p, place: i + 1, stack: 0 })) }

function Avatar({ photoUrl, name, size = 26, timeLeftMs, totalMs, active = false, dimmed = false, winner = false, onClick }: { photoUrl?: string; name: string; size?: number; timeLeftMs?: number; totalMs?: number; active?: boolean; dimmed?: boolean; winner?: boolean; onClick?: () => void }) {
  const showTimer = active && typeof timeLeftMs === 'number' && typeof totalMs === 'number' && totalMs > 0
  const progress = showTimer ? Math.max(0, Math.min(1, timeLeftMs! / totalMs!)) : 0
  let rc = '#4ADE80'; if (progress <= 0.25) rc = '#F87171'; else if (progress <= 0.5) rc = '#FBBF24'
  const th = 4; const ts = size + th * 2
  const inner = photoUrl ? <img src={photoUrl} alt={name} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', display: 'block' }} /> : <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42 }}>{initials(name)}</span>
  const ws: React.CSSProperties = { borderRadius: '50%', flexShrink: 0, transition: 'filter 0.35s ease, opacity 0.35s ease, transform 0.35s ease', ...(dimmed ? { filter: 'grayscale(0.85) brightness(0.65)', opacity: 0.5, transform: 'scale(0.92)' } : {}), ...(onClick ? { cursor: 'pointer' } : {}) }
  if (!showTimer && !winner) return <div style={ws} onClick={onClick}>{inner}</div>
  const gs = 360 - progress * 360
  const rbg = winner ? `conic-gradient(from 0deg, #FFD700 0deg, #FFA500 180deg, #FFD700 360deg)` : `conic-gradient(from 0deg, rgba(255,255,255,0.15) 0deg ${gs}deg, ${rc} ${gs}deg 360deg)`
  const rsh = winner ? '0 0 20px #FFD700, 0 0 8px #FFA500' : (active ? `0 0 14px ${rc}` : 'none')
  return (
    <div className={`avatar-ring ${winner ? 'is-winner' : ''} ${active ? 'is-active' : ''}`} style={{ ...ws, position: 'relative', width: ts, height: ts }} onClick={onClick}>
      <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: rbg, boxShadow: rsh, transition: 'box-shadow 0.3s ease' }} />
      <div style={{ position: 'absolute', inset: th, borderRadius: '50%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{inner}</div>
    </div>
  )
}

function CardFlip({ card, revealed, width = 56, height = 80, small = false, board = false, delay = 0 }: { card?: string | null; revealed: boolean; width?: number; height?: number; small?: boolean; board?: boolean; delay?: number }) {
  const rF = board ? 20 : small ? 14 : 22; const sF = board ? 22 : small ? 15 : 26
  const ss = card ? (card[1] === 's' ? '♠' : card[1] === 'h' ? '♥' : card[1] === 'd' ? '♦' : '♣') : ''
  const col = card && (card[1] === 'h' || card[1] === 'd') ? '#E63B4D' : '#22303A'
  return (
    <div className={`card-flip-container ${revealed ? 'is-revealed' : ''}`} style={{ width, height }}>
      <div className="card-flip-inner" style={revealed && delay > 0 ? { animationDelay: `${delay}ms` } : undefined}>
        <div className="card-face card-back" style={{ borderRadius: 8, border: '2px solid #fff', background: 'linear-gradient(180deg, #E84A5A 0%, #C9354A 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,0.35)', fontWeight: 900, fontSize: small ? 16 : 24 }}>♠</div>
        <div className="card-face card-front" style={{ borderRadius: 8, border: '2px solid #D0D0D0', background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: col, fontWeight: 900, fontSize: rF }}>
          {card ? (<><span style={{ lineHeight: 1 }}>{card[0]}</span><span style={{ fontSize: sF, lineHeight: 1 }}>{ss}</span></>) : null}
        </div>
      </div>
    </div>
  )
}

function ActionBadge({ action }: { action: LastAction | null | undefined }) {
  if (!action || action.type === 'fold') return null
  if (action.allIn) return <div className="action-badge-v7 is-allin">Алл-ин</div>
  let l = ''; let c = 'action-badge-v7'
  if (action.type === 'check') { l = 'Чек'; c += ' is-check' }
  else if (action.type === 'call') { l = `Колл ${action.amount}`; c += ' is-call' }
  else if (action.type === 'raise') { l = `Рейз ${action.amount}`; c += ' is-raise' }
  return <div className={c}>{l}</div>
}

function seatPosV7(idx: number, total: number): { left: string; top: string } {
  const positions: Record<number, { left: string; top: string }[]> = {
    1: [{ left: '50%', top: '7%' }],
    2: [{ left: '18%', top: '27%' }, { left: '82%', top: '27%' }],
    3: [{ left: '50%', top: '7%' }, { left: '14%', top: '42%' }, { left: '86%', top: '42%' }],
    4: [{ left: '18%', top: '25%' }, { left: '82%', top: '25%' }, { left: '14%', top: '61%' }, { left: '86%', top: '61%' }],
    5: [{ left: '50%', top: '7%' }, { left: '14%', top: '25%' }, { left: '86%', top: '25%' }, { left: '14%', top: '61%' }, { left: '86%', top: '61%' }],
  }
  if (total <= 0) return { left: '50%', top: '7%' }
  if (total <= 5) return positions[total][idx] || positions[total][0]
  const angle = -Math.PI / 2 + (Math.PI * 2 * idx) / total
  return {
    left: `${50 + 34 * Math.cos(angle)}%`,
    top: `${50 + 36 * Math.sin(angle)}%`,
  }
}

function PokerFullscreen({ tournament, pokerState, myId, tick, canModerate, onExit, onAction, onKick, onBan, onMute, onError }: {
  tournament: Tournament; pokerState: PokerState | null; myId?: number; tick: number; canModerate: boolean
  onExit: () => void; onAction: (action: string, amount?: number) => void
  onKick: (uid: number) => Promise<void>; onBan: (uid: number) => Promise<void>; onMute: (uid: number) => Promise<void>; onError: (m: string) => void
}) {
  const players = pokerState?.players || []
  const mp = players.find((p) => p.id === myId) || null
  const opp = mp ? players.filter((p) => p.id !== myId) : players
  const myToCall = pokerState && mp ? Math.max(0, pokerState.currentBet - mp.bet) : 0
  const isFin = pokerState?.phase === 'finished'
  const wa = pokerState?.winAmounts || {}
  const [raiseModal, setRaiseModal] = useState({ open: false, min: 0, max: 0, value: '' })
  const [menuPlayer, setMenuPlayer] = useState<PokerPlayer | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyHands, setHistoryHands] = useState<PokerHandHistory[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [historyOffset, setHistoryOffset] = useState(0)
  const [historyHasMore, setHistoryHasMore] = useState(false)
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false)
  const openHistory = async () => {
    setHistoryOpen(true)
    setHistoryLoading(true)
    setHistoryHands([])
    setHistoryOffset(0)
    setHistoryHasMore(false)
    try {
      const result = await apiFetch<{ hands: PokerHandHistory[]; total: number; nextOffset: number; hasMore: boolean }>(`/api/tournaments/${encodeURIComponent(tournament.id)}/poker/history?limit=50&offset=0`)
      setHistoryHands(result.hands || [])
      setHistoryTotal(Number(result.total || 0))
      setHistoryOffset(Number(result.nextOffset || 0))
      setHistoryHasMore(!!result.hasMore)
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Не удалось загрузить историю раздач')
    } finally {
      setHistoryLoading(false)
    }
  }
  const loadMoreHistory = async () => {
    if (historyLoadingMore || !historyHasMore) return
    setHistoryLoadingMore(true)
    try {
      const result = await apiFetch<{ hands: PokerHandHistory[]; total: number; nextOffset: number; hasMore: boolean }>(`/api/tournaments/${encodeURIComponent(tournament.id)}/poker/history?limit=50&offset=${historyOffset}`)
      setHistoryHands((current) => [...current, ...(result.hands || [])])
      setHistoryTotal(Number(result.total || historyTotal))
      setHistoryOffset(Number(result.nextOffset || historyOffset))
      setHistoryHasMore(!!result.hasMore)
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Не удалось загрузить следующую страницу истории')
    } finally {
      setHistoryLoadingMore(false)
    }
  }
  const canAct = pokerState && !isFin && mp && pokerState.myTurn && !mp.folded && !mp.allIn

  const openRaise = () => {
    if (!pokerState || !mp) return
    if (mp.canRaise === false) { onError('Повторный рейз недоступен после неполного олл-ина'); return }
    const minR = pokerState.minRaiseTo || (pokerState.currentBet + pokerState.bigBlind); const maxR = mp.stack + mp.bet
    if (maxR <= pokerState.currentBet) { onError('Недостаточно фишек для рейза'); return }
    const min = maxR < minR ? maxR : minR
    setRaiseModal({ open: true, min, max: maxR, value: String(min) })
  }
  const confirmRaise = () => {
    const a = Number(raiseModal.value)
    if (!Number.isFinite(a)) { onError('Введите число'); return }
    if (a < raiseModal.min) { onError(`Минимум: ${raiseModal.min}`); return }
    if (a > raiseModal.max) { onError(`Максимум: ${raiseModal.max}`); return }
    setRaiseModal({ open: false, min: 0, max: 0, value: '' })
    onAction('raise', Math.round(a))
  }

  const activeNF = players.filter((p) => !p.folded)
  const hasSD = Object.keys(pokerState?.handNames || {}).length > 0 && isFin
  const remChips = pokerState?.remainingWithChips ?? 0
  const totalP = pokerState?.totalParticipants ?? tournament.participantsCount ?? 0

  return (
    <div className="poker-v7">
      <div className="poker-topbar-v7">
        <button className="poker-back-btn-v7" onClick={onExit} aria-label="Выход">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="poker-title-v7">Poker</div>
        <button className="poker-history-btn-v7" onClick={openHistory} aria-label="История раздач">История</button>
      </div>

      {historyOpen && (
        <div role="dialog" aria-modal="true" aria-label="История раздач" onClick={() => setHistoryOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 240, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14, background: 'rgba(9,6,18,.82)', backdropFilter: 'blur(8px)' }}>
          <div onClick={(event) => event.stopPropagation()}
            style={{ width: 'min(680px,100%)', maxHeight: '86dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: 20, background: 'linear-gradient(160deg,#2c1e49,#1b132e)', border: '1px solid #8061b0', boxShadow: '0 20px 60px rgba(0,0,0,.5)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '16px 18px', borderBottom: '1px solid rgba(255,255,255,.12)' }}>
              <div>
                <div style={{ color: '#fff', fontSize: 17, fontWeight: 900 }}>История раздач</div>
                <div style={{ color: '#c4b4dd', fontSize: 11, marginTop: 3 }}>Последние {historyHands.length} из {historyTotal}</div>
              </div>
              <button onClick={() => setHistoryOpen(false)} aria-label="Закрыть историю"
                style={{ width: 36, height: 36, borderRadius: 11, background: '#493463', border: '1px solid #765999', color: '#fff', padding: 0 }}>✕</button>
            </div>
            <div style={{ overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 9 }}>
              {historyLoading ? <div style={{ color: '#e8def5', padding: 24, textAlign: 'center' }}>Загружаем историю…</div> :
                historyHands.length === 0 ? <div style={{ color: '#c4b4dd', padding: 24, textAlign: 'center' }}>Завершённых раздач пока нет.</div> :
                  historyHands.map((hand) => {
                    const winners = hand.winners.map((id) => {
                      const player = hand.players.find((item) => item.id === id)
                      const amount = hand.winAmounts[String(id)] || 0
                      const combo = hand.handNames[String(id)]
                      return `${player?.firstName || `Игрок #${id}`} +${amount}${combo ? ` · ${combo}` : ''}`
                    }).join(' · ')
                    return (
                      <details key={hand.id} style={{ borderRadius: 14, background: '#302248', border: '1px solid rgba(205,174,244,.2)', overflow: 'hidden' }}>
                        <summary style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, cursor: 'pointer', padding: '12px 14px', color: '#fff', fontSize: 12, fontWeight: 800, listStyle: 'none' }}>
                          <span>Раздача #{hand.handNumber} · {hand.tableName}</span>
                          <span style={{ color: '#f5d58b' }}>Банк {Number(hand.totalPot || 0).toLocaleString('ru-RU')}</span>
                        </summary>
                        <div style={{ padding: '0 14px 14px', color: '#e8def5', fontSize: 11 }}>
                          <div style={{ color: '#b8e9ca', marginBottom: 8 }}>Дата: {new Date(hand.finishedAt).toLocaleString('ru-RU')}</div>
                          <div style={{ marginBottom: 8 }}><strong>Общие карты:</strong> {hand.communityCards.length ? hand.communityCards.join('  ') : 'Без вскрытия'}</div>
                          <div style={{ marginBottom: 8 }}><strong>Победитель:</strong> {winners || 'Не определён'}</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 6, marginBottom: 9 }}>
                            {hand.players.map((player) => (
                              <div key={player.id} style={{ borderRadius: 9, background: 'rgba(255,255,255,.06)', padding: 8, minWidth: 0 }}>
                                <div style={{ color: '#fff', fontWeight: 800 }}>{player.firstName}</div>
                                <div style={{ color: '#c8b9db', marginTop: 3 }}>Стек: {player.startingStack} → {player.endingStack}</div>
                                <div style={{ color: '#c8b9db' }}>{player.handName || (player.folded ? 'Фолд' : 'Без вскрытия')}</div>
                                {player.cards && <div style={{ color: '#ffe2a1', marginTop: 3 }}>{player.cards.join('  ')}</div>}
                              </div>
                            ))}
                          </div>
                          <div style={{ fontWeight: 800, color: '#fff', marginBottom: 5 }}>Действия</div>
                          {hand.actions.length ? hand.actions.map((action, index) => (
                            <div key={index} style={{ padding: '3px 0', color: '#cfc1df' }}>
                              {action.player?.firstName || `Игрок #${action.playerId}`} — {action.kicked ? 'Исключён администратором' : (action.allIn ? 'Олл-ин' : (POKER_HISTORY_ACTION_LABELS[action.type] || action.type))}
                              {action.amount != null ? ` ${action.amount}` : ''} · банк {action.potAfter}
                            </div>
                          )) : <div style={{ color: '#a99ab9' }}>История действий отсутствует.</div>}
                        </div>
                      </details>
                    )
                  })}
              {historyHasMore && (
                <button onClick={loadMoreHistory} disabled={historyLoadingMore}
                  style={{ alignSelf: 'center', margin: '6px 0 10px', padding: '10px 18px', borderRadius: 12, background: '#604487', border: '1px solid #9a7bc2', color: '#fff', fontSize: 11, fontWeight: 900 }}>
                  {historyLoadingMore ? 'Загружаем…' : 'Загрузить ещё'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="poker-table-wrap-v7">
        <div className="poker-felt-v7">
          <div className="felt-wm felt-wm-tl">♠</div>
          <div className="felt-wm felt-wm-tr">♠</div>
          <div className="felt-wm felt-wm-bl">♣</div>
          <div className="felt-wm felt-wm-br">♠</div>

          <div className="poker-center-v7">
            <div className="pc-title">{tournament.title}</div>
            <div className="pc-table">{pokerState?.tableName || 'Стол №1'}</div>
            <div className="pc-playing">{(pokerState?.tableCount || 1) > 1 ? `Стол ${(pokerState?.tableIndex ?? 0) + 1} из ${pokerState?.tableCount} · ` : ''}В игре: {remChips} из {totalP}</div>
          </div>

          {!pokerState && (
            <div className="poker-waiting-v9">
              <div className="waiting-pulse-v9" />
              <strong>Ожидаем первую раздачу</strong>
              <span>Игровой стол готов к началу турнира</span>
            </div>
          )}

          <div className="poker-pot-v7">
            <div className="pot-label-v7">БАНК · {pokerState?.pot ?? 0}</div>
            <div className="pot-value-v7">{pokerState?.currentBet ?? 0}</div>
            <div className="pot-subtitle-v7">Текущая ставка</div>
          </div>

          <div className="poker-comm-v7">
            {Array.from({ length: 5 }).map((_, i) => {
              const c = pokerState?.communityCards[i]
              return (
                <div key={i} className="comm-slot-v7">
                  {c ? <CardFlip card={c} revealed={true} width={58} height={84} /> : <div className="comm-back-v7">♠</div>}
                </div>
              )
            })}
          </div>

          {opp.map((p, idx) => {
            const pos = seatPosV7(idx, opp.length)
            const isCur = p.isCurrent && !isFin
            const tl = isCur && pokerState ? Math.max(0, pokerState.turnLimitMs - (tick - pokerState.turnStartedAt)) : undefined
            const w = (wa[String(p.id)] || 0) > 0
            return (
              <div key={p.id} className={`seat-v7 ${p.folded ? 'is-folded' : ''}`} style={{ left: pos.left, top: pos.top }}>
                <div className="seat-cards-v7">
                  <div className="seat-mini-card-v7">♠</div>
                  <div className="seat-mini-card-v7">♠</div>
                </div>
                <div className="seat-box-v7">
                  <div className="seat-info-v7">
                    <div className="seat-name-v7">{p.firstName}</div>
                    <div className="seat-stack-v7">{p.allIn ? 'Алл-ин' : p.stack}</div>
                  </div>
                  <div style={{ position: 'relative' }}>
                    <Avatar photoUrl={p.photoUrl} name={p.firstName} size={30} timeLeftMs={tl} totalMs={pokerState?.turnLimitMs} active={isCur} dimmed={p.folded} winner={w} onClick={canModerate ? () => setMenuPlayer(p) : undefined} />
                    {p.isDealer && <span className="pos-badge-v7 dealer">D</span>}
                  </div>
                </div>
                {p.bet > 0 && !p.folded && <div className="bet-chip-v7">{p.allIn ? 'Алл-ин' : p.bet}</div>}
                {w && <div className="win-chip-v7">+{wa[String(p.id)]}</div>}
                {p.lastAction && p.lastAction.type !== 'fold' && <div className="action-wrap-v7"><ActionBadge action={p.lastAction} /></div>}
              </div>
            )
          })}

          {mp && !mp.folded && pokerState?.myCards?.length ? (
            <div className="my-cards-v7">
              {pokerState.myCards.map((c, i) => (
                <div key={i} className="my-card-wrap-v7"><CardFlip card={c} revealed={true} width={58} height={84} delay={i * 100} /></div>
              ))}
            </div>
          ) : null}

          {mp && (
            <div className="my-seat-v7">
              <div className="seat-box-v7 my-seat-box-v7">
                <div className="seat-info-v7">
                  <div className="seat-name-v7">{mp.firstName}</div>
                  <div className="seat-stack-v7">{mp.allIn ? 'Алл-ин' : mp.stack}</div>
                </div>
                <div style={{ position: 'relative' }}>
                  <Avatar photoUrl={mp.photoUrl} name={mp.firstName} size={30} timeLeftMs={pokerState?.myTurn ? Math.max(0, (pokerState?.turnLimitMs || 0) - (tick - (pokerState?.turnStartedAt || 0))) : undefined} totalMs={pokerState?.turnLimitMs} active={!!pokerState?.myTurn} dimmed={mp.folded} winner={(wa[String(mp.id)] || 0) > 0} />
                  {mp.isDealer && <span className="pos-badge-v7 dealer">D</span>}
                </div>
              </div>
            </div>
          )}

          {hasSD && (
            <div className="showdown-overlay-v7">
              <div className="showdown-panel-v7">
                <div className="showdown-title-v7">🃏 Вскрытие</div>
                {activeNF.map((p) => {
                  const win = wa[String(p.id)] || 0
                  return (
                    <div key={p.id} className={`showdown-row-v7 ${win > 0 ? 'is-winner' : ''}`}>
                      <Avatar photoUrl={p.photoUrl} name={p.firstName} size={30} winner={win > 0} />
                      <div className="showdown-info-v7"><div className="sdn">{p.firstName}</div><div className="sdh">{pokerState?.handNames?.[String(p.id)] || ''}</div></div>
                      <div className="showdown-cards-v7">{p.cards?.map((c, i) => <CardFlip key={i} card={c} revealed={true} width={30} height={44} small delay={i * 150} />)}</div>
                      {win > 0 && <div className="sdw">+{win}</div>}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="poker-bottom-v7">
        <div className="chat-row-v7">
          <button className="chat-btn-v7">💬 Чат (1)</button>
        </div>
        <div className="blinds-v7">SB: {pokerState?.smallBlind ?? 0} / BB: {pokerState?.bigBlind ?? 0}</div>

        {canAct ? (
          <div className="actions-v7">
            <button className="act-btn-v7 act-raise-v7" onClick={openRaise} disabled={mp.canRaise === false}>Рейз</button>
            <button className="act-btn-v7 act-check-v7" onClick={() => onAction('check')} disabled={myToCall !== 0}>Чек</button>
            <button className="act-btn-v7 act-call-v7" onClick={() => onAction(mp && mp.stack <= myToCall ? 'allin' : 'call')} disabled={myToCall === 0}>{mp && mp.stack <= myToCall ? 'Алл-ин' : 'Колл'}</button>
            <button className="act-btn-v7 act-fold-v7" onClick={() => onAction('fold')}>Фолд</button>
          </div>
        ) : pokerState && !isFin && mp ? (
          <div className="wait-row-v7">{mp.allIn ? 'Вы в алл-ине. Ожидание...' : mp.folded ? 'Вы сбросили карты.' : 'Ожидание хода соперника...'}</div>
        ) : isFin && pokerState?.winners?.length ? (
          <div className="win-row-v7">🏆 {pokerState.winners.map((id) => { const pl = players.find((x) => x.id === id); const a = wa[String(id)] || 0; const h = pokerState.handNames?.[String(id)]; return pl?.firstName ? `${pl.firstName}${h ? ' (' + h + ')' : ''} +${a}` : 'Игрок' }).join(', ')}</div>
        ) : (
          <div className="wait-row-v7">Ожидание старта раздачи...</div>
        )}
      </div>

      {raiseModal.open && (
        <div className="modal-backdrop" onClick={() => setRaiseModal({ open: false, min: 0, max: 0, value: '' })}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 340, background: '#2A1B4D', border: '3px solid #5C4A8F' }}>
            <div className="row-between"><h2 style={{ color: '#fff' }}>Рейз</h2><button className="close-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F' }} onClick={() => setRaiseModal({ open: false, min: 0, max: 0, value: '' })}>×</button></div>
            <p className="hint" style={{ marginBottom: 10, color: '#B8A5D0' }}>Ставка (мин {raiseModal.min}, макс {raiseModal.max})</p>
            <input type="number" value={raiseModal.value} onChange={(e) => setRaiseModal((s) => ({ ...s, value: e.target.value }))} autoFocus style={{ width: '100%', padding: '12px 14px', borderRadius: 14, border: '2px solid #5C4A8F', background: '#1E1240', fontSize: 18, fontWeight: 800, color: '#fff', outline: 'none', marginBottom: 10 }} />
            <div className="row-gap" style={{ marginBottom: 10 }}>
              <button className="small-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F', boxShadow: 'none' }} onClick={() => setRaiseModal((s) => ({ ...s, value: String(s.min) }))}>Мин</button>
              <button className="small-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F', boxShadow: 'none' }} onClick={() => setRaiseModal((s) => ({ ...s, value: String(Math.min(s.max, s.min * 2)) }))}>×2</button>
              <button className="small-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F', boxShadow: 'none' }} onClick={() => setRaiseModal((s) => ({ ...s, value: String(s.max) }))}>Макс</button>
            </div>
            <div className="row-gap"><button className="green-btn" onClick={confirmRaise}>Подтвердить</button><button className="secondary-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F', boxShadow: 'none' }} onClick={() => setRaiseModal({ open: false, min: 0, max: 0, value: '' })}>Отмена</button></div>
          </div>
        </div>
      )}

      {menuPlayer && (
        <div className="modal-backdrop" onClick={() => setMenuPlayer(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 340, background: '#2A1B4D', border: '3px solid #5C4A8F' }}>
            <div className="row-between"><h2 style={{ color: '#fff' }}>Действия с игроком</h2><button className="close-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F' }} onClick={() => setMenuPlayer(null)}>×</button></div>
            <div className="row-gap" style={{ marginBottom: 14 }}><Avatar photoUrl={menuPlayer.photoUrl} name={menuPlayer.firstName} size={44} /><div><p style={{ color: '#fff' }}><strong>{menuPlayer.firstName}</strong></p>{menuPlayer.username && <p className="hint" style={{ color: '#B8A5D0' }}>@{menuPlayer.username}</p>}</div></div>
            <div className="col-gap">
              <button className="orange-btn" onClick={async () => { await onKick(menuPlayer.id); setMenuPlayer(null) }}>Кикнуть из турнира</button>
              <button className="small-btn danger" style={{ padding: '12px 16px', fontSize: 14, borderRadius: 16 }} onClick={async () => { await onBan(menuPlayer.id); setMenuPlayer(null) }}>Забанить</button>
              <button className="secondary-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F', boxShadow: 'none' }} onClick={async () => { await onMute(menuPlayer.id); setMenuPlayer(null) }}>Замутить</button>
              <button className="secondary-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F', boxShadow: 'none' }} onClick={() => setMenuPlayer(null)}>Отмена</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function App() {
  const [me, setMe] = useState<MeResponse | null>(null)
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [tab, setTab] = useState<'home' | 'tournaments' | 'results' | 'profile' | 'owner'>('home')
  const [tournamentQuery, setTournamentQuery] = useState('')
  const [tournamentView, setTournamentView] = useState<TournamentViewFilter>('all')
  const [tournamentGame, setTournamentGame] = useState<TournamentGameFilter>('all')
  const [tournamentSort, setTournamentSort] = useState<'soonest' | 'popular' | 'newest'>('soonest')
  const [favoriteTournamentIds, setFavoriteTournamentIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('global-games:favorites') || '[]')
      return Array.isArray(saved) ? [...new Set(saved.filter((id) => typeof id === 'string'))].slice(0, 200) : []
    } catch { return [] }
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [lobbyId, setLobbyId] = useState<string | null>(null)
  const [lobbyData, setLobbyData] = useState<LobbyData | null>(null)
  const [lobbyTab, setLobbyTab] = useState<'tournaments' | 'players'>('tournaments')
  const [gameId, setGameId] = useState<string | null>(null)
  const [pokerState, setPokerState] = useState<PokerState | null>(null)
  const [durakState, setDurakState] = useState<DurakState | null>(null)
  const [durakTargetIndex, setDurakTargetIndex] = useState<number | null>(null)
  const [wheelState, setWheelState] = useState<WheelState | null>(null)
  const [wheelRotation, setWheelRotation] = useState(0)
  const [tick, setTick] = useState(Date.now())
  const [standingsId, setStandingsId] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'wheel' | 'poker' | 'durak'>('wheel')
  const [newDesc, setNewDesc] = useState('')
  const [newRules, setNewRules] = useState('')
  const [newPrize1, setNewPrize1] = useState('')
  const [newPrize2, setNewPrize2] = useState('')
  const [newPrize3, setNewPrize3] = useState('')
  const [newStartDate, setNewStartDate] = useState('')
  const [newStartTime, setNewStartTime] = useState('')
  const [newStartingStack, setNewStartingStack] = useState(1000)
  const [newSmallBlind, setNewSmallBlind] = useState(10)
  const [newBigBlind, setNewBigBlind] = useState(20)
  const [newVisibility, setNewVisibility] = useState<'public' | 'private'>('public')
  const [ownerSection, setOwnerSection] = useState<'main' | 'announcements' | 'users' | 'audit' | 'archive' | 'stats' | 'games' | 'backups'>('main')
  const [annText, setAnnText] = useState('')
  const [ownerUsers, setOwnerUsers] = useState<OwnerUser[]>([])
  const [archivedTournaments, setArchivedTournaments] = useState<Tournament[]>([])
  const [backupEntries, setBackupEntries] = useState<BackupEntry[]>([])
  const [backupStorage, setBackupStorage] = useState<'postgresql' | 'json'>('json')
  const [ownerStatistics, setOwnerStatistics] = useState<OwnerStatistics | null>(null)
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null)
  const [ownerQuery, setOwnerQuery] = useState('')
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([])
  const [adminQuery, setAdminQuery] = useState('')
  const [confirmModal, setConfirmModal] = useState<ConfirmState | null>(null)
  const myId = me?.user?.id
  const loadPromiseRef = useRef<Promise<void> | null>(null)
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wheelSpinSeenRef = useRef(0)

  const showTempNotice = (t: string) => { setNotice(t); setTimeout(() => setNotice(null), 2500) }
  const askConfirm = (title: string, message: string, onConfirm: () => void | Promise<void>) => setConfirmModal({ open: true, title, message, onConfirm })

  useEffect(() => {
    try {
      localStorage.setItem('global-games:favorites', JSON.stringify(favoriteTournamentIds))
    } catch {}
  }, [favoriteTournamentIds])

  useEffect(() => { try { WebApp.setHeaderColor('#F4F6FA'); WebApp.setBackgroundColor('#F4F6FA') } catch {} }, [])

  const loadData = useCallback(async (silent = false) => {
    if (loadPromiseRef.current) return loadPromiseRef.current
    const request = (async () => {
      try {
        if (!silent) setError(null)
        const meData = await apiFetch<MeResponse>('/api/me')
        setMe(meData)
        if (meData.authenticated && meData.role !== 'banned') {
          const [l, a] = await Promise.all([
            apiFetch<{ tournaments: Tournament[] }>('/api/tournaments'),
            apiFetch<{ announcements: Announcement[] }>('/api/announcements'),
          ])
          setTournaments(l.tournaments)
          setAnnouncements(a.announcements)
          if (meData.isOwner) {
            try {
              const settingsData = await apiFetch<{ settings: PlatformSettings }>('/api/owner/game-settings')
              setPlatformSettings(settingsData.settings)
            } catch {}
          }
        } else {
          setTournaments([])
          setAnnouncements([])
        }
      } catch (e: any) {
        if (!silent) setError(e.message || 'Не удалось загрузить')
      } finally {
        if (!silent) setLoading(false)
      }
    })()
    loadPromiseRef.current = request
    try { await request } finally { if (loadPromiseRef.current === request) loadPromiseRef.current = null }
  }, [])

  useEffect(() => {
    let alive = true
    const scheduleRefresh = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = setTimeout(() => { if (alive && !document.hidden) void loadData(true) }, 220)
    }
    void loadData(false)
    const events = new EventSource('/api/events')
    events.addEventListener('update', scheduleRefresh)
    const fallback = setInterval(() => { if (!document.hidden) void loadData(true) }, 15000)
    const onVisibility = () => { if (!document.hidden) scheduleRefresh() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      alive = false
      events.close()
      clearInterval(fallback)
      document.removeEventListener('visibilitychange', onVisibility)
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    }
  }, [loadData])

  useEffect(() => {
    if (!lobbyId) { setLobbyData(null); return }
    let alive = true
    let inFlight = false
    const poll = async () => {
      if (!alive || inFlight || document.hidden) return
      inFlight = true
      try {
        const data = await apiFetch<LobbyData>(`/api/tournaments/${encodeURIComponent(lobbyId)}/lobby`)
        if (alive) setLobbyData(data)
      } catch (e: any) {
        if (alive && e?.message) setError(e.message)
      } finally { inFlight = false }
    }
    void poll()
    const timer = setInterval(() => { void poll() }, 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [lobbyId])

  useEffect(() => {
    if (!gameId) { setPokerState(null); return }
    const tournament = tournaments.find((item) => item.id === gameId)
    if (tournament && tournament.gameType !== 'poker') { setPokerState(null); return }
    let alive = true
    let inFlight = false
    const poll = async () => {
      if (!alive || inFlight || document.hidden) return
      inFlight = true
      try {
        const data = await apiFetch<{ gameState: PokerState | null }>(`/api/tournaments/${encodeURIComponent(gameId)}/poker/state`)
        if (alive) setPokerState(data.gameState)
      } catch (e: any) {
        if (alive && e?.message) setError(e.message)
      } finally { inFlight = false }
    }
    void poll()
    const timer = setInterval(() => { void poll() }, 1200)
    return () => { alive = false; clearInterval(timer) }
  }, [gameId, tournaments])

  useEffect(() => {
    if (!gameId) { setDurakState(null); return }
    const tournament = tournaments.find((item) => item.id === gameId)
    if (tournament?.gameType !== 'durak') { setDurakState(null); return }
    let alive = true
    let inFlight = false
    const poll = async () => {
      if (!alive || inFlight || document.hidden) return
      inFlight = true
      try {
        const data = await apiFetch<{ gameState: DurakState | null }>(`/api/tournaments/${encodeURIComponent(gameId)}/durak/state`)
        if (alive) setDurakState(data.gameState)
      } catch (e: any) {
        if (alive && e?.message) setError(e.message)
      } finally { inFlight = false }
    }
    void poll()
    const timer = setInterval(() => { void poll() }, 1200)
    return () => { alive = false; clearInterval(timer) }
  }, [gameId, tournaments])

  useEffect(() => {
    if (!gameId) { setWheelState(null); setWheelRotation(0); wheelSpinSeenRef.current = 0; return }
    const tournament = tournaments.find((item) => item.id === gameId)
    if (tournament?.gameType !== 'wheel') { setWheelState(null); setWheelRotation(0); wheelSpinSeenRef.current = 0; return }
    let alive = true
    let inFlight = false
    const poll = async () => {
      if (!alive || inFlight || document.hidden) return
      inFlight = true
      try {
        const data = await apiFetch<{ gameState: WheelState | null }>(`/api/tournaments/${encodeURIComponent(gameId)}/wheel/state`)
        if (alive) setWheelState(data.gameState)
      } catch (e: any) {
        if (alive && e?.message) setError(e.message)
      } finally { inFlight = false }
    }
    void poll()
    const timer = setInterval(() => { void poll() }, 1200)
    return () => { alive = false; clearInterval(timer) }
  }, [gameId, tournaments])

  useEffect(() => {
    const spin = wheelState?.lastSpin
    if (!spin || spin.spinNumber <= wheelSpinSeenRef.current) return
    wheelSpinSeenRef.current = spin.spinNumber
    const sector = 360 / Math.max(1, wheelState?.segments.length || 10)
    const target = 360 - (spin.segmentIndex + 0.5) * sector
    setWheelRotation((rotation) => rotation + 5 * 360 + target)
  }, [wheelState])

  useEffect(() => { if (!pokerState || pokerState.phase === 'finished') return; const id = setInterval(() => setTick(Date.now()), 250); return () => clearInterval(id) }, [pokerState])

  useEffect(() => {
    if (!gameId) return
    const t = tournaments.find((x) => x.id === gameId)
    if (!t) return
    if (t.status === 'finished' || t.status === 'cancelled') {
      const tid = gameId; setGameId(null); setPokerState(null); setDurakState(null); setWheelState(null)
      if (t.gameType === 'poker') { setLobbyId(tid); setLobbyTab('tournaments') }
      else { setSelectedId(tid) }
      showTempNotice('Турнир завершён')
    }
  }, [tournaments, gameId])

  const selectedTournament = useMemo(() => tournaments.find((t) => t.id === selectedId) || null, [tournaments, selectedId])
  const gameTournament = useMemo(() => tournaments.find((t) => t.id === gameId) || null, [tournaments, gameId])
  const standingsTournament = useMemo(() => tournaments.find((t) => t.id === standingsId) || null, [tournaments, standingsId])
  const activeTournaments = useMemo(() => tournaments.filter((t) => t.status === 'open' || t.status === 'live' || t.status === 'scheduled'), [tournaments])
  const myTournaments = useMemo(() => tournaments.filter((t) => !!t.joined || !!t.isCreator || !!t.canManage), [tournaments])
  const visibleTournaments = useMemo(() => {
    const query = tournamentQuery.trim().toLocaleLowerCase('ru-RU')
    const filtered = tournaments.filter((t) => {
      if (tournamentGame !== 'all' && t.gameType !== tournamentGame) return false
      if (tournamentView === 'open' && t.status !== 'open') return false
      if (tournamentView === 'live' && t.status !== 'live') return false
      if (tournamentView === 'scheduled' && t.status !== 'scheduled') return false
      if (tournamentView === 'mine' && !t.joined && !t.isCreator && !t.canManage) return false
      if (tournamentView === 'favorites' && !favoriteTournamentIds.includes(t.id)) return false
      if (query) {
        const haystack = [t.title, t.description, GAME_LABELS[t.gameType], t.creatorInfo?.firstName || '']
          .join(' ').toLocaleLowerCase('ru-RU')
        if (!haystack.includes(query)) return false
      }
      return true
    })
    return filtered.sort((a, b) => {
      if (tournamentSort === 'popular') return (b.participantsCount || 0) - (a.participantsCount || 0)
      if (tournamentSort === 'newest') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      return new Date(a.startAt).getTime() - new Date(b.startAt).getTime()
    })
  }, [tournaments, tournamentQuery, tournamentGame, tournamentView, tournamentSort, favoriteTournamentIds])
  const toggleFavoriteTournament = (id: string) => {
    setFavoriteTournamentIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id].slice(-200))
  }
  const finishedTournaments = useMemo(() => tournaments.filter((t) => t.status === 'finished' && (t.isOwner || (myId ? t.participants.includes(myId) : false))), [tournaments, myId])

  const handleJoin = (id: string) => {
    const tournament = tournaments.find((item) => item.id === id)
    const terms = [
      tournament?.description ? `Описание: ${tournament.description}` : '',
      tournament?.rules ? `Правила участия: ${tournament.rules}` : '',
      tournament?.prizes?.length ? `Награды по местам: ${tournament.prizes.map((p) => `${p.place} место — ${p.reward}`).join('; ')}` : '',
      'Подтверждая регистрацию, вы соглашаетесь соблюдать правила организатора. Если мест не останется, вы попадёте в очередь ожидания.'
    ].filter(Boolean).join('\n\n')
    askConfirm('Подтвердите участие', terms, async () => {
      try {
        setError(null)
        const result = await apiFetch<{ waitlisted?: boolean; position?: number }>(`/api/tournaments/${encodeURIComponent(id)}/join`, { method: 'POST' })
        showTempNotice(result.waitlisted ? `Вы в очереди ожидания · место ${result.position || '—'}` : 'Вы зарегистрированы в турнире')
        await loadData(true)
      } catch (e: any) { setError(e.message) }
    })
  }
  const handleApply = (id: string) => {
    const tournament = tournaments.find((item) => item.id === id)
    const terms = [
      tournament?.description ? `Описание: ${tournament.description}` : '',
      tournament?.rules ? `Правила участия: ${tournament.rules}` : '',
      `Организатор турнира «${tournament?.title || 'Без названия'}» увидит вашу заявку и сможет принять или отклонить её.`
    ].filter(Boolean).join('\n\n')
    askConfirm('Подать заявку?', terms, async () => {
      try {
        setError(null)
        await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/apply`, { method: 'POST' })
        showTempNotice('Заявка отправлена')
        await loadData(true)
      } catch (e: any) { setError(e.message) }
    })
  }
  const handleApprove = async (tid: string, uid: number) => { try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/requests/${uid}/approve`, { method: 'POST' }); showTempNotice('Одобрено'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handleReject = async (tid: string, uid: number) => { try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/requests/${uid}/reject`, { method: 'POST' }); showTempNotice('Отклонено'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handleLeave = async (id: string) => { try { setError(null); const result = await apiFetch<{ wasWaitlisted?: boolean }>(`/api/tournaments/${encodeURIComponent(id)}/leave`, { method: 'POST' }); showTempNotice(result.wasWaitlisted ? 'Вы удалены из очереди ожидания' : 'Вы вышли из турнира'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handleStatusChange = async (id: string, status: Tournament['status']) => { try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); showTempNotice('Статус обновлён'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handleDelete = (id: string) => { askConfirm('Переместить турнир в архив?', 'Турнир и его результаты сохранятся. Владелец сможет восстановить его или удалить окончательно. Активный турнир сначала нужно завершить или отменить.', async () => { try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}`, { method: 'DELETE' }); showTempNotice('Турнир перемещён в архив'); if (selectedId === id) setSelectedId(null); if (lobbyId === id) setLobbyId(null); if (gameId === id) setGameId(null); await loadData(true); if (tab === 'owner') await loadOwnerArchive() } catch (e: any) { setError(e.message) } }) }
  const handleFinish = (id: string) => { askConfirm('Завершить турнир?', 'Если раздача уже идёт, турнир завершится после её окончания.', async () => { try { setError(null); const result = await apiFetch<{ finishRequested?: boolean }>(`/api/tournaments/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'finished' }) }); showTempNotice(result.finishRequested ? 'Завершение после текущей раздачи' : 'Завершён'); await loadData(true) } catch (e: any) { setError(e.message) } }) }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault(); if (!newTitle.trim()) { setError('Введите название'); return }
    let startIso: string | undefined
    if (newStartDate.trim() || newStartTime.trim()) {
      const d = parseDateInput(newStartDate); const t = parseTimeInput(newStartTime)
      if (newStartDate.trim() && !d) { setError('Неверный формат даты'); return }
      if (newStartTime.trim() && !t) { setError('Неверный формат времени'); return }
      const now = new Date(); const dd = d ? d.d : now.getDate(); const mm = d ? d.m : now.getMonth() + 1; const yy = d ? d.y : now.getFullYear(); const hh = t ? t.h : 0; const mi = t ? t.mi : 0
      const dt = new Date(yy, mm - 1, dd, hh, mi, 0, 0); if (isNaN(dt.getTime())) { setError('Некорректная дата'); return }
      startIso = dt.toISOString()
    }
    try {
      if (newType === 'poker' && (!Number.isSafeInteger(newStartingStack) || newStartingStack < 1 || newStartingStack > 1000000 || !Number.isSafeInteger(newSmallBlind) || newSmallBlind < 1 || !Number.isSafeInteger(newBigBlind) || newBigBlind < 2 || newSmallBlind >= newBigBlind)) {
        setError('Проверьте стек и блайнды: малый блайнд должен быть меньше большого')
        return
      }
      setError(null)
      const prizes = [
        { place: 1, reward: newPrize1.trim() },
        { place: 2, reward: newPrize2.trim() },
        { place: 3, reward: newPrize3.trim() },
      ].filter((item) => item.reward)
      const res = await apiFetch<{ tournament: Tournament }>('/api/tournaments', { method: 'POST', body: JSON.stringify({ title: newTitle.trim(), gameType: newType, description: newDesc.trim(), rules: newRules.trim(), prizes, visibility: newVisibility, startAt: startIso, pokerConfig: newType === 'poker' ? { startingStack: newStartingStack, smallBlind: newSmallBlind, bigBlind: newBigBlind } : undefined }) })
      setNewTitle(''); setNewDesc(''); setNewRules(''); setNewPrize1(''); setNewPrize2(''); setNewPrize3(''); setNewStartDate(''); setNewStartTime(''); setNewVisibility('public'); setNewStartingStack(1000); setNewSmallBlind(10); setNewBigBlind(20); setShowCreate(false); showTempNotice('Создан'); setTab('tournaments'); await loadData(true); if (res?.tournament?.id) setSelectedId(res.tournament.id)
    } catch (e: any) { setError(e.message) }
  }
  const handleAddAdmin = async (tid: string) => { const q = adminQuery.trim(); if (!q) return; try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/admins`, { method: 'PATCH', body: JSON.stringify({ query: q, action: 'add' }) }); setAdminQuery(''); showTempNotice('Админ назначен'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handleRemoveAdmin = async (tid: string, uid: number) => { try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/admins`, { method: 'PATCH', body: JSON.stringify({ query: String(uid), action: 'remove' }) }); showTempNotice('Снят'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const loadOwnerUsers = async (q = '') => { try { const d = await apiFetch<{ users: OwnerUser[] }>(`/api/owner/users?q=${encodeURIComponent(q)}`); setOwnerUsers(d.users) } catch (e: any) { setError(e.message) } }
  const loadOwnerArchive = async () => {
    try {
      const data = await apiFetch<{ tournaments: Tournament[] }>('/api/owner/archive')
      setArchivedTournaments(data.tournaments)
    } catch (e: any) { setError(e.message) }
  }
  const loadOwnerBackups = async () => {
    try {
      const data = await apiFetch<{ backups: BackupEntry[]; storage: 'postgresql' | 'json' }>('/api/owner/backups')
      setBackupEntries(data.backups)
      setBackupStorage(data.storage)
    } catch (e: any) { setError(e.message) }
  }
  const handleCreateBackup = () => {
    askConfirm('Создать резервную копию?', 'Будут сохранены пользователи, турниры, настройки, участники и результаты игр. Старые копии автоматически ограничиваются последними 20 файлами.', async () => {
      try {
        setError(null)
        await apiFetch<{ backup: BackupEntry }>('/api/owner/backups', { method: 'POST' })
        showTempNotice('Резервная копия создана')
        await loadOwnerBackups()
      } catch (e: any) { setError(e.message) }
    })
  }
  const handleRestoreBackup = (backup: BackupEntry) => {
    askConfirm('Восстановить резервную копию?', `Текущие данные платформы будут заменены состоянием из копии от ${formatDate(backup.createdAt)}. Перед заменой сервер автоматически создаст дополнительную копию текущего состояния.`, async () => {
      try {
        setError(null)
        await apiFetch(`/api/owner/backups/${encodeURIComponent(backup.id)}/restore`, { method: 'POST' })
        showTempNotice('Данные восстановлены из резервной копии')
        await loadData(true)
        await loadOwnerBackups()
        await loadOwnerStatistics()
      } catch (e: any) { setError(e.message) }
    })
  }
  const loadOwnerStatistics = async () => {
    try {
      const data = await apiFetch<{ statistics: OwnerStatistics }>('/api/owner/stats')
      setOwnerStatistics(data.statistics)
    } catch (e: any) { setError(e.message) }
  }
  const loadOwnerGameSettings = async () => {
    try {
      const data = await apiFetch<{ settings: PlatformSettings }>('/api/owner/game-settings')
      setPlatformSettings(data.settings)
    } catch (e: any) { setError(e.message) }
  }
  const handleGameAvailability = async (gameType: 'poker' | 'durak' | 'wheel', enabled: boolean) => {
    try {
      setError(null)
      const data = await apiFetch<{ settings: PlatformSettings }>('/api/owner/game-settings', {
        method: 'PATCH', body: JSON.stringify({ gameType, enabled })
      })
      setPlatformSettings(data.settings)
      showTempNotice(enabled ? 'Игровой режим включён' : 'Создание и регистрация в режиме отключены')
      await loadData(true)
    } catch (e: any) { setError(e.message) }
  }
  const handleRestoreTournament = async (id: string) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/restore`, { method: 'POST' })
      showTempNotice('Турнир восстановлен')
      await loadOwnerArchive()
      await loadData(true)
    } catch (e: any) { setError(e.message) }
  }
  const handlePermanentDeleteTournament = (id: string) => {
    const tournament = archivedTournaments.find((item) => item.id === id)
    askConfirm('Удалить навсегда?', `Турнир «${tournament?.title || 'Без названия'}» и все сохранённые результаты будут удалены без возможности восстановления.`, async () => {
      try {
        setError(null)
        await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/permanent`, { method: 'DELETE' })
        showTempNotice('Турнир удалён окончательно')
        await loadOwnerArchive()
      } catch (e: any) { setError(e.message) }
    })
  }
  const handleBan = async (uid: number, banned: boolean) => { try { setError(null); await apiFetch(`/api/owner/users/${uid}/ban`, { method: 'POST', body: JSON.stringify({ banned }) }); showTempNotice(banned ? 'Забанен' : 'Разбанен'); if (tab === 'owner' && ownerSection === 'users') await loadOwnerUsers(ownerQuery); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handleGlobalAdmin = async (uid: number, add: boolean) => {
    try {
      setError(null)
      await apiFetch('/api/owner/admins', { method: 'POST', body: JSON.stringify({ userId: uid, action: add ? 'add' : 'remove' }) })
      showTempNotice(add ? 'Глобальный администратор назначен' : 'Глобальный администратор снят')
      await loadOwnerUsers(ownerQuery)
    } catch (e: any) { setError(e.message) }
  }
  const handleMute = async (uid: number) => { try { setError(null); await apiFetch(`/api/owner/users/${uid}/mute`, { method: 'POST', body: JSON.stringify({ muted: true }) }); showTempNotice('Замучен') } catch (e: any) { setError(e.message) } }
  const handleKick = async (uid: number) => { if (!gameId) return; try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/kick`, { method: 'POST', body: JSON.stringify({ userId: uid }) }); showTempNotice('Кикнут'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const loadAudit = async () => { try { const d = await apiFetch<{ auditLog: AuditEntry[] }>('/api/owner/audit'); setAuditLog(d.auditLog) } catch (e: any) { setError(e.message) } }
  const handleCreateAnn = async (e: React.FormEvent) => { e.preventDefault(); if (!annText.trim()) return; try { setError(null); await apiFetch('/api/announcements', { method: 'POST', body: JSON.stringify({ text: annText.trim() }) }); setAnnText(''); showTempNotice('Опубликовано'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handleDeleteAnn = async (id: string) => { try { setError(null); await apiFetch(`/api/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' }); showTempNotice('Удалено'); await loadData(true) } catch (e: any) { setError(e.message) } }
  const handlePokerAction = async (action: string, amount?: number) => { if (!gameId) return; try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/poker/action`, { method: 'POST', body: JSON.stringify({ action, amount }) }) } catch (e: any) { setError(e.message) } }
  const handleDurakAction = async (action: 'play' | 'pass' | 'take', cardId?: string, targetIndex?: number) => {
    if (!gameId) return
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/durak/action`, {
        method: 'POST', body: JSON.stringify({ action, cardId, targetIndex })
      })
      setDurakTargetIndex(null)
      await loadData(true)
    } catch (e: any) { setError(e.message) }
  }
  const handleWheelSpin = async () => {
    if (!gameId) return
    try {
      setError(null)
      const result = await apiFetch<{ gameState: WheelState }>(`/api/tournaments/${encodeURIComponent(gameId)}/wheel/spin`, { method: 'POST' })
      setWheelState(result.gameState)
      await loadData(true)
    } catch (e: any) { setError(e.message) }
  }
  const handleExitTable = () => { const tid = gameId; setGameId(null); if (tid) { setLobbyId(tid); setLobbyTab('tournaments') } }
  const openLobby = (tid: string) => { setSelectedId(null); setLobbyId(tid); setLobbyTab('tournaments') }

  useEffect(() => { if (tab === 'owner' && me?.isOwner) { if (ownerSection === 'users') loadOwnerUsers(ownerQuery); if (ownerSection === 'audit') loadAudit(); if (ownerSection === 'archive') loadOwnerArchive(); if (ownerSection === 'stats') loadOwnerStatistics(); if (ownerSection === 'games') loadOwnerGameSettings(); if (ownerSection === 'backups') loadOwnerBackups() } }, [tab, ownerSection, me?.isOwner])

  if (loading) return <div className="app"><div className="card"><p>Загрузка...</p></div></div>

  const dName = me?.user?.firstName || WebApp.initDataUnsafe?.user?.first_name || 'гость'
  const myPhoto = me?.user?.photoUrl || WebApp.initDataUnsafe?.user?.photo_url || ''
  const roleLabel = me?.role === 'owner' ? 'Владелец' : me?.role === 'admin' ? 'Глобальный администратор' : me?.role === 'tournament_admin' ? 'Администратор турнира' : me?.role === 'banned' ? 'Доступ ограничен' : me?.authenticated ? 'Участник' : 'Гость'

  return (
    <div className="app">
      {notice && <div className="toast">{notice}</div>}
      {error && <div className="error-box"><span>{error}</span><button onClick={() => setError(null)}>×</button></div>}

      {tab === 'home' && (
        <>
          <section className="dashboard-hero">
            <div className="dashboard-hero-copy">
              <span className="eyebrow">GLOBAL GAMES / ARENA</span>
              <h1>С возвращением, {dName}</h1>
              <p>Турниры, соперники и новые победы — всё в одном месте.</p>
              <span className="role-pill">{roleLabel}</span>
            </div>
            <div className="dashboard-hero-actions">
              <button className="primary-btn" onClick={() => { setTournamentView('all'); setTournamentQuery(''); setTab('tournaments') }}>Найти турнир <span aria-hidden="true">→</span></button>
              {myTournaments.length > 0 && <button className="secondary-btn" onClick={() => { setTournamentView('mine'); setTab('tournaments') }}>Мои турниры</button>}
            </div>
          </section>
          <div className="dashboard-grid">
            <button className="dashboard-stat" onClick={() => { setTournamentView('all'); setTab('tournaments') }}>
              <span className="dashboard-stat-label">Доступно</span><strong>{activeTournaments.length}</strong><span>активных турниров</span>
            </button>
            <button className="dashboard-stat" onClick={() => { setTournamentView('mine'); setTab('tournaments') }}>
              <span className="dashboard-stat-label">Моё участие</span><strong>{myTournaments.length}</strong><span>турниров и игр</span>
            </button>
            <button className="dashboard-stat" onClick={() => { setTournamentView('favorites'); setTab('tournaments') }}>
              <span className="dashboard-stat-label">Избранное</span><strong>{favoriteTournamentIds.length}</strong><span>сохранённых турниров</span>
            </button>
          </div>
          {announcements.length > 0 && (
            <section className="card dashboard-announcements">
              <div className="section-heading"><div><h2>Новости платформы</h2><p className="section-caption">Объявления организаторов</p></div><span className="soft-icon">↗</span></div>
              {announcements.slice(0, 3).map((a) => <div key={a.id} className="ann-item"><p>{a.text}</p><p className="hint">{formatDate(a.createdAt)}</p></div>)}
            </section>
          )}
          {activeTournaments.length > 0 ? (
            <section className="card dashboard-featured">
              <div className="section-heading"><div><h2>Сейчас на арене</h2><p className="section-caption">Ближайшая доступная игра</p></div><span className="live-dot-label">АКТИВНО</span></div>
              <strong className="tournament-title">{activeTournaments[0].title}</strong>
              <p className="hint">{GAME_LABELS[activeTournaments[0].gameType]} · {STATUS_LABELS[activeTournaments[0].status]} · {activeTournaments[0].participantsCount ?? 0} участников</p>
              <button className="primary-btn" onClick={() => { setSelectedId(activeTournaments[0].id); setTab('tournaments') }}>Подробнее <span aria-hidden="true">→</span></button>
            </section>
          ) : (
            <div className="card empty-state"><h3>Пока нет активных игр</h3><p>Загляни позже или посмотри завершённые турниры.</p><button className="secondary-btn" onClick={() => setTab('results')}>Смотреть результаты</button></div>
          )}
        </>
      )}

      {tab === 'tournaments' && (
        <>
          <section className="page-hero page-hero-tournaments">
            <div className="page-hero-copy">
              <span className="eyebrow">GLOBAL GAMES</span>
              <h1>Турниры</h1>
              <p>Выбирай игру, заходи в лобби и занимай своё место за столом.</p>
            </div>
            <div className="hero-mark" aria-hidden="true">♠</div>
          </section>
          <div className="section-heading">
            <div><h2>Все турниры</h2><p className="section-caption">Найдено: {visibleTournaments.length} · Активно: {activeTournaments.length}</p></div>
            {(me?.isOwner || me?.role === 'admin' || tournaments.some((t) => t.canManage)) && <button className="primary-btn small create-button" onClick={() => setShowCreate((v) => !v)}>＋ Создать</button>}
          </div>
          <div className="discovery-controls">
            <label className="search-field">
              <span aria-hidden="true">⌕</span>
              <input value={tournamentQuery} onChange={(e) => setTournamentQuery(e.target.value)} placeholder="Поиск по названию, игре или организатору" aria-label="Поиск турниров" />
              {tournamentQuery && <button type="button" onClick={() => setTournamentQuery('')} aria-label="Очистить поиск">×</button>}
            </label>
            <div className="filter-chips" role="group" aria-label="Фильтр по состоянию">
              {([
                ['all', 'Все'],
                ['open', 'Регистрация'],
                ['live', 'Идут сейчас'],
                ['scheduled', 'Скоро'],
                ['mine', 'Мои'],
                ['favorites', 'Избранное']
              ] as [TournamentViewFilter, string][]).map(([value, label]) => (
                <button key={value} type="button" className={tournamentView === value ? 'active' : ''} onClick={() => setTournamentView(value)}>
                  {label}{value === 'favorites' && favoriteTournamentIds.length > 0 ? ` · ${favoriteTournamentIds.length}` : ''}
                </button>
              ))}
            </div>
            <div className="filter-select-row">
              <label><span>Игра</span><select value={tournamentGame} onChange={(e) => setTournamentGame(e.target.value as TournamentGameFilter)}>
                <option value="all">Все игры</option><option value="poker">Texas Hold’em</option><option value="durak">Дурак</option><option value="wheel">Колесо</option>
              </select></label>
              <label><span>Сортировка</span><select value={tournamentSort} onChange={(e) => setTournamentSort(e.target.value as 'soonest' | 'popular' | 'newest')}>
                <option value="soonest">По дате старта</option><option value="popular">По участникам</option><option value="newest">Сначала новые</option>
              </select></label>
            </div>
          </div>
          {showCreate && (me?.isOwner || me?.role === 'admin') && (
            <form className="card form" onSubmit={handleCreate}>
              <h2>Новый турнир</h2>
              <label>Название<input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} /></label>
              <label>Игра<select value={newType} onChange={(e) => setNewType(e.target.value as 'wheel' | 'poker' | 'durak')}><option value="wheel" disabled={!!platformSettings && !platformSettings.enabledGames.wheel}>Колесо фортуны</option><option value="poker" disabled={!!platformSettings && !platformSettings.enabledGames.poker}>Покер Texas Hold’em</option><option value="durak" disabled={!!platformSettings && !platformSettings.enabledGames.durak}>Дурак</option></select></label>
              {newType === 'poker' && <div className="card" style={{ background: '#34234F', border: '1px solid #6B4E91' }}>
                <h3 style={{ margin: '0 0 10px' }}>Настройки покера</h3>
                <div className="form-row-2">
                  <label>Стартовый стек<input type="number" min="1" max="1000000" value={newStartingStack} onChange={(e) => setNewStartingStack(Number(e.target.value))} /></label>
                  <label>Малый блайнд<input type="number" min="1" max="999999" value={newSmallBlind} onChange={(e) => setNewSmallBlind(Number(e.target.value))} /></label>
                </div>
                <label>Большой блайнд<input type="number" min="2" max="1000000" value={newBigBlind} onChange={(e) => setNewBigBlind(Number(e.target.value))} /></label>
                <p className="hint">Texas Hold’em до 100 участников. За одним столом — не более 8 игроков; по ходу турнира столы балансируются автоматически.</p>
              </div>}
              <label>Описание<textarea value={newDesc} onChange={(e) => setNewDesc(e.target.value)} rows={2} maxLength={2000} /></label>
              <label>Правила участия<textarea value={newRules} onChange={(e) => setNewRules(e.target.value)} rows={3} maxLength={5000} placeholder="Условия участия, дисциплина, порядок завершения..." /></label>
              <div className="card" style={{ background: '#34234F', border: '1px solid #6B4E91', margin: '6px 0 14px' }}>
                <h3 style={{ margin: '0 0 6px', color: '#fff' }}>Награды по местам</h3>
                <p className="hint" style={{ color: '#D5C8E8' }}>Только не денежные награды: титул, медаль, достижение или очки. Пустые поля не участвуют.</p>
                <div className="form-row-2">
                  <label style={{ color: '#fff' }}>🥇 1 место<input value={newPrize1} onChange={(e) => setNewPrize1(e.target.value.slice(0, 100))} maxLength={100} placeholder="Например, Кубок чемпиона" /></label>
                  <label style={{ color: '#fff' }}>🥈 2 место<input value={newPrize2} onChange={(e) => setNewPrize2(e.target.value.slice(0, 100))} maxLength={100} placeholder="Например, Серебряная медаль" /></label>
                </div>
                <label style={{ color: '#fff' }}>🥉 3 место<input value={newPrize3} onChange={(e) => setNewPrize3(e.target.value.slice(0, 100))} maxLength={100} placeholder="Например, Бронзовая медаль" /></label>
              </div>
              <div className="form-row-2"><label>Дата<input value={newStartDate} onChange={(e) => setNewStartDate(formatDateInput(e.target.value))} placeholder="ДД.ММ.ГГГГ" inputMode="numeric" maxLength={10} /></label><label>Время<input value={newStartTime} onChange={(e) => setNewStartTime(formatTimeInput(e.target.value))} placeholder="ЧЧ:ММ" inputMode="numeric" maxLength={5} /></label></div>
              <label>Доступ<select value={newVisibility} onChange={(e) => setNewVisibility(e.target.value as 'public' | 'private')}><option value="public">👥 Открытый</option><option value="private">🔒 Закрытый — по заявке</option></select></label>
              <div className="row-gap"><button type="submit" className="primary-btn">Создать</button><button type="button" className="secondary-btn" onClick={() => setShowCreate(false)}>Отмена</button></div>
            </form>
          )}
          {tournaments.length === 0 ? (
            <div className="empty-state card"><div className="empty-state-icon">GG</div><h3>Пока нет турниров</h3><p>Когда организатор создаст игру, она появится здесь.</p></div>
          ) : visibleTournaments.length === 0 ? (
            <div className="empty-state card"><div className="empty-state-icon">⌕</div><h3>Ничего не найдено</h3><p>Попробуй изменить запрос или фильтры.</p><button className="secondary-btn" onClick={() => { setTournamentQuery(''); setTournamentView('all'); setTournamentGame('all') }}>Сбросить фильтры</button></div>
          ) : null}
          {visibleTournaments.map((t) => {
            const isPriv = t.visibility === 'private'; const canJoin = t.status === 'open' || t.status === 'scheduled'
            const privil = !!t.canManage || !!t.isCreator; const direct = !isPriv || privil
            const statusClass = `badge status-${t.status}`
            return (
              <article key={t.id} className={`card tournament-card tournament-card-modern ${t.status}`}>
                <div className="tournament-card-top">
                  <div className={`tournament-game-icon ${t.gameType}`} aria-hidden="true">{t.gameType === 'poker' ? '♠' : '◎'}</div>
                  <div className="tournament-card-heading">
                    <span className="tournament-kind">{GAME_LABELS[t.gameType]} · {isPriv ? 'Закрытый турнир' : 'Открытый турнир'}{t.gameEnabled === false ? ' · Временно отключён' : ''}</span>
                    <strong className="tournament-title">{t.title}</strong>
                  </div>
                  <span className={statusClass}>{STATUS_LABELS[t.status]}</span>
                  <button type="button" className={`favorite-btn ${favoriteTournamentIds.includes(t.id) ? 'is-favorite' : ''}`}
                    aria-label={favoriteTournamentIds.includes(t.id) ? 'Убрать из избранного' : 'Добавить в избранное'}
                    aria-pressed={favoriteTournamentIds.includes(t.id)} onClick={() => toggleFavoriteTournament(t.id)}>
                    {favoriteTournamentIds.includes(t.id) ? '★' : '☆'}
                  </button>
                </div>
                <div className="tournament-meta-grid">
                  <div className="tournament-meta-item"><span className="meta-icon">◷</span><span>{formatDate(t.startAt)}</span></div>
                  <div className="tournament-meta-item"><span className="meta-icon">♙</span><span>{t.participantsCount ?? 0}/{t.maxPlayers ?? 50} участников</span></div>
                  <div className="tournament-meta-item"><span className="meta-icon">♜</span><span>{GAME_LABELS[t.gameType]}</span></div>
                  {(t.waitlistCount || 0) > 0 && <div className="tournament-meta-item"><span className="meta-icon">⌛</span><span>Очередь: {t.waitlistCount}</span></div>}
                </div>
                {t.description && <p className="desc tournament-description">{t.description}</p>}
                <div className="tournament-card-actions">
                  {t.gameType === 'poker'
                    ? <button className="secondary-btn lobby-entry-btn" onClick={() => openLobby(t.id)}><span>Войти в лобби</span><span aria-hidden="true">↗</span></button>
                    : <button className="secondary-btn lobby-entry-btn" onClick={() => setSelectedId(t.id)}>Подробнее <span aria-hidden="true">↗</span></button>}
                  {t.status === 'finished' && <button className="orange-btn action-wide" onClick={() => setStandingsId(t.id)}>Итоги турнира</button>}
                  {(t.canManage || me?.isOwner) && <button className="secondary-btn action-wide" onClick={() => setSelectedId(t.id)}>Управление</button>}
                  {me?.authenticated && me.role !== 'banned' && t.waitlisted && (
                    <button className="warning-btn action-wide" onClick={() => handleLeave(t.id)}>Очередь №{t.waitlistPosition || '—'} · Отменить ожидание</button>
                  )}
                  {me?.authenticated && me.role !== 'banned' && canJoin && !t.waitlisted && (
                    t.joined
                      ? <button className="warning-btn action-wide" onClick={() => handleLeave(t.id)}>Вы участник · Выйти</button>
                      : t.gameEnabled === false
                        ? <div className="pending-pill action-wide">Игровой режим временно отключён</div>
                        : direct
                          ? <button className="green-btn action-wide" onClick={() => handleJoin(t.id)}>Участвовать</button>
                          : t.myRequestStatus === 'pending'
                            ? <div className="pending-pill action-wide">Заявка отправлена</div>
                            : <button className="orange-btn action-wide" onClick={() => handleApply(t.id)}>Подать заявку</button>
                  )}
                  {t.status === 'live' && t.gameType === 'poker' && (t.joined || t.canManage) && <button className="green-btn action-wide" onClick={() => { setLobbyId(null); setGameId(t.id) }}>Сесть за стол</button>}
                </div>
              </article>
            )
          })}
        </>
      )}

      {tab === 'results' && (
        <>
          <h1>Итоги</h1>
          {finishedTournaments.length === 0 && <div className="card"><p className="hint">Нет завершённых турниров.</p></div>}
          {finishedTournaments.map((t) => (
            <div key={t.id} className="card tournament-card">
              <div className="row-between"><strong className="tournament-title">{t.title}</strong><span className="badge status-finished">Завершён</span></div>
              <p className="hint">{GAME_LABELS[t.gameType]} · {formatDate(t.endAt)}</p>
              <button className="orange-btn" style={{ marginTop: 8 }} onClick={() => setStandingsId(t.id)}>🏆 Итоги турнира</button>
            </div>
          ))}
        </>
      )}

      {tab === 'profile' && (
        <>
          <section className="profile-hero">
            <Avatar photoUrl={myPhoto} name={dName} size={58} />
            <div className="profile-hero-copy">
              <span className="eyebrow">АККАУНТ GLOBAL GAMES</span>
              <h1>{dName}</h1>
              <span className="role-pill">{roleLabel}</span>
            </div>
          </section>
          <div className="profile-kpis">
            <button onClick={() => { setTournamentView('mine'); setTab('tournaments') }}>
              <span>Мои турниры</span><strong>{myTournaments.length}</strong><small>участие и управление</small>
            </button>
            <button onClick={() => { setTournamentView('favorites'); setTab('tournaments') }}>
              <span>Избранное</span><strong>{favoriteTournamentIds.length}</strong><small>сохранённые игры</small>
            </button>
            <button onClick={() => setTab('results')}>
              <span>Результаты</span><strong>{finishedTournaments.length}</strong><small>завершённые турниры</small>
            </button>
          </div>
          <section className="card profile-details">
            <div className="section-heading"><div><h2>Данные аккаунта</h2><p className="section-caption">Профиль Telegram</p></div><span className="soft-icon">✓</span></div>
            <div className="profile-detail-row"><span>Имя</span><strong>{dName}</strong></div>
            <div className="profile-detail-row"><span>Username</span><strong>{me?.user?.username ? '@' + me.user.username : 'Не указан'}</strong></div>
            <div className="profile-detail-row"><span>Статус</span><strong>{roleLabel}</strong></div>
            <div className="profile-detail-row"><span>Telegram ID</span><strong>{me?.user?.id ?? '—'}</strong></div>
          </section>
          <div className="profile-actions">
            <button className="secondary-btn" onClick={() => loadData(false)}>Обновить данные</button>
            <span className="profile-version">Global Games · {APP_VERSION}</span>
          </div>
        </>
      )}

      {tab === 'owner' && me?.isOwner && (
        <>
          <h1>Панель владельца</h1>
          <div className="owner-tabs">
            <button className={ownerSection === 'main' ? 'active' : ''} onClick={() => setOwnerSection('main')}>Турниры</button>
            <button className={ownerSection === 'announcements' ? 'active' : ''} onClick={() => setOwnerSection('announcements')}>Объявления</button>
            <button className={ownerSection === 'users' ? 'active' : ''} onClick={() => setOwnerSection('users')}>Люди</button>
            <button className={ownerSection === 'audit' ? 'active' : ''} onClick={() => setOwnerSection('audit')}>Журнал</button>
            <button className={ownerSection === 'archive' ? 'active' : ''} onClick={() => setOwnerSection('archive')}>Архив</button>
            <button className={ownerSection === 'backups' ? 'active' : ''} onClick={() => setOwnerSection('backups')}>Копии</button>
            <button className={ownerSection === 'stats' ? 'active' : ''} onClick={() => setOwnerSection('stats')}>Статистика</button>
            <button className={ownerSection === 'games' ? 'active' : ''} onClick={() => setOwnerSection('games')}>Игры</button>
          </div>
          {ownerSection === 'main' && <><div className="card highlight-card"><p>Владелец: <strong>@Dimo0nchik</strong></p><p className="hint">Турниров: {tournaments.length}</p></div><button className="orange-btn" onClick={() => { setTab('tournaments'); setShowCreate(true) }}>+ Создать</button></>}
          {ownerSection === 'announcements' && <><form className="card form" onSubmit={handleCreateAnn}><h2>Объявление</h2><label>Текст<textarea value={annText} onChange={(e) => setAnnText(e.target.value)} rows={2} /></label><button type="submit" className="primary-btn">Опубликовать</button></form>{announcements.map((a) => <div key={a.id} className="card"><div className="row-between"><p>{a.text}</p><button className="small-btn danger" onClick={() => handleDeleteAnn(a.id)}>×</button></div></div>)}</>}
          {ownerSection === 'users' && <><form className="card row-gap" onSubmit={(e) => { e.preventDefault(); loadOwnerUsers(ownerQuery) }}><input className="input-flex" value={ownerQuery} onChange={(e) => setOwnerQuery(e.target.value)} placeholder="ID или @username" /><button type="submit" className="primary-btn small">Найти</button></form>{ownerUsers.map((u) => <div key={u.id} className="card"><div className="row-between"><div className="row-gap"><Avatar photoUrl={u.photoUrl} name={u.firstName} size={32} /><div><p><strong>{u.firstName} {u.lastName}</strong></p><p className="hint">ID {u.id}{u.isOwner ? ' · Владелец' : u.globalAdmin ? ' · Глобальный администратор' : ''}</p></div></div>{!u.isOwner && <div className="col-gap"><button className={u.globalAdmin ? 'small-btn' : 'small-btn approve'} onClick={() => handleGlobalAdmin(u.id, !u.globalAdmin)}>{u.globalAdmin ? 'Снять глобального админа' : 'Назначить глобальным админом'}</button>{u.banned ? <button className="small-btn" onClick={() => handleBan(u.id, false)}>Разбанить</button> : <button className="small-btn danger" onClick={() => handleBan(u.id, true)}>Забанить</button>}</div>}</div></div>)}</>}
          {ownerSection === 'audit' && <><button className="secondary-btn" onClick={loadAudit} style={{ marginBottom: 10 }}>Обновить</button>{auditLog.map((a) => <div key={a.id} className="card"><p><strong>{ACTION_LABELS[a.action] || a.action}</strong></p><p className="hint">ID {a.actorId} · {formatDate(a.createdAt)}</p></div>)}</>}
          {ownerSection === 'archive' && <>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <p className="hint">Здесь хранятся архивированные турниры и их результаты.</p>
              <button className="secondary-btn small" onClick={loadOwnerArchive}>Обновить</button>
            </div>
            {archivedTournaments.length === 0 && <div className="card"><p className="hint">Архив пока пуст.</p></div>}
            {archivedTournaments.map((tournament) => (
              <div key={tournament.id} className="card">
                <div className="row-between" style={{ alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <p><strong>{tournament.title}</strong></p>
                    <p className="hint">{GAME_LABELS[tournament.gameType]} · {STATUS_LABELS[tournament.status]}</p>
                    <p className="hint">В архиве: {formatDate(tournament.archivedAt || null)}</p>
                    <p className="hint">Участников: {tournament.participantsCount ?? 0}</p>
                    {tournament.finalStandings && tournament.finalStandings.length > 0 && <p className="hint">Сохранено результатов: {tournament.finalStandings.length}</p>}
                  </div>
                </div>
                <div className="row-gap wrap" style={{ marginTop: 10 }}>
                  <button className="green-btn" onClick={() => handleRestoreTournament(tournament.id)}>Восстановить</button>
                  <button className="small-btn danger" onClick={() => handlePermanentDeleteTournament(tournament.id)}>Удалить навсегда</button>
                </div>
              </div>
            ))}
          </>}
          {ownerSection === 'games' && <>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <p className="hint">Временно отключённые режимы нельзя создавать, в них нельзя записываться, а запланированный старт будет ждать включения.</p>
              <button className="secondary-btn small" onClick={loadOwnerGameSettings}>Обновить</button>
            </div>
            {!platformSettings ? <div className="card"><p className="hint">Загружаем настройки…</p></div> : <>
              {([
                ['poker', '♠', 'Texas Hold’em', 'Турниры покера за одним столом'],
                ['durak', '🃏', 'Дурак', 'Карточная игра на 2–6 участников'],
                ['wheel', '🎡', 'Колесо фортуны', 'Очки за один серверный спин участника']
              ] as const).map(([gameType, emoji, label, description]) => {
                const enabled = platformSettings.enabledGames[gameType]
                return <div key={gameType} className="card">
                  <div className="row-between" style={{ alignItems: 'center', gap: 12 }}>
                    <div style={{ minWidth: 0 }}>
                      <p><strong>{emoji} {label}</strong></p>
                      <p className="hint">{description}</p>
                      <p className="hint">{enabled ? 'Режим доступен' : 'Режим временно отключён'}</p>
                    </div>
                    <button className={enabled ? 'small-btn danger' : 'small-btn approve'} onClick={() => handleGameAvailability(gameType, !enabled)}>
                      {enabled ? 'Отключить' : 'Включить'}
                    </button>
                  </div>
                </div>
              })}
              <div className="card">
                <strong>Что происходит при отключении?</strong>
                <p className="hint" style={{ marginTop: 6 }}>Нельзя создать новый турнир или подать заявку в этот режим. Уже идущие партии продолжаются, существующие записи и результаты сохраняются. Запланированные турниры автоматически запустятся после повторного включения, когда наступит время и будет достаточно игроков.</p>
              </div>
            </>}
          </>}
          {ownerSection === 'backups' && <>
            <div className="card">
              <strong>Резервное копирование</strong>
              <p className="hint" style={{ marginTop: 6 }}>
                Текущий источник: {backupStorage === 'postgresql' ? 'PostgreSQL' : 'локальный data.json'}.
                Копии сохраняются на сервере. Хранится не более 20 последних копий.
              </p>
              <p className="hint">Для PostgreSQL также включите резервное копирование у провайдера базы данных и храните копию вне BotHost.</p>
              <div className="row-gap wrap" style={{ marginTop: 12 }}>
                <button className="green-btn" onClick={handleCreateBackup}>Создать копию</button>
                <button className="secondary-btn" onClick={loadOwnerBackups}>Обновить список</button>
              </div>
            </div>
            {backupEntries.length === 0 && <div className="card"><p className="hint">Резервных копий пока нет.</p></div>}
            {backupEntries.map((backup) => (
              <div key={backup.id} className="card">
                <div className="row-between" style={{ gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <p><strong>{formatDate(backup.createdAt)}</strong></p>
                    <p className="hint">{Math.max(1, Math.round(backup.size / 1024))} КБ · {backup.id}</p>
                  </div>
                  <button className="small-btn approve" onClick={() => handleRestoreBackup(backup)}>Восстановить</button>
                </div>
              </div>
            ))}
          </>}
          {ownerSection === 'stats' && <>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <p className="hint">Сводка по пользователям и турнирам.</p>
              <button className="secondary-btn small" onClick={loadOwnerStatistics}>Обновить</button>
            </div>
            {!ownerStatistics ? <div className="card"><p className="hint">Загружаем статистику…</p></div> : <>
              <div className="card highlight-card">
                <p className="hint">Пользователи</p>
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 8 }}>
                  <div><strong style={{ fontSize: 26 }}>{ownerStatistics.usersCount}</strong><p className="hint">Всего пользователей</p></div>
                  <div><strong style={{ fontSize: 26 }}>{ownerStatistics.uniqueParticipants}</strong><p className="hint">Уникальных участников</p></div>
                  <div><strong style={{ fontSize: 26 }}>{ownerStatistics.globalAdminsCount}</strong><p className="hint">Глобальных админов</p></div>
                  <div><strong style={{ fontSize: 26 }}>{ownerStatistics.bannedUsersCount}</strong><p className="hint">Заблокировано</p></div>
                </div>
              </div>
              <div className="card">
                <strong>Турниры</strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 12, marginTop: 12 }}>
                  <div><strong style={{ fontSize: 24 }}>{ownerStatistics.tournaments.total}</strong><p className="hint">Всего записей</p></div>
                  <div><strong style={{ fontSize: 24 }}>{ownerStatistics.tournaments.active}</strong><p className="hint">Вне архива</p></div>
                  <div><strong style={{ fontSize: 24 }}>{ownerStatistics.tournaments.archived}</strong><p className="hint">В архиве</p></div>
                  <div><strong style={{ fontSize: 24 }}>{ownerStatistics.registrations}</strong><p className="hint">Регистраций</p></div>
                </div>
              </div>
              <div className="card">
                <strong>По играм</strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 8, marginTop: 12 }}>
                  <div><strong style={{ fontSize: 22 }}>{ownerStatistics.byGame.poker}</strong><p className="hint">Покер</p></div>
                  <div><strong style={{ fontSize: 22 }}>{ownerStatistics.byGame.durak}</strong><p className="hint">Дурак</p></div>
                  <div><strong style={{ fontSize: 22 }}>{ownerStatistics.byGame.wheel}</strong><p className="hint">Колесо</p></div>
                </div>
              </div>
              <div className="card">
                <strong>По статусам</strong>
                {([
                  ['live', 'Идут'],
                  ['open', 'Регистрация'],
                  ['scheduled', 'Запланированы'],
                  ['finished', 'Завершены'],
                  ['cancelled', 'Отменены'],
                  ['draft', 'Черновики']
                ] as const).map(([key, label]) => (
                  <div key={key} className="row-between" style={{ marginTop: 8 }}>
                    <span>{label}</span><strong>{ownerStatistics.tournaments.byStatus[key]}</strong>
                  </div>
                ))}
              </div>
              <p className="hint" style={{ textAlign: 'right' }}>Обновлено: {formatDate(ownerStatistics.generatedAt)}</p>
            </>}
          </>}
        </>
      )}

      {/* LOBBY (screenshot 2) */}
      {lobbyId && (
        <div className="lobby-fullscreen-v7">
          <div className="poker-topbar-v7">
            <button className="poker-back-btn-v7" onClick={() => setLobbyId(null)} aria-label="Назад">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <div className="poker-title-v7">Poker</div>
            <div style={{ width: 44 }} />
          </div>

          <div className="lobby-tabs-v7">
            <button className={lobbyTab === 'tournaments' ? 'active' : ''} onClick={() => setLobbyTab('tournaments')}>Турниры</button>
            <button className={lobbyTab === 'players' ? 'active' : ''} onClick={() => setLobbyTab('players')}>Игроки</button>
          </div>

          {!lobbyData ? <p className="hint" style={{ color: '#B8A5D0', textAlign: 'center', padding: 20 }}>Загрузка...</p> : (() => {
            const lt = lobbyData.tournament
            const isFin = lt.status === 'finished'; const isLive = lt.status === 'live'; const isOpen = lt.status === 'open' || lt.status === 'scheduled'
            const isPriv = lt.visibility === 'private'; const privil = !!lt.canManage || !!lt.isCreator; const direct = !isPriv || privil
            return (
              <>
                {lobbyTab === 'tournaments' && (
                  <>
                    <div className="tournament-card-v7">
                      <div className="peek-cards-v7">
                        <div className="peek-card-v7 peek-card-l">♠</div>
                        <div className="peek-card-v7 peek-card-r">♠</div>
                      </div>
                      <div className="card-header-v7">
                        <div className="trophy-v7">🏆</div>
                        <div className="header-text-v7"><div className="header-title-v7">{lt.title}</div><div className="header-sub-v7">Турнир</div></div>
                      </div>
                      <div className="card-body-v7">
                        <div className="game-type-v7">Без лимита Холдем</div>
                        <div className="stats-row-v7">
                          <div className="stat-box-v7"><div className="stat-label-v7">Зарегистрировано</div><div className="stat-value-v7">{lt.participantsCount ?? 0}</div></div>
                          <div className="stat-box-v7"><div className="stat-label-v7">Макс. игроков</div><div className="stat-value-v7">{lt.maxPlayers || (lt.gameType === 'poker' ? 100 : 50)}</div></div>
                        </div>
                        <div className="host-box-v7"><div className="host-label-v7">Хост</div><div className="host-name-v7">{lt.creatorInfo?.firstName || 'Владелец'}</div></div>
                        {me?.authenticated && me.role !== 'banned' && lt.waitlisted && (
                          <div className="pending-v7">Очередь ожидания · место {lt.waitlistPosition || '—'} <button className="small-btn" onClick={() => handleLeave(lt.id)}>Отменить</button></div>
                        )}
                        {me?.authenticated && me.role !== 'banned' && isOpen && !lt.joined && !lt.waitlisted && (
                          lt.gameEnabled === false ? <div className="pending-v7">Игровой режим временно отключён</div>
                            : direct ? <button className="join-btn-v7" onClick={() => handleJoin(lt.id)}>Присоединиться</button>
                              : lt.myRequestStatus === 'pending' ? <div className="pending-v7">Заявка отправлена</div>
                                : <button className="join-btn-v7" onClick={() => handleApply(lt.id)}>Присоединиться</button>
                        )}
                        {isLive && lt.finishRequested && <div className="pending-v7">Завершение после текущей раздачи</div>}
                        {isLive && (lt.joined || lt.canManage) && <button className="join-btn-v7" onClick={() => { setLobbyId(null); setGameId(lt.id) }}>Сесть за стол</button>}
                        {isFin && <button className="join-btn-v7" onClick={() => setStandingsId(lt.id)}>Итоги турнира</button>}
                      </div>
                    </div>

                    <div className="lobby-sec-v7">
                      <div className="lobby-sec-title-v7"><span className="sec-trophy">🏆</span>Твоё участие</div>
                      <div className="lobby-sec-body-v7">
                        {isFin ? (
                          <div className="participation-status-v7">Турнир завершён</div>
                        ) : lt.joined ? (
                          <div className="participation-status-v7">✓ Вы участвуете в турнире</div>
                        ) : lt.waitlisted ? (
                          <div className="participation-status-v7">Очередь ожидания · место {lt.waitlistPosition || '—'} <button className="small-btn" onClick={() => handleLeave(lt.id)}>Отменить ожидание</button></div>
                        ) : isOpen && !direct ? (
                          lt.myRequestStatus === 'pending' ? <div className="participation-status-v7">Заявка отправлена</div>
                            : <button className="join-btn-v7" onClick={() => handleApply(lt.id)}>Подать заявку</button>
                        ) : isOpen && direct ? (
                          <button className="join-btn-v7" onClick={() => handleJoin(lt.id)}>Вступить в турнир</button>
                        ) : (
                          <div className="participation-status-v7">Вы не участвуете</div>
                        )}
                      </div>
                    </div>

                    {isLive && lobbyData.tables.length > 0 && (
                      <div className="lobby-sec-v7">
                        <div className="lobby-sec-title-v7"><span className="sec-trophy">♠</span>Игровые столы · {lobbyData.tables.length}</div>
                        <div className="lobby-sec-body-v7">
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                            {lobbyData.tables.map((table) => {
                              const mine = table.id === lobbyData.tableId
                              const status = table.finalTable ? 'Финальный стол' : table.status === 'hand_in_progress' ? 'Идёт раздача' : 'Ожидание'
                              return (
                                <div key={table.id} style={{ padding: 10, borderRadius: 12, background: mine ? '#1D684D' : '#34234F', border: mine ? '1px solid #72D6A4' : '1px solid #6B4E91', minWidth: 0 }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
                                    <strong style={{ color: '#fff', fontSize: 12 }}>{table.name}</strong>
                                    {mine && <span style={{ color: '#C8FFE0', fontSize: 10, fontWeight: 800 }}>ВАШ СТОЛ</span>}
                                  </div>
                                  <div style={{ color: '#E1D6EF', fontSize: 11, marginTop: 5 }}>Игроки: {table.playersCount}/{table.maxSeats}</div>
                                  <div style={{ color: table.finalTable ? '#FFE09A' : '#B8A5D0', fontSize: 10, marginTop: 3 }}>{status}</div>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="lobby-sec-v7">
                      <div className="lobby-sec-title-v7"><span className="sec-trophy">🏆</span>Топ 20 турниров</div>
                      <div className="lobby-sec-body-v7 top20-v7">
                        {isOpen ? (
                          <>
                            <div className="top20-icon-v7">🏆</div>
                            <div className="top20-text-v7">Рейтинг будет доступен<br/>после начала турнира</div>
                          </>
                        ) : lobbyData.leaderboard.length === 0 ? (
                          <div className="top20-text-v7">Пока нет игроков</div>
                        ) : (
                          <div className="lb-list-v7">
                            {lobbyData.leaderboard.slice(0, 20).map((p, i) => (
                              <div key={p.id} className="lb-row-v7">
                                <span className="lb-rank-v7">#{i + 1}</span>
                                <Avatar photoUrl={p.photoUrl} name={p.firstName} size={28} />
                                <div className="lb-info-v7"><div className="lb-name-v7">{p.firstName}</div><div className="lb-stack-v7">{p.stack} 🪙</div></div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {(lt.canManage || me?.isOwner) && (
                      <div className="manage-box-v7">
                        <div className="row-gap wrap">
                          {!isFin && !isLive && <button className="small-btn-v7 green" onClick={() => handleStatusChange(lt.id, 'live')}>Запустить</button>}
                          {!isFin && <button className="small-btn-v7 red" onClick={() => handleFinish(lt.id)}>Завершить</button>}
                          {me?.isOwner && <button className="small-btn-v7 red" onClick={() => handleDelete(lt.id)}>Удалить</button>}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {lobbyTab === 'players' && (
                  <div className="players-tab-v7">
                    {(lt.participantsInfo || []).length === 0 ? (
                      <div className="card" style={{ background: '#3A2766', border: '3px solid #5C4A8F' }}><p className="hint" style={{ color: '#B8A5D0' }}>Участников пока нет</p></div>
                    ) : (
                      <div className="players-list-v7">
                        {(lt.participantsInfo || []).map((p, i) => (
                          <div key={p.id} className="player-row-v7">
                            <span className="pr-rank">#{i + 1}</span>
                            <Avatar photoUrl={p.photoUrl} name={p.firstName} size={36} />
                            <div className="pr-info"><div className="pr-name">{p.firstName}</div>{p.username && <div className="pr-user">@{p.username}</div>}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )
          })()}
        </div>
      )}

      {selectedTournament && (
        <div className="modal-backdrop" onClick={() => setSelectedId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between"><h2>{selectedTournament.title}</h2><button className="close-btn" onClick={() => setSelectedId(null)}>×</button></div>
            <div className="row-gap wrap" style={{ marginBottom: 10 }}>
              <span className={`badge status-${selectedTournament.status}`}>{STATUS_LABELS[selectedTournament.status]}</span>
              <span className="badge badge-purple">{GAME_LABELS[selectedTournament.gameType]}</span>
            </div>
            <p className="hint">{formatDate(selectedTournament.startAt)}</p>
            {selectedTournament.description && <p className="desc">{selectedTournament.description}</p>}
            {selectedTournament.rules && <div className="card"><strong>Правила участия</strong><p style={{ marginTop: 6, whiteSpace: 'pre-line' }}>{selectedTournament.rules}</p></div>}
            {selectedTournament.prizes && selectedTournament.prizes.length > 0 && <div className="card"><strong>Награды по местам</strong>{selectedTournament.prizes.map((prize) => <div key={prize.place} className="row-between" style={{ marginTop: 8 }}><span>{prize.place === 1 ? '🥇' : prize.place === 2 ? '🥈' : prize.place === 3 ? '🥉' : `#${prize.place}`} {prize.place} место</span><strong>{prize.reward}</strong></div>)}</div>}

            {selectedTournament.gameType === 'poker' && (
              <button className="green-btn" style={{ marginTop: 10 }} onClick={() => openLobby(selectedTournament.id)}>🏛 Открыть лобби</button>
            )}
            {selectedTournament.gameType === 'durak' && selectedTournament.status === 'live' && (selectedTournament.joined || selectedTournament.canManage) && (
              <button className="green-btn" style={{ marginTop: 10 }} onClick={() => { setGameId(selectedTournament.id); setSelectedId(null) }}>🃏 Играть в Дурака</button>
            )}
            {selectedTournament.gameType === 'wheel' && selectedTournament.status === 'live' && (selectedTournament.joined || selectedTournament.canManage) && (
              <button className="green-btn" style={{ marginTop: 10 }} onClick={() => { setGameId(selectedTournament.id); setSelectedId(null) }}>🎡 Открыть колесо</button>
            )}

            {selectedTournament.canManage && selectedTournament.joinRequestsInfo && selectedTournament.joinRequestsInfo.length > 0 && (
              <div className="requests-box"><p><strong>Заявки:</strong></p><div className="participants-list">{selectedTournament.joinRequestsInfo.map((r) => <div key={r.id} className="participant-row"><Avatar photoUrl={r.photoUrl} name={r.firstName} size={26} /><div style={{ flex: 1 }}><p><strong>{r.firstName}</strong></p></div><div className="row-gap"><button className="small-btn approve" onClick={() => handleApprove(selectedTournament.id, r.id)}>✓</button><button className="small-btn danger" onClick={() => handleReject(selectedTournament.id, r.id)}>✕</button></div></div>)}</div></div>
            )}
            {selectedTournament.canManage && selectedTournament.waitlistInfo && selectedTournament.waitlistInfo.length > 0 && (
              <div className="requests-box"><p><strong>Очередь ожидания ({selectedTournament.waitlistInfo.length}):</strong></p><div className="participants-list">{selectedTournament.waitlistInfo.map((p, index) => <div key={p.id} className="participant-row"><span className="badge badge-purple">#{index + 1}</span><Avatar photoUrl={p.photoUrl} name={p.firstName} size={26} /><div style={{ flex: 1 }}><p><strong>{p.firstName}</strong></p><p className="hint">{p.username ? '@' + p.username : 'ID ' + p.id}</p></div></div>)}</div></div>
            )}

            {selectedTournament.canManage && (
              <div className="manage-box"><div className="row-gap wrap">
                {selectedTournament.status !== 'open' && selectedTournament.status !== 'finished' && <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'open')}>Открыть</button>}
                {selectedTournament.status !== 'live' && selectedTournament.status !== 'finished' && <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'live')}>Запустить</button>}
                {selectedTournament.status !== 'finished' && <button className="small-btn danger" onClick={() => handleFinish(selectedTournament.id)}>Завершить</button>}
                {me?.isOwner && <button className="small-btn danger" onClick={() => handleDelete(selectedTournament.id)}>Удалить</button>}
              </div></div>
            )}
          </div>
        </div>
      )}

      {standingsTournament && (
        <div className="modal-backdrop" onClick={() => setStandingsId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} style={{ background: '#2A1B4D', border: '3px solid #5C4A8F' }}>
            <div className="row-between"><h2 style={{ color: '#fff' }}>Итоги</h2><button className="close-btn" style={{ background: '#3A2A6A', color: '#fff', border: '2px solid #5C4A8F' }} onClick={() => setStandingsId(null)}>×</button></div>
            <div style={{ background: '#3A2766', border: '2px solid #5C4A8F', borderRadius: 16, padding: 14, margin: '8px 0' }}><p style={{ color: '#fff' }}><strong>{standingsTournament.title}</strong></p><p className="hint" style={{ color: '#B8A5D0' }}>{formatDate(standingsTournament.endAt)}</p></div>
            {buildStandings(standingsTournament).map((p, i) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#3A2766', border: '2px solid #5C4A8F', borderRadius: 12, padding: 8, marginBottom: 6 }}>
                <span style={{ fontWeight: 900, color: '#FFD080', minWidth: 24 }}>{p.place || i + 1}</span>
                <Avatar photoUrl={p.photoUrl} name={p.firstName} size={28} winner={p.place === 1} />
                <div style={{ flex: 1 }}><div style={{ color: '#fff', fontWeight: 700 }}>{p.firstName}</div>{p.place === 1 && <div style={{ color: '#FFD080', fontSize: 11 }}>🏆 Победитель</div>}</div>
                {typeof p.points === 'number' ? <span style={{ color: '#FFD080', fontWeight: 800 }}>{p.points} очков</span> : typeof p.stack === 'number' && <span style={{ color: '#FFD080', fontWeight: 800 }}>{p.stack} 🪙</span>}
                {p.prize && <span style={{ color: '#D9C6FF', fontSize: 12, fontWeight: 700, textAlign: 'right' }}>🎁 {p.prize}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {gameTournament && gameTournament.gameType === 'poker' && (
        <PokerFullscreen tournament={gameTournament} pokerState={pokerState} myId={myId} tick={tick} canModerate={!!gameTournament.canManage} onExit={handleExitTable} onAction={handlePokerAction} onKick={handleKick} onBan={(uid) => handleBan(uid, true)} onMute={handleMute} onError={(m) => setError(m)} />
      )}

      {gameTournament && gameTournament.gameType === 'durak' && (
        <div className="modal-backdrop" onClick={() => setGameId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520, background: '#25163F', color: '#fff', border: '2px solid #6B4E91' }}>
            <div className="row-between">
              <h2>🃏 {gameTournament.title}</h2>
              <button className="close-btn" onClick={() => setGameId(null)}>×</button>
            </div>
            {!durakState ? <p className="hint">Подключаемся к игре…</p> : (() => {
              const myPlayer = durakState.players.find((player) => player.id === myId)
              const myTurn = durakState.currentPlayerId === myId
              const isDefending = durakState.phase === 'defend' && myTurn
              const isAttacking = (durakState.phase === 'attack' || durakState.phase === 'throw') && myTurn
              const displayName = (id: number) => gameTournament.participantsInfo?.find((p) => p.id === id)?.firstName || `Игрок #${String(id).slice(-4)}`
              return (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', margin: '10px 0', padding: 10, borderRadius: 12, background: '#3B2A5D' }}>
                    <span>Колода: {durakState.deckCount}</span><span>Козырь: {durakState.trumpSuit}</span><span>Карта: {durakState.trumpCard.rank}{durakState.trumpCard.suit}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                    {durakState.players.map((player) => (
                      <div key={player.id} style={{ padding: 8, borderRadius: 10, background: player.id === durakState.currentPlayerId ? '#276B57' : '#3B2A5D', minWidth: 90 }}>
                        <strong>{displayName(player.id)}</strong><div style={{ fontSize: 12, opacity: .8 }}>{player.cardsCount} карт{player.id === myId ? ' · вы' : ''}</div>
                      </div>
                    ))}
                  </div>
                  <div style={{ minHeight: 105, padding: 12, borderRadius: 14, background: '#174B43', marginBottom: 12 }}>
                    <strong>Стол</strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
                      {durakState.table.length === 0 ? <span style={{ opacity: .7 }}>Карты ещё не выложены</span> : durakState.table.map((pair, index) => (
                        <button key={index} disabled={!isDefending || !!pair.defense} onClick={() => setDurakTargetIndex(index)} style={{ border: durakTargetIndex === index ? '3px solid #FFD36E' : '1px solid #E8E5EF', borderRadius: 8, background: '#FFFDF7', color: '#25163F', padding: '7px 10px', minWidth: 52 }}>
                          <div>{pair.attack.rank}{pair.attack.suit}</div><div style={{ color: '#16845D' }}>{pair.defense ? `${pair.defense.rank}${pair.defense.suit}` : '—'}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                  {durakState.phase === 'finished' ? (
                    <div style={{ padding: 12, background: '#3B2A5D', borderRadius: 12 }}>
                      <strong>Игра завершена</strong><p style={{ marginTop: 6 }}>Победители: {durakState.winnerIds.map(displayName).join(', ') || 'Нет'}</p>
                      {durakState.loserId != null && <p>Дурак: {displayName(durakState.loserId)}</p>}
                    </div>
                  ) : (
                    <>
                      <p style={{ margin: '8px 0 12px', color: '#E8DDF8' }}>{myTurn ? 'Ваш ход' : `Ход: ${durakState.currentPlayerId == null ? '—' : displayName(durakState.currentPlayerId)}`}</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', padding: 10, background: '#3B2A5D', borderRadius: 12 }}>
                        {(myPlayer?.hand || []).map((card) => (
                          <button key={card.id} disabled={!myTurn} onClick={() => isDefending ? (durakTargetIndex == null ? setError('Сначала выберите атакующую карту на столе') : void handleDurakAction('play', card.id, durakTargetIndex)) : isAttacking ? void handleDurakAction('play', card.id) : undefined} style={{ minWidth: 48, padding: '10px 8px', borderRadius: 9, background: '#FFFDF7', border: '1px solid #D9D2E5', color: ['♥','♦'].includes(card.suit) ? '#D33B53' : '#25163F', fontWeight: 800, opacity: myTurn ? 1 : .6 }}>
                            {card.rank}{card.suit}
                          </button>
                        ))}
                        {(!myPlayer?.hand || myPlayer.hand.length === 0) && <span>Ваших карт больше нет</span>}
                      </div>
                      <div className="row-gap" style={{ marginTop: 12 }}>
                        {isDefending && <button className="orange-btn" onClick={() => handleDurakAction('take')}>Взять карты</button>}
                        {durakState.phase === 'throw' && myTurn && <button className="secondary-btn" onClick={() => handleDurakAction('pass')}>Пас</button>}
                      </div>
                    </>
                  )}
                </>
              )
            })()}
          </div>
        </div>
      )}

      {gameTournament && gameTournament.gameType === 'wheel' && (
        <div className="modal-backdrop" onClick={() => setGameId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520, background: '#25163F', color: '#fff', border: '2px solid #6B4E91' }}>
            <div className="row-between"><h2>🎡 {gameTournament.title}</h2><button className="close-btn" onClick={() => setGameId(null)}>×</button></div>
            {!wheelState ? <p className="hint">Подключаемся к колесу…</p> : (() => {
              const myTurn = wheelState.currentPlayerId === myId
              const displayName = (id: number) => gameTournament.participantsInfo?.find((p) => p.id === id)?.firstName || `Игрок #${String(id).slice(-4)}`
              const winners = wheelState.standings.filter((standing) => standing.place === 1)
              const gradient = 'conic-gradient(#E7B84E 0deg 36deg, #287B60 36deg 72deg, #9472C7 72deg 108deg, #E07A52 108deg 144deg, #3F82B8 144deg 180deg, #D65B73 180deg 216deg, #65A86B 216deg 252deg, #B68B46 252deg 288deg, #5E68A8 288deg 324deg, #B05E9C 324deg 360deg)'
              return (
                <>
                  <div className="game-stage" style={{ padding: 18, background: '#34234F', borderRadius: 18, margin: '12px 0' }}>
                    <div style={{ position: 'relative', width: 270, height: 270, margin: '0 auto' }}>
                      <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: '8px solid #E9C56E', background: gradient, transform: `rotate(${wheelRotation}deg)`, transition: 'transform 4s cubic-bezier(.12,.75,.18,1)', boxShadow: '0 8px 26px rgba(0,0,0,.35)' }}>
                        {wheelState.segments.map((points, index) => {
                          const angle = index * 36 + 18
                          return <div key={index} style={{ position: 'absolute', left: '50%', top: '50%', transform: `rotate(${angle}deg) translateY(-101px) rotate(-${angle}deg)`, color: '#23163F', fontWeight: 900, fontSize: 15, width: 42, textAlign: 'center', marginLeft: -21, marginTop: -10 }}>{points}</div>
                        })}
                      </div>
                      <div style={{ position: 'absolute', zIndex: 2, left: '50%', top: -13, transform: 'translateX(-50%)', width: 0, height: 0, borderLeft: '14px solid transparent', borderRight: '14px solid transparent', borderTop: '28px solid #FFF2C9', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.5))' }} />
                      <div style={{ position: 'absolute', zIndex: 2, left: '50%', top: '50%', transform: 'translate(-50%,-50%)', width: 76, height: 76, borderRadius: '50%', background: '#FFF4D8', border: '6px solid #D7B35C', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#43295C', fontWeight: 900 }}>GG</div>
                    </div>
                    <p style={{ textAlign: 'center', marginTop: 12, color: '#F6E8C7' }}>Очки за удачу · без денежных ставок</p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', padding: 10, borderRadius: 12, background: '#3B2A5D', marginBottom: 10 }}>
                    <strong>{wheelState.phase === 'finished' ? 'Турнир завершён' : myTurn ? 'Ваш ход — крутите колесо' : `Ход: ${wheelState.currentPlayerId == null ? '—' : displayName(wheelState.currentPlayerId)}`}</strong>
                    <span>Спинов: {wheelState.history.length}/{wheelState.players.length}</span>
                  </div>
                  {wheelState.lastSpin && <div style={{ padding: 10, borderRadius: 12, background: '#205D4C', marginBottom: 10, textAlign: 'center' }}><strong>{displayName(wheelState.lastSpin.playerId)}: +{wheelState.lastSpin.points} очков</strong></div>}
                  {wheelState.phase === 'finished' ? (
                    <div style={{ padding: 12, borderRadius: 12, background: '#3B2A5D' }}>
                      <strong>🏆 Победители: {winners.map((standing) => displayName(standing.id)).join(', ') || '—'}</strong>
                    </div>
                  ) : <button className="green-btn" disabled={!myTurn} onClick={handleWheelSpin} style={{ width: '100%', marginBottom: 12 }}>{myTurn ? '🎡 Крутить колесо' : 'Ожидание своего хода'}</button>}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 8 }}>
                    {wheelState.standings.map((standing) => {
                      const player = wheelState.players.find((item) => item.id === standing.id)
                      return <div key={standing.id} style={{ padding: 9, borderRadius: 10, background: standing.place === 1 ? '#5B4626' : '#3B2A5D', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span>{standing.place}. {displayName(standing.id)}</span><strong>{standing.points}</strong>
                        <small>{player?.hasSpun ? 'готово' : 'ожидает'}</small>
                      </div>
                    })}
                  </div>
                </>
              )
            })()}
            <button className="secondary-btn" style={{ marginTop: 12, width: '100%' }} onClick={() => setGameId(null)}>Покинуть игру</button>
          </div>
        </div>
      )}

      {confirmModal?.open && (
        <div className="modal-backdrop" onClick={() => setConfirmModal(null)}>
          <div className="modal-sheet confirm-sheet" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: 8 }}>{confirmModal.title}</h2>
            <p className="hint" style={{ marginBottom: 16, whiteSpace: 'pre-line' }}>{confirmModal.message}</p>
            <div className="row-gap"><button className="primary-btn" onClick={async () => { await confirmModal.onConfirm(); setConfirmModal(null) }}>Подтвердить</button><button className="secondary-btn" onClick={() => setConfirmModal(null)}>Отмена</button></div>
          </div>
        </div>
      )}

      <nav className="bottom-nav">
        <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}>Главная</button>
        <button className={tab === 'tournaments' ? 'active' : ''} onClick={() => setTab('tournaments')}>Турниры</button>
        {me?.authenticated && <button className={tab === 'results' ? 'active' : ''} onClick={() => setTab('results')}>Итоги</button>}
        <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>Профиль</button>
        {me?.isOwner && <button className={tab === 'owner' ? 'active' : ''} onClick={() => setTab('owner')}>Владелец</button>}
      </nav>
    </div>
  )
}

export default App
