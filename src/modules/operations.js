import { collection, doc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot, query, orderBy, limit, serverTimestamp } from 'firebase/firestore';
import { db, DATA_PATH, appCheckStatus } from '../config/firebase.js';
import { AppState, ALL_TABS, BOSS_ONLY_TABS } from '../state/appState.js';
import {
  formatBRL,
  formatDateTimeBR,
  normalizePhoneE164,
  SecurityService,
  SLAService,
  ImageService,
  exportFinancialCSV,
  openFinancialReportPDF
} from '../services/utils.js';

let tasksUnsubscriber = null;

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
      renderFinanceTab();
      renderOperationsTab('daycare');
      renderOperationsTab('checkout');
      renderOperationsTab('baths');
      renderTeam();
      ensureAuditListenerIfBoss();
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

function renderTaskCardHTML(task) {
  const isBoss = AppState.isBoss();
  const sla = SLAService.evaluateTask(task);
  const isMine = task.assignedTo === AppState.currentUser?.username;
  const pet = AppState.clients.find(c => c.id === task.petId || c.petName === task.petName);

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
          <span class="px-2.5 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-bold uppercase text-indigo-400">${SecurityService.escapeHTML(task.category || 'Rotina')}</span>
          <span class="px-2.5 py-0.5 rounded-md border text-[10px] font-mono font-bold ${bdg}">${sla.label}</span>
        </div>
        <h4 class="font-bold text-sm text-slate-50 mb-2">${SecurityService.escapeHTML(task.title)}</h4>
        <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
          <span><i class="fa-solid fa-user-tag text-slate-500 mr-1"></i><strong>${SecurityService.escapeHTML(AppState.getDisplayName(task.assignedTo))}</strong></span>
          <span>•</span>
          <span class="font-mono"><i class="fa-regular fa-clock text-slate-500 mr-1"></i>${SecurityService.escapeHTML(task.scheduledTime)}</span>
          ${pet ? `<button type="button" onclick="openPetSafetyModal('${pet.id}')" class="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-400 font-bold hover:bg-sky-500/25 cursor-pointer"><i class="fa-solid fa-dog mr-1"></i>${SecurityService.escapeHTML(pet.petName)}</button>` : ''}
        </div>
        ${task.proofPhotoUrl ? `
          <div class="mt-3 relative">
            <img src="${SecurityService.escapeHTML(task.proofPhotoUrl)}" class="w-full h-40 object-cover rounded-xl border border-slate-700 cursor-pointer" onclick="openPhotoLightbox('${SecurityService.escapeHTML(task.proofPhotoUrl)}')"/>
          </div>` : ''}
      </div>
      <div class="pt-3 border-t border-slate-800 flex flex-wrap gap-2 items-center">
        ${task.status !== 'concluida'
          ? `<button type="button" onclick="openCompleteTaskModal('${task.id}')" class="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"><i class="fa-solid fa-camera mr-1"></i>Concluir c/ Foto</button>`
          : `<span class="flex-1 text-[11px] font-semibold text-emerald-500"><i class="fa-solid fa-shield-check mr-1"></i>Concluída por ${SecurityService.escapeHTML(AppState.getDisplayName(task.completedBy))}</span>`}
        ${isBoss ? `<button type="button" onclick="deleteTaskItem('${task.id}')" class="px-3 py-2 rounded-xl bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 text-xs cursor-pointer"><i class="fa-solid fa-trash"></i></button>` : ''}
      </div>
    </article>`;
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

  let list = [...AppState.tasks];
  if (AppState.taskFilter === 'mine') list = list.filter(t => (t.assignedTo || '').trim().toLowerCase() === myUser);
  else if (AppState.taskFilter === 'pending') list = list.filter(t => t.status !== 'concluida');
  else if (AppState.taskFilter === 'completed') list = list.filter(t => t.status === 'concluida');

  container.innerHTML = list.length
    ? list.map(renderTaskCardHTML).join('')
    : `<div class="col-span-full p-8 text-center text-slate-400 text-xs">Nenhuma tarefa encontrada neste filtro.</div>`;

  const total = AppState.tasks.length;
  const completed = AppState.tasks.filter(t => t.status === 'concluida').length;
  const alerts = AppState.tasks.filter(t => {
    const sla = SLAService.evaluateTask(t);
    return sla.state === 'reprovada' || sla.state === 'atrasada' || sla.state === 'lembrete' || (t.status !== 'concluida' && (t.nudgeCount || 0) > 0);
  }).length;

  const eT = document.getElementById('kpiTotalTasks'); if (eT) eT.textContent = total;
  const eC = document.getElementById('kpiCompletedTasks'); if (eC) eC.textContent = completed;
  const eA = document.getElementById('kpiAlertTasks'); if (eA) eA.textContent = alerts;
}

// =============================================================================
// ITEM 10: FINANCEIRO UNIFICADO (PACOTES + CHECK-OUTS) + EXPORTAÇÃO CSV / PDF
// =============================================================================
function buildUnifiedFinancialRows() {
  const packageRows = AppState.clients
    .filter(c => c.packageId || c.packageName)
    .map(c => ({
      source: 'Pacote',
      petName: c.petName || '-',
      tutorName: c.tutorName || c.respName || '-',
      description: c.packageName || 'Pacote',
      nights: '-',
      amount: Number(c.packagePrice || 0),
      status: c.packagePaymentStatus || 'Pendente',
      dateStr: formatDateTimeBR(c.createdAt)
    }));

  const checkoutRows = (AppState.completedPreCheckins || [])
    .filter(d => Number(d.stayTotal || 0) > 0)
    .map(d => ({
      source: 'Check-out',
      petName: d.petName || '-',
      tutorName: d.tutorName || '-',
      description: `Hospedagem (${d.canil || 'Canil'})`,
      nights: d.stayNights || 1,
      amount: Number(d.stayTotal || 0),
      status: d.paymentStatus || 'Pendente',
      dateStr: d.checkoutCompletedAtStr || formatDateTimeBR(d.checkoutCompletedAtISO)
    }));

  return [...checkoutRows, ...packageRows];
}

export function renderFinanceTab() {
  if (!AppState.isBoss()) return;
  const rows = buildUnifiedFinancialRows();
  const paidTotal = rows.filter(r => r.status === 'Pago').reduce((a, b) => a + b.amount, 0);
  const pendingTotal = rows.filter(r => r.status !== 'Pago').reduce((a, b) => a + b.amount, 0);

  const ePT = document.getElementById('finPaidTotal'); if (ePT) ePT.textContent = formatBRL(paidTotal);
  const ePD = document.getElementById('finPendingTotal'); if (ePD) ePD.textContent = formatBRL(pendingTotal);
  const eAC = document.getElementById('finActivePackagesCount'); if (eAC) eAC.textContent = AppState.packages.length;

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

export function handleExportFinancialCSV() {
  if (!AppState.isBoss()) return;
  const rows = buildUnifiedFinancialRows();
  if (rows.length === 0) {
    alert('Não há lançamentos financeiros para exportar.');
    return;
  }
  exportFinancialCSV(rows, `canilflow-financeiro-${new Date().toISOString().slice(0, 10)}.csv`);
}

export function handleExportFinancialPDF() {
  if (!AppState.isBoss()) return;
  const rows = buildUnifiedFinancialRows();
  const paidTotal = rows.filter(r => r.status === 'Pago').reduce((a, b) => a + b.amount, 0);
  const pendingTotal = rows.filter(r => r.status !== 'Pago').reduce((a, b) => a + b.amount, 0);
  openFinancialReportPDF(rows, { paidTotal, pendingTotal });
}

export function renderTeam() {
  if (!AppState.isBoss()) return;
  const m = [{ username: 'adm0000', name: 'Administração Principal', role: 'chefe' }, ...AppState.teamUsers.filter(u => u.username !== 'adm0000')];
  const c = document.getElementById('teamListContainer');
  if (c) {
    c.innerHTML = m.map(u => `
      <div class="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex justify-between items-center">
        <div>
          <div class="font-bold text-sm text-slate-50">${SecurityService.escapeHTML(u.name || u.username)}</div>
          <div class="text-xs font-mono text-indigo-400">${SecurityService.escapeHTML(u.username)}</div>
        </div>
        ${u.username !== 'adm0000' ? `<button type="button" onclick="deleteTeamMember('${u.id}')" class="text-rose-500 cursor-pointer"><i class="fa-solid fa-trash"></i></button>` : ''}
      </div>
    `).join('');
  }
}

export function renderGuests() {
  const c = document.getElementById('guestsGridContainer');
  if (!c) return;
  c.innerHTML = AppState.clients.length ? AppState.clients.map(g => `
    <article class="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
      <div class="flex items-start justify-between gap-2">
        <h4 class="font-extrabold text-slate-50">${SecurityService.escapeHTML(g.petName || g.respName || 'Hóspede')}</h4>
        ${AppState.isBoss() ? `<button type="button" onclick="openGuestModal('${g.id}')" class="text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"><i class="fa-solid fa-pen"></i></button>` : ''}
      </div>
      <div class="text-xs text-slate-400">Resp: ${SecurityService.escapeHTML(g.tutorName || g.respName || '-')} • ${SecurityService.escapeHTML(g.canil || 'Aguardando')}</div>
      <div class="flex flex-wrap gap-2">
        ${g.vaccineCoverPhotoUrl ? `<button type="button" onclick="openPhotoLightbox('${SecurityService.escapeHTML(g.vaccineCoverPhotoUrl)}')" class="px-2 py-1 bg-slate-800 text-emerald-500 text-[10px] rounded cursor-pointer"><i class="fa-solid fa-id-card mr-1"></i>Capa</button>` : ''}
        ${g.vaccinePhotoUrl ? `<button type="button" onclick="openPhotoLightbox('${SecurityService.escapeHTML(g.vaccinePhotoUrl)}')" class="px-2 py-1 bg-slate-800 text-emerald-500 text-[10px] rounded cursor-pointer"><i class="fa-solid fa-syringe mr-1"></i>Vacina</button>` : ''}
      </div>
    </article>
  `).join('') : `<div class="col-span-full p-8 text-center text-slate-400 text-xs">Nenhum hóspede cadastrado na ficha interna.</div>`;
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
  document.getElementById('modalSecurityInfo')?.classList.remove('hidden');
}

// CRUD de tarefas, pacotes, hóspedes e equipe
export function openCompleteTaskModal(taskId) {
  const task = AppState.tasks.find(t => t.id === taskId);
  if (!task) return;
  document.getElementById('completeTaskId').value = task.id;
  document.getElementById('modalCompleteTask')?.classList.remove('hidden');
}

export async function handleProofPhotoPreview(e) {
  if (!e.target.files[0]) return;
  const { dataUrl } = await ImageService.compressAndStamp(e.target.files[0], `CanilFlow • ${AppState.currentUser?.username}`);
  const img = document.getElementById('proofPreviewImg');
  if (img) { img.src = dataUrl; img.classList.remove('hidden'); }
}

export async function submitTaskCompletion(event) {
  event.preventDefault();
  const taskId = document.getElementById('completeTaskId').value;
  const file = document.getElementById('proofCameraInput').files[0];
  if (!file) return;
  const btn = document.getElementById('btnSubmitProof');
  if (btn) btn.disabled = true;
  try {
    const photoUrl = await ImageService.uploadProof(file, 'proofs', `Concluído • ${AppState.currentUser.username}`);
    await updateDoc(doc(db, ...DATA_PATH, 'tasks', taskId), {
      status: 'concluida',
      proofPhotoUrl: photoUrl,
      completedBy: AppState.currentUser.username,
      completedAtStr: new Date().toLocaleTimeString('pt-BR')
    });
    document.getElementById('modalCompleteTask')?.classList.add('hidden');
  } catch (err) {
    alert(err.message);
  }
  if (btn) btn.disabled = false;
}

export async function deleteTaskItem(taskId) {
  if (confirm('Excluir esta tarefa permanentemente?')) {
    await deleteDoc(doc(db, ...DATA_PATH, 'tasks', taskId));
  }
}

export async function submitCustomPackage(event) {
  event.preventDefault();
  await addDoc(collection(db, ...DATA_PATH, 'packages'), {
    name: document.getElementById('pkgNameInput').value.trim(),
    type: document.getElementById('pkgTypeInput').value,
    price: Number(document.getElementById('pkgPriceInput').value),
    days: Number(document.getElementById('pkgDaysInput').value)
  });
  event.target.reset();
}

export async function deleteCustomPackage(id) {
  if (confirm('Excluir pacote?')) await deleteDoc(doc(db, ...DATA_PATH, 'packages', id));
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
    await updateDoc(doc(db, ...DATA_PATH, 'clients', gid), {
      packageId: pkg.id,
      packageName: pkg.name,
      packagePrice: price,
      packagePaymentStatus: document.getElementById('assignPkgPaymentStatus').value
    });
  }
}

export async function toggleGuestPaymentStatus(id, status) {
  await updateDoc(doc(db, ...DATA_PATH, 'clients', id), { packagePaymentStatus: status });
}

export async function removeGuestPackage(id) {
  await updateDoc(doc(db, ...DATA_PATH, 'clients', id), { packageId: '', packageName: '', packagePrice: 0 });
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
    alert(err.message);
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
    document.getElementById('modalGuestForm')?.classList.add('hidden');
  } catch (err) {
    alert('Erro ao salvar hóspede: ' + err.message);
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
      title, category, assignedTo, scheduledTime, status: 'pendente',
      createdBy: AppState.currentUser.username, createdAt: serverTimestamp()
    });
    event.target.reset();
  } catch (err) {
    alert('Erro ao agendar: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '+ Agendar'; }
  }
}

export async function submitTeamMember(event) {
  event.preventDefault();
  const uname = document.getElementById('teamUsernameInput').value.trim().toLowerCase().replace(/@.*/, '');
  await setDoc(doc(db, ...DATA_PATH, 'team_users', uname), {
    username: uname,
    name: document.getElementById('teamNameInput').value.trim(),
    role: document.getElementById('teamRoleInput').value
  });
  event.target.reset();
}

export async function deleteTeamMember(id) {
  if (confirm('Remover membro?')) await deleteDoc(doc(db, ...DATA_PATH, 'team_users', id));
}

export function openPetSafetyModal(petId) {
  const pet = AppState.clients.find(c => c.id === petId);
  if (!pet) return;
  document.getElementById('safetyPetTitle').textContent = `Manejo Seguro • ${pet.petName}`;
  document.getElementById('safetyPetContent').innerHTML = `
    <div class="p-3 rounded-xl bg-slate-950 border border-slate-800"><strong>Canil:</strong> ${SecurityService.escapeHTML(pet.canil || '')}</div>
    <div class="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-300"><strong>Sociabilidade:</strong> ${SecurityService.escapeHTML(pet.sociability || '')}</div>
    <div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300"><strong>Dieta / Medicações:</strong> ${SecurityService.escapeHTML(pet.careNotes || 'Nenhuma restrição')}</div>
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
    document.getElementById('modalRejectPhoto')?.classList.add('hidden');
  } catch (err) {
    alert(err.message);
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
    const petObj = petId ? AppState.clients.find(c => c.id === petId) : null;
    await addDoc(collection(db, ...DATA_PATH, 'tasks'), {
      title, category, petId, petName: petObj?.petName || '', assignedTo, scheduledTime,
      status: 'pendente', createdBy: AppState.currentUser?.username || 'sistema', createdAt: serverTimestamp()
    });
    document.getElementById('modalNewTask')?.classList.add('hidden');
    event.target.reset();
  } catch (err) {
    alert('Erro ao criar tarefa: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Agendar Tarefa'; }
  }
}
