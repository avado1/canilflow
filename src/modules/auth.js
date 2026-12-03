import {
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInAnonymously,
  RecaptchaVerifier,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import { collection, doc, getDocs, setDoc, addDoc, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db, DATA_PATH } from '../config/firebase.js';
import { AppState } from '../state/appState.js';
import { normalizePhoneE164, NotificationService, ImageService } from '../services/utils.js';
import { showToast } from '../services/toast.js';
import { registerDeviceForPush } from '../services/push.js';
import { hasSignatureDrawn, getSignatureBlob, clearSignaturePad } from '../services/signature.js';
import { setAiVaccineStatus, refreshPreCheckinVaccineAlerts } from '../services/vaccineAI.js';
import { startKennelCapacityListeners, renderStaffOccupancyWidget } from '../services/capacity.js';
import { startPreCheckinStaffListeners, renderTutorPets } from './staffCheckins.js';
import { startTutorBookingsListener, startStaffBookingsListener, updateBookingAvailabilityUI } from './bookings.js';
import { startSchedulesListener, renderScheduleTab } from './schedule.js';
import {
  startTasksListener,
  applyRoleUI,
  populateTaskAssigneeSelect,
  renderAllOperations,
  renderFinanceTab,
  ensureAuditListenerIfBoss,
  ensureExpensesListenerIfBoss
} from './operations.js';

export function startStaffRealtimeListeners() {
  if (AppState.staffListenersStarted) return;
  AppState.staffListenersStarted = true;

  startTasksListener();
  startPreCheckinStaffListeners(renderFinanceTab);
  startStaffBookingsListener();
  startKennelCapacityListeners(renderStaffOccupancyWidget);
  startSchedulesListener();

  AppState.unsubscribers.push(
    onSnapshot(collection(db, ...DATA_PATH, 'clients'), snap => {
      AppState.clients = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderAllOperations();
    }),
    onSnapshot(collection(db, ...DATA_PATH, 'packages'), snap => {
      AppState.packages = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderFinanceTab();
    }),
    onSnapshot(collection(db, ...DATA_PATH, 'team_users'), snap => {
      AppState.teamUsers = snap.docs.map(d => ({ id: d.id, username: (d.data().username || d.id).toLowerCase(), ...d.data() }));
      if (AppState.currentUser) {
        const p = AppState.teamUsers.find(u => u.username === AppState.currentUser.username);
        if (p) AppState.currentUser.role = p.role;
      }
      applyRoleUI();
      populateTaskAssigneeSelect();
      renderAllOperations();
      renderScheduleTab();
    })
  );
  ensureAuditListenerIfBoss();
  ensureExpensesListenerIfBoss();
}

export function startTutorRealtimeListeners(phone) {
  if (AppState.tutorListenersStarted) return;
  AppState.tutorListenersStarted = true;

  AppState.unsubscribers.push(
    onSnapshot(query(collection(db, ...DATA_PATH, 'clients'), where('tutorPhoneE164', '==', phone)), snap => {
      AppState.tutorPets = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    })
  );

  startKennelCapacityListeners(updateBookingAvailabilityUI);
  renderTutorPets();
  startTutorBookingsListener();
}

export function enterAuthenticatedApp() {
  document.getElementById('publicPortalView')?.classList.add('hidden');
  document.getElementById('tutorPortalView')?.classList.add('hidden');
  document.getElementById('tutorRegistrationView')?.classList.add('hidden');
  document.getElementById('internalAppView')?.classList.remove('hidden');
  document.getElementById('headerLoggedControls')?.classList.remove('hidden');
  document.getElementById('headerTutorControls')?.classList.add('hidden');
  document.getElementById('headerPublicBadge')?.classList.add('hidden');
  NotificationService.updateButtonUI();
  applyRoleUI();
  startStaffRealtimeListeners();
  registerDeviceForPush(true);
}

export function enterTutorPortal(phone) {
  document.getElementById('publicPortalView')?.classList.add('hidden');
  document.getElementById('internalAppView')?.classList.add('hidden');
  document.getElementById('tutorRegistrationView')?.classList.add('hidden');
  document.getElementById('tutorPortalView')?.classList.remove('hidden');
  document.getElementById('headerPublicBadge')?.classList.add('hidden');
  document.getElementById('headerLoggedControls')?.classList.add('hidden');
  document.getElementById('headerTutorControls')?.classList.remove('hidden');
  const phoneEl = document.getElementById('headerTutorPhone');
  if (phoneEl) phoneEl.textContent = phone || '--';
  NotificationService.updateButtonUI();
  startTutorRealtimeListeners(phone);
  registerDeviceForPush(true);
}

export async function handleLoginSubmit(event) {
  event.preventDefault();
  const rawUser = document.getElementById('loginUsernameInput').value.trim().toLowerCase();
  const password = document.getElementById('loginPasswordInput').value.trim();
  const email = rawUser.includes('@') ? rawUser : `${rawUser}@canilflow.local`;
  const errBox = document.getElementById('loginErrorBox');
  if (errBox) errBox.classList.add('hidden');

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const username = cred.user.email.split('@')[0];
    AppState.currentUser = { uid: cred.user.uid, username, email: cred.user.email, role: username.startsWith('adm') ? 'chefe' : 'funcionario' };
    enterAuthenticatedApp();
  } catch (_) {
    if (errBox) {
      errBox.textContent = 'Usuário ou senha incorretos.';
      errBox.classList.remove('hidden');
    }
    showToast('Erro no login: verifique usuário e senha.', 'error');
  }
}

