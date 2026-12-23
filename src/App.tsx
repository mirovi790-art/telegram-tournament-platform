import { useCallback, useEffect, useMemo, useState } from 'react'
import WebApp from '@twa-dev/sdk'

type Role = 'owner' | 'admin' | 'participant' | 'banned' | 'guest'

interface TgUser { id: number; firstName?: string; lastName?: string; username?: string; photoUrl?: string }
interface MeResponse { authenticated: boolean; role: Role; isOwner: boolean; ownerId: number; user: TgUser | null }
interface ParticipantInfo { id: number; firstName: string; username: string; photoUrl?: string }
interface JoinRequestInfo extends ParticipantInfo { createdAt: string }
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
  joined?: boolean; canManage?: boolean; isCreator?: boolean
}
interface Announcement { id: string; text: string; createdAt: string }
interface OwnerUser { id: number; firstName: string; lastName: string; username: string; photoUrl?: string; banned: boolean; muted?: boolean; isOwner: boolean }
interface AuditEntry { id: string; actorId: number; action: string; details: Record<string, any>; createdAt: string }

interface LobbyLeaderboardEntry extends ParticipantInfo { stack: number; status: 'active' | 'folded' | 'eliminated' }
interface LobbyTable { id: string; name: string; status: string; playersCount: number; maxSeats: number; smallBlind: number; bigBlind: number }
interface LobbyData {
  tournament: Tournament; tables: LobbyTable[]; leaderboard: LobbyLeaderboardEntry[]
  pokerConfig: { startingStack: number; smallBlind: number; bigBlind: number }
  activeHand: { handNumber: number; phase: string; pot: number; currentPlayerId: number | null } | null
  remainingWithChips: number
}

interface LastAction { type: 'check' | 'call' | 'raise' | 'fold'; amount?: number }
interface PokerPlayer extends ParticipantInfo {
  stack: number; bet: number; folded: boolean; cards: string[] | null
  isCurrent: boolean; isDealer: boolean; isSB: boolean; isBB: boolean
  lastAction?: LastAction | null
}
interface PokerState {
  phase: string; communityCards: string[]; pot: number; currentBet: number
  currentPlayerId: number | null; turnStartedAt: number; turnLimitMs: number
  smallBlind: number; bigBlind: number; winners: number[]; winAmounts: Record<string, number>
  handNames: Record<string, string>; handNumber: number; finishedAt: number | null
  myCards: string[]; myTurn: boolean; myFolded: boolean; players: PokerPlayer[]
}

const APP_VERSION = 'v5'

const STATUS_LABELS: Record<Tournament['status'], string> = {
  draft: 'Черновик', scheduled: 'Запланирован', open: 'Открыт', live: 'Идёт', finished: 'Завершён', cancelled: 'Отменён',
}
const GAME_LABELS: Record<Tournament['gameType'], string> = { wheel: 'Колесо', poker: 'Покер' }
const ACTION_LABELS: Record<string, string> = {
  'tournament.create': 'Создан турнир', 'tournament.status': 'Изменён статус', 'tournament.join': 'Вступление',
  'tournament.leave': 'Выход', 'tournament.delete': 'Удалён турнир', 'tournament.admin.add': 'Назначен админ',
  'tournament.admin.remove': 'Снят админ', 'user.ban': 'Бан', 'user.unban': 'Разбан',
  'user.mute': 'Мут', 'user.unmute': 'Размут',
  'announcement.create': 'Объявление создано', 'announcement.delete': 'Объявление удалено', 'poker.start': 'Старт покера',
  'tournament.apply': 'Подана заявка', 'tournament.request.approve': 'Заявка одобрена', 'tournament.request.reject': 'Заявка отклонена',
  'tournament.kick': 'Кик из турнира',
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

// ===== АВАТАР С ТАЙМЕРОМ (conic-gradient) + ПОБЕДИТЕЛЬСКИМ СВЕЧЕНИЕМ =====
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

  const wrapperStyle: React.CSSProperties = {
    borderRadius: '50%', flexShrink: 0,
    transition: 'filter 0.35s ease, opacity 0.35s ease, transform 0.35s ease',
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
      <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: ringBackground, boxShadow: ringShadow, transition: 'box-shadow 0.3s ease' }} />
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
  if (!action || action.type === 'fold') return null
  let label = ''; let cls = 'action-badge'
  if (action.type === 'check') { label = 'Чек'; cls += ' is-check' }
  else if (action.type === 'call') { label = `Колл ${action.amount}`; cls += ' is-call' }
  else if (action.type === 'raise') { label = `Рейз ${action.amount}`; cls += ' is-raise' }
  return <div className={cls}>{label}</div>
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

