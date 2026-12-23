import { useCallback, useEffect, useMemo, useState } from 'react'
import WebApp from '@twa-dev/sdk'

type Role = 'owner' | 'admin' | 'participant' | 'banned' | 'guest'

interface TgUser {
  id: number
  firstName?: string
  lastName?: string
  username?: string
  photoUrl?: string
}

interface MeResponse {
  authenticated: boolean
  role: Role
  isOwner: boolean
  ownerId: number
  user: TgUser | null
}

interface ParticipantInfo {
  id: number
  firstName: string
  username: string
}

interface Tournament {
  id: string
  title: string
  description: string
  rules: string
  gameType: 'wheel' | 'poker'
  status: 'draft' | 'scheduled' | 'open' | 'live' | 'finished' | 'cancelled'
  startAt: string
  endAt: string | null
  createdBy: number
  admins: number[]
  participants: number[]
  createdAt: string
  participantsCount?: number
  participantsInfo?: ParticipantInfo[]
  adminsInfo?: ParticipantInfo[]
  joined?: boolean
  canManage?: boolean
}

interface Announcement {
  id: string
  text: string
  createdAt: string
}

interface OwnerUser {
  id: number
  firstName: string
  lastName: string
  username: string
  banned: boolean
  isOwner: boolean
}

interface AuditEntry {
  id: string
  actorId: number
  action: string
  details: Record<string, any>
  createdAt: string
}

const STATUS_LABELS: Record<Tournament['status'], string> = {
  draft: 'Черновик (скрыт)',
  scheduled: 'Запланирован',
  open: 'Открыт',
  live: 'Идёт',
  finished: 'Завершён',
  cancelled: 'Отменён',
}

const GAME_LABELS: Record<Tournament['gameType'], string> = {
  wheel: 'Колесо',
  poker: 'Покер',
}

