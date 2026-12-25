import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { createClient, type Session } from '@supabase/supabase-js'
import {
  AlertCircle, ArrowDownUp, CalendarDays, Check, CheckCircle2, ChevronDown, CircleUserRound,
  Clipboard, Clock3, FileText, LogOut, MessageCircle, PackageCheck, Plus, Save, Scissors,
  Search, Settings2, Shirt, Trash2, UserRound, X,
} from 'lucide-react'
import type { Client, Complexity, Order, OrderItem, OrderStatus, Profile, ScheduleDay, Service } from './lib/types'
import { adjustedMinutes, adjustedPriceCents, itemTotalCents, orderTotalCents } from './lib/pricing'
import { estimateCompletion } from './lib/estimate'
import { addDays, dateInTimeZone, formatDate } from './lib/dates'
import { confirmationMessage, pickupMessage, whatsappUrl } from './lib/messages'
import { displayMoneyInput, formatMoney, parseMoney } from './lib/money'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const supabaseUrlIsValid = (() => {
  if (!supabaseUrl) return false
  try {
    const parsed = new URL(supabaseUrl)
    return ['http:', 'https:'].includes(parsed.protocol) && Boolean(parsed.hostname)
  } catch { return false }
})()
const supabaseConfigMessage = !supabaseUrl
  ? 'Preencha VITE_SUPABASE_URL com o Project URL mostrado em Connect no painel Supabase.'
  : !supabaseUrlIsValid
    ? 'VITE_SUPABASE_URL precisa ser uma URL completa, começando com https://. Copie o Project URL em Connect no painel Supabase.'
    : !supabaseKey
      ? 'Preencha VITE_SUPABASE_ANON_KEY com a chave pública publishable ou anon do projeto.'
      : ''
const supabase = !supabaseConfigMessage && supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null
const statuses: OrderStatus[] = ['Novo', 'Em andamento', 'Pronto', 'Entregue', 'Cancelado']
const weekdays = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']
const emptyProfile = (): Profile => ({ user_id: '', tailor_name: '', business_name: '', phone: '', address: '', pix_key: '', timezone: 'America/Manaus' })
const emptyDay = (weekday: number): ScheduleDay => ({ weekday, is_working: false, work_minutes: 0 })

