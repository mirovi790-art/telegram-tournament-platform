import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import WebApp from '@twa-dev/sdk'

type Role = 'owner' | 'admin' | 'participant' | 'banned' | 'guest'

interface TgUser { id: number; firstName?: string; lastName?: string; username?: string; photoUrl?: string }
interface MeResponse { authenticated: boolean; role: Role; isOwner: boolean; isGlobalAdmin?: boolean; ownerId: number; user: TgUser | null }
interface ParticipantInfo { id: number; firstName: string; username: string; photoUrl?: string }
interface JoinRequestInfo extends ParticipantInfo { createdAt: string }
interface FinalResultInfo extends ParticipantInfo { stack: number; place: number }
interface Tournament {
  id: string; title: string; description: string; rules: string
  gameType: 'wheel' | 'poker'
  status: 'draft' | 'scheduled' | 'open' | 'live' | 'finished' | 'cancelled'
  visibility?: 'public' | 'private'
  joinRequestsCount?: number
  joinRequestsInfo?: JoinRequestInfo[]
  myRequestStatus?: string | null
  startAt: string; endAt: string | null; createdBy: number; admins: number[]; participants: number[]; createdAt: string
  participantsCount?: number; participantsInfo?: ParticipantInfo[]; adminsInfo?: ParticipantInfo[]
  seatedCount?: number; seatedInfo?: ParticipantInfo[]; mySeated?: boolean
  joined?: boolean; canManage?: boolean; isCreator?: boolean
}
interface Announcement { id: string; text: string; createdAt: string }
interface OwnerUser { id: number; firstName: string; lastName: string; username: string; photoUrl?: string; banned: boolean; muted?: boolean; isOwner: boolean; isGlobalAdmin?: boolean }
interface AuditEntry { id: string; actorId: number; action: string; details: Record<string, any>; createdAt: string }

interface LobbyLeaderboardEntry extends ParticipantInfo { stack: number; status: 'active' | 'folded' | 'eliminated'; seated?: boolean }
interface LobbyTable { id: string; name: string; status: string; playersCount: number; maxSeats: number; smallBlind: number; bigBlind: number }
interface LobbyData {
  tournament: Tournament; tables: LobbyTable[]; leaderboard: LobbyLeaderboardEntry[]
  pokerConfig: { startingStack: number; smallBlind: number; bigBlind: number }
  activeHand: { handNumber: number; phase: string; pot: number; currentPlayerId: number | null } | null
  remainingWithChips: number
  finalResults: FinalResultInfo[] | null
  seatedCount: number
  seatedInfo: ParticipantInfo[]
  mySeated: boolean
}

interface LastAction { type: 'check' | 'call' | 'raise' | 'fold'; amount?: number; allIn?: boolean }
interface PokerPlayer extends ParticipantInfo {
  stack: number; bet: number; folded: boolean; cards: string[] | null
  allIn?: boolean
  isCurrent: boolean; isDealer: boolean; isSB: boolean; isBB: boolean
  lastAction?: LastAction | null
}
interface PokerState {
  phase: string; communityCards: string[]; pot: number; currentBet: number
  currentPlayerId: number | null; turnStartedAt: number; turnLimitMs: number
  smallBlind: number; bigBlind: number; winners: number[]; winAmounts: Record<string, number>
  handNames: Record<string, string>; handNumber: number; finishedAt: number | null
  myCards: string[]; myTurn: boolean; myFolded: boolean; myAllIn?: boolean; players: PokerPlayer[]
  revealDeadline?: number | null
  revealApplied?: boolean
  myRevealVote?: boolean
  revealedPlayers?: number[]
}
interface ChatMessage {
  id: string; userId: number; text: string; createdAt: string
  firstName?: string; username?: string; photoUrl?: string
}

const STATUS_LABELS: Record<Tournament['status'], string> = {
  draft: 'Черновик', scheduled: 'Запланирован', open: 'Открыт', live: 'Идёт', finished: 'Завершён', cancelled: 'Отменён',
}
const GAME_LABELS: Record<Tournament['gameType'], string> = { wheel: 'Колесо', poker: 'Покер' }
const ACTION_LABELS: Record<string, string> = {
  'tournament.create': 'Создан турнир', 'tournament.status': 'Изменён статус', 'tournament.join': 'Вступление',
  'tournament.leave': 'Выход', 'tournament.delete': 'Удалён турнир', 'tournament.admin.add': 'Назначен админ',
  'tournament.admin.remove': 'Снят админ', 'user.ban': 'Бан', 'user.unban': 'Разбан',
  'user.mute': 'Мут', 'user.unmute': 'Размут',
  'announcement.create': 'Объявление создано', 'announcement.delete': 'Объявление удалено',
  'tournament.apply': 'Подана заявка', 'tournament.request.approve': 'Заявка одобрена', 'tournament.request.reject': 'Заявка отклонена',
  'tournament.kick': 'Кик из турнира', 'tournament.auto_finish': 'Турнир завершён',
  'tournament.auto_start': 'Турнир авто-запущен', 'globalAdmin.add': 'Назначен глобальный админ', 'globalAdmin.remove': 'Снят глобальный админ',
  'poker.start': 'Старт покера',
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const initData = WebApp.initData || ''
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(initData ? { 'X-Telegram-Init-Data': initData } : {}), ...(options.headers || {}) },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || `Ошибка запроса (${res.status})`)
  return data as T
}

function formatDate(iso: string | null) {
  if (!iso) return '—'
  try { return new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return iso }
}
function initials(name: string) {
  const parts = (name || '').trim().split(/\s+/)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

function formatDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  let out = ''
  if (digits.length >= 1) out += digits.slice(0, 2)
  if (digits.length >= 3) out += '.' + digits.slice(2, 4)
  if (digits.length >= 5) out += '.' + digits.slice(4, 8)
  return out
}
function formatTimeInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4)
  let out = ''
  if (digits.length >= 1) out += digits.slice(0, 2)
  if (digits.length >= 3) out += ':' + digits.slice(2, 4)
  return out
}

function parseDateInput(s: string): { d: number; m: number; y: number } | null {
  const t = s.trim()
  if (!t) return null
  let sep = '.'
  if (t.includes('-')) sep = '-'
  else if (t.includes('/')) sep = '/'
  const parts = t.split(sep)
  if (parts.length !== 3) return null
  const d = Number(parts[0]); const m = Number(parts[1]); let y = Number(parts[2])
  if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(y)) return null
  if (y < 100) y += 2000
  if (d < 1 || d > 31 || m < 1 || m > 12 || y < 2020 || y > 2100) return null
  return { d, m, y }
}
function parseTimeInput(s: string): { h: number; mi: number } | null {
  const t = s.trim()
  if (!t) return null
  const parts = t.split(':')
  if (parts.length > 2) return null
  const h = Number(parts[0])
  const mi = parts[1] !== undefined ? Number(parts[1]) : 0
  if (!Number.isInteger(h) || !Number.isInteger(mi)) return null
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null
  return { h, mi }
}

// ===== CONFIRM MODAL =====
function ConfirmModal({
  open, title, text, onCancel, onConfirm, danger,
}: { open: boolean; title: string; text: string; onCancel: () => void; onConfirm: () => void; danger?: boolean }) {
  if (!open) return null
  return (
    <div className="confirm-backdrop" onClick={onCancel}>
      <div className="confirm-panel" onClick={(e) => e.stopPropagation()}>
        <div className="confirm-title">{title}</div>
        <div className="confirm-text">{text}</div>
        <div className="confirm-actions">
          <button className="confirm-cancel-btn" onClick={onCancel}>Отмена</button>
          <button className={`confirm-ok-btn ${danger ? 'danger' : ''}`} onClick={onConfirm}>Подтвердить</button>
        </div>
      </div>
    </div>
  )
}

