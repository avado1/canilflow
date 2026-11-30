import { getGenerativeModel } from 'firebase/ai';
import { ai } from '../config/firebase.js';
import { withTimeout, formatDateBR, SecurityService, evaluateVaccines } from './utils.js';

export function setAiVaccineStatus(type, htmlMessage) {
  const box = document.getElementById('aiVaccineStatus');
  if (!box) return;
  if (!type) {
    box.className = 'hidden';
    box.innerHTML = '';
    return;
  }
  const styles = {
    loading: 'bg-indigo-100 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-500/40',
    success: 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-500/40',
    warning: 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-500/40',
    error: 'bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-500/40'
  };
  box.className = `rounded-xl px-3 py-2.5 text-xs font-semibold flex items-center gap-2 ${styles[type] || styles.loading}`;
  box.innerHTML = htmlMessage;
  box.classList.remove('hidden');
}

export function refreshPreCheckinVaccineAlerts() {
  const box = document.getElementById('preCheckinVaccineValidationBox');
  if (!box) return;

  const checkinDate = document.getElementById('preCheckinDate')?.value || '';
  const vaccines = {
    v8: document.getElementById('manualV8Date')?.value || '',
    rabies: document.getElementById('manualRabiesDate')?.value || '',
    flu: document.getElementById('manualFluDate')?.value || '',
    deworming: document.getElementById('manualDewormingDate')?.value || '',
    flea: document.getElementById('manualFleaDate')?.value || ''
  };

  const hasAny = Object.values(vaccines).some(Boolean);
  if (!hasAny) {
    box.className = 'hidden';
    box.innerHTML = '';
    return;
  }

  const report = evaluateVaccines(vaccines, checkinDate);

  if (report.expired.length > 0) {
    const names = report.expired.map(i => `${i.label} (${formatDateBR(i.date)})`).join(', ');
    box.className = 'mt-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-600 dark:text-rose-300 flex items-start gap-2';
    box.innerHTML = `<i class="fa-solid fa-triangle-exclamation mt-0.5 text-rose-500"></i><div><strong>Atenção — Vacina(s) vencida(s) para o check-in (${formatDateBR(report.referenceDate)}):</strong> ${SecurityService.escapeHTML(names)}. Recomendamos reforço veterinário antes da hospedagem.</div>`;
    return;
  }

  if (report.expiring.length > 0) {
    const names = report.expiring.map(i => `${i.label} (${i.statusLabel})`).join(', ');
    box.className = 'mt-3 p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2';
    box.innerHTML = `<i class="fa-solid fa-clock mt-0.5 text-amber-500"></i><div><strong>Vacina(s) próxima(s) do vencimento:</strong> ${SecurityService.escapeHTML(names)}.</div>`;
    return;
  }

  box.className = 'mt-3 p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2';
  box.innerHTML = `<i class="fa-solid fa-shield-check text-emerald-500"></i><span><strong>Vacinas verificadas:</strong> todas as datas informadas estão válidas para o check-in (${formatDateBR(report.referenceDate)})!</span>`;
}

function fileToOptimizedBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo da imagem.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => {
        const raw = String(e.target.result || '');
        const base64 = raw.includes(',') ? raw.split(',')[1] : raw;
        resolve({ base64, mimeType: file.type || 'image/jpeg' });
      };
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 1280;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) { height = Math.round(height * maxDim / width); width = maxDim; }
          else { width = Math.round(width * maxDim / height); height = maxDim; }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        resolve({ base64: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function highlightAutoFilledInput(el) {
  if (!el) return;
  el.classList.add('ring-2', 'ring-emerald-500', 'border-emerald-500');
  setTimeout(() => {
    el.classList.remove('ring-2', 'ring-emerald-500', 'border-emerald-500');
  }, 4000);
}

async function callGeminiVisionForVaccines(base64Data, mimeType) {
  const promptText = `Você é um assistente veterinário especialista em ler carteirinhas de vacinação canina (Brasil e Portugal).
Analise cuidadosamente esta imagem da carteirinha de vacinas e extraia as DATAS DE VALIDADE (ou data da próxima dose / revacinação / reforço) para as seguintes vacinas e controles:
- v8: Vacina Polivalente (V8, V10, V11, Óctupla, Déctupla, Vanguard, Nobivac DHPPi, Duramune, Recombitek)
- rabies: Vacina Antirrábica (Raiva, Rabisin, Defensor, Nobivac Rabies)
- flu: Vacina da Gripe Canina / Tosse dos Canis (Gripe, BronchiGuard, Pneumodog, Nobivac KC, Bordetella)
- deworming: Vermífugo (se visível na imagem)
- flea: Antipulgas / Carrapaticida (se visível na imagem)

REGRAS IMPORTANTES:
1. Priorize sempre a data de "Próxima dose", "Revacinação", "Reforço" ou "Validade".
2. Se aparecer apenas a data de aplicação de V8/V10, Raiva ou Gripe sem data de validade explícita, some exatamente 1 ano à data de aplicação para obter a validade.
3. Retorne TODAS as datas estritamente no formato ISO "YYYY-MM-DD".
4. Se alguma vacina não for encontrada ou a data estiver ilegível, retorne null para esse campo.
5. Responda APENAS com um objeto JSON válido neste formato exato:
{"v8": "YYYY-MM-DD" | null, "rabies": "YYYY-MM-DD" | null, "flu": "YYYY-MM-DD" | null, "deworming": "YYYY-MM-DD" | null, "flea": "YYYY-MM-DD" | null}`;

  const imagePart = { inlineData: { data: base64Data, mimeType } };
  const models = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-flash'];
  let lastError = null;

  for (const modelName of models) {
    try {
      const model = getGenerativeModel(ai, {
        model: modelName,
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      });
      const result = await model.generateContent([promptText, imagePart]);
      const rawText = result?.response?.text?.() || '';
      const cleaned = rawText.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
      const match = cleaned.match(/\{[\s\S]*\}/);
      return JSON.parse(match ? match[0] : cleaned);
    } catch (err) {
      lastError = err;
      console.warn(`[Firebase AI Logic] Modelo ${modelName} indisponível:`, err?.message || err);
    }
  }

  throw lastError || new Error('Não foi possível conectar ao Firebase AI Logic.');
}

export async function analyzeVaccineCardWithAI(event) {
  const input = event?.target || document.getElementById('preCheckinVaccinePhoto');
  const retryBtn = document.getElementById('btnRetryAiVaccine');
  const file = input?.files?.[0];

  if (!file) {
    if (retryBtn) retryBtn.classList.add('hidden');
    setAiVaccineStatus(null);
    return;
  }

  if (retryBtn) retryBtn.classList.remove('hidden');

  setAiVaccineStatus(
    'loading',
    `<i class="fa-solid fa-wand-magic-sparkles fa-spin"></i><span>A IA Gemini Vision está analisando a carteirinha e extraindo as datas de validade...</span>`
  );

  try {
    const { base64, mimeType } = await fileToOptimizedBase64(file);
    const extracted = await withTimeout(
      callGeminiVisionForVaccines(base64, mimeType),
      25000,
      'Leitura de vacinas com IA'
    );

    const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
    const fieldMap = [
      { key: 'v8', id: 'manualV8Date', label: 'V8/V10' },
      { key: 'rabies', id: 'manualRabiesDate', label: 'Raiva' },
      { key: 'flu', id: 'manualFluDate', label: 'Gripe' },
      { key: 'deworming', id: 'manualDewormingDate', label: 'Vermífugo' },
      { key: 'flea', id: 'manualFleaDate', label: 'Antipulgas' }
    ];

    const filledLabels = [];
    fieldMap.forEach(({ key, id, label }) => {
      const val = extracted?.[key];
      if (typeof val === 'string' && isoDateRegex.test(val.trim())) {
        const fieldEl = document.getElementById(id);
        if (fieldEl) {
          fieldEl.value = val.trim();
          highlightAutoFilledInput(fieldEl);
          filledLabels.push(`${label} (${formatDateBR(val.trim())})`);
        }
      }
    });

    if (filledLabels.length > 0) {
      setAiVaccineStatus(
        'success',
        `<i class="fa-solid fa-circle-check"></i><span>Datas preenchidas pela IA: <strong>${SecurityService.escapeHTML(filledLabels.join(' • '))}</strong>. Confira antes de enviar.</span>`
      );
    } else {
      setAiVaccineStatus(
        'warning',
        `<i class="fa-solid fa-triangle-exclamation"></i><span>A IA leu a imagem, mas não identificou datas nítidas de V8/V10, Raiva ou Gripe. Preencha manualmente abaixo.</span>`
      );
    }

    refreshPreCheckinVaccineAlerts();
  } catch (err) {
    console.error('[Firebase AI Logic] Erro ao ler carteirinha:', err);
    setAiVaccineStatus(
      'error',
      `<i class="fa-solid fa-circle-xmark"></i><span>Erro na leitura automática (${SecurityService.escapeHTML(err.message)}). Você pode preencher as datas manualmente abaixo.</span>`
    );
  }
}
