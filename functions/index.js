const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

const db = getFirestore("bancodedadoscanil1");
const adminAuth = getAuth();
const messaging = getMessaging();

const APP_ID = "canilsistema1";
const REGION = "southamerica-east1";
const DB_ID = "bancodedadoscanil1";

function dataRef(colName) {
  return db.collection("artifacts").doc(APP_ID).collection("public").doc("data").collection(colName);
}

// =============================================================================
// Helpers de Autorização Server-Side (Zero Trust — nunca confia no cliente)
// =============================================================================
function getStaffUsernameFromAuth(auth) {
  const email = auth?.token?.email;
  if (typeof email !== "string" || !/.+@canilflow\.local$/i.test(email)) return null;
  return email.split("@")[0].trim().toLowerCase();
}

async function assertStaff(auth) {
  if (!auth) throw new HttpsError("unauthenticated", "Autenticação obrigatória.");
  const username = getStaffUsernameFromAuth(auth);
  if (!username) throw new HttpsError("permission-denied", "Acesso restrito à equipa.");
  return username;
}

async function assertBoss(auth) {
  const username = await assertStaff(auth);
  if (username === "adm0000" || username.startsWith("adm")) return username;
  const userDoc = await dataRef("team_users").doc(username).get();
  if (userDoc.exists && userDoc.data()?.role === "chefe") return username;
  throw new HttpsError("permission-denied", "Apenas administradores (Chefe/ADM) podem executar esta ação.");
}

async function writeServerAudit(actor, action, details) {
  await dataRef("audit_logs").add({
    actor: String(actor || "sistema").slice(0, 120),
    action: String(action || "").slice(0, 100),
    details: String(details || "").slice(0, 500),
    createdAt: FieldValue.serverTimestamp(),
    timestampStr: new Date().toLocaleString("pt-BR")
  }).catch(() => {});
}

// =============================================================================
// Helpers de Push Notifications (FCM)
// =============================================================================
async function sendPushToTokens(tokens, title, body, data = {}, cleanupRef = null) {
  if (!Array.isArray(tokens) || tokens.length === 0) return;

  try {
    const message = {
      notification: { title, body },
      data: { click_action: "/", ...data },
      android: {
        priority: "high",
        notification: { sound: "default", channelId: "canilflow_urgent" }
      },
      webpush: {
        headers: { Urgency: "high" },
        fcmOptions: { link: "/" }
      },
      tokens
    };

    const response = await messaging.sendEachForMulticast(message);

    if (cleanupRef && response.failureCount > 0) {
      const validTokens = [];
      response.responses.forEach((resp, idx) => {
        if (resp.success) validTokens.push(tokens[idx]);
      });
      await cleanupRef.update({ fcmTokens: validTokens });
    }
  } catch (error) {
    console.error("Erro ao enviar push FCM:", error);
  }
}

async function sendPushToUser(username, title, body, taskId = "") {
  if (!username) return;
  const cleanUser = username.trim().toLowerCase();

  try {
    const userRef = dataRef("team_users").doc(cleanUser);
    const userDoc = await userRef.get();
    if (!userDoc.exists) return;

    const tokens = userDoc.data().fcmTokens || [];
    await sendPushToTokens(tokens, title, body, { taskId: String(taskId || "") }, userRef);
  } catch (error) {
    console.error(`Erro ao buscar tokens de ${cleanUser}:`, error);
  }
}

async function sendPushToBosses(title, body, data = {}, excludeUsername = "") {
  try {
    const teamSnap = await dataRef("team_users").where("role", "==", "chefe").get();
    const bosses = new Set(["adm0000"]);
    teamSnap.forEach((docSnap) => bosses.add(docSnap.id));

    for (const bossUser of bosses) {
      if (bossUser !== excludeUsername) {
        await sendPushToUser(bossUser, title, body, data.taskId || data.bookingId || "");
      }
    }
  } catch (error) {
    console.error("Erro ao notificar chefes:", error);
  }
}

async function sendPushToTutor(tutorUid, title, body, data = {}) {
  if (!tutorUid) return;
  try {
    const clientRef = dataRef("clients").doc(tutorUid);
    const clientDoc = await clientRef.get();
    if (!clientDoc.exists) return;

    const tokens = clientDoc.data().fcmTokens || [];
    await sendPushToTokens(tokens, title, body, data, clientRef);
  } catch (error) {
    console.error(`Erro ao notificar tutor ${tutorUid}:`, error);
  }
}

