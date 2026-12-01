import { collection, doc, onSnapshot, setDoc, increment, serverTimestamp } from 'firebase/firestore';
import { db, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';
import { enumerateDatesISO, getTodayISO, SecurityService } from './utils.js';
import { showToast } from './toast.js';

export function startKennelCapacityListeners(onUpdate) {
  const settingsRef = doc(db, ...DATA_PATH, 'settings', 'kennel');
  const occupancyRef = collection(db, ...DATA_PATH, 'occupancy');

  const unsubSettings = onSnapshot(settingsRef, (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      AppState.kennelSettings = {
        totalBoxes: Number(data.totalBoxes) > 0 ? Number(data.totalBoxes) : 15,
        dailyRate: Number(data.dailyRate) >= 0 ? Number(data.dailyRate) : 90,
        kennelName: data.kennelName || 'CanilFlow Hotel & Creche',
        pixKey: data.pixKey || '',
        pixMerchantName: data.pixMerchantName || 'CANILFLOW HOTEL',
        pixMerchantCity: data.pixMerchantCity || 'BRASILIA'
      };
    }
    syncKennelSettingsInputs();
    if (typeof onUpdate === 'function') onUpdate();
  }, (err) => console.warn('[Capacidade] Config padrão usada:', err.code));

  const unsubOccupancy = onSnapshot(occupancyRef, (snap) => {
    const map = {};
    snap.docs.forEach(d => {
      const c = Number(d.data()?.count || 0);
      if (c > 0) map[d.id] = c;
    });
    AppState.occupancyMap = map;
    if (typeof onUpdate === 'function') onUpdate();
  }, (err) => console.warn('[Capacidade] Ocupação indisponível:', err.code));

  AppState.unsubscribers.push(unsubSettings, unsubOccupancy);
}

export function syncKennelSettingsInputs() {
  const boxesEl = document.getElementById('cfgTotalBoxes');
  const rateEl = document.getElementById('cfgDailyRate');
  const pixKeyEl = document.getElementById('cfgPixKey');
  const pixNameEl = document.getElementById('cfgPixMerchantName');
  const pixCityEl = document.getElementById('cfgPixMerchantCity');
  if (boxesEl) boxesEl.value = AppState.kennelSettings.totalBoxes;
  if (rateEl) rateEl.value = AppState.kennelSettings.dailyRate;
  if (pixKeyEl) pixKeyEl.value = AppState.kennelSettings.pixKey || '';
  if (pixNameEl) pixNameEl.value = AppState.kennelSettings.pixMerchantName || 'CANILFLOW HOTEL';
  if (pixCityEl) pixCityEl.value = AppState.kennelSettings.pixMerchantCity || 'BRASILIA';
}

export async function saveKennelSettings(event) {
  event.preventDefault();
  if (!AppState.isBoss()) return;
  const totalBoxes = Math.max(1, Math.min(200, Number(document.getElementById('cfgTotalBoxes')?.value || 15)));
  const dailyRate = Math.max(0, Number(document.getElementById('cfgDailyRate')?.value || 90));
  const pixKey = (document.getElementById('cfgPixKey')?.value ?? AppState.kennelSettings.pixKey ?? '').trim();
  const pixMerchantName = (document.getElementById('cfgPixMerchantName')?.value ?? AppState.kennelSettings.pixMerchantName ?? 'CANILFLOW HOTEL').trim();
  const pixMerchantCity = (document.getElementById('cfgPixMerchantCity')?.value ?? AppState.kennelSettings.pixMerchantCity ?? 'BRASILIA').trim();

  try {
    await setDoc(doc(db, ...DATA_PATH, 'settings', 'kennel'), {
      totalBoxes,
      dailyRate,
      kennelName: AppState.kennelSettings.kennelName || 'CanilFlow Hotel & Creche',
      pixKey,
      pixMerchantName,
      pixMerchantCity,
      updatedBy: AppState.currentUser?.username || 'adm0000',
      updatedAt: serverTimestamp()
    }, { merge: true });
    SecurityService.logAudit('CAPACIDADE', `Configuração atualizada: ${totalBoxes} boxes, diária R$ ${dailyRate.toFixed(2)}`);
    showToast('Configurações de capacidade, diária e Pix salvas!', 'success');
  } catch (err) {
    showToast('Erro ao salvar configurações: ' + err.message, 'error');
  }
}

