import './styles/main.css';
import { AppState } from './state/appState.js';
import {
  registerDeviceForPush,
  initInstallPrompt,
  openMobileInstallModal,
  triggerPwaInstall
} from './services/push.js';
import { initSignaturePad, clearSignaturePad } from './services/signature.js';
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
  setSearchBookings,
  staffConfirmBooking,
  staffRejectBooking,
  staffConvertBookingToPreCheckin
} from './modules/bookings.js';
import {
  openStaffCheckinModal,
  cancelPendingPreCheckin,
  confirmDogArrival,
  openQuickReturningCheckinModal,
  onQuickClientChange,
  submitQuickReturningCheckin,
  openEditActiveStayModal,
  submitEditActiveStay,
  openStaffCheckoutModal,
  addCheckoutExtra,
  removeCheckoutExtra,
  recalcCheckoutTotal,
  refreshCheckoutPixPreview,
  copyCheckoutPix,
  confirmDogCheckout,
  toggleCheckoutPaymentStatus,
  setSearchCheckouts,
  printCheckoutReceipt
} from './modules/staffCheckins.js';
import {
  startTasksListener,
  switchMainTab,
  setTaskFilter,
  setTaskDateFilter,
  setTaskDateQuick,
  triggerTodayRoutineGeneration,
  nudgeEmployee,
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
  resetTeamMemberPasswordUI,
  deleteTeamMember,
  setSearchGuests,
  exportClientLGPD,
  anonymizeClientLGPD,
  openPetSafetyModal,
  openRejectModal,
  submitPhotoRejection,
  openNewTaskModal,
  submitNewTask,
  setFinanceMonthFilter,
  submitExpense,
  deleteExpense,
  handleExportFinancialCSV,
  handleExportFinancialPDF
} from './modules/operations.js';
import {
  selectScheduleDate,
  selectScheduleDateQuick,
  copyPreviousDaySchedule,
  updateScheduleNotes,
  addCustomSchedulePeriod,
  updatePeriodField,
  removeSchedulePeriod,
  assignEmployeeToPeriod,
  removeEmployeeFromPeriod,
  saveScheduleDraft,
  publishCurrentSchedule,
  copyScheduleWhatsAppText
} from './modules/schedule.js';
import {
  handleLoginSubmit,
  handleLogout,
  maskPhoneBR,
  sendTutorSmsCode,
  verifyTutorSmsCode,
  resetTutorSmsForm,
  completeTutorRegistration,
  submitPreCheckin,
  populateTutorPreCheckinAutofill,
  applyTutorSavedPetToPreCheckin,
  initAuthObserver
} from './modules/auth.js';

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
  populateTutorPreCheckinAutofill();
  document.getElementById('modalPreCheckin')?.classList.remove('hidden');
  setTimeout(() => initSignaturePad('preSignatureCanvas'), 40);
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
  await registerDeviceForPush(false);
}

Object.assign(window, {
  toggleTheme,
  toggleAdminLogin,
  openPreCheckinModal,
  closeModal,
  openPhotoLightbox,
  forceSync,
  requestPhoneNotifications,
  openMobileInstallModal,
  triggerPwaInstall,
  clearSignaturePad,
  openSecurityModal,
  switchMainTab,
  setTaskFilter,
  setTaskDateFilter,
  setTaskDateQuick,
  triggerTodayRoutineGeneration,
  nudgeEmployee,
  handleLoginSubmit,
  handleLogout,
  maskPhoneBR,
  sendTutorSmsCode,
  verifyTutorSmsCode,
  resetTutorSmsForm,
  completeTutorRegistration,
  submitPreCheckin,
  applyTutorSavedPetToPreCheckin,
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
  setSearchBookings,
  staffConfirmBooking,
  staffRejectBooking,
  staffConvertBookingToPreCheckin,
  openStaffCheckinModal,
  cancelPendingPreCheckin,
  confirmDogArrival,
  openQuickReturningCheckinModal,
  onQuickClientChange,
  submitQuickReturningCheckin,
  openEditActiveStayModal,
  submitEditActiveStay,
  openStaffCheckoutModal,
  addCheckoutExtra,
  removeCheckoutExtra,
  recalcCheckoutTotal,
  refreshCheckoutPixPreview,
  copyCheckoutPix,
  confirmDogCheckout,
  toggleCheckoutPaymentStatus,
  setSearchCheckouts,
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
  resetTeamMemberPasswordUI,
  deleteTeamMember,
  setSearchGuests,
  exportClientLGPD,
  anonymizeClientLGPD,
  openPetSafetyModal,
  openRejectModal,
  submitPhotoRejection,
  openNewTaskModal,
  submitNewTask,
  setFinanceMonthFilter,
  submitExpense,
  deleteExpense,
  handleExportFinancialCSV,
  handleExportFinancialPDF,
  selectScheduleDate,
  selectScheduleDateQuick,
  copyPreviousDaySchedule,
  updateScheduleNotes,
  addCustomSchedulePeriod,
  updatePeriodField,
  removeSchedulePeriod,
  assignEmployeeToPeriod,
  removeEmployeeFromPeriod,
  saveScheduleDraft,
  publishCurrentSchedule,
  copyScheduleWhatsAppText
});

syncThemeIcons();
initInstallPrompt();
initAuthObserver();
