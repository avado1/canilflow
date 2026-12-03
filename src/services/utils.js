import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { db, storage, APP_CONFIG, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';

export function withTimeout(promise, ms = 12000, label = 'Operação') {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} demorou muito.`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

export function normalizePhoneE164(rawPhone) {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`;
  return `+${digits}`;
}

export function formatBRL(value) {
  return (Number(value) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDateBR(isoDate) {
  if (!isoDate) return '-';
  const parts = String(isoDate).split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return isoDate;
}

export function formatDateTimeBR(isoStr) {
  if (!isoStr) return '-';
  if (typeof isoStr?.toDate === 'function') {
    return isoStr.toDate().toLocaleString('pt-BR');
  }
  const d = new Date(isoStr);
  return Number.isNaN(d.getTime()) ? String(isoStr) : d.toLocaleString('pt-BR');
}

export function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function enumerateDatesISO(startISO, endISO) {
  if (!startISO || !endISO) return [];
  const dates = [];
  const cur = new Date(`${startISO}T00:00:00`);
  const end = new Date(`${endISO}T00:00:00`);
  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime()) || cur > end) return [];
  let guard = 0;
  while (cur <= end && guard < 90) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const d = String(cur.getDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return dates;
}

export const SecurityService = {
  escapeHTML: str => String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])),
  generateProtocol: () => `CF-${Math.floor(1000 + Math.random() * 9000)}`,
  logAudit(action, details) {
    const actor = AppState.currentUser?.username || AppState.tutorUser?.phoneNumber || 'visitante';
    addDoc(collection(db, ...DATA_PATH, 'audit_logs'), {
      action: String(action || '').slice(0, 100),
      details: String(details || '').slice(0, 500),
      actor: String(actor).slice(0, 120),
      createdAt: serverTimestamp(),
      timestampStr: new Date().toLocaleString('pt-BR')
    }).catch(() => {});
  }
};

export const SLAService = {
  evaluateTask(task) {
    if (task.status === 'concluida') return { state: 'concluida', label: 'Concluída' };
    if (task.status === 'reprovada') return { state: 'reprovada', label: 'Refação Exigida' };
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const [h, m] = (task.scheduledTime || '00:00').split(':').map(Number);
    const diff = (h * 60 + m) - nowMin;
    if (diff < 0) return { state: 'atrasada', label: `Atrasada (${Math.abs(diff)} min)` };
    if (Number(task.reminderMinutes || 0) > 0 && diff <= Number(task.reminderMinutes)) return { state: 'lembrete', label: `Lembrete (${diff} min)` };
    return { state: 'pendente', label: `Prevista ${task.scheduledTime}` };
  }
};

export const NotificationService = {
  updateButtonUI() {
    const pairs = [
      { btn: document.getElementById('btnNotifyPermission'), label: document.getElementById('notifyBtnLabel') },
      { btn: document.getElementById('btnTutorNotifyPermission'), label: document.getElementById('tutorNotifyBtnLabel') }
    ];

    pairs.forEach(({ btn, label }) => {
      if (!btn || !label) return;
      if (!('Notification' in window)) {
        btn.classList.add('hidden');
        return;
      }

      const baseClasses = 'px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer';
      if (Notification.permission === 'granted') {
        btn.className = `${baseClasses} text-emerald-500`;
        label.textContent = 'Alertas Ativos';
      } else if (Notification.permission === 'denied') {
        btn.className = `${baseClasses} text-rose-500`;
        label.textContent = 'Alertas Bloq.';
      } else {
        btn.className = `${baseClasses} text-amber-500`;
        label.textContent = 'Ativar Alertas';
      }
    });
  }
};

