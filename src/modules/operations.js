import { collection, doc, getDocs, addDoc, updateDoc, deleteDoc, onSnapshot, query, orderBy, limit, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, DATA_PATH, appCheckStatus, offlinePersistenceEnabled } from '../config/firebase.js';
import { AppState, ALL_TABS, BOSS_ONLY_TABS } from '../state/appState.js';
import {
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  getTodayISO,
  normalizePhoneE164,
  SecurityService,
  SLAService,
  ImageService,
  exportFinancialCSV,
  openFinancialReportPDF
} from '../services/utils.js';
import { showToast, showConfirmModal, showPromptModal } from '../services/toast.js';
import { startSchedulesListener, renderScheduleTab } from './schedule.js';

let tasksUnsubscriber = null;

function getYesterdayISO() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function startTasksListener() {
  if (tasksUnsubscriber) {
    try { tasksUnsubscriber(); } catch (_) {}
  }
  const tasksQuery = collection(db, ...DATA_PATH, 'tasks');
  tasksUnsubscriber = onSnapshot(tasksQuery, snap => {
    AppState.tasks = snap.docs
      .map(d => ({
        id: d.id,
        ...d.data(),
        assignedTo: (d.data().assignedTo || '').trim().toLowerCase()
      }))
      .sort((a, b) => (a.scheduledTime || '').localeCompare(b.scheduledTime || ''));
    AppState.initialTasksLoaded = true;
    const dateInput = document.getElementById('taskDateFilterInput');
    if (dateInput && dateInput.value !== AppState.taskDateFilter) {
      dateInput.value = AppState.taskDateFilter || '';
    }
    renderAllOperations();
  }, err => console.error('[Firestore] Erro tarefas:', err.code, err.message));
}

export async function refreshTeamNow() {
  try {
    const snap = await getDocs(collection(db, ...DATA_PATH, 'team_users'));
    AppState.teamUsers = snap.docs.map(d => ({ id: d.id, username: (d.data().username || d.id).trim().toLowerCase(), ...d.data() }));
    populateTaskAssigneeSelect();
    if (AppState.isBoss()) renderTeam();
  } catch (_) {}
}

export function ensureAuditListenerIfBoss() {
  if (!AppState.isBoss() || AppState.auditListenerActive) return;
  AppState.auditListenerActive = true;
  AppState.unsubscribers.push(
    onSnapshot(query(collection(db, ...DATA_PATH, 'audit_logs'), orderBy('createdAt', 'desc'), limit(50)), snap => {
      AppState.auditLogs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderAuditLogs();
    })
  );
}

export function ensureExpensesListenerIfBoss() {
  if (!AppState.isBoss() || AppState.expensesListenerActive) return;
  AppState.expensesListenerActive = true;
  AppState.unsubscribers.push(
    onSnapshot(collection(db, ...DATA_PATH, 'expenses'), snap => {
      AppState.expenses = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      renderFinanceTab();
    }, err => console.error('[Firestore] Erro despesas:', err.code, err.message))
  );
}

export function syncHeaderRole() {
  if (!AppState.currentUser) return;
  const userEl = document.getElementById('headerUserName');
  const roleEl = document.getElementById('headerRoleBadge');
  if (userEl) userEl.textContent = AppState.currentUser.name || AppState.currentUser.username;
  if (roleEl) roleEl.textContent = AppState.isBoss() ? 'CHEFE / ADM' : 'EQUIPE';
}

export function applyRoleUI() {
  const isBoss = AppState.isBoss();
  syncHeaderRole();

  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', !isBoss);
  });

  if (isBoss) {
    if (!AppState.bossUIMounted) {
      AppState.bossUIMounted = true;
      ensureAuditListenerIfBoss();
      ensureExpensesListenerIfBoss();
      startSchedulesListener();
      renderScheduleTab();
      const expDate = document.getElementById('expDateInput');
      if (expDate && !expDate.value) expDate.value = getTodayISO();
      renderFinanceTab();
      renderOperationsTab('daycare');
      renderOperationsTab('checkout');
      renderOperationsTab('baths');
      renderTeam();
    }
  } else {
    AppState.bossUIMounted = false;
  }

  switchMainTab(AppState.activeTab);
}

export function populateTaskAssigneeSelect() {
  const list = [{ username: 'adm0000', name: 'Administração' }, ...AppState.teamUsers.filter(u => u.username !== 'adm0000')];
  const html = list.map(u => `<option value="${SecurityService.escapeHTML(u.username)}">${SecurityService.escapeHTML(u.name || u.username)}</option>`).join('');
  document.querySelectorAll('.assignee-select-sync, #newTaskAssignee').forEach(sel => {
    const prev = sel.value;
    sel.innerHTML = html;
    if (prev) sel.value = prev;
  });
}

export function switchMainTab(tabName) {
  if (!AppState.isBoss() && BOSS_ONLY_TABS.includes(tabName)) tabName = 'tasks';
  AppState.activeTab = tabName;
  ALL_TABS.forEach(t => {
    const cap = t.charAt(0).toUpperCase() + t.slice(1);
    const c = document.getElementById(`tabContent${cap}`);
    if (c) c.classList.toggle('hidden', t !== tabName);
    const btn = document.getElementById(`tabBtn${cap}`);
    if (btn) {
      if (t === tabName) {
        btn.classList.add('bg-indigo-600', 'text-white');
        btn.classList.remove('bg-slate-900', 'text-slate-300', 'border', 'border-slate-800', 'hover:bg-slate-800');
      } else {
        btn.classList.remove('bg-indigo-600', 'text-white');
        btn.classList.add('bg-slate-900', 'text-slate-300', 'border', 'border-slate-800', 'hover:bg-slate-800');
      }
    }
  });
  if (AppState.isBoss()) {
    if (tabName === 'team') refreshTeamNow();
    if (tabName === 'finance') renderFinanceTab();
    if (tabName === 'schedule') renderScheduleTab();
  }
}

export function setTaskFilter(filter) {
  AppState.taskFilter = filter;
  document.querySelectorAll('.task-filter-btn').forEach(btn => {
    const active = btn.dataset.filter === filter;
    btn.className = active
      ? 'task-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white cursor-pointer'
      : 'task-filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-100 cursor-pointer';
  });
  renderTasks();
}

export function setTaskDateFilter(dateVal) {
  AppState.taskDateFilter = String(dateVal || '').trim();
  const input = document.getElementById('taskDateFilterInput');
  if (input && input.value !== AppState.taskDateFilter) input.value = AppState.taskDateFilter;
  renderTasks();
}

export function setTaskDateQuick(mode) {
  if (mode === 'today') setTaskDateFilter(getTodayISO());
  else if (mode === 'yesterday') setTaskDateFilter(getYesterdayISO());
  else setTaskDateFilter('');
}

export async function triggerTodayRoutineGeneration() {
  const btn = document.getElementById('btnGenerateTodayRoutine');
  const orig = btn ? btn.innerHTML : 'Gerar Rotina de Hoje';
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Gerando...'; }
  try {
    const fn = httpsCallable(functions, 'generateTodayRoutineForAllActive');
    const res = await fn({ assignedTo: AppState.currentUser?.username || 'adm0000' });
    const created = Number(res?.data?.createdCount || 0);
    const checked = Number(res?.data?.activePetsChecked || 0);
    if (created > 0) {
      setTaskDateFilter(getTodayISO());
      showToast(`${created} tarefa(s) de rotina gerada(s) para ${checked} hóspede(s) ativo(s)!`, 'success');
    } else {
      showToast(`Rotina de hoje já está em dia (${checked} hóspede(s) ativo(s) verificado(s)).`, 'info');
    }
  } catch (err) {
    showToast('Erro ao gerar rotina de hoje: ' + (err?.message || err), 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = orig; }
  }
}

