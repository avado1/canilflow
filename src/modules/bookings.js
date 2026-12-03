import { collection, doc, addDoc, updateDoc, onSnapshot, query, where, serverTimestamp } from 'firebase/firestore';
import { db, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';
import { formatDateBR, formatBRL, getTodayISO, SecurityService } from '../services/utils.js';
import { showToast, showConfirmModal, showPromptModal } from '../services/toast.js';
import { checkDateRangeAvailability, adjustOccupancyForRange, renderStaffOccupancyWidget } from '../services/capacity.js';

function getTutorAvailablePets() {
  const map = new Map();
  AppState.tutorPreCheckins.forEach(p => {
    if (p.petName) {
      const key = p.petName.trim().toLowerCase();
      if (!map.has(key)) map.set(key, { id: p.id, petName: p.petName.trim(), petBreed: p.petBreed || '' });
    }
  });
  AppState.tutorPets.forEach(c => {
    if (c.petName) {
      const key = c.petName.trim().toLowerCase();
      if (!map.has(key)) map.set(key, { id: c.id, petName: c.petName.trim(), petBreed: c.petBreed || '' });
    }
  });
  return Array.from(map.values());
}

export function updateBookingAvailabilityUI() {
  const box = document.getElementById('bookingAvailabilityBox');
  const submitBtn = document.getElementById('btnSubmitBooking');
  const checkinVal = document.getElementById('bookingCheckinDate')?.value;
  const checkoutVal = document.getElementById('bookingCheckoutDate')?.value;
  if (!box) return;

  if (!checkinVal || !checkoutVal || checkoutVal < checkinVal) {
    box.className = 'hidden';
    box.innerHTML = '';
    if (submitBtn) submitBtn.disabled = false;
    return;
  }

  const check = checkDateRangeAvailability(checkinVal, checkoutVal);
  const d1 = new Date(`${checkinVal}T00:00:00`);
  const d2 = new Date(`${checkoutVal}T00:00:00`);
  const nights = Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
  const estTotal = nights * Number(AppState.kennelSettings.dailyRate || 90);

  if (!check.available) {
    const fullStr = check.fullDates.map(d => formatDateBR(d.dateStr)).slice(0, 3).join(', ');
    box.className = 'p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-400 flex items-start gap-2';
    box.innerHTML = `<i class="fa-solid fa-ban mt-0.5 text-rose-500"></i><div><strong>Sem vagas neste período:</strong> lotação máxima (${check.totalBoxes}/${check.totalBoxes} boxes) em ${SecurityService.escapeHTML(fullStr)}. Escolha outras datas.</div>`;
    if (submitBtn) submitBtn.disabled = true;
    return;
  }

  box.className = 'p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-400 flex items-center justify-between gap-2';
  box.innerHTML = `<span><i class="fa-solid fa-circle-check mr-1.5"></i><strong>${check.minFree} de ${check.totalBoxes}</strong> boxes livres</span><span class="font-mono font-bold text-slate-100">${nights} diária(s) • Est. ${formatBRL(estTotal)}</span>`;
  if (submitBtn) submitBtn.disabled = false;
}

export function openBookingModal() {
  const petSelect = document.getElementById('bookingPetSelect');
  const noPetsHint = document.getElementById('bookingNoPetsHint');
  const customWrapper = document.getElementById('bookingCustomPetWrapper');
  const customInput = document.getElementById('bookingCustomPetName');
  const checkinInput = document.getElementById('bookingCheckinDate');
  const checkoutInput = document.getElementById('bookingCheckoutDate');

  const today = getTodayISO();
  if (checkinInput) {
    checkinInput.min = today;
    if (!checkinInput.value) checkinInput.value = today;
  }
  if (checkoutInput) {
    checkoutInput.min = checkinInput?.value || today;
    if (!checkoutInput.value) {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      checkoutInput.value = tomorrow.toISOString().split('T')[0];
    }
  }

  const pets = getTutorAvailablePets();
  if (petSelect) {
    if (pets.length > 0) {
      petSelect.innerHTML = pets.map(p =>
        `<option value="${SecurityService.escapeHTML(p.id)}" data-name="${SecurityService.escapeHTML(p.petName)}" data-breed="${SecurityService.escapeHTML(p.petBreed)}">${SecurityService.escapeHTML(p.petName)}${p.petBreed ? ` (${SecurityService.escapeHTML(p.petBreed)})` : ''}</option>`
      ).join('') + `<option value="__custom__">+ Outro cão...</option>`;
      noPetsHint?.classList.add('hidden');
      customWrapper?.classList.add('hidden');
      if (customInput) customInput.required = false;
    } else {
      petSelect.innerHTML = `<option value="__custom__">Informar nome do cão</option>`;
      noPetsHint?.classList.remove('hidden');
      customWrapper?.classList.remove('hidden');
      if (customInput) customInput.required = true;
    }

    petSelect.onchange = () => {
      const isCustom = petSelect.value === '__custom__';
      customWrapper?.classList.toggle('hidden', !isCustom);
      if (customInput) customInput.required = isCustom;
    };
  }

  updateBookingAvailabilityUI();
  document.getElementById('modalScheduleBooking')?.classList.remove('hidden');
}

export function syncBookingMinCheckout() {
  const checkinVal = document.getElementById('bookingCheckinDate')?.value;
  const checkoutInput = document.getElementById('bookingCheckoutDate');
  if (checkinVal && checkoutInput) {
    checkoutInput.min = checkinVal;
    if (checkoutInput.value && checkoutInput.value < checkinVal) {
      checkoutInput.value = checkinVal;
    }
  }
  updateBookingAvailabilityUI();
}

export async function submitBooking(event) {
  event.preventDefault();
  if (!AppState.tutorUser) {
    showToast('Faça login via SMS para agendar uma hospedagem.', 'warning');
    return;
  }

  const btn = document.getElementById('btnSubmitBooking');
  const originalHtml = btn ? btn.innerHTML : 'Confirmar Reserva';
  const petSelect = document.getElementById('bookingPetSelect');
  const checkinDate = document.getElementById('bookingCheckinDate').value;
  const checkoutDate = document.getElementById('bookingCheckoutDate').value;
  const notes = (document.getElementById('bookingNotes')?.value || '').trim();

  if (!checkinDate || !checkoutDate || checkoutDate < checkinDate) {
    showToast('A data de saída deve ser igual ou posterior à data de entrada.', 'warning');
    return;
  }

  const availability = checkDateRangeAvailability(checkinDate, checkoutDate);
  if (!availability.available) {
    showToast('Não há vagas disponíveis para uma ou mais datas selecionadas.', 'warning');
    return;
  }

  let petId = petSelect.value;
  let petName = '';
  let petBreed = '';
  if (petId === '__custom__') {
    petName = (document.getElementById('bookingCustomPetName')?.value || '').trim();
    petId = '';
  } else {
    const opt = petSelect.options[petSelect.selectedIndex];
    petName = opt?.dataset?.name || opt?.textContent || '';
    petBreed = opt?.dataset?.breed || '';
  }

  if (!petName) {
    showToast('Selecione ou informe o nome do cão.', 'warning');
    return;
  }

  const d1 = new Date(`${checkinDate}T00:00:00`);
  const d2 = new Date(`${checkoutDate}T00:00:00`);
  const nights = Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
  const tutorName = AppState.tutorPets[0]?.tutorName || AppState.tutorPets[0]?.respName || AppState.tutorPreCheckins[0]?.tutorName || '';

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Agendando...';
  }

  try {
    const agendamentosRef = collection(db, ...DATA_PATH, 'agendamentos');
    await addDoc(agendamentosRef, {
      tutorUid: AppState.tutorUser.uid,
      tutorName,
      tutorPhoneE164: AppState.tutorUser.phoneNumber || '',
      petId,
      petName,
      petBreed,
      checkinDate,
      checkoutDate,
      nights,
      notes,
      status: 'agendado',
      lgpdConsent: true,
      createdAt: serverTimestamp(),
      createdAtISO: new Date().toISOString()
    });

    await adjustOccupancyForRange(checkinDate, checkoutDate, 1);

    SecurityService.logAudit('AGENDAMENTO', `Nova reserva para ${petName} (${formatDateBR(checkinDate)} a ${formatDateBR(checkoutDate)})`);
    showToast(`Hospedagem agendada com sucesso para ${petName}!`, 'success');
    event.target.reset();
    document.getElementById('modalScheduleBooking')?.classList.add('hidden');
  } catch (err) {
    console.error('[Agendamentos] Erro ao salvar:', err);
    showToast('Erro ao salvar agendamento: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}

export function startTutorBookingsListener() {
  if (!AppState.tutorUser) return;
  const container = document.getElementById('tutorBookingsList');
  if (!container) return;

  const agendamentosRef = collection(db, ...DATA_PATH, 'agendamentos');
  const q = query(agendamentosRef, where('tutorUid', '==', AppState.tutorUser.uid));

  const unsub = onSnapshot(q, (snapshot) => {
    AppState.tutorBookings = snapshot.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.checkinDate || '').localeCompare(b.checkinDate || ''));

    if (AppState.tutorBookings.length === 0) {
      container.innerHTML = `
        <div class="col-span-full text-center py-6 px-4 rounded-2xl bg-slate-950 border border-slate-800 text-slate-400 text-xs">
          <i class="fa-regular fa-calendar text-2xl text-slate-500 mb-2 block"></i>
          Você ainda não possui reservas futuras agendadas. Clique em <strong>Agendar Hospedagem</strong> para criar uma!
        </div>
      `;
      return;
    }

    const statusMeta = {
      agendado: { label: 'Aguardando Confirmação', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
      confirmado: { label: 'Confirmada', cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' },
      checkin_realizado: { label: 'Check-in Realizado', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
      recusado: { label: 'Recusada', cls: 'bg-rose-500/15 text-rose-500 border-rose-500/30' },
      cancelado: { label: 'Cancelada', cls: 'bg-slate-800 text-slate-400 border-slate-700' }
    };

    container.innerHTML = AppState.tutorBookings.map(b => {
      const meta = statusMeta[b.status] || statusMeta.agendado;
      const canCancel = b.status === 'agendado' || b.status === 'confirmado';

      return `
        <article class="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <h4 class="font-extrabold text-sm text-slate-50">🐶 ${SecurityService.escapeHTML(b.petName || 'Cão')}</h4>
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${meta.cls}">${meta.label}</span>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono">
              <span><i class="fa-solid fa-calendar-day text-emerald-500 mr-1"></i>${SecurityService.escapeHTML(formatDateBR(b.checkinDate))}</span>
              <i class="fa-solid fa-arrow-right text-[10px] text-slate-500"></i>
              <span><i class="fa-solid fa-calendar-check text-sky-400 mr-1"></i>${SecurityService.escapeHTML(formatDateBR(b.checkoutDate))}</span>
              <span class="text-[11px] text-slate-400">(${b.nights || 1} ${Number(b.nights || 1) === 1 ? 'diária' : 'diárias'})</span>
            </div>
            ${b.notes ? `<p class="text-[11px] text-slate-400 pt-1"><i class="fa-regular fa-note-sticky mr-1"></i>${SecurityService.escapeHTML(b.notes)}</p>` : ''}
            ${b.rejectReason ? `<p class="text-[11px] text-rose-400 pt-1"><i class="fa-solid fa-circle-info mr-1"></i>Motivo: ${SecurityService.escapeHTML(b.rejectReason)}</p>` : ''}
          </div>
          ${canCancel ? `
            <div class="pt-2 border-t border-slate-800 flex justify-end">
              <button type="button" onclick="cancelTutorBooking('${b.id}')" class="text-[11px] font-semibold text-rose-500 hover:text-rose-400 transition cursor-pointer">
                <i class="fa-solid fa-ban mr-1"></i>Cancelar Reserva
              </button>
            </div>
          ` : ''}
        </article>
      `;
    }).join('');
  }, err => console.error('[Agendamentos] Erro listener tutor:', err));

  AppState.unsubscribers.push(unsub);
}

export async function cancelTutorBooking(bookingId) {
  const ok = await showConfirmModal({
    title: 'Cancelar Reserva',
    message: 'Deseja cancelar esta reserva futura e liberar a vaga no calendário?',
    confirmLabel: 'Sim, cancelar'
  });
  if (!ok) return;

  const booking = AppState.tutorBookings.find(b => b.id === bookingId);
  try {
    await updateDoc(doc(db, ...DATA_PATH, 'agendamentos', bookingId), {
      status: 'cancelado',
      cancelledAt: new Date().toISOString()
    });
    if (booking?.checkinDate && booking?.checkoutDate) {
      await adjustOccupancyForRange(booking.checkinDate, booking.checkoutDate, -1);
    }
    showToast('Reserva cancelada com sucesso.', 'info');
  } catch (err) {
    showToast('Erro ao cancelar reserva: ' + err.message, 'error');
  }
}

export function startStaffBookingsListener() {
  const agendamentosRef = collection(db, ...DATA_PATH, 'agendamentos');
  const unsub = onSnapshot(agendamentosRef, (snapshot) => {
    AppState.staffBookings = snapshot.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.checkinDate || '').localeCompare(b.checkinDate || ''));

    const pendingCount = AppState.staffBookings.filter(b => b.status === 'agendado').length;
    const badge = document.getElementById('staffBookingsBadge');
    if (badge) {
      badge.textContent = pendingCount;
      badge.classList.toggle('hidden', pendingCount === 0);
    }

    renderStaffBookingsTab();
    renderStaffOccupancyWidget();
  }, err => console.error('[Reservas Equipa] Erro:', err));

  AppState.unsubscribers.push(unsub);
}

export function setStaffBookingFilter(filter) {
  AppState.staffBookingFilter = filter;
  document.querySelectorAll('.booking-filter-btn').forEach(btn => {
    const active = btn.dataset.filter === filter;
    btn.className = active
      ? 'booking-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white cursor-pointer'
      : 'booking-filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-100 cursor-pointer';
  });
  renderStaffBookingsTab();
}

export function setSearchBookings(value) {
  AppState.searchBookings = String(value || '').trim().toLowerCase();
  renderStaffBookingsTab();
}

export function renderStaffBookingsTab() {
  const container = document.getElementById('staffBookingsGridContainer');
  if (!container) return;

  let list = [...(AppState.staffBookings || [])];
  if (AppState.staffBookingFilter !== 'all') {
    list = list.filter(b => b.status === AppState.staffBookingFilter);
  }
  if (AppState.searchBookings) {
    const q = AppState.searchBookings;
    list = list.filter(b =>
      (b.petName || '').toLowerCase().includes(q) ||
      (b.tutorName || '').toLowerCase().includes(q) ||
      (b.tutorPhoneE164 || '').toLowerCase().includes(q) ||
      (b.notes || '').toLowerCase().includes(q)
    );
  }

  if (list.length === 0) {
    container.innerHTML = `<div class="col-span-full p-8 text-center text-slate-400 text-xs bg-slate-900 border border-slate-800 rounded-2xl">Nenhuma reserva encontrada neste filtro.</div>`;
    return;
  }

  const statusMeta = {
    agendado: { label: 'Pendente', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
    confirmado: { label: 'Confirmada', cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' },
    checkin_realizado: { label: 'Enviada ao Check-in', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
    recusado: { label: 'Recusada', cls: 'bg-rose-500/15 text-rose-500 border-rose-500/30' },
    cancelado: { label: 'Cancelada', cls: 'bg-slate-800 text-slate-400 border-slate-700' }
  };

  const isBoss = AppState.isBoss();
  container.innerHTML = list.map(b => {
    const meta = statusMeta[b.status] || statusMeta.agendado;
    const estTotal = (Number(b.nights) || 1) * Number(AppState.kennelSettings.dailyRate || 90);
    return `
      <article class="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4 shadow-sm">
        <div class="space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h4 class="font-extrabold text-sm text-slate-50">🐶 ${SecurityService.escapeHTML(b.petName || 'Cão')} <span class="text-xs font-normal text-slate-400">${b.petBreed ? `(${SecurityService.escapeHTML(b.petBreed)})` : ''}</span></h4>
              <p class="text-[11px] text-slate-400 mt-0.5"><i class="fa-solid fa-user mr-1"></i>${SecurityService.escapeHTML(b.tutorName || 'Tutor')} • <span class="font-mono">${SecurityService.escapeHTML(b.tutorPhoneE164 || '-')}</span></p>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${meta.cls} flex-shrink-0">${meta.label}</span>
          </div>
          <div class="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs font-mono text-slate-200">
            <span>${formatDateBR(b.checkinDate)} → ${formatDateBR(b.checkoutDate)}</span>
            <span class="text-emerald-500 font-bold">${b.nights || 1} diária(s)${isBoss ? ` • ${formatBRL(estTotal)}` : ''}</span>
          </div>
          ${b.notes ? `<p class="text-xs text-slate-400"><i class="fa-regular fa-note-sticky mr-1"></i>${SecurityService.escapeHTML(b.notes)}</p>` : ''}
          ${b.rejectReason ? `<p class="text-xs text-rose-400"><i class="fa-solid fa-circle-xmark mr-1"></i>Recusa: ${SecurityService.escapeHTML(b.rejectReason)}</p>` : ''}
        </div>

        <div class="pt-3 border-t border-slate-800 flex flex-wrap gap-2">
          ${b.status === 'agendado' ? `
            <button type="button" onclick="staffConfirmBooking('${b.id}')" class="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"><i class="fa-solid fa-check mr-1"></i>Confirmar</button>
            <button type="button" onclick="staffRejectBooking('${b.id}')" class="py-2 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-500 text-xs font-bold transition cursor-pointer"><i class="fa-solid fa-xmark mr-1"></i>Recusar</button>
          ` : ''}
          ${b.status === 'confirmado' ? `
            <button type="button" onclick="staffConvertBookingToPreCheckin('${b.id}')" class="flex-1 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition cursor-pointer"><i class="fa-solid fa-right-to-bracket mr-1"></i>Enviar para Check-in</button>
            <button type="button" onclick="staffRejectBooking('${b.id}')" class="py-2 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-500 text-xs font-bold transition cursor-pointer"><i class="fa-solid fa-ban"></i></button>
          ` : ''}
        </div>
      </article>
    `;
  }).join('');
}

export async function staffConfirmBooking(bookingId) {
  const b = AppState.staffBookings.find(x => x.id === bookingId);
  if (!b) return;
  try {
    await updateDoc(doc(db, ...DATA_PATH, 'agendamentos', bookingId), {
      status: 'confirmado',
      confirmedBy: AppState.currentUser?.username || 'equipa',
      confirmedAt: new Date().toISOString()
    });
    SecurityService.logAudit('RESERVA CONFIRMADA', `Reserva de ${b.petName} (${formatDateBR(b.checkinDate)}) confirmada.`);
    showToast(`Reserva de ${b.petName} confirmada!`, 'success');
  } catch (err) {
    showToast('Erro ao confirmar reserva: ' + err.message, 'error');
  }
}

export async function staffRejectBooking(bookingId) {
  const b = AppState.staffBookings.find(x => x.id === bookingId);
  if (!b) return;
  const reason = await showPromptModal({
    title: 'Recusar Reserva',
    message: `Informe o motivo da recusa/cancelamento para ${b.petName}:`,
    defaultValue: 'Sem disponibilidade para o porte/data.',
    confirmLabel: 'Confirmar Recusa'
  });
  if (reason === null) return;

  try {
    await updateDoc(doc(db, ...DATA_PATH, 'agendamentos', bookingId), {
      status: 'recusado',
      rejectReason: reason || 'Recusada pela equipe',
      cancelledAt: new Date().toISOString()
    });
    if (b.checkinDate && b.checkoutDate && (b.status === 'agendado' || b.status === 'confirmado')) {
      await adjustOccupancyForRange(b.checkinDate, b.checkoutDate, -1);
    }
    SecurityService.logAudit('RESERVA RECUSADA', `Reserva de ${b.petName} recusada: ${reason}`);
    showToast(`Reserva de ${b.petName} recusada.`, 'info');
  } catch (err) {
    showToast('Erro ao recusar reserva: ' + err.message, 'error');
  }
}

export async function staffConvertBookingToPreCheckin(bookingId) {
  const b = AppState.staffBookings.find(x => x.id === bookingId);
  if (!b) return;
  try {
    await addDoc(collection(db, ...DATA_PATH, 'pre_checkins'), {
      petName: b.petName || 'Cão',
      petBreed: b.petBreed || 'Não informada',
      tutorName: b.tutorName || 'Tutor',
      tutorPhone: b.tutorPhoneE164 || '-',
      tutorPhoneE164: b.tutorPhoneE164 || '',
      checkinDate: b.checkinDate,
      checkoutDatePlanned: b.checkoutDate || '',
      sociability: 'Dócil',
      careNotes: b.notes || '',
      vaccines: { v8: '', rabies: '', flu: '', deworming: '', flea: '' },
      status: 'pendente',
      lgpdConsent: true,
      createdAt: new Date().toISOString(),
      tutorUid: b.tutorUid || null,
      bookingId: b.id
    });

    await updateDoc(doc(db, ...DATA_PATH, 'agendamentos', bookingId), {
      status: 'checkin_realizado'
    });

    SecurityService.logAudit('RESERVA -> CHECK-IN', `Reserva de ${b.petName} enviada para Chegadas Pendentes.`);
    showToast(`${b.petName} enviado para "Chegadas Pendentes" para registro da foto dos pertences!`, 'success');
  } catch (err) {
    showToast('Erro ao converter reserva: ' + err.message, 'error');
  }
}