type Data = { profile: Profile; schedule: ScheduleDay[]; closedDates: string[]; clients: Client[]; services: Service[]; orders: Order[] }
type DraftItem = { service_id: string; complexity_id: string; quantity: number; notes: string; snapshot?: OrderItem; unit_minutes_snapshot?: number }
type OrderDraft = {
  id?: string; order_number?: number; client_id: string; client_name: string; client_phone: string
  order_date: string; estimated_completion_date: string; agreed_total: string; status: OrderStatus
  remaining_work_minutes: number; remainingEdited: boolean; queue_priority: number; notes: string; items: DraftItem[]
}
const newDraft = (today: string): OrderDraft => ({
  client_id: '', client_name: '', client_phone: '+55', order_date: today, estimated_completion_date: '', agreed_total: '',
  status: 'Novo', remaining_work_minutes: 0, remainingEdited: false, queue_priority: 0, notes: '', items: [{ service_id: '', complexity_id: '', quantity: 1, notes: '' }],
})

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [data, setData] = useState<Data>({ profile: emptyProfile(), schedule: weekdays.map((_, index) => emptyDay(index)), closedDates: [], clients: [], services: [], orders: [] })
  const [view, setView] = useState<'orders' | 'new' | 'services' | 'profile'>('orders')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('Todos')
  const [dueSort, setDueSort] = useState<'soon' | 'recent'>('soon')
  const [editingService, setEditingService] = useState<Service | null>(null)
  const [serviceForm, setServiceForm] = useState({ name: '', description: '', base_price: '', base_minutes: '60', is_active: true, complexities: [{ name: 'Simples', price_adjustment_kind: 'fixed' as const, price_adjustment: 0, time_adjustment_kind: 'fixed' as const, time_adjustment: 0 }] as Complexity[] })
  const [draft, setDraft] = useState<OrderDraft>(() => newDraft(new Date().toISOString().slice(0, 10)))
  const [message, setMessage] = useState<{ title: string; body: string; phone: string; missing?: string[] } | null>(null)
  const [closedDateInput, setClosedDateInput] = useState('')
  const [profileForm, setProfileForm] = useState<Profile>(emptyProfile())
  const [scheduleForm, setScheduleForm] = useState<ScheduleDay[]>(weekdays.map((_, index) => emptyDay(index)))

  const loadData = useCallback(async () => {
    if (!supabase || !session) return
    setLoading(true); setError('')
    try {
      const [profileRes, scheduleRes, closedRes, clientsRes, servicesRes, complexitiesRes, ordersRes, itemsRes] = await Promise.all([
        supabase.from('tailor_profiles').select('*').maybeSingle(),
        supabase.from('business_schedule').select('*').order('weekday'),
        supabase.from('closed_dates').select('closed_on').order('closed_on'),
        supabase.from('clients').select('*').order('name'),
        supabase.from('services').select('*').order('name'),
        supabase.from('complexity_options').select('*').order('sort_order'),
        supabase.from('orders').select('*, clients(name, phone)').order('order_number', { ascending: false }),
        supabase.from('order_items').select('*').order('created_at'),
      ])
      const result = [profileRes, scheduleRes, closedRes, clientsRes, servicesRes, complexitiesRes, ordersRes, itemsRes].find(item => item.error)
      if (result?.error) throw result.error
      const schedule = weekdays.map((_, index) => (scheduleRes.data ?? []).find(day => day.weekday === index) ?? emptyDay(index)) as ScheduleDay[]
      const services = (servicesRes.data ?? []).map(service => ({ ...service, complexity_options: (complexitiesRes.data ?? []).filter(option => option.service_id === service.id) })) as Service[]
      const items = (itemsRes.data ?? []) as OrderItem[]
      const orders = (ordersRes.data ?? []).map(raw => {
        const row = raw as Order & { clients?: { name: string; phone: string } | null }
        return { ...row, client_name: row.clients?.name ?? 'Cliente', client_phone: row.clients?.phone ?? '', items: items.filter(item => item.order_id === row.id) }
      }) as Order[]
      const profile = (profileRes.data as Profile | null) ?? { ...emptyProfile(), user_id: session.user.id }
      const next: Data = { profile, schedule, closedDates: (closedRes.data ?? []).map(row => row.closed_on), clients: (clientsRes.data ?? []) as Client[], services, orders }
      setData(next); setProfileForm(profile); setScheduleForm(schedule)
    } catch (err) { setError(errorText(err)) }
    finally { setLoading(false) }
  }, [session])

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data: result }) => { setSession(result.session); setAuthReady(true) })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, current) => { setSession(current); setAuthReady(true) })
    return () => listener.subscription.unsubscribe()
  }, [])
  useEffect(() => { if (session) void loadData() }, [session, loadData])

  const today = useMemo(() => dateInTimeZone(new Date(), data.profile.timezone || 'America/Manaus'), [data.profile.timezone])
  const draftItems = useMemo(() => draft.items.map(item => {
    const service = data.services.find(option => option.id === item.service_id)
    const complexity = service?.complexity_options?.find(option => option.id === item.complexity_id)
    const useSnapshot = item.snapshot && item.snapshot.service_id === item.service_id && (item.snapshot.complexity_id ?? '') === item.complexity_id
    const unit = useSnapshot ? item.snapshot!.unit_price_cents : service && complexity ? adjustedPriceCents(service.base_price_cents, complexity) : 0
    const unitMinutes = useSnapshot ? item.unit_minutes_snapshot ?? 0 : service && complexity ? adjustedMinutes(service.base_minutes, complexity) : 0
    return { ...item, service, complexity, unit_price_cents: unit, estimated_minutes: unitMinutes * Math.max(0, item.quantity), service_name: useSnapshot ? item.snapshot!.service_name : service?.name ?? '', complexity_name: useSnapshot ? item.snapshot!.complexity_name : complexity?.name ?? '' }
  }), [draft.items, data.services])
  const calculatedTotal = useMemo(() => orderTotalCents(draftItems.map(item => ({ unit_price_cents: item.unit_price_cents, quantity: item.quantity }))), [draftItems])
  const estimatedMinutes = useMemo(() => draftItems.reduce((sum, item) => sum + item.estimated_minutes, 0), [draftItems])
  const suggestion = useMemo(() => estimateCompletion({
    startDate: today, workMinutes: estimatedMinutes, newPriority: draft.queue_priority, schedule: data.schedule, closedDates: data.closedDates,
    existingOrders: data.orders, excludeOrderId: draft.id,
  }), [today, estimatedMinutes, draft.queue_priority, data.schedule, data.closedDates, data.orders, draft.id])

  const setTab = (target: typeof view) => { setView(target); setError(''); setNotice('') }
  const beginNewOrder = () => { setDraft(newDraft(today)); setView('new'); setNotice(''); setError('') }
  const beginEditOrder = (order: Order) => {
    setDraft({
      id: order.id, order_number: order.order_number, client_id: order.client_id, client_name: order.client_name ?? '', client_phone: order.client_phone ?? '',
      order_date: order.order_date, estimated_completion_date: order.estimated_completion_date ?? '', agreed_total: displayMoneyInput(order.agreed_total_cents), status: order.status,
      remaining_work_minutes: order.remaining_work_minutes, remainingEdited: true, queue_priority: order.queue_priority, notes: order.notes ?? '',
      items: (order.items ?? []).map(item => ({ service_id: item.service_id ?? '', complexity_id: item.complexity_id ?? '', quantity: item.quantity, notes: item.notes ?? '', snapshot: item, unit_minutes_snapshot: Math.round(item.estimated_minutes / item.quantity) })),
    })
    setView('new'); setNotice(''); setError('')
  }

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!supabase) return
    const form = new FormData(event.currentTarget)
    setLoading(true); setError('')
    const { error: authError } = await supabase.auth.signInWithPassword({ email: String(form.get('email')), password: String(form.get('password')) })
    if (authError) setError('Não foi possível entrar. Confira e-mail e senha.')
    setLoading(false)
  }

  const saveService = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!supabase || !session) return
    if (!serviceForm.name.trim() || serviceForm.complexities.length === 0 || serviceForm.complexities.some(option => !option.name.trim())) { setError('Informe o nome do serviço e pelo menos uma complexidade.'); return }
    setLoading(true); setError(''); setNotice('')
    try {
      const row = { id: editingService?.id, user_id: session.user.id, name: serviceForm.name.trim(), description: serviceForm.description.trim() || null, base_price_cents: parseMoney(serviceForm.base_price), base_minutes: Math.max(0, Number(serviceForm.base_minutes) || 0), is_active: serviceForm.is_active }
      const { data: saved, error: saveError } = await supabase.from('services').upsert(row).select().single()
      if (saveError) throw saveError
      const options = serviceForm.complexities.map((option, index) => ({ ...option, id: option.id, service_id: saved.id, user_id: session.user.id, sort_order: index }))
      const { data: savedOptions, error: optionError } = await supabase.from('complexity_options').upsert(options).select('id')
      if (optionError) throw optionError
      const retained = (savedOptions ?? []).map(option => option.id as string)
      const removedOptionIds = (editingService?.complexity_options ?? []).flatMap(option => option.id ? [option.id] : []).filter(id => !retained.includes(id))
      if (removedOptionIds.length) {
        const { error: detachError } = await supabase.from('order_items').update({ complexity_id: null }).in('complexity_id', removedOptionIds)
        if (detachError) throw detachError
      }
      let removal = supabase.from('complexity_options').delete().eq('service_id', saved.id)
      if (retained.length) removal = removal.not('id', 'in', `(${retained.join(',')})`)
      const { error: removeError } = await removal
      if (removeError) throw removeError
      setNotice('Serviço salvo.'); setEditingService(null); setServiceForm(defaultServiceForm()); await loadData()
    } catch (err) { setError(errorText(err)) }
    finally { setLoading(false) }
  }

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!supabase || !session) return
    setLoading(true); setError(''); setNotice('')
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone: profileForm.timezone }).format()
      const profileRow = { ...profileForm, user_id: session.user.id }
      const { error: profileError } = await supabase.from('tailor_profiles').upsert(profileRow)
      if (profileError) throw profileError
      const scheduleRows = scheduleForm.map(day => ({ ...day, user_id: session.user.id }))
      const { error: scheduleError } = await supabase.from('business_schedule').upsert(scheduleRows, { onConflict: 'user_id,weekday' })
      if (scheduleError) throw scheduleError
      setNotice('Perfil e horário de trabalho salvos.'); await loadData()
    } catch (err) { setError(errorText(err)) }
    finally { setLoading(false) }
  }

  const addClosedDate = async () => {
    if (!supabase || !session || !closedDateInput) return
    setLoading(true); setError('')
    const { error: saveError } = await supabase.from('closed_dates').upsert({ user_id: session.user.id, closed_on: closedDateInput })
    if (saveError) setError(errorText(saveError)); else { setClosedDateInput(''); await loadData() }
    setLoading(false)
  }
  const removeClosedDate = async (date: string) => {
    if (!supabase) return
    const { error: removeError } = await supabase.from('closed_dates').delete().eq('closed_on', date)
    if (removeError) setError(errorText(removeError)); else await loadData()
  }

  const saveOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!supabase || !session) return
    setError(''); setNotice('')
    if (!draft.client_id && !draft.client_name.trim()) { setError('Selecione um cliente ou informe o nome do novo cliente.'); return }
    if (draft.items.length === 0 || draftItems.some(item => !item.service_id || !item.complexity_id || !Number.isInteger(item.quantity) || item.quantity < 1)) { setError('Adicione ao menos um item válido ao pedido.'); return }
    const agreed = draft.agreed_total.trim() ? parseMoney(draft.agreed_total) : calculatedTotal
    if (draft.agreed_total.trim() && !/^\d+(?:[.,]\d{0,2})?$/.test(draft.agreed_total.trim())) { setError('Informe um valor final válido, sem valor negativo.'); return }
    setLoading(true)
    try {
      let clientId = draft.client_id
      let clientName = draft.client_name.trim()
      let clientPhone = addCountryCode(draft.client_phone)
      if (!clientId) {
        if (clientPhone && !validPhone(clientPhone)) throw new Error('Confira o WhatsApp. Use o código do país, como +55 92 99999-9999.')
        const { data: client, error: clientError } = await supabase.from('clients').insert({ user_id: session.user.id, name: clientName, phone: clientPhone }).select().single()
        if (clientError) throw clientError
        clientId = client.id; clientName = client.name; clientPhone = client.phone
      } else {
        const client = data.clients.find(row => row.id === clientId)
        if (client) { clientName = client.name; clientPhone = client.phone }
      }
      const orderValues = {
        user_id: session.user.id, client_id: clientId, order_date: draft.id ? draft.order_date : today,
        estimated_completion_date: draft.estimated_completion_date || suggestion.date || null, calculated_total_cents: calculatedTotal, agreed_total_cents: agreed,
        status: draft.status, remaining_work_minutes: Math.max(0, draft.remainingEdited ? Number(draft.remaining_work_minutes) : estimatedMinutes),
        queue_priority: Math.max(0, Number(draft.queue_priority) || 0), notes: draft.notes.trim(),
      }
      let savedOrder: Order
      if (draft.id) {
        const { data: updated, error: updateError } = await supabase.from('orders').update(orderValues).eq('id', draft.id).select().single()
        if (updateError) throw updateError
        savedOrder = updated as Order
        const { error: deleteError } = await supabase.from('order_items').delete().eq('order_id', draft.id)
        if (deleteError) throw deleteError
      } else {
        const { data: inserted, error: insertError } = await supabase.from('orders').insert(orderValues).select().single()
        if (insertError) throw insertError
        savedOrder = inserted as Order
      }
      const itemRows = draftItems.map(item => ({
        user_id: session.user.id, order_id: savedOrder.id, service_id: item.service_id || null, complexity_id: item.complexity_id || null,
        service_name: item.service_name, complexity_name: item.complexity_name, unit_price_cents: item.unit_price_cents,
        quantity: item.quantity, estimated_minutes: item.estimated_minutes, notes: item.notes.trim(),
      }))
      const { error: itemError } = await supabase.from('order_items').insert(itemRows)
      if (itemError) throw itemError
      savedOrder = { ...savedOrder, client_name: clientName, client_phone: clientPhone, items: itemRows as OrderItem[] }
      setDraft({ ...draft, id: savedOrder.id, order_number: savedOrder.order_number, client_id: clientId, client_name: clientName, client_phone: clientPhone, agreed_total: displayMoneyInput(agreed), estimated_completion_date: draft.estimated_completion_date || suggestion.date || '', remaining_work_minutes: orderValues.remaining_work_minutes, remainingEdited: true })
      setNotice(draft.id ? 'Pedido atualizado. A mensagem abaixo usa os dados salvos.' : 'Pedido salvo. A mensagem abaixo usa os dados salvos.')
      await loadData()
      const savedProfile = data.profile
      setMessage({ title: 'Confirmação do pedido', body: confirmationMessage(savedOrder, itemRows as OrderItem[], savedProfile), phone: clientPhone, missing: [...(!validPhone(clientPhone) ? ['WhatsApp válido com código do país do cliente'] : []), ...(!savedProfile.pix_key ? ['chave Pix no perfil do ateliê'] : [])] })
    } catch (err) { setError(errorText(err)) }
    finally { setLoading(false) }
  }

  const setOrderStatus = async (order: Order, status: OrderStatus) => {
    if (!supabase) return
    if (status === 'Cancelado' && !window.confirm(`Cancelar o pedido #${order.order_number}? Ele continuará no histórico.`)) return
    setError('')
    const { error: statusError } = await supabase.from('orders').update({ status }).eq('id', order.id)
    if (statusError) setError(errorText(statusError)); else { setNotice(status === 'Pronto' ? 'Pedido marcado como pronto.' : `Status do pedido #${order.order_number} atualizado.`); await loadData() }
  }

  const saveQueue = async (order: Order, remaining: string, priority: string) => {
    if (!supabase) return
    const { error: queueError } = await supabase.from('orders').update({ remaining_work_minutes: Math.max(0, Number(remaining) || 0), queue_priority: Math.max(0, Number(priority) || 0) }).eq('id', order.id)
    if (queueError) setError(errorText(queueError)); else { setNotice('Fila de trabalho atualizada.'); await loadData() }
  }

  const sendMessage = (content: { title: string; body: string; phone: string }) => setMessage(content)
  const filteredOrders = useMemo(() => data.orders.filter(order => {
    const query = search.trim().toLocaleLowerCase('pt-BR')
    const matchesQuery = !query || order.client_name?.toLocaleLowerCase('pt-BR').includes(query) || String(order.order_number).includes(query)
    return matchesQuery && (statusFilter === 'Todos' || order.status === statusFilter)
  }).sort((a, b) => {
    const left = a.estimated_completion_date ?? '9999-12-31'; const right = b.estimated_completion_date ?? '9999-12-31'
    return dueSort === 'soon' ? left.localeCompare(right) : right.localeCompare(left)
  }), [data.orders, search, statusFilter, dueSort])

  if (!supabase) return <SetupScreen message={supabaseConfigMessage} />
  if (!authReady) return <Centered><Spinner />Carregando acesso…</Centered>
  if (!session) return <LoginScreen onSubmit={signIn} loading={loading} error={error} />

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup"><div className="brand-mark"><Scissors size={22} /></div><div><p className="eyebrow">GESTÃO DO ATELIÊ</p><strong>{data.profile.business_name || 'Meu ateliê'}</strong></div></div>
        <div className="topbar-actions"><span className="online-pill"><span />Dados sincronizados</span><button className="icon-button" onClick={() => supabase.auth.signOut()} aria-label="Sair"><LogOut size={19} /></button></div>
      </header>
      <div className="workspace">
        <aside className="sidebar">
          <p className="eyebrow nav-label">MENU PRINCIPAL</p>
          <NavButton active={view === 'orders'} icon={<PackageCheck size={20} />} label="Pedidos" onClick={() => setTab('orders')} />
          <NavButton active={view === 'new'} icon={<Plus size={20} />} label="Novo pedido" onClick={beginNewOrder} />
          <NavButton active={view === 'services'} icon={<Shirt size={20} />} label="Serviços e preços" onClick={() => setTab('services')} />
          <NavButton active={view === 'profile'} icon={<Settings2 size={20} />} label="Perfil do alfaiate" onClick={() => setTab('profile')} />
          <div className="sidebar-note"><div className="note-icon"><CalendarDays size={18} /></div><strong>Agenda do ateliê</strong><p>As datas são estimativas calculadas pela sua capacidade de trabalho.</p></div>
          <div className="sidebar-user"><div className="avatar"><CircleUserRound size={21} /></div><div><strong>{data.profile.tailor_name || session.user.email}</strong><span>Conta do ateliê</span></div></div>
        </aside>
        <main className="main-content">
          {error && <Notice kind="error" message={error} onClose={() => setError('')} />}
          {notice && <Notice kind="success" message={notice} onClose={() => setNotice('')} />}
          {loading && <div className="sync-line"><Spinner /> Salvando e sincronizando…</div>}
          {view === 'orders' && <OrdersPage orders={filteredOrders} allOrders={data.orders} today={today} search={search} setSearch={setSearch} statusFilter={statusFilter} setStatusFilter={setStatusFilter} dueSort={dueSort} setDueSort={setDueSort} onNew={beginNewOrder} onEdit={beginEditOrder} onStatus={setOrderStatus} onPickup={(order) => sendMessage({ title: `Retirada do pedido #${order.order_number}`, body: pickupMessage(order, data.profile), phone: order.client_phone ?? '' })} onQueue={saveQueue} />}
          {view === 'new' && <NewOrderPage draft={draft} setDraft={setDraft} clients={data.clients} services={data.services} draftItems={draftItems} calculatedTotal={calculatedTotal} estimatedMinutes={estimatedMinutes} suggestion={suggestion} today={today} onSubmit={saveOrder} onCancel={() => { setView('orders'); setMessage(null) }} onMessage={() => {
            if (!draft.id) { setError('Salve o pedido antes de gerar a mensagem.'); return }
            if (!draft.client_phone || !validPhone(draft.client_phone)) { setError('Cadastre um WhatsApp válido com código do país para gerar a mensagem.'); return }
            if (!data.profile.pix_key) { setError('Cadastre a chave Pix no Perfil do alfaiate antes de gerar esta mensagem.'); return }
            const order = data.orders.find(row => row.id === draft.id)
            if (!order) { setError('Salve novamente para usar a versão atual do pedido.'); return }
            setMessage({ title: 'Confirmação do pedido salvo', body: confirmationMessage(order, order.items ?? [], data.profile), phone: order.client_phone ?? '', missing: [...(!validPhone(order.client_phone ?? '') ? ['WhatsApp válido com código do país do cliente'] : []), ...(!data.profile.pix_key ? ['chave Pix no perfil do ateliê'] : [])] })
          }} loading={loading} />}
          {view === 'services' && <ServicesPage services={data.services} form={serviceForm} setForm={setServiceForm} editing={editingService} setEditing={setEditingService} onSubmit={saveService} loading={loading} />}
          {view === 'profile' && <ProfilePage profile={profileForm} setProfile={setProfileForm} schedule={scheduleForm} setSchedule={setScheduleForm} closedDates={data.closedDates} closedDate={closedDateInput} setClosedDate={setClosedDateInput} onAddClosed={addClosedDate} onRemoveClosed={removeClosedDate} onSubmit={saveProfile} loading={loading} />}
        </main>
      </div>
      {message && <MessageDialog message={message} onClose={() => setMessage(null)} />}
    </div>
  )
}

