import { collection, doc, addDoc, updateDoc, onSnapshot, query, where, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';
import {
  formatDateBR,
  formatDateTimeBR,
  formatBRL,
  getTodayISO,
  normalizePhoneE164,
  SecurityService,
  ImageService,
  renderVaccineBadgesHTML,
  buildCheckoutWhatsAppUrl,
  openCheckoutReceiptPDF
} from '../services/utils.js';
import { showToast, showConfirmModal, showPromptModal } from '../services/toast.js';
import { generatePixPayload, generatePixQrDataUrl } from '../services/pix.js';
import { renderStaffOccupancyWidget } from '../services/capacity.js';
import { syncTutorDiaryListeners } from './petDiary.js';

function buildPixPayloadForDog(dog, amountOverride = null) {
  const pixKey = (AppState.kennelSettings.pixKey || '').trim();
  const amount = amountOverride !== null ? Number(amountOverride) : Number(dog?.stayTotal || 0);
  if (!pixKey || amount <= 0) return '';
  return generatePixPayload({
    pixKey,
    merchantName: AppState.kennelSettings.pixMerchantName || 'CANILFLOW HOTEL',
    merchantCity: AppState.kennelSettings.pixMerchantCity || 'BRASILIA',
    amount,
    txid: `CF${String(dog?.id || 'ESTADIA').slice(0, 12).toUpperCase()}`
  });
}

function populateBoxesSelect(selectEl, excludeDocId = '', selectedValue = '') {
  if (!selectEl) return;
  const total = Number(AppState.kennelSettings.totalBoxes || 15);
  const occupiedBoxes = new Set(
    (AppState.activePreCheckins || [])
      .filter(d => d.id !== excludeDocId && d.canil)
      .map(d => d.canil)
  );
  let html = '';
  for (let i = 1; i <= total; i++) {
    const label = `Canil ${String(i).padStart(2, '0')}`;
    const busy = occupiedBoxes.has(label);
    html += `<option value="${label}">${label}${busy ? ' (Ocupado)' : ' (Livre)'}</option>`;
  }
  selectEl.innerHTML = html;
  if (selectedValue) selectEl.value = selectedValue;
}

export function startPreCheckinStaffListeners(onFinanceRefresh) {
  const preCheckinsRef = collection(db, ...DATA_PATH, 'pre_checkins');

  const unsubActive = onSnapshot(query(preCheckinsRef, where('status', '==', 'ativo')), (snapshot) => {
    AppState.activePreCheckins = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    const activeEl = document.getElementById('kpiActiveGuests');
    if (activeEl) activeEl.textContent = snapshot.size;
    renderStaffActiveGuests();
    renderStaffOccupancyWidget();
  }, err => console.error('[Firestore] Erro KPI ativos:', err.code, err.message));

  const unsubPending = onSnapshot(query(preCheckinsRef, where('status', '==', 'pendente')), (snapshot) => {
    AppState.pendingPreCheckins = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    const pendingEl = document.getElementById('kpiPendingPreCheckins');
    if (pendingEl) pendingEl.textContent = `${snapshot.size} aguardando check-in`;
    renderStaffPendingCheckins();
  }, err => console.error('[Firestore] Erro KPI pendentes:', err.code, err.message));

  const unsubCompleted = onSnapshot(query(preCheckinsRef, where('status', '==', 'concluido')), (snapshot) => {
    AppState.completedPreCheckins = snapshot.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.checkoutCompletedAtISO || '').localeCompare(a.checkoutCompletedAtISO || ''));
    renderStaffCompletedCheckouts();
    if (typeof onFinanceRefresh === 'function') onFinanceRefresh();
  }, err => console.error('[Firestore] Erro histórico check-outs:', err.code, err.message));

  AppState.unsubscribers.push(unsubActive, unsubPending, unsubCompleted);
}

export function renderStaffPendingCheckins() {
  const listContainer = document.getElementById('staffPendingCheckins');
  if (!listContainer) return;

  const list = AppState.pendingPreCheckins || [];
  if (list.length === 0) {
    listContainer.innerHTML = '<p class="text-slate-400 text-sm font-medium col-span-full bg-slate-900 border border-slate-800 rounded-2xl p-5">Nenhuma chegada pendente neste momento. O canil está tranquilo! 🐾</p>';
    return;
  }

  listContainer.innerHTML = list.map((data) => {
    const dateStr = formatDateBR(data.checkinDate);
    const vac = renderVaccineBadgesHTML(data.vaccines, data.checkinDate);
    const notesHtml = data.careNotes
      ? `<p class="text-xs text-amber-500 mt-2 bg-amber-500/10 p-2 rounded-xl border border-amber-500/20"><strong>⚠️ Notas:</strong> ${SecurityService.escapeHTML(data.careNotes)}</p>`
      : '';
    const routinePills = [];
    if (data.feedingTimes) routinePills.push(`<span class="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 text-[10px]"><i class="fa-solid fa-bowl-food mr-1"></i>${SecurityService.escapeHTML(data.feedingTimes)}</span>`);
    if (data.medicationSchedule) routinePills.push(`<span class="px-2 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/25 text-[10px]"><i class="fa-solid fa-pills mr-1"></i>${SecurityService.escapeHTML(data.medicationSchedule)}</span>`);
    if (data.contractAccepted) routinePills.push(`<span class="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/25 text-[10px]"><i class="fa-solid fa-file-signature mr-1"></i>Termo OK</span>`);

    const docButtons = [];
    if (data.vaccineCoverPhotoUrl) docButtons.push(`<button type="button" onclick="openPhotoLightbox('${SecurityService.escapeHTML(data.vaccineCoverPhotoUrl)}')" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 text-[10px] font-bold cursor-pointer"><i class="fa-solid fa-id-card mr-1"></i>Capa</button>`);
    if (data.vaccinePhotoUrl) docButtons.push(`<button type="button" onclick="openPhotoLightbox('${SecurityService.escapeHTML(data.vaccinePhotoUrl)}')" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 text-[10px] font-bold cursor-pointer"><i class="fa-solid fa-syringe mr-1"></i>Carteirinha</button>`);

    return `
      <article class="bg-slate-900 rounded-2xl p-5 border ${vac.report.overall === 'expired' ? 'border-rose-500/50' : 'border-slate-800'} shadow-sm flex flex-col justify-between gap-4">
        <div>
          <div class="flex justify-between items-start gap-2 mb-2">
            <h4 class="font-extrabold text-base text-slate-50">
              🐶 ${SecurityService.escapeHTML(data.petName || 'Cão')}
              <span class="text-xs font-normal text-slate-400 ml-1">(${SecurityService.escapeHTML(data.petBreed || 'Sem raça')})</span>
            </h4>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${vac.report.badgeClass} flex-shrink-0">${SecurityService.escapeHTML(vac.report.overallLabel)}</span>
          </div>
          <div class="space-y-1.5 mt-2.5 text-xs text-slate-300">
            <p><i class="fa-solid fa-user text-slate-400 w-5"></i>${SecurityService.escapeHTML(data.tutorName || '-')}</p>
            <p><i class="fa-brands fa-whatsapp text-emerald-500 w-5"></i>${SecurityService.escapeHTML(data.tutorPhone || '-')}</p>
            <p><i class="fa-solid fa-calendar-day text-slate-400 w-5"></i>Previsão: <strong class="text-slate-100">${SecurityService.escapeHTML(dateStr)}</strong>${data.checkoutDatePlanned ? ` → ${SecurityService.escapeHTML(formatDateBR(data.checkoutDatePlanned))}` : ''}</p>
          </div>
          ${vac.html}
          ${routinePills.length ? `<div class="flex flex-wrap gap-1.5 mt-2">${routinePills.join('')}</div>` : ''}
          ${docButtons.length ? `<div class="flex flex-wrap gap-1.5 mt-2.5">${docButtons.join('')}</div>` : ''}
          ${notesHtml}
        </div>
        <div class="flex gap-2">
          <button type="button" onclick="openStaffCheckinModal('${data.id}')" class="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition shadow-md cursor-pointer">
            Receber Cão <i class="fa-solid fa-arrow-right ml-1.5"></i>
          </button>
          <button type="button" onclick="cancelPendingPreCheckin('${data.id}')" class="px-3 py-2.5 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-400 rounded-xl text-xs font-bold transition cursor-pointer" title="Cancelar / Recusar Pré-Check-in">
            <i class="fa-solid fa-ban"></i>
          </button>
        </div>
      </article>
    `;
  }).join('');
}