export const ImageService = {
  compressAndStamp(file, stampLabel = 'Auditado') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Erro ao ler imagem.'));
      reader.onload = e => {
        const img = new Image();
        img.onerror = () => reject(new Error('Formato de imagem inválido.'));
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxDim = 960;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) { height = Math.round(height * maxDim / width); width = maxDim; }
            else { width = Math.round(width * maxDim / height); height = maxDim; }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          ctx.fillStyle = 'rgba(2,6,23,0.82)';
          ctx.fillRect(0, height - 30, width, 30);
          ctx.fillStyle = '#34d399';
          ctx.font = 'bold 14px monospace';
          ctx.fillText(`${stampLabel} • ${new Date().toLocaleString('pt-BR')}`, 12, height - 10);
          canvas.toBlob(blob => resolve({ blob, dataUrl: canvas.toDataURL('image/jpeg', 0.72) }), 'image/jpeg', 0.72);
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  },
  async uploadProof(file, folder, label) {
    const { blob } = await this.compressAndStamp(file, label);
    const refObj = ref(storage, `artifacts/${APP_CONFIG.appId}/${folder}/${Date.now()}.jpg`);
    await uploadBytes(refObj, blob, { contentType: 'image/jpeg' });
    return await getDownloadURL(refObj);
  },
  async uploadBlob(blob, folder, ext = 'png', contentType = 'image/png') {
    const refObj = ref(storage, `artifacts/${APP_CONFIG.appId}/${folder}/${Date.now()}.${ext}`);
    await uploadBytes(refObj, blob, { contentType });
    return await getDownloadURL(refObj);
  }
};

// =============================================================================
// ITEM 2: VALIDAÇÃO AUTOMÁTICA DE VACINAS VENCIDAS
// =============================================================================
const CORE_VACCINES = [
  { key: 'v8', label: 'V8/V10', required: true },
  { key: 'rabies', label: 'Raiva', required: true },
  { key: 'flu', label: 'Gripe', required: true },
  { key: 'deworming', label: 'Vermífugo', required: false },
  { key: 'flea', label: 'Antipulgas', required: false }
];

export function evaluateVaccines(vaccines = {}, referenceDateISO = '') {
  const refStr = referenceDateISO && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateISO) ? referenceDateISO : getTodayISO();
  const refDate = new Date(`${refStr}T00:00:00`);

  const items = CORE_VACCINES.map(({ key, label, required }) => {
    const raw = (vaccines?.[key] || '').trim();
    if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return { key, label, required, date: '', status: 'missing', daysDiff: null, statusLabel: 'Não informada' };
    }
    const expDate = new Date(`${raw}T00:00:00`);
    const daysDiff = Math.round((expDate - refDate) / (1000 * 60 * 60 * 24));
    if (daysDiff < 0) {
      return { key, label, required, date: raw, status: 'expired', daysDiff, statusLabel: `Vencida há ${Math.abs(daysDiff)}d` };
    }
    if (daysDiff <= 30) {
      return { key, label, required, date: raw, status: 'expiring', daysDiff, statusLabel: `Vence em ${daysDiff}d` };
    }
    return { key, label, required, date: raw, status: 'valid', daysDiff, statusLabel: 'Em dia' };
  });

  const expired = items.filter(i => i.status === 'expired');
  const expiring = items.filter(i => i.status === 'expiring');
  const missingCore = items.filter(i => i.required && i.status === 'missing');
  const validCore = items.filter(i => i.required && i.status === 'valid');

  let overall = 'valid';
  let overallLabel = 'Vacinas em dia';
  let badgeClass = 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30';

  if (expired.length > 0) {
    overall = 'expired';
    overallLabel = `${expired.length} vacina(s) vencida(s)`;
    badgeClass = 'bg-rose-500/15 text-rose-500 border-rose-500/40';
  } else if (expiring.length > 0) {
    overall = 'expiring';
    overallLabel = `${expiring.length} vence(m) em breve`;
    badgeClass = 'bg-amber-500/15 text-amber-500 border-amber-500/40';
  } else if (missingCore.length > 0 && validCore.length === 0) {
    overall = 'missing';
    overallLabel = 'Datas não informadas';
    badgeClass = 'bg-slate-800 text-slate-400 border-slate-700';
  } else if (missingCore.length > 0) {
    overall = 'partial';
    overallLabel = 'Parcialmente preenchidas';
    badgeClass = 'bg-amber-500/15 text-amber-500 border-amber-500/30';
  }

  return { items, expired, expiring, missingCore, overall, overallLabel, badgeClass, referenceDate: refStr };
}

