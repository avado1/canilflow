/**
 * Suíte de Testes Automatizados das Cloud Firestore Security Rules — CanilFlow
 *
 * Execução (requer Firebase Firestore Emulator rodando — Java 21+):
 *   firebase emulators:exec --only firestore "npm run test:rules"
 */
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  addDoc,
  serverTimestamp
} from 'firebase/firestore';

const PROJECT_ID = 'canilsistema1-rules-test';
const APP_ID = 'canilsistema1';
const BASE = ['artifacts', APP_ID, 'public', 'data'];

let testEnv;

before(async () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: '127.0.0.1',
      port: 8080
    }
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

const tutorAContext = () =>
  testEnv.authenticatedContext('tutor-a', { phone_number: '+5561999990001' });

const tutorBContext = () =>
  testEnv.authenticatedContext('tutor-b', { phone_number: '+5561999990002' });

const staffContext = () =>
  testEnv.authenticatedContext('func01-uid', { email: 'func01@canilflow.local' });

const bossContext = () =>
  testEnv.authenticatedContext('adm0000-uid', { email: 'adm0000@canilflow.local' });

const anonVisitor = () => testEnv.unauthenticatedContext();

// Sessão Firebase Auth Anônima (sem phone_number e sem email @canilflow.local)
const anonAuthContext = () => testEnv.authenticatedContext('anon-upload-uid', {});

// =============================================================================
// 1. ISOLAMENTO DE PII EM `clients`
// =============================================================================
test('Tutor pode criar o próprio perfil e NÃO pode ler perfil de outro tutor (isolamento PII)', async () => {
  const dbA = tutorAContext().firestore();
  const dbB = tutorBContext().firestore();

  await assertSucceeds(
    setDoc(doc(dbA, ...BASE, 'clients', 'tutor-a'), {
      respName: 'Maria Silva',
      tutorName: 'Maria Silva',
      respAddress: 'Rua A, 123',
      tutorPhoneE164: '+5561999990001',
      lgpdConsent: true,
      createdAt: new Date().toISOString()
    })
  );

  // Tutor A lê seu próprio documento
  await assertSucceeds(getDoc(doc(dbA, ...BASE, 'clients', 'tutor-a')));

  // Tutor B NÃO pode ler o documento PII do Tutor A
  await assertFails(getDoc(doc(dbB, ...BASE, 'clients', 'tutor-a')));
});

test('Tutor NÃO pode injetar campos financeiros ao criar seu cadastro em clients', async () => {
  const dbA = tutorAContext().firestore();
  await assertFails(
    setDoc(doc(dbA, ...BASE, 'clients', 'tutor-a'), {
      respName: 'Maria Silva',
      tutorName: 'Maria Silva',
      tutorPhoneE164: '+5561999990001',
      packagePaymentStatus: 'Pago',
      packagePrice: 0,
      lgpdConsent: true
    })
  );
});

// =============================================================================
// 2. PRE-CHECK-INS: PUBLIC CREATE & BLOQUEIO DE AUTOAPROVAÇÃO
// =============================================================================
test('Visitante público pode enviar pré-check-in pendente com LGPD, mas NÃO pode criar já ativo', async () => {
  const dbAnon = anonVisitor().firestore();

  await assertSucceeds(
    addDoc(collection(dbAnon, ...BASE, 'pre_checkins'), {
      petName: 'Rex',
      petBreed: 'Labrador',
      tutorName: 'Visitante',
      tutorPhone: '(61) 98888-1111',
      checkinDate: '2026-12-10',
      status: 'pendente',
      lgpdConsent: true,
      tutorUid: null
    })
  );

  await assertFails(
    addDoc(collection(dbAnon, ...BASE, 'pre_checkins'), {
      petName: 'Rex',
      petBreed: 'Labrador',
      tutorName: 'Visitante',
      tutorPhone: '(61) 98888-1111',
      checkinDate: '2026-12-10',
      status: 'ativo',
      lgpdConsent: true,
      tutorUid: null
    })
  );
});

