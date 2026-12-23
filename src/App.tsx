import { useCallback, useEffect, useMemo, useState } from 'react'
import WebApp from '@twa-dev/sdk'

type Role = 'owner' | 'admin' | 'participant' | 'banned' | 'guest'

interface TgUser { id: number; firstName?: string; lastName?: string; username?: string; photoUrl?: string }
interface MeResponse { authenticated: boolean; role: Role; isOwner: boolean; ownerId: number; user: TgUser | null }
interface ParticipantInfo { id: number; firstName: string; username: string; photoUrl?: string }
interface Tournament {
  id: string; title: string; description: string; rules: string
  gameType: 'wheel' | 'poker'
  status: 'draft' | 'scheduled' | 'open' | 'live' | 'finished' | 'cancelled'
  startAt: string; endAt: string | null; createdBy: number; admins: number[]; participants: number[]; createdAt: string
  participantsCount?: number; participantsInfo?: ParticipantInfo[]; adminsInfo?: ParticipantInfo[]
  joined?: boolean; canManage?: boolean
}
interface Announcement { id: string; text: string; createdAt: string }
interface OwnerUser { id: number; firstName: string; lastName: string; username: string; photoUrl?: string; banned: boolean; isOwner: boolean }
interface AuditEntry { id: string; actorId: number; action: string; details: Record<string, any>; createdAt: string }

const STATUS_LABELS: Record<Tournament['status'], string> = {
  draft: 'Черновик (скрыт)', scheduled: 'Запланирован', open: 'Открыт', live: 'Идёт', finished: 'Завершён', cancelled: 'Отменён',
}
const GAME_LABELS: Record<Tournament['gameType'], string> = { wheel: 'Колесо', poker: 'Покер' }
const ACTION_LABELS: Record<string, string> = {
  'tournament.create': 'Создан турнир', 'tournament.status': 'Изменён статус', 'tournament.join': 'Вступление',
  'tournament.leave': 'Выход', 'tournament.delete': 'Удалён турнир', 'tournament.admin.add': 'Назначен админ',
  'tournament.admin.remove': 'Снят админ', 'user.ban': 'Бан', 'user.unban': 'Разбан',
  'announcement.create': 'Объявление создано', 'announcement.delete': 'Объявление удалено', 'poker.start': 'Старт покера',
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

// ===== АВАТАР С КРУГОВЫМ ТАЙМЕРОМ =====
function Avatar({
  photoUrl, name, size = 26, timeLeftMs, totalMs,
}: { photoUrl?: string; name: string; size?: number; timeLeftMs?: number; totalMs?: number }) {
  const showTimer = typeof timeLeftMs === 'number' && typeof totalMs === 'number' && totalMs > 0

  const stroke = 3
  const r = size / 2
  const nr = r - stroke / 2
  const circ = 2 * Math.PI * nr
  const progress = showTimer ? Math.max(0, Math.min(1, timeLeftMs! / totalMs!)) : 1
  const offset = circ * (1 - progress)

  let color = '#44B47E'
  if (progress <= 0.25) color = '#D7263D'
  else if (progress <= 0.5) color = '#F0924F'

  const inner = photoUrl
    ? <img src={photoUrl} alt={name} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', display: 'block' }} />
    : <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4 }}>{initials(name)}</span>

  if (!showTimer) return inner

  return (
    <div style={{ position: 'relative', width: size + stroke * 2, height: size + stroke * 2, flexShrink: 0 }}>
      <svg width={size + stroke * 2} height={size + stroke * 2}
        style={{ position: 'absolute', top: 0, left: 0, transform: 'rotate(-90deg)' }}>
        <circle cx={r + stroke} cy={r + stroke} r={nr} fill="none" stroke="#CFE4D6" strokeWidth={stroke} />
        <circle
          cx={r + stroke} cy={r + stroke} r={nr}
          fill="none" stroke={color} strokeWidth={stroke}
          strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
        />
      </svg>
      <div style={{ position: 'absolute', top: stroke, left: stroke }}>{inner}</div>
    </div>
  )
}