function SetupScreen({ message }: { message: string }) {
  return <Centered><div className="login-card"><div className="brand-mark large"><Scissors size={28} /></div><p className="eyebrow">PRIMEIROS PASSOS</p><h1>Conecte seu ateliê</h1><p className="muted">{message}</p><div className="setup-hint">A chave pública anon/publishable é usada no navegador. O banco usa políticas RLS para proteger os dados. Nunca use a chave service_role ou secret no arquivo.</div></div></Centered>
}
function LoginScreen({ onSubmit, loading, error }: { onSubmit: (event: FormEvent<HTMLFormElement>) => void; loading: boolean; error: string }) {
  return <Centered><form className="login-card" onSubmit={onSubmit}><div className="brand-mark large"><Scissors size={28} /></div><p className="eyebrow">BEM-VINDO AO ATELIÊ</p><h1>Entrar na sua conta</h1><p className="muted">Acesse seus clientes e pedidos com segurança.</p>{error && <Notice kind="error" message={error} />}
    <Field label="E-mail"><input name="email" type="email" autoComplete="username" required /></Field><Field label="Senha"><input name="password" type="password" autoComplete="current-password" required /></Field><button className="button primary full" disabled={loading}>{loading ? 'Entrando…' : 'Entrar'}</button><p className="tiny muted center">O cadastro de novas contas é feito pelo administrador do projeto.</p></form></Centered>
}
function Centered({ children }: { children: ReactNode }) { return <div className="centered-page">{children}</div> }
function Spinner() { return <span className="spinner" aria-hidden="true" /> }
function NavButton({ active, icon, label, onClick }: { active: boolean; icon: ReactNode; label: string; onClick: () => void }) { return <button className={`nav-button ${active ? 'active' : ''}`} onClick={onClick}>{icon}<span>{label}</span>{active && <span className="nav-active-dot" />}</button> }
function Notice({ kind, message, onClose }: { kind: 'error' | 'success'; message: string; onClose?: () => void }) { return <div className={`notice ${kind}`}><span>{kind === 'error' ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}</span><p>{message}</p>{onClose && <button onClick={onClose} aria-label="Fechar aviso"><X size={16} /></button>}</div> }
function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) { return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label> }
function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) { return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="muted">{description}</p></div>{action && <div className="heading-action">{action}</div>}</div> }
function StatusBadge({ status }: { status: OrderStatus }) { return <span className={`status-badge ${status.toLowerCase().replace(' ', '-')}`}><i />{status}</span> }