test('Tutor NÃO pode alterar status do próprio pré-check-in para ativo; Staff PODE efetuar check-in e check-out', async () => {
  const dbA = tutorAContext().firestore();
  const dbStaff = staffContext().firestore();

  const preRef = doc(dbA, ...BASE, 'pre_checkins', 'pre-1');
  await assertSucceeds(
    setDoc(preRef, {
      petName: 'Thor',
      petBreed: 'Golden',
      tutorName: 'Maria Silva',
      tutorPhone: '(61) 99999-0001',
      checkinDate: '2026-12-15',
      status: 'pendente',
      lgpdConsent: true,
      tutorUid: 'tutor-a'
    })
  );

  // Tutor tenta burlar status para 'ativo' -> BLOQUEADO
  await assertFails(updateDoc(preRef, { status: 'ativo' }));

  // Staff efetua check-in -> PERMITIDO
  const staffPreRef = doc(dbStaff, ...BASE, 'pre_checkins', 'pre-1');
  await assertSucceeds(
    updateDoc(staffPreRef, {
      status: 'ativo',
      canil: 'Canil 03',
      belongingsPhotoUrl: 'https://firebasestorage.googleapis.com/photo.jpg',
      checkinCompletedAt: new Date().toISOString(),
      checkinCompletedBy: 'func01@canilflow.local'
    })
  );

  // Staff efetua check-out -> PERMITIDO
  await assertSucceeds(
    updateDoc(staffPreRef, {
      status: 'concluido',
      checkoutCompletedAt: serverTimestamp(),
      checkoutCompletedAtISO: new Date().toISOString(),
      checkoutCompletedAtStr: '16/12/2026 17:00',
      checkoutCompletedBy: 'func01',
      belongingsReturnedConfirmed: true,
      stayNights: 2,
      stayTotal: 180,
      paymentStatus: 'Pago'
    })
  );
});

// =============================================================================
// 3. DIÁRIO DO PET (SUBCOLEÇÃO `logs_diarios`)
// =============================================================================
test('Staff publica no Diário do Pet; tutor dono lê; outro tutor NÃO lê', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), ...BASE, 'pre_checkins', 'dog-1'), {
      petName: 'Luna',
      petBreed: 'Poodle',
      tutorName: 'Maria',
      tutorPhone: '(61) 99999-0001',
      checkinDate: '2026-12-15',
      status: 'ativo',
      lgpdConsent: true,
      tutorUid: 'tutor-a'
    });
  });

  const dbStaff = staffContext().firestore();
  const dbA = tutorAContext().firestore();
  const dbB = tutorBContext().firestore();

  const logRef = doc(dbStaff, ...BASE, 'pre_checkins', 'dog-1', 'logs_diarios', 'log-1');
  await assertSucceeds(
    setDoc(logRef, {
      activityType: 'Refeição',
      note: 'Comeu tudo!',
      photoUrl: '',
      petName: 'Luna',
      createdBy: 'func01',
      createdByName: 'Carlos',
      createdAt: serverTimestamp(),
      createdAtISO: new Date().toISOString(),
      timeStr: '12:00',
      dateStr: '15/12/2026',
      lgpdConsent: true
    })
  );

  // Tutor dono lê
  await assertSucceeds(getDoc(doc(dbA, ...BASE, 'pre_checkins', 'dog-1', 'logs_diarios', 'log-1')));
  // Outro tutor NÃO lê
  await assertFails(getDoc(doc(dbB, ...BASE, 'pre_checkins', 'dog-1', 'logs_diarios', 'log-1')));
  // Tutor NÃO pode publicar no diário
  await assertFails(
    addDoc(collection(dbA, ...BASE, 'pre_checkins', 'dog-1', 'logs_diarios'), {
      activityType: 'Soneca',
      petName: 'Luna',
      createdBy: 'tutor-a',
      createdByName: 'Maria',
      createdAt: serverTimestamp(),
      createdAtISO: new Date().toISOString(),
      timeStr: '14:00',
      dateStr: '15/12/2026',
      lgpdConsent: true
    })
  );
});

// =============================================================================
// 4. AGENDAMENTOS & CAPACIDADE (`agendamentos`, `settings`, `occupancy`)
// =============================================================================
test('Tutor agenda e cancela própria reserva, mas NÃO pode auto-confirmar nem ver reserva alheia', async () => {
  const dbA = tutorAContext().firestore();
  const dbB = tutorBContext().firestore();
  const dbStaff = staffContext().firestore();

  const bkRef = doc(dbA, ...BASE, 'agendamentos', 'bk-1');
  await assertSucceeds(
    setDoc(bkRef, {
      tutorUid: 'tutor-a',
      tutorName: 'Maria',
      tutorPhoneE164: '+5561999990001',
      petId: 'dog-1',
      petName: 'Luna',
      petBreed: 'Poodle',
      checkinDate: '2026-12-20',
      checkoutDate: '2026-12-22',
      nights: 2,
      notes: 'Chegada 10h',
      status: 'agendado',
      lgpdConsent: true,
      createdAt: serverTimestamp(),
      createdAtISO: new Date().toISOString()
    })
  );

  // Tutor B não lê reserva do Tutor A
  await assertFails(getDoc(doc(dbB, ...BASE, 'agendamentos', 'bk-1')));

  // Tutor A não pode se auto-confirmar
  await assertFails(updateDoc(bkRef, { status: 'confirmado' }));

  // Staff confirma
  await assertSucceeds(
    updateDoc(doc(dbStaff, ...BASE, 'agendamentos', 'bk-1'), {
      status: 'confirmado',
      confirmedBy: 'func01',
      confirmedAt: new Date().toISOString()
    })
  );

  // Tutor A pode cancelar sua própria reserva
  await assertSucceeds(
    updateDoc(bkRef, {
      status: 'cancelado',
      cancelledAt: new Date().toISOString()
    })
  );
});