function getDateScopedTasks() {
  const dateFilter = AppState.taskDateFilter || '';
  if (!dateFilter) return [...AppState.tasks];
  const today = getTodayISO();
  return AppState.tasks.filter(t => {
    if (t.taskDate) return t.taskDate === dateFilter;
    // Tarefas legadas sem taskDate aparecem em "Hoje" se ainda estiverem pendentes
    return dateFilter === today && t.status !== 'concluida';
  });
}

function renderTaskCardHTML(task) {
  const isBoss = AppState.isBoss();
  const sla = SLAService.evaluateTask(task);
  const isMine = task.assignedTo === AppState.currentUser?.username;
  const pet = AppState.clients.find(c => c.id === task.petId || (task.petName && c.petName === task.petName));
  const nudges = Number(task.nudgeCount || 0);

  let bdg = 'bg-slate-800 text-slate-300 border-slate-700';
  let border = isMine && task.status !== 'concluida' ? 'border-indigo-500/50' : 'border-slate-800';
  if (sla.state === 'concluida') {
    bdg = 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40';
    border = 'border-emerald-500/40';
  } else if (sla.state === 'reprovada' || sla.state === 'atrasada') {
    bdg = 'bg-rose-500/15 text-rose-500 border-rose-500/40 sla-pulse';
    border = 'border-rose-500/40';
  } else if (sla.state === 'lembrete') {
    bdg = 'bg-amber-500/15 text-amber-500 border-amber-500/40';
    border = 'border-amber-500/40';
  }

  return `
    <article class="bg-slate-900 border ${border} rounded-2xl p-5 flex flex-col justify-between gap-4 shadow-sm">
      <div>
        <div class="flex items-center justify-between gap-2 mb-2.5">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="px-2.5 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-bold uppercase text-indigo-400">${SecurityService.escapeHTML(task.category || 'Rotina')}</span>
            ${task.taskDate ? `<span class="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-mono text-slate-400">${SecurityService.escapeHTML(formatDateBR(task.taskDate))}</span>` : ''}
            ${nudges > 0 && task.status !== 'concluida' ? `<span class="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-[10px] font-bold text-amber-400" title="Cobranças enviadas"><i class="fa-solid fa-bell mr-1"></i>${nudges}x</span>` : ''}
          </div>
          <span class="px-2.5 py-0.5 rounded-md border text-[10px] font-mono font-bold ${bdg}">${sla.label}</span>
        </div>
        <h4 class="font-bold text-sm text-slate-50 mb-2">${SecurityService.escapeHTML(task.title)}</h4>
        <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
          <span><i class="fa-solid fa-user-tag text-slate-500 mr-1"></i><strong>${SecurityService.escapeHTML(AppState.getDisplayName(task.assignedTo))}</strong></span>
          <span>•</span>
          <span class="font-mono"><i class="fa-regular fa-clock text-slate-500 mr-1"></i>${SecurityService.escapeHTML(task.scheduledTime)}</span>
          ${pet ? `<button type="button" onclick="openPetSafetyModal('${pet.id}')" class="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-400 font-bold hover:bg-sky-500/25 cursor-pointer"><i class="fa-solid fa-dog mr-1"></i>${SecurityService.escapeHTML(pet.petName)}</button>` : ''}
        </div>
        ${task.status === 'reprovada' && task.rejectReason ? `
          <div class="mt-2.5 p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-300">
            <i class="fa-solid fa-triangle-exclamation text-rose-400 mr-1"></i><strong>Motivo da Refação:</strong> ${SecurityService.escapeHTML(task.rejectReason)}
          </div>` : ''}
        ${task.proofPhotoUrl ? `
          <div class="mt-3 relative">
            <img src="${SecurityService.escapeHTML(task.proofPhotoUrl)}" class="w-full h-40 object-cover rounded-xl border border-slate-700 cursor-pointer" onclick="openPhotoLightbox('${SecurityService.escapeHTML(task.proofPhotoUrl)}')"/>
          </div>` : ''}
      </div>
      <div class="pt-3 border-t border-slate-800 flex flex-wrap gap-2 items-center">
        ${task.status !== 'concluida'
          ? `<button type="button" onclick="openCompleteTaskModal('${task.id}')" class="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"><i class="fa-solid fa-camera mr-1"></i>Concluir c/ Foto</button>`
          : `<span class="flex-1 text-[11px] font-semibold text-emerald-500"><i class="fa-solid fa-shield-check mr-1"></i>Por ${SecurityService.escapeHTML(AppState.getDisplayName(task.completedBy))}</span>`}
        ${isBoss && task.status !== 'concluida'
          ? `<button type="button" onclick="nudgeEmployee('${task.id}')" class="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-400 font-bold text-xs cursor-pointer" title="Cobrar responsável (dispara alerta Push)"><i class="fa-solid fa-bell"></i></button>`
          : ''}
        ${isBoss && task.status === 'concluida'
          ? `<button type="button" onclick="openRejectModal('${task.id}')" class="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-400 font-bold text-xs cursor-pointer" title="Reprovar foto / Exigir refação"><i class="fa-solid fa-rotate-left"></i></button>`
          : ''}
        ${isBoss ? `<button type="button" onclick="deleteTaskItem('${task.id}')" class="px-3 py-2 rounded-xl bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 text-xs cursor-pointer" title="Excluir tarefa"><i class="fa-solid fa-trash"></i></button>` : ''}
      </div>
    </article>`;
}

export async function nudgeEmployee(taskId) {
  if (!AppState.isBoss()) return;
  const task = AppState.tasks.find(t => t.id === taskId);
  if (!task || task.status === 'concluida') return;
  try {
    const nextCount = Math.min(1000, Number(task.nudgeCount || 0) + 1);
    await updateDoc(doc(db, ...DATA_PATH, 'tasks', taskId), { nudgeCount: nextCount });
    SecurityService.logAudit('COBRANÇA SLA', `Cobrança #${nextCount} enviada para ${task.assignedTo} (${task.title}).`);
    showToast(`Cobrança enviada para ${AppState.getDisplayName(task.assignedTo)}!`, 'warning');
  } catch (err) {
    showToast('Erro ao cobrar tarefa: ' + err.message, 'error');
  }
}

export function renderOperationsTab(type) {
  if (!AppState.isBoss()) return;
  const cfg = {
    daycare: { id: 'daycareListContainer', cat: 'Day Care' },
    checkout: { id: 'checkoutListContainer', cat: 'Check-out' },
    baths: { id: 'bathsListContainer', cat: 'Banho' }
  }[type];
  if (!cfg) return;
  const container = document.getElementById(cfg.id);
  if (!container) return;
  const filtered = AppState.tasks.filter(t => (t.category || '').toLowerCase() === cfg.cat.toLowerCase());
  container.innerHTML = filtered.length ? filtered.map(renderTaskCardHTML).join('') : `<div class="col-span-full p-8 text-center text-slate-400 text-xs">Nenhum registro.</div>`;
}