export async function handleLogout() {
  await signOut(auth);
  location.reload();
}

export function maskPhoneBR(input) {
  let value = input.value.replace(/\D/g, '');
  if (value.length > 11) value = value.slice(0, 11);
  if (value.length > 2) value = `(${value.substring(0, 2)}) ${value.substring(2)}`;
  if (value.length > 10) value = `${value.substring(0, 10)}-${value.substring(10)}`;
  input.value = value;
}

export async function sendTutorSmsCode(event) {
  event.preventDefault();
  const countryCode = document.getElementById('tutorPhoneCountry').value;
  const cleanPhone = document.getElementById('tutorPhoneLoginInput').value.replace(/\D/g, '');
  const errBox = document.getElementById('tutorLoginErrorBox');
  const btn = document.getElementById('btnSendSmsCode');

  if (errBox) errBox.classList.add('hidden');
  if (!cleanPhone || cleanPhone.length < 10) {
    if (errBox) { errBox.textContent = 'Digite o número completo.'; errBox.classList.remove('hidden'); }
    return;
  }

  const formattedPhone = `${countryCode}${cleanPhone}`;
  if (btn) {
    btn.disabled = true;
    btn.classList.add('opacity-50', 'cursor-not-allowed');
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Enviando...';
  }

  try {
    if (!AppState.recaptchaVerifier) {
      AppState.recaptchaVerifier = new RecaptchaVerifier(auth, 'recaptcha-container', { size: 'invisible' });
    }
    AppState.smsConfirmation = await signInWithPhoneNumber(auth, formattedPhone, AppState.recaptchaVerifier);
    document.getElementById('smsSentTargetPhone').textContent = formattedPhone;
    document.getElementById('tutorSmsPhoneForm').classList.add('hidden');
    document.getElementById('tutorSmsVerifyForm').classList.remove('hidden');
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('opacity-50', 'cursor-not-allowed');
      btn.textContent = 'Receber SMS';
    }
  } catch (err) {
    console.error('Erro Firebase SMS:', err);
    if (errBox) { errBox.textContent = `Erro: ${err.message}`; errBox.classList.remove('hidden'); }
    if (btn) {
      btn.innerHTML = '<i class="fa-solid fa-clock mr-2"></i>Aguarde 5s...';
      setTimeout(() => {
        btn.disabled = false;
        btn.classList.remove('opacity-50', 'cursor-not-allowed');
        btn.textContent = 'Tentar Novamente';
      }, 5000);
    }
  }
}