export function renderVaccineBadgesHTML(vaccines = {}, referenceDateISO = '') {
  const report = evaluateVaccines(vaccines, referenceDateISO);
  const pills = report.items
    .filter(i => i.required || i.date)
    .map(i => {
      const styleMap = {
        valid: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
        expiring: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
        expired: 'bg-rose-500/15 text-rose-500 border-rose-500/40 font-bold',
        missing: 'bg-slate-800 text-slate-400 border-slate-700'
      };
      const iconMap = {
        valid: 'fa-circle-check',
        expiring: 'fa-clock',
        expired: 'fa-triangle-exclamation',
        missing: 'fa-minus'
      };
      return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] ${styleMap[i.status]}" title="${SecurityService.escapeHTML(i.statusLabel)}"><i class="fa-solid ${iconMap[i.status]}"></i>${SecurityService.escapeHTML(i.label)}${i.date ? `: ${formatDateBR(i.date)}` : ''}</span>`;
    }).join('');

  return { report, html: `<div class="flex flex-wrap gap-1.5 mt-2">${pills}</div>` };
}

// =============================================================================
// ITEM 3 & ITEM 10: COMPROVANTE WHATSAPP + PIX + EXTRAS/DESCONTO + CSV / PDF
// =============================================================================
export function buildCheckoutWhatsAppUrl(dog, pixPayload = '', includeFinancial = true) {
  const digits = (dog.tutorPhoneE164 || dog.tutorPhone || '').replace(/\D/g, '');
  const fullDigits = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  const checkinStr = formatDateTimeBR(dog.checkinCompletedAt || dog.checkinDate);
  const checkoutStr = dog.checkoutCompletedAtStr || formatDateTimeBR(dog.checkoutCompletedAtISO);
  const methodTag = dog.paymentMethod ? ` • ${dog.paymentMethod}` : '';
  const extras = Array.isArray(dog.extraServices) ? dog.extraServices : [];
  const extrasLines = includeFinancial && extras.length
    ? `\n➕ *Serviços Extras:* ${extras.map(e => `${e.label} (${formatBRL(e.amount)})`).join(', ')}`
    : '';
  const discountLine = includeFinancial && Number(dog.stayDiscount || 0) > 0
    ? `\n🏷️ *Desconto:* - ${formatBRL(dog.stayDiscount)}`
    : '';
  const stayLine = includeFinancial && dog.stayTotal !== undefined
    ? `\n💰 *Total Final:* ${formatBRL(dog.stayTotal)} (${dog.stayNights || 1} diária(s) • ${dog.paymentStatus || 'Pendente'}${methodTag})`
    : '';
  const pixLine = includeFinancial && pixPayload && dog.paymentStatus !== 'Pago' ? `\n\n📲 *Pix Copia e Cola:*\n${pixPayload}` : '';
  const notesLine = dog.checkoutNotes ? `\n📝 *Observações:* ${dog.checkoutNotes}` : '';

  const text = `🐾 *CanilFlow — Comprovante de Check-out*\n\nOlá, ${dog.tutorName || 'Tutor'}!\nConfirmamos a saída de *${dog.petName || 'seu pet'}*.\n\n📥 *Entrada:* ${checkinStr}\n📤 *Saída:* ${checkoutStr}\n🎒 *Pertences:* Devolução conferida e confirmada ✅${extrasLines}${discountLine}${stayLine}${notesLine}${pixLine}\n\nObrigado pela confiança! Esperamos revê-los em breve 🐶💚`;
  return `https://wa.me/${fullDigits}?text=${encodeURIComponent(text)}`;
}