export function renderTasks() {
  const container = document.getElementById('tasksGridContainer');
  if (!container) return;
  const myUser = (AppState.currentUser?.username || '').trim().toLowerCase();

  const scoped = getDateScopedTasks();
  let list = [...scoped];
  if (AppState.taskFilter === 'mine') list = list.filter(t => (t.assignedTo || '').trim().toLowerCase() === myUser);
  else if (AppState.taskFilter === 'pending') list = list.filter(t => t.status !== 'concluida');
  else if (AppState.taskFilter === 'completed') list = list.filter(t => t.status === 'concluida');

  container.innerHTML = list.length
    ? list.map(renderTaskCardHTML).join('')
    : `<div class="col-span-full p-8 text-center text-slate-400 text-xs bg-slate-900 border border-slate-800 rounded-2xl">Nenhuma tarefa encontrada para esta data/filtro.</div>`;

  const total = scoped.length;
  const completed = scoped.filter(t => t.status === 'concluida').length;
  const alerts = scoped.filter(t => {
    const sla = SLAService.evaluateTask(t);
    return sla.state === 'reprovada' || sla.state === 'atrasada' || sla.state === 'lembrete' || (t.status !== 'concluida' && (t.nudgeCount || 0) > 0);
  }).length;

  const eT = document.getElementById('kpiTotalTasks'); if (eT) eT.textContent = total;
  const eC = document.getElementById('kpiCompletedTasks'); if (eC) eC.textContent = completed;
  const eA = document.getElementById('kpiAlertTasks'); if (eA) eA.textContent = alerts;
}

// =============================================================================
// FINANCEIRO UNIFICADO + FLUXO DE CAIXA + BREAKDOWN POR FORMA DE PAGAMENTO
// =============================================================================
function extractIsoYearMonth(val) {
  if (!val) return '';
  if (typeof val?.toDate === 'function') return val.toDate().toISOString().slice(0, 7);
  const str = String(val);
  const isoMatch = str.match(/(\d{4})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}`;
  const brMatch = str.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}`;
  return '';
}

function buildUnifiedFinancialRows(monthFilter = '') {
  const packageRows = AppState.clients
    .filter(c => c.packageId || c.packageName)
    .map(c => ({
      id: c.id,
      source: 'Pacote',
      petName: c.petName || '-',
      tutorName: c.tutorName || c.respName || '-',
      description: c.packageName || 'Pacote',
      nights: '-',
      amount: Number(c.packagePrice || 0),
      paymentMethod: 'Pacote',
      status: c.packagePaymentStatus || 'Pendente',
      dateStr: formatDateTimeBR(c.createdAt),
      ym: extractIsoYearMonth(c.createdAt)
    }));

  const checkoutRows = (AppState.completedPreCheckins || [])
    .filter(d => Number(d.stayTotal || 0) > 0)
    .map(d => ({
      id: d.id,
      source: 'Check-out',
      petName: d.petName || '-',
      tutorName: d.tutorName || '-',
      description: `Hospedagem (${d.canil || 'Canil'})`,
      nights: d.stayNights || 1,
      amount: Number(d.stayTotal || 0),
      paymentMethod: d.paymentMethod || 'Pix',
      status: d.paymentStatus || 'Pendente',
      dateStr: d.checkoutCompletedAtStr || formatDateTimeBR(d.checkoutCompletedAtISO),
      ym: extractIsoYearMonth(d.checkoutCompletedAtISO || d.checkinDate)
    }));

  const all = [...checkoutRows, ...packageRows];
  if (!monthFilter) return all;
  return all.filter(r => r.ym === monthFilter);
}

function getFilteredExpenses(monthFilter = '') {
  const list = AppState.expenses || [];
  if (!monthFilter) return list;
  return list.filter(e => extractIsoYearMonth(e.date) === monthFilter);
}

export function setFinanceMonthFilter(val) {
  AppState.finMonthFilter = String(val || '').trim();
  renderFinanceTab();
}