function OrdersPage({ orders, allOrders, today, search, setSearch, statusFilter, setStatusFilter, dueSort, setDueSort, onNew, onEdit, onStatus, onPickup, onQueue }: {
  orders: Order[]; allOrders: Order[]; today: string; search: string; setSearch: (value: string) => void; statusFilter: string; setStatusFilter: (value: string) => void; dueSort: 'soon' | 'recent'; setDueSort: (value: 'soon' | 'recent') => void;
  onNew: () => void; onEdit: (order: Order) => void; onStatus: (order: Order, status: OrderStatus) => void; onPickup: (order: Order) => void; onQueue: (order: Order, remaining: string, priority: string) => void
}) {
  const inProgress = allOrders.filter(order => order.status === 'Novo' || order.status === 'Em andamento').length
  const ready = allOrders.filter(order => order.status === 'Pronto').length
  const thisWeek = allOrders.filter(order => order.estimated_completion_date && order.estimated_completion_date >= today && order.estimated_completion_date <= addDays(today, 7) && order.status !== 'Entregue' && order.status !== 'Cancelado').length
  return <>
    <PageHeading eyebrow="VISÃO GERAL" title="Pedidos do ateliê" description="Acompanhe prazos, clientes e o ritmo do seu trabalho." action={<button className="button primary" onClick={onNew}><Plus size={19} />Novo pedido</button>} />
    <div className="stats-grid"><Stat icon={<Clipboard size={20} />} label="Pedidos ativos" value={String(inProgress)} tone="green" /><Stat icon={<PackageCheck size={20} />} label="Prontos para retirada" value={String(ready)} tone="amber" /><Stat icon={<CalendarDays size={20} />} label="Com prazo nesta semana" value={String(thisWeek)} tone="blue" /></div>
    <section className="panel orders-panel"><div className="panel-heading"><div><h2>Todos os pedidos</h2><p>Consulte e atualize o andamento dos trabalhos.</p></div><span className="record-count">{orders.length} {orders.length === 1 ? 'pedido' : 'pedidos'}</span></div>
      <div className="toolbar"><label className="search-field"><Search size={19} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar cliente ou nº do pedido" /></label><label className="select-filter"><span>Status</span><select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option>Todos</option>{statuses.map(status => <option key={status}>{status}</option>)}</select></label><button className="button secondary compact" onClick={() => setDueSort(dueSort === 'soon' ? 'recent' : 'soon')}><ArrowDownUp size={17} />Prazo {dueSort === 'soon' ? 'mais próximo' : 'mais distante'}</button></div>
      {orders.length === 0 ? <EmptyState icon={<FileText size={25} />} title="Nenhum pedido por aqui" text={allOrders.length ? 'Tente alterar a busca ou o filtro de status.' : 'Quando você registrar um pedido, ele aparecerá nesta lista.'} action={!allOrders.length ? <button className="button primary" onClick={onNew}><Plus size={18} />Criar primeiro pedido</button> : undefined} /> : <div className="order-list">{orders.map(order => <OrderCard key={order.id} order={order} onEdit={onEdit} onStatus={onStatus} onPickup={onPickup} onQueue={onQueue} />)}</div>}
    </section>
  </>
}
function Stat({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string; tone: string }) { return <div className="stat-card"><div className={`stat-icon ${tone}`}>{icon}</div><div><span>{label}</span><strong>{value}</strong></div></div> }
function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) { return <div className="empty-state"><div className="empty-icon">{icon}</div><h3>{title}</h3><p>{text}</p>{action}</div> }