// ===== КАРТА =====
function CardView({ card, hidden = false, small = false }: { card?: string | null; hidden?: boolean; small?: boolean }) {
  const w = small ? 38 : 46
  const h = small ? 54 : 64
  if (hidden || !card) {
    return (
      <div style={{
        width: w, height: h, borderRadius: 8,
        background: 'linear-gradient(135deg, #6D53C7, #876EE3)',
        border: '2px solid #4A34A0', display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: '#fff', fontWeight: 800, fontSize: small ? 14 : 16, boxShadow: '0 3px 0 #4A34A0'
      }}>?</div>
    )
  }
  const rank = card[0]
  const suit = card[1]
  const suitSymbol = suit === 's' ? '♠' : suit === 'h' ? '♥' : suit === 'd' ? '♦' : '♣'
  const color = suit === 'h' || suit === 'd' ? '#D7263D' : '#1F2A37'
  return (
    <div style={{
      width: w, height: h, borderRadius: 8, background: '#fff',
      border: '2px solid #B8D9C6', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', color,
      fontWeight: 800, fontSize: small ? 14 : 16, boxShadow: '0 3px 0 #B8D9C6'
    }}>
      <span>{rank}</span>
      <span style={{ fontSize: small ? 14 : 18, lineHeight: 1 }}>{suitSymbol}</span>
    </div>
  )
}

interface PokerState {
  phase: string
  communityCards: string[]
  pot: number
  currentBet: number
  currentPlayerId: number | null
  turnStartedAt: number
  turnLimitMs: number
  winners: number[]
  handNumber: number
  finishedAt: number | null
  myCards: string[]
  myTurn: boolean
  myFolded: boolean
  players: Array<ParticipantInfo & {
    stack: number; bet: number; folded: boolean; cards: string[] | null; isCurrent: boolean;
    isDealer: boolean; isSB: boolean; isBB: boolean;
  }>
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
  const [gameId, setGameId] = useState<string | null>(null)
  const [pokerState, setPokerState] = useState<PokerState | null>(null)
  const [tick, setTick] = useState(Date.now())

  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'wheel' | 'poker'>('wheel')
  const [newDesc, setNewDesc] = useState('')
  const [newRules, setNewRules] = useState('')
  const [newStartAt, setNewStartAt] = useState('')
  const [newStatus, setNewStatus] = useState<Tournament['status']>('open')

  const [ownerSection, setOwnerSection] = useState<'main' | 'announcements' | 'users' | 'audit'>('main')
  const [annText, setAnnText] = useState('')
  const [ownerUsers, setOwnerUsers] = useState<OwnerUser[]>([])
  const [ownerQuery, setOwnerQuery] = useState('')
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([])
  const [adminQuery, setAdminQuery] = useState('')