export function openCheckoutReceiptPDF(dog, pixPayload = '', pixQrDataUrl = '') {
  const checkinStr = formatDateTimeBR(dog.checkinCompletedAt || dog.checkinDate);
  const checkoutStr = dog.checkoutCompletedAtStr || formatDateTimeBR(dog.checkoutCompletedAtISO);
  const extras = Array.isArray(dog.extraServices) ? dog.extraServices : [];
  const discount = Number(dog.stayDiscount || 0);
  const w = window.open('', '_blank', 'width=760,height=920');
  if (!w) return false;
  w.document.write(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8" /><title>Comprovante de Check-out • ${SecurityService.escapeHTML(dog.petName)}</title>
<style>
  body { font-family: Inter, Arial, sans-serif; color: #0f172a; margin: 36px; line-height: 1.5; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #10b981; padding-bottom: 14px; margin-bottom: 24px; }
  .brand { font-size: 22px; font-weight: 800; color: #065f46; }
  .badge { background: #d1fae5; color: #065f46; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 20px; }
  .box { border: 1px solid #cbd5e1; border-radius: 12px; padding: 14px; background: #f8fafc; margin-bottom: 14px; }
  .label { font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700; }
  .val { font-size: 15px; font-weight: 700; margin-top: 2px; }
  .photo { max-width: 100%; max-height: 220px; border-radius: 12px; border: 1px solid #cbd5e1; margin-top: 10px; }
  .pix-box { display: flex; gap: 16px; align-items: center; }
  .pix-code { font-family: monospace; font-size: 10px; word-break: break-all; background: #fff; border: 1px solid #cbd5e1; padding: 8px; border-radius: 8px; }
  .item-row { display: flex; justify-content: space-between; font-size: 13px; padding: 4px 0; border-bottom: 1px dashed #e2e8f0; }
  .footer { margin-top: 24px; border-top: 1px dashed #94a3b8; padding-top: 14px; font-size: 12px; color: #475569; display: flex; justify-content: space-between; align-items: center; }
  @media print { .no-print { display: none; } }
</style></head><body>
  <div class="header">
    <div><div class="brand">🐾 CanilFlow • Hotel &amp; Creche Canina</div><div style="font-size:12px;color:#475569;">Comprovante de Check-out e Devolução de Pertences</div></div>
    <span class="badge">Check-out Concluído</span>
  </div>
  <div class="grid">
    <div class="box" style="margin:0"><div class="label">Pet</div><div class="val">${SecurityService.escapeHTML(dog.petName)} (${SecurityService.escapeHTML(dog.petBreed || '-')})</div></div>
    <div class="box" style="margin:0"><div class="label">Responsável</div><div class="val">${SecurityService.escapeHTML(dog.tutorName)} • ${SecurityService.escapeHTML(dog.tutorPhone || '-')}</div></div>
    <div class="box" style="margin:0"><div class="label">Entrada (Check-in)</div><div class="val">${SecurityService.escapeHTML(checkinStr)}</div></div>
    <div class="box" style="margin:0"><div class="label">Saída (Check-out)</div><div class="val">${SecurityService.escapeHTML(checkoutStr)}</div></div>
    <div class="box" style="margin:0"><div class="label">Box / Canil</div><div class="val">${SecurityService.escapeHTML(dog.canil || 'Padrão')}</div></div>
    <div class="box" style="margin:0"><div class="label">Total &amp; Pagamento</div><div class="val">${formatBRL(dog.stayTotal)} • ${SecurityService.escapeHTML(dog.paymentStatus || 'Pendente')}${dog.paymentMethod ? ` (${SecurityService.escapeHTML(dog.paymentMethod)})` : ''}</div></div>
  </div>
  <div class="box">
    <div class="label" style="margin-bottom:6px;">Detalhamento Financeiro</div>
    <div class="item-row"><span>Diárias (${dog.stayNights || 1} diária(s))</span><strong>${formatBRL(Math.max(0, Number(dog.stayTotal || 0) - Number(dog.extraServicesTotal || 0) + discount))}</strong></div>
    ${extras.map(e => `<div class="item-row"><span>Extra: ${SecurityService.escapeHTML(e.label)}</span><strong>+ ${formatBRL(e.amount)}</strong></div>`).join('')}
    ${discount > 0 ? `<div class="item-row" style="color:#059669;"><span>Desconto aplicado</span><strong>- ${formatBRL(discount)}</strong></div>` : ''}
    <div class="item-row" style="border-bottom:0;font-size:15px;padding-top:8px;"><strong>Total Final</strong><strong>${formatBRL(dog.stayTotal)}</strong></div>
  </div>
  ${pixPayload && dog.paymentStatus !== 'Pago' ? `
    <div class="box">
      <div class="label">Pagamento via Pix</div>
      <div class="pix-box" style="margin-top:8px;">
        ${pixQrDataUrl ? `<img src="${pixQrDataUrl}" style="width:128px;height:128px;border:1px solid #cbd5e1;border-radius:8px;" alt="QR Pix" />` : ''}
        <div style="flex:1;">
          <div style="font-size:12px;margin-bottom:6px;">Escaneie o QR Code ou utilize o <strong>Pix Copia e Cola</strong> abaixo:</div>
          <div class="pix-code">${SecurityService.escapeHTML(pixPayload)}</div>
        </div>
      </div>
    </div>
  ` : ''}
  <div class="box">
    <div class="label">Conferência de Pertences</div>
    <div style="font-size:13px;margin-top:4px;">✅ Devolução integral confirmada pela receção (${SecurityService.escapeHTML(dog.checkoutCompletedBy || 'Equipe')}).</div>
    ${dog.checkoutNotes ? `<div style="font-size:12px;color:#334155;margin-top:6px;"><strong>Observações:</strong> ${SecurityService.escapeHTML(dog.checkoutNotes)}</div>` : ''}
    ${dog.belongingsPhotoUrl ? `<img class="photo" src="${SecurityService.escapeHTML(dog.belongingsPhotoUrl)}" alt="Pertences" />` : ''}
  </div>
  <div class="footer">
    <span>Emitido em ${new Date().toLocaleString('pt-BR')}</span>
    <button class="no-print" onclick="window.print()" style="padding:8px 16px;background:#059669;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer;">Salvar / Imprimir PDF</button>
  </div>
</body></html>`);
  w.document.close();
  return true;
}

export function exportFinancialCSV(revenueRows, expenseRows = [], filename = 'relatorio-financeiro-canilflow.csv') {
  const headers = ['Tipo', 'Origem_Categoria', 'Pet_Item', 'Responsavel', 'Descricao', 'Diarias', 'Valor_BRL', 'Forma_Pagamento', 'Status', 'Data'];
  const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(';'),
    ...revenueRows.map(r => [
      'Entrada', r.source, r.petName, r.tutorName, r.description, r.nights,
      Number(r.amount || 0).toFixed(2).replace('.', ','),
      r.paymentMethod || '-', r.status, r.dateStr
    ].map(csvCell).join(';')),
    ...expenseRows.map(e => [
      'Saida', e.category, e.description, e.createdBy || '-', e.notes || '-', '-',
      (-Math.abs(Number(e.amount || 0))).toFixed(2).replace('.', ','),
      '-', 'Pago', formatDateBR(e.date)
    ].map(csvCell).join(';'))
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openFinancialReportPDF(revenueRows, expenseRows = [], summary = {}) {
  const w = window.open('', '_blank', 'width=960,height=920');
  if (!w) return false;
  w.document.write(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8" /><title>Fluxo de Caixa • CanilFlow</title>
<style>
  body { font-family: Inter, Arial, sans-serif; color: #0f172a; margin: 32px; }
  h1 { color: #065f46; margin: 0 0 4px; font-size: 22px; }
  h2 { font-size: 15px; margin: 24px 0 10px; color: #1e293b; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
  .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 18px 0 24px; }
  .card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; background: #f8fafc; }
  .card small { font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 700; }
  .card strong { display: block; font-size: 18px; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border-bottom: 1px solid #e2e8f0; padding: 8px 6px; text-align: left; }
  th { background: #f1f5f9; font-weight: 700; }
  @media print { .no-print { display: none; } }
</style></head><body>
  <div style="display:flex;justify-content:space-between;align-items:center;">
    <div><h1>🐾 CanilFlow — Fluxo de Caixa &amp; Relatório Financeiro</h1><small style="color:#64748b;">Período: ${SecurityService.escapeHTML(summary.periodLabel || 'Todos')} • Gerado em ${new Date().toLocaleString('pt-BR')}</small></div>
    <button class="no-print" onclick="window.print()" style="padding:8px 16px;background:#4f46e5;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer;">Imprimir / Salvar PDF</button>
  </div>
  <div class="cards">
    <div class="card"><small>Entradas Confirmadas</small><strong style="color:#059669;">${formatBRL(summary.paidTotal)}</strong></div>
    <div class="card"><small>A Receber (Pendentes)</small><strong style="color:#d97706;">${formatBRL(summary.pendingTotal)}</strong></div>
    <div class="card"><small>Despesas (Saídas)</small><strong style="color:#dc2626;">${formatBRL(summary.expensesTotal)}</strong></div>
    <div class="card"><small>Saldo Líquido</small><strong style="color:${(summary.netBalance || 0) >= 0 ? '#059669' : '#dc2626'};">${formatBRL(summary.netBalance)}</strong></div>
  </div>
  <h2>Entradas (Pacotes &amp; Diárias)</h2>
  <table>
    <thead><tr><th>Origem</th><th>Pet</th><th>Responsável</th><th>Descrição</th><th>Diárias</th><th>Forma</th><th>Valor</th><th>Status</th><th>Data</th></tr></thead>
    <tbody>
      ${revenueRows.length ? revenueRows.map(r => `<tr>
        <td>${SecurityService.escapeHTML(r.source)}</td>
        <td><strong>${SecurityService.escapeHTML(r.petName)}</strong></td>
        <td>${SecurityService.escapeHTML(r.tutorName)}</td>
        <td>${SecurityService.escapeHTML(r.description)}</td>
        <td>${SecurityService.escapeHTML(r.nights)}</td>
        <td>${SecurityService.escapeHTML(r.paymentMethod || '-')}</td>
        <td><strong>${formatBRL(r.amount)}</strong></td>
        <td>${SecurityService.escapeHTML(r.status)}</td>
        <td>${SecurityService.escapeHTML(r.dateStr)}</td>
      </tr>`).join('') : '<tr><td colspan="9" style="text-align:center;color:#64748b;">Nenhuma entrada no período.</td></tr>'}
    </tbody>
  </table>
  <h2>Saídas (Despesas Operacionais)</h2>
  <table>
    <thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th>Observações</th><th>Valor</th></tr></thead>
    <tbody>
      ${expenseRows.length ? expenseRows.map(e => `<tr>
        <td>${SecurityService.escapeHTML(formatDateBR(e.date))}</td>
        <td>${SecurityService.escapeHTML(e.category)}</td>
        <td><strong>${SecurityService.escapeHTML(e.description)}</strong></td>
        <td>${SecurityService.escapeHTML(e.notes || '-')}</td>
        <td style="color:#dc2626;"><strong>- ${formatBRL(e.amount)}</strong></td>
      </tr>`).join('') : '<tr><td colspan="5" style="text-align:center;color:#64748b;">Nenhuma despesa lançada no período.</td></tr>'}
    </tbody>
  </table>
</body></html>`);
  w.document.close();
  return true;
}
