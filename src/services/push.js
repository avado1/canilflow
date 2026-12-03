import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { getMessaging, getToken, onMessage, isSupported } from 'firebase/messaging';
import { httpsCallable } from 'firebase/functions';
import { firebaseApp, functions, APP_CONFIG } from '../config/firebase.js';
import { NotificationService } from './utils.js';
import { showToast } from './toast.js';

let messagingInstance = null;
let foregroundBound = false;
let nativeListenersBound = false;
let deferredInstallPrompt = null;

export function isIOSDevice() {
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalonePWA() {
  return window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
}

export function initInstallPrompt() {
  const btn = document.getElementById('btnInstallApp');
  if (Capacitor.isNativePlatform() || isStandalonePWA()) {
    btn?.classList.add('hidden');
    return;
  }

  // No iPhone fora do modo standalone, exibe o botão para guiar a instalação (obrigatória para Push no iOS 16.4+)
  if (isIOSDevice()) {
    btn?.classList.remove('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    btn?.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    btn?.classList.add('hidden');
    showToast('CanilFlow instalado na tela inicial!', 'success');
  });
}

export function openMobileInstallModal() {
  const modal = document.getElementById('modalInstallMobileApp');
  const nativeInstallBtn = document.getElementById('btnTriggerPwaInstall');
  const iosNote = document.getElementById('installIosHighlight');

  if (nativeInstallBtn) {
    nativeInstallBtn.classList.toggle('hidden', !deferredInstallPrompt);
  }
  if (iosNote) {
    iosNote.classList.toggle('ring-2', isIOSDevice());
    iosNote.classList.toggle('ring-emerald-500', isIOSDevice());
  }
  modal?.classList.remove('hidden');
}

export async function triggerPwaInstall() {
  if (!deferredInstallPrompt) {
    showToast('Use o menu do navegador ("Adicionar à tela inicial") para instalar.', 'info');
    return;
  }
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice.catch(() => null);
  deferredInstallPrompt = null;
  if (choice?.outcome === 'accepted') {
    document.getElementById('modalInstallMobileApp')?.classList.add('hidden');
  }
}

export async function syncPushButtonUI() {
  const pairs = [
    { btn: document.getElementById('btnNotifyPermission'), label: document.getElementById('notifyBtnLabel') },
    { btn: document.getElementById('btnTutorNotifyPermission'), label: document.getElementById('tutorNotifyBtnLabel') }
  ];
  const baseClasses = 'px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer';

  // 1) App Nativo (Android APK via Capacitor): NUNCA ocultar porque WebView não tem window.Notification
  if (Capacitor.isNativePlatform()) {
    let status = 'prompt';
    try {
      const perm = await PushNotifications.checkPermissions();
      status = perm?.receive || 'prompt';
    } catch (_) {}
    pairs.forEach(({ btn, label }) => {
      if (!btn || !label) return;
      btn.classList.remove('hidden');
      if (status === 'granted') {
        btn.className = `${baseClasses} text-emerald-500`;
        label.textContent = 'Alertas Ativos';
      } else if (status === 'denied') {
        btn.className = `${baseClasses} text-rose-500`;
        label.textContent = 'Alertas Bloq.';
      } else {
        btn.className = `${baseClasses} text-amber-500`;
        label.textContent = 'Ativar Alertas';
      }
    });
    return;
  }

  // 2) iPhone/iPad fora do modo instalado (Safari): manter visível para abrir o guia de instalação PWA
  if (isIOSDevice() && !isStandalonePWA()) {
    pairs.forEach(({ btn, label }) => {
      if (!btn || !label) return;
      btn.classList.remove('hidden');
      btn.className = `${baseClasses} text-amber-500`;
      label.textContent = 'Ativar Alertas';
    });
    return;
  }

  // 3) Web / Android Chrome / iPhone PWA instalado
  NotificationService.updateButtonUI();
}

function setNativeNotifyButtonsActive(active) {
  const pairs = [
    { btn: document.getElementById('btnNotifyPermission'), label: document.getElementById('notifyBtnLabel') },
    { btn: document.getElementById('btnTutorNotifyPermission'), label: document.getElementById('tutorNotifyBtnLabel') }
  ];
  const baseClasses = 'px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer';
  pairs.forEach(({ btn, label }) => {
    if (!btn || !label) return;
    btn.classList.remove('hidden');
    btn.className = `${baseClasses} ${active ? 'text-emerald-500' : 'text-amber-500'}`;
    label.textContent = active ? 'Alertas Ativos' : 'Ativar Alertas';
  });
}

async function registerNativeAndroidPush(silent = false) {
  try {
    // Cria o canal de alta prioridade no Android 8+ (compatível com channelId: "canilflow_urgent" no backend)
    if (Capacitor.getPlatform() === 'android') {
      await PushNotifications.createChannel({
        id: 'canilflow_urgent',
        name: 'Alertas CanilFlow',
        description: 'Escalas publicadas, tarefas urgentes, reservas e Diário do Pet',
        importance: 5,
        visibility: 1,
        sound: 'default',
        vibration: true
      }).catch(() => {});
    }

    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== 'granted') {
      if (silent) return false;
      perm = await PushNotifications.requestPermissions();
    }

    if (perm.receive !== 'granted') {
      setNativeNotifyButtonsActive(false);
      if (!silent) showToast('Permissão de notificações negada no aparelho.', 'warning');
      return false;
    }

    if (!nativeListenersBound) {
      nativeListenersBound = true;

      await PushNotifications.addListener('registration', async (tokenObj) => {
        const token = tokenObj?.value;
        if (!token) return;
        try {
          const registerFn = httpsCallable(functions, 'registerPushToken');
          await registerFn({ token });
          setNativeNotifyButtonsActive(true);
          if (!silent) showToast('Notificações Push nativas ativadas neste Android!', 'success');
        } catch (err) {
          console.warn('[Capacitor Push] Falha ao registrar token no servidor:', err?.message || err);
        }
      });

      await PushNotifications.addListener('registrationError', (err) => {
        console.warn('[Capacitor Push] Erro no registro nativo:', err);
        if (!silent) showToast('Adicione google-services.json ao build Android para ativar o Push nativo.', 'warning', 6000);
      });

      await PushNotifications.addListener('pushNotificationReceived', (notification) => {
        const title = notification?.title || 'CanilFlow';
        const body = notification?.body || 'Nova atualização recebida.';
        showToast(`${title}: ${body}`, 'info', 6000);
      });
    }

    await PushNotifications.register();
    setNativeNotifyButtonsActive(true);
    return true;
  } catch (err) {
    console.warn('[Capacitor Push] Erro:', err?.message || err);
    if (!silent) showToast(`Erro no Push nativo: ${err?.message || err}`, 'error');
    return false;
  }
}

