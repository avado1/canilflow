import './styles/main.css';
import { AppState } from './state/appState.js';
import { NotificationService } from './services/utils.js';
import { analyzeVaccineCardWithAI, refreshPreCheckinVaccineAlerts } from './services/vaccineAI.js';
import { saveKennelSettings } from './services/capacity.js';
import {
  openPetDiaryModal,
  selectDiaryActivity,
  handleDiaryPhotoPreview,
  submitPetDiaryLog,
  setTutorDiaryFilter
} from './modules/petDiary.js';
import {
  openBookingModal,
  syncBookingMinCheckout,
  updateBookingAvailabilityUI,
  submitBooking,
  cancelTutorBooking,
  setStaffBookingFilter,
  staffConfirmBooking,
  staffRejectBooking,
  staffConvertBookingToPreCheckin
} from './modules/bookings.js';
import {
  openStaffCheckinModal,
  confirmDogArrival,
  openStaffCheckoutModal,
  recalcCheckoutTotal,
  confirmDogCheckout,
  printCheckoutReceipt
} from './modules/staffCheckins.js';
import {
  startTasksListener,
  switchMainTab,
  setTaskFilter,
  openSecurityModal,
  openCompleteTaskModal,
  handleProofPhotoPreview,
  submitTaskCompletion,
  deleteTaskItem,
  submitCustomPackage,
  deleteCustomPackage,
  onAssignPackageChange,
  assignPackageToGuest,
  toggleGuestPaymentStatus,
  removeGuestPackage,
  handleGenericPhotoPreview,
  openGuestModal,
  submitGuestForm,
  submitCategoryTask,
  submitTeamMember,
  deleteTeamMember,
  openPetSafetyModal,
  openRejectModal,
  submitPhotoRejection,
  openNewTaskModal,
  submitNewTask,
  handleExportFinancialCSV,
  handleExportFinancialPDF
} from './modules/operations.js';
import {
  handleLoginSubmit,
  handleLogout,
  maskPhoneBR,
  sendTutorSmsCode,
  verifyTutorSmsCode,
  resetTutorSmsForm,
  completeTutorRegistration,
  submitPreCheckin,
  initAuthObserver
} from './modules/auth.js';

// Tema Claro/Escuro
function syncThemeIcons() {
  const isLight = document.documentElement.classList.contains('light-mode');
  document.querySelectorAll('.theme-toggle-icon').forEach(icon => {
    icon.className = isLight
      ? 'theme-toggle-icon fa-solid fa-sun text-amber-500'
      : 'theme-toggle-icon fa-solid fa-moon text-amber-400';
  });
}

function toggleTheme() {
  const root = document.documentElement;
  const willBeLight = !root.classList.contains('light-mode');
  root.classList.toggle('light-mode', willBeLight);
  root.classList.toggle('dark', !willBeLight);
  localStorage.setItem('canilTheme', willBeLight ? 'light' : 'dark');
  syncThemeIcons();
}

function toggleAdminLogin() {
  const loginBox = document.getElementById('adminLoginBox');
  if (loginBox) {
    loginBox.classList.toggle('hidden');
    if (!loginBox.classList.contains('hidden')) {
      setTimeout(() => document.getElementById('loginUsernameInput')?.focus(), 100);
    }
  }
}

function openPreCheckinModal() {
  document.getElementById('modalPreCheckin')?.classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}

function openPhotoLightbox(url) {
  const img = document.getElementById('lightboxImage');
  if (img) img.src = url;
  document.getElementById('modalLightbox')?.classList.remove('hidden');
}

function forceSync() {
  if (AppState.currentUser) startTasksListener();
}

async function requestPhoneNotifications() {
  if (!('Notification' in window)) return;
  try { await Notification.requestPermission(); } catch (_) {}
  NotificationService.updateButtonUI();
}

// Exposição controlada dos handlers usados pelos eventos declarativos do HTML
Object.assign(window, {
  toggleTheme,
  toggleAdminLogin,
  openPreCheckinModal,
  closeModal,
  openPhotoLightbox,
  forceSync,
  requestPhoneNotifications,
  openSecurityModal,
  switchMainTab,
  setTaskFilter,
  handleLoginSubmit,
  handleLogout,
  maskPhoneBR,
  sendTutorSmsCode,
  verifyTutorSmsCode,
  resetTutorSmsForm,
  completeTutorRegistration,
  submitPreCheckin,
  analyzeVaccineCardWithAI,
  refreshPreCheckinVaccineAlerts,
  saveKennelSettings,
  openPetDiaryModal,
  selectDiaryActivity,
  handleDiaryPhotoPreview,
  submitPetDiaryLog,
  setTutorDiaryFilter,
  openBookingModal,
  syncBookingMinCheckout,
  updateBookingAvailabilityUI,
  submitBooking,
  cancelTutorBooking,
  setStaffBookingFilter,
  staffConfirmBooking,
  staffRejectBooking,
  staffConvertBookingToPreCheckin,
  openStaffCheckinModal,
  confirmDogArrival,
  openStaffCheckoutModal,
  recalcCheckoutTotal,
  confirmDogCheckout,
  printCheckoutReceipt,
  openCompleteTaskModal,
  handleProofPhotoPreview,
  submitTaskCompletion,
  deleteTaskItem,
  submitCustomPackage,
  deleteCustomPackage,
  onAssignPackageChange,
  assignPackageToGuest,
  toggleGuestPaymentStatus,
  removeGuestPackage,
  handleGenericPhotoPreview,
  openGuestModal,
  submitGuestForm,
  submitCategoryTask,
  submitTeamMember,
  deleteTeamMember,
  openPetSafetyModal,
  openRejectModal,
  submitPhotoRejection,
  openNewTaskModal,
  submitNewTask,
  handleExportFinancialCSV,
  handleExportFinancialPDF
});

syncThemeIcons();
initAuthObserver();