// =============================================================================
// CALLABLE 1: Registrar Token FCM do próprio usuário autenticado (Bloco 1.1)
// =============================================================================
exports.registerPushToken = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Faça login para ativar notificações.");
  const token = typeof request.data?.token === "string" ? request.data.token.trim() : "";
  if (token.length < 20 || token.length > 4096) {
    throw new HttpsError("invalid-argument", "Token FCM inválido.");
  }

  const staffUsername = getStaffUsernameFromAuth(request.auth);
  if (staffUsername) {
    const userRef = dataRef("team_users").doc(staffUsername);
    const snap = await userRef.get();
    const existing = Array.isArray(snap.data()?.fcmTokens) ? snap.data().fcmTokens : [];
    const nextTokens = Array.from(new Set([...existing, token])).slice(-5);
    await userRef.set({ fcmTokens: nextTokens }, { merge: true });
    return { ok: true, scope: "staff" };
  }

  // Tutor autenticado por SMS (bloqueia usuários anônimos)
  if (request.auth.token?.phone_number) {
    const clientRef = dataRef("clients").doc(request.auth.uid);
    const snap = await clientRef.get();
    if (!snap.exists) {
      throw new HttpsError("not-found", "Finalize seu cadastro de tutor antes de ativar notificações.");
    }
    const existing = Array.isArray(snap.data()?.fcmTokens) ? snap.data().fcmTokens : [];
    const nextTokens = Array.from(new Set([...existing, token])).slice(-5);
    await clientRef.update({ fcmTokens: nextTokens });
    return { ok: true, scope: "tutor" };
  }

  throw new HttpsError("permission-denied", "Tipo de conta não suportado para notificações.");
});

// =============================================================================
// CALLABLE 2, 3, 4: Gestão real de contas Auth da Equipa (Bloco 1.2 — Boss Only)
// =============================================================================
exports.createTeamMemberAccount = onCall({ region: REGION }, async (request) => {
  const actor = await assertBoss(request.auth);
  const rawUser = String(request.data?.username || "").trim().toLowerCase().replace(/@.*/, "");
  const name = String(request.data?.name || "").trim();
  const role = String(request.data?.role || "funcionario").trim();
  const password = String(request.data?.password || "").trim();

  if (!/^[a-z0-9._-]{3,32}$/.test(rawUser)) {
    throw new HttpsError("invalid-argument", "Usuário deve ter 3-32 caracteres (letras minúsculas, números, ., _ ou -).");
  }
  if (!name || name.length > 120) {
    throw new HttpsError("invalid-argument", "Nome de exibição inválido.");
  }
  if (!["funcionario", "chefe"].includes(role)) {
    throw new HttpsError("invalid-argument", "Perfil inválido.");
  }
  if (password.length < 6 || password.length > 64) {
    throw new HttpsError("invalid-argument", "A senha deve ter pelo menos 6 caracteres.");
  }

  const email = `${rawUser}@canilflow.local`;
  let authAction = "created";

  try {
    const existing = await adminAuth.getUserByEmail(email);
    await adminAuth.updateUser(existing.uid, { password, displayName: name, disabled: false });
    authAction = "updated";
  } catch (err) {
    if (err.code === "auth/user-not-found") {
      await adminAuth.createUser({ email, password, displayName: name });
    } else {
      throw new HttpsError("internal", `Erro no Firebase Auth: ${err.message}`);
    }
  }

  await dataRef("team_users").doc(rawUser).set({
    username: rawUser,
    name,
    role
  }, { merge: true });

  await writeServerAudit(actor, "EQUIPE AUTH", `Conta ${rawUser} (${role}) ${authAction === "created" ? "criada" : "atualizada"} no Firebase Auth.`);
  return { ok: true, username: rawUser, authAction };
});

exports.resetTeamMemberPassword = onCall({ region: REGION }, async (request) => {
  const actor = await assertBoss(request.auth);
  const rawUser = String(request.data?.username || "").trim().toLowerCase().replace(/@.*/, "");
  const newPassword = String(request.data?.newPassword || "").trim();

  if (!/^[a-z0-9._-]{3,32}$/.test(rawUser)) {
    throw new HttpsError("invalid-argument", "Usuário inválido.");
  }
  if (rawUser === "adm0000" && actor !== "adm0000") {
    throw new HttpsError("permission-denied", "Apenas o administrador principal pode alterar a senha do adm0000.");
  }
  if (newPassword.length < 6 || newPassword.length > 64) {
    throw new HttpsError("invalid-argument", "A nova senha deve ter pelo menos 6 caracteres.");
  }

  const email = `${rawUser}@canilflow.local`;
  try {
    const existing = await adminAuth.getUserByEmail(email);
    await adminAuth.updateUser(existing.uid, { password: newPassword });
  } catch (err) {
    if (err.code === "auth/user-not-found") {
      await adminAuth.createUser({ email, password: newPassword });
    } else {
      throw new HttpsError("internal", `Erro ao redefinir senha: ${err.message}`);
    }
  }

  await writeServerAudit(actor, "SENHA REDEFINIDA", `Senha redefinida para ${rawUser}.`);
  return { ok: true };
});