export async function cancelPendingPreCheckin(docId) {
  const record = (AppState.pendingPreCheckins || []).find(p => p.id === docId);
  if (!record) return;
  const reason = await showPromptModal({
    title: `Cancelar Pré-Check-in • ${record.petName || 'Cão'}`,
    message: 'Informe o motivo do cancelamento ou recusa (ex: desistência, vacina vencida, teste):',
    defaultValue: 'Desistência do responsável',
    confirmLabel: 'Confirmar Cancelamento'
  });
  if (reason === null) return;

  try {
    await updateDoc(doc(db, ...DATA_PATH, 'pre_checkins', docId), {
      status: 'cancelado',
      cancelReason: reason.slice(0, 300),
      cancelledAt: new Date().toISOString(),
      cancelledBy: AppState.currentUser?.username || 'equipe'
    });
    SecurityService.logAudit('PRÉ-CHECKIN CANCELADO', `${record.petName || docId} cancelado: ${reason}`);
    showToast(`Pré-check-in de ${record.petName || 'cão'} cancelado.`, 'info');
  } catch (err) {
    showToast('Erro ao cancelar pré-check-in: ' + err.message, 'error');
  }
}

export function openStaffCheckinModal(docId, fallbackPetName = '', fallbackTutorName = '') {
  const record = (AppState.pendingPreCheckins || []).find(p => p.id === docId);
  const petName = record?.petName || fallbackPetName || 'Cão';
  const tutorName = record?.tutorName || fallbackTutorName || '-';
  document.getElementById('checkinDocId').value = docId;
  document.getElementById('checkinDogName').innerText = '🐶 ' + petName;
  document.getElementById('checkinTutorInfo').innerText = 'Tutor: ' + tutorName;

  populateBoxesSelect(document.getElementById('checkinCanilSelect'));

  const autoBox = document.getElementById('checkinAutoTasksWrapper');
  const autoCb = document.getElementById('checkinAutoTasksCheckbox');
  const autoSummary = document.getElementById('checkinAutoTasksSummary');
  const assigneeSel = document.getElementById('checkinRoutineAssigneeSelect');

  if (assigneeSel) {
    const list = [{ username: 'adm0000', name: 'Administração' }, ...AppState.teamUsers.filter(u => u.username !== 'adm0000')];
    assigneeSel.innerHTML = list.map(u => `<option value="${SecurityService.escapeHTML(u.username)}">${SecurityService.escapeHTML(u.name || u.username)}</option>`).join('');
    if (AppState.currentUser?.username) assigneeSel.value = AppState.currentUser.username;
  }

  const hasRoutine = Boolean((record?.feedingTimes || '').trim() || (record?.medicationSchedule || '').trim());
  if (autoBox && autoCb && autoSummary) {
    if (hasRoutine) {
      const parts = [];
      if (record.feedingTimes) parts.push(`Alimentação (${record.feedingTimes}${record.feedingPortion ? ` • ${record.feedingPortion}` : ''})`);
      if (record.medicationSchedule) parts.push(`Medicação (${record.medicationSchedule}${record.medicationNotes ? ` • ${record.medicationNotes}` : ''})`);
      autoSummary.textContent = parts.join(' | ');
      autoCb.checked = true;
      autoBox.classList.remove('hidden');
    } else {
      autoCb.checked = false;
      autoBox.classList.add('hidden');
    }
  }

  document.getElementById('modalStaffCheckin')?.classList.remove('hidden');
}