// ===== ПОЛНОЭКРАННЫЙ ПОКЕР =====
function PokerFullscreen({
  tournament, pokerState, myId, tick, canModerate, onExit, onAction, onKick, onBan, onMute, onError,
}: {
  tournament: Tournament; pokerState: PokerState | null; myId?: number; tick: number;
  canModerate: boolean;
  onExit: () => void;
  onAction: (action: string, amount?: number) => void;
  onKick: (userId: number) => Promise<void>;
  onBan: (userId: number) => Promise<void>;
  onMute: (userId: number) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const players = pokerState?.players || []
  const myPlayer = players.find((p) => p.id === myId) || null
  const opponents = myPlayer ? players.filter((p) => p.id !== myId) : players
  const myToCall = pokerState && myPlayer ? Math.max(0, pokerState.currentBet - myPlayer.bet) : 0
  const isFinished = pokerState?.phase === 'finished'
  const winAmounts = pokerState?.winAmounts || {}

  const [raiseModal, setRaiseModal] = useState<{ open: boolean; min: number; max: number; value: string }>({ open: false, min: 0, max: 0, value: '' })
  const [menuPlayer, setMenuPlayer] = useState<PokerPlayer | null>(null)

  const openRaise = () => {
    if (!pokerState || !myPlayer) return
    const minRaise = pokerState.currentBet + pokerState.bigBlind
    const maxRaise = myPlayer.stack + myPlayer.bet
    if (maxRaise < minRaise) { onError(`Недостаточно фишек. Минимум: ${minRaise}, у вас: ${maxRaise}`); return }
    setRaiseModal({ open: true, min: minRaise, max: maxRaise, value: String(minRaise) })
  }
  const confirmRaise = () => {
    const amount = Number(raiseModal.value)
    if (!Number.isFinite(amount)) { onError('Введите число'); return }
    if (amount < raiseModal.min) { onError(`Минимум: ${raiseModal.min}`); return }
    if (amount > raiseModal.max) { onError(`Максимум: ${raiseModal.max}`); return }
    setRaiseModal({ open: false, min: 0, max: 0, value: '' })
    onAction('raise', Math.round(amount))
  }

  const activeNonFolded = players.filter((p) => !p.folded)
  const hasShowdown = Object.keys(pokerState?.handNames || {}).length > 0 && isFinished

  return (
    <div className="poker-fullscreen">
      <div className="poker-topbar">
        <button className="poker-exit-btn" onClick={onExit}>← В лобби</button>
        <div className="title">{tournament.title}</div>
        {pokerState && <div className="meta">#{pokerState.handNumber} · {pokerState.phase}</div>}
      </div>

      <div className="poker-table-area">
        <div className="table-felt" />
        <div className="table-board">
          <div className="board-cards">
            {Array.from({ length: 5 }).map((_, i) => {
              const c = pokerState?.communityCards[i]
              return <CardFlip key={`board-${i}-${c || 'hidden'}`} card={c} revealed={!!c} width={50} height={72} board delay={i * 120} />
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
              <div className="opponent-stack">
                {p.stack} 🪙{p.bet > 0 && !p.folded ? ` · ${p.bet}` : ''}
              </div>
              {isWinner && (
                <div className="win-badge">+{winAmounts[String(p.id)]} 🪙</div>
              )}
            </div>
          )
        })}

        {hasShowdown && (
          <div className="showdown-overlay">
            <div className="showdown-panel">
              <div className="showdown-title">🃏 Вскрытие</div>
              {activeNonFolded.map((p) => {
                const win = winAmounts[String(p.id)] || 0
                return (
                  <div key={p.id} className={`showdown-row ${win > 0 ? 'is-winner' : ''}`}>
                    <Avatar photoUrl={p.photoUrl} name={p.firstName} size={34} winner={win > 0} />
                    <div className="showdown-info">
                      <div className="showdown-name">{p.firstName}</div>
                      <div className="showdown-hand">{pokerState?.handNames?.[String(p.id)] || ''}</div>
                    </div>
                    <div className="showdown-cards">
                      {p.cards?.map((c, i) => <CardFlip key={i} card={c} revealed={true} width={34} height={48} small delay={i * 180} />)}
                    </div>
                    {win > 0 && <div className="showdown-win">+{win}</div>}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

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
                <p className="hint">Стек: {myPlayer.stack} 🪙 {myPlayer.bet > 0 ? `· Ставка: ${myPlayer.bet}` : ''}</p>
                {myPlayer.lastAction && myPlayer.lastAction.type !== 'fold' && (
                  <div style={{ marginTop: 4 }}><ActionBadge action={myPlayer.lastAction} /></div>
                )}
              </div>
            </>
          ) : <p className="hint">Вы наблюдаете за столом</p>}
          {myPlayer && (
            <div className="my-cards">
              {pokerState?.myCards?.length && !pokerState?.myFolded
                ? pokerState.myCards.map((c, i) => <CardFlip key={`my-${i}-${c}`} card={c} revealed={true} width={56} height={80} delay={i * 100} />)
                : (<><CardFlip key="my-h0" revealed={false} width={56} height={80} /><CardFlip key="my-h1" revealed={false} width={56} height={80} /></>)}
            </div>
          )}
        </div>

        {isFinished && pokerState?.winners?.length ? (
          <div className="winner-banner">
            🏆 {pokerState.winners.map((id) => {
              const pl = players.find((x) => x.id === id)
              const amt = winAmounts[String(id)] || 0
              const h = pokerState.handNames?.[String(id)]
              return pl?.firstName ? `${pl.firstName}${h ? ' (' + h + ')' : ''} +${amt}` : 'Игрок'
            }).join(', ')}
          </div>
        ) : null}

        {pokerState && !isFinished && myPlayer && (
          pokerState.myFolded ? (
            <div className="my-status">Вы сбросили карты. Ждём следующую раздачу...</div>
          ) : pokerState.myTurn ? (
            <div className="action-bar">
              <button className="fold-btn" onClick={() => onAction('fold')}>Фолд</button>
              {myToCall === 0 ? (
                <button className="call-btn" onClick={() => onAction('check')}>Чек</button>
              ) : (
                <button className="call-btn" onClick={() => onAction('call')}>Колл {myToCall}</button>
              )}
              <button className="raise-btn" onClick={openRaise}>Рейз</button>
            </div>
          ) : (
            <div className="my-status">Ожидание хода соперника...</div>
          )
        )}

        {pokerState && isFinished && <div className="my-status">Следующая раздача начнётся автоматически...</div>}
        {!pokerState && <div className="my-status">Ожидание старта раздачи...</div>}
      </div>

      {/* RAISE MODAL */}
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
              style={{ width: '100%', padding: '12px 14px', borderRadius: 14, border: '2px solid #B8D9C6', background: '#E3F2E9', fontSize: 16, fontWeight: 800, outline: 'none', marginBottom: 10 }}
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

      {/* PLAYER MENU (для владельца/админа) */}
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

function App() {
  const [me, setMe] = useState<MeResponse | null>(null)
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [tab, setTab] = useState<'home' | 'tournaments' | 'profile' | 'owner'>('home')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [lobbyId, setLobbyId] = useState<string | null>(null)
  const [lobbyData, setLobbyData] = useState<LobbyData | null>(null)
  const [gameId, setGameId] = useState<string | null>(null)
  const [pokerState, setPokerState] = useState<PokerState | null>(null)
  const [tick, setTick] = useState(Date.now())

  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'wheel' | 'poker'>('wheel')
  const [newDesc, setNewDesc] = useState('')
  const [newStartDate, setNewStartDate] = useState('')
  const [newStartTime, setNewStartTime] = useState('')
  const [newVisibility, setNewVisibility] = useState<'public' | 'private'>('public')

  const [ownerSection, setOwnerSection] = useState<'main' | 'announcements' | 'users' | 'audit'>('main')
  const [annText, setAnnText] = useState('')
  const [ownerUsers, setOwnerUsers] = useState<OwnerUser[]>([])
  const [ownerQuery, setOwnerQuery] = useState('')
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([])
  const [adminQuery, setAdminQuery] = useState('')

  useEffect(() => {
    try { WebApp.setHeaderColor('#1B2E24'); WebApp.setBackgroundColor('#1B2E24') } catch {}
  }, [])

  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setError(null)
      const meData = await apiFetch<MeResponse>('/api/me')
      setMe(meData)
      if (meData.authenticated && meData.role !== 'banned') {
        const [listData, annData] = await Promise.all([
          apiFetch<{ tournaments: Tournament[] }>('/api/tournaments'),
          apiFetch<{ announcements: Announcement[] }>('/api/announcements'),
        ])
        setTournaments(listData.tournaments)
        setAnnouncements(annData.announcements)
      } else { setTournaments([]); setAnnouncements([]) }
    } catch (e: any) {
      if (!silent) setError(e.message || 'Не удалось загрузить данные')
    } finally { if (!silent) setLoading(false) }
  }, [])

  useEffect(() => {
    loadData(false)
    const es = new EventSource('/api/events')
    es.addEventListener('update', () => loadData(true))
    const timer = setInterval(() => loadData(true), 2000)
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
    const timer = setInterval(poll, 1000)
    return () => { alive = false; clearInterval(timer) }
  }, [gameId, tournaments])

  useEffect(() => {
    if (!pokerState || pokerState.phase === 'finished') return
    const id = setInterval(() => setTick(Date.now()), 100)
    return () => clearInterval(id)
  }, [pokerState])

  const showTempNotice = (text: string) => { setNotice(text); setTimeout(() => setNotice(null), 2500) }

  const selectedTournament = useMemo(() => tournaments.find((t) => t.id === selectedId) || null, [tournaments, selectedId])
  const gameTournament = useMemo(() => tournaments.find((t) => t.id === gameId) || null, [tournaments, gameId])

  const handleJoin = async (id: string) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/join`, { method: 'POST' }); showTempNotice('Вы вступили'); setSelectedId(id); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleApply = async (id: string) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/apply`, { method: 'POST' }); showTempNotice('Заявка отправлена'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleApproveRequest = async (tid: string, uid: number) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/requests/${uid}/approve`, { method: 'POST' }); showTempNotice('Заявка одобрена'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleRejectRequest = async (tid: string, uid: number) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/requests/${uid}/reject`, { method: 'POST' }); showTempNotice('Заявка отклонена'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleLeave = async (id: string) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/leave`, { method: 'POST' }); showTempNotice('Вы вышли'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleStatusChange = async (id: string, status: Tournament['status']) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); showTempNotice('Статус обновлён'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleDelete = async (id: string) => {
    if (!window.confirm('Удалить турнир?')) return
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}`, { method: 'DELETE' }); showTempNotice('Турнир удалён'); if (selectedId === id) setSelectedId(null); if (lobbyId === id) setLobbyId(null); if (gameId === id) setGameId(null); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleCreate = async (e: React.FormEvent) => {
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
  const handleAddAdmin = async (tid: string) => {
    const q = adminQuery.trim(); if (!q) return
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/admins`, { method: 'PATCH', body: JSON.stringify({ query: q, action: 'add' }) }); setAdminQuery(''); showTempNotice('Админ назначен'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleRemoveAdmin = async (tid: string, uid: number) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/admins`, { method: 'PATCH', body: JSON.stringify({ query: String(uid), action: 'remove' }) }); showTempNotice('Админ снят'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const loadOwnerUsers = async (q = '') => {
    try { const data = await apiFetch<{ users: OwnerUser[] }>(`/api/owner/users?q=${encodeURIComponent(q)}`); setOwnerUsers(data.users) } catch (e: any) { setError(e.message) }
  }
  const handleBan = async (uid: number, banned: boolean) => {
    try { setError(null); await apiFetch(`/api/owner/users/${uid}/ban`, { method: 'POST', body: JSON.stringify({ banned }) }); showTempNotice(banned ? 'Забанен' : 'Разбанен'); if (tab === 'owner' && ownerSection === 'users') await loadOwnerUsers(ownerQuery); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleMute = async (uid: number) => {
    try { setError(null); await apiFetch(`/api/owner/users/${uid}/mute`, { method: 'POST', body: JSON.stringify({ muted: true }) }); showTempNotice('Игрок замучен') } catch (e: any) { setError(e.message) }
  }
  const handleKick = async (userId: number) => {
    if (!gameId) return
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/kick`, { method: 'POST', body: JSON.stringify({ userId }) }); showTempNotice('Игрок кикнут'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const loadAudit = async () => {
    try { const data = await apiFetch<{ auditLog: AuditEntry[] }>('/api/owner/audit'); setAuditLog(data.auditLog) } catch (e: any) { setError(e.message) }
  }
  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault(); if (!annText.trim()) return
    try { setError(null); await apiFetch('/api/announcements', { method: 'POST', body: JSON.stringify({ text: annText.trim() }) }); setAnnText(''); showTempNotice('Опубликовано'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleDeleteAnnouncement = async (id: string) => {
    try { setError(null); await apiFetch(`/api/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' }); showTempNotice('Удалено'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handlePokerAction = async (action: string, amount?: number) => {
    if (!gameId) return
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/poker/action`, { method: 'POST', body: JSON.stringify({ action, amount }) }) } catch (e: any) { setError(e.message) }
  }
  const handleExitTable = () => {
    const tid = gameId
    setGameId(null)
    if (tid) setLobbyId(tid)
  }

  useEffect(() => {
    if (tab === 'owner' && me?.isOwner) {
      if (ownerSection === 'users') loadOwnerUsers(ownerQuery)
      if (ownerSection === 'audit') loadAudit()
    }
  }, [tab, ownerSection, me?.isOwner])

  const activeTournaments = useMemo(() => tournaments.filter((t) => t.status === 'open' || t.status === 'live' || t.status === 'scheduled'), [tournaments])

  if (loading) return <div className="app"><div className="card"><p>Загрузка турниров...</p></div></div>

  const displayName = me?.user?.firstName || WebApp.initDataUnsafe?.user?.first_name || 'гость'
  const myPhoto = me?.user?.photoUrl || WebApp.initDataUnsafe?.user?.photo_url || ''
  const roleLabel = me?.role === 'owner' ? 'Владелец платформы' : me?.role === 'admin' ? 'Администратор' : me?.role === 'banned' ? 'Доступ ограничен' : me?.authenticated ? 'Участник' : 'Гость (открыто вне Telegram)'
  const myId = me?.user?.id

  return (
    <div className="app">
      {notice && <div className="toast">{notice}</div>}
      {error && <div className="error-box"><span>{error}</span><button onClick={() => setError(null)}>×</button></div>}

      {tab === 'home' && (
        <>
          <div className="hero-card"><h1>Привет, {displayName}! 👋</h1><p className="role-pill">{roleLabel}</p></div>
          {announcements.length > 0 && (
            <div className="card ann-card">
              <p className="ann-title">📣 Объявления</p>
              {announcements.slice(0, 3).map((a) => (
                <div key={a.id} className="ann-item"><p>{a.text}</p><p className="hint">{formatDate(a.createdAt)}</p></div>
              ))}
            </div>
          )}
          <div className="card"><p><strong>Актуальные турниры:</strong> {activeTournaments.length}</p><p className="hint">Обновляется в реальном времени.</p></div>
          {activeTournaments.length > 0 ? (
            <div className="card highlight-card">
              <p><strong>Ближайший турнир:</strong></p>
              <p className="tournament-title">{activeTournaments[0].title}</p>
              <p className="hint">{GAME_LABELS[activeTournaments[0].gameType]} · {STATUS_LABELS[activeTournaments[0].status]} · Участников: {activeTournaments[0].participantsCount ?? 0}</p>
              <button className="primary-btn" onClick={() => setTab('tournaments')}>Перейти к турнирам</button>
            </div>
          ) : <div className="card"><p>Пока нет активных турниров.</p></div>}
        </>
      )}

      {tab === 'tournaments' && (
        <>
          <div className="row-between">
            <h1>Турниры</h1>
            {me?.isOwner && <button className="orange-btn small" onClick={() => setShowCreate((v) => !v)}>+ Создать</button>}
          </div>
          {me?.role === 'banned' && <div className="card"><p>Доступ ограничен.</p></div>}
          {!me?.authenticated && <div className="card"><p>Откройте через кнопку в боте.</p></div>}

          {showCreate && me?.isOwner && (
            <form className="card form" onSubmit={handleCreate}>
              <h2>Новый турнир</h2>
              <label>Название<input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Например: Колесо удачи" /></label>
              <label>Игра
                <select value={newType} onChange={(e) => setNewType(e.target.value as 'wheel' | 'poker')}>
                  <option value="wheel">Колесо</option>
                  <option value="poker">Покер</option>
                </select>
              </label>
              <label>Описание<textarea value={newDesc} onChange={(e) => setNewDesc(e.target.value)} rows={2} /></label>
              <div className="form-row-2">
                <label>Дата начала
                  <input value={newStartDate} onChange={(e) => setNewStartDate(e.target.value)} placeholder="ДД.ММ.ГГГГ" inputMode="numeric" maxLength={10} />
                </label>
                <label>Время
                  <input value={newStartTime} onChange={(e) => setNewStartTime(e.target.value)} placeholder="ЧЧ:ММ" inputMode="numeric" maxLength={5} />
                </label>
              </div>
              <p className="hint" style={{ marginTop: -4, marginBottom: 10 }}>Формат: 25.12.2026 и 18:30. Если пусто — начнётся сейчас.</p>
              <label>Доступ к турниру
                <select value={newVisibility} onChange={(e) => setNewVisibility(e.target.value as 'public' | 'private')}>
                  <option value="public">👥 Открытый — все могут вступить</option>
                  <option value="private">🔒 Закрытый — по заявке (кроме владельца/создателя)</option>
                </select>
              </label>
              <div className="row-gap">
                <button type="submit" className="primary-btn">Создать</button>
                <button type="button" className="secondary-btn" onClick={() => setShowCreate(false)}>Отмена</button>
              </div>
            </form>
          )}

          {tournaments.length === 0 && me?.authenticated && <div className="card"><p>Турниров пока нет.</p></div>}

          {tournaments.map((t) => {
            const isPrivate = t.visibility === 'private'
            const canDirectJoin = t.status === 'open' || t.status === 'scheduled'
            const iAmPrivileged = !!t.canManage || !!t.isCreator
            const showDirectJoin = !isPrivate || iAmPrivileged
            return (
              <div key={t.id} className="card tournament-card">
                <div className="row-between">
                  <strong className="tournament-title">{t.title}</strong>
                  <div className="row-gap">
                    {isPrivate && <span className="badge badge-lock">🔒</span>}
                    <span className={`badge status-${t.status}`}>{STATUS_LABELS[t.status]}</span>
                  </div>
                </div>
                <p className="hint">{GAME_LABELS[t.gameType]} · Старт: {formatDate(t.startAt)} · Участников: <strong>{t.participantsCount ?? t.participants.length}</strong></p>
                {t.description && <p className="desc">{t.description}</p>}
                {isPrivate && (
                  <p className="hint" style={{ marginTop: 4 }}>
                    🔒 Вступление по заявке{typeof t.joinRequestsCount === 'number' && t.joinRequestsCount > 0 && t.canManage ? ` · заявок: ${t.joinRequestsCount}` : ''}
                  </p>
                )}
                {t.participantsInfo && t.participantsInfo.length > 0 && (
                  <div className="participants-row">
                    {t.participantsInfo.slice(0, 5).map((p) => (
                      <div key={p.id} className="participant-chip" title={p.username ? '@' + p.username : p.firstName}>
                        <Avatar photoUrl={p.photoUrl} name={p.firstName} size={22} />
                        <span className="pname">{p.firstName}</span>
                      </div>
                    ))}
                    {t.participantsInfo.length > 5 && <span className="more-participants">+{t.participantsInfo.length - 5}</span>}
                  </div>
                )}
                <div className="row-gap wrap" style={{ marginTop: 10 }}>
                  <button className="secondary-btn small-flex" onClick={() => setSelectedId(t.id)}>Открыть комнату</button>
                  {t.status === 'live' && (
                    <button className="green-btn small-flex" onClick={() => setLobbyId(t.id)}>🏛 В лобби</button>
                  )}
                  {me?.authenticated && me.role !== 'banned' && canDirectJoin && (
                    t.joined ? (
                      <button className="warning-btn small-flex" onClick={() => handleLeave(t.id)}>Выйти</button>
                    ) : showDirectJoin ? (
                      <button className="green-btn small-flex" onClick={() => handleJoin(t.id)}>Вступить</button>
                    ) : t.myRequestStatus === 'pending' ? (
                      <span className="pending-pill">Заявка отправлена</span>
                    ) : (
                      <button className="orange-btn small-flex" onClick={() => handleApply(t.id)}>Подать заявку</button>
                    )
                  )}
                </div>
              </div>
            )
          })}
        </>
      )}

      {tab === 'profile' && (
        <>
          <h1>Профиль</h1>
          <div className="card profile-card">
            <div className="profile-header">
              <Avatar photoUrl={myPhoto} name={displayName} size={48} />
              <div><p><strong>{displayName}</strong></p><p className="hint">{roleLabel}</p></div>
            </div>
            <p><strong>Telegram ID:</strong> {me?.user?.id ?? WebApp.initDataUnsafe?.user?.id ?? '—'}</p>
            <p><strong>Username:</strong> {me?.user?.username ? '@' + me.user.username : '—'}</p>
            <p><strong>ID владельца:</strong> {me?.ownerId}</p>
          </div>
          <button className="secondary-btn" onClick={() => loadData(false)}>Обновить данные</button>
          <p className="hint" style={{ textAlign: 'center', marginTop: 18, opacity: 0.6 }}>Версия приложения: {APP_VERSION}</p>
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
          </div>
          {ownerSection === 'main' && (<>
            <div className="card highlight-card"><p>Владелец: <strong>@Dimo0nchik</strong> (ID {me.ownerId})</p><p className="hint">Турниров: {tournaments.length}</p></div>
            <button className="orange-btn" onClick={() => { setTab('tournaments'); setShowCreate(true) }}>+ Создать турнир</button>
          </>)}
          {ownerSection === 'announcements' && (<>
            <form className="card form" onSubmit={handleCreateAnnouncement}>
              <h2>Новое объявление</h2>
              <label>Текст<textarea value={annText} onChange={(e) => setAnnText(e.target.value)} rows={2} /></label>
              <button type="submit" className="primary-btn">Опубликовать</button>
            </form>
            {announcements.map((a) => (
              <div key={a.id} className="card"><div className="row-between"><p>{a.text}</p><button className="small-btn danger" onClick={() => handleDeleteAnnouncement(a.id)}>×</button></div><p className="hint">{formatDate(a.createdAt)}</p></div>
            ))}
          </>)}
          {ownerSection === 'users' && (<>
            <form className="card row-gap" onSubmit={(e) => { e.preventDefault(); loadOwnerUsers(ownerQuery) }}>
              <input className="input-flex" value={ownerQuery} onChange={(e) => setOwnerQuery(e.target.value)} placeholder="ID, @username или имя" />
              <button type="submit" className="primary-btn small">Найти</button>
            </form>
            {ownerUsers.map((u) => (
              <div key={u.id} className="card user-row">
                <div className="row-between">
                  <div className="row-gap">
                    <Avatar photoUrl={u.photoUrl} name={u.firstName} size={32} />
                    <div>
                      <p><strong>{u.firstName} {u.lastName}</strong> {u.muted && <span className="badge badge-lock">🔇</span>}</p>
                      <p className="hint">{u.username ? '@' + u.username + ' · ' : ''}ID {u.id}{u.isOwner ? ' · Владелец' : ''}</p>
                    </div>
                  </div>
                  {!u.isOwner && (u.banned ? <button className="small-btn" onClick={() => handleBan(u.id, false)}>Разбанить</button> : <button className="small-btn danger" onClick={() => handleBan(u.id, true)}>Забанить</button>)}
                </div>
              </div>
            ))}
          </>)}
          {ownerSection === 'audit' && (<>
            <button className="secondary-btn" onClick={loadAudit} style={{ marginBottom: 10 }}>Обновить журнал</button>
            {auditLog.length === 0 && <div className="card"><p className="hint">Пока нет записей.</p></div>}
            {auditLog.map((a) => (
              <div key={a.id} className="card audit-row"><p><strong>{ACTION_LABELS[a.action] || a.action}</strong></p><p className="hint">Кто: ID {a.actorId} · {formatDate(a.createdAt)}</p></div>
            ))}
          </>)}
        </>
      )}

      {selectedTournament && (
        <div className="modal-backdrop" onClick={() => setSelectedId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between"><h2>{selectedTournament.title}</h2><button className="close-btn" onClick={() => setSelectedId(null)}>×</button></div>
            <div className="row-gap wrap" style={{ marginBottom: 10 }}>
              <span className={`badge status-${selectedTournament.status}`}>{STATUS_LABELS[selectedTournament.status]}</span>
              <span className="badge badge-purple">{GAME_LABELS[selectedTournament.gameType]}</span>
              {selectedTournament.visibility === 'private' && <span className="badge badge-lock">🔒 По заявке</span>}
            </div>
            <p className="hint">Старт: {formatDate(selectedTournament.startAt)}</p>
            {selectedTournament.description && <p className="desc">{selectedTournament.description}</p>}

            <div className="participants-box">
              <p><strong>Участники ({selectedTournament.participantsInfo?.length ?? 0}):</strong></p>
              {selectedTournament.participantsInfo && selectedTournament.participantsInfo.length > 0 ? (
                <div className="participants-list">
                  {selectedTournament.participantsInfo.map((p) => (
                    <div key={p.id} className="participant-row">
                      <Avatar photoUrl={p.photoUrl} name={p.firstName} size={26} />
                      <span>{p.firstName}</span>
                      {p.username && <span className="hint">@{p.username}</span>}
                    </div>
                  ))}
                </div>
              ) : <p className="hint">Пока никто не вступил.</p>}
            </div>

            {selectedTournament.canManage && selectedTournament.joinRequestsInfo && selectedTournament.joinRequestsInfo.length > 0 && (
              <div className="requests-box">
                <p><strong>Заявки на вступление ({selectedTournament.joinRequestsInfo.length}):</strong></p>
                <div className="participants-list">
                  {selectedTournament.joinRequestsInfo.map((r) => (
                    <div key={r.id} className="participant-row">
                      <Avatar photoUrl={r.photoUrl} name={r.firstName} size={26} />
                      <div style={{ flex: 1 }}>
                        <p><strong>{r.firstName}</strong> {r.username && <span className="hint">@{r.username}</span>}</p>
                        <p className="hint">{formatDate(r.createdAt)}</p>
                      </div>
                      <div className="row-gap">
                        <button className="small-btn approve" onClick={() => handleApproveRequest(selectedTournament.id, r.id)}>✓</button>
                        <button className="small-btn danger" onClick={() => handleRejectRequest(selectedTournament.id, r.id)}>✕</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {me?.authenticated && me.role !== 'banned' && (selectedTournament.status === 'open' || selectedTournament.status === 'scheduled') && (() => {
              const isPrivate = selectedTournament.visibility === 'private'
              const iAmPrivileged = !!selectedTournament.canManage || !!selectedTournament.isCreator
              const showDirectJoin = !isPrivate || iAmPrivileged
              return (
                <div style={{ marginTop: 12 }}>
                  {selectedTournament.joined ? (
                    <button className="warning-btn" onClick={() => handleLeave(selectedTournament.id)}>Выйти из турнира</button>
                  ) : showDirectJoin ? (
                    <button className="green-btn" onClick={() => handleJoin(selectedTournament.id)}>Вступить в турнир</button>
                  ) : selectedTournament.myRequestStatus === 'pending' ? (
                    <div className="pending-pill big">Заявка отправлена. Ожидайте одобрения.</div>
                  ) : (
                    <button className="orange-btn" onClick={() => handleApply(selectedTournament.id)}>Подать заявку на вступление</button>
                  )}
                </div>
              )
            })()}

            {selectedTournament.status === 'live' && (
              <div style={{ marginTop: 12 }}>
                <button className="green-btn" onClick={() => { setSelectedId(null); setLobbyId(selectedTournament.id) }}>
                  🏛 Войти в лобби
                </button>
                <p className="hint" style={{ marginTop: 6, textAlign: 'center' }}>Лобби: столы, рейтинг по фишкам и вход за стол.</p>
              </div>
            )}

            {selectedTournament.canManage && (
              <div className="manage-box">
                <p className="hint"><strong>Управление турниром:</strong></p>
                <div className="row-gap wrap">
                  {selectedTournament.status !== 'open' && <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'open')}>Открыть запись</button>}
                  {selectedTournament.status !== 'live' && selectedTournament.status !== 'finished' && <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'live')}>Запустить</button>}
                  {selectedTournament.status !== 'finished' && <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'finished')}>Завершить</button>}
                  {selectedTournament.status !== 'cancelled' && <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'cancelled')}>Отменить</button>}
                  {me?.isOwner && <button className="small-btn danger" onClick={() => handleDelete(selectedTournament.id)}>Удалить</button>}
                </div>
              </div>
            )}

            {me?.isOwner && (
              <div className="manage-box">
                <p className="hint"><strong>Администраторы:</strong></p>
                {(selectedTournament.adminsInfo || []).length > 0 ? (
                  <div className="participants-list">
                    {selectedTournament.adminsInfo!.map((a) => (
                      <div key={a.id} className="participant-row">
                        <Avatar photoUrl={a.photoUrl} name={a.firstName} size={26} />
                        <span>{a.firstName}</span>
                        {a.username && <span className="hint">@{a.username}</span>}
                        <button className="small-btn danger" onClick={() => handleRemoveAdmin(selectedTournament.id, a.id)}>Снять</button>
                      </div>
                    ))}
                  </div>
                ) : <p className="hint">Админы не назначены.</p>}
                <div className="row-gap" style={{ marginTop: 8 }}>
                  <input className="input-flex" value={adminQuery} onChange={(e) => setAdminQuery(e.target.value)} placeholder="ID или @username" />
                  <button className="primary-btn small" onClick={() => handleAddAdmin(selectedTournament.id)}>Назначить</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {lobbyId && (
        <div className="modal-backdrop" onClick={() => setLobbyId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2>Лобби турнира</h2>
              <button className="close-btn" onClick={() => setLobbyId(null)}>×</button>
            </div>
            {!lobbyData ? <p className="hint">Загрузка лобби...</p> : (
              <>
                <div className="lobby-header card highlight-card" style={{ marginTop: 8 }}>
                  <p><strong>{lobbyData.tournament.title}</strong></p>
                  <p className="hint">Блайнды {lobbyData.pokerConfig.smallBlind}/{lobbyData.pokerConfig.bigBlind} · Стартовый стек {lobbyData.pokerConfig.startingStack}</p>
                  <p className="hint">Игроков с фишками: {lobbyData.remainingWithChips}</p>
                </div>
                <div className="lobby-section">
                  <p className="lobby-section-title">🃏 Столы</p>
                  {lobbyData.tables.map((tb) => (
                    <div key={tb.id} className="card table-card">
                      <div className="row-between">
                        <strong>{tb.name}</strong>
                        <span className="badge badge-purple">
                          {tb.status === 'hand_in_progress' ? 'Идёт раздача' : tb.status === 'active' ? 'Активен' : 'Ожидание'}
                        </span>
                      </div>
                      <p className="hint">Игроков: {tb.playersCount} / {tb.maxSeats} · Блайнды {tb.smallBlind}/{tb.bigBlind}</p>
                      <div style={{ marginTop: 8 }}>
                        {lobbyData.tournament.joined || lobbyData.tournament.canManage ? (
                          <button className="green-btn" onClick={() => { setLobbyId(null); setGameId(tb.id === 'table-1' ? lobbyData.tournament.id : tb.id) }}>
                            🎮 Сесть за стол
                          </button>
                        ) : <p className="hint">Вы не участвуете в этом турнире.</p>}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="lobby-section">
                  <p className="lobby-section-title">🏆 Рейтинг по фишкам</p>
                  {lobbyData.leaderboard.length === 0 ? <div className="card"><p className="hint">Участников пока нет.</p></div> : (
                    <div className="participants-list">
                      {lobbyData.leaderboard.map((p, idx) => (
                        <div key={p.id} className="participant-row lobby-rank-row">
                          <span className="rank-num">#{idx + 1}</span>
                          <Avatar photoUrl={p.photoUrl} name={p.firstName} size={28} />
                          <div style={{ flex: 1 }}>
                            <p><strong>{p.firstName}</strong> {p.username && <span className="hint">@{p.username}</span>}</p>
                            <p className="hint">{p.status === 'eliminated' ? 'Выбыл' : p.status === 'folded' ? 'Сбросил в раздаче' : 'В игре'}</p>
                          </div>
                          <span className="chips-badge">{p.stack} 🪙</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {(lobbyData.tournament.canManage || me?.isOwner) && (
                  <div className="manage-box">
                    <p className="hint"><strong>Управление турниром:</strong></p>
                    <div className="row-gap wrap">
                      {lobbyData.tournament.status !== 'live' && <button className="small-btn" onClick={() => handleStatusChange(lobbyData.tournament.id, 'live')}>Запустить</button>}
                      {lobbyData.tournament.status !== 'finished' && <button className="small-btn" onClick={() => handleStatusChange(lobbyData.tournament.id, 'finished')}>Завершить</button>}
                      {lobbyData.tournament.status !== 'cancelled' && <button className="small-btn" onClick={() => handleStatusChange(lobbyData.tournament.id, 'cancelled')}>Отменить</button>}
                      {me?.isOwner && <button className="small-btn danger" onClick={() => handleDelete(lobbyData.tournament.id)}>Удалить</button>}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {gameTournament && gameTournament.gameType === 'poker' && (
        <PokerFullscreen
          tournament={gameTournament}
          pokerState={pokerState}
          myId={myId}
          tick={tick}
          canModerate={!!gameTournament.canManage}
          onExit={handleExitTable}
          onAction={handlePokerAction}
          onKick={handleKick}
          onBan={(uid) => handleBan(uid, true)}
          onMute={handleMute}
          onError={(msg) => setError(msg)}
        />
      )}

      {gameTournament && gameTournament.gameType === 'wheel' && (
        <div className="modal-backdrop" onClick={() => setGameId(null)}>
          <div className="modal-sheet game-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between"><h2>{gameTournament.title}</h2><button className="close-btn" onClick={() => setGameId(null)}>×</button></div>
            <p className="hint">Стол · {GAME_LABELS[gameTournament.gameType]}</p>
            <div className="game-stage">
              <div className="wheel"><div className="wheel-center">🎯</div></div>
              <p className="hint" style={{ textAlign: 'center', marginTop: 10 }}>Игровой экран колеса в разработке.</p>
            </div>
            <button className="secondary-btn" style={{ marginTop: 10 }} onClick={() => setGameId(null)}>Покинуть стол</button>
          </div>
        </div>
      )}

      <nav className="bottom-nav">
        <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}>Главная</button>
        <button className={tab === 'tournaments' ? 'active' : ''} onClick={() => setTab('tournaments')}>Турниры</button>
        <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>Профиль</button>
        {me?.isOwner && <button className={tab === 'owner' ? 'active' : ''} onClick={() => setTab('owner')}>Владелец</button>}
      </nav>
    </div>
  )
}

export default App