exports.deleteTeamMemberAccount = onCall({ region: REGION }, async (request) => {
  const actor = await assertBoss(request.auth);
  const rawUser = String(request.data?.username || "").trim().toLowerCase().replace(/@.*/, "");

  if (!rawUser || rawUser === "adm0000") {
    throw new HttpsError("permission-denied", "Não é permitido remover o administrador principal.");
  }
  if (rawUser === actor) {
    throw new HttpsError("permission-denied", "Você não pode remover a própria conta em uso.");
  }

  const email = `${rawUser}@canilflow.local`;
  try {
    const existing = await adminAuth.getUserByEmail(email);
    await adminAuth.deleteUser(existing.uid);
  } catch (err) {
    if (err.code !== "auth/user-not-found") {
      throw new HttpsError("internal", `Erro ao remover conta Auth: ${err.message}`);
    }
  }

  await dataRef("team_users").doc(rawUser).delete();
  await writeServerAudit(actor, "EQUIPE REMOVIDA", `Conta Auth e perfil de ${rawUser} removidos.`);
  return { ok: true };
});

// =============================================================================
// CALLABLE 5: Geração Automática de Rotina do Pet no Check-in (Bloco 2.5)
// =============================================================================
exports.generatePetRoutineTasks = onCall({ region: REGION }, async (request) => {
  const actor = await assertStaff(request.auth);
  const preCheckinId = String(request.data?.preCheckinId || "").trim();
  const assignedTo = String(request.data?.assignedTo || actor).trim().toLowerCase();

  if (!preCheckinId) throw new HttpsError("invalid-argument", "preCheckinId obrigatório.");

  const preSnap = await dataRef("pre_checkins").doc(preCheckinId).get();
  if (!preSnap.exists) throw new HttpsError("not-found", "Pré-check-in não encontrado.");

  const dog = preSnap.data();
  const petName = String(dog.petName || "Pet").slice(0, 120);
  const canil = String(dog.canil || "").slice(0, 60);
  const labelSuffix = canil ? ` (${petName} • ${canil})` : ` (${petName})`;

  const timeRegex = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;
  const parseTimes = (raw) => {
    const matches = String(raw || "").match(timeRegex) || [];
    return Array.from(new Set(matches.map(t => {
      const [h, m] = t.split(":");
      return `${h.padStart(2, "0")}:${m}`;
    }))).slice(0, 6);
  };

  const tasksToCreate = [];

  // 1. Alimentação
  const feedTimes = parseTimes(dog.feedingTimes);
  const portion = dog.feedingPortion ? ` — ${String(dog.feedingPortion).slice(0, 60)}` : "";
  feedTimes.forEach((time) => {
    tasksToCreate.push({
      title: `Alimentação${labelSuffix}${portion}`.slice(0, 200),
      category: "Alimentação",
      petId: preCheckinId,
      petName,
      assignedTo,
      scheduledTime: time,
      status: "pendente",
      createdBy: actor,
      createdAt: FieldValue.serverTimestamp()
    });
  });

  // 2. Medicação
  const medTimes = parseTimes(dog.medicationSchedule);
  const medName = dog.medicationNotes ? ` — ${String(dog.medicationNotes).slice(0, 80)}` : "";
  medTimes.forEach((time) => {
    tasksToCreate.push({
      title: `Medicação${labelSuffix}${medName}`.slice(0, 200),
      category: "Medicação",
      petId: preCheckinId,
      petName,
      assignedTo,
      scheduledTime: time,
      status: "pendente",
      createdBy: actor,
      createdAt: FieldValue.serverTimestamp()
    });
  });

  if (tasksToCreate.length === 0) {
    return { ok: true, createdCount: 0 };
  }

  const batch = db.batch();
  tasksToCreate.forEach((t) => {
    const ref = dataRef("tasks").doc();
    batch.set(ref, t);
  });
  await batch.commit();

  await writeServerAudit(actor, "ROTINA AUTOMÁTICA", `${tasksToCreate.length} tarefa(s) gerada(s) no check-in de ${petName}.`);
  return { ok: true, createdCount: tasksToCreate.length };
});

