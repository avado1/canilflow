import { collection, addDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { db, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';
import { SecurityService, ImageService } from '../services/utils.js';
import { showToast } from '../services/toast.js';

export const DIARY_ACTIVITY_META = {
  'Refeição': { icon: 'fa-utensils', colorBg: 'bg-amber-500/20', colorText: 'text-amber-500', colorBorder: 'border-amber-500/40', ring: 'border-amber-500 bg-amber-500/15 text-amber-400' },
  'Brincadeira': { icon: 'fa-baseball', colorBg: 'bg-emerald-500/20', colorText: 'text-emerald-500', colorBorder: 'border-emerald-500/40', ring: 'border-emerald-500 bg-emerald-500/15 text-emerald-400' },
  'Soneca': { icon: 'fa-moon', colorBg: 'bg-indigo-500/20', colorText: 'text-indigo-400', colorBorder: 'border-indigo-500/40', ring: 'border-indigo-500 bg-indigo-500/15 text-indigo-400' },
  'Casa de Banho': { icon: 'fa-paw', colorBg: 'bg-sky-500/20', colorText: 'text-sky-400', colorBorder: 'border-sky-500/40', ring: 'border-sky-500 bg-sky-500/15 text-sky-400' }
};

export function syncTutorDiaryListeners(tutorDogs) {
  const currentIds = new Set(tutorDogs.map(d => d.id));

  Object.keys(AppState.tutorDiaryUnsubscribers).forEach((dogId) => {
    if (!currentIds.has(dogId)) {
      try { AppState.tutorDiaryUnsubscribers[dogId](); } catch (_) {}
      delete AppState.tutorDiaryUnsubscribers[dogId];
      delete AppState.tutorDiaryByPet[dogId];
    }
  });

  tutorDogs.forEach((dog) => {
    if (AppState.tutorDiaryUnsubscribers[dog.id]) return;

    const logsRef = collection(db, ...DATA_PATH, 'pre_checkins', dog.id, 'logs_diarios');
    const unsub = onSnapshot(logsRef, (snap) => {
      AppState.tutorDiaryByPet[dog.id] = snap.docs.map(d => ({
        id: d.id,
        petDocId: dog.id,
        petName: d.data().petName || dog.petName || 'Pet',
        ...d.data()
      }));
      renderTutorDiaryTimeline();
    }, err => console.error(`[Diário] Erro ao ler logs_diarios de ${dog.id}:`, err));

    AppState.tutorDiaryUnsubscribers[dog.id] = unsub;
    AppState.unsubscribers.push(unsub);
  });

  renderTutorDiaryTimeline();
}

export function setTutorDiaryFilter(petId) {
  AppState.selectedDiaryFilterPetId = petId;
  renderTutorDiaryTimeline();
}

export function renderTutorDiaryTimeline() {
  const timelineEl = document.getElementById('tutorDiaryTimeline');
  const filterEl = document.getElementById('tutorDiaryPetFilter');
  if (!timelineEl) return;

  if (filterEl) {
    if (AppState.tutorPreCheckins.length > 1) {
      const pills = [
        { id: 'all', label: 'Todos' },
        ...AppState.tutorPreCheckins.map(d => ({ id: d.id, label: d.petName || 'Cão' }))
      ];
      filterEl.innerHTML = pills.map(p => {
        const active = AppState.selectedDiaryFilterPetId === p.id;
        return `<button type="button" onclick="setTutorDiaryFilter('${p.id}')" class="px-3 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${active ? 'bg-amber-500 text-white' : 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700'}">${SecurityService.escapeHTML(p.label)}</button>`;
      }).join('');
    } else {
      filterEl.innerHTML = '';
    }
  }

  let allLogs = Object.values(AppState.tutorDiaryByPet).flat();
  if (AppState.selectedDiaryFilterPetId !== 'all') {
    allLogs = allLogs.filter(l => l.petDocId === AppState.selectedDiaryFilterPetId);
  }
  allLogs.sort((a, b) => (b.createdAtISO || '').localeCompare(a.createdAtISO || ''));

  if (allLogs.length === 0) {
    timelineEl.innerHTML = `
      <div class="text-center py-8 px-4 rounded-2xl bg-slate-950 border border-slate-800 text-slate-400 text-xs">
        <i class="fa-solid fa-paw text-2xl text-slate-500 mb-2 block"></i>
        Ainda não há registros no Diário do Pet. Assim que a equipe enviar uma atualização de refeição, brincadeira, soneca ou passeio, ela aparecerá aqui em tempo real!
      </div>
    `;
    return;
  }

  timelineEl.innerHTML = `
    <div class="relative pl-8 space-y-5 before:content-[''] before:absolute before:left-3.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-800">
      ${allLogs.map(log => {
        const meta = DIARY_ACTIVITY_META[log.activityType] || DIARY_ACTIVITY_META['Refeição'];
        const timeLabel = log.timeStr || (log.createdAtISO ? new Date(log.createdAtISO).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
        const dateLabel = log.dateStr || (log.createdAtISO ? new Date(log.createdAtISO).toLocaleDateString('pt-BR') : '');
        return `
          <div class="relative">
            <span class="absolute -left-8 top-1 w-7 h-7 rounded-full ${meta.colorBg} ${meta.colorText} border ${meta.colorBorder} flex items-center justify-center text-xs shadow-sm">
              <i class="fa-solid ${meta.icon}"></i>
            </span>
            <div class="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2.5 shadow-sm">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${meta.colorBg} ${meta.colorText} border ${meta.colorBorder}">
                    ${SecurityService.escapeHTML(log.activityType || 'Atualização')}
                  </span>
                  <span class="text-xs font-bold text-slate-100">🐶 ${SecurityService.escapeHTML(log.petName || 'Pet')}</span>
                </div>
                <span class="text-[11px] font-mono text-slate-400">
                  <i class="fa-regular fa-clock mr-1"></i>${SecurityService.escapeHTML(dateLabel)} ${SecurityService.escapeHTML(timeLabel)}
                </span>
              </div>
              ${log.note ? `<p class="text-xs text-slate-300 leading-relaxed">${SecurityService.escapeHTML(log.note)}</p>` : ''}
              ${log.photoUrl ? `
                <div class="pt-1">
                  <img src="${SecurityService.escapeHTML(log.photoUrl)}" alt="Foto do diário" onclick="openPhotoLightbox('${SecurityService.escapeHTML(log.photoUrl)}')" class="w-full sm:max-w-xs h-44 object-cover rounded-xl border border-slate-800 cursor-pointer hover:opacity-95 transition" />
                </div>
              ` : ''}
              <div class="text-[10px] text-slate-500">
                Registrado por <strong class="text-slate-400">${SecurityService.escapeHTML(log.createdByName || log.createdBy || 'Equipe CanilFlow')}</strong>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function openPetDiaryModal(preselectedDocId = '') {
  const petSelect = document.getElementById('diaryPetSelect');
  const activeDogs = AppState.activePreCheckins || [];

  if (activeDogs.length === 0) {
    showToast('Não há hóspedes ativos no momento para registrar no Diário do Pet.', 'warning');
    return;
  }

  if (petSelect) {
    petSelect.innerHTML = activeDogs.map(d =>
      `<option value="${SecurityService.escapeHTML(d.id)}">🐶 ${SecurityService.escapeHTML(d.petName || 'Cão')} (${SecurityService.escapeHTML(d.tutorName || '-')})</option>`
    ).join('');
    if (preselectedDocId && activeDogs.some(d => d.id === preselectedDocId)) {
      petSelect.value = preselectedDocId;
    }
  }

  const noteEl = document.getElementById('diaryNoteInput');
  const photoInput = document.getElementById('diaryPhotoInput');
  const previewImg = document.getElementById('diaryPhotoPreview');
  if (noteEl) noteEl.value = '';
  if (photoInput) photoInput.value = '';
  if (previewImg) { previewImg.src = ''; previewImg.classList.add('hidden'); }

  selectDiaryActivity('Refeição');
  document.getElementById('modalPetDiary')?.classList.remove('hidden');
}

export function selectDiaryActivity(activity) {
  const hiddenInput = document.getElementById('diaryActivityInput');
  if (hiddenInput) hiddenInput.value = activity;

  document.querySelectorAll('.diary-activity-btn').forEach(btn => {
    const isSelected = btn.dataset.activity === activity;
    const meta = DIARY_ACTIVITY_META[btn.dataset.activity] || DIARY_ACTIVITY_META['Refeição'];
    if (isSelected) {
      btn.className = `diary-activity-btn flex items-center gap-2.5 p-3 rounded-xl border-2 ${meta.ring} font-bold text-xs transition cursor-pointer`;
    } else {
      btn.className = 'diary-activity-btn flex items-center gap-2.5 p-3 rounded-xl border border-slate-700 bg-slate-950 text-slate-300 font-bold text-xs hover:bg-slate-800 transition cursor-pointer';
    }
  });
}

export async function handleDiaryPhotoPreview(event) {
  const file = event?.target?.files?.[0];
  const imgEl = document.getElementById('diaryPhotoPreview');
  if (!file || !imgEl) return;
  try {
    const { dataUrl } = await ImageService.compressAndStamp(file, 'Diário do Pet');
    imgEl.src = dataUrl;
    imgEl.classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export async function submitPetDiaryLog(event) {
  event.preventDefault();
  const docId = document.getElementById('diaryPetSelect')?.value;
  const activityType = document.getElementById('diaryActivityInput')?.value || 'Refeição';
  const note = (document.getElementById('diaryNoteInput')?.value || '').trim();
  const photoFile = document.getElementById('diaryPhotoInput')?.files?.[0];
  const btn = document.getElementById('btnSubmitDiary');
  const originalHtml = btn ? btn.innerHTML : 'Publicar no Diário do Pet';

  if (!docId) {
    showToast('Selecione um hóspede ativo.', 'warning');
    return;
  }

  const dog = (AppState.activePreCheckins || []).find(d => d.id === docId);

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Publicando...';
  }

  try {
    let photoUrl = '';
    if (photoFile) {
      photoUrl = await ImageService.uploadProof(photoFile, 'diary', `Diário • ${dog?.petName || 'Pet'}`);
    }

    const now = new Date();
    const logsRef = collection(db, ...DATA_PATH, 'pre_checkins', docId, 'logs_diarios');
    await addDoc(logsRef, {
      activityType,
      note,
      photoUrl,
      petName: dog?.petName || 'Pet',
      createdBy: AppState.currentUser?.username || 'equipa',
      createdByName: AppState.getDisplayName(AppState.currentUser?.username),
      createdAt: serverTimestamp(),
      createdAtISO: now.toISOString(),
      timeStr: now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      dateStr: now.toLocaleDateString('pt-BR'),
      lgpdConsent: true
    });

    SecurityService.logAudit('DIÁRIO PET', `${activityType} registrada para ${dog?.petName || docId}`);
    showToast(`Atualização "${activityType}" enviada ao Diário de ${dog?.petName || 'seu pet'}!`, 'success');
    document.getElementById('modalPetDiary')?.classList.add('hidden');
    event.target.reset();
  } catch (err) {
    console.error('[Diário] Erro ao publicar:', err);
    showToast('Erro ao publicar no diário: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}