async function syncGuestRecordOnCheckin(record, canil) {
  if (!record || !AppState.isBoss()) return;
  try {
    const phoneE164 = record.tutorPhoneE164 || normalizePhoneE164(record.tutorPhone || '');
    const existing = AppState.clients.find(c =>
      (c.petName || '').trim().toLowerCase() === (record.petName || '').trim().toLowerCase() &&
      ((phoneE164 && c.tutorPhoneE164 === phoneE164) || (c.tutorName || '').trim().toLowerCase() === (record.tutorName || '').trim().toLowerCase())
    );

    const clientPayload = {
      respName: record.tutorName || 'Responsável',
      tutorName: record.tutorName || 'Responsável',
      tutorPhone: record.tutorPhone || '',
      respPhone: record.tutorPhone || '',
      tutorPhoneE164: phoneE164,
      petName: record.petName || 'Cão',
      petBreed: record.petBreed || 'Sem raça',
      canil: canil || 'Canil 01',
      sociability: record.sociability || 'Dócil',
      careNotes: record.careNotes || '',
      emergencyContact: record.emergencyContact || '',
      vetContact: record.vetContact || '',
      feedingTimes: record.feedingTimes || '',
      feedingPortion: record.feedingPortion || '',
      medicationNotes: record.medicationNotes || '',
      medicationSchedule: record.medicationSchedule || '',
      vacV10: record.vaccines?.v8 || '',
      vacRabia: record.vaccines?.rabies || '',
      vacGripe: record.vaccines?.flu || '',
      vacVermifugo: record.vaccines?.deworming || '',
      vacAntipulgas: record.vaccines?.flea || '',
      vaccineCoverPhotoUrl: record.vaccineCoverPhotoUrl || '',
      vaccinePhotoUrl: record.vaccinePhotoUrl || '',
      lgpdConsent: true
    };

    if (existing) {
      await updateDoc(doc(db, ...DATA_PATH, 'clients', existing.id), clientPayload);
    } else {
      await addDoc(collection(db, ...DATA_PATH, 'clients'), {
        ...clientPayload,
        protocol: SecurityService.generateProtocol(),
        createdAt: serverTimestamp()
      });
    }
  } catch (err) {
    console.warn('[Check-in -> Clients] Sincronização opcional ignorada:', err.message);
  }
}