function OrderCard({ order, onEdit, onStatus, onPickup, onQueue }: { order: Order; onEdit: (order: Order) => void; onStatus: (order: Order, status: OrderStatus) => void; onPickup: (order: Order) => void; onQueue: (order: Order, remaining: string, priority: string) => void }) {
  const [remaining, setRemaining] = useState(String(order.remaining_work_minutes)); const [priority, setPriority] = useState(String(order.queue_priority));
  const statusClasses = `order-card ${order.status.toLowerCase().replace(' ', '-')}`
  return <article className={statusClasses}>
    <div className="order-main"><div className="order-number">#{order.order_number}</div><div className="order-client"><strong>{order.client_name}</strong><span>{order.items?.length ?? 0} {(order.items?.length ?? 0) === 1 ? 'item' : 'itens'} · Pedido em {formatDate(order.order_date)}</span></div><div className="order-due"><span>Previsão de conclusão</span><strong>{formatDate(order.estimated_completion_date)}</strong></div><div className="order-total"><span>Valor final</span><strong>{formatMoney(order.agreed_total_cents)}</strong></div><StatusBadge status={order.status} /></div>
    <div className="order-footer"><div className="queue-fields"><label><Clock3 size={15} /><span>Restante</span><input aria-label="Minutos restantes" type="number" min="0" step="15" value={remaining} onChange={event => setRemaining(event.target.value)} /><span>min</span></label><label><span>Prioridade</span><select aria-label="Prioridade da fila" value={priority} onChange={event => setPriority(event.target.value)}><option value="0">Normal</option><option value="1">Alta</option><option value="2">Urgente</option></select></label><button className="text-button" onClick={() => onQueue(order, remaining, priority)}>Salvar fila</button></div>
      <div className="order-actions"><label className="status-select"><span>Status</span><select aria-label="Alterar status" value={order.status} onChange={event => onStatus(order, event.target.value as OrderStatus)}>{statuses.map(status => <option key={status}>{status}</option>)}</select><ChevronDown size={14} /></label>{order.status === 'Pronto' && <button className="button whatsapp small" onClick={() => onPickup(order)}><MessageCircle size={16} />Mensagem de retirada</button>}<button className="button secondary small" onClick={() => onEdit(order)}>Abrir pedido</button></div>
    </div>
  </article>
}