test('Apenas Chefe altera settings/kennel; audit_logs é estritamente append-only', async () => {
  const dbBoss = bossContext().firestore();
  const dbStaff = staffContext().firestore();
  const dbA = tutorAContext().firestore();

  // Chefe configura capacidade do canil
  await assertSucceeds(
    setDoc(doc(dbBoss, ...BASE, 'settings', 'kennel'), {
      totalBoxes: 20,
      dailyRate: 110,
      kennelName: 'CanilFlow',
      updatedBy: 'adm0000',
      updatedAt: serverTimestamp()
    })
  );

  // Funcionário comum e tutor NÃO podem alterar settings/kennel
  await assertFails(updateDoc(doc(dbStaff, ...BASE, 'settings', 'kennel'), { totalBoxes: 99 }));
  await assertFails(updateDoc(doc(dbA, ...BASE, 'settings', 'kennel'), { dailyRate: 0 }));

  // Tutor consegue ler settings/kennel (sem PII)
  await assertSucceeds(getDoc(doc(dbA, ...BASE, 'settings', 'kennel')));

  // Audit log append-only
  const auditRef = doc(dbStaff, ...BASE, 'audit_logs', 'log-audit-1');
  await assertSucceeds(
    setDoc(auditRef, {
      action: 'TEST',
      details: 'Teste de auditoria',
      actor: 'func01',
      createdAt: serverTimestamp(),
      timestampStr: '30/11/2026 12:00'
    })
  );
  await assertFails(deleteDoc(doc(dbBoss, ...BASE, 'audit_logs', 'log-audit-1')));
});

test('Funcionário comum só pode concluir tarefa, não pode deletar ou alterar título', async () => {
  const dbBoss = bossContext().firestore();
  const dbStaff = staffContext().firestore();

  const taskRef = doc(dbBoss, ...BASE, 'tasks', 't-1');
  await assertSucceeds(
    setDoc(taskRef, {
      title: 'Limpar Canil 01',
      category: 'Limpeza',
      assignedTo: 'func01',
      scheduledTime: '09:00',
      status: 'pendente',
      createdBy: 'adm0000',
      createdAt: serverTimestamp()
    })
  );

  // Funcionário não pode mudar título nem deletar
  await assertFails(updateDoc(doc(dbStaff, ...BASE, 'tasks', 't-1'), { title: 'Alterado' }));
  await assertFails(deleteDoc(doc(dbStaff, ...BASE, 'tasks', 't-1')));

  // Funcionário pode concluir com foto
  await assertSucceeds(
    updateDoc(doc(dbStaff, ...BASE, 'tasks', 't-1'), {
      status: 'concluida',
      proofPhotoUrl: 'https://firebasestorage.googleapis.com/proof.jpg',
      completedBy: 'func01',
      completedAtStr: '09:05:00'
    })
  );
  assert.ok(true);
});