async function getMessagingSafe() {
  if (messagingInstance) return messagingInstance;
  const supported = await isSupported().catch(() => false);
  if (!supported) return null;
  messagingInstance = getMessaging(firebaseApp);
  if (!foregroundBound) {
    foregroundBound = true;
    onMessage(messagingInstance, (payload) => {
      const title = payload?.notification?.title || 'CanilFlow';
      const body = payload?.notification?.body || 'Nova atualização recebida.';
      showToast(`${title}: ${body}`, 'info', 6000);
    });
  }
  return messagingInstance;
}

export async function registerDeviceForPush(silent = false) {
  // 1) App Nativo (Android via Capacitor)
  if (Capacitor.isNativePlatform()) {
    return await registerNativeAndroidPush(silent);
  }

  // 2) iPhone/iPad fora do modo App Instalado (iOS 16.4+ exige "Adicionar à Tela de Início" para Web Push)
  if (isIOSDevice() && !isStandalonePWA()) {
    if (!silent) {
      openMobileInstallModal();
      showToast('No iPhone, adicione o CanilFlow à Tela de Início para ativar notificações Push.', 'info', 6000);
    }
    return false;
  }

  if (!('Notification' in window)) {
    if (!silent) showToast('Este navegador não suporta notificações Push.', 'warning');
    return false;
  }

  try {
    let permission = Notification.permission;
    if (permission !== 'granted') {
      if (silent) return false;
      permission = await Notification.requestPermission();
    }
    NotificationService.updateButtonUI();

    if (permission !== 'granted') {
      if (!silent) showToast('Permissão de notificações negada no navegador.', 'warning');
      return false;
    }

    const messaging = await getMessagingSafe();
    if (!messaging) {
      if (!silent) showToast('Alertas locais ativos (FCM não suportado neste navegador).', 'info');
      return true;
    }

    const vapidKey = (APP_CONFIG.vapidKey || '').trim();
    if (!vapidKey) {
      if (!silent) {
        showToast('Permissão concedida! Para Push em segundo plano, adicione vapidKey em public/firebase-config.js.', 'info', 6000);
      }
      return true;
    }

    let swReg = undefined;
    if ('serviceWorker' in navigator) {
      swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js').catch(() => undefined);
    }

    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg
    });

    if (token) {
      const registerFn = httpsCallable(functions, 'registerPushToken');
      await registerFn({ token });
      if (!silent) showToast('Notificações Push ativadas neste dispositivo!', 'success');
      return true;
    }

    if (!silent) showToast('Não foi possível obter o token Push neste dispositivo.', 'warning');
    return false;
  } catch (err) {
    console.warn('[FCM] Erro ao registrar token Push:', err?.message || err);
    if (!silent) showToast(`Erro ao ativar Push: ${err?.message || 'verifique a configuração VAPID.'}`, 'error');
    return false;
  }
}