const ACTION_LABELS: Record<string, string> = {
  'tournament.create': 'Создан турнир',
  'tournament.status': 'Изменён статус турнира',
  'tournament.join': 'Вступление в турнир',
  'tournament.leave': 'Выход из турнира',
  'tournament.delete': 'Удалён турнир',
  'tournament.admin.add': 'Назначен админ турнира',
  'tournament.admin.remove': 'Снят админ турнира',
  'user.ban': 'Пользователь забанен',
  'user.unban': 'Пользователь разбанен',
  'announcement.create': 'Создано объявление',
  'announcement.delete': 'Удалено объявление',
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const initData = WebApp.initData || ''
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(initData ? { 'X-Telegram-Init-Data': initData } : {}),
      ...(options.headers || {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || `Ошибка запроса (${res.status})`)
  return data as T
}

function formatDate(iso: string | null) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function initials(name: string) {
  const parts = (name || '').trim().split(/\s+/)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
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

  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'wheel' | 'poker'>('wheel')
  const [newDesc, setNewDesc] = useState('')
  const [newRules, setNewRules] = useState('')
  const [newStartAt, setNewStartAt] = useState('')
  const [newStatus, setNewStatus] = useState<Tournament['status']>('open')

  // Панель владельца
  const [ownerSection, setOwnerSection] = useState<'main' | 'announcements' | 'users' | 'audit'>('main')
  const [annText, setAnnText] = useState('')
  const [ownerUsers, setOwnerUsers] = useState<OwnerUser[]>([])
  const [ownerQuery, setOwnerQuery] = useState('')
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([])

  // Назначение админа
  const [adminQuery, setAdminQuery] = useState('')

  useEffect(() => {
    try {
      WebApp.setHeaderColor('#F2FBF6')
      WebApp.setBackgroundColor('#F2FBF6')
    } catch {}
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
        setTournaments([])
        setAnnouncements([])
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
    return () => {
      es.close()
      clearInterval(timer)
    }
  }, [loadData])

  const showTempNotice = (text: string) => {
    setNotice(text)
    setTimeout(() => setNotice(null), 2500)
  }

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedId) || null,
    [tournaments, selectedId]
  )
  const gameTournament = useMemo(
    () => tournaments.find((t) => t.id === gameId) || null,
    [tournaments, gameId]
  )

  const handleJoin = async (id: string) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/join`, { method: 'POST' })
      showTempNotice('Вы вступили в турнир')
      setSelectedId(id)
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleLeave = async (id: string) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/leave`, { method: 'POST' })
      showTempNotice('Вы вышли из турнира')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleStatusChange = async (id: string, status: Tournament['status']) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
      showTempNotice('Статус обновлён')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm('Удалить турнир без возможности восстановления?')) return
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}`, { method: 'DELETE' })
      showTempNotice('Турнир удалён')
      if (selectedId === id) setSelectedId(null)
      if (gameId === id) setGameId(null)
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) {
      setError('Введите название турнира')
      return
    }
    try {
      setError(null)
      const res = await apiFetch<{ tournament: Tournament }>('/api/tournaments', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          gameType: newType,
          description: newDesc.trim(),
          rules: newRules.trim(),
          status: newStatus,
          startAt: newStartAt ? new Date(newStartAt).toISOString() : undefined,
        }),
      })
      setNewTitle('')
      setNewDesc('')
      setNewRules('')
      setNewStartAt('')
      setNewStatus('open')
      setShowCreate(false)
      showTempNotice('Турнир создан')
      setTab('tournaments')
      await loadData(true)
      if (res?.tournament?.id) setSelectedId(res.tournament.id)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleAddAdmin = async (tid: string) => {
    const q = adminQuery.trim()
    if (!q) return
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/admins`, {
        method: 'PATCH',
        body: JSON.stringify({ query: q, action: 'add' }),
      })
      setAdminQuery('')
      showTempNotice('Администратор назначен')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleRemoveAdmin = async (tid: string, uid: number) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(tid)}/admins`, {
        method: 'PATCH',
        body: JSON.stringify({ query: String(uid), action: 'remove' }),
      })
      showTempNotice('Администратор снят')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const loadOwnerUsers = async (q = '') => {
    try {
      const data = await apiFetch<{ users: OwnerUser[] }>(
        `/api/owner/users?q=${encodeURIComponent(q)}`
      )
      setOwnerUsers(data.users)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleBan = async (uid: number, banned: boolean) => {
    try {
      setError(null)
      await apiFetch(`/api/owner/users/${uid}/ban`, {
        method: 'POST',
        body: JSON.stringify({ banned }),
      })
      showTempNotice(banned ? 'Пользователь забанен' : 'Пользователь разбанен')
      await loadOwnerUsers(ownerQuery)
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const loadAudit = async () => {
    try {
      const data = await apiFetch<{ auditLog: AuditEntry[] }>('/api/owner/audit')
      setAuditLog(data.auditLog)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!annText.trim()) return
    try {
      setError(null)
      await apiFetch('/api/announcements', {
        method: 'POST',
        body: JSON.stringify({ text: annText.trim() }),
      })
      setAnnText('')
      showTempNotice('Объявление опубликовано')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleDeleteAnnouncement = async (id: string) => {
    try {
      setError(null)
      await apiFetch(`/api/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' })
      showTempNotice('Объявление удалено')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  useEffect(() => {
    if (tab === 'owner' && me?.isOwner) {
      if (ownerSection === 'users') loadOwnerUsers(ownerQuery)
      if (ownerSection === 'audit') loadAudit()
    }
  }, [tab, ownerSection, me?.isOwner])

  const activeTournaments = useMemo(
    () => tournaments.filter((t) => t.status === 'open' || t.status === 'live' || t.status === 'scheduled'),
    [tournaments]
  )

  if (loading) {
    return (
      <div className="app">
        <div className="card">
          <p>Загрузка турниров...</p>
        </div>
      </div>
    )
  }

  const displayName = me?.user?.firstName || WebApp.initDataUnsafe?.user?.first_name || 'гость'
  const roleLabel =
    me?.role === 'owner'
      ? 'Владелец платформы'
      : me?.role === 'admin'
      ? 'Администратор'
      : me?.role === 'banned'
      ? 'Доступ ограничен'
      : me?.authenticated
      ? 'Участник'
      : 'Гость (открыто вне Telegram)'

  return (
    <div className="app">
      {notice && <div className="toast">{notice}</div>}

      {error && (
        <div className="error-box">
          <span>{error}</span>
          <button onClick={() => setError(null)}>×</button>
        </div>
      )}

      {/* ГЛАВНАЯ */}
      {tab === 'home' && (
        <>
          <div className="hero-card">
            <h1>Привет, {displayName}! 👋</h1>
            <p className="role-pill">{roleLabel}</p>
          </div>

          {announcements.length > 0 && (
            <div className="card ann-card">
              <p className="ann-title">📣 Объявления</p>
              {announcements.slice(0, 3).map((a) => (
                <div key={a.id} className="ann-item">
                  <p>{a.text}</p>
                  <p className="hint">{formatDate(a.createdAt)}</p>
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <p><strong>Актуальные турниры:</strong> {activeTournaments.length}</p>
            <p className="hint">Список обновляется в реальном времени.</p>
          </div>

          {activeTournaments.length > 0 ? (
            <div className="card highlight-card">
              <p><strong>Ближайший турнир:</strong></p>
              <p className="tournament-title">{activeTournaments[0].title}</p>
              <p className="hint">
                {GAME_LABELS[activeTournaments[0].gameType]} · {STATUS_LABELS[activeTournaments[0].status]} · Участников: {activeTournaments[0].participantsCount ?? 0}
              </p>
              <button className="primary-btn" onClick={() => setTab('tournaments')}>
                Перейти к турнирам
              </button>
            </div>
          ) : (
            <div className="card">
              <p>Пока нет активных турниров.</p>
            </div>
          )}
        </>
      )}

      {/* ТУРНИРЫ */}
      {tab === 'tournaments' && (
        <>
          <div className="row-between">
            <h1>Турниры</h1>
            {me?.isOwner && (
              <button className="orange-btn small" onClick={() => setShowCreate((v) => !v)}>
                + Создать
              </button>
            )}
          </div>

          {me?.role === 'banned' && (
            <div className="card">
              <p>Ваш доступ к платформе ограничен владельцем.</p>
            </div>
          )}

          {!me?.authenticated && (
            <div className="card">
              <p>Откройте приложение через кнопку в Telegram-боте, чтобы участвовать в турнирах.</p>
            </div>
          )}

          {showCreate && me?.isOwner && (
            <form className="card form" onSubmit={handleCreate}>
              <h2>Новый турнир</h2>
              <label>
                Название
                <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Например: Колесо удачи" />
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
                <textarea value={newDesc} onChange={(e) => setNewDesc(e.target.value)} rows={2} />
              </label>
              <label>
                Правила
                <textarea value={newRules} onChange={(e) => setNewRules(e.target.value)} rows={2} />
              </label>
              <label>
                Время начала
                <input type="datetime-local" value={newStartAt} onChange={(e) => setNewStartAt(e.target.value)} />
              </label>
              <label>
                Статус при создании
                <select value={newStatus} onChange={(e) => setNewStatus(e.target.value as Tournament['status'])}>
                  <option value="draft">Черновик (скрыт)</option>
                  <option value="scheduled">Запланирован</option>
                  <option value="open">Открыт для участия</option>
                </select>
              </label>
              <div className="row-gap">
                <button type="submit" className="primary-btn">Создать</button>
                <button type="button" className="secondary-btn" onClick={() => setShowCreate(false)}>Отмена</button>
              </div>
            </form>
          )}

          {tournaments.length === 0 && me?.authenticated && (
            <div className="card"><p>Турниров пока нет.</p></div>
          )}

          {tournaments.map((t) => (
            <div key={t.id} className="card tournament-card">
              <div className="row-between">
                <strong className="tournament-title">{t.title}</strong>
                <span className={`badge status-${t.status}`}>{STATUS_LABELS[t.status]}</span>
              </div>

              <p className="hint">
                {GAME_LABELS[t.gameType]} · Старт: {formatDate(t.startAt)} · Участников: <strong>{t.participantsCount ?? t.participants.length}</strong>
              </p>

              {t.description && <p className="desc">{t.description}</p>}

              {t.participantsInfo && t.participantsInfo.length > 0 && (
                <div className="participants-row">
                  {t.participantsInfo.slice(0, 5).map((p) => (
                    <div key={p.id} className="participant-chip" title={p.username ? '@' + p.username : p.firstName}>
                      <span className="avatar">{initials(p.firstName)}</span>
                      <span className="pname">{p.firstName}</span>
                    </div>
                  ))}
                  {t.participantsInfo.length > 5 && (
                    <span className="more-participants">+{t.participantsInfo.length - 5}</span>
                  )}
                </div>
              )}

              <div className="row-gap wrap" style={{ marginTop: 10 }}>
                <button className="secondary-btn small-flex" onClick={() => setSelectedId(t.id)}>
                  Открыть комнату
                </button>

                {me?.authenticated && me.role !== 'banned' && (t.status === 'open' || t.status === 'scheduled') && (
                  t.joined ? (
                    <button className="warning-btn small-flex" onClick={() => handleLeave(t.id)}>Выйти</button>
                  ) : (
                    <button className="green-btn small-flex" onClick={() => handleJoin(t.id)}>Вступить</button>
                  )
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
              <span className="avatar big">{initials(displayName)}</span>
              <div>
                <p><strong>{displayName}</strong></p>
                <p className="hint">{roleLabel}</p>
              </div>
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

          {ownerSection === 'main' && (
            <>
              <div className="card highlight-card">
                <p>Владелец: <strong>@Dimo0nchik</strong> (ID {me.ownerId})</p>
                <p className="hint">Турниров: {tournaments.length}</p>
              </div>
              <button className="orange-btn" onClick={() => { setTab('tournaments'); setShowCreate(true) }}>
                + Создать турнир
              </button>
            </>
          )}

          {ownerSection === 'announcements' && (
            <>
              <form className="card form" onSubmit={handleCreateAnnouncement}>
                <h2>Новое объявление</h2>
                <label>
                  Текст
                  <textarea value={annText} onChange={(e) => setAnnText(e.target.value)} rows={2} placeholder="Например: Сегодня стартует турнир..." />
                </label>
                <button type="submit" className="primary-btn">Опубликовать</button>
              </form>
              {announcements.map((a) => (
                <div key={a.id} className="card">
                  <div className="row-between">
                    <p>{a.text}</p>
                    <button className="small-btn danger" onClick={() => handleDeleteAnnouncement(a.id)}>×</button>
                  </div>
                  <p className="hint">{formatDate(a.createdAt)}</p>
                </div>
              ))}
            </>
          )}

          {ownerSection === 'users' && (
            <>
              <form
                className="card row-gap"
                onSubmit={(e) => { e.preventDefault(); loadOwnerUsers(ownerQuery) }}
              >
                <input
                  className="input-flex"
                  value={ownerQuery}
                  onChange={(e) => setOwnerQuery(e.target.value)}
                  placeholder="ID, @username или имя"
                />
                <button type="submit" className="primary-btn small">Найти</button>
              </form>
              {ownerUsers.map((u) => (
                <div key={u.id} className="card user-row">
                  <div className="row-between">
                    <div>
                      <p><strong>{u.firstName} {u.lastName}</strong></p>
                      <p className="hint">
                        {u.username ? '@' + u.username + ' · ' : ''}ID {u.id}
                        {u.isOwner ? ' · Владелец' : ''}
                      </p>
                    </div>
                    {!u.isOwner && (
                      u.banned ? (
                        <button className="small-btn" onClick={() => handleBan(u.id, false)}>Разбанить</button>
                      ) : (
                        <button className="small-btn danger" onClick={() => handleBan(u.id, true)}>Забанить</button>
                      )
                    )}
                  </div>
                </div>
              ))}
            </>
          )}

          {ownerSection === 'audit' && (
            <>
              <button className="secondary-btn" onClick={loadAudit} style={{ marginBottom: 10 }}>Обновить журнал</button>
              {auditLog.length === 0 && <div className="card"><p className="hint">Пока нет записей.</p></div>}
              {auditLog.map((a) => (
                <div key={a.id} className="card audit-row">
                  <p><strong>{ACTION_LABELS[a.action] || a.action}</strong></p>
                  <p className="hint">Кто: ID {a.actorId} · {formatDate(a.createdAt)}</p>
                  {Object.keys(a.details || {}).length > 0 && (
                    <p className="hint">Детали: {JSON.stringify(a.details)}</p>
                  )}
                </div>
              ))}
            </>
          )}
        </>
      )}

      {/* КОМНАТА ТУРНИРА */}
      {selectedTournament && (
        <div className="modal-backdrop" onClick={() => setSelectedId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2>{selectedTournament.title}</h2>
              <button className="close-btn" onClick={() => setSelectedId(null)}>×</button>
            </div>

            <div className="row-gap wrap" style={{ marginBottom: 10 }}>
              <span className={`badge status-${selectedTournament.status}`}>{STATUS_LABELS[selectedTournament.status]}</span>
              <span className="badge badge-purple">{GAME_LABELS[selectedTournament.gameType]}</span>
            </div>

            <p className="hint">Старт: {formatDate(selectedTournament.startAt)}</p>
            {selectedTournament.description && <p className="desc">{selectedTournament.description}</p>}
            {selectedTournament.rules && (
              <div className="rules-box">
                <strong>Правила:</strong>
                <p>{selectedTournament.rules}</p>
              </div>
            )}

            <div className="participants-box">
              <p><strong>Участники ({selectedTournament.participantsInfo?.length ?? 0}):</strong></p>
              {selectedTournament.participantsInfo && selectedTournament.participantsInfo.length > 0 ? (
                <div className="participants-list">
                  {selectedTournament.participantsInfo.map((p) => (
                    <div key={p.id} className="participant-row">
                      <span className="avatar">{initials(p.firstName)}</span>
                      <span>{p.firstName}</span>
                      {p.username && <span className="hint">@{p.username}</span>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="hint">Пока никто не вступил. Будьте первым!</p>
              )}
            </div>

            {me?.authenticated && me.role !== 'banned' && (selectedTournament.status === 'open' || selectedTournament.status === 'scheduled') && (
              <div style={{ marginTop: 12 }}>
                {selectedTournament.joined ? (
                  <button className="warning-btn" onClick={() => handleLeave(selectedTournament.id)}>Выйти из турнира</button>
                ) : (
                  <button className="green-btn" onClick={() => handleJoin(selectedTournament.id)}>Вступить в турнир</button>
                )}
              </div>
            )}

            {selectedTournament.status === 'live' && (
              <div style={{ marginTop: 12 }}>
                {selectedTournament.joined || selectedTournament.canManage ? (
                  <button className="green-btn" onClick={() => setGameId(selectedTournament.id)}>
                    🎮 Войти за стол
                  </button>
                ) : (
                  <p className="hint">Турнир идёт, но вы не участвуете в нём.</p>
                )}
              </div>
            )}

            {selectedTournament.canManage && (
              <div className="manage-box">
                <p className="hint"><strong>Управление турниром:</strong></p>
                <div className="row-gap wrap">
                  {selectedTournament.status !== 'open' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'open')}>Открыть запись</button>
                  )}
                  {selectedTournament.status !== 'live' && selectedTournament.status !== 'finished' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'live')}>Запустить</button>
                  )}
                  {selectedTournament.status !== 'finished' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'finished')}>Завершить</button>
                  )}
                  {selectedTournament.status !== 'cancelled' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'cancelled')}>Отменить</button>
                  )}
                  {me?.isOwner && (
                    <button className="small-btn danger" onClick={() => handleDelete(selectedTournament.id)}>Удалить</button>
                  )}
                </div>
              </div>
            )}

            {me?.isOwner && (
              <div className="manage-box">
                <p className="hint"><strong>Администраторы турнира:</strong></p>
                {(selectedTournament.adminsInfo || []).length > 0 ? (
                  <div className="participants-list">
                    {selectedTournament.adminsInfo!.map((a) => (
                      <div key={a.id} className="participant-row">
                        <span className="avatar">{initials(a.firstName)}</span>
                        <span>{a.firstName}</span>
                        {a.username && <span className="hint">@{a.username}</span>}
                        <button className="small-btn danger" onClick={() => handleRemoveAdmin(selectedTournament.id, a.id)}>Снять</button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="hint">Админы не назначены.</p>
                )}
                <div className="row-gap" style={{ marginTop: 8 }}>
                  <input
                    className="input-flex"
                    value={adminQuery}
                    onChange={(e) => setAdminQuery(e.target.value)}
                    placeholder="ID или @username"
                  />
                  <button className="primary-btn small" onClick={() => handleAddAdmin(selectedTournament.id)}>Назначить</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ИГРОВОЙ ЭКРАН (ЗАГЛУШКА) */}
      {gameTournament && (
        <div className="modal-backdrop" onClick={() => setGameId(null)}>
          <div className="modal-sheet game-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2>{gameTournament.title}</h2>
              <button className="close-btn" onClick={() => setGameId(null)}>×</button>
            </div>
            <p className="hint">Стол · {GAME_LABELS[gameTournament.gameType]}</p>

            <div className="game-stage">
              {gameTournament.gameType === 'wheel' ? (
                <div className="wheel">
                  <div className="wheel-center">🎯</div>
                </div>
              ) : (
                <div className="poker-cards">
                  <span className="pcard">🂡</span>
                  <span className="pcard">🂢</span>
                  <span className="pcard">🂣</span>
                  <span className="pcard">🂤</span>
                  <span className="pcard">🂥</span>
                </div>
              )}
              <p className="hint" style={{ textAlign: 'center', marginTop: 10 }}>
                Игровой экран в разработке. Здесь скоро появится запуск раунда и определение победителя.
              </p>
            </div>

            <div className="participants-box">
              <p><strong>За столом ({gameTournament.participantsInfo?.length ?? 0}):</strong></p>
              <div className="participants-list">
                {(gameTournament.participantsInfo || []).map((p) => (
                  <div key={p.id} className="participant-row">
                    <span className="avatar">{initials(p.firstName)}</span>
                    <span>{p.firstName}</span>
                    {p.username && <span className="hint">@{p.username}</span>}
                  </div>
                ))}
              </div>
            </div>

            <button className="secondary-btn" style={{ marginTop: 12 }} onClick={() => setGameId(null)}>
              Покинуть стол
            </button>
          </div>
        </div>
      )}

      {/* НИЖНЯЯ НАВИГАЦИЯ */}
      <nav className="bottom-nav">
        <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}>Главная</button>
        <button className={tab === 'tournaments' ? 'active' : ''} onClick={() => setTab('tournaments')}>Турниры</button>
        <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>Профиль</button>
        {me?.isOwner && (
          <button className={tab === 'owner' ? 'active' : ''} onClick={() => setTab('owner')}>Владелец</button>
        )}
      </nav>
    </div>
  )
}

export default App