function NewOrderPage({ draft, setDraft, clients, services, draftItems, calculatedTotal, estimatedMinutes, suggestion, today, onSubmit, onCancel, onMessage, loading }: {
  draft: OrderDraft; setDraft: (value: OrderDraft) => void; clients: Client[]; services: Service[]; draftItems: (DraftItem & { service?: Service; complexity?: Complexity; unit_price_cents: number; estimated_minutes: number; service_name: string; complexity_name: string })[];
  calculatedTotal: number; estimatedMinutes: number; suggestion: { date: string | null; reason?: string }; today: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onCancel: () => void; onMessage: () => void; loading: boolean
}) {
  const updateItem = (index: number, patch: Partial<DraftItem>) => setDraft({ ...draft, items: draft.items.map((item, i) => i === index ? { ...item, ...patch } : item) })
  const setClient = (id: string) => {
    const client = clients.find(item => item.id === id)
    setDraft({ ...draft, client_id: id, client_name: client?.name ?? '', client_phone: client?.phone ?? '+55' })
  }
  const addItem = () => setDraft({ ...draft, items: [...draft.items, { service_id: '', complexity_id: '', quantity: 1, notes: '' }] })
  const setService = (index: number, serviceId: string) => {
    const service = services.find(item => item.id === serviceId)
    updateItem(index, { service_id: serviceId, complexity_id: service?.complexity_options?.find(option => option.name.toLocaleLowerCase('pt-BR') === 'simples')?.id ?? service?.complexity_options?.[0]?.id ?? '', snapshot: undefined, unit_minutes_snapshot: undefined })
  }
  return <>
    <PageHeading eyebrow={draft.id ? `PEDIDO #${draft.order_number}` : 'NOVO PEDIDO'} title={draft.id ? 'Editar pedido' : 'Registrar pedido'} description="Escolha o cliente, adicione os serviços e confira a previsão." action={<button className="button secondary" onClick={onCancel}>Voltar para pedidos</button>} />
    <form className="order-form" onSubmit={onSubmit}>
      <div className="form-column">
        <section className="panel form-panel"><div className="section-title"><span className="section-number">01</span><div><h2>Cliente</h2><p>Quem vai receber o serviço?</p></div></div>
          <Field label="Selecionar cliente"><select value={draft.client_id} onChange={event => setClient(event.target.value)}><option value="">Cadastrar um novo cliente neste pedido</option>{clients.map(client => <option value={client.id} key={client.id}>{client.name} · {client.phone}</option>)}</select></Field>
          {!draft.client_id && <div className="field-row"><Field label="Nome do cliente"><input value={draft.client_name} onChange={event => setDraft({ ...draft, client_name: event.target.value })} required placeholder="Ex.: Ana Oliveira" /></Field><Field label="WhatsApp com código do país" hint="Ex.: +55 92 99999-9999 · opcional para salvar, necessário para WhatsApp"><input type="tel" value={draft.client_phone} onChange={event => setDraft({ ...draft, client_phone: normalizePhone(event.target.value) })} onBlur={() => setDraft({ ...draft, client_phone: addCountryCode(draft.client_phone) })} placeholder="+55" /></Field></div>}
          {draft.client_id && <div className="selected-client"><div className="avatar"><UserRound size={20} /></div><div><strong>{draft.client_name}</strong><span>{draft.client_phone || 'Sem WhatsApp cadastrado'}</span></div><button type="button" className="text-button" onClick={() => setClient('')}>Trocar</button></div>}
        </section>
        <section className="panel form-panel"><div className="section-title"><span className="section-number">02</span><div><h2>Serviços do pedido</h2><p>Os valores usam os preços e tempos cadastrados.</p></div></div>
          {draft.items.map((item, index) => {
            const row = draftItems[index]; const service = row.service; const options = service?.complexity_options ?? []
            return <div className="item-editor" key={`${index}-${item.snapshot?.id ?? 'new'}`}><div className="item-editor-title"><strong>Item {String(index + 1).padStart(2, '0')}</strong>{draft.items.length > 1 && <button type="button" className="icon-button danger-icon" onClick={() => setDraft({ ...draft, items: draft.items.filter((_, rowIndex) => rowIndex !== index) })} aria-label="Remover item"><Trash2 size={17} /></button>}</div>
              <div className="field-row three"><Field label="Serviço"><select value={item.service_id} onChange={event => setService(index, event.target.value)} required><option value="">Selecione</option>{item.snapshot && !services.some(s => s.id === item.service_id && s.is_active) && <option value={item.service_id}>{item.snapshot.service_name} (histórico)</option>}{services.filter(s => s.is_active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
                <Field label="Complexidade"><select value={item.complexity_id || (item.snapshot?.complexity_name ? '__snapshot__' : '')} onChange={event => { const value = event.target.value; updateItem(index, value === '__snapshot__' ? { complexity_id: '', snapshot: item.snapshot, unit_minutes_snapshot: item.unit_minutes_snapshot } : { complexity_id: value, snapshot: undefined, unit_minutes_snapshot: undefined }) }} required><option value="">Selecione</option>{item.snapshot && (!item.snapshot.complexity_id || !options.some(o => o.id === item.complexity_id)) && <option value={item.snapshot.complexity_id || '__snapshot__'}>{item.snapshot.complexity_name} (histórico)</option>}{options.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}</select></Field>
                <Field label="Quantidade"><input type="number" min="1" step="1" value={item.quantity} onChange={event => updateItem(index, { quantity: Number(event.target.value), snapshot: item.snapshot, unit_minutes_snapshot: item.unit_minutes_snapshot })} required /></Field></div>
              <Field label="Observações do item"><input value={item.notes} onChange={event => updateItem(index, { notes: event.target.value })} placeholder="Ex.: ajustar a barra em 3 cm" /></Field>
              <div className="item-price"><span>{row.service_name || 'Escolha um serviço'}{row.complexity_name ? ` · ${row.complexity_name}` : ''} × {item.quantity || 0}</span><strong>{formatMoney(itemTotalCents(row.unit_price_cents, Math.max(0, Number(item.quantity) || 0)))}</strong></div>
            </div>
          })}
          <button type="button" className="button secondary add-item" onClick={addItem}><Plus size={18} />Adicionar outro serviço</button>
          {services.filter(s => s.is_active).length === 0 && <p className="inline-warning">Cadastre pelo menos um serviço ativo em “Serviços e preços” para criar um pedido.</p>}
        </section>
        <section className="panel form-panel"><div className="section-title"><span className="section-number">03</span><div><h2>Prazo e valores</h2><p>Você pode ajustar o valor final e a data.</p></div></div>
          <div className="estimate-card"><div className="estimate-icon"><CalendarDays size={20} /></div><div><span>Previsão estimada de conclusão</span><strong>{suggestion.date ? formatDate(suggestion.date) : 'Sem previsão'}</strong><small>{suggestion.reason ?? 'Estimativa baseada nos pedidos ativos e na capacidade configurada.'}</small></div></div>
          <div className="field-row"><Field label="Data prevista combinada"><input type="date" min={today} value={draft.estimated_completion_date || suggestion.date || ''} onChange={event => setDraft({ ...draft, estimated_completion_date: event.target.value })} /><small>Você pode escolher outra data manualmente.</small></Field><Field label="Valor final combinado" hint="Deixe em branco para usar o total calculado"><div className="money-input"><span>R$</span><input inputMode="decimal" value={draft.agreed_total} onChange={event => setDraft({ ...draft, agreed_total: event.target.value })} placeholder={displayMoneyInput(calculatedTotal)} /></div></Field></div>
          <Field label="Observações gerais do pedido"><textarea rows={3} value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} placeholder="Detalhes importantes para a execução…" /></Field>
        </section>
      </div>
      <aside className="summary-column"><div className="panel summary-panel"><div className="summary-head"><div className="summary-icon"><Clipboard size={20} /></div><div><h2>Resumo do pedido</h2><p>Confira antes de salvar.</p></div></div>
        <div className="summary-lines"><div><span>Valor calculado</span><strong>{formatMoney(calculatedTotal)}</strong></div><div className="summary-divider" /><div className="summary-final"><span>Valor final</span><strong>{formatMoney(draft.agreed_total.trim() && /^\d+(?:[.,]\d{0,2})?$/.test(draft.agreed_total.trim()) ? parseMoney(draft.agreed_total) : calculatedTotal)}</strong></div><div><span>Tempo estimado</span><strong>{Math.floor(estimatedMinutes / 60)}h {estimatedMinutes % 60}min</strong></div></div>
        {draft.agreed_total.trim() && parseMoney(draft.agreed_total) !== calculatedTotal && <p className="difference-note">Diferença do combinado: {formatMoney(parseMoney(draft.agreed_total) - calculatedTotal)}</p>}
        <div className="summary-queue"><label>Trabalho restante na fila deste pedido<input type="number" min="0" step="15" value={draft.remainingEdited ? draft.remaining_work_minutes : estimatedMinutes} onChange={event => setDraft({ ...draft, remaining_work_minutes: Number(event.target.value), remainingEdited: true })} /><small>Tempo inicial sugerido: {estimatedMinutes} min.</small></label><label>Prioridade na fila<select value={draft.queue_priority} onChange={event => setDraft({ ...draft, queue_priority: Number(event.target.value) })}><option value="0">Normal · no fim da fila</option><option value="1">Alta</option><option value="2">Urgente</option></select></label></div>
        <p className="estimate-disclaimer"><Clock3 size={15} />A previsão é uma estimativa, não uma garantia. O cálculo considera toda a capacidade de hoje.</p>
        <button className="button primary full save-order" type="submit" disabled={loading || services.filter(s => s.is_active).length === 0}><Save size={18} />{draft.id ? 'Salvar alterações' : 'Salvar pedido'}</button>
        {draft.id && <button type="button" className="button whatsapp full message-button" onClick={onMessage}><MessageCircle size={18} />Prévia da mensagem salva</button>}
        {draft.id && <div className="saved-note"><Check size={16} />A mensagem sempre usa a versão salva do pedido.</div>}
      </div></aside>
    </form>
  </>
}

function ServicesPage({ services, form, setForm, editing, setEditing, onSubmit, loading }: { services: Service[]; form: ReturnType<typeof defaultServiceForm>; setForm: (value: ReturnType<typeof defaultServiceForm>) => void; editing: Service | null; setEditing: (value: Service | null) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; loading: boolean }) {
  const edit = (service: Service) => { setEditing(service); setForm({ name: service.name, description: service.description ?? '', base_price: displayMoneyInput(service.base_price_cents), base_minutes: String(service.base_minutes), is_active: service.is_active, complexities: (service.complexity_options ?? []).map(option => ({ ...option })) }) }
  const reset = () => { setEditing(null); setForm(defaultServiceForm()) }
  const complexityUpdate = (index: number, patch: Partial<Complexity>) => setForm({ ...form, complexities: form.complexities.map((option, i) => i === index ? { ...option, ...patch } : option) })
  return <>
    <PageHeading eyebrow="CATÁLOGO DO ATELIÊ" title="Serviços e preços" description="Organize o que você faz, quanto cobra e o tempo necessário." action={<span className="record-count">{services.filter(s => s.is_active).length} serviços ativos</span>} />
    <div className="service-layout"><section className="panel service-form-panel"><div className="panel-heading"><div><h2>{editing ? 'Editar serviço' : 'Novo serviço'}</h2><p>Preços antigos ficam preservados nos pedidos existentes.</p></div>{editing && <button type="button" className="icon-button" onClick={reset} aria-label="Fechar edição"><X size={18} /></button>}</div>
      <form onSubmit={onSubmit}><Field label="Nome do serviço"><input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} required placeholder="Ex.: Ajuste de calça" /></Field><Field label="Descrição (opcional)"><textarea rows={2} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="Descreva o que está incluído…" /></Field>
        <div className="field-row"><Field label="Preço base"><div className="money-input"><span>R$</span><input inputMode="decimal" value={form.base_price} onChange={event => setForm({ ...form, base_price: event.target.value })} placeholder="0,00" required /></div></Field><Field label="Tempo base"><div className="number-suffix"><input type="number" min="0" step="5" value={form.base_minutes} onChange={event => setForm({ ...form, base_minutes: event.target.value })} required /><span>min</span></div></Field></div>
        <div className="complexity-section"><div className="complexity-heading"><div><h3>Complexidades</h3><p>Ajustes sobre o preço e tempo base.</p></div></div>{form.complexities.map((option, index) => <div className="complexity-editor" key={index}><div className="complexity-top"><Field label="Nome"><input value={option.name} onChange={event => complexityUpdate(index, { name: event.target.value })} required placeholder="Ex.: Simples" /></Field>{form.complexities.length > 1 && <button type="button" className="icon-button danger-icon" aria-label="Remover complexidade" onClick={() => setForm({ ...form, complexities: form.complexities.filter((_, i) => i !== index) })}><Trash2 size={17} /></button>}</div>
            <div className="adjustment-row"><span>Preço</span><select value={option.price_adjustment_kind} onChange={event => complexityUpdate(index, { price_adjustment_kind: event.target.value as 'fixed' | 'percent' })}><option value="fixed">Valor fixo</option><option value="percent">Porcentagem</option></select><input type="number" step="0.01" value={option.price_adjustment_kind === 'fixed' ? option.price_adjustment / 100 : option.price_adjustment} onChange={event => complexityUpdate(index, { price_adjustment: option.price_adjustment_kind === 'fixed' ? Math.round(Number(event.target.value || 0) * 100) : Number(event.target.value || 0) })} aria-label="Ajuste de preço" /><span>{option.price_adjustment_kind === 'fixed' ? 'R$' : '%'}</span></div>
            <div className="adjustment-row"><span>Tempo</span><select value={option.time_adjustment_kind} onChange={event => complexityUpdate(index, { time_adjustment_kind: event.target.value as 'fixed' | 'percent' })}><option value="fixed">Minutos</option><option value="percent">Porcentagem</option></select><input type="number" step="1" value={option.time_adjustment} onChange={event => complexityUpdate(index, { time_adjustment: Number(event.target.value || 0) })} aria-label="Ajuste de tempo" /><span>{option.time_adjustment_kind === 'fixed' ? 'min' : '%'}</span></div>
          </div>)}<button type="button" className="text-button add-complexity" onClick={() => setForm({ ...form, complexities: [...form.complexities, { name: '', price_adjustment_kind: 'fixed', price_adjustment: 0, time_adjustment_kind: 'fixed', time_adjustment: 0 }] })}><Plus size={16} />Adicionar complexidade</button></div>
        <label className="toggle-row"><span><strong>Serviço ativo</strong><small>Serviços inativos não aparecem em novos pedidos.</small></span><input type="checkbox" checked={form.is_active} onChange={event => setForm({ ...form, is_active: event.target.checked })} /></label><button className="button primary full"><Save size={18} />{loading ? 'Salvando…' : editing ? 'Salvar serviço' : 'Cadastrar serviço'}</button>
      </form>
    </section><section className="services-list"><div className="list-heading"><h2>Seus serviços</h2><span>{services.length} cadastrados</span></div>{services.length === 0 ? <div className="panel"><EmptyState icon={<Shirt size={24} />} title="Seu catálogo está vazio" text="Cadastre o primeiro serviço com preço, tempo e níveis de complexidade." /></div> : services.map(service => <article className={`service-card ${service.is_active ? '' : 'inactive'}`} key={service.id}><div className="service-card-head"><div className="service-symbol"><Scissors size={19} /></div><div className="service-title"><h3>{service.name}</h3><span className={service.is_active ? 'active-label' : 'inactive-label'}>{service.is_active ? 'Ativo' : 'Inativo'}</span></div><button className="button secondary small" onClick={() => edit(service)}>Editar</button></div>{service.description && <p className="service-description">{service.description}</p>}<div className="service-details"><div><span>Preço base</span><strong>{formatMoney(service.base_price_cents)}</strong></div><div><span>Tempo base</span><strong>{service.base_minutes} min</strong></div></div><div className="service-complexities"><span>Complexidades</span><div>{(service.complexity_options ?? []).map(option => <span className="complexity-chip" key={option.id}>{option.name} · {adjustmentText(option)}</span>)}</div></div></article>)}</section></div>
  </>
}

