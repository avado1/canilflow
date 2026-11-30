const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

const db = getFirestore("bancodedadoscanil1");
const messaging = getMessaging();

const APP_ID = "canilsistema1";
const REGION = "southamerica-east1";
const DB_ID = "bancodedadoscanil1";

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
    const userRef = db
      .collection("artifacts")
      .doc(APP_ID)
      .collection("public")
      .doc("data")
      .collection("team_users")
      .doc(cleanUser);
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
    const teamSnap = await db
      .collection("artifacts")
      .doc(APP_ID)
      .collection("public")
      .doc("data")
      .collection("team_users")
      .where("role", "==", "chefe")
      .get();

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
    const clientRef = db
      .collection("artifacts")
      .doc(APP_ID)
      .collection("public")
      .doc("data")
      .collection("clients")
      .doc(tutorUid);
    const clientDoc = await clientRef.get();
    if (!clientDoc.exists) return;

    const tokens = clientDoc.data().fcmTokens || [];
    await sendPushToTokens(tokens, title, body, data, clientRef);
  } catch (error) {
    console.error(`Erro ao notificar tutor ${tutorUid}:`, error);
  }
}

// =============================================================================
// 1. TAREFAS: Nova Tarefa & Atualizações (Cobrança, Refação, Conclusão)
// =============================================================================
exports.onTaskCreated = onDocumentCreated(
  {
    document: `artifacts/${APP_ID}/public/data/tasks/{taskId}`,
    database: DB_ID,
    region: REGION
  },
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
  {
    document: `artifacts/${APP_ID}/public/data/tasks/{taskId}`,
    database: DB_ID,
    region: REGION
  },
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

// =============================================================================
// 2. DIÁRIO DO PET: Notifica o Tutor ao publicar atividade/foto (Item 4)
// =============================================================================
exports.onPetDiaryCreated = onDocumentCreated(
  {
    document: `artifacts/${APP_ID}/public/data/pre_checkins/{docId}/logs_diarios/{logId}`,
    database: DB_ID,
    region: REGION
  },
  async (event) => {
    const log = event.data?.data();
    if (!log) return;

    const { docId, logId } = event.params;
    const preCheckinDoc = await db
      .collection("artifacts")
      .doc(APP_ID)
      .collection("public")
      .doc("data")
      .collection("pre_checkins")
      .doc(docId)
      .get();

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

// =============================================================================
// 3. AGENDAMENTOS: Nova Reserva -> Gerência; Confirmação/Recusa -> Tutor (Item 4)
// =============================================================================
exports.onBookingCreated = onDocumentCreated(
  {
    document: `artifacts/${APP_ID}/public/data/agendamentos/{bookingId}`,
    database: DB_ID,
    region: REGION
  },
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
  {
    document: `artifacts/${APP_ID}/public/data/agendamentos/{bookingId}`,
    database: DB_ID,
    region: REGION
  },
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
