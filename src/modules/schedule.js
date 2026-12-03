import { collection, doc, setDoc, onSnapshot, query, where, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';
import { formatDateBR, getTodayISO, SecurityService } from '../services/utils.js';
import { showToast, showConfirmModal } from '../services/toast.js';

function getOffsetDateISO(offsetDays = 1) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getDefaultPeriods() {
  return [
    { id: 'manha', name: 'Manhã', startTime: '07:00', endTime: '13:00', employees: [], notes: '' },
    { id: 'tarde', name: 'Tarde', startTime: '13:00', endTime: '19:00', employees: [], notes: '' },
    { id: 'noite', name: 'Plantão / Noite', startTime: '19:00', endTime: '07:00', employees: [], notes: '' }
  ];
}

function getAllStaffRoster() {
  const base = [{ username: 'adm0000', name: 'Administração Principal', role: 'chefe' }];
  const others = (AppState.teamUsers || [])
    .filter(u => u.username && u.username !== 'adm0000')
    .map(u => ({ username: u.username.toLowerCase(), name: u.name || u.username, role: u.role || 'funcionario' }));
  return [...base, ...others];
}

function clonePeriods(periods) {
  return (Array.isArray(periods) ? periods : []).map((p, idx) => ({
    id: String(p.id || `p_${idx}_${Date.now()}`),
    name: String(p.name || 'Período'),
    startTime: String(p.startTime || '08:00'),
    endTime: String(p.endTime || '12:00'),
    employees: Array.isArray(p.employees) ? [...new Set(p.employees.map(e => String(e).trim().toLowerCase()).filter(Boolean))] : [],
    notes: String(p.notes || '')
  }));
}

function ensureDraftForDate(dateISO) {
  const saved = AppState.schedulesByDate[dateISO];
  if (saved) {
    AppState.draftSchedule = {
      date: dateISO,
      status: saved.status || 'rascunho',
      periods: clonePeriods(saved.periods),
      notes: saved.notes || '',
      publishCount: Number(saved.publishCount || 0),
      publishedBy: saved.publishedBy || ''
    };
  } else {
    AppState.draftSchedule = {
      date: dateISO,
      status: 'rascunho',
      periods: getDefaultPeriods(),
      notes: '',
      publishCount: 0,
      publishedBy: ''
    };
  }
  AppState.scheduleDirty = false;
}

let schedulesUnsubscriber = null;
let schedulesBossMode = null;

export function startSchedulesListener() {
  if (!AppState.currentUser) return;
  const isBossNow = AppState.isBoss();
  if (schedulesUnsubscriber && schedulesBossMode === isBossNow) return;
  if (schedulesUnsubscriber) {
    try { schedulesUnsubscriber(); } catch (_) {}
    schedulesUnsubscriber = null;
  }
  schedulesBossMode = isBossNow;
  AppState.schedulesListenerActive = true;

  const colRef = collection(db, ...DATA_PATH, 'schedules');
  // Chefe lê rascunhos e publicadas; funcionário comum só lê escalas publicadas (respeita Firestore Rules)
  const q = isBossNow ? colRef : query(colRef, where('status', '==', 'publicada'));

  schedulesUnsubscriber = onSnapshot(q, (snap) => {
    const map = {};
    snap.docs.forEach(d => {
      map[d.id] = { id: d.id, ...d.data() };
    });
    AppState.schedulesByDate = map;

    if (AppState.isBoss() && !AppState.scheduleDirty) {
      ensureDraftForDate(AppState.selectedScheduleDate);
      renderScheduleTab();
    }
    renderMyScheduleBanner();
  }, err => console.error('[Escala] Erro listener schedules:', err.code, err.message));

  AppState.unsubscribers.push(schedulesUnsubscriber);
}

// =============================================================================
// BANNER SOMENTE LEITURA PARA FUNCIONÁRIOS (HOJE E AMANHÃ PUBLICADOS)
// =============================================================================
export function renderMyScheduleBanner() {
  const container = document.getElementById('myScheduleBanner');
  if (!container || !AppState.currentUser) return;

  const me = (AppState.currentUser.username || '').trim().toLowerCase();
  const todayISO = getTodayISO();
  const tomorrowISO = getOffsetDateISO(1);

  const cards = [];
  [
    { iso: todayISO, label: 'Hoje' },
    { iso: tomorrowISO, label: 'Amanhã' }
  ].forEach(({ iso, label }) => {
    const sched = AppState.schedulesByDate[iso];
    if (!sched || sched.status !== 'publicada') return;

    const myPeriods = (sched.periods || []).filter(p =>
      Array.isArray(p.employees) && p.employees.map(e => String(e).toLowerCase()).includes(me)
    );

    if (myPeriods.length > 0) {
      const shiftBadges = myPeriods.map(p =>
        `<span class="px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 text-xs font-bold">${SecurityService.escapeHTML(p.name)} <span class="font-mono text-[11px] text-indigo-300">(${SecurityService.escapeHTML(p.startTime)}–${SecurityService.escapeHTML(p.endTime)})</span></span>`
      ).join('');
      cards.push(`
        <div class="p-3.5 rounded-2xl bg-indigo-950/60 border border-indigo-500/40 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-xl bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 flex items-center justify-center flex-shrink-0"><i class="fa-solid fa-calendar-week"></i></div>
            <div>
              <div class="text-xs font-extrabold text-slate-50">Sua Escala — ${label} (${formatDateBR(iso)})</div>
              ${sched.notes ? `<div class="text-[11px] text-slate-300 mt-0.5">${SecurityService.escapeHTML(sched.notes)}</div>` : ''}
            </div>
          </div>
          <div class="flex flex-wrap gap-1.5">${shiftBadges}</div>
        </div>
      `);
    } else if (!AppState.isBoss()) {
      cards.push(`
        <div class="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-400">
          <span><i class="fa-solid fa-mug-hot text-emerald-400 mr-2"></i><strong>Escala de ${label} (${formatDateBR(iso)}) publicada:</strong> você não está escalado(a) neste dia (Folga).</span>
        </div>
      `);
    }
  });

  if (cards.length === 0) {
    container.innerHTML = '';
    container.classList.add('hidden');
    return;
  }

  container.innerHTML = cards.join('');
  container.classList.remove('hidden');
}

// =============================================================================
// PAINEL DE MONTAGEM DE ESCALA (ESTRITAMENTE CHEFE / GERÊNCIA)
// =============================================================================
export function selectScheduleDate(dateISO) {
  if (!AppState.isBoss()) return;
  const clean = String(dateISO || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return;
  AppState.selectedScheduleDate = clean;
  ensureDraftForDate(clean);
  renderScheduleTab();
}

export function selectScheduleDateQuick(offsetDays) {
  selectScheduleDate(getOffsetDateISO(offsetDays));
}

const WEEKDAY_META = [
  { article: 'último', name: 'domingo' },
  { article: 'última', name: 'segunda' },
  { article: 'última', name: 'terça' },
  { article: 'última', name: 'quarta' },
  { article: 'última', name: 'quinta' },
  { article: 'última', name: 'sexta' },
  { article: 'último', name: 'sábado' }
];

function formatISODateLocal(dateObj) {
  return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
}

export function copyPreviousDaySchedule() {
  if (!AppState.isBoss()) return;
  const baseDate = new Date(`${AppState.selectedScheduleDate}T00:00:00`);
  if (Number.isNaN(baseDate.getTime())) return;

  const weekday = WEEKDAY_META[baseDate.getDay()];
  let foundISO = '';
  let foundSched = null;

  // Procura a escala mais recente do mesmo dia da semana (-7, -14, -21, -28 dias)
  for (let weeks = 1; weeks <= 4; weeks++) {
    const candidate = new Date(baseDate);
    candidate.setDate(baseDate.getDate() - (weeks * 7));
    const iso = formatISODateLocal(candidate);
    const sched = AppState.schedulesByDate[iso];
    if (sched && Array.isArray(sched.periods) && sched.periods.length > 0) {
      foundISO = iso;
      foundSched = sched;
      break;
    }
  }

  if (!foundSched) {
    const lastWeek = new Date(baseDate);
    lastWeek.setDate(baseDate.getDate() - 7);
    showToast(`Nenhuma escala salva encontrada para ${weekday.article} ${weekday.name} (${formatDateBR(formatISODateLocal(lastWeek))}) ou semanas anteriores.`, 'warning');
    return;
  }

  if (!AppState.draftSchedule) ensureDraftForDate(AppState.selectedScheduleDate);
  AppState.draftSchedule.periods = clonePeriods(foundSched.periods);
  AppState.draftSchedule.notes = foundSched.notes || '';
  AppState.scheduleDirty = true;
  renderScheduleTab();
  showToast(`Escala copiada de ${weekday.article} ${weekday.name} (${formatDateBR(foundISO)})! Revise e publique quando estiver pronta.`, 'info');
}

export function updateScheduleNotes(val) {
  if (!AppState.isBoss() || !AppState.draftSchedule) return;
  AppState.draftSchedule.notes = String(val || '').slice(0, 500);
  AppState.scheduleDirty = true;
  updateScheduleStatusBadge();
}

export function addCustomSchedulePeriod(event) {
  event.preventDefault();
  if (!AppState.isBoss()) return;
  if (!AppState.draftSchedule) ensureDraftForDate(AppState.selectedScheduleDate);

  if (AppState.draftSchedule.periods.length >= 12) {
    showToast('Limite máximo de 12 períodos por dia atingido.', 'warning');
    return;
  }

  const name = (document.getElementById('newPeriodNameInput')?.value || '').trim();
  const startTime = document.getElementById('newPeriodStartInput')?.value || '08:00';
  const endTime = document.getElementById('newPeriodEndInput')?.value || '12:00';
  const notes = (document.getElementById('newPeriodNotesInput')?.value || '').trim();

  if (!name) {
    showToast('Informe o nome do período (ex: Manhã, Recreação, Plantão).', 'warning');
    return;
  }

  AppState.draftSchedule.periods.push({
    id: `p_${Date.now()}`,
    name: name.slice(0, 60),
    startTime,
    endTime,
    employees: [],
    notes: notes.slice(0, 160)
  });
  AppState.scheduleDirty = true;
  event.target.reset();
  renderScheduleTab();
  showToast(`Período "${name}" adicionado à escala!`, 'success');
}

export function updatePeriodField(periodIdx, field, value) {
  if (!AppState.isBoss() || !AppState.draftSchedule) return;
  const p = AppState.draftSchedule.periods[periodIdx];
  if (!p) return;
  if (field === 'name') p.name = String(value || '').slice(0, 60);
  else if (field === 'startTime') p.startTime = String(value || '').slice(0, 10);
  else if (field === 'endTime') p.endTime = String(value || '').slice(0, 10);
  else if (field === 'notes') p.notes = String(value || '').slice(0, 160);
  AppState.scheduleDirty = true;
  updateScheduleStatusBadge();
}

export async function removeSchedulePeriod(periodIdx) {
  if (!AppState.isBoss() || !AppState.draftSchedule) return;
  if (AppState.draftSchedule.periods.length <= 1) {
    showToast('A escala precisa manter pelo menos 1 período.', 'warning');
    return;
  }
  const p = AppState.draftSchedule.periods[periodIdx];
  const ok = await showConfirmModal({
    title: 'Remover Período',
    message: `Remover o período "${p?.name || ''}" desta escala?`,
    confirmLabel: 'Remover'
  });
  if (!ok) return;

  AppState.draftSchedule.periods.splice(periodIdx, 1);
  AppState.scheduleDirty = true;
  renderScheduleTab();
}

export function assignEmployeeToPeriod(periodIdx, username) {
  if (!AppState.isBoss() || !AppState.draftSchedule) return;
  const p = AppState.draftSchedule.periods[periodIdx];
  const clean = String(username || '').trim().toLowerCase();
  if (!p || !clean) return;
  if (!p.employees.includes(clean)) {
    p.employees.push(clean);
    AppState.scheduleDirty = true;
    renderScheduleTab();
  }
}

export function removeEmployeeFromPeriod(periodIdx, username) {
  if (!AppState.isBoss() || !AppState.draftSchedule) return;
  const p = AppState.draftSchedule.periods[periodIdx];
  const clean = String(username || '').trim().toLowerCase();
  if (!p || !clean) return;
  p.employees = p.employees.filter(u => u !== clean);
  AppState.scheduleDirty = true;
  renderScheduleTab();
}

function buildSchedulePayload(statusOverride = null) {
  const draft = AppState.draftSchedule;
  const assignedSet = new Set();
  const cleanPeriods = draft.periods.map((p, idx) => {
    const emps = [...new Set((p.employees || []).map(e => String(e).trim().toLowerCase()).filter(Boolean))];
    emps.forEach(u => assignedSet.add(u));
    return {
      id: p.id || `p_${idx}`,
      name: (p.name || `Período ${idx + 1}`).trim().slice(0, 60),
      startTime: p.startTime || '08:00',
      endTime: p.endTime || '12:00',
      employees: emps,
      notes: (p.notes || '').trim().slice(0, 160)
    };
  });

  const existing = AppState.schedulesByDate[draft.date];
  return {
    date: draft.date,
    status: statusOverride || existing?.status || draft.status || 'rascunho',
    periods: cleanPeriods,
    notes: (draft.notes || '').trim().slice(0, 500),
    assignedUsers: Array.from(assignedSet).slice(0, 50),
    updatedBy: AppState.currentUser?.username || 'adm0000',
    updatedAt: serverTimestamp(),
    publishedBy: existing?.publishedBy || '',
    publishedAt: existing?.publishedAt || '',
    publishCount: Number(existing?.publishCount || 0)
  };
}

export async function saveScheduleDraft(silent = false) {
  if (!AppState.isBoss()) return false;
  if (!AppState.draftSchedule) ensureDraftForDate(AppState.selectedScheduleDate);

  const btn = document.getElementById('btnSaveScheduleDraft');
  if (btn && !silent) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Salvando...'; }

  try {
    const payload = buildSchedulePayload();
    await setDoc(doc(db, ...DATA_PATH, 'schedules', payload.date), payload);
    AppState.scheduleDirty = false;
    updateScheduleStatusBadge();
    if (!silent) showToast(`Escala de ${formatDateBR(payload.date)} salva!`, 'success');
    return true;
  } catch (err) {
    showToast('Erro ao salvar escala: ' + err.message, 'error');
    return false;
  } finally {
    if (btn && !silent) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-floppy-disk mr-1.5"></i>Salvar Rascunho'; }
  }
}

export async function publishCurrentSchedule() {
  if (!AppState.isBoss()) return;
  if (!AppState.draftSchedule) ensureDraftForDate(AppState.selectedScheduleDate);

  const totalAssigned = new Set(
    AppState.draftSchedule.periods.flatMap(p => p.employees || [])
  ).size;

  if (totalAssigned === 0) {
    showToast('Atribua pelo menos um funcionário a um período antes de publicar a escala.', 'warning');
    return;
  }

  const dateBR = formatDateBR(AppState.draftSchedule.date);
  const ok = await showConfirmModal({
    title: `Publicar Escala — ${dateBR}`,
    message: `A escala será liberada para a equipe e ${totalAssigned} funcionário(s) escalado(s) receberão notificação Push com seus turnos. Continuar?`,
    confirmLabel: 'Publicar e Notificar',
    variant: 'primary'
  });
  if (!ok) return;

  const btn = document.getElementById('btnPublishSchedule');
  const origHtml = btn ? btn.innerHTML : 'Publicar Escala & Notificar Equipe';
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Publicando...'; }

  try {
    const saved = await saveScheduleDraft(true);
    if (!saved) return;

    const publishFn = httpsCallable(functions, 'publishTeamSchedule');
    const res = await publishFn({ date: AppState.draftSchedule.date });
    const count = Number(res?.data?.notifiedCount || totalAssigned);
    const removed = Number(res?.data?.removedNotifiedCount || 0);
    const extra = removed > 0 ? ` (${removed} removido(s) também avisado(s))` : '';
    showToast(`Escala de ${dateBR} publicada! ${count} funcionário(s) notificado(s)${extra}.`, 'success', 5500);
  } catch (err) {
    showToast('Erro ao publicar escala: ' + (err?.message || err), 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
  }
}

export async function copyScheduleWhatsAppText() {
  if (!AppState.isBoss() || !AppState.draftSchedule) return;
  const d = AppState.draftSchedule;
  const lines = [
    `📅 *Escala CanilFlow — ${formatDateBR(d.date)}*`,
    ''
  ];
  d.periods.forEach(p => {
    const names = (p.employees || []).map(u => AppState.getDisplayName(u));
    lines.push(`⏰ *${p.name} (${p.startTime}–${p.endTime}):* ${names.length ? names.join(', ') : '_Sem escalados_'}${p.notes ? ` — ${p.notes}` : ''}`);
  });
  if (d.notes) {
    lines.push('', `📝 *Avisos:* ${d.notes}`);
  }
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    showToast('Resumo da escala copiado! Cole no WhatsApp da equipe.', 'success');
  } catch (_) {
    showToast('Não foi possível copiar automaticamente.', 'warning');
  }
}

function updateScheduleStatusBadge() {
  const badge = document.getElementById('scheduleStatusBadge');
  if (!badge || !AppState.draftSchedule) return;
  const saved = AppState.schedulesByDate[AppState.draftSchedule.date];
  if (AppState.scheduleDirty) {
    badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30';
    badge.textContent = 'Alterações não salvas';
  } else if (saved?.status === 'publicada') {
    badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30';
    badge.textContent = `Publicada ✓ (${saved.publishCount || 1}x notificada)`;
  } else if (saved) {
    badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-800 text-slate-300 border border-slate-700';
    badge.textContent = 'Rascunho salvo';
  } else {
    badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-800 text-slate-400 border border-slate-700';
    badge.textContent = 'Nova escala';
  }
}

export function renderScheduleTab() {
  if (!AppState.isBoss()) return;
  const container = document.getElementById('schedulePeriodsContainer');
  if (!container) return;

  if (!AppState.draftSchedule || AppState.draftSchedule.date !== AppState.selectedScheduleDate) {
    ensureDraftForDate(AppState.selectedScheduleDate);
  }

  const draft = AppState.draftSchedule;
  const roster = getAllStaffRoster();

  const dateInput = document.getElementById('scheduleDateInput');
  if (dateInput) dateInput.value = draft.date;

  const titleEl = document.getElementById('scheduleDateHeading');
  if (titleEl) {
    const today = getTodayISO();
    const tomorrow = getOffsetDateISO(1);
    const suffix = draft.date === tomorrow ? ' (Amanhã)' : (draft.date === today ? ' (Hoje)' : '');
    titleEl.textContent = `${formatDateBR(draft.date)}${suffix}`;
  }

  const copyBtnLabel = document.getElementById('btnCopyLastWeekdayLabel');
  if (copyBtnLabel) {
    const baseDate = new Date(`${draft.date}T00:00:00`);
    if (!Number.isNaN(baseDate.getTime())) {
      const wd = WEEKDAY_META[baseDate.getDay()];
      const lastWeek = new Date(baseDate);
      lastWeek.setDate(baseDate.getDate() - 7);
      const ddmm = `${String(lastWeek.getDate()).padStart(2, '0')}/${String(lastWeek.getMonth() + 1).padStart(2, '0')}`;
      copyBtnLabel.textContent = `Copiar ${wd.article} ${wd.name} (${ddmm})`;
    }
  }

  const notesEl = document.getElementById('scheduleNotesInput');
  if (notesEl && notesEl.value !== (draft.notes || '')) {
    notesEl.value = draft.notes || '';
  }

  updateScheduleStatusBadge();

  container.innerHTML = draft.periods.map((p, idx) => {
    const assigned = p.employees || [];
    const available = roster.filter(u => !assigned.includes(u.username));

    return `
      <article class="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div class="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
            <input type="text" value="${SecurityService.escapeHTML(p.name)}" onchange="updatePeriodField(${idx}, 'name', this.value)" class="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm font-extrabold text-slate-50 w-44 outline-none focus:border-indigo-500" />
            <div class="flex items-center gap-1.5 text-xs font-mono text-slate-300">
              <input type="time" value="${SecurityService.escapeHTML(p.startTime)}" onchange="updatePeriodField(${idx}, 'startTime', this.value)" class="px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 outline-none" />
              <span class="text-slate-500">às</span>
              <input type="time" value="${SecurityService.escapeHTML(p.endTime)}" onchange="updatePeriodField(${idx}, 'endTime', this.value)" class="px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 outline-none" />
            </div>
          </div>
          <button type="button" onclick="removeSchedulePeriod(${idx})" class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 text-xs font-bold cursor-pointer" title="Remover período">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>

        <input type="text" value="${SecurityService.escapeHTML(p.notes || '')}" onchange="updatePeriodField(${idx}, 'notes', this.value)" placeholder="Observação deste período (ex: Abertura, higienização, recebimento...)" class="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 outline-none focus:border-indigo-500" />

        <!-- Funcionários Escalados -->
        <div class="space-y-2">
          <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
            <i class="fa-solid fa-user-check mr-1"></i>Escalados neste período (${assigned.length})
          </div>
          <div class="flex flex-wrap gap-2 min-h-[34px]">
            ${assigned.length ? assigned.map(u => `
              <span class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-indigo-600/20 border border-indigo-500/40 text-xs font-bold text-indigo-200">
                <span>${SecurityService.escapeHTML(AppState.getDisplayName(u))}</span>
                <button type="button" onclick="removeEmployeeFromPeriod(${idx}, '${SecurityService.escapeHTML(u)}')" class="w-4 h-4 rounded-full bg-rose-500/30 hover:bg-rose-500 text-rose-200 hover:text-white flex items-center justify-center text-[10px] cursor-pointer" title="Tirar deste período">
                  <i class="fa-solid fa-xmark"></i>
                </button>
              </span>
            `).join('') : '<span class="text-xs text-slate-500 italic">Nenhum funcionário atribuído a este período.</span>'}
          </div>
        </div>

        <!-- Adicionar Funcionário ao Período -->
        <div class="pt-3 border-t border-slate-800/80 space-y-2">
          <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <i class="fa-solid fa-user-plus mr-1"></i>Adicionar ao período
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${available.length ? available.map(u => `
              <button type="button" onclick="assignEmployeeToPeriod(${idx}, '${SecurityService.escapeHTML(u.username)}')" class="px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-emerald-600/20 border border-slate-700 hover:border-emerald-500/40 text-[11px] font-semibold text-slate-300 hover:text-emerald-300 transition cursor-pointer">
                + ${SecurityService.escapeHTML(u.name || u.username)}
              </button>
            `).join('') : '<span class="text-[11px] text-slate-500">Todos os membros da equipe já estão neste período.</span>'}
          </div>
        </div>
      </article>
    `;
  }).join('');

  // Resumo da Equipe no Dia (Escalados vs. Folga)
  const rosterBox = document.getElementById('scheduleRosterSummary');
  if (rosterBox) {
    rosterBox.innerHTML = roster.map(u => {
      const myShifts = draft.periods.filter(p => (p.employees || []).includes(u.username));
      return `
        <div class="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs">
          <div>
            <div class="font-bold text-slate-100">${SecurityService.escapeHTML(u.name || u.username)}</div>
            <div class="text-[10px] font-mono text-slate-500">${SecurityService.escapeHTML(u.username)}</div>
          </div>
          ${myShifts.length
            ? `<div class="flex flex-wrap justify-end gap-1">${myShifts.map(s => `<span class="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-bold">${SecurityService.escapeHTML(s.name)}</span>`).join('')}</div>`
            : `<span class="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] font-bold">Folga</span>`}
        </div>
      `;
    }).join('');
  }
}