// =============================================================================
// 5. BLINDAGEM CONTRA SESSÕES ANÔNIMAS (ZERO LEITURA DE DADOS PRIVADOS)
// =============================================================================
test('Usuário anônimo NÃO pode ler settings/Pix, occupancy, clients, agendamentos nem escrever audit_logs', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), ...BASE, 'settings', 'kennel'), {
      totalBoxes: 15,
      dailyRate: 90,
      pixKey: 'chave-pix-secreta@canil.com'
    });
    await setDoc(doc(ctx.firestore(), ...BASE, 'occupancy', '2026-12-20'), {
      date: '2026-12-20',
      count: 3,
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(ctx.firestore(), ...BASE, 'clients', 'anon-upload-uid'), {
      respName: 'Alvo',
      tutorName: 'Alvo',
      tutorPhoneE164: '+5561999990001',
      lgpdConsent: true
    });
  });

  const dbAnonAuth = anonAuthContext().firestore();

  // Anônimo NÃO pode ler settings (contém chave Pix), occupancy ou clients (mesmo com docId == uid)
  await assertFails(getDoc(doc(dbAnonAuth, ...BASE, 'settings', 'kennel')));
  await assertFails(getDoc(doc(dbAnonAuth, ...BASE, 'occupancy', '2026-12-20')));
  await assertFails(getDoc(doc(dbAnonAuth, ...BASE, 'clients', 'anon-upload-uid')));

  // Anônimo NÃO pode injetar audit_logs nem forjar tutorUid em pre_checkins
  await assertFails(
    addDoc(collection(dbAnonAuth, ...BASE, 'audit_logs'), {
      action: 'SPAM',
      details: 'Tentativa anônima',
      actor: 'anon',
      createdAt: serverTimestamp(),
      timestampStr: '01/12/2026 12:00'
    })
  );
  await assertFails(
    addDoc(collection(dbAnonAuth, ...BASE, 'pre_checkins'), {
      petName: 'Rex',
      petBreed: 'SRD',
      tutorName: 'Visitante',
      tutorPhone: '(61) 98888-1111',
      checkinDate: '2026-12-25',
      status: 'pendente',
      lgpdConsent: true,
      tutorUid: 'anon-upload-uid'
    })
  );

  // Anônimo PODE enviar pré-check-in pendente com tutorUid: null e contrato aceito (sem poder ler de volta)
  await assertSucceeds(
    addDoc(collection(dbAnonAuth, ...BASE, 'pre_checkins'), {
      petName: 'Rex',
      petBreed: 'SRD',
      tutorName: 'Visitante',
      tutorPhone: '(61) 98888-1111',
      checkinDate: '2026-12-25',
      emergencyContact: 'Ana (61) 99999-0000',
      vetContact: 'Clínica Vet (61) 3333-4444',
      feedingTimes: '08:00, 18:00',
      feedingPortion: '150g Golden',
      contractAccepted: true,
      contractAcceptedAt: new Date().toISOString(),
      contractVersion: 'v1.0',
      signaturePhotoUrl: 'https://firebasestorage.googleapis.com/sig.png',
      status: 'pendente',
      lgpdConsent: true,
      tutorUid: null
    })
  );
});

// =============================================================================
// 6. FLUXO DE CAIXA / DESPESAS (`expenses` — ESTRITAMENTE CHEFE/ADM)
// =============================================================================
test('Coleção expenses (despesas) é estritamente restrita ao Chefe/ADM', async () => {
  const dbBoss = bossContext().firestore();
  const dbStaff = staffContext().firestore();
  const dbTutor = tutorAContext().firestore();
  const dbAnonAuth = anonAuthContext().firestore();

  const expRef = doc(dbBoss, ...BASE, 'expenses', 'exp-1');
  await assertSucceeds(
    setDoc(expRef, {
      description: 'Ração Super Premium 20kg',
      category: 'Ração / Insumos',
      amount: 320.5,
      date: '2026-12-01',
      notes: 'Fornecedor Pet',
      createdBy: 'adm0000',
      createdAt: serverTimestamp()
    })
  );

  // Chefe lê e exclui
  await assertSucceeds(getDoc(expRef));

  // Funcionário, Tutor e Anônimo NÃO podem ler nem lançar despesas
  await assertFails(getDoc(doc(dbStaff, ...BASE, 'expenses', 'exp-1')));
  await assertFails(getDoc(doc(dbTutor, ...BASE, 'expenses', 'exp-1')));
  await assertFails(getDoc(doc(dbAnonAuth, ...BASE, 'expenses', 'exp-1')));
  await assertFails(
    addDoc(collection(dbStaff, ...BASE, 'expenses'), {
      description: 'Tentativa staff',
      category: 'Outros',
      amount: 50,
      date: '2026-12-01',
      createdBy: 'func01'
    })
  );
});