export function renderFinanceTab() {
  if (!AppState.isBoss()) return;
  const monthFilter = AppState.finMonthFilter || '';
  const rows = buildUnifiedFinancialRows(monthFilter);
  const expenses = getFilteredExpenses(monthFilter);

  const paidRows = rows.filter(r => r.status === 'Pago');
  const paidTotal = paidRows.reduce((a, b) => a + b.amount, 0);
  const pendingTotal = rows.filter(r => r.status !== 'Pago').reduce((a, b) => a + b.amount, 0);
  const expensesTotal = expenses.reduce((a, b) => a + Number(b.amount || 0), 0);
  const netBalance = paidTotal - expensesTotal;

  const ePT = document.getElementById('finPaidTotal'); if (ePT) ePT.textContent = formatBRL(paidTotal);
  const ePD = document.getElementById('finPendingTotal'); if (ePD) ePD.textContent = formatBRL(pendingTotal);
  const eEX = document.getElementById('finExpensesTotal'); if (eEX) eEX.textContent = formatBRL(expensesTotal);
  const eNB = document.getElementById('finNetBalance');
  if (eNB) {
    eNB.textContent = formatBRL(netBalance);
    eNB.className = `text-2xl font-bold ${netBalance >= 0 ? 'text-emerald-400' : 'text-rose-500'}`;
  }
  const eAC = document.getElementById('finActivePackagesCount'); if (eAC) eAC.textContent = AppState.packages.length;

  // Breakdown de conferência de caixa por Forma de Pagamento
  const methodsBox = document.getElementById('finPaymentMethodsBreakdown');
  if (methodsBox) {
    const totalsByMethod = { 'Pix': 0, 'Cartão Crédito': 0, 'Cartão Débito': 0, 'Dinheiro': 0, 'Pacote': 0 };
    paidRows.forEach(r => {
      const m = r.paymentMethod || 'Pix';
      totalsByMethod[m] = (totalsByMethod[m] || 0) + r.amount;
    });
    methodsBox.innerHTML = Object.entries(totalsByMethod).map(([method, val]) => `
      <div class="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs">
        <span class="text-slate-400 font-semibold">${SecurityService.escapeHTML(method)}</span>
        <span class="font-mono font-bold ${val > 0 ? 'text-emerald-400' : 'text-slate-500'}">${formatBRL(val)}</span>
      </div>
    `).join('');
  }

  const chkFin = document.getElementById('checkoutFinancialListContainer');
  if (chkFin) {
    const chkRows = rows.filter(r => r.source === 'Check-out');
    chkFin.innerHTML = chkRows.length ? chkRows.map(r => {
      const isPaid = r.status === 'Pago';
      return `
        <div class="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="font-bold text-xs text-slate-100 truncate">🐶 ${SecurityService.escapeHTML(r.petName)} <span class="text-slate-400 font-normal">(${SecurityService.escapeHTML(r.tutorName)})</span></div>
            <div class="text-[11px] text-slate-400">${r.nights}d • ${SecurityService.escapeHTML(r.paymentMethod)} • ${SecurityService.escapeHTML(r.dateStr)}</div>
          </div>
          <div class="flex items-center gap-2 flex-shrink-0">
            <span class="text-xs font-extrabold ${isPaid ? 'text-emerald-400' : 'text-amber-400'}">${formatBRL(r.amount)}</span>
            <button type="button" onclick="toggleCheckoutPaymentStatus('${r.id}', '${isPaid ? 'Pendente' : 'Pago'}')" class="px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${isPaid ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-emerald-600 text-white hover:bg-emerald-500'}">
              ${isPaid ? 'Pago ✓' : 'Confirmar Pgto'}
            </button>
          </div>
        </div>
      `;
    }).join('') : `<div class="col-span-full text-xs text-slate-400 text-center py-4">Nenhum fechamento de check-out neste período.</div>`;
  }

  const expContainer = document.getElementById('expensesListContainer');
  if (expContainer) {
    expContainer.innerHTML = expenses.length ? expenses.map(e => `
      <div class="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-[10px] font-bold text-rose-400">${SecurityService.escapeHTML(e.category)}</span>
            <span class="text-[11px] font-mono text-slate-400">${SecurityService.escapeHTML(formatDateBR(e.date))}</span>
          </div>
          <div class="font-bold text-xs text-slate-100 mt-1 truncate">${SecurityService.escapeHTML(e.description)}</div>
          ${e.notes ? `<div class="text-[11px] text-slate-400 truncate">${SecurityService.escapeHTML(e.notes)}</div>` : ''}
        </div>
        <div class="flex items-center gap-2.5 flex-shrink-0">
          <span class="text-xs font-extrabold text-rose-400">- ${formatBRL(e.amount)}</span>
          <button type="button" onclick="deleteExpense('${e.id}')" class="text-slate-500 hover:text-rose-400 transition cursor-pointer" title="Excluir despesa"><i class="fa-solid fa-trash text-xs"></i></button>
        </div>
      </div>
    `).join('') : `<div class="col-span-full text-xs text-slate-400 text-center py-4">Nenhuma despesa lançada neste período.</div>`;
  }

  const cat = document.getElementById('packagesCatalogContainer');
  if (cat) {
    cat.innerHTML = AppState.packages.map(p => `
      <div class="p-4 rounded-2xl bg-slate-950 border border-slate-800">
        <div class="flex justify-between text-[10px] text-emerald-500 font-bold uppercase mb-1"><span>${SecurityService.escapeHTML(p.type)}</span><span class="text-emerald-500 text-sm">${formatBRL(p.price)}</span></div>
        <h4 class="text-sm font-bold text-slate-50">${SecurityService.escapeHTML(p.name)}</h4>
        <button type="button" onclick="deleteCustomPackage('${p.id}')" class="mt-2 text-[11px] text-rose-500 hover:text-rose-400 cursor-pointer"><i class="fa-solid fa-trash mr-1"></i>Excluir</button>
      </div>
    `).join('');
  }

  const guestSel = document.getElementById('assignPkgGuestSelect');
  if (guestSel) guestSel.innerHTML = AppState.clients.map(c => `<option value="${c.id}">${SecurityService.escapeHTML(c.petName || c.respName || 'Cliente')}</option>`).join('');
  const pkgSel = document.getElementById('assignPkgSelect');
  if (pkgSel) pkgSel.innerHTML = AppState.packages.map(p => `<option value="${p.id}">${SecurityService.escapeHTML(p.name)}</option>`).join('');

  const assigned = AppState.clients.filter(c => c.packageId || c.packageName);
  const gst = document.getElementById('guestsPackagesListContainer');
  if (gst) {
    gst.innerHTML = assigned.map(g => `
      <div class="p-4 rounded-2xl bg-slate-950 border border-slate-800">
        <h4 class="font-extrabold text-slate-50 text-sm">${SecurityService.escapeHTML(g.petName)}</h4>
        <div class="text-xs text-indigo-400">${SecurityService.escapeHTML(g.packageName)} • ${formatBRL(g.packagePrice)}</div>
        <div class="mt-2 flex gap-2">
          <button type="button" onclick="toggleGuestPaymentStatus('${g.id}', '${g.packagePaymentStatus === 'Pago' ? 'Pendente' : 'Pago'}')" class="flex-1 py-1 rounded bg-emerald-600 text-[10px] text-white cursor-pointer">${g.packagePaymentStatus === 'Pago' ? 'Marcar Pendente' : 'Confirmar Pagamento'}</button>
          <button type="button" onclick="removeGuestPackage('${g.id}')" class="px-2 rounded bg-slate-800 text-[10px] text-rose-400 cursor-pointer"><i class="fa-solid fa-xmark"></i></button>
        </div>
      </div>
    `).join('');
  }
}

export async function submitExpense(event) {
  event.preventDefault();
  if (!AppState.isBoss()) return;
  const description = (document.getElementById('expDescInput')?.value || '').trim();
  const category = document.getElementById('expCategoryInput')?.value || 'Outros';
  const amount = Number(document.getElementById('expAmountInput')?.value || 0);
  const date = document.getElementById('expDateInput')?.value || getTodayISO();
  const notes = (document.getElementById('expNotesInput')?.value || '').trim();

  if (!description || amount <= 0) {
    showToast('Preencha a descrição e um valor maior que zero.', 'warning');
    return;
  }

  try {
    await addDoc(collection(db, ...DATA_PATH, 'expenses'), {
      description,
      category,
      amount,
      date,
      notes,
      createdBy: AppState.currentUser?.username || 'adm0000',
      createdAt: serverTimestamp()
    });
    SecurityService.logAudit('DESPESA', `${category}: ${description} (${formatBRL(amount)})`);
    showToast('Despesa lançada no fluxo de caixa!', 'success');
    event.target.reset();
    const expDate = document.getElementById('expDateInput');
    if (expDate) expDate.value = getTodayISO();
  } catch (err) {
    showToast('Erro ao lançar despesa: ' + err.message, 'error');
  }
}

export async function deleteExpense(id) {
  if (!AppState.isBoss()) return;
  const ok = await showConfirmModal({
    title: 'Excluir Despesa',
    message: 'Remover esta despesa permanentemente do fluxo de caixa?',
    confirmLabel: 'Excluir'
  });
  if (!ok) return;
  try {
    await deleteDoc(doc(db, ...DATA_PATH, 'expenses', id));
    showToast('Despesa removida.', 'info');
  } catch (err) {
    showToast('Erro ao excluir despesa: ' + err.message, 'error');
  }
}

export function handleExportFinancialCSV() {
  if (!AppState.isBoss()) return;
  const monthFilter = AppState.finMonthFilter || '';
  const rows = buildUnifiedFinancialRows(monthFilter);
  const expenses = getFilteredExpenses(monthFilter);
  if (rows.length === 0 && expenses.length === 0) {
    showToast('Não há lançamentos financeiros neste período para exportar.', 'warning');
    return;
  }
  const suffix = monthFilter || new Date().toISOString().slice(0, 10);
  exportFinancialCSV(rows, expenses, `canilflow-fluxo-caixa-${suffix}.csv`);
  showToast('CSV financeiro exportado!', 'success');
}

export function handleExportFinancialPDF() {
  if (!AppState.isBoss()) return;
  const monthFilter = AppState.finMonthFilter || '';
  const rows = buildUnifiedFinancialRows(monthFilter);
  const expenses = getFilteredExpenses(monthFilter);
  const paidTotal = rows.filter(r => r.status === 'Pago').reduce((a, b) => a + b.amount, 0);
  const pendingTotal = rows.filter(r => r.status !== 'Pago').reduce((a, b) => a + b.amount, 0);
  const expensesTotal = expenses.reduce((a, b) => a + Number(b.amount || 0), 0);
  const netBalance = paidTotal - expensesTotal;
  const opened = openFinancialReportPDF(rows, expenses, {
    paidTotal,
    pendingTotal,
    expensesTotal,
    netBalance,
    periodLabel: monthFilter || 'Todos os meses'
  });
  if (!opened) showToast('Permita pop-ups para abrir o relatório PDF.', 'warning');
}