// ===== АВАТАР =====
function Avatar({
  photoUrl, name, size = 26, timeLeftMs, totalMs, active = false, dimmed = false, winner = false, onClick,
}: {
  photoUrl?: string; name: string; size?: number;
  timeLeftMs?: number; totalMs?: number; active?: boolean; dimmed?: boolean; winner?: boolean;
  onClick?: () => void;
}) {
  const showTimer = active && typeof timeLeftMs === 'number' && typeof totalMs === 'number' && totalMs > 0
  const progress = showTimer ? Math.max(0, Math.min(1, timeLeftMs! / totalMs!)) : 0
  let ringColor = '#4ADE80'
  if (progress <= 0.25) ringColor = '#F87171'
  else if (progress <= 0.5) ringColor = '#FBBF24'

  const ringThickness = 5
  const totalSize = size + ringThickness * 2

  const inner = photoUrl
    ? <img src={photoUrl} alt={name} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', display: 'block' }} />
    : <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42 }}>{initials(name)}</span>

  const wrapperStyle: CSSProperties = {
    borderRadius: '50%', flexShrink: 0,
    transition: 'filter 0.25s ease, opacity 0.25s ease, transform 0.25s cubic-bezier(.22,1,.36,1)',
    ...(dimmed ? { filter: 'grayscale(0.85) brightness(0.65)', opacity: 0.5, transform: 'scale(0.92)' } : {}),
    ...(onClick ? { cursor: 'pointer' } : {}),
  }

  if (!showTimer && !winner) {
    return <div style={wrapperStyle} onClick={onClick}>{inner}</div>
  }

  const greenStart = 360 - progress * 360
  const ringBackground = winner
    ? `conic-gradient(from 0deg, #FFD700 0deg, #FFA500 180deg, #FFD700 360deg)`
    : `conic-gradient(from 0deg, rgba(255,255,255,0.18) 0deg ${greenStart}deg, ${ringColor} ${greenStart}deg 360deg)`
  const ringShadow = winner
    ? '0 0 24px #FFD700, 0 0 10px #FFA500'
    : (active ? `0 0 18px ${ringColor}, 0 0 5px ${ringColor}` : 'none')

  return (
    <div
      className={`avatar-ring ${winner ? 'is-winner' : ''} ${active ? 'is-active' : ''}`}
      style={{ ...wrapperStyle, position: 'relative', width: totalSize, height: totalSize }}
      onClick={onClick}
    >
      <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: ringBackground, boxShadow: ringShadow, transition: 'box-shadow 0.25s ease' }} />
      <div style={{ position: 'absolute', inset: ringThickness, borderRadius: '50%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {inner}
      </div>
    </div>
  )
}