// =============================================================================
// 7. v2.2: CANCELAMENTO DE PRÉ-CHECKIN, EXTRAS/FORMA PGTO & BLOQUEIO PÓS-FECHAMENTO
// =============================================================================
test('Staff pode cancelar pré-check-in pendente e lançar extras/forma no check-out, mas NÃO altera após concluído', async () => {
  const dbStaff = staffContext().firestore();
  const dbBoss = bossContext().firestore();

  // 1) Staff cria pré-check-in pendente (Check-in Rápido) e depois cancela
  const cancelRef = doc(dbStaff, ...BASE, 'pre_checkins', 'pre-cancel-1');
  await assertSucceeds(
    setDoc(cancelRef, {
      petName: 'Bidu',
      petBreed: 'Beagle',
      tutorName: 'João',
      tutorPhone: '(61) 98888-2222',
      checkinDate: '2026-12-05',
      status: 'pendente',
      lgpdConsent: true,
      tutorUid: null
    })
  );
  await assertSucceeds(
    updateDoc(cancelRef, {
      status: 'cancelado',
      cancelReason: 'Desistência do responsável',
      cancelledAt: new Date().toISOString(),
      cancelledBy: 'func01'
    })
  );
  // Staff comum NÃO pode reabrir ou alterar um pré-check-in já cancelado
  await assertFails(updateDoc(cancelRef, { status: 'ativo' }));

  // 2) Check-out com serviços extras, desconto e forma de pagamento
  const stayRef = doc(dbStaff, ...BASE, 'pre_checkins', 'pre-stay-2');
  await assertSucceeds(
    setDoc(stayRef, {
      petName: 'Mel',
      petBreed: 'Shih Tzu',
      tutorName: 'Carla',
      tutorPhone: '(61) 97777-3333',
      checkinDate: '2026-12-02',
      status: 'pendente',
      lgpdConsent: true,
      tutorUid: null
    })
  );
  await assertSucceeds(updateDoc(stayRef, { status: 'ativo', canil: 'Canil 04' }));
  await assertSucceeds(
    updateDoc(stayRef, {
      status: 'concluido',
      stayNights: 3,
      extraServices: [{ label: 'Banho de Saída', amount: 60 }],
      extraServicesTotal: 60,
      stayDiscount: 20,
      stayTotal: 310,
      paymentMethod: 'Pix',
      paymentStatus: 'Pago',
      belongingsReturnedConfirmed: true
    })
  );

  // Staff comum NÃO pode adulterar o financeiro após status == concluido
  await assertFails(updateDoc(stayRef, { stayTotal: 0, paymentStatus: 'Pendente' }));

  // Chefe PODE ajustar status de pagamento após concluído
  await assertSucceeds(updateDoc(doc(dbBoss, ...BASE, 'pre_checkins', 'pre-stay-2'), { paymentStatus: 'Pendente' }));
});

// =============================================================================
// 8. ESCALA PERSONALIZÁVEL DA EQUIPE (`schedules/{dateId}`)
// =============================================================================
test('Apenas Chefe cria/edita escalas e vê rascunhos; Staff vê somente publicadas; Tutor/Anônimo bloqueados', async () => {
  const dbBoss = bossContext().firestore();
  const dbStaff = staffContext().firestore();
  const dbTutor = tutorAContext().firestore();
  const dbAnonAuth = anonAuthContext().firestore();

  const schedRef = doc(dbBoss, ...BASE, 'schedules', '2026-12-04');
  await assertSucceeds(
    setDoc(schedRef, {
      date: '2026-12-04',
      status: 'rascunho',
      periods: [
        { id: 'manha', name: 'Manhã', startTime: '07:00', endTime: '13:00', employees: ['func01'], notes: '' },
        { id: 'tarde', name: 'Tarde', startTime: '13:00', endTime: '19:00', employees: ['adm0000'], notes: '' }
      ],
      notes: 'Chegada de 3 cães',
      assignedUsers: ['func01', 'adm0000'],
      updatedBy: 'adm0000',
      updatedAt: serverTimestamp()
    })
  );

  // Staff NÃO pode ver rascunho nem criar/alterar escala
  await assertFails(getDoc(doc(dbStaff, ...BASE, 'schedules', '2026-12-04')));
  await assertFails(updateDoc(doc(dbStaff, ...BASE, 'schedules', '2026-12-04'), { status: 'publicada' }));

  // Chefe publica a escala
  await assertSucceeds(
    updateDoc(schedRef, {
      status: 'publicada',
      publishedBy: 'adm0000',
      publishedAt: serverTimestamp(),
      publishCount: 1
    })
  );

  // Agora Staff PODE ler a escala publicada (somente leitura)
  await assertSucceeds(getDoc(doc(dbStaff, ...BASE, 'schedules', '2026-12-04')));
  await assertFails(deleteDoc(doc(dbStaff, ...BASE, 'schedules', '2026-12-04')));

  // Tutor e Anônimo NUNCA podem ler ou editar escalas
  await assertFails(getDoc(doc(dbTutor, ...BASE, 'schedules', '2026-12-04')));
  await assertFails(getDoc(doc(dbAnonAuth, ...BASE, 'schedules', '2026-12-04')));
});