export function checkDateRangeAvailability(checkinISO, checkoutISO) {
  const totalBoxes = Number(AppState.kennelSettings.totalBoxes || 15);
  const dates = enumerateDatesISO(checkinISO, checkoutISO);
  if (dates.length === 0) {
    return { available: false, totalBoxes, minFree: 0, fullDates: [], details: [] };
  }

  const today = getTodayISO();
  const activeCountToday = (AppState.activePreCheckins || []).length;

  const details = dates.map(dateStr => {
    const bookedCount = Number(AppState.occupancyMap[dateStr] || 0);
    let staffOverlap = 0;
    if (AppState.currentUser) {
      staffOverlap = (AppState.staffBookings || []).filter(b =>
        (b.status === 'agendado' || b.status === 'confirmado') &&
        b.checkinDate <= dateStr &&
        b.checkoutDate >= dateStr
      ).length;
      if (dateStr === today) staffOverlap += activeCountToday;
    }
    const occupied = Math.max(bookedCount, staffOverlap);
    const free = Math.max(0, totalBoxes - occupied);
    return { dateStr, occupied, free };
  });

  const fullDates = details.filter(d => d.free <= 0);
  const minFree = Math.min(...details.map(d => d.free));

  return {
    available: fullDates.length === 0,
    totalBoxes,
    minFree,
    fullDates,
    details
  };
}

export async function adjustOccupancyForRange(checkinISO, checkoutISO, delta = 1) {
  const dates = enumerateDatesISO(checkinISO, checkoutISO);
  await Promise.all(
    dates.map(dateStr =>
      setDoc(
        doc(db, ...DATA_PATH, 'occupancy', dateStr),
        {
          date: dateStr,
          count: increment(delta),
          updatedAt: serverTimestamp()
        },
        { merge: true }
      ).catch(err => console.warn('[Ocupação] Falha ao ajustar data', dateStr, err.message))
    )
  );
}

export function renderStaffOccupancyWidget() {
  const container = document.getElementById('staffOccupancyGrid');
  const summaryEl = document.getElementById('staffOccupancySummary');
  if (!container) return;

  const totalBoxes = Number(AppState.kennelSettings.totalBoxes || 15);
  const today = getTodayISO();
  const activeCount = (AppState.activePreCheckins || []).length;

  const days = [];
  const base = new Date(`${today}T00:00:00`);
  for (let i = 0; i < 7; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const iso = `${y}-${m}-${day}`;
    const weekday = d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
    const avail = checkDateRangeAvailability(iso, iso);
    const occupied = avail.details[0]?.occupied || 0;
    const pct = Math.min(100, Math.round((occupied / totalBoxes) * 100));
    days.push({ iso, label: `${day}/${m}`, weekday, occupied, free: Math.max(0, totalBoxes - occupied), pct });
  }

  if (summaryEl) {
    summaryEl.textContent = `${activeCount} hóspedes agora • Capacidade total: ${totalBoxes} boxes`;
  }

  container.innerHTML = days.map(d => {
    const barColor = d.pct >= 100 ? 'bg-rose-500' : (d.pct >= 75 ? 'bg-amber-500' : 'bg-emerald-500');
    const textColor = d.pct >= 100 ? 'text-rose-500' : (d.pct >= 75 ? 'text-amber-500' : 'text-emerald-500');
    return `
      <div class="p-3 rounded-xl bg-slate-950 border ${d.iso === today ? 'border-indigo-500/50' : 'border-slate-800'} space-y-1.5">
        <div class="flex items-center justify-between text-[10px]">
          <span class="uppercase font-bold text-slate-400">${SecurityService.escapeHTML(d.weekday)}</span>
          <span class="font-mono text-slate-300">${d.label}</span>
        </div>
        <div class="text-sm font-extrabold ${textColor}">${d.occupied}/${totalBoxes}</div>
        <div class="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div class="h-full ${barColor} rounded-full transition-all" style="width:${d.pct}%"></div>
        </div>
        <div class="text-[10px] text-slate-400">${d.free === 0 ? 'Lotado' : `${d.free} livres`}</div>
      </div>
    `;
  }).join('');
}