  useEffect(() => {
    try { WebApp.setHeaderColor('#D8EADF'); WebApp.setBackgroundColor('#D8EADF') } catch {}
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
      } else {
        setTournaments([]); setAnnouncements([])
      }
    } catch (e: any) {
      if (!silent) setError(e.message || 'Не удалось загрузить данные')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData(false)
    const es = new EventSource('/api/events')
    es.addEventListener('update', () => loadData(true))
    const timer = setInterval(() => loadData(true), 2000)
    return () => { es.close(); clearInterval(timer) }
  }, [loadData])

  // Опрос состояния покера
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

  // Тикер для полоски таймера (100 мс)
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
  const handleLeave = async (id: string) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/leave`, { method: 'POST' }); showTempNotice('Вы вышли'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleStatusChange = async (id: string, status: Tournament['status']) => {
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); showTempNotice('Статус обновлён'); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleDelete = async (id: string) => {
    if (!window.confirm('Удалить турнир?')) return
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(id)}`, { method: 'DELETE' }); showTempNotice('Турнир удалён'); if (selectedId === id) setSelectedId(null); if (gameId === id) setGameId(null); await loadData(true) } catch (e: any) { setError(e.message) }
  }
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) { setError('Введите название'); return }
    try {
      setError(null)
      const res = await apiFetch<{ tournament: Tournament }>('/api/tournaments', {
        method: 'POST',
        body: JSON.stringify({ title: newTitle.trim(), gameType: newType, description: newDesc.trim(), rules: newRules.trim(), status: newStatus, startAt: newStartAt ? new Date(newStartAt).toISOString() : undefined }),
      })
      setNewTitle(''); setNewDesc(''); setNewRules(''); setNewStartAt(''); setNewStatus('open'); setShowCreate(false)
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
    try { setError(null); await apiFetch(`/api/owner/users/${uid}/ban`, { method: 'POST', body: JSON.stringify({ banned }) }); showTempNotice(banned ? 'Забанен' : 'Разбанен'); await loadOwnerUsers(ownerQuery); await loadData(true) } catch (e: any) { setError(e.message) }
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
  const handlePokerAction = async (action: string) => {
    if (!gameId) return
    try { setError(null); await apiFetch(`/api/tournaments/${encodeURIComponent(gameId)}/poker/action`, { method: 'POST', body: JSON.stringify({ action }) }) } catch (e: any) { setError(e.message) }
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

  return (
    <div className="app">
      {notice && <div className="toast">{notice}</div>}
      {error && <div className="error-box"><span>{error}</span><button onClick={() => setError(null)}>×</button></div>}

      {/* ГЛАВНАЯ */}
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

      {/* ТУРНИРЫ */}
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
              <label>Название<input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Колесо удачи" /></label>
              <label>Игра<select value={newType} onChange={(e) => setNewType(e.target.value as 'wheel' | 'poker')}><option value="wheel">Колесо</option><option value="poker">Покер</option></select></label>
              <label>Описание<textarea value={newDesc} onChange={(e) => setNewDesc(e.target.value)} rows={2} /></label>
              <label>Правила<textarea value={newRules} onChange={(e) => setNewRules(e.target.value)} rows={2} /></label>
              <label>Время начала<input type="datetime-local" value={newStartAt} onChange={(e) => setNewStartAt(e.target.value)} /></label>
              <label>Статус<select value={newStatus} onChange={(e) => setNewStatus(e.target.value as Tournament['status'])}><option value="draft">Черновик (скрыт)</option><option value="scheduled">Запланирован</option><option value="open">Открыт</option></select></label>
              <div className="row-gap"><button type="submit" className="primary-btn">Создать</button><button type="button" className="secondary-btn" onClick={() => setShowCreate(false)}>Отмена</button></div>
            </form>
          )}

          {tournaments.length === 0 && me?.authenticated && <div className="card"><p>Турниров пока нет.</p></div>}

          {tournaments.map((t) => (
            <div key={t.id} className="card tournament-card">
              <div className="row-between">
                <strong className="tournament-title">{t.title}</strong>
                <span className={`badge status-${t.status}`}>{STATUS_LABELS[t.status]}</span>
              </div>
              <p className="hint">{GAME_LABELS[t.gameType]} · Старт: {formatDate(t.startAt)} · Участников: <strong>{t.participantsCount ?? t.participants.length}</strong></p>
              {t.description && <p className="desc">{t.description}</p>}
              {t.participantsInfo && t.participantsInfo.length > 0 && (
                <div className="participants-row">
                  {t.participantsInfo.slice(0, 5).map((p) => (
                    <div key={p.id} className="participant-chip" title={p.username ? '@' + p.username : p.firstName}>
                      <Avatar photoUrl={p.photoUrl} name={p.firstName} size={24} />
                      <span className="pname">{p.firstName}</span>
                    </div>
                  ))}
                  {t.participantsInfo.length > 5 && <span className="more-participants">+{t.participantsInfo.length - 5}</span>}
                </div>
              )}
              <div className="row-gap wrap" style={{ marginTop: 10 }}>
                <button className="secondary-btn small-flex" onClick={() => setSelectedId(t.id)}>Открыть комнату</button>
                {me?.authenticated && me.role !== 'banned' && (t.status === 'open' || t.status === 'scheduled') && (
                  t.joined ? <button className="warning-btn small-flex" onClick={() => handleLeave(t.id)}>Выйти</button>
                  : <button className="green-btn small-flex" onClick={() => handleJoin(t.id)}>Вступить</button>
                )}
              </div>
            </div>
          ))}
        </>
      )}

      {/* ПРОФИЛЬ */}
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
        </>
      )}

      {/* ПАНЕЛЬ ВЛАДЕЛЬЦА */}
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
                    <div><p><strong>{u.firstName} {u.lastName}</strong></p><p className="hint">{u.username ? '@' + u.username + ' · ' : ''}ID {u.id}{u.isOwner ? ' · Владелец' : ''}</p></div>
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

      {/* КОМНАТА ТУРНИРА */}
      {selectedTournament && (
        <div className="modal-backdrop" onClick={() => setSelectedId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between"><h2>{selectedTournament.title}</h2><button className="close-btn" onClick={() => setSelectedId(null)}>×</button></div>
            <div className="row-gap wrap" style={{ marginBottom: 10 }}>
              <span className={`badge status-${selectedTournament.status}`}>{STATUS_LABELS[selectedTournament.status]}</span>
              <span className="badge badge-purple">{GAME_LABELS[selectedTournament.gameType]}</span>
            </div>
            <p className="hint">Старт: {formatDate(selectedTournament.startAt)}</p>
            {selectedTournament.description && <p className="desc">{selectedTournament.description}</p>}
            {selectedTournament.rules && <div className="rules-box"><strong>Правила:</strong><p>{selectedTournament.rules}</p></div>}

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

            {me?.authenticated && me.role !== 'banned' && (selectedTournament.status === 'open' || selectedTournament.status === 'scheduled') && (
              <div style={{ marginTop: 12 }}>
                {selectedTournament.joined ? <button className="warning-btn" onClick={() => handleLeave(selectedTournament.id)}>Выйти из турнира</button> : <button className="green-btn" onClick={() => handleJoin(selectedTournament.id)}>Вступить в турнир</button>}
              </div>
            )}

            {selectedTournament.status === 'live' && (
              <div style={{ marginTop: 12 }}>
                {(selectedTournament.joined || selectedTournament.canManage) ? (
                  <button className="green-btn" onClick={() => setGameId(selectedTournament.id)}>🎮 Войти за стол</button>
                ) : <p className="hint">Турнир идёт, вы не участвуете.</p>}
                {selectedTournament.gameType === 'poker' && <p className="hint" style={{ marginTop: 6, textAlign: 'center' }}>Раздачи запускаются автоматически.</p>}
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

      {/* ИГРОВОЙ ЭКРАН */}
      {gameTournament && (
        <div className="modal-backdrop" onClick={() => setGameId(null)}>
          <div className="modal-sheet game-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between"><h2>{gameTournament.title}</h2><button className="close-btn" onClick={() => setGameId(null)}>×</button></div>
            <p className="hint">Стол · {GAME_LABELS[gameTournament.gameType]}</p>

            {gameTournament.gameType === 'poker' ? (
              pokerState ? (
                <>
                  <div style={{ marginTop: 10, display: 'flex', gap: 6, justifyContent: 'center', minHeight: 68 }}>
                    {pokerState.communityCards.length === 0 ? <span className="hint">Общие карты появятся после флопа</span> :
                      pokerState.communityCards.map((c, i) => <CardView key={i} card={c} />)}
                  </div>
                  <p style={{ textAlign: 'center', marginTop: 8 }}><strong>Банк: {pokerState.pot}</strong></p>
                  <p className="hint" style={{ textAlign: 'center' }}>Раздача #{pokerState.handNumber} · Фаза: {pokerState.phase}</p>

                  {pokerState.phase === 'finished' && pokerState.winners.length > 0 && (
                    <div className="rules-box" style={{ textAlign: 'center' }}>
                      🏆 Победитель: {pokerState.winners.map((id) => pokerState.players.find((p) => p.id === id)?.firstName).join(', ')}
                    </div>
                  )}
                  {pokerState.phase === 'finished' && (
                    <p className="hint" style={{ textAlign: 'center', marginTop: 6 }}>Следующая раздача начнётся автоматически...</p>
                  )}

                  <div className="participants-list" style={{ marginTop: 10 }}>
                    {pokerState.players.map((p) => {
                      const isCurrent = p.isCurrent && pokerState.phase !== 'finished'
                      const timeLeft = isCurrent && pokerState.turnStartedAt
                        ? Math.max(0, pokerState.turnLimitMs - (tick - pokerState.turnStartedAt))
                        : undefined
                      const secLeft = timeLeft !== undefined ? Math.ceil(timeLeft / 1000) : undefined
                      return (
                        <div key={p.id} className="participant-row" style={{ opacity: p.folded ? 0.45 : 1 }}>
                          <Avatar
                            photoUrl={p.photoUrl}
                            name={p.firstName}
                            size={28}
                            timeLeftMs={timeLeft}
                            totalMs={pokerState.turnLimitMs}
                          />
                          <div style={{ flex: 1 }}>
                            <p>
                              <strong>{p.firstName}</strong>
                              {isCurrent && <span style={{ marginLeft: 6, color: '#D97706', fontWeight: 700 }}>● ход{secLeft !== undefined ? ` · ${secLeft}с` : ''}</span>}
                              {p.isDealer && <span style={{ marginLeft: 6, fontSize: 11, padding: '1px 6px', borderRadius: 999, background: '#DCEBFF', color: '#2563EB', fontWeight: 700 }}>D</span>}
                              {p.isSB && <span style={{ marginLeft: 4, fontSize: 11, padding: '1px 6px', borderRadius: 999, background: '#DFF6E7', color: '#0E7A4A', fontWeight: 700 }}>SB</span>}
                              {p.isBB && <span style={{ marginLeft: 4, fontSize: 11, padding: '1px 6px', borderRadius: 999, background: '#FFE6CC', color: '#9A4A0F', fontWeight: 700 }}>BB</span>}
                            </p>
                            <p className="hint">Стек: {p.stack} · Ставка: {p.bet} {p.folded ? '· Сбросил' : ''}</p>
                          </div>
                          <div style={{ display: 'flex', gap: 4 }}>
                            {p.cards ? p.cards.map((c, i) => <CardView key={i} card={c} small />) : <CardView hidden small />}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {pokerState.phase !== 'finished' && (
                    <div style={{ marginTop: 12 }}>
                      <p className="hint" style={{ marginBottom: 6 }}>Ваши карты:</p>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
                        {pokerState.myCards.map((c, i) => <CardView key={i} card={c} />)}
                      </div>
                      {pokerState.myTurn ? (
                        <div className="row-gap" style={{ marginTop: 12 }}>
                          <button className="secondary-btn small-flex" onClick={() => handlePokerAction('fold')}>Фолд</button>
                          {pokerState.currentBet - (pokerState.players.find((p) => p.id === me?.user?.id)?.bet || 0) === 0 ? (
                            <button className="green-btn small-flex" onClick={() => handlePokerAction('check')}>Чек</button>
                          ) : (
                            <button className="green-btn small-flex" onClick={() => handlePokerAction('call')}>Колл</button>
                          )}
                          <button className="orange-btn small-flex" onClick={() => handlePokerAction('raise')}>Рейз</button>
                        </div>
                      ) : (
                        <p className="hint" style={{ textAlign: 'center', marginTop: 10 }}>Ожидание хода соперника...</p>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="game-stage">
                  <p className="hint" style={{ textAlign: 'center' }}>Ожидание старта раздачи. Она начнётся автоматически, как только турнир в статусе «Идёт» и в нём минимум 2 игрока.</p>
                </div>
              )
            ) : (
              <div className="game-stage">
                <div className="wheel"><div className="wheel-center">🎯</div></div>
                <p className="hint" style={{ textAlign: 'center', marginTop: 10 }}>Игровой экран колеса в разработке.</p>
              </div>
            )}

            <button className="secondary-btn" style={{ marginTop: 12 }} onClick={() => setGameId(null)}>Покинуть стол</button>
          </div>
        </div>
      )}

      {/* НИЖНЯЯ НАВИГАЦИЯ */}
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