export async function confirmDogArrival(event) {
  event.preventDefault();
  const docId = document.getElementById('checkinDocId').value;
  const canil = document.getElementById('checkinCanilSelect')?.value || 'Canil 01';
  const occupiedBy = (AppState.activePreCheckins || []).find(d => d.canil === canil);
  if (occupiedBy) {
    const proceed = await showConfirmModal({
      title: `${canil} já está ocupado`,
      message: `${occupiedBy.petName} já está alocado no ${canil}. Deseja hospedar ambos juntos no mesmo box?`,
      confirmLabel: 'Sim, alocar juntos',
      variant: 'primary'
    });
    if (!proceed) return;
  }

  const btn = event.target.querySelector('button[type="submit"]');
  const originalText = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>A gravar check-in...';

  try {
    const photoInput = document.getElementById('belongingsPhoto');
    const record = (AppState.pendingPreCheckins || []).find(p => p.id === docId);
    const shouldGenerateTasks = document.getElementById('checkinAutoTasksCheckbox')?.checked;
    const routineAssignee = document.getElementById('checkinRoutineAssigneeSelect')?.value || AppState.currentUser?.username || 'adm0000';
    let photoUrl = '';

    if (photoInput.files.length > 0) {
      const file = photoInput.files[0];
      photoUrl = await ImageService.uploadProof(file, 'belongings', `Pertences • ${record?.petName || docId}`);
    }

    const docRef = doc(db, ...DATA_PATH, 'pre_checkins', docId);
    await updateDoc(docRef, {
      status: 'ativo',
      canil,
      belongingsPhotoUrl: photoUrl,
      checkinCompletedAt: new Date().toISOString(),
      checkinCompletedBy: AppState.currentUser?.email || AppState.currentUser?.username || 'Equipa'
    });

    await syncGuestRecordOnCheckin(record, canil);

    let routineMsg = '';
    if (shouldGenerateTasks) {
      try {
        const genFn = httpsCallable(functions, 'generatePetRoutineTasks');
        const res = await genFn({ preCheckinId: docId, assignedTo: routineAssignee });
        const created = Number(res?.data?.createdCount || 0);
        if (created > 0) routineMsg = ` + ${created} tarefa(s) de rotina criadas!`;
      } catch (routineErr) {
        console.warn('[Rotina Automática] Aviso:', routineErr.message);
      }
    }

    SecurityService.logAudit('CHECK-IN', `Check-in de ${record?.petName || docId} no ${canil} com foto dos pertences.${routineMsg}`);
    showToast(`Check-in efetuado no ${canil}!${routineMsg}`, 'success');
    document.getElementById('modalStaffCheckin')?.classList.add('hidden');
    event.target.reset();
  } catch (error) {
    console.error('Falha ao concluir check-in:', error);
    showToast('Erro ao gravar check-in: ' + error.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalText;
  }
}

// =============================================================================
// CHECK-IN RÁPIDO PARA CLIENTE RECORRENTE (RECEPÇÃO)
// =============================================================================
export function openQuickReturningCheckinModal() {
  const sel = document.getElementById('quickClientSelect');
  const dateInput = document.getElementById('quickCheckinDate');
  const outInput = document.getElementById('quickCheckoutDate');
  const clients = (AppState.clients || []).filter(c => c.petName && !String(c.tutorName || '').includes('Anonimizado'));

  if (clients.length === 0) {
    showToast('Ainda não há clientes salvos na ficha interna de Hóspedes.', 'warning');
    return;
  }

  if (sel) {
    sel.innerHTML = clients.map(c =>
      `<option value="${SecurityService.escapeHTML(c.id)}">🐶 ${SecurityService.escapeHTML(c.petName)} (${SecurityService.escapeHTML(c.tutorName || c.respName || '-')})</option>`
    ).join('');
  }
  if (dateInput) dateInput.value = getTodayISO();
  if (outInput) outInput.value = '';
  onQuickClientChange();
  document.getElementById('modalQuickReturningCheckin')?.classList.remove('hidden');
}

export function onQuickClientChange() {
  const clientId = document.getElementById('quickClientSelect')?.value;
  const infoBox = document.getElementById('quickClientPreviewBox');
  if (!infoBox) return;
  const c = (AppState.clients || []).find(x => x.id === clientId);
  if (!c) {
    infoBox.innerHTML = '';
    return;
  }
  const checkinDate = document.getElementById('quickCheckinDate')?.value || getTodayISO();
  const vacObj = { v8: c.vacV10 || '', rabies: c.vacRabia || '', flu: c.vacGripe || '', deworming: c.vacVermifugo || '', flea: c.vacAntipulgas || '' };
  const vac = renderVaccineBadgesHTML(vacObj, checkinDate);
  infoBox.innerHTML = `
    <div class="text-xs text-slate-300 space-y-1">
      <div><strong>Pet:</strong> ${SecurityService.escapeHTML(c.petName)} (${SecurityService.escapeHTML(c.petBreed || 'Sem raça')})</div>
      <div><strong>Tutor:</strong> ${SecurityService.escapeHTML(c.tutorName || c.respName || '-')} • ${SecurityService.escapeHTML(c.tutorPhone || c.respPhone || c.tutorPhoneE164 || '-')}</div>
      ${c.feedingTimes ? `<div><strong>Alimentação:</strong> ${SecurityService.escapeHTML(c.feedingTimes)} ${c.feedingPortion ? `(${SecurityService.escapeHTML(c.feedingPortion)})` : ''}</div>` : ''}
      ${c.medicationSchedule ? `<div><strong>Medicação:</strong> ${SecurityService.escapeHTML(c.medicationNotes || '')} • ${SecurityService.escapeHTML(c.medicationSchedule)}</div>` : ''}
    </div>
    ${vac.html}
  `;
}

export async function submitQuickReturningCheckin(event) {
  event.preventDefault();
  const clientId = document.getElementById('quickClientSelect')?.value;
  const checkinDate = document.getElementById('quickCheckinDate')?.value || getTodayISO();
  const checkoutDatePlanned = document.getElementById('quickCheckoutDate')?.value || '';
  const c = (AppState.clients || []).find(x => x.id === clientId);
  if (!c) return;

  const btn = document.getElementById('btnSubmitQuickCheckin');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Preparando...'; }

  try {
    const newRef = await addDoc(collection(db, ...DATA_PATH, 'pre_checkins'), {
      petName: c.petName || 'Cão',
      petBreed: c.petBreed || 'Sem raça',
      tutorName: c.tutorName || c.respName || 'Responsável',
      tutorPhone: c.tutorPhone || c.respPhone || c.tutorPhoneE164 || '-',
      tutorPhoneE164: c.tutorPhoneE164 || normalizePhoneE164(c.tutorPhone || c.respPhone || ''),
      checkinDate,
      checkoutDatePlanned,
      sociability: c.sociability || 'Dócil',
      careNotes: c.careNotes || '',
      emergencyContact: c.emergencyContact || '',
      vetContact: c.vetContact || '',
      feedingTimes: c.feedingTimes || '',
      feedingPortion: c.feedingPortion || '',
      medicationNotes: c.medicationNotes || '',
      medicationSchedule: c.medicationSchedule || '',
      vaccineCoverPhotoUrl: c.vaccineCoverPhotoUrl || '',
      vaccinePhotoUrl: c.vaccinePhotoUrl || '',
      vaccines: {
        v8: c.vacV10 || '',
        rabies: c.vacRabia || '',
        flu: c.vacGripe || '',
        deworming: c.vacVermifugo || '',
        flea: c.vacAntipulgas || ''
      },
      status: 'pendente',
      lgpdConsent: true,
      createdAt: new Date().toISOString(),
      tutorUid: null
    });

    document.getElementById('modalQuickReturningCheckin')?.classList.add('hidden');
    showToast(`${c.petName} carregado! Aloque o box e tire a foto dos pertences.`, 'info');
    setTimeout(() => openStaffCheckinModal(newRef.id, c.petName, c.tutorName || c.respName), 250);
  } catch (err) {
    showToast('Erro ao iniciar check-in rápido: ' + err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = 'Continuar para Check-in'; }
  }
}

// =============================================================================
// HÓSPEDES ATIVOS + EDITAR ESTADIA EM ANDAMENTO
// =============================================================================
export function renderStaffActiveGuests() {
  const container = document.getElementById('staffActiveGuests');
  if (!container) return;

  const list = AppState.activePreCheckins || [];
  if (list.length === 0) {
    container.innerHTML = '<p class="text-slate-400 text-sm font-medium col-span-full bg-slate-900 border border-slate-800 rounded-2xl p-5">Nenhum hóspede ativo no momento.</p>';
    return;
  }

  container.innerHTML = list.map((dog) => {
    const checkinStr = formatDateTimeBR(dog.checkinCompletedAt || dog.checkinDate);
    const vac = renderVaccineBadgesHTML(dog.vaccines, dog.checkinDate);
    const notesHtml = dog.careNotes
      ? `<p class="text-xs text-amber-500 mt-2 bg-amber-500/10 p-2 rounded-xl border border-amber-500/20"><strong>⚠️ Cuidados:</strong> ${SecurityService.escapeHTML(dog.careNotes)}</p>`
      : '';
    const extraInfo = [];
    if (dog.feedingTimes || dog.feedingPortion) {
      extraInfo.push(`<div><i class="fa-solid fa-bowl-food text-emerald-400 w-4"></i><strong>Ração:</strong> ${SecurityService.escapeHTML(dog.feedingTimes || '-')} ${dog.feedingPortion ? `(${SecurityService.escapeHTML(dog.feedingPortion)})` : ''}</div>`);
    }
    if (dog.medicationNotes || dog.medicationSchedule) {
      extraInfo.push(`<div><i class="fa-solid fa-pills text-rose-400 w-4"></i><strong>Medicação:</strong> ${SecurityService.escapeHTML(dog.medicationNotes || '-')} ${dog.medicationSchedule ? `• ${SecurityService.escapeHTML(dog.medicationSchedule)}` : ''}</div>`);
    }
    if (dog.emergencyContact) {
      extraInfo.push(`<div><i class="fa-solid fa-phone-volume text-amber-400 w-4"></i><strong>Emergência:</strong> ${SecurityService.escapeHTML(dog.emergencyContact)}</div>`);
    }
    if (dog.vetContact) {
      extraInfo.push(`<div><i class="fa-solid fa-stethoscope text-sky-400 w-4"></i><strong>Vet:</strong> ${SecurityService.escapeHTML(dog.vetContact)}</div>`);
    }

    return `
      <article class="bg-slate-900 rounded-2xl p-5 border border-emerald-500/30 shadow-sm flex flex-col justify-between gap-4">
        <div class="space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h4 class="font-extrabold text-base text-slate-50">
                🐶 ${SecurityService.escapeHTML(dog.petName || 'Cão')}
                <span class="text-xs font-normal text-slate-400 ml-1">(${SecurityService.escapeHTML(dog.petBreed || 'Sem raça')})</span>
              </h4>
              <p class="text-[11px] text-slate-400 mt-0.5"><i class="fa-solid fa-user mr-1"></i>${SecurityService.escapeHTML(dog.tutorName || '-')} • ${SecurityService.escapeHTML(dog.tutorPhone || '-')}</p>
            </div>
            <div class="flex flex-col items-end gap-1 flex-shrink-0">
              <div class="flex items-center gap-1.5">
                <button type="button" onclick="openEditActiveStayModal('${dog.id}')" class="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-indigo-400 border border-slate-700 cursor-pointer" title="Editar Box, Previsão ou Rotina"><i class="fa-solid fa-pen mr-1"></i>Editar</button>
                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">Ativo</span>
              </div>
              ${dog.canil ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-950 text-indigo-400 border border-slate-800">${SecurityService.escapeHTML(dog.canil)}</span>` : ''}
            </div>
          </div>

          <div class="text-[11px] text-slate-400 font-mono flex flex-wrap items-center justify-between gap-2">
            <span><i class="fa-solid fa-right-to-bracket text-emerald-500 mr-1.5"></i>${SecurityService.escapeHTML(checkinStr)}${dog.checkoutDatePlanned ? ` • Prev. saída ${SecurityService.escapeHTML(formatDateBR(dog.checkoutDatePlanned))}` : ''}</span>
          </div>

          ${vac.html}

          ${extraInfo.length ? `<div class="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-300 space-y-1">${extraInfo.join('')}</div>` : ''}

          ${dog.belongingsPhotoUrl ? `
            <div class="relative rounded-xl overflow-hidden border border-slate-800 bg-slate-950">
              <img src="${SecurityService.escapeHTML(dog.belongingsPhotoUrl)}" alt="Pertences de ${SecurityService.escapeHTML(dog.petName)}" onclick="openPhotoLightbox('${SecurityService.escapeHTML(dog.belongingsPhotoUrl)}')" class="w-full h-32 object-cover cursor-pointer hover:opacity-90 transition" />
              <span class="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-md bg-black/70 text-[10px] text-white font-semibold"><i class="fa-solid fa-bag-shopping text-amber-400 mr-1"></i>Pertences</span>
            </div>
          ` : ''}

          ${notesHtml}
        </div>

        <div class="pt-3 border-t border-slate-800 grid grid-cols-2 gap-2">
          <button type="button" onclick="openPetDiaryModal('${dog.id}')" class="py-2.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-500 font-bold text-xs transition cursor-pointer">
            <i class="fa-solid fa-book-open mr-1"></i>Diário
          </button>
          <button type="button" onclick="openStaffCheckoutModal('${dog.id}')" class="py-2.5 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs shadow-md transition cursor-pointer">
            <i class="fa-solid fa-door-open mr-1"></i>Efetuar Check-out
          </button>
        </div>
      </article>
    `;
  }).join('');
}

export function openEditActiveStayModal(docId) {
  const dog = (AppState.activePreCheckins || []).find(d => d.id === docId);
  if (!dog) return;
  document.getElementById('editStayDocId').value = dog.id;
  document.getElementById('editStayDogTitle').textContent = `Editar Estadia • ${dog.petName || 'Cão'}`;
  populateBoxesSelect(document.getElementById('editStayCanilSelect'), dog.id, dog.canil || 'Canil 01');
  document.getElementById('editStayCheckoutDate').value = dog.checkoutDatePlanned || '';
  document.getElementById('editStayFeedingTimes').value = dog.feedingTimes || '';
  document.getElementById('editStayFeedingPortion').value = dog.feedingPortion || '';
  document.getElementById('editStayMedicationNotes').value = dog.medicationNotes || '';
  document.getElementById('editStayMedicationSchedule').value = dog.medicationSchedule || '';
  document.getElementById('editStayEmergencyContact').value = dog.emergencyContact || '';
  document.getElementById('editStayVetContact').value = dog.vetContact || '';
  document.getElementById('editStayCareNotes').value = dog.careNotes || '';
  document.getElementById('modalEditActiveStay')?.classList.remove('hidden');
}

export async function submitEditActiveStay(event) {
  event.preventDefault();
  const docId = document.getElementById('editStayDocId').value;
  const dog = (AppState.activePreCheckins || []).find(d => d.id === docId);
  if (!dog) return;

  const canil = document.getElementById('editStayCanilSelect').value;
  const occupiedBy = (AppState.activePreCheckins || []).find(d => d.id !== docId && d.canil === canil);
  if (occupiedBy && canil !== dog.canil) {
    const ok = await showConfirmModal({
      title: `${canil} já está ocupado`,
      message: `${occupiedBy.petName} já está no ${canil}. Deseja mover ${dog.petName} para o mesmo box?`,
      confirmLabel: 'Confirmar Troca',
      variant: 'primary'
    });
    if (!ok) return;
  }

  try {
    await updateDoc(doc(db, ...DATA_PATH, 'pre_checkins', docId), {
      canil,
      checkoutDatePlanned: document.getElementById('editStayCheckoutDate').value || '',
      feedingTimes: document.getElementById('editStayFeedingTimes').value.trim(),
      feedingPortion: document.getElementById('editStayFeedingPortion').value.trim(),
      medicationNotes: document.getElementById('editStayMedicationNotes').value.trim(),
      medicationSchedule: document.getElementById('editStayMedicationSchedule').value.trim(),
      emergencyContact: document.getElementById('editStayEmergencyContact').value.trim(),
      vetContact: document.getElementById('editStayVetContact').value.trim(),
      careNotes: document.getElementById('editStayCareNotes').value.trim()
    });
    SecurityService.logAudit('ESTADIA EDITADA', `Dados de estadia de ${dog.petName} atualizados (Box: ${canil}).`);
    showToast(`Estadia de ${dog.petName} atualizada!`, 'success');
    document.getElementById('modalEditActiveStay')?.classList.add('hidden');
  } catch (err) {
    showToast('Erro ao atualizar estadia: ' + err.message, 'error');
  }
}

// =============================================================================
// CHECK-OUT + SERVIÇOS EXTRAS + DESCONTO + FORMA DE PAGAMENTO + PIX OFFLINE
// =============================================================================
export function renderCheckoutExtrasList() {
  const listEl = document.getElementById('checkoutExtrasList');
  if (!listEl) return;
  const extras = AppState.checkoutExtras || [];
  if (extras.length === 0) {
    listEl.innerHTML = '<div class="text-[11px] text-slate-500">Nenhum serviço extra adicionado.</div>';
    return;
  }
  listEl.innerHTML = extras.map((item, idx) => `
    <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs">
      <span class="text-slate-200 truncate">${SecurityService.escapeHTML(item.label)}</span>
      <div class="flex items-center gap-2 flex-shrink-0">
        <span class="font-mono font-bold text-emerald-400">+ ${formatBRL(item.amount)}</span>
        <button type="button" onclick="removeCheckoutExtra(${idx})" class="text-rose-400 hover:text-rose-300 cursor-pointer"><i class="fa-solid fa-xmark"></i></button>
      </div>
    </div>
  `).join('');
}

export function addCheckoutExtra(presetLabel = '', presetAmount = null) {
  const labelInput = document.getElementById('checkoutExtraLabelInput');
  const amtInput = document.getElementById('checkoutExtraAmountInput');
  const label = (presetLabel || labelInput?.value || '').trim().slice(0, 80);
  const amount = Number(presetAmount !== null ? presetAmount : (amtInput?.value || 0));

  if (!label || amount <= 0) {
    showToast('Informe o nome do serviço extra e um valor maior que zero.', 'warning');
    return;
  }
  if ((AppState.checkoutExtras || []).length >= 20) {
    showToast('Limite de 20 serviços extras atingido.', 'warning');
    return;
  }

  AppState.checkoutExtras.push({ label, amount: Number(amount.toFixed(2)) });
  if (!presetLabel && labelInput) labelInput.value = '';
  if (presetAmount === null && amtInput) amtInput.value = '';
  renderCheckoutExtrasList();
  recalcCheckoutTotal();
}

export function removeCheckoutExtra(idx) {
  AppState.checkoutExtras.splice(idx, 1);
  renderCheckoutExtrasList();
  recalcCheckoutTotal();
}

export async function refreshCheckoutPixPreview() {
  const box = document.getElementById('checkoutPixPreviewBox');
  const qrImg = document.getElementById('checkoutPixQrImg');
  const codeInput = document.getElementById('checkoutPixCodeInput');
  if (!box || !qrImg || !codeInput) return;

  if (!AppState.isBoss()) {
    box.classList.add('hidden');
    codeInput.value = '';
    qrImg.src = '';
    return;
  }

  const docId = document.getElementById('checkoutDocId')?.value;
  const amount = Number(document.getElementById('checkoutStayTotalInput')?.value || 0);
  const method = document.getElementById('checkoutPaymentMethodInput')?.value || 'Pix';
  const dog = (AppState.activePreCheckins || []).find(d => d.id === docId) || { id: docId };

  const payload = method === 'Pix' ? buildPixPayloadForDog(dog, amount) : '';
  if (!payload) {
    box.classList.add('hidden');
    codeInput.value = '';
    qrImg.src = '';
    return;
  }

  codeInput.value = payload;
  const qrDataUrl = await generatePixQrDataUrl(payload);
  if (qrDataUrl) qrImg.src = qrDataUrl;
  box.classList.remove('hidden');
}

export async function copyCheckoutPix() {
  const code = document.getElementById('checkoutPixCodeInput')?.value || '';
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    showToast('Código Pix Copia e Cola copiado!', 'success');
  } catch (_) {
    showToast('Selecione e copie o código Pix manualmente.', 'info');
  }
}

export function openStaffCheckoutModal(docId) {
  const dog = (AppState.activePreCheckins || []).find(d => d.id === docId);
  if (!dog) return;

  AppState.checkoutExtras = [];
  document.getElementById('checkoutDocId').value = dog.id;
  document.getElementById('checkoutDogName').textContent = `🐶 ${dog.petName || 'Cão'} (${dog.petBreed || 'Sem raça'})`;
  document.getElementById('checkoutTutorInfo').textContent = `Tutor: ${dog.tutorName || '-'} • ${dog.tutorPhone || '-'}${dog.canil ? ` • ${dog.canil}` : ''}`;
  document.getElementById('checkoutCheckinTime').textContent = `Check-in: ${formatDateTimeBR(dog.checkinCompletedAt || dog.checkinDate)}`;

  const startDate = new Date(dog.checkinCompletedAt || `${dog.checkinDate}T00:00:00`);
  const now = new Date();
  const diffDays = Number.isNaN(startDate.getTime()) ? 1 : Math.max(1, Math.ceil((now - startDate) / (1000 * 60 * 60 * 24)));

  const nightsInput = document.getElementById('checkoutNightsInput');
  const discountInput = document.getElementById('checkoutDiscountInput');
  const payStatusSel = document.getElementById('checkoutPaymentStatusInput');
  const payMethodSel = document.getElementById('checkoutPaymentMethodInput');
  if (nightsInput) nightsInput.value = diffDays;
  if (discountInput) discountInput.value = '0';
  if (payStatusSel) payStatusSel.value = 'Pago';
  if (payMethodSel) payMethodSel.value = 'Pix';

  const imgEl = document.getElementById('checkoutBelongingsImg');
  const noPhotoEl = document.getElementById('checkoutNoPhotoMsg');
  if (dog.belongingsPhotoUrl) {
    imgEl.src = dog.belongingsPhotoUrl;
    imgEl.classList.remove('hidden');
    noPhotoEl.classList.add('hidden');
  } else {
    imgEl.src = '';
    imgEl.classList.add('hidden');
    noPhotoEl.classList.remove('hidden');
  }

  const confirmBox = document.getElementById('checkoutReturnConfirm');
  const notesInput = document.getElementById('checkoutNotesInput');
  if (confirmBox) confirmBox.checked = false;
  if (notesInput) notesInput.value = '';

  const isBoss = AppState.isBoss();
  document.getElementById('checkoutFinancialWrapper')?.classList.toggle('hidden', !isBoss);

  renderCheckoutExtrasList();
  if (isBoss) {
    recalcCheckoutTotal();
  } else {
    document.getElementById('checkoutPixPreviewBox')?.classList.add('hidden');
  }
  document.getElementById('modalStaffCheckout')?.classList.remove('hidden');
}

export function recalcCheckoutTotal() {
  if (!AppState.isBoss()) return;
  const nights = Math.max(1, Number(document.getElementById('checkoutNightsInput')?.value || 1));
  const dailyRate = Number(AppState.kennelSettings.dailyRate || 90);
  const extrasSum = (AppState.checkoutExtras || []).reduce((acc, item) => acc + Number(item.amount || 0), 0);
  const discount = Math.max(0, Number(document.getElementById('checkoutDiscountInput')?.value || 0));
  const total = Math.max(0, (nights * dailyRate) + extrasSum - discount);

  const totalInput = document.getElementById('checkoutStayTotalInput');
  if (totalInput) totalInput.value = total.toFixed(2);
  refreshCheckoutPixPreview();
}

export async function confirmDogCheckout(event) {
  event.preventDefault();
  const isBoss = AppState.isBoss();
  const docId = document.getElementById('checkoutDocId').value;
  const notes = (document.getElementById('checkoutNotesInput')?.value || '').trim();
  const stayNights = Math.max(1, Number(document.getElementById('checkoutNightsInput')?.value || 1));
  const stayDiscount = isBoss ? Math.max(0, Number(document.getElementById('checkoutDiscountInput')?.value || 0)) : 0;
  const extraServices = isBoss ? (AppState.checkoutExtras || []).slice(0, 20).map(e => ({ label: e.label, amount: Number(e.amount) })) : [];
  const extraServicesTotal = isBoss ? Number(extraServices.reduce((a, b) => a + b.amount, 0).toFixed(2)) : 0;
  const stayTotal = isBoss ? Math.max(0, Number(document.getElementById('checkoutStayTotalInput')?.value || 0)) : 0;
  const paymentStatus = isBoss ? (document.getElementById('checkoutPaymentStatusInput')?.value || 'Pendente') : 'Pendente';
  const paymentMethod = isBoss ? (document.getElementById('checkoutPaymentMethodInput')?.value || 'Pix') : '';
  const btn = document.getElementById('btnConfirmCheckout');
  const originalHtml = btn ? btn.innerHTML : 'Confirmar Check-out';

  if (!docId) return;
  const dog = (AppState.activePreCheckins || []).find(d => d.id === docId);

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Finalizando...';
  }

  try {
    const now = new Date();
    const docRef = doc(db, ...DATA_PATH, 'pre_checkins', docId);
    const updatePayload = {
      status: 'concluido',
      checkoutCompletedAt: serverTimestamp(),
      checkoutCompletedAtISO: now.toISOString(),
      checkoutCompletedAtStr: now.toLocaleString('pt-BR'),
      checkoutCompletedBy: AppState.currentUser?.username || AppState.currentUser?.email || 'Equipa',
      belongingsReturnedConfirmed: true,
      checkoutNotes: notes,
      stayNights,
      paymentStatus
    };
    if (isBoss) {
      updatePayload.stayDiscount = stayDiscount;
      updatePayload.extraServices = extraServices;
      updatePayload.extraServicesTotal = extraServicesTotal;
      updatePayload.stayTotal = stayTotal;
      updatePayload.paymentMethod = paymentMethod;
    }

    await updateDoc(docRef, updatePayload);

    SecurityService.logAudit(
      'CHECK-OUT',
      isBoss
        ? `Check-out de ${dog?.petName || docId} (${stayNights}d • ${formatBRL(stayTotal)} • ${paymentMethod} • ${paymentStatus}).`
        : `Check-out operacional de ${dog?.petName || docId} (${stayNights}d • pertences devolvidos).`
    );
    showToast(isBoss ? `Check-out concluído! Saída registrada (${paymentMethod}).` : 'Check-out concluído e pertences confirmados!', 'success');
    document.getElementById('modalStaffCheckout')?.classList.add('hidden');
  } catch (err) {
    console.error('[Check-out] Erro ao concluir saída:', err);
    showToast('Erro ao concluir check-out: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}

export function setSearchCheckouts(value) {
  AppState.searchCheckouts = String(value || '').trim().toLowerCase();
  renderStaffCompletedCheckouts();
}

export async function toggleCheckoutPaymentStatus(docId, nextStatus) {
  if (!AppState.isBoss()) {
    showToast('Apenas o administrador (Chefe/ADM) pode alterar o status de pagamento.', 'warning');
    return;
  }
  try {
    await updateDoc(doc(db, ...DATA_PATH, 'pre_checkins', docId), { paymentStatus: nextStatus });
    const dog = (AppState.completedPreCheckins || []).find(d => d.id === docId);
    SecurityService.logAudit('PAGAMENTO CHECK-OUT', `${dog?.petName || docId} marcado como ${nextStatus}.`);
    showToast(`Pagamento marcado como ${nextStatus}!`, 'success');
  } catch (err) {
    showToast('Erro ao atualizar pagamento: ' + err.message, 'error');
  }
}

export function renderStaffCompletedCheckouts() {
  const container = document.getElementById('staffCompletedCheckouts');
  const countEl = document.getElementById('completedCheckoutsCount');
  if (!container) return;

  let list = AppState.completedPreCheckins || [];
  if (countEl) countEl.textContent = `${list.length} concluído(s)`;

  if (AppState.searchCheckouts) {
    const q = AppState.searchCheckouts;
    list = list.filter(d =>
      (d.petName || '').toLowerCase().includes(q) ||
      (d.tutorName || '').toLowerCase().includes(q) ||
      (d.tutorPhone || '').toLowerCase().includes(q) ||
      (d.canil || '').toLowerCase().includes(q)
    );
  }

  if (list.length === 0) {
    container.innerHTML = '<p class="text-slate-400 text-xs col-span-full bg-slate-900 border border-slate-800 rounded-2xl p-5">Nenhum check-out encontrado.</p>';
    return;
  }

  const isBoss = AppState.isBoss();
  container.innerHTML = list.slice(0, 18).map(dog => {
    const pixPayload = isBoss ? buildPixPayloadForDog(dog) : '';
    const waUrl = buildCheckoutWhatsAppUrl(dog, pixPayload, isBoss);
    const isPaid = dog.paymentStatus === 'Pago';
    const extrasCount = Array.isArray(dog.extraServices) ? dog.extraServices.length : 0;
    return `
      <article class="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3">
        <div class="space-y-1.5">
          <div class="flex items-start justify-between gap-2">
            <h4 class="font-extrabold text-sm text-slate-50">🐶 ${SecurityService.escapeHTML(dog.petName || 'Cão')}</h4>
            <div class="flex items-center gap-1">
              ${isBoss && dog.paymentMethod ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">${SecurityService.escapeHTML(dog.paymentMethod)}</span>` : ''}
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-400 border border-sky-500/30">Concluído</span>
            </div>
          </div>
          <p class="text-[11px] text-slate-400">${SecurityService.escapeHTML(dog.tutorName || '-')} • ${SecurityService.escapeHTML(dog.tutorPhone || '-')}</p>
          <div class="text-[11px] font-mono text-slate-300 space-y-0.5">
            <div><i class="fa-solid fa-right-to-bracket text-emerald-500 w-4"></i>${SecurityService.escapeHTML(formatDateTimeBR(dog.checkinCompletedAt || dog.checkinDate))}</div>
            <div><i class="fa-solid fa-door-open text-sky-400 w-4"></i>${SecurityService.escapeHTML(dog.checkoutCompletedAtStr || formatDateTimeBR(dog.checkoutCompletedAtISO))}</div>
          </div>
          ${isBoss && extrasCount > 0 ? `<div class="text-[10px] text-indigo-400">+ ${extrasCount} serviço(s) extra(s) ${Number(dog.stayDiscount || 0) > 0 ? `• Desc. ${formatBRL(dog.stayDiscount)}` : ''}</div>` : ''}
          ${isBoss && dog.stayTotal !== undefined ? `
            <div class="flex items-center justify-between gap-2 pt-1">
              <span class="text-xs font-bold ${isPaid ? 'text-emerald-500' : 'text-amber-500'}">
                ${formatBRL(dog.stayTotal)} (${dog.stayNights || 1}d • ${SecurityService.escapeHTML(dog.paymentStatus || 'Pendente')})
              </span>
              <button type="button" onclick="toggleCheckoutPaymentStatus('${dog.id}', '${isPaid ? 'Pendente' : 'Pago'}')" class="px-2 py-0.5 rounded-lg text-[10px] font-bold border transition cursor-pointer ${isPaid ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700' : 'bg-emerald-600 border-emerald-500 text-white hover:bg-emerald-500'}">
                ${isPaid ? 'Marcar Pendente' : 'Confirmar Pgto'}
              </button>
            </div>
          ` : ''}
        </div>
        <div class="pt-2.5 border-t border-slate-800 flex gap-2">
          <a href="${SecurityService.escapeHTML(waUrl)}" target="_blank" rel="noopener noreferrer" class="flex-1 py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold text-center transition">
            <i class="fa-brands fa-whatsapp mr-1"></i>WhatsApp${isBoss && pixPayload && !isPaid ? ' + Pix' : ''}
          </a>
          ${isBoss ? `
            <button type="button" onclick="printCheckoutReceipt('${dog.id}')" class="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-bold transition cursor-pointer" title="Comprovante PDF">
              <i class="fa-solid fa-file-pdf text-rose-400 mr-1"></i>PDF
            </button>
          ` : ''}
        </div>
      </article>
    `;
  }).join('');
}

export async function printCheckoutReceipt(docId) {
  if (!AppState.isBoss()) return;
  const dog = (AppState.completedPreCheckins || []).find(d => d.id === docId);
  if (!dog) return;
  const pixPayload = buildPixPayloadForDog(dog);
  const qrDataUrl = pixPayload && dog.paymentStatus !== 'Pago' ? await generatePixQrDataUrl(pixPayload) : '';
  const opened = openCheckoutReceiptPDF(dog, pixPayload, qrDataUrl);
  if (!opened) showToast('Permita pop-ups para gerar o comprovante PDF.', 'warning');
}

export function renderTutorPets() {
  if (!AppState.tutorUser) return;
  const listContainer = document.getElementById('tutorPetsList');
  if (!listContainer) return;

  const preCheckinsRef = collection(db, ...DATA_PATH, 'pre_checkins');
  const q = query(preCheckinsRef, where('tutorUid', '==', AppState.tutorUser.uid));

  const unsub = onSnapshot(q, (snapshot) => {
    AppState.tutorPreCheckins = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    listContainer.innerHTML = '';

    syncTutorDiaryListeners(AppState.tutorPreCheckins);

    if (snapshot.empty) {
      listContainer.innerHTML = `
        <div class="text-center p-8 bg-slate-900 rounded-2xl border border-slate-800">
          <i class="fa-solid fa-dog text-4xl text-slate-500 mb-3"></i>
          <p class="text-slate-400 text-sm">Ainda não tem nenhum pet registado em Pré-Check-in.</p>
        </div>
      `;
      return;
    }

    AppState.tutorPreCheckins.forEach((data) => {
      let statusColor = 'bg-amber-500/15 text-amber-500 border-amber-500/40';
      let statusText = 'Em Análise';
      if (data.status === 'ativo') {
        statusColor = 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40';
        statusText = 'Hospedado (Ativo)';
      } else if (data.status === 'concluido') {
        statusColor = 'bg-sky-500/15 text-sky-400 border-sky-500/40';
        statusText = 'Check-out Concluído';
      } else if (data.status === 'cancelado') {
        statusColor = 'bg-slate-800 text-slate-400 border-slate-700';
        statusText = 'Cancelado';
      }

      const vac = renderVaccineBadgesHTML(data.vaccines, data.checkinDate);
      const checkinDateFormatted = formatDateBR(data.checkinDate);
      const checkoutInfo = data.checkoutCompletedAtStr
        ? `<p class="text-[11px] text-sky-400 mt-1"><i class="fa-solid fa-door-open mr-1"></i>Saída registrada: ${SecurityService.escapeHTML(data.checkoutCompletedAtStr)}</p>`
        : '';

      const card = document.createElement('div');
      card.className = 'bg-slate-900 rounded-2xl p-5 border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm';
      card.innerHTML = `
        <div class="flex items-start gap-4">
          <div class="w-14 h-14 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center text-2xl shadow-inner flex-shrink-0">
            🐶
          </div>
          <div>
            <h4 class="text-base font-extrabold text-slate-50">${SecurityService.escapeHTML(data.petName || 'Cão')} ${data.canil ? `<span class="text-xs font-mono text-indigo-400 ml-1">(${SecurityService.escapeHTML(data.canil)})</span>` : ''}</h4>
            <p class="text-xs text-slate-400">${SecurityService.escapeHTML(data.petBreed || 'Sem raça')} • Check-in: ${SecurityService.escapeHTML(checkinDateFormatted)}</p>
            ${vac.html}
            ${checkoutInfo}
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2.5">
          ${data.belongingsPhotoUrl ? `<button type="button" onclick="openPhotoLightbox('${SecurityService.escapeHTML(data.belongingsPhotoUrl)}')" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition cursor-pointer"><i class="fa-solid fa-bag-shopping text-amber-400 mr-1.5"></i>Pertences</button>` : ''}
          <span class="px-3 py-1 rounded-full text-xs font-bold border ${statusColor}">
            ${statusText}
          </span>
        </div>
      `;
      listContainer.appendChild(card);
    });
  }, err => console.error('Erro ao carregar cães do tutor:', err));

  AppState.unsubscribers.push(unsub);
}