// =============================================================================
// GESTÃO REAL DE CONTAS DA EQUIPE (AUTH + FIRESTORE VIA CLOUD FUNCTIONS)
// =============================================================================
export function renderTeam() {
  if (!AppState.isBoss()) return;
  const m = [{ username: 'adm0000', name: 'Administração Principal', role: 'chefe' }, ...AppState.teamUsers.filter(u => u.username !== 'adm0000')];
  const c = document.getElementById('teamListContainer');
  if (c) {
    c.innerHTML = m.map(u => `
      <div class="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex justify-between items-center gap-3">
        <div>
          <div class="font-bold text-sm text-slate-50">${SecurityService.escapeHTML(u.name || u.username)}</div>
          <div class="flex items-center gap-2 mt-0.5">
            <span class="text-xs font-mono text-indigo-400">${SecurityService.escapeHTML(u.username)}</span>
            <span class="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${u.role === 'chefe' ? 'bg-indigo-500/20 text-indigo-300' : 'bg-slate-800 text-slate-400'}">${SecurityService.escapeHTML(u.role || 'funcionario')}</span>
          </div>
        </div>
        <div class="flex items-center gap-2">
          ${u.username !== 'adm0000' ? `
            <button type="button" onclick="resetTeamMemberPasswordUI('${SecurityService.escapeHTML(u.username)}')" class="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 flex items-center justify-center cursor-pointer" title="Redefinir senha no Firebase Auth">
              <i class="fa-solid fa-key text-xs"></i>
            </button>
            <button type="button" onclick="deleteTeamMember('${SecurityService.escapeHTML(u.username)}')" class="w-8 h-8 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 flex items-center justify-center cursor-pointer" title="Excluir conta e acesso">
              <i class="fa-solid fa-trash text-xs"></i>
            </button>
          ` : ''}
        </div>
      </div>
    `).join('');
  }
}

export async function submitTeamMember(event) {
  event.preventDefault();
  if (!AppState.isBoss()) return;

  const username = document.getElementById('teamUsernameInput').value.trim().toLowerCase().replace(/@.*/, '');
  const name = document.getElementById('teamNameInput').value.trim();
  const role = document.getElementById('teamRoleInput').value;
  const password = (document.getElementById('teamPasswordInput')?.value || '').trim();
  const btn = event.target.querySelector('button[type="submit"]');
  const originalText = btn ? btn.innerHTML : '+ Criar Conta';

  if (password.length < 6) {
    showToast('A senha inicial deve ter pelo menos 6 caracteres.', 'warning');
    return;
  }

  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i>Criando...'; }

  try {
    const createFn = httpsCallable(functions, 'createTeamMemberAccount');
    const res = await createFn({ username, name, role, password });
    const actionLabel = res?.data?.authAction === 'updated' ? 'atualizada' : 'criada';
    showToast(`Conta de login ${username} ${actionLabel} com sucesso!`, 'success');
    event.target.reset();
    await refreshTeamNow();
  } catch (err) {
    showToast('Erro ao criar conta da equipe: ' + (err?.message || err), 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = originalText; }
  }
}

export async function resetTeamMemberPasswordUI(username) {
  if (!AppState.isBoss()) return;
  const newPassword = await showPromptModal({
    title: `Redefinir Senha • ${username}`,
    message: 'Digite a nova senha de acesso (mínimo 6 caracteres):',
    placeholder: 'Nova senha (6+ dígitos)',
    inputType: 'password',
    minLength: 6,
    confirmLabel: 'Atualizar Senha'
  });
  if (!newPassword) return;
  if (newPassword.length < 6) {
    showToast('A senha precisa ter no mínimo 6 caracteres.', 'warning');
    return;
  }

  try {
    const resetFn = httpsCallable(functions, 'resetTeamMemberPassword');
    await resetFn({ username, newPassword });
    showToast(`Senha de ${username} redefinida com sucesso!`, 'success');
  } catch (err) {
    showToast('Erro ao redefinir senha: ' + (err?.message || err), 'error');
  }
}

export async function deleteTeamMember(username) {
  if (!AppState.isBoss()) return;
  const ok = await showConfirmModal({
    title: 'Remover Membro da Equipe',
    message: `Excluir permanentemente a conta de login e o acesso de "${username}"?`,
    confirmLabel: 'Remover Acesso'
  });
  if (!ok) return;

  try {
    const delFn = httpsCallable(functions, 'deleteTeamMemberAccount');
    await delFn({ username });
    showToast(`Acesso de ${username} removido permanentemente.`, 'info');
    await refreshTeamNow();
  } catch (err) {
    showToast('Erro ao remover membro: ' + (err?.message || err), 'error');
  }
}

// =============================================================================
// HÓSPEDES + BUSCA INSTANTÂNEA + LGPD (PORTABILIDADE & ANONIMIZAÇÃO)
// =============================================================================
export function setSearchGuests(value) {
  AppState.searchGuests = String(value || '').trim().toLowerCase();
  renderGuests();
}