function ProfilePage({ profile, setProfile, schedule, setSchedule, closedDates, closedDate, setClosedDate, onAddClosed, onRemoveClosed, onSubmit, loading }: { profile: Profile; setProfile: (value: Profile) => void; schedule: ScheduleDay[]; setSchedule: (value: ScheduleDay[]) => void; closedDates: string[]; closedDate: string; setClosedDate: (value: string) => void; onAddClosed: () => void; onRemoveClosed: (date: string) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; loading: boolean }) {
  const updateDay = (weekday: number, patch: Partial<ScheduleDay>) => setSchedule(schedule.map(day => day.weekday === weekday ? { ...day, ...patch, work_minutes: patch.is_working === false ? 0 : patch.is_working === true && day.work_minutes === 0 ? 480 : patch.work_minutes ?? day.work_minutes } : day))
  return <>
    <PageHeading eyebrow="DADOS DO NEGÓCIO" title="Perfil do alfaiate" description="Essas informações aparecem nas mensagens e ajudam a calcular os prazos." />
    <form className="profile-layout" onSubmit={onSubmit}><div className="profile-main"><section className="panel form-panel"><div className="section-title"><span className="section-number"><UserRound size={17} /></span><div><h2>Informações do ateliê</h2><p>Seus dados de contato e pagamento.</p></div></div><div className="field-row"><Field label="Nome do alfaiate"><input value={profile.tailor_name} onChange={event => setProfile({ ...profile, tailor_name: event.target.value })} placeholder="Seu nome" /></Field><Field label="Nome do negócio"><input value={profile.business_name} onChange={event => setProfile({ ...profile, business_name: event.target.value })} placeholder="Ex.: Ateliê da Maria" /></Field></div><div className="field-row"><Field label="WhatsApp ou telefone de contato"><input type="tel" value={profile.phone} onChange={event => setProfile({ ...profile, phone: normalizePhone(event.target.value) })} onBlur={() => setProfile({ ...profile, phone: addCountryCode(profile.phone) })} placeholder="+55 92 99999-9999" /></Field><Field label="Chave Pix"><input value={profile.pix_key} onChange={event => setProfile({ ...profile, pix_key: event.target.value })} placeholder="CPF, e-mail, telefone ou chave aleatória" /></Field></div><Field label="Endereço comercial (opcional)"><input value={profile.address} onChange={event => setProfile({ ...profile, address: event.target.value })} placeholder="Rua, número, bairro e cidade" /></Field><Field label="Fuso horário"><select value={profile.timezone} onChange={event => setProfile({ ...profile, timezone: event.target.value })}>{['America/Manaus', 'America/Sao_Paulo', 'America/Belem', 'America/Recife', 'America/Fortaleza', 'America/Rio_Branco', 'America/Cuiaba', 'America/Campo_Grande', 'America/Bahia', 'America/Noronha'].map(zone => <option key={zone}>{zone}</option>)}</select><small>Usado para definir o dia atual nas estimativas. Padrão: America/Manaus.</small></Field></section>
        <section className="panel form-panel"><div className="section-title"><span className="section-number"><Clock3 size={17} /></span><div><h2>Horário de trabalho</h2><p>Informe os minutos disponíveis em cada dia da semana.</p></div></div><div className="schedule-list">{weekdays.map((day, weekday) => { const config = schedule.find(item => item.weekday === weekday) ?? emptyDay(weekday); return <div className={`schedule-row ${config.is_working ? '' : 'day-off'}`} key={day}><label className="switch-wrap"><input type="checkbox" checked={config.is_working} onChange={event => updateDay(weekday, { is_working: event.target.checked })} /><span className="switch" /></label><strong>{day}</strong><label className="minutes-input"><input type="number" min="0" max="1440" step="15" value={config.is_working ? config.work_minutes : 0} disabled={!config.is_working} onChange={event => updateDay(weekday, { work_minutes: Number(event.target.value) })} /><span>minutos</span></label></div> })}</div><div className="capacity-note"><CalendarDays size={18} /><p>Para a estimativa, consideramos toda a capacidade informada para hoje, mesmo que o expediente já tenha começado.</p></div></section></div>
      <aside className="profile-side"><section className="panel closed-panel"><div className="section-title"><span className="section-number"><CalendarDays size={16} /></span><div><h2>Dias sem atendimento</h2><p>Feriados, férias e folgas especiais.</p></div></div><div className="closed-add"><input type="date" value={closedDate} onChange={event => setClosedDate(event.target.value)} /><button type="button" className="button secondary compact" onClick={onAddClosed} disabled={!closedDate}><Plus size={16} />Adicionar</button></div>{closedDates.length === 0 ? <p className="empty-closed">Nenhuma data de fechamento cadastrada.</p> : <ul className="closed-list">{closedDates.map(date => <li key={date}><span>{formatDate(date)}</span><button type="button" className="icon-button danger-icon" onClick={() => onRemoveClosed(date)} aria-label={`Remover fechamento de ${formatDate(date)}`}><X size={16} /></button></li>)}</ul>}</section><div className="profile-tip"><div className="note-icon"><MessageCircle size={18} /></div><strong>Mensagem pronta para revisar</strong><p>O aplicativo prepara o texto para WhatsApp. Você sempre confere e envia manualmente.</p></div><button className="button primary full profile-save"><Save size={18} />{loading ? 'Salvando…' : 'Salvar perfil e horário'}</button></aside>
      </form>
  </>
}

