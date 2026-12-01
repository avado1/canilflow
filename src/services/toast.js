// Sistema de Toasts e Modais de Confirmação/Prompt (substitui alert/confirm/prompt nativos)

let toastContainer = null;

function ensureToastContainer() {
  if (toastContainer && document.body.contains(toastContainer)) return toastContainer;
  toastContainer = document.createElement('div');
  toastContainer.id = 'canilToastContainer';
  toastContainer.className = 'fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none';
  document.body.appendChild(toastContainer);
  return toastContainer;
}

export function showToast(message, type = 'info', durationMs = 4200) {
  const container = ensureToastContainer();
  const styles = {
    success: { bg: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100', icon: 'fa-circle-check text-emerald-400' },
    error: { bg: 'bg-rose-950/95 border-rose-500/50 text-rose-100', icon: 'fa-circle-xmark text-rose-400' },
    warning: { bg: 'bg-amber-950/95 border-amber-500/50 text-amber-100', icon: 'fa-triangle-exclamation text-amber-400' },
    info: { bg: 'bg-slate-900/95 border-indigo-500/50 text-slate-100', icon: 'fa-circle-info text-indigo-400' }
  }[type] || { bg: 'bg-slate-900/95 border-slate-700 text-slate-100', icon: 'fa-circle-info text-indigo-400' };

  const el = document.createElement('div');
  el.className = `pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur text-xs font-semibold transition-all duration-200 translate-y-2 opacity-0 ${styles.bg}`;
  el.innerHTML = `<i class="fa-solid ${styles.icon} mt-0.5 text-sm flex-shrink-0"></i><span class="flex-1 leading-snug"></span><button type="button" class="text-white/60 hover:text-white ml-1 cursor-pointer"><i class="fa-solid fa-xmark"></i></button>`;
  el.querySelector('span').textContent = String(message || '');

  const dismiss = () => {
    el.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => el.remove(), 200);
  };
  el.querySelector('button').onclick = dismiss;

  container.appendChild(el);
  requestAnimationFrame(() => {
    el.classList.remove('translate-y-2', 'opacity-0');
  });

  if (durationMs > 0) {
    setTimeout(dismiss, durationMs);
  }
}

export function showConfirmModal({
  title = 'Confirmar ação',
  message = 'Deseja continuar?',
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  variant = 'danger'
} = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';

    const btnColor = variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500'
      : 'bg-emerald-600 hover:bg-emerald-500';

    overlay.innerHTML = `
      <div class="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
        <h3 class="text-base font-extrabold text-slate-50"></h3>
        <p class="text-xs text-slate-300 leading-relaxed"></p>
        <div class="flex gap-2.5 pt-2">
          <button type="button" data-action="cancel" class="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer"></button>
          <button type="button" data-action="confirm" class="flex-1 py-2.5 rounded-xl ${btnColor} text-white text-xs font-extrabold cursor-pointer"></button>
        </div>
      </div>
    `;
    overlay.querySelector('h3').textContent = title;
    overlay.querySelector('p').textContent = message;
    overlay.querySelector('[data-action="cancel"]').textContent = cancelLabel;
    overlay.querySelector('[data-action="confirm"]').textContent = confirmLabel;

    const cleanup = (val) => {
      overlay.remove();
      resolve(val);
    };

    overlay.querySelector('[data-action="cancel"]').onclick = () => cleanup(false);
    overlay.querySelector('[data-action="confirm"]').onclick = () => cleanup(true);
    overlay.onclick = (e) => { if (e.target === overlay) cleanup(false); };

    document.body.appendChild(overlay);
  });
}

export function showPromptModal({
  title = 'Informar dado',
  message = '',
  placeholder = '',
  defaultValue = '',
  inputType = 'text',
  confirmLabel = 'Confirmar',
  minLength = 0
} = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';

    overlay.innerHTML = `
      <form class="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
        <h3 class="text-base font-extrabold text-slate-50"></h3>
        <p class="text-xs text-slate-400 leading-relaxed"></p>
        <input class="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 outline-none focus:border-indigo-500" />
        <div class="flex gap-2.5 pt-1">
          <button type="button" data-action="cancel" class="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer">Cancelar</button>
          <button type="submit" class="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold cursor-pointer"></button>
        </div>
      </form>
    `;

    const form = overlay.querySelector('form');
    const input = overlay.querySelector('input');
    overlay.querySelector('h3').textContent = title;
    const pEl = overlay.querySelector('p');
    if (message) pEl.textContent = message;
    else pEl.classList.add('hidden');
    input.type = inputType;
    input.placeholder = placeholder;
    input.value = defaultValue;
    if (minLength > 0) input.minLength = minLength;
    input.required = true;
    overlay.querySelector('button[type="submit"]').textContent = confirmLabel;

    const cleanup = (val) => {
      overlay.remove();
      resolve(val);
    };

    overlay.querySelector('[data-action="cancel"]').onclick = () => cleanup(null);
    overlay.onclick = (e) => { if (e.target === overlay) cleanup(null); };
    form.onsubmit = (e) => {
      e.preventDefault();
      cleanup(input.value.trim());
    };

    document.body.appendChild(overlay);
    setTimeout(() => input.focus(), 50);
  });
}
