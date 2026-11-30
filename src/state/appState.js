export const BOSS_ONLY_TABS = ['daycare', 'checkout', 'baths', 'finance', 'team', 'audit'];
export const ALL_TABS = ['tasks', 'bookings', 'guests', ...BOSS_ONLY_TABS];

export const AppState = {
  currentUser: null,
  tutorUser: null,
  smsConfirmation: null,
  recaptchaVerifier: null,

  tasks: [],
  initialTasksLoaded: false,
  clients: [],
  packages: [],
  tutorPets: [],
  teamUsers: [],
  auditLogs: [],

  // Pre-check-ins separados em tempo real
  activePreCheckins: [],
  pendingPreCheckins: [],
  completedPreCheckins: [],

  // Reservas (agendamentos)
  staffBookings: [],
  staffBookingFilter: 'all',
  tutorBookings: [],

  // Capacidade do canil & mapa de ocupação (anti-overbooking)
  kennelSettings: {
    totalBoxes: 15,
    dailyRate: 90,
    kennelName: 'CanilFlow Hotel & Creche'
  },
  occupancyMap: {}, // { 'YYYY-MM-DD': count }

  // Diário do Pet (Tutor)
  tutorPreCheckins: [],
  tutorDiaryByPet: {},
  tutorDiaryUnsubscribers: {},
  selectedDiaryFilterPetId: 'all',

  activeTab: 'tasks',
  taskFilter: 'all',
  unsubscribers: [],
  auditListenerActive: false,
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
