import { getMessaging, getToken, onMessage, isSupported } from 'firebase/messaging';
import { httpsCallable } from 'firebase/functions';
import { firebaseApp, functions, APP_CONFIG } from '../config/firebase.js';
import { NotificationService } from './utils.js';
import { showToast } from './toast.js';

let messagingInstance = null;
let foregroundBound = false;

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