function MessageDialog({ message, onClose }: { message: { title: string; body: string; phone: string; missing?: string[] }; onClose: () => void }) {
  const [copied, setCopied] = useState(false); const [copyError, setCopyError] = useState(''); const valid = validPhone(message.phone)
  const copy = async () => { try { await navigator.clipboard.writeText(message.body); setCopyError(''); setCopied(true); window.setTimeout(() => setCopied(false), 2200) } catch { setCopyError('Não foi possível copiar. Selecione o texto da prévia e copie manualmente.') } }
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="message-modal" role="dialog" aria-modal="true" aria-labelledby="message-title"><div className="modal-heading"><div className="message-modal-icon"><MessageCircle size={21} /></div><div><p className="eyebrow">PRÉVIA PARA WHATSAPP</p><h2 id="message-title">{message.title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={20} /></button></div>{(message.missing?.length ?? 0) > 0 && <div className="inline-warning">Antes de enviar, complete: {message.missing?.join(' e ')}. Confira os dados da prévia primeiro.</div>}<div className="message-preview">{message.body}</div>{!valid && <div className="inline-warning">Cadastre um WhatsApp válido com DDI para abrir a conversa. O texto ainda pode ser copiado.</div>}{copyError && <div className="inline-warning">{copyError}</div>}<div className="modal-actions"><button className="button secondary" onClick={copy}>{copied ? <Check size={17} /> : <Clipboard size={17} />}{copied ? 'Mensagem copiada' : 'Copiar mensagem'}</button><a className={`button whatsapp ${!valid ? 'disabled' : ''}`} href={valid ? whatsappUrl(message.phone, message.body) : undefined} target="_blank" rel="noreferrer" onClick={event => { if (!valid) event.preventDefault() }}><MessageCircle size={17} />Abrir WhatsApp</a></div><p className="tiny muted center">O WhatsApp abrirá com o texto preenchido. Revise e toque em Enviar.</p></section></div>
}

function defaultServiceForm() { return { name: '', description: '', base_price: '', base_minutes: '60', is_active: true, complexities: [{ name: 'Simples', price_adjustment_kind: 'fixed' as const, price_adjustment: 0, time_adjustment_kind: 'fixed' as const, time_adjustment: 0 }] as Complexity[] } }
function adjustmentText(option: Complexity) { const price = option.price_adjustment_kind === 'fixed' ? `${formatMoney(option.price_adjustment)}` : `${option.price_adjustment}%`; const time = option.time_adjustment_kind === 'fixed' ? `${option.time_adjustment} min` : `${option.time_adjustment}%`; return `${price} · ${time}` }
function normalizePhone(value: string) { const trimmed = value.trim(); if (!trimmed) return ''; const digits = trimmed.replace(/\D/g, ''); return trimmed.startsWith('+') ? `+${digits}` : digits }
function addCountryCode(value: string) { const trimmed = value.trim(); const digits = trimmed.replace(/\D/g, ''); if (!digits) return ''; if (trimmed.startsWith('+') || digits.startsWith('55')) return `+${digits}`; return `+55${digits}` }
function validPhone(value: string) { const digits = value.replace(/\D/g, ''); return digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0') }
function errorText(error: unknown) { if (error instanceof Error) return error.message; return 'Não foi possível concluir. Tente novamente.' }

