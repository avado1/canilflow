export const BOSS_ONLY_TABS = ['schedule', 'daycare', 'checkout', 'baths', 'finance', 'team', 'audit'];
export const ALL_TABS = ['tasks', 'bookings', 'guests', ...BOSS_ONLY_TABS];

function getInitialTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getInitialTomorrowISO() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const AppState = {
  currentUser: null,
  tutorUser: null,
  smsConfirmation: null,
  recaptchaVerifier: null,

  tasks: [],
  initialTasksLoaded: false,
  clients: [],
  packages: [],
  expenses: [],
  tutorPets: [],
  teamUsers: [],
  auditLogs: [],

  // Pre-check-ins separados em tempo real
  activePreCheckins: [],
  pendingPreCheckins: [],
  completedPreCheckins: [],

  // Serviços extras temporários do modal de Check-out
  checkoutExtras: [],

  // Reservas (agendamentos)
  staffBookings: [],
  staffBookingFilter: 'all',
  tutorBookings: [],

  // Escala da Equipe (Montagem pelo Chefe + visualização publicada para funcionários)
  schedulesByDate: {},
  selectedScheduleDate: getInitialTomorrowISO(),
  draftSchedule: null,
  scheduleDirty: false,
  schedulesListenerActive: false,

  // Buscas e filtros
  searchGuests: '',
  searchBookings: '',
  searchCheckouts: '',
  finMonthFilter: '',
  taskDateFilter: getInitialTodayISO(),

  // Capacidade do canil, diária e Pix
  kennelSettings: {
    totalBoxes: 15,
    dailyRate: 90,
    kennelName: 'CanilFlow Hotel & Creche',
    pixKey: '',
    pixMerchantName: 'CANILFLOW HOTEL',
    pixMerchantCity: 'BRASILIA'
  },
  occupancyMap: {},

  // Diário do Pet (Tutor)
  tutorPreCheckins: [],
  tutorDiaryByPet: {},
  tutorDiaryUnsubscribers: {},
  selectedDiaryFilterPetId: 'all',

  activeTab: 'tasks',
  taskFilter: 'all',
  unsubscribers: [],
  auditListenerActive: false,
  expensesListenerActive: false,
  bossUIMounted: false,
  staffListenersStarted: false,
  tutorListenersStarted: false,

  isBoss() {
    if (!this.currentUser) return false;
    const uname = (this.currentUser.username || '').trim().toLowerCase();
    if (uname === 'adm0000' || uname.startsWith('adm') || this.currentUser.role === 'chefe') return true;
    const profile = this.teamUsers.find(u => (u.username || '').trim().toLowerCase() === uname);
    return Boolean(profile && profile.role === 'chefe');
  },

  getDisplayName(username) {
    const clean = (username || '').trim().toLowerCase();
    if (!clean) return 'Equipe';
    const profile = this.teamUsers.find(u => u.username === clean);
    return profile?.name || (clean === 'adm0000' ? 'Administração' : clean);
  }
};