// ===== КАРТА =====
function CardFlip({
  card, revealed, width = 56, height = 80, small = false, board = false, delay = 0,
}: { card?: string | null; revealed: boolean; width?: number; height?: number; small?: boolean; board?: boolean; delay?: number }) {
  const rankFont = board ? 22 : small ? 14 : 24
  const suitFont = board ? 24 : small ? 16 : 28
  const suitSymbol = card ? (card[1] === 's' ? '♠' : card[1] === 'h' ? '♥' : card[1] === 'd' ? '♦' : '♣') : ''
  const color = card && (card[1] === 'h' || card[1] === 'd') ? '#D7263D' : '#22303A'
  return (
    <div className={`card-flip-container ${revealed ? 'is-revealed' : ''}`} style={{ width, height }}>
      <div className="card-flip-inner" style={revealed && delay > 0 ? { animationDelay: `${delay}ms` } : undefined}>
        <div className="card-face card-back" style={{ borderRadius: 10, border: '2px solid #4A34A0', background: 'linear-gradient(135deg, #6B4FD1, #8B6FE8)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 900, fontSize: small ? 14 : 22, boxShadow: '0 3px 0 #3D2A8A' }}>?</div>
        <div className="card-face card-front" style={{ borderRadius: 10, border: '2px solid #E6D7B8', background: '#FFFDF6', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color, fontWeight: 900, fontSize: rankFont, boxShadow: '0 3px 0 #D8C5A0' }}>
          {card ? (<><span style={{ lineHeight: 1 }}>{card[0]}</span><span style={{ fontSize: suitFont, lineHeight: 1 }}>{suitSymbol}</span></>) : null}
        </div>
      </div>
    </div>
  )
}

function ActionBadge({ action }: { action: LastAction | null | undefined }) {
  if (!action) return null
  if (action.type === 'fold') {
    return <div className="action-badge" style={{ background: 'linear-gradient(180deg, #B0B0B0, #7A7A7A)', color: '#fff', border: '2px solid #4A4A4A' }}>ФОЛД</div>
  }
  if (action.allIn) {
    return <div className="action-badge is-allin">ALL IN</div>
  }
  if (action.type === 'check') return <div className="action-badge is-check">ЧЕК</div>
  if (action.type === 'call') return <div className="action-badge is-call">КОЛЛ {action.amount}</div>
  if (action.type === 'raise') return <div className="action-badge is-raise">+{action.amount}</div>
  return null
}

function getOpponentSeat(total: number, index: number) {
  if (total <= 0) return { left: '50%', top: '8%' }
  if (total === 1) return { left: '50%', top: '8%' }
  const startAngle = 205
  const endAngle = 335
  const angleDeg = total === 1 ? 270 : startAngle + (index * (endAngle - startAngle)) / (total - 1)
  const rad = (angleDeg * Math.PI) / 180
  const cx = 50; const cy = 40; const rx = 42; const ry = 36
  return { left: `${cx + rx * Math.cos(rad)}%`, top: `${cy + ry * Math.sin(rad)}%` }
}

// ===== ЧАТ =====
function ChatModal({ tournamentId, myId, onClose }: { tournamentId: string; myId?: number; onClose: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ messages: ChatMessage[] }>(`/api/tournaments/${encodeURIComponent(tournamentId)}/chat`)
      setMessages(data.messages || [])
    } catch {}
  }, [tournamentId])

  useEffect(() => {
    load()
    const timer = setInterval(load, 1500)
    return () => clearInterval(timer)
  }, [load])

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [messages.length])

  const send = async (e: FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (!t || sending) return
    setSending(true); setErr(null)
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/chat`, { method: 'POST', body: JSON.stringify({ text: t }) })
      setText('')
      await load()
    } catch (e: any) { setErr(e.message) } finally { setSending(false) }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet chat-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Чат стола</h2>
          <button className="close-btn" onClick={onClose}>×</button>
        </div>
        <div className="chat-list" ref={listRef}>
          {messages.length === 0 && <p className="hint">Пока сообщений нет. Напиши первым!</p>}
          {messages.map((m) => (
            <div key={m.id} className={`chat-msg ${m.userId === myId ? 'mine' : ''}`}>
              <Avatar photoUrl={m.photoUrl} name={m.firstName || 'Игрок'} size={26} />
              <div className="chat-bubble">
                <div className="chat-author">{m.firstName}{m.username ? ` @${m.username}` : ''}</div>
                <div className="chat-text">{m.text}</div>
              </div>
            </div>
          ))}
        </div>
        {err && <p style={{ color: '#7A0A0A', fontWeight: 700, fontSize: 12 }}>{err}</p>}
        <form className="chat-form" onSubmit={send}>
          <input className="input-flex" placeholder="Сообщение..." value={text} onChange={(e) => setText(e.target.value)} maxLength={200} />
          <button className="primary-btn small" type="submit" disabled={sending || !text.trim()}>Отправить</button>
        </form>
      </div>
    </div>
  )
}

// ===== ПОКЕР =====
function PokerFullscreen({
  tournament, pokerState, myId, canModerate, onExit, onAction, onReveal, onKick, onBan, onMute, onError, onOpenChat,
}: {
  tournament: Tournament; pokerState: PokerState | null; myId?: number;
  canModerate: boolean;
  onExit: () => void;
  onAction: (action: string, amount?: number) => void;
  onReveal: (show: boolean) => void;
  onKick: (userId: number) => Promise<void>;
  onBan: (userId: number) => Promise<void>;
  onMute: (userId: number) => Promise<void>;
  onError: (msg: string) => void;
  onOpenChat: () => void;
}) {
  const players = pokerState?.players || []
  const myPlayer = players.find((p) => p.id === myId) || null
  const opponents = myPlayer ? players.filter((p) => p.id !== myId) : players
  const myToCall = pokerState && myPlayer ? Math.max(0, pokerState.currentBet - myPlayer.bet) : 0
  const isFinished = pokerState?.phase === 'finished'
  const winAmounts = pokerState?.winAmounts || {}

  const [tick, setTick] = useState(Date.now())
  useEffect(() => {
    if (!pokerState) return
    const needTick = pokerState.phase !== 'finished' || (!!pokerState.revealDeadline && !pokerState.revealApplied)
    if (!needTick) return
    const id = setInterval(() => setTick(Date.now()), 100)
    return () => clearInterval(id)
  }, [pokerState?.phase, pokerState?.revealDeadline, pokerState?.revealApplied])

  const [raiseModal, setRaiseModal] = useState<{ open: boolean; min: number; max: number; value: string }>({ open: false, min: 0, max: 0, value: '' })
  const [menuPlayer, setMenuPlayer] = useState<PokerPlayer | null>(null)

  const openRaise = () => {
    if (!pokerState || !myPlayer) return
    const minRaise = pokerState.currentBet + pokerState.bigBlind
    const maxRaise = myPlayer.stack + myPlayer.bet
    const effectiveMin = maxRaise < minRaise ? maxRaise : minRaise
    setRaiseModal({ open: true, min: effectiveMin, max: maxRaise, value: String(effectiveMin) })
  }
  const confirmRaise = () => {
    const amount = Number(raiseModal.value)
    if (!Number.isFinite(amount)) { onError('Введите число'); return }
    if (amount < raiseModal.min) { onError(`Минимум: ${raiseModal.min}`); return }
    if (amount > raiseModal.max) { onError(`Максимум: ${raiseModal.max}`); return }
    setRaiseModal({ open: false, min: 0, max: 0, value: '' })
    onAction('raise', Math.round(amount))
  }

  const showReveal = !!pokerState && pokerState.phase === 'finished' && !pokerState.revealApplied && !!pokerState.revealDeadline && tick < pokerState.revealDeadline
  const myRevealVote = !!pokerState?.myRevealVote
  const revealSec = pokerState?.revealDeadline ? Math.max(0, Math.ceil((pokerState.revealDeadline - tick) / 1000)) : 0
  const tournamentFinished = tournament.status === 'finished'

  return (
    <div className="poker-fullscreen">
      <div className="poker-topbar">
        <button className="poker-exit-btn" onClick={onExit}>← В лобби</button>
        <div className="title">{tournament.title}</div>
        {pokerState && <div className="meta">#{pokerState.handNumber}</div>}
        <button className="poker-chat-btn" onClick={onOpenChat}>Чат</button>
      </div>

      {tournamentFinished && (
        <div className="finished-banner">Турнир завершён. Возврат в лобби...</div>
      )}

      <div className="poker-table-area">
        <div className="table-felt" />
        <div className="table-board">
          <div className="board-cards">
            {Array.from({ length: 5 }).map((_, i) => {
              const c = pokerState?.communityCards[i]
              return <CardFlip key={`board-${i}-${c || 'hidden'}`} card={c} revealed={!!c} width={50} height={72} board delay={i * 100} />
            })}
          </div>
          <div className="board-info">
            {pokerState ? (
              <>
                <div className="pot">Банк: {pokerState.pot} 🪙</div>
                <div>Блайнды {pokerState.smallBlind}/{pokerState.bigBlind}</div>
              </>
            ) : <div>Ожидание раздачи...</div>}
          </div>
        </div>

        {opponents.map((p, idx) => {
          const pos = getOpponentSeat(opponents.length, idx)
          const isCurrent = p.isCurrent && !isFinished
          const timeLeft = isCurrent && pokerState ? Math.max(0, pokerState.turnLimitMs - (tick - pokerState.turnStartedAt)) : undefined
          const secLeft = timeLeft !== undefined ? Math.ceil(timeLeft / 1000) : undefined
          const isWinner = (winAmounts[String(p.id)] || 0) > 0
          return (
            <div key={p.id} className={`opponent-seat ${p.folded ? 'is-folded' : ''}`} style={{ left: pos.left, top: pos.top }}>
              <div className="badge-float-wrap">
                <ActionBadge action={p.lastAction} />
              </div>
              <div style={{ position: 'relative' }}>
                <Avatar
                  photoUrl={p.photoUrl} name={p.firstName} size={44}
                  timeLeftMs={timeLeft} totalMs={pokerState?.turnLimitMs}
                  active={isCurrent} dimmed={p.folded} winner={isWinner}
                  onClick={canModerate ? () => setMenuPlayer(p) : undefined}
                />
                {p.isDealer && <span className="pos-badge dealer">D</span>}
                {p.isSB && !p.isDealer && <span className="pos-badge sb">SB</span>}
                {p.isBB && !p.isDealer && !p.isSB && <span className="pos-badge bb">BB</span>}
                {isCurrent && secLeft !== undefined && <span className="sec-badge">{secLeft}s</span>}
              </div>
              <div className="opponent-name">{p.firstName}</div>
              <div className={`opponent-stack ${p.allIn ? 'allin-text' : ''}`}>
                {p.allIn
                  ? `ALL IN · ${p.stack + p.bet}`
                  : <>{p.stack} 🪙{p.bet > 0 && !p.folded ? ` · ${p.bet}` : ''}</>
                }
              </div>
              {isWinner && (
                <div className="win-badge">+{winAmounts[String(p.id)]} 🪙</div>
              )}
            </div>
          )
        })}
      </div>

      {showReveal && (
        <div className="reveal-side-panel">
          <div className="reveal-title">Показать карты?</div>
          <div className="reveal-count">{revealSec}с</div>
          <button
            className={`reveal-toggle-btn ${myRevealVote ? 'active' : ''}`}
            onClick={() => onReveal(!myRevealVote)}
          >
            {myRevealVote ? '✓ Показать' : 'Показать'}
          </button>
        </div>
      )}

      <div className="my-zone">
        <div className="my-zone-top">
          {myPlayer ? (
            <>
              <div style={{ position: 'relative' }}>
                <Avatar
                  photoUrl={myPlayer.photoUrl} name={myPlayer.firstName} size={54}
                  timeLeftMs={pokerState?.myTurn ? Math.max(0, (pokerState?.turnLimitMs || 0) - (tick - (pokerState?.turnStartedAt || 0))) : undefined}
                  totalMs={pokerState?.turnLimitMs}
                  active={!!pokerState?.myTurn}
                  dimmed={myPlayer.folded}
                  winner={(winAmounts[String(myPlayer.id)] || 0) > 0}
                />
                {myPlayer.isDealer && <span className="pos-badge dealer">D</span>}
                {myPlayer.isSB && !myPlayer.isDealer && <span className="pos-badge sb">SB</span>}
                {myPlayer.isBB && !myPlayer.isDealer && !myPlayer.isSB && <span className="pos-badge bb">BB</span>}
              </div>
              <div className="my-info">
                <p>
                  <strong>{myPlayer.firstName}</strong>
                  {pokerState?.myTurn && (
                    <span className="turn-label">
                      ● ваш ход{pokerState.turnStartedAt ? ` · ${Math.ceil(Math.max(0, pokerState.turnLimitMs - (tick - pokerState.turnStartedAt)) / 1000)}с` : ''}
                    </span>
                  )}
                </p>
                <p className="hint">
                  {myPlayer.allIn
                    ? `ALL IN · ${myPlayer.stack + myPlayer.bet} 🪙`
                    : <>Стек: {myPlayer.stack} 🪙 {myPlayer.bet > 0 ? `· Ставка: ${myPlayer.bet}` : ''}</>
                  }
                </p>
                {myPlayer.lastAction && <div style={{ marginTop: 4 }}><ActionBadge action={myPlayer.lastAction} /></div>}
                {(winAmounts[String(myPlayer.id)] || 0) > 0 && (
                  <div className="win-badge">+{winAmounts[String(myPlayer.id)]} 🪙</div>
                )}
              </div>
            </>
          ) : <p className="hint">Вы наблюдаете за столом</p>}
          {myPlayer && (
            <div className="my-cards">
              {pokerState?.myCards?.length && !pokerState?.myFolded
                ? pokerState.myCards.map((c, i) => <CardFlip key={`my-${i}-${c}`} card={c} revealed={true} width={56} height={80} delay={i * 90} />)
                : (<><CardFlip key="my-h0" revealed={false} width={56} height={80} /><CardFlip key="my-h1" revealed={false} width={56} height={80} /></>)}
            </div>
          )}
        </div>

        {pokerState && !isFinished && myPlayer && (
          pokerState.myFolded ? (
            <div className="my-status">Вы сбросили карты. Ждём следующую раздачу...</div>
          ) : pokerState.myAllIn ? (
            <div className="my-status">Вы в олл-ине. Ждём вскрытия...</div>
          ) : pokerState.myTurn ? (
            <div className="action-bar">
              <button className="fold-btn" onClick={() => onAction('fold')}>Фолд</button>
              {myToCall === 0 ? (
                <button className="call-btn" onClick={() => onAction('check')}>Чек</button>
              ) : (
                <button className="call-btn" onClick={() => onAction('call')}>
                  {myToCall >= myPlayer.stack ? 'Олл-ин' : `Колл ${myToCall}`}
                </button>
              )}
              <button className="raise-btn" onClick={openRaise}>Рейз</button>
            </div>
          ) : (
            <div className="my-status">Ожидание хода соперника...</div>
          )
        )}

        {pokerState && isFinished && <div className="my-status">Раздача завершена. Следующая начнётся автоматически...</div>}
        {!pokerState && <div className="my-status">Ожидание старта раздачи...</div>}
      </div>

      {raiseModal.open && (
        <div className="modal-backdrop" onClick={() => setRaiseModal({ open: false, min: 0, max: 0, value: '' })}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 360 }}>
            <div className="row-between">
              <h2>Рейз</h2>
              <button className="close-btn" onClick={() => setRaiseModal({ open: false, min: 0, max: 0, value: '' })}>×</button>
            </div>
            <p className="hint" style={{ marginBottom: 10 }}>Новая ставка (минимум {raiseModal.min}, максимум {raiseModal.max})</p>
            <input
              type="number"
              value={raiseModal.value}
              onChange={(e) => setRaiseModal((s) => ({ ...s, value: e.target.value }))}
              autoFocus
              style={{ width: '100%', padding: '12px 14px', borderRadius: 14, border: '3px solid #7EA993', background: '#D2E5DA', fontSize: 16, fontWeight: 800, outline: 'none', marginBottom: 10 }}
            />
            <div className="row-gap" style={{ marginBottom: 10 }}>
              <button className="small-btn" onClick={() => setRaiseModal((s) => ({ ...s, value: String(s.min) }))}>Мин</button>
              <button className="small-btn" onClick={() => setRaiseModal((s) => ({ ...s, value: String(Math.min(s.max, s.min * 2)) }))}>×2</button>
              <button className="small-btn" onClick={() => setRaiseModal((s) => ({ ...s, value: String(s.max) }))}>Макс</button>
            </div>
            <div className="row-gap">
              <button className="primary-btn" onClick={confirmRaise}>Подтвердить</button>
              <button className="secondary-btn" onClick={() => setRaiseModal({ open: false, min: 0, max: 0, value: '' })}>Отмена</button>
            </div>
          </div>
        </div>
      )}

      {menuPlayer && (
        <div className="modal-backdrop" onClick={() => setMenuPlayer(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 360 }}>
            <div className="row-between">
              <h2>Действия с игроком</h2>
              <button className="close-btn" onClick={() => setMenuPlayer(null)}>×</button>
            </div>
            <div className="row-gap" style={{ marginBottom: 14 }}>
              <Avatar photoUrl={menuPlayer.photoUrl} name={menuPlayer.firstName} size={44} />
              <div>
                <p><strong>{menuPlayer.firstName}</strong></p>
                {menuPlayer.username && <p className="hint">@{menuPlayer.username}</p>}
              </div>
            </div>
            <div className="col-gap">
              <button className="warning-btn" onClick={async () => { await onKick(menuPlayer.id); setMenuPlayer(null) }}>Кикнуть из турнира</button>
              <button className="small-btn danger" style={{ padding: '12px 16px', fontSize: 14, borderRadius: 16 }} onClick={async () => { await onBan(menuPlayer.id); setMenuPlayer(null) }}>Забанить на платформе</button>
              <button className="secondary-btn" onClick={async () => { await onMute(menuPlayer.id); setMenuPlayer(null) }}>Замутить</button>
              <button className="secondary-btn" onClick={() => setMenuPlayer(null)}>Отмена</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ===== ВКЛАДКА ИТОГИ =====
function ResultsTab({ results, onOpen }: { results: Tournament[]; onOpen: (id: string) => void }) {
  if (results.length === 0) {
    return (
      <div className="card">
        <h2>Итоги</h2>
        <p className="hint">Пока нет завершённых турниров. Сыграй в турнир, чтобы увидеть здесь результаты.</p>
      </div>
    )
  }
  return (
    <>
      <h1>Итоги</h1>
      <p className="hint" style={{ marginBottom: 10 }}>Завершённые турниры с твоим участием</p>
      {results.map((t) => (
        <div key={t.id} className="card results-card">
          <div className="row-between">
            <div style={{ minWidth: 0 }}>
              <div className="tournament-title">{t.title}</div>
              <p className="hint" style={{ marginTop: 2 }}>{GAME_LABELS[t.gameType]} · {formatDate(t.endAt || t.startAt)}</p>
            </div>
            <span className="badge status-finished">Завершён</span>
          </div>
          <button className="primary-btn small" style={{ marginTop: 8 }} onClick={() => onOpen(t.id)}>Посмотреть итоги</button>
        </div>
      ))}
    </>
  )
}

function ResultsModal({ tournamentId, onClose }: { tournamentId: string; onClose: () => void }) {
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<{ tournament: Tournament; results: FinalResultInfo[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    apiFetch<{ tournament: Tournament; results: FinalResultInfo[] }>(`/api/tournaments/${encodeURIComponent(tournamentId)}/results`)
      .then((d) => { if (alive) { setData(d); setLoading(false) } })
      .catch((e) => { if (alive) { setErr(e.message); setLoading(false) } })
    return () => { alive = false }
  }, [tournamentId])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>Итоги турнира</h2>
          <button className="close-btn" onClick={onClose}>×</button>
        </div>
        {loading && <p className="hint">Загрузка...</p>}
        {err && <p style={{ color: '#7A0A0A', fontWeight: 700 }}>{err}</p>}
        {data && (
          <>
            <p style={{ fontWeight: 800, marginBottom: 4 }}>{data.tournament.title}</p>
            <p className="hint" style={{ marginBottom: 12 }}>{GAME_LABELS[data.tournament.gameType]} · {formatDate(data.tournament.endAt || data.tournament.startAt)}</p>
            {data.results.length === 0 && <p className="hint">Нет данных о результатах.</p>}
            {data.results.map((r) => {
              const cls = r.place === 1 ? 'first' : r.place === 2 ? 'second' : r.place === 3 ? 'third' : ''
              return (
                <div key={r.id} className={`results-rank-row ${cls}`}>
                  <div className={`rank-place ${r.place === 1 ? 'gold' : ''}`}>{r.place}</div>
                  <Avatar photoUrl={r.photoUrl} name={r.firstName} size={32} />
                  <div className="rank-name">{r.firstName}{r.username ? ` @${r.username}` : ''}</div>
                  <div className="rank-stack">{r.stack} 🪙</div>
                </div>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}

// ===== КАРТОЧКА ТУРНИРА В ДЕТАЛЯХ =====
function TournamentDetailModal({
  tournament, onClose, onRefresh, askConfirm, showNotice, setError, onGoToLobby,
}: {
  tournament: Tournament
  onClose: () => void
  onRefresh: () => Promise<void> | void
  askConfirm: (title: string, text: string, onConfirm: () => void, danger?: boolean) => void
  showNotice: (text: string) => void
  setError: (msg: string | null) => void
  onGoToLobby?: (id: string) => void
}) {
  const [adminQuery, setAdminQuery] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError(null)
    try { await fn(); await onRefresh() } catch (e: any) { setError(e.message || 'Ошибка') }
    finally { setBusy(false) }
  }

  const handleJoin = () => run(async () => {
    await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/join`, { method: 'POST' })
    showNotice('Вы вступили')
  })
  const handleApply = () => run(async () => {
    await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/apply`, { method: 'POST' })
    showNotice('Заявка отправлена')
  })
  const handleLeave = () => run(async () => {
    await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/leave`, { method: 'POST' })
    showNotice('Вы вышли')
  })
  const handleStart = () => {
    run(async () => {
      await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'live' }) })
      showNotice('Турнир начат')
      if (tournament.gameType === 'poker' && onGoToLobby) {
        onClose()
        onGoToLobby(tournament.id)
      }
    })
  }
  const handleDelete = () => {
    askConfirm('Удалить турнир?', 'Это действие нельзя отменить. Турнир будет удалён полностью.', () => {
      run(async () => {
        await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}`, { method: 'DELETE' })
        showNotice('Турнир удалён')
        onClose()
      })
    }, true)
  }
  const handleApprove = (uid: number) => run(async () => {
    await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/requests/${uid}/approve`, { method: 'POST' })
    showNotice('Заявка одобрена')
  })
  const handleReject = (uid: number) => run(async () => {
    await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/requests/${uid}/reject`, { method: 'POST' })
    showNotice('Заявка отклонена')
  })
  const handleAddAdmin = () => {
    if (!adminQuery.trim()) return
    run(async () => {
      await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/admins`, { method: 'PATCH', body: JSON.stringify({ query: adminQuery.trim(), action: 'add' }) })
      setAdminQuery(''); showNotice('Админ назначен')
    })
  }
  const handleRemoveAdmin = (uid: number) => {
    askConfirm('Снять админа?', 'Пользователь потеряет права управления этим турниром.', () => {
      run(async () => {
        await apiFetch(`/api/tournaments/${encodeURIComponent(tournament.id)}/admins`, { method: 'PATCH', body: JSON.stringify({ query: String(uid), action: 'remove' }) })
        showNotice('Админ снят')
      })
    })
  }

  const canJoin = (tournament.status === 'open' || tournament.status === 'scheduled') && !tournament.joined && tournament.visibility !== 'private'
  const canApply = (tournament.status === 'open' || tournament.status === 'scheduled') && !tournament.joined && tournament.visibility === 'private' && !tournament.myRequestStatus
  const canLeave = (tournament.status !== 'live' && tournament.status !== 'finished') && tournament.joined
  const canStartBtn = tournament.status === 'draft' || tournament.status === 'open' || tournament.status === 'scheduled'

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2>{tournament.title}</h2>
          <button className="close-btn" onClick={onClose}>×</button>
        </div>
        <div className="row-gap wrap" style={{ marginBottom: 10 }}>
          <span className={`badge status-${tournament.status}`}>{STATUS_LABELS[tournament.status]}</span>
          <span className="badge badge-purple">{GAME_LABELS[tournament.gameType]}</span>
          {tournament.visibility === 'private' && <span className="badge badge-lock">По заявке</span>}
        </div>
        {tournament.description && <p className="desc">{tournament.description}</p>}
        <p className="hint">Начало: {formatDate(tournament.startAt)}</p>
        {tournament.endAt && <p className="hint">Конец: {formatDate(tournament.endAt)}</p>}
        <p className="hint">Участников: {tournament.participantsCount ?? 0}</p>

        {(tournament.participantsInfo && tournament.participantsInfo.length > 0) && (
          <div className="participants-box">
            <p style={{ fontWeight: 700, marginBottom: 4 }}>Участники</p>
            <div className="participants-row">
              {tournament.participantsInfo.slice(0, 8).map((p) => (
                <div key={p.id} className="participant-chip">
                  <Avatar photoUrl={p.photoUrl} name={p.firstName} size={22} />
                  <span>{p.firstName}</span>
                </div>
              ))}
              {tournament.participantsInfo.length > 8 && <span className="more-participants">+{tournament.participantsInfo.length - 8}</span>}
            </div>
          </div>
        )}

        <div className="col-gap" style={{ marginTop: 12 }}>
          {canJoin && <button className="green-btn" onClick={handleJoin} disabled={busy}>Вступить</button>}
          {canApply && <button className="primary-btn" onClick={handleApply} disabled={busy}>Подать заявку</button>}
          {tournament.myRequestStatus === 'pending' && <div className="pending-pill big">Заявка на рассмотрении</div>}
          {tournament.joined && <div className="pending-pill big">Вы участник</div>}
          {canLeave && <button className="secondary-btn" onClick={handleLeave} disabled={busy}>Выйти из турнира</button>}
        </div>

        {tournament.canManage && (
          <div className="manage-box">
            <p style={{ fontWeight: 800, marginBottom: 8 }}>Управление</p>
            <div className="col-gap">
              <button
                className="green-btn"
                onClick={handleStart}
                disabled={busy || !canStartBtn}
              >
                {tournament.status === 'live' ? 'Турнир идёт' : tournament.status === 'finished' ? 'Турнир завершён' : 'Начать турнир'}
              </button>
              <button className="small-btn danger" onClick={handleDelete} disabled={busy}>Удалить турнир</button>
            </div>

            {tournament.joinRequestsInfo && tournament.joinRequestsInfo.length > 0 && (
              <div className="requests-box">
                <p style={{ fontWeight: 800, marginBottom: 6 }}>Заявки ({tournament.joinRequestsInfo.length})</p>
                <div className="col-gap">
                  {tournament.joinRequestsInfo.map((r) => (
                    <div key={r.id} className="participant-row">
                      <Avatar photoUrl={r.photoUrl} name={r.firstName} size={26} />
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.firstName}</span>
                      <button className="small-btn approve" onClick={() => handleApprove(r.id)}>✓</button>
                      <button className="small-btn danger" onClick={() => handleReject(r.id)}>✕</button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tournament.isCreator && (
              <div style={{ marginTop: 10 }}>
                <p style={{ fontWeight: 700, marginBottom: 4 }}>Администраторы турнира</p>
                <div className="row-gap" style={{ marginBottom: 6 }}>
                  <input
                    className="input-flex"
                    placeholder="@username или ID"
                    value={adminQuery}
                    onChange={(e) => setAdminQuery(e.target.value)}
                  />
                  <button className="small-btn" onClick={handleAddAdmin} disabled={busy}>+</button>
                </div>
                {(tournament.adminsInfo || []).map((a) => (
                  <div key={a.id} className="participant-row" style={{ marginTop: 4 }}>
                    <Avatar photoUrl={a.photoUrl} name={a.firstName} size={24} />
                    <span style={{ flex: 1 }}>{a.firstName}</span>
                    <button className="small-btn danger" onClick={() => handleRemoveAdmin(a.id)}>Снять</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ===== ЛОББИ ТУРНИРА =====
function LobbyView({
  onBack, onEnterGame, lobbyData, myId, onSeat, onUnseat, onOpenChat, busy,
}: {
  onBack: () => void
  onEnterGame: () => void
  lobbyData: LobbyData | null
  myId?: number
  onSeat: () => void
  onUnseat: () => void
  onOpenChat: () => void
  busy: boolean
}) {
  if (!lobbyData) return <p className="hint">Загрузка...</p>
  const t = lobbyData.tournament
  const isFinished = t.status === 'finished'
  const isPoker = t.gameType === 'poker'
  const mySeated = !!lobbyData.mySeated
  const canSeat = isPoker && !isFinished && t.status !== 'cancelled'

  return (
    <>
      <div className="row-between" style={{ marginBottom: 8 }}>
        <button className="small-btn" onClick={onBack}>← Назад</button>
        <button className="small-btn" onClick={onOpenChat}>Чат стола</button>
      </div>
      <h1>{t.title}</h1>
      <p className="hint" style={{ marginBottom: 10 }}>{GAME_LABELS[t.gameType]} · {STATUS_LABELS[t.status]}</p>

      {isFinished && lobbyData.finalResults && lobbyData.finalResults.length > 0 && (
        <div className="card">
          <h2>Финальные итоги</h2>
          {lobbyData.finalResults.map((r) => {
            const cls = r.place === 1 ? 'first' : r.place === 2 ? 'second' : r.place === 3 ? 'third' : ''
            return (
              <div key={r.id} className={`results-rank-row ${cls}`}>
                <div className={`rank-place ${r.place === 1 ? 'gold' : ''}`}>{r.place}</div>
                <Avatar photoUrl={r.photoUrl} name={r.firstName} size={32} />
                <div className="rank-name">{r.firstName}{r.username ? ` @${r.username}` : ''}</div>
                <div className="rank-stack">{r.stack} 🪙</div>
              </div>
            )
          })}
        </div>
      )}

      {!isFinished && (
        <>
          {canSeat && (
            <div className="card">
              <div className="row-between">
                <div>
                  <div style={{ fontWeight: 800 }}>Стол покера</div>
                  <p className="hint">За столом: {lobbyData.seatedCount} / 8</p>
                </div>
                {mySeated ? <span className="badge status-live">Вы за столом</span> : <span className="badge">Не за столом</span>}
              </div>
              <div className="col-gap" style={{ marginTop: 10 }}>
                {!mySeated && <button className="green-btn" onClick={onSeat} disabled={busy}>Сесть за стол</button>}
                {mySeated && t.status === 'live' && (
                  <button className="primary-btn" onClick={onEnterGame} disabled={busy}>Вернуться за стол</button>
                )}
                {mySeated && t.status !== 'live' && (
                  <p className="hint" style={{ textAlign: 'center' }}>Вы сели за стол. Игра начнётся, когда сядут минимум 2 игрока.</p>
                )}
                {mySeated && <button className="secondary-btn" onClick={onUnseat} disabled={busy}>Встать из-за стола</button>}
              </div>
            </div>
          )}

          <div className="card">
            <h2>Рейтинг игроков</h2>
            {lobbyData.leaderboard.length === 0 && <p className="hint">Пока нет игроков.</p>}
            {lobbyData.leaderboard.map((p, i) => (
              <div key={p.id} className="results-rank-row">
                <div className="rank-place">{i + 1}</div>
                <Avatar photoUrl={p.photoUrl} name={p.firstName} size={32} />
                <div className="rank-name">
                  {p.firstName}{p.id === myId ? ' (вы)' : ''}
                  {p.seated && <span className="badge" style={{ marginLeft: 6, padding: '2px 6px', fontSize: 10 }}>за столом</span>}
                </div>
                <div className="rank-stack">{p.stack} 🪙</div>
              </div>
            ))}
          </div>

          <div className="card">
            <h2>Столы</h2>
            {lobbyData.tables.map((tb) => (
              <div key={tb.id} className="card table-card" style={{ margin: '8px 0' }}>
                <div className="row-between">
                  <div>
                    <div style={{ fontWeight: 800 }}>{tb.name}</div>
                    <p className="hint">Блайнды {tb.smallBlind}/{tb.bigBlind}</p>
                  </div>
                  <span className="badge">{tb.playersCount}/{tb.maxSeats}</span>
                </div>
                {lobbyData.seatedInfo.length > 0 && (
                  <div className="participants-row">
                    {lobbyData.seatedInfo.slice(0, 8).map((p) => (
                      <div key={p.id} className="participant-chip">
                        <Avatar photoUrl={p.photoUrl} name={p.firstName} size={22} />
                        <span>{p.firstName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}

// ===== ОСНОВНОЙ APP =====
function App() {
  const [me, setMe] = useState<MeResponse | null>(null)
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [results, setResults] = useState<Tournament[]>([])
  const [tab, setTab] = useState<'home' | 'tournaments' | 'results' | 'profile' | 'owner'>('home')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [lobbyId, setLobbyId] = useState<string | null>(null)
  const [lobbyData, setLobbyData] = useState<LobbyData | null>(null)
  const [gameId, setGameId] = useState<string | null>(null)
  const [pokerState, setPokerState] = useState<PokerState | null>(null)

  const [chatOpenId, setChatOpenId] = useState<string | null>(null)
  const [lobbyBusy, setLobbyBusy] = useState(false)

  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'wheel' | 'poker'>('wheel')
  const [newDesc, setNewDesc] = useState('')
  const [newStartDate, setNewStartDate] = useState('')
  const [newStartTime, setNewStartTime] = useState('')
  const [newVisibility, setNewVisibility] = useState<'public' | 'private'>('public')

  const [ownerSection, setOwnerSection] = useState<'main' | 'announcements' | 'users' | 'admins' | 'audit'>('main')
  const [annText, setAnnText] = useState('')
  const [ownerUsers, setOwnerUsers] = useState<OwnerUser[]>([])
  const [ownerQuery, setOwnerQuery] = useState('')
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([])
  const [globalAdmins, setGlobalAdmins] = useState<ParticipantInfo[]>([])
  const [globalAdminQuery, setGlobalAdminQuery] = useState('')

  const [resultsModalId, setResultsModalId] = useState<string | null>(null)

  const [confirmState, setConfirmState] = useState<{
    open: boolean; title: string; text: string; onConfirm: () => void; danger?: boolean
  }>({ open: false, title: '', text: '', onConfirm: () => {} })

  const askConfirm = useCallback((title: string, text: string, onConfirm: () => void, danger = false) => {
    setConfirmState({ open: true, title, text, onConfirm, danger })
  }, [])
  const closeConfirm = () => setConfirmState((s) => ({ ...s, open: false }))

  const exitedManuallyRef = useRef(false)

  useEffect(() => {
    try { WebApp.setHeaderColor('#0F1F17'); WebApp.setBackgroundColor('#0F1F17') } catch {}
  }, [])

  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setError(null)
      const meData = await apiFetch<MeResponse>('/api/me')
      setMe(meData)
      if (meData.authenticated && meData.role !== 'banned') {
        const [listData, annData, resData] = await Promise.all([
          apiFetch<{ tournaments: Tournament[] }>('/api/tournaments'),
          apiFetch<{ announcements: Announcement[] }>('/api/announcements'),
          apiFetch<{ results: Tournament[] }>('/api/results').catch(() => ({ results: [] })),
        ])
        setTournaments(listData.tournaments)
        setAnnouncements(annData.announcements)
        setResults(resData.results || [])
      } else { setTournaments([]); setAnnouncements([]); setResults([]) }
    } catch (e: any) {
      if (!silent) setError(e.message || 'Не удалось загрузить данные')
    } finally { if (!silent) setLoading(false) }
  }, [])

  useEffect(() => {
    loadData(false)
    const es = new EventSource('/api/events')
    es.addEventListener('update', () => loadData(true))
    const timer = setInterval(() => loadData(true), 5000)
    return () => { es.close(); clearInterval(timer) }
  }, [loadData])

  useEffect(() => {
    if (!lobbyId) { setLobbyData(null); return }
    let alive = true
    const poll = async () => {
      try {
        const data = await apiFetch<LobbyData>(`/api/tournaments/${encodeURIComponent(lobbyId)}/lobby`)
        if (alive) setLobbyData(data)
      } catch {}
    }
    poll()
    const timer = setInterval(poll, 1500)
    return () => { alive = false; clearInterval(timer) }
  }, [lobbyId])

  useEffect(() => {
    if (!gameId) { setPokerState(null); return }
    const t = tournaments.find((x) => x.id === gameId)
    if (!t || t.gameType !== 'poker') { setPokerState(null); return }
    let alive = true
    const poll = async () => {
      try {
        const data = await apiFetch<{ gameState: PokerState | null }>(`/api/tournaments/${encodeURIComponent(gameId)}/poker/state`)
        if (alive) setPokerState(data.gameState)
      } catch {}
    }
    poll()
    const timer = setInterval(poll, 800)
    return () => { alive = false; clearInterval(timer) }
  }, [gameId, tournaments])

  useEffect(() => {
    if (!lobbyId || !lobbyData) return
    if (exitedManuallyRef.current) return
    if (lobbyData.mySeated && lobbyData.tournament.status === 'live' && lobbyData.tournament.gameType === 'poker') {
      setGameId(lobbyId)
    }
  }, [lobbyId, lobbyData])

  useEffect(() => {
    if (!gameId) return
    const t = tournaments.find((x) => x.id === gameId)
    if (t && t.status === 'finished') {
      const timer = setTimeout(() => {
        setGameId(null)
        setPokerState(null)
        setLobbyId(gameId)
        exitedManuallyRef.current = true
      }, 3000)
      return () => clearTimeout(timer)
    }
  }, [gameId, tournaments])

  const showTempNotice = (text: string) => { setNotice(text); setTimeout(() => setNotice(null), 2500) }

  const selectedTournament = useMemo(() => tournaments.find((t) => t.id === selectedId) || null, [tournaments, selectedId])
  const gameTournament = useMemo(() => tournaments.find((t) => t.id === gameId) || null, [tournaments, gameId])

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) { setError('Введите название'); return }
    let startAtIso: string | undefined = undefined
    const dateStr = newStartDate.trim()
    const timeStr = newStartTime.trim()
    if (dateStr || timeStr) {
      const d = parseDateInput(dateStr)
      const t = parseTimeInput(timeStr)
      if (dateStr && !d) { setError('Неверный формат даты. Используйте ДД.ММ.ГГГГ'); return }
      if (timeStr && !t) { setError('Неверный формат времени. Используйте ЧЧ:ММ'); return }
      const now = new Date()
      const dd = d ? d.d : now.getDate()
      const mm = d ? d.m : now.getMonth() + 1
      const yy = d ? d.y : now.getFullYear()
      const hh = t ? t.h : 0
      const mi = t ? t.mi : 0
      const dt = new Date(yy, mm - 1, dd, hh, mi, 0, 0)
      if (isNaN(dt.getTime())) { setError('Некорректная дата/время'); return }
      startAtIso = dt.toISOString()
    }
    try {
      setError(null)
      const res = await apiFetch<{ tournament: Tournament }>('/api/tournaments', {
        method: 'POST',
        body: JSON.stringify({ title: newTitle.trim(), gameType: newType, description: newDesc.trim(), visibility: newVisibility, startAt: startAtIso }),
      })
      setNewTitle(''); setNewDesc(''); setNewStartDate(''); setNewStartTime(''); setNewVisibility('public'); setShowCreate(false)
      showTempNotice('Турнир создан'); setTab('tournaments'); await loadData(true)
      if (res?.tournament?.id) setSelectedId(res.tournament.id)
    } catch (e: any) { setError(e.message) }
  }

  const handlePokerAction = async (action: string, amount?: number) => {
    if (!gameId) return
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/poker/action`, { method: 'POST', body: JSON.stringify({ action, amount }) })
    } catch (e: any) { setError(e.message) }
  }
  const handleReveal = async (show: boolean) => {
    if (!gameId) return
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/poker/reveal`, { method: 'POST', body: JSON.stringify({ show }) })
      setPokerState((prev) => prev ? { ...prev, myRevealVote: show } : prev)
    } catch (e: any) { setError(e.message) }
  }
  const handleKick = async (userId: number) => {
    if (!gameId) return
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/kick`, { method: 'POST', body: JSON.stringify({ userId }) }); showTempNotice('Игрок кикнут'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleBan = async (userId: number) => {
    try { setError(null); await apiFetch(`/api/owner/users/${userId}/ban`, { method: 'POST', body: JSON.stringify({ banned: true }) }); showTempNotice('Забанен'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleMute = async (userId: number) => {
    try { setError(null); await apiFetch(`/api/owner/users/${userId}/mute`, { method: 'POST', body: JSON.stringify({ muted: true }) }); showTempNotice('Замучен'); await loadData(true) } catch (e: any) { setError(e.message) }
  }

  const handleSeat = async () => {
    if (!lobbyId || lobbyBusy) return
    setLobbyBusy(true); setError(null)
    try {
      const res = await apiFetch<{ tournament: Tournament }>(`/api/tournaments/${encodeURIComponent(lobbyId)}/seat`, { method: 'POST' })
      exitedManuallyRef.current = false
      showTempNotice('Вы сели за стол')
      await loadData(true)
      if (res.tournament.status === 'live') {
        setGameId(lobbyId)
      }
    } catch (e: any) { setError(e.message) } finally { setLobbyBusy(false) }
  }
  const handleUnseat = async () => {
    if (!lobbyId || lobbyBusy) return
    setLobbyBusy(true); setError(null)
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(lobbyId)}/unseat`, { method: 'POST' })
      showTempNotice('Вы встали из-за стола')
      await loadData(true)
    } catch (e: any) { setError(e.message) } finally { setLobbyBusy(false) }
  }

  const loadOwnerUsers = async (q = '') => {
    try { const data = await apiFetch<{ users: OwnerUser[] }>(`/api/owner/users?q=${encodeURIComponent(q)}`); setOwnerUsers(data.users) } catch (e: any) { setError(e.message) }
  }
  const loadGlobalAdmins = async () => {
    try { const data = await apiFetch<{ admins: ParticipantInfo[] }>('/api/owner/admins'); setGlobalAdmins(data.admins) } catch (e: any) { setError(e.message) }
  }
  const handleAddGlobalAdmin = async () => {
    if (!globalAdminQuery.trim()) return
    try {
      setError(null)
      await apiFetch('/api/owner/admins', { method: 'POST', body: JSON.stringify({ query: globalAdminQuery.trim() }) })
      setGlobalAdminQuery('')
      showTempNotice('Админ назначен')
      await loadGlobalAdmins()
    } catch (e: any) { setError(e.message) }
  }
  const handleRemoveGlobalAdmin = (id: number) => {
    askConfirm('Снять глобального админа?', 'Пользователь потеряет возможность создавать турниры.', () => {
      apiFetch(`/api/owner/admins/${id}`, { method: 'DELETE' })
        .then(() => { showTempNotice('Снят'); loadGlobalAdmins() })
        .catch((e: any) => setError(e.message))
    })
  }
  const handleBanFromOwner = (uid: number, banned: boolean) => {
    if (banned) {
      askConfirm('Забанить игрока?', 'Игрок потеряет доступ к платформе.', () => {
        apiFetch(`/api/owner/users/${uid}/ban`, { method: 'POST', body: JSON.stringify({ banned: true }) })
          .then(() => { showTempNotice('Забанен'); loadOwnerUsers(ownerQuery); loadData(true) })
          .catch((e: any) => setError(e.message))
      }, true)
    } else {
      apiFetch(`/api/owner/users/${uid}/ban`, { method: 'POST', body: JSON.stringify({ banned: false }) })
        .then(() => { showTempNotice('Разбанен'); loadOwnerUsers(ownerQuery); loadData(true) })
        .catch((e: any) => setError(e.message))
    }
  }
  const handleMuteFromOwner = (uid: number) => {
    apiFetch(`/api/owner/users/${uid}/mute`, { method: 'POST', body: JSON.stringify({ muted: true }) })
      .then(() => { showTempNotice('Замучен'); loadOwnerUsers(ownerQuery) })
      .catch((e: any) => setError(e.message))
  }
  const loadAudit = async () => {
    try { const data = await apiFetch<{ auditLog: AuditEntry[] }>('/api/owner/audit'); setAuditLog(data.auditLog) } catch (e: any) { setError(e.message) }
  }
  const handleCreateAnnouncement = async (e: FormEvent) => {
    e.preventDefault(); if (!annText.trim()) return
    try { setError(null); await apiFetch('/api/announcements', { method: 'POST', body: JSON.stringify({ text: annText.trim() }) }); setAnnText(''); showTempNotice('Опубликовано'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleDeleteAnnouncement = (id: string) => {
    askConfirm('Удалить объявление?', 'Объявление исчезнет у всех пользователей.', () => {
      apiFetch(`/api/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' })
        .then(() => { showTempNotice('Удалено'); loadData(true) })
        .catch((e: any) => setError(e.message))
    }, true)
  }

  // ===== ПОЛНОЭКРАННЫЙ ПОКЕР =====
  if (gameId && gameTournament && gameTournament.gameType === 'poker') {
    return (
      <>
        <PokerFullscreen
          tournament={gameTournament}
          pokerState={pokerState}
          myId={me?.user?.id}
          canModerate={!!me?.isOwner || !!gameTournament.canManage}
          onExit={() => { exitedManuallyRef.current = true; setGameId(null); setPokerState(null); setLobbyId(gameId) }}
          onAction={handlePokerAction}
          onReveal={handleReveal}
          onKick={handleKick}
          onBan={handleBan}
          onMute={handleMute}
          onError={(msg) => { setError(msg); setTimeout(() => setError(null), 3000) }}
          onOpenChat={() => setChatOpenId(gameId)}
        />
        {chatOpenId && <ChatModal tournamentId={chatOpenId} myId={me?.user?.id} onClose={() => setChatOpenId(null)} />}
        {notice && <div className="toast">{notice}</div>}
        {error && <div className="error-box"><span>{error}</span><button onClick={() => setError(null)}>×</button></div>}
        <ConfirmModal
          open={confirmState.open} title={confirmState.title} text={confirmState.text}
          danger={confirmState.danger}
          onCancel={closeConfirm}
          onConfirm={() => { const cb = confirmState.onConfirm; closeConfirm(); cb() }}
        />
      </>
    )
  }

  // ===== ЛОББИ =====
  if (lobbyId && !gameId) {
    return (
      <div className="app">
        <LobbyView
          onBack={() => { setLobbyId(null); setLobbyData(null) }}
          onEnterGame={() => { exitedManuallyRef.current = false; setGameId(lobbyId) }}
          lobbyData={lobbyData}
          myId={me?.user?.id}
          onSeat={handleSeat}
          onUnseat={handleUnseat}
          onOpenChat={() => setChatOpenId(lobbyId)}
          busy={lobbyBusy}
        />
        {chatOpenId && <ChatModal tournamentId={chatOpenId} myId={me?.user?.id} onClose={() => setChatOpenId(null)} />}
        {notice && <div className="toast">{notice}</div>}
        {error && <div className="error-box"><span>{error}</span><button onClick={() => setError(null)}>×</button></div>}
        <ConfirmModal
          open={confirmState.open} title={confirmState.title} text={confirmState.text}
          danger={confirmState.danger}
          onCancel={closeConfirm}
          onConfirm={() => { const cb = confirmState.onConfirm; closeConfirm(); cb() }}
        />
      </div>
    )
  }

  if (loading) return <div className="app"><div className="card"><p className="hint">Загрузка...</p></div></div>

  if (!me?.authenticated) {
    return (
      <div className="app">
        <div className="card">
          <h1>Привет!</h1>
          <p className="desc">Открой приложение через Telegram-бота, чтобы войти.</p>
        </div>
      </div>
    )
  }
  if (me.role === 'banned') {
    return (
      <div className="app">
        <div className="card">
          <h1>Доступ ограничен</h1>
          <p className="desc">Владелец ограничил доступ к платформе.</p>
        </div>
      </div>
    )
  }

  const isOwner = !!me.isOwner
  const canCreateTournaments = isOwner || !!me.isGlobalAdmin
  const activeTournaments = tournaments.filter((t) => t.status !== 'finished' && t.status !== 'cancelled')

  return (
    <div className="app">
      {tab === 'home' && (
        <>
          <div className="hero-card">
            <h1>Привет, {me.user?.firstName || 'друг'}! 👋</h1>
            <p className="desc">Добро пожаловать на платформу турниров.</p>
            {isOwner && <span className="role-pill">Владелец</span>}
            {me.role === 'admin' && !isOwner && <span className="role-pill">Администратор</span>}
          </div>

          {announcements.length > 0 && (
            <div className="card ann-card">
              <div className="ann-title">Объявления</div>
              {announcements.slice(0, 5).map((a) => (
                <div key={a.id} className="ann-item">
                  <p style={{ margin: 0, fontSize: 13 }}>{a.text}</p>
                  <p className="hint" style={{ margin: '2px 0 0 0', fontSize: 11 }}>{formatDate(a.createdAt)}</p>
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <h2>Активные турниры</h2>
            {activeTournaments.length === 0 && <p className="hint">Пока нет активных турниров.</p>}
            {activeTournaments.slice(0, 3).map((t) => (
              <div key={t.id} className="card tournament-card" style={{ margin: '8px 0' }}>
                <div className="row-between">
                  <div style={{ minWidth: 0 }}>
                    <div className="tournament-title">{t.title}</div>
                    <p className="hint">{GAME_LABELS[t.gameType]} · {formatDate(t.startAt)}</p>
                  </div>
                  <span className={`badge status-${t.status}`}>{STATUS_LABELS[t.status]}</span>
                </div>
                <button className="primary-btn small" style={{ marginTop: 6 }} onClick={() => setSelectedId(t.id)}>Подробнее</button>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'tournaments' && (
        <>
          <div className="row-between" style={{ marginBottom: 8 }}>
            <h1 style={{ marginBottom: 0 }}>Турниры</h1>
            {canCreateTournaments && <button className="primary-btn small" onClick={() => setShowCreate(true)}>+ Создать</button>}
          </div>
          {tournaments.length === 0 && <div className="card"><p className="hint">Пока нет турниров.</p></div>}
          {tournaments.map((t) => (
            <div key={t.id} className="card tournament-card">
              <div className="row-between">
                <div style={{ minWidth: 0 }}>
                  <div className="tournament-title">{t.title}</div>
                  <p className="hint" style={{ marginTop: 2 }}>{GAME_LABELS[t.gameType]} · {formatDate(t.startAt)}</p>
                </div>
                <span className={`badge status-${t.status}`}>{STATUS_LABELS[t.status]}</span>
              </div>
              {t.description && <p className="desc">{t.description}</p>}
              <div className="row-gap wrap" style={{ marginTop: 8 }}>
                <span className="badge">{t.participantsCount ?? 0} участников</span>
                {t.visibility === 'private' && <span className="badge badge-lock">По заявке</span>}
                {t.joined && <span className="badge">Вы участник</span>}
              </div>
              <div className="row-gap" style={{ marginTop: 10 }}>
                <button className="primary-btn small small-flex" onClick={() => setSelectedId(t.id)}>Подробнее</button>
                {t.joined && t.status !== 'cancelled' && t.gameType === 'poker' && (
                  <button className="green-btn small small-flex" style={{ width: 'auto' }} onClick={() => setLobbyId(t.id)}>В лобби</button>
                )}
              </div>
            </div>
          ))}
        </>
      )}

      {tab === 'results' && <ResultsTab results={results} onOpen={(id) => setResultsModalId(id)} />}

      {tab === 'profile' && (
        <>
          <h1>Профиль</h1>
          <div className="card">
            <div className="profile-header">
              <Avatar photoUrl={me.user?.photoUrl} name={me.user?.firstName || '?'} size={48} />
              <div>
                <p style={{ fontWeight: 800, marginBottom: 2 }}>{me.user?.firstName} {me.user?.lastName}</p>
                {me.user?.username && <p className="hint">@{me.user.username}</p>}
                <p className="hint">ID: {me.user?.id}</p>
              </div>
            </div>
            <div className="row-gap wrap">
              {isOwner && <span className="badge status-live">Владелец</span>}
              {me.role === 'admin' && <span className="badge badge-purple">Админ</span>}
              {me.role === 'participant' && <span className="badge">Участник</span>}
            </div>
          </div>
        </>
      )}

      {tab === 'owner' && isOwner && (
        <>
          <h1>Панель владельца</h1>
          <div className="owner-tabs">
            <button className={ownerSection === 'main' ? 'active' : ''} onClick={() => setOwnerSection('main')}>Главная</button>
            <button className={ownerSection === 'announcements' ? 'active' : ''} onClick={() => setOwnerSection('announcements')}>Объявл.</button>
            <button className={ownerSection === 'users' ? 'active' : ''} onClick={() => { setOwnerSection('users'); loadOwnerUsers(ownerQuery) }}>Юзеры</button>
            <button className={ownerSection === 'admins' ? 'active' : ''} onClick={() => { setOwnerSection('admins'); loadGlobalAdmins() }}>Админы</button>
            <button className={ownerSection === 'audit' ? 'active' : ''} onClick={() => { setOwnerSection('audit'); loadAudit() }}>Аудит</button>
          </div>
          {ownerSection === 'main' && (
            <div className="card">
              <h2>Статистика</h2>
              <p>Турниров: {tournaments.length}</p>
              <p className="hint">Используй вкладки выше для управления.</p>
            </div>
          )}
          {ownerSection === 'announcements' && (
            <div className="card">
              <h2>Объявления</h2>
              <form className="form" onSubmit={handleCreateAnnouncement}>
                <label>
                  Текст объявления
                  <textarea rows={3} value={annText} onChange={(e) => setAnnText(e.target.value)} />
                </label>
                <button type="submit" className="primary-btn">Опубликовать</button>
              </form>
              <div style={{ marginTop: 12 }}>
                {announcements.map((a) => (
                  <div key={a.id} className="ann-item">
                    <p style={{ margin: 0 }}>{a.text}</p>
                    <p className="hint" style={{ margin: '2px 0 6px 0', fontSize: 11 }}>{formatDate(a.createdAt)}</p>
                    <button className="small-btn danger" onClick={() => handleDeleteAnnouncement(a.id)}>Удалить</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {ownerSection === 'users' && (
            <div className="card">
              <h2>Пользователи</h2>
              <div className="row-gap" style={{ marginBottom: 8 }}>
                <input className="input-flex" placeholder="Поиск: @username или ID" value={ownerQuery} onChange={(e) => setOwnerQuery(e.target.value)} />
                <button className="small-btn" onClick={() => loadOwnerUsers(ownerQuery)}>Найти</button>
              </div>
              {ownerUsers.map((u) => (
                <div key={u.id} className="participant-row user-row" style={{ marginBottom: 6 }}>
                  <Avatar photoUrl={u.photoUrl} name={u.firstName} size={28} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ margin: 0, fontWeight: 700, fontSize: 13 }}>{u.firstName}</p>
                    <p className="hint" style={{ margin: 0, fontSize: 11 }}>{u.username ? '@' + u.username : 'ID ' + u.id}</p>
                  </div>
                  <button
                    className={`small-btn ${u.banned ? 'approve' : 'danger'}`}
                    onClick={() => handleBanFromOwner(u.id, !u.banned)}
                  >{u.banned ? 'Разбан' : 'Бан'}</button>
                  <button className="small-btn" onClick={() => handleMuteFromOwner(u.id)}>Мут</button>
                </div>
              ))}
            </div>
          )}
          {ownerSection === 'admins' && (
            <div className="card">
              <h2>Глобальные админы</h2>
              <p className="hint" style={{ marginBottom: 8 }}>Могут создавать турниры</p>
              <div className="row-gap" style={{ marginBottom: 8 }}>
                <input
                  className="input-flex"
                  placeholder="@username или ID"
                  value={globalAdminQuery}
                  onChange={(e) => setGlobalAdminQuery(e.target.value)}
                />
                <button className="small-btn" onClick={handleAddGlobalAdmin}>+</button>
              </div>
              {globalAdmins.length === 0 && <p className="hint">Пока нет глобальных админов.</p>}
              {globalAdmins.map((a) => (
                <div key={a.id} className="participant-row" style={{ marginBottom: 6 }}>
                  <Avatar photoUrl={a.photoUrl} name={a.firstName} size={28} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ margin: 0, fontWeight: 700, fontSize: 13 }}>{a.firstName}</p>
                    <p className="hint" style={{ margin: 0, fontSize: 11 }}>{a.username ? '@' + a.username : 'ID ' + a.id}</p>
                  </div>
                  <button className="small-btn danger" onClick={() => handleRemoveGlobalAdmin(a.id)}>Снять</button>
                </div>
              ))}
            </div>
          )}
          {ownerSection === 'audit' && (
            <div className="card">
              <h2>Аудит</h2>
              {auditLog.length === 0 && <p className="hint">Пусто.</p>}
              {auditLog.map((a) => (
                <div key={a.id} className="ann-item audit-row">
                  <p style={{ margin: 0, fontWeight: 700, fontSize: 13 }}>{ACTION_LABELS[a.action] || a.action}</p>
                  <p className="hint" style={{ margin: '2px 0 0 0', fontSize: 11 }}>{formatDate(a.createdAt)} · actor {a.actorId}</p>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="bottom-nav">
        <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}>Главная</button>
        <button className={tab === 'tournaments' ? 'active' : ''} onClick={() => setTab('tournaments')}>Турниры</button>
        <button className={tab === 'results' ? 'active' : ''} onClick={() => setTab('results')}>Итоги</button>
        <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>Профиль</button>
        {isOwner && <button className={tab === 'owner' ? 'active' : ''} onClick={() => setTab('owner')}>Панель</button>}
      </div>

      {selectedTournament && (
        <TournamentDetailModal
          tournament={selectedTournament}
          onClose={() => setSelectedId(null)}
          onRefresh={() => loadData(true)}
          askConfirm={askConfirm}
          showNotice={showTempNotice}
          setError={setError}
          onGoToLobby={(id) => { setSelectedId(null); setLobbyId(id) }}
        />
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2>Новый турнир</h2>
              <button className="close-btn" onClick={() => setShowCreate(false)}>×</button>
            </div>
            <form className="form" onSubmit={handleCreate}>
              <label>
                Название
                <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Например: Покер вечер" />
              </label>
              <label>
                Игра
                <select value={newType} onChange={(e) => setNewType(e.target.value as 'wheel' | 'poker')}>
                  <option value="wheel">Колесо</option>
                  <option value="poker">Покер</option>
                </select>
              </label>
              <label>
                Описание
                <textarea rows={2} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
              </label>
              <div className="form-row-2">
                <label>
                  Дата (ДД.ММ.ГГГГ)
                  <input
                    value={newStartDate}
                    onChange={(e) => setNewStartDate(formatDateInput(e.target.value))}
                    placeholder="01.01.2025"
                    inputMode="numeric"
                  />
                </label>
                <label>
                  Время (ЧЧ:ММ)
                  <input
                    value={newStartTime}
                    onChange={(e) => setNewStartTime(formatTimeInput(e.target.value))}
                    placeholder="18:00"
                    inputMode="numeric"
                  />
                </label>
              </div>
              <label>
                Доступ
                <select value={newVisibility} onChange={(e) => setNewVisibility(e.target.value as 'public' | 'private')}>
                  <option value="public">Открытый</option>
                  <option value="private">По заявке</option>
                </select>
              </label>
              <button type="submit" className="primary-btn">Создать</button>
            </form>
          </div>
        </div>
      )}

      {resultsModalId && <ResultsModal tournamentId={resultsModalId} onClose={() => setResultsModalId(null)} />}

      {notice && <div className="toast">{notice}</div>}
      {error && <div className="error-box"><span>{error}</span><button onClick={() => setError(null)}>×</button></div>}

      <ConfirmModal
        open={confirmState.open}
        title={confirmState.title}
        text={confirmState.text}
        danger={confirmState.danger}
        onCancel={closeConfirm}
        onConfirm={() => { const cb = confirmState.onConfirm; closeConfirm(); cb() }}
      />
    </div>
  )
}

export default App