export async function verifyTutorSmsCode(event) {
  event.preventDefault();
  const code = document.getElementById('tutorSmsCodeInput').value.trim();
  const errBox = document.getElementById('tutorLoginErrorBox');
  const btn = document.getElementById('btnVerifySmsCode');

  if (errBox) errBox.classList.add('hidden');
  if (!AppState.smsConfirmation || !/^\d{6}$/.test(code)) {
    if (errBox) { errBox.textContent = 'O código deve ter 6 dígitos.'; errBox.classList.remove('hidden'); }
    return;
  }

  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Verificando...'; }

  try {
    const result = await AppState.smsConfirmation.confirm(code);
    AppState.tutorUser = { uid: result.user.uid, phoneNumber: result.user.phoneNumber };
    document.getElementById('publicPortalView')?.classList.add('hidden');

    let isExistingClient = false;
    try {
      const q = query(collection(db, ...DATA_PATH, 'clients'), where('tutorPhoneE164', '==', AppState.tutorUser.phoneNumber));
      const snapshot = await getDocs(q);
      isExistingClient = !snapshot.empty;
    } catch (dbError) {
      console.error('Erro Firestore ao verificar cliente:', dbError);
    }

    if (!isExistingClient) {
      const regView = document.getElementById('tutorRegistrationView');
      if (regView) {
        regView.classList.remove('hidden');
        const regPhone = document.getElementById('regTutorPhone');
        if (regPhone) regPhone.value = AppState.tutorUser.phoneNumber;
      }
    } else {
      enterTutorPortal(AppState.tutorUser.phoneNumber);
    }
  } catch (err) {
    console.error('Erro verificação SMS:', err);
    if (errBox) { errBox.textContent = 'O código introduzido está incorreto ou expirou.'; errBox.classList.remove('hidden'); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Confirmar e Entrar'; }
  }
}

export function resetTutorSmsForm() {
  AppState.smsConfirmation = null;
  document.getElementById('tutorSmsVerifyForm')?.classList.add('hidden');
  document.getElementById('tutorSmsPhoneForm')?.classList.remove('hidden');
  const codeInput = document.getElementById('tutorSmsCodeInput');
  if (codeInput) codeInput.value = '';
}

export async function completeTutorRegistration(event) {
  event.preventDefault();
  const btn = document.getElementById('btnCompleteReg');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Criando conta...'; }

  try {
    const name = (document.getElementById('regTutorName')?.value || '').trim();
    const address = (document.getElementById('regTutorAddress')?.value || '').trim();
    const phone = (document.getElementById('regTutorPhone')?.value || '').trim() || AppState.tutorUser?.phoneNumber || '';

    if (!name) {
      showToast('Por favor, preencha o nome do responsável.', 'warning');
      return;
    }

    await setDoc(doc(db, ...DATA_PATH, 'clients', AppState.tutorUser.uid), {
      respName: name,
      tutorName: name,
      respAddress: address,
      tutorPhoneE164: phone,
      lgpdConsent: true,
      createdAt: new Date().toISOString()
    });

    showToast('Cadastro concluído com sucesso! Bem-vindo(a)!', 'success');
    enterTutorPortal(phone);
  } catch (error) {
    console.error('Erro ao criar cadastro:', error);
    showToast('Ocorreu um erro ao criar o seu cadastro. Tente novamente.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Concluir Cadastro e Entrar'; }
  }
}

export async function submitPreCheckin(event) {
  event.preventDefault();
  const contractAccepted = document.getElementById('preContractAccepted')?.checked;
  if (!contractAccepted) {
    showToast('É necessário aceitar o Termo de Hospedagem para prosseguir.', 'warning');
    return;
  }

  const btn = document.getElementById('btnSubmitPreCheckin') || event.target.querySelector('button[type="submit"]');
  const originalText = btn ? btn.innerHTML : 'Enviar Pré-Check-in';
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>A enviar...'; }

  let usedAnonAuth = false;

  try {
    const petName = document.getElementById('prePetName').value.trim();
    const petBreed = document.getElementById('prePetBreed').value.trim();
    const tutorName = document.getElementById('preTutorName').value.trim();
    const tutorPhone = document.getElementById('preTutorPhone').value.trim();
    const checkinDate = document.getElementById('preCheckinDate').value;
    const sociability = document.getElementById('preSociability').value;
    const careNotes = document.getElementById('preCareNotes').value.trim();
    const emergencyContact = (document.getElementById('preEmergencyContact')?.value || '').trim();
    const vetContact = (document.getElementById('preVetContact')?.value || '').trim();
    const feedingTimes = (document.getElementById('preFeedingTimes')?.value || '').trim();
    const feedingPortion = (document.getElementById('preFeedingPortion')?.value || '').trim();
    const medicationNotes = (document.getElementById('preMedicationNotes')?.value || '').trim();
    const medicationSchedule = (document.getElementById('preMedicationSchedule')?.value || '').trim();

    const vaccines = {
      v8: document.getElementById('manualV8Date')?.value || '',
      rabies: document.getElementById('manualRabiesDate')?.value || '',
      flu: document.getElementById('manualFluDate')?.value || '',
      deworming: document.getElementById('manualDewormingDate')?.value || '',
      flea: document.getElementById('manualFleaDate')?.value || ''
    };

    const coverFile = document.getElementById('preCheckinCoverPhoto')?.files?.[0];
    const vaccineFile = document.getElementById('preCheckinVaccinePhoto')?.files?.[0];
    const signedCanvas = hasSignatureDrawn();

    let coverPhotoUrl = '';
    let vaccinePhotoUrl = '';
    let signaturePhotoUrl = '';

    // Sessão anônima transitória e isolada por UID apenas para upload seguro no Storage (bloqueada de ler qualquer dado no Firestore/Storage)
    let uploadUid = auth.currentUser?.uid || '';
    if (!uploadUid && (coverFile || vaccineFile || signedCanvas)) {
      try {
        const anonCred = await signInAnonymously(auth);
        uploadUid = anonCred.user.uid;
        usedAnonAuth = true;
      } catch (anonErr) {
        console.warn('[Auth] Sign-in anônimo indisponível para upload público:', anonErr.code);
      }
    }

    if (uploadUid) {
      try {
        if (coverFile) coverPhotoUrl = await ImageService.uploadProof(coverFile, `vaccines/${uploadUid}`, `Capa • ${petName}`);
        if (vaccineFile) vaccinePhotoUrl = await ImageService.uploadProof(vaccineFile, `vaccines/${uploadUid}`, `Vacinas • ${petName}`);
        if (signedCanvas) {
          const sigBlob = await getSignatureBlob();
          if (sigBlob) signaturePhotoUrl = await ImageService.uploadBlob(sigBlob, `signatures/${uploadUid}`, 'png', 'image/png');
        }
      } catch (uploadErr) {
        console.warn('[Storage] Upload parcial ou ignorado:', uploadErr.message);
      }
    }

    await addDoc(collection(db, ...DATA_PATH, 'pre_checkins'), {
      petName,
      petBreed,
      tutorName,
      tutorPhone,
      tutorPhoneE164: normalizePhoneE164(tutorPhone),
      checkinDate,
      sociability,
      careNotes,
      emergencyContact,
      vetContact,
      feedingTimes,
      feedingPortion,
      medicationNotes,
      medicationSchedule,
      contractAccepted: true,
      contractAcceptedAt: new Date().toISOString(),
      contractVersion: 'v1.0',
      signaturePhotoUrl,
      vaccineCoverPhotoUrl: coverPhotoUrl,
      vaccinePhotoUrl,
      vaccines,
      status: 'pendente',
      lgpdConsent: true,
      createdAt: new Date().toISOString(),
      tutorUid: AppState.tutorUser ? AppState.tutorUser.uid : null
    });

    showToast('Pré-Check-in e Termo enviados com sucesso! A nossa equipe fará a validação.', 'success');
    event.target.reset();
    clearSignaturePad();
    setAiVaccineStatus(null);
    refreshPreCheckinVaccineAlerts();
    document.getElementById('btnRetryAiVaccine')?.classList.add('hidden');
    document.getElementById('modalPreCheckin')?.classList.add('hidden');
  } catch (error) {
    console.error('Erro ao enviar Pré-Check-in:', error);
    showToast('Ocorreu um erro ao enviar. Verifique a sua ligação e tente novamente.', 'error');
  } finally {
    if (usedAnonAuth) {
      await signOut(auth).catch(() => {});
    }
    if (btn) { btn.disabled = false; btn.innerHTML = originalText; }
  }
}

export function populateTutorPreCheckinAutofill() {
  const box = document.getElementById('preCheckinSavedPetBox');
  const sel = document.getElementById('preCheckinSavedPetSelect');
  if (!box || !sel) return;

  const saved = [...(AppState.tutorPreCheckins || []), ...(AppState.tutorPets || [])].filter(p => p.petName);
  const uniqueMap = new Map();
  saved.forEach(p => {
    const key = p.petName.trim().toLowerCase();
    if (!uniqueMap.has(key)) uniqueMap.set(key, p);
  });
  const list = Array.from(uniqueMap.values());

  if (!AppState.tutorUser || list.length === 0) {
    box.classList.add('hidden');
    return;
  }

  sel.innerHTML = '<option value="">Selecione um pet salvo para preencher automaticamente...</option>' +
    list.map((p, idx) => `<option value="${idx}">🐶 ${p.petName} (${p.petBreed || 'Sem raça'})</option>`).join('');
  sel._savedList = list;
  box.classList.remove('hidden');
}

export function applyTutorSavedPetToPreCheckin(idxStr) {
  const sel = document.getElementById('preCheckinSavedPetSelect');
  const p = sel?._savedList?.[Number(idxStr)];
  if (!p) return;

  const setVal = (id, val) => { const el = document.getElementById(id); if (el && val) el.value = val; };
  setVal('prePetName', p.petName);
  setVal('prePetBreed', p.petBreed);
  setVal('preTutorName', p.tutorName || p.respName);
  setVal('preTutorPhone', p.tutorPhone || p.respPhone || AppState.tutorUser?.phoneNumber);
  setVal('preSociability', p.sociability);
  setVal('preCareNotes', p.careNotes);
  setVal('preEmergencyContact', p.emergencyContact);
  setVal('preVetContact', p.vetContact);
  setVal('preFeedingTimes', p.feedingTimes);
  setVal('preFeedingPortion', p.feedingPortion);
  setVal('preMedicationNotes', p.medicationNotes);
  setVal('preMedicationSchedule', p.medicationSchedule);
  setVal('manualV8Date', p.vaccines?.v8 || p.vacV10);
  setVal('manualRabiesDate', p.vaccines?.rabies || p.vacRabia);
  setVal('manualFluDate', p.vaccines?.flu || p.vacGripe);
  setVal('manualDewormingDate', p.vaccines?.deworming || p.vacVermifugo);
  setVal('manualFleaDate', p.vaccines?.flea || p.vacAntipulgas);
  refreshPreCheckinVaccineAlerts();
  showToast(`Dados de ${p.petName} preenchidos! Confira a data de entrada e vacinas.`, 'info');
}

export function initAuthObserver() {
  const phoneFormEl = document.getElementById('tutorSmsPhoneForm');
  if (phoneFormEl) phoneFormEl.addEventListener('submit', sendTutorSmsCode);
  const verifyFormEl = document.getElementById('tutorSmsVerifyForm');
  if (verifyFormEl) verifyFormEl.addEventListener('submit', verifyTutorSmsCode);

  onAuthStateChanged(auth, (user) => {
    if (!user || user.isAnonymous) return;
    if (user.email && !AppState.currentUser) {
      const username = user.email.split('@')[0];
      AppState.currentUser = { uid: user.uid, username, email: user.email, role: username.startsWith('adm') ? 'chefe' : 'funcionario' };
      enterAuthenticatedApp();
    } else if (user.phoneNumber && !AppState.tutorUser && !AppState.currentUser) {
      AppState.tutorUser = { uid: user.uid, phoneNumber: user.phoneNumber };
      enterTutorPortal(user.phoneNumber);
    }
  });
}