export async function exportClientLGPD(clientId) {
  if (!AppState.isBoss()) return;
  try {
    const fn = httpsCallable(functions, 'manageClientLGPD');
    const res = await fn({ clientId, action: 'export' });
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lgpd-dados-titular-${clientId.slice(0, 8)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Relatório de portabilidade LGPD (JSON) baixado!', 'success');
  } catch (err) {
    showToast('Erro na exportação LGPD: ' + (err?.message || err), 'error');
  }
}

export async function anonymizeClientLGPD(clientId) {
  if (!AppState.isBoss()) return;
  const ok = await showConfirmModal({
    title: 'Anonimizar Dados (LGPD Art. 18)',
    message: 'Esta ação apaga permanentemente nome, telefone, endereço, emergência e assinatura deste titular (preservando apenas números contábeis anônimos). Continuar?',
    confirmLabel: 'Anonimizar Titular'
  });
  if (!ok) return;

  try {
    const fn = httpsCallable(functions, 'manageClientLGPD');
    await fn({ clientId, action: 'anonymize' });
    showToast('Dados pessoais do titular anonimizados conforme LGPD!', 'success');
  } catch (err) {
    showToast('Erro ao anonimizar titular: ' + (err?.message || err), 'error');
  }
}

export function renderGuests() {
  const c = document.getElementById('guestsGridContainer');
  if (!c) return;

  let list = AppState.clients || [];
  if (AppState.searchGuests) {
    const q = AppState.searchGuests;
    list = list.filter(g =>
      (g.petName || '').toLowerCase().includes(q) ||
      (g.petBreed || '').toLowerCase().includes(q) ||
      (g.tutorName || '').toLowerCase().includes(q) ||
      (g.respName || '').toLowerCase().includes(q) ||
      (g.tutorPhone || '').toLowerCase().includes(q) ||
      (g.canil || '').toLowerCase().includes(q)
    );
  }

  const isBoss = AppState.isBoss();
  c.innerHTML = list.length ? list.map(g => `
    <article class="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 class="font-extrabold text-slate-50">${SecurityService.escapeHTML(g.petName || g.respName || 'Hóspede')}</h4>
          ${g.petBreed ? `<div class="text-[11px] text-slate-400">${SecurityService.escapeHTML(g.petBreed)}</div>` : ''}
        </div>
        <div class="flex items-center gap-2">
          <button type="button" onclick="openPetSafetyModal('${g.id}')" class="text-xs text-sky-400 hover:text-sky-300 cursor-pointer" title="Ficha de Manejo Seguro"><i class="fa-solid fa-shield-dog"></i></button>
          ${isBoss ? `<button type="button" onclick="openGuestModal('${g.id}')" class="text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer" title="Editar"><i class="fa-solid fa-pen"></i></button>` : ''}
        </div>
      </div>
      <div class="text-xs text-slate-400">Resp: ${SecurityService.escapeHTML(g.tutorName || g.respName || '-')} • ${SecurityService.escapeHTML(g.canil || 'Aguardando')}</div>
      ${g.emergencyContact || g.vetContact ? `
        <div class="text-[11px] text-slate-400 space-y-0.5">
          ${g.emergencyContact ? `<div><i class="fa-solid fa-phone-volume text-amber-400 mr-1"></i>${SecurityService.escapeHTML(g.emergencyContact)}</div>` : ''}
          ${g.vetContact ? `<div><i class="fa-solid fa-stethoscope text-sky-400 mr-1"></i>${SecurityService.escapeHTML(g.vetContact)}</div>` : ''}
        </div>
      ` : ''}
      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div class="flex flex-wrap gap-1.5">
          ${g.vaccineCoverPhotoUrl ? `<button type="button" onclick="openPhotoLightbox('${SecurityService.escapeHTML(g.vaccineCoverPhotoUrl)}')" class="px-2 py-1 bg-slate-800 text-emerald-500 text-[10px] rounded cursor-pointer"><i class="fa-solid fa-id-card mr-1"></i>Capa</button>` : ''}
          ${g.vaccinePhotoUrl ? `<button type="button" onclick="openPhotoLightbox('${SecurityService.escapeHTML(g.vaccinePhotoUrl)}')" class="px-2 py-1 bg-slate-800 text-emerald-500 text-[10px] rounded cursor-pointer"><i class="fa-solid fa-syringe mr-1"></i>Vacina</button>` : ''}
        </div>
        ${isBoss ? `
          <div class="flex items-center gap-1.5">
            <button type="button" onclick="exportClientLGPD('${g.id}')" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 text-[10px] font-bold cursor-pointer" title="LGPD: Exportar dados do titular (JSON)"><i class="fa-solid fa-download mr-1"></i>LGPD</button>
            <button type="button" onclick="anonymizeClientLGPD('${g.id}')" class="px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-[10px] font-bold cursor-pointer" title="LGPD: Anonimizar dados pessoais"><i class="fa-solid fa-user-secret"></i></button>
          </div>
        ` : ''}
      </div>
    </article>
  `).join('') : `<div class="col-span-full p-8 text-center text-slate-400 text-xs">Nenhum hóspede encontrado.</div>`;
}

export function renderAuditLogs() {
  const c = document.getElementById('auditLogsContainer');
  if (!c) return;
  c.innerHTML = AppState.auditLogs.map(log => `
    <div class="px-5 py-3 flex justify-between gap-3 text-xs">
      <div><span class="font-bold text-indigo-400">[${SecurityService.escapeHTML(log.actor || 'sistema')}]</span> <span class="text-slate-100 font-semibold">${SecurityService.escapeHTML(log.action)}:</span> <span class="text-slate-400">${SecurityService.escapeHTML(log.details)}</span></div>
      <span class="text-[11px] text-slate-500 flex-shrink-0">${SecurityService.escapeHTML(log.timestampStr)}</span>
    </div>
  `).join('');
}

export function renderAllOperations() {
  renderTasks();
  renderGuests();
  if (AppState.isBoss()) {
    renderTeam();
    renderFinanceTab();
    renderOperationsTab('daycare');
    renderOperationsTab('checkout');
    renderOperationsTab('baths');
    renderAuditLogs();
  }
}

export function openSecurityModal() {
  const badge = document.getElementById('appCheckStatusBadge');
  if (badge) {
    if (appCheckStatus.enabled) {
      badge.className = 'px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 text-[10px] font-extrabold uppercase flex-shrink-0';
      badge.textContent = 'Ativo (reCAPTCHA Enterprise)';
    } else {
      badge.className = 'px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-500 text-[10px] font-extrabold uppercase flex-shrink-0';
      badge.textContent = 'Aguardando Site Key';
    }
  }
  const offBadge = document.getElementById('offlineCacheStatusBadge');
  if (offBadge) {
    offBadge.textContent = offlinePersistenceEnabled ? 'Ativo (Offline-First)' : 'Somente Online';
  }
  document.getElementById('modalSecurityInfo')?.classList.remove('hidden');
}

export function openCompleteTaskModal(taskId) {
  const task = AppState.tasks.find(t => t.id === taskId);
  if (!task) return;
  document.getElementById('completeTaskId').value = task.id;
  const titleEl = document.getElementById('completeTaskTitle');
  if (titleEl) titleEl.textContent = `Concluir: ${task.title}`;
  document.getElementById('modalCompleteTask')?.classList.remove('hidden');
}

export async function handleProofPhotoPreview(e) {
  if (!e.target.files[0]) return;
  try {
    const { dataUrl } = await ImageService.compressAndStamp(e.target.files[0], `CanilFlow • ${AppState.currentUser?.username}`);
    const img = document.getElementById('proofPreviewImg');
    if (img) { img.src = dataUrl; img.classList.remove('hidden'); }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export async function submitTaskCompletion(event) {
  event.preventDefault();
  const taskId = document.getElementById('completeTaskId').value;
  const file = document.getElementById('proofCameraInput').files[0];
  const notes = (document.getElementById('completeTaskNotes')?.value || '').trim();
  if (!file) {
    showToast('Anexe a foto do comprovante para concluir a tarefa.', 'warning');
    return;
  }
  const btn = document.getElementById('btnSubmitProof');
  if (btn) btn.disabled = true;
  try {
    const photoUrl = await ImageService.uploadProof(file, 'proofs', `Concluído • ${AppState.currentUser.username}`);
    await updateDoc(doc(db, ...DATA_PATH, 'tasks', taskId), {
      status: 'concluida',
      proofPhotoUrl: photoUrl,
      completedBy: AppState.currentUser.username,
      completedAtStr: new Date().toLocaleTimeString('pt-BR'),
      notes
    });
    showToast('Tarefa concluída com foto auditada!', 'success');
    document.getElementById('modalCompleteTask')?.classList.add('hidden');
    event.target.reset();
    const prevImg = document.getElementById('proofPreviewImg');
    if (prevImg) { prevImg.src = ''; prevImg.classList.add('hidden'); }
  } catch (err) {
    showToast('Erro ao concluir tarefa: ' + err.message, 'error');
  }
  if (btn) btn.disabled = false;
}

export async function deleteTaskItem(taskId) {
  const ok = await showConfirmModal({
    title: 'Excluir Tarefa',
    message: 'Deseja excluir esta tarefa permanentemente?',
    confirmLabel: 'Excluir'
  });
  if (!ok) return;
  try {
    await deleteDoc(doc(db, ...DATA_PATH, 'tasks', taskId));
    showToast('Tarefa excluída.', 'info');
  } catch (err) {
    showToast('Erro ao excluir: ' + err.message, 'error');
  }
}

export async function submitCustomPackage(event) {
  event.preventDefault();
  try {
    await addDoc(collection(db, ...DATA_PATH, 'packages'), {
      name: document.getElementById('pkgNameInput').value.trim(),
      type: document.getElementById('pkgTypeInput').value,
      price: Number(document.getElementById('pkgPriceInput').value),
      days: Number(document.getElementById('pkgDaysInput').value)
    });
    showToast('Pacote criado com sucesso!', 'success');
    event.target.reset();
  } catch (err) {
    showToast('Erro ao criar pacote: ' + err.message, 'error');
  }
}

export async function deleteCustomPackage(id) {
  const ok = await showConfirmModal({
    title: 'Excluir Pacote',
    message: 'Remover este pacote do catálogo?',
    confirmLabel: 'Excluir'
  });
  if (!ok) return;
  try {
    await deleteDoc(doc(db, ...DATA_PATH, 'packages', id));
    showToast('Pacote removido.', 'info');
  } catch (err) {
    showToast('Erro ao excluir pacote: ' + err.message, 'error');
  }
}

export function onAssignPackageChange() {
  const p = AppState.packages.find(x => x.id === document.getElementById('assignPkgSelect').value);
  if (p) document.getElementById('assignPkgCustomPrice').value = p.price;
}

export async function assignPackageToGuest(event) {
  event.preventDefault();
  const gid = document.getElementById('assignPkgGuestSelect').value;
  const pid = document.getElementById('assignPkgSelect').value;
  const price = Number(document.getElementById('assignPkgCustomPrice').value);
  const pkg = AppState.packages.find(x => x.id === pid);
  if (gid && pkg) {
    try {
      await updateDoc(doc(db, ...DATA_PATH, 'clients', gid), {
        packageId: pkg.id,
        packageName: pkg.name,
        packagePrice: price,
        packagePaymentStatus: document.getElementById('assignPkgPaymentStatus').value
      });
      showToast('Pacote vinculado ao hóspede!', 'success');
    } catch (err) {
      showToast('Erro ao vincular pacote: ' + err.message, 'error');
    }
  }
}

export async function toggleGuestPaymentStatus(id, status) {
  try {
    await updateDoc(doc(db, ...DATA_PATH, 'clients', id), { packagePaymentStatus: status });
    showToast(`Pacote marcado como ${status}!`, 'success');
  } catch (err) {
    showToast('Erro ao atualizar status: ' + err.message, 'error');
  }
}

export async function removeGuestPackage(id) {
  try {
    await updateDoc(doc(db, ...DATA_PATH, 'clients', id), { packageId: '', packageName: '', packagePrice: 0 });
    showToast('Vínculo de pacote removido.', 'info');
  } catch (err) {
    showToast('Erro ao remover pacote: ' + err.message, 'error');
  }
}

export async function handleGenericPhotoPreview(inputElem, imgId) {
  const file = inputElem.files?.[0];
  const imgEl = document.getElementById(imgId);
  if (!file || !imgEl) return;
  try {
    const { dataUrl } = await ImageService.compressAndStamp(file, 'Registro Interno');
    imgEl.src = dataUrl;
    imgEl.classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export function openGuestModal(guestId = '') {
  if (!AppState.isBoss()) return;
  document.getElementById('guestEditId').value = guestId;
  const titleEl = document.getElementById('guestModalTitle');
  const coverInput = document.getElementById('guestCoverFile');
  const vacInput = document.getElementById('guestVaccineFile');
  const coverImg = document.getElementById('guestCoverPreview');
  const vacImg = document.getElementById('guestVaccinePreview');

  if (coverInput) coverInput.value = '';
  if (vacInput) vacInput.value = '';
  if (coverImg) { coverImg.src = ''; coverImg.classList.add('hidden'); }
  if (vacImg) { vacImg.src = ''; vacImg.classList.add('hidden'); }
  document.getElementById('guestExistingCoverUrl').value = '';
  document.getElementById('guestExistingVaccineUrl').value = '';

  if (guestId) {
    const g = AppState.clients.find(c => c.id === guestId);
    if (g) {
      if (titleEl) titleEl.textContent = `Editar Hóspede: ${g.petName}`;
      document.getElementById('guestPetName').value = g.petName || '';
      document.getElementById('guestPetBreed').value = g.petBreed || '';
      document.getElementById('guestPetSex').value = g.petSex || 'Macho';
      document.getElementById('guestPetCastrated').value = g.petCastrated || 'Sim';
      document.getElementById('guestRespName').value = g.respName || g.tutorName || '';
      document.getElementById('guestRespPhone').value = g.respPhone || g.tutorPhone || '';
      document.getElementById('guestRespAddress').value = g.respAddress || '';
      document.getElementById('guestCanil').value = g.canil || 'Canil 01';
      document.getElementById('guestSociability').value = g.sociability || 'Dócil com cães e pessoas';
      document.getElementById('guestCareNotes').value = g.careNotes || '';
      document.getElementById('guestVacV10').value = g.vacV10 || '';
      document.getElementById('guestVacRabia').value = g.vacRabia || '';
      document.getElementById('guestVacGripe').value = g.vacGripe || '';
      if (g.vaccineCoverPhotoUrl) {
        document.getElementById('guestExistingCoverUrl').value = g.vaccineCoverPhotoUrl;
        coverImg.src = g.vaccineCoverPhotoUrl;
        coverImg.classList.remove('hidden');
      }
      if (g.vaccinePhotoUrl) {
        document.getElementById('guestExistingVaccineUrl').value = g.vaccinePhotoUrl;
        vacImg.src = g.vaccinePhotoUrl;
        vacImg.classList.remove('hidden');
      }
    }
  } else {
    if (titleEl) titleEl.textContent = 'Cadastrar Novo Hóspede';
    ['guestPetName', 'guestPetBreed', 'guestRespName', 'guestRespPhone', 'guestRespAddress', 'guestCareNotes', 'guestVacV10', 'guestVacRabia', 'guestVacGripe']
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    document.getElementById('guestPetSex').value = 'Macho';
    document.getElementById('guestPetCastrated').value = 'Sim';
    document.getElementById('guestCanil').value = 'Canil 01';
    document.getElementById('guestSociability').value = 'Dócil com cães e pessoas';
  }
  document.getElementById('modalGuestForm')?.classList.remove('hidden');
}

export async function submitGuestForm(event) {
  event.preventDefault();
  if (!AppState.isBoss()) return;
  const btn = document.getElementById('btnSubmitGuest');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Salvando Hóspede...'; }

  try {
    const editId = document.getElementById('guestEditId').value;
    const rawPhone = document.getElementById('guestRespPhone').value.trim();
    const petName = document.getElementById('guestPetName').value.trim();
    let coverUrl = document.getElementById('guestExistingCoverUrl').value;
    let vacUrl = document.getElementById('guestExistingVaccineUrl').value;
    const coverInput = document.getElementById('guestCoverFile');
    const vacInput = document.getElementById('guestVaccineFile');

    if (coverInput?.files?.[0]) coverUrl = await ImageService.uploadProof(coverInput.files[0], 'vaccines', `Capa • ${petName}`);
    if (vacInput?.files?.[0]) vacUrl = await ImageService.uploadProof(vacInput.files[0], 'vaccines', `Vacinas • ${petName}`);

    const payload = {
      petName,
      petBreed: document.getElementById('guestPetBreed').value.trim(),
      petSex: document.getElementById('guestPetSex').value,
      petCastrated: document.getElementById('guestPetCastrated').value,
      tutorName: document.getElementById('guestRespName').value.trim(),
      respName: document.getElementById('guestRespName').value.trim(),
      tutorPhone: rawPhone,
      respPhone: rawPhone,
      tutorPhoneE164: normalizePhoneE164(rawPhone),
      respAddress: document.getElementById('guestRespAddress').value.trim(),
      canil: document.getElementById('guestCanil').value.trim() || 'Canil 01',
      sociability: document.getElementById('guestSociability').value,
      careNotes: document.getElementById('guestCareNotes').value.trim(),
      vacV10: document.getElementById('guestVacV10')?.value || '',
      vacRabia: document.getElementById('guestVacRabia')?.value || '',
      vacGripe: document.getElementById('guestVacGripe')?.value || '',
      vaccineCoverPhotoUrl: coverUrl,
      vaccinePhotoUrl: vacUrl,
      lgpdConsent: true
    };

    if (editId) {
      await updateDoc(doc(db, ...DATA_PATH, 'clients', editId), payload);
    } else {
      await addDoc(collection(db, ...DATA_PATH, 'clients'), {
        ...payload,
        protocol: SecurityService.generateProtocol(),
        createdAt: serverTimestamp()
      });
    }
    showToast(`Ficha de ${petName} salva com sucesso!`, 'success');
    document.getElementById('modalGuestForm')?.classList.add('hidden');
  } catch (err) {
    showToast('Erro ao salvar hóspede: ' + err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Salvar Ficha do Hóspede'; }
  }
}

export async function submitCategoryTask(event, category) {
  event.preventDefault();
  if (!AppState.isBoss()) return;
  const prefix = { 'Day Care': 'daycare', 'Check-out': 'checkout', 'Banho': 'baths' }[category];
  const title = document.getElementById(`${prefix}TitleInput`).value.trim();
  const assignedTo = document.getElementById(`${prefix}AssigneeInput`).value;
  const scheduledTime = document.getElementById(`${prefix}TimeInput`).value;
  const btn = event.target.querySelector('button[type="submit"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Agendando...'; }

  try {
    await addDoc(collection(db, ...DATA_PATH, 'tasks'), {
      title, category, assignedTo, scheduledTime,
      taskDate: AppState.taskDateFilter || getTodayISO(),
      status: 'pendente',
      createdBy: AppState.currentUser.username,
      createdAt: serverTimestamp()
    });
    showToast(`Tarefa de ${category} agendada!`, 'success');
    event.target.reset();
  } catch (err) {
    showToast('Erro ao agendar: ' + err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '+ Agendar'; }
  }
}

export function openPetSafetyModal(petId) {
  const pet = AppState.clients.find(c => c.id === petId);
  if (!pet) return;
  document.getElementById('safetyPetTitle').textContent = `Manejo Seguro • ${pet.petName}`;
  document.getElementById('safetyPetContent').innerHTML = `
    <div class="p-3 rounded-xl bg-slate-950 border border-slate-800"><strong>Canil:</strong> ${SecurityService.escapeHTML(pet.canil || '-')}</div>
    <div class="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-300"><strong>Sociabilidade:</strong> ${SecurityService.escapeHTML(pet.sociability || '-')}</div>
    ${pet.feedingTimes || pet.feedingPortion ? `<div class="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300"><strong>Alimentação:</strong> ${SecurityService.escapeHTML(pet.feedingTimes || '-')} ${pet.feedingPortion ? `(${SecurityService.escapeHTML(pet.feedingPortion)})` : ''}</div>` : ''}
    ${pet.medicationNotes || pet.medicationSchedule ? `<div class="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300"><strong>Medicação:</strong> ${SecurityService.escapeHTML(pet.medicationNotes || '-')} ${pet.medicationSchedule ? `• ${SecurityService.escapeHTML(pet.medicationSchedule)}` : ''}</div>` : ''}
    ${pet.emergencyContact ? `<div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300"><strong>Contato de Emergência:</strong> ${SecurityService.escapeHTML(pet.emergencyContact)}</div>` : ''}
    ${pet.vetContact ? `<div class="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-300"><strong>Veterinário:</strong> ${SecurityService.escapeHTML(pet.vetContact)}</div>` : ''}
    <div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300"><strong>Observações / Dieta:</strong> ${SecurityService.escapeHTML(pet.careNotes || 'Nenhuma restrição')}</div>
  `;
  document.getElementById('modalPetSafety')?.classList.remove('hidden');
}

export function openRejectModal(taskId) {
  if (!AppState.isBoss()) return;
  document.getElementById('rejectTaskId').value = taskId;
  document.getElementById('rejectReasonInput').value = '';
  document.getElementById('modalRejectPhoto')?.classList.remove('hidden');
}

export async function submitPhotoRejection(event) {
  event.preventDefault();
  if (!AppState.isBoss()) return;
  const taskId = document.getElementById('rejectTaskId').value;
  const reason = document.getElementById('rejectReasonInput').value.trim();
  try {
    await updateDoc(doc(db, ...DATA_PATH, 'tasks', taskId), {
      status: 'reprovada', rejectReason: reason, proofPhotoUrl: ''
    });
    showToast('Refação exigida! O responsável será notificado.', 'warning');
    document.getElementById('modalRejectPhoto')?.classList.add('hidden');
  } catch (err) {
    showToast('Erro ao reprovar tarefa: ' + err.message, 'error');
  }
}

export function openNewTaskModal() {
  const modal = document.getElementById('modalNewTask');
  if (!modal) return;
  const petSelect = document.getElementById('newTaskPetSelect');
  if (petSelect) {
    petSelect.innerHTML = '<option value="">Geral / Área Comum</option>' +
      (AppState.clients || []).map(c => `<option value="${c.id}">${SecurityService.escapeHTML(c.petName)} (${SecurityService.escapeHTML(c.canil || '')})</option>`).join('');
  }
  const dateEl = document.getElementById('newTaskDate');
  if (dateEl) dateEl.value = AppState.taskDateFilter || getTodayISO();
  populateTaskAssigneeSelect();
  modal.classList.remove('hidden');
}

export async function submitNewTask(event) {
  event.preventDefault();
  const btn = document.getElementById('btnSubmitNewTask');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Agendando...'; }
  try {
    const title = document.getElementById('newTaskTitle').value.trim();
    const category = document.getElementById('newTaskCategory').value;
    const petId = document.getElementById('newTaskPetSelect')?.value || '';
    const assignedTo = document.getElementById('newTaskAssignee').value;
    const scheduledTime = document.getElementById('newTaskTime').value;
    const taskDate = document.getElementById('newTaskDate')?.value || AppState.taskDateFilter || getTodayISO();
    const petObj = petId ? AppState.clients.find(c => c.id === petId) : null;
    await addDoc(collection(db, ...DATA_PATH, 'tasks'), {
      title, category, petId, petName: petObj?.petName || '', assignedTo, scheduledTime,
      taskDate,
      status: 'pendente', createdBy: AppState.currentUser?.username || 'sistema', createdAt: serverTimestamp()
    });
    showToast('Tarefa agendada com sucesso!', 'success');
    document.getElementById('modalNewTask')?.classList.add('hidden');
    event.target.reset();
  } catch (err) {
    showToast('Erro ao criar tarefa: ' + err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Agendar Tarefa'; }
  }
}