// =============================================================================
// FIRESTORE TRIGGERS: Push Notifications (Tarefas, Diário, Reservas)
// =============================================================================
exports.onTaskCreated = onDocumentCreated(
  { document: `artifacts/${APP_ID}/public/data/tasks/{taskId}`, database: DB_ID, region: REGION },
  async (event) => {
    const task = event.data?.data();
    if (!task) return;

    await sendPushToUser(
      task.assignedTo,
      "🐾 Nova Tarefa Atribuída",
      `${task.title} (Horário limite: ${task.scheduledTime || "Imediato"})`,
      event.params.taskId
    );
  }
);

exports.onTaskUpdated = onDocumentUpdated(
  { document: `artifacts/${APP_ID}/public/data/tasks/{taskId}`, database: DB_ID, region: REGION },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after) return;

    const taskId = event.params.taskId;

    if ((after.nudgeCount || 0) > (before.nudgeCount || 0) && after.status !== "concluida") {
      await sendPushToUser(
        after.assignedTo,
        "🔔 Cobrança da Gerência",
        `Atenção à tarefa: "${after.title}" (Prevista: ${after.scheduledTime})`,
        taskId
      );
    }

    if (before.status !== "reprovada" && after.status === "reprovada") {
      await sendPushToUser(
        after.assignedTo,
        "⚠️ Refação Exigida",
        `Tarefa "${after.title}" reprovada: ${after.rejectReason || "Verifique a foto."}`,
        taskId
      );
    }

    if (before.status !== "concluida" && after.status === "concluida") {
      await sendPushToBosses(
        "📸 Tarefa Concluída c/ Foto",
        `${after.completedBy} finalizou "${after.title}" às ${after.completedAtStr || ""}`,
        { taskId },
        after.completedBy
      );
    }
  }
);

exports.onPetDiaryCreated = onDocumentCreated(
  { document: `artifacts/${APP_ID}/public/data/pre_checkins/{docId}/logs_diarios/{logId}`, database: DB_ID, region: REGION },
  async (event) => {
    const log = event.data?.data();
    if (!log) return;

    const { docId, logId } = event.params;
    const preCheckinDoc = await dataRef("pre_checkins").doc(docId).get();
    if (!preCheckinDoc.exists) return;
    const preCheckin = preCheckinDoc.data();
    if (!preCheckin?.tutorUid) return;

    const petName = log.petName || preCheckin.petName || "seu pet";
    const bodyText = log.note
      ? `${log.activityType}: ${log.note}`
      : `Nova atualização de ${log.activityType} registrada às ${log.timeStr || "agora"}!`;

    await sendPushToTutor(
      preCheckin.tutorUid,
      `🐾 Diário de ${petName}`,
      bodyText,
      { type: "pet_diary", preCheckinId: docId, logId }
    );
  }
);

exports.onBookingCreated = onDocumentCreated(
  { document: `artifacts/${APP_ID}/public/data/agendamentos/{bookingId}`, database: DB_ID, region: REGION },
  async (event) => {
    const booking = event.data?.data();
    if (!booking) return;

    await sendPushToBosses(
      "📅 Nova Reserva Solicitada",
      `${booking.petName || "Pet"} (${booking.checkinDate} a ${booking.checkoutDate}) aguarda confirmação.`,
      { type: "new_booking", bookingId: event.params.bookingId }
    );
  }
);

exports.onBookingUpdated = onDocumentUpdated(
  { document: `artifacts/${APP_ID}/public/data/agendamentos/{bookingId}`, database: DB_ID, region: REGION },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after || !after.tutorUid) return;

    const bookingId = event.params.bookingId;

    if (before.status !== "confirmado" && after.status === "confirmado") {
      await sendPushToTutor(
        after.tutorUid,
        "✅ Reserva Confirmada!",
        `A hospedagem de ${after.petName || "seu pet"} (${after.checkinDate} a ${after.checkoutDate}) foi confirmada!`,
        { type: "booking_confirmed", bookingId }
      );
    }

    if (before.status !== "recusado" && after.status === "recusado") {
      await sendPushToTutor(
        after.tutorUid,
        "⚠️ Atualização da sua Reserva",
        `Não foi possível confirmar ${after.petName || "seu pet"}: ${after.rejectReason || "Entre em contato com a receção."}`,
        { type: "booking_rejected", bookingId }
      );
    }
  }
);
