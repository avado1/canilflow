import { collection, doc, addDoc, updateDoc, onSnapshot, query, where, serverTimestamp } from 'firebase/firestore';
import { db, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';
import {
  formatDateBR,
  formatDateTimeBR,
  formatBRL,
  normalizePhoneE164,
  SecurityService,
  ImageService,
  renderVaccineBadgesHTML,
  buildCheckoutWhatsAppUrl,
  openCheckoutReceiptPDF
} from '../services/utils.js';
import { renderStaffOccupancyWidget } from '../services/capacity.js';
import { syncTutorDiaryListeners } from './petDiary.js';

export function startPreCheckinStaffListeners(onFinanceRefresh) {
  const preCheckinsRef = collection(db, ...DATA_PATH, 'pre_checkins');

  // 1) Hóspedes Ativos
  const unsubActive = onSnapshot(query(preCheckinsRef, where('status', '==', 'ativo')), (snapshot) => {
    AppState.activePreCheckins = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    const activeEl = document.getElementById('kpiActiveGuests');
    if (activeEl) activeEl.textContent = snapshot.size;
    renderStaffActiveGuests();
    renderStaffOccupancyWidget();
  }, err => console.error('[Firestore] Erro KPI ativos:', err.code, err.message));

  // 2) Chegadas Pendentes
  const unsubPending = onSnapshot(query(preCheckinsRef, where('status', '==', 'pendente')), (snapshot) => {
    AppState.pendingPreCheckins = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    const pendingEl = document.getElementById('kpiPendingPreCheckins');
    if (pendingEl) pendingEl.textContent = `${snapshot.size} aguardando check-in`;
    renderStaffPendingCheckins();
  }, err => console.error('[Firestore] Erro KPI pendentes:', err.code, err.message));

  // 3) Histórico de Check-outs Concluídos (Item 3 + Item 10 Financeiro)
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
      ? `<p class="text-xs text-amber-500 mt-2.5 bg-amber-500/10 p-2.5 rounded-xl border border-amber-500/20"><strong>⚠️ Notas:</strong> ${SecurityService.escapeHTML(data.careNotes)}</p>`
      : '';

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
            <p><i class="fa-solid fa-calendar-day text-slate-400 w-5"></i>Previsão: <strong class="text-slate-100">${SecurityService.escapeHTML(dateStr)}</strong></p>
          </div>
          ${vac.html}
          ${notesHtml}
        </div>
        <button type="button" onclick="openStaffCheckinModal('${data.id}')" class="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition shadow-md cursor-pointer">
          Receber Cão <i class="fa-solid fa-arrow-right ml-1.5"></i>
        </button>
      </article>
    `;
  }).join('');
}

export function openStaffCheckinModal(docId, fallbackPetName = '', fallbackTutorName = '') {
  const record = (AppState.pendingPreCheckins || []).find(p => p.id === docId);
  const petName = record?.petName || fallbackPetName || 'Cão';
  const tutorName = record?.tutorName || fallbackTutorName || '-';
  document.getElementById('checkinDocId').value = docId;
  document.getElementById('checkinDogName').innerText = '🐶 ' + petName;
  document.getElementById('checkinTutorInfo').innerText = 'Tutor: ' + tutorName;

  // Popula seletor de Box/Canil com base na capacidade configurada
  const boxSel = document.getElementById('checkinCanilSelect');
  if (boxSel) {
    const total = Number(AppState.kennelSettings.totalBoxes || 15);
    const occupiedBoxes = new Set((AppState.activePreCheckins || []).map(d => d.canil).filter(Boolean));
    let html = '';
    for (let i = 1; i <= total; i++) {
      const label = `Canil ${String(i).padStart(2, '0')}`;
      const busy = occupiedBoxes.has(label);
      html += `<option value="${label}">${label}${busy ? ' (Ocupado)' : ' (Livre)'}</option>`;
    }
    boxSel.innerHTML = html;
  }

  document.getElementById('modalStaffCheckin')?.classList.remove('hidden');
}

// =============================================================================
// ITEM 6: CHECK-IN COM SINCRONIZAÇÃO AUTOMÁTICA -> FICHA PERMANENTE (clients)
// =============================================================================
async function syncGuestRecordOnCheckin(record, canil, docId) {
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
  const btn = event.target.querySelector('button[type="submit"]');
  const originalText = btn.innerHTML;

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>A gravar foto...';

  try {
    const docId = document.getElementById('checkinDocId').value;
    const canil = document.getElementById('checkinCanilSelect')?.value || 'Canil 01';
    const photoInput = document.getElementById('belongingsPhoto');
    const record = (AppState.pendingPreCheckins || []).find(p => p.id === docId);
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

    // Sincroniza ficha permanente do cliente/pet quando administrador efetua check-in
    await syncGuestRecordOnCheckin(record, canil, docId);

    SecurityService.logAudit('CHECK-IN', `Check-in de ${record?.petName || docId} no ${canil} com foto dos pertences.`);
    alert(`Check-in efetuado com sucesso no ${canil}! Os pertences foram registrados.`);
    document.getElementById('modalStaffCheckin')?.classList.add('hidden');
    event.target.reset();
  } catch (error) {
    console.error('Falha ao concluir check-in:', error);
    alert('Erro ao gravar: ' + error.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalText;
  }
}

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
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">Ativo</span>
              ${dog.canil ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-950 text-indigo-400 border border-slate-800">${SecurityService.escapeHTML(dog.canil)}</span>` : ''}
            </div>
          </div>

          <div class="text-[11px] text-slate-400 font-mono">
            <i class="fa-solid fa-right-to-bracket text-emerald-500 mr-1.5"></i>Entrada: ${SecurityService.escapeHTML(checkinStr)}
          </div>

          ${vac.html}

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

export function openStaffCheckoutModal(docId) {
  const dog = (AppState.activePreCheckins || []).find(d => d.id === docId);
  if (!dog) return;

  document.getElementById('checkoutDocId').value = dog.id;
  document.getElementById('checkoutDogName').textContent = `🐶 ${dog.petName || 'Cão'} (${dog.petBreed || 'Sem raça'})`;
  document.getElementById('checkoutTutorInfo').textContent = `Tutor: ${dog.tutorName || '-'} • ${dog.tutorPhone || '-'}${dog.canil ? ` • ${dog.canil}` : ''}`;
  document.getElementById('checkoutCheckinTime').textContent = `Check-in: ${formatDateTimeBR(dog.checkinCompletedAt || dog.checkinDate)}`;

  // Cálculo automático de diárias & valor estimado (Item 6)
  const startDate = new Date(dog.checkinCompletedAt || `${dog.checkinDate}T00:00:00`);
  const now = new Date();
  const diffDays = Number.isNaN(startDate.getTime()) ? 1 : Math.max(1, Math.ceil((now - startDate) / (1000 * 60 * 60 * 24)));
  const dailyRate = Number(AppState.kennelSettings.dailyRate || 90);
  const estTotal = diffDays * dailyRate;

  const nightsInput = document.getElementById('checkoutNightsInput');
  const totalInput = document.getElementById('checkoutStayTotalInput');
  const payStatusSel = document.getElementById('checkoutPaymentStatusInput');
  if (nightsInput) nightsInput.value = diffDays;
  if (totalInput) totalInput.value = estTotal.toFixed(2);
  if (payStatusSel) payStatusSel.value = 'Pago';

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

  document.getElementById('modalStaffCheckout')?.classList.remove('hidden');
}

export function recalcCheckoutTotal() {
  const nights = Math.max(1, Number(document.getElementById('checkoutNightsInput')?.value || 1));
  const totalInput = document.getElementById('checkoutStayTotalInput');
  if (totalInput) {
    totalInput.value = (nights * Number(AppState.kennelSettings.dailyRate || 90)).toFixed(2);
  }
}

export async function confirmDogCheckout(event) {
  event.preventDefault();
  const docId = document.getElementById('checkoutDocId').value;
  const notes = (document.getElementById('checkoutNotesInput')?.value || '').trim();
  const stayNights = Math.max(1, Number(document.getElementById('checkoutNightsInput')?.value || 1));
  const stayTotal = Math.max(0, Number(document.getElementById('checkoutStayTotalInput')?.value || 0));
  const paymentStatus = document.getElementById('checkoutPaymentStatusInput')?.value || 'Pendente';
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
    await updateDoc(docRef, {
      status: 'concluido',
      checkoutCompletedAt: serverTimestamp(),
      checkoutCompletedAtISO: now.toISOString(),
      checkoutCompletedAtStr: now.toLocaleString('pt-BR'),
      checkoutCompletedBy: AppState.currentUser?.username || AppState.currentUser?.email || 'Equipa',
      belongingsReturnedConfirmed: true,
      checkoutNotes: notes,
      stayNights,
      stayTotal,
      paymentStatus
    });

    SecurityService.logAudit('CHECK-OUT', `Check-out de ${dog?.petName || docId} (${stayNights}d • ${formatBRL(stayTotal)} • ${paymentStatus}) às ${now.toLocaleString('pt-BR')}.`);
    alert(`Check-out concluído com sucesso! Saída registrada em ${now.toLocaleString('pt-BR')}.`);
    document.getElementById('modalStaffCheckout')?.classList.add('hidden');
  } catch (err) {
    console.error('[Check-out] Erro ao concluir saída:', err);
    alert('Erro ao concluir check-out: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}

// =============================================================================
// ITEM 3: HISTÓRICO DE CHECK-OUTS + COMPROVANTE WHATSAPP & PDF
// =============================================================================
export function renderStaffCompletedCheckouts() {
  const container = document.getElementById('staffCompletedCheckouts');
  const countEl = document.getElementById('completedCheckoutsCount');
  if (!container) return;

  const list = AppState.completedPreCheckins || [];
  if (countEl) countEl.textContent = `${list.length} concluído(s)`;

  if (list.length === 0) {
    container.innerHTML = '<p class="text-slate-400 text-xs col-span-full bg-slate-900 border border-slate-800 rounded-2xl p-5">Nenhum check-out finalizado ainda.</p>';
    return;
  }

  container.innerHTML = list.slice(0, 12).map(dog => {
    const waUrl = buildCheckoutWhatsAppUrl(dog);
    return `
      <article class="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3">
        <div class="space-y-1.5">
          <div class="flex items-start justify-between gap-2">
            <h4 class="font-extrabold text-sm text-slate-50">🐶 ${SecurityService.escapeHTML(dog.petName || 'Cão')}</h4>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-400 border border-sky-500/30">Concluído</span>
          </div>
          <p class="text-[11px] text-slate-400">${SecurityService.escapeHTML(dog.tutorName || '-')} • ${SecurityService.escapeHTML(dog.tutorPhone || '-')}</p>
          <div class="text-[11px] font-mono text-slate-300 space-y-0.5">
            <div><i class="fa-solid fa-right-to-bracket text-emerald-500 w-4"></i>${SecurityService.escapeHTML(formatDateTimeBR(dog.checkinCompletedAt || dog.checkinDate))}</div>
            <div><i class="fa-solid fa-door-open text-sky-400 w-4"></i>${SecurityService.escapeHTML(dog.checkoutCompletedAtStr || formatDateTimeBR(dog.checkoutCompletedAtISO))}</div>
          </div>
          ${dog.stayTotal ? `
            <div class="text-xs font-bold ${dog.paymentStatus === 'Pago' ? 'text-emerald-500' : 'text-amber-500'}">
              ${formatBRL(dog.stayTotal)} (${dog.stayNights || 1}d • ${SecurityService.escapeHTML(dog.paymentStatus || 'Pendente')})
            </div>
          ` : ''}
        </div>
        <div class="pt-2.5 border-t border-slate-800 flex gap-2">
          <a href="${SecurityService.escapeHTML(waUrl)}" target="_blank" rel="noopener noreferrer" class="flex-1 py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold text-center transition">
            <i class="fa-brands fa-whatsapp mr-1"></i>WhatsApp
          </a>
          <button type="button" onclick="printCheckoutReceipt('${dog.id}')" class="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-bold transition cursor-pointer" title="Comprovante PDF">
            <i class="fa-solid fa-file-pdf text-rose-400 mr-1"></i>PDF
          </button>
        </div>
      </article>
    `;
  }).join('');
}

export function printCheckoutReceipt(docId) {
  const dog = (AppState.completedPreCheckins || []).find(d => d.id === docId);
  if (dog) openCheckoutReceiptPDF(dog);
}

// =============================================================================
// PORTAL DO TUTOR: LISTA DE CÃES EM TEMPO REAL (COM SELOS DE VACINA)
// =============================================================================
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
