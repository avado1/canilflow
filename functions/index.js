const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

// Conecta ao banco específico criado no projeto
const db = getFirestore("bancodedadoscanil1");
const messaging = getMessaging();

const APP_ID = "canilsistema1";

// Função auxiliar para buscar tokens do usuário e disparar Push
async function sendPushToUser(username, title, body, taskId = "") {
  if (!username) return;
  const cleanUser = username.trim().toLowerCase();

  try {
    const userDoc = await db
      .collection("artifacts")
      .doc(APP_ID)
      .collection("public")
      .doc("data")
      .collection("team_users")
      .doc(cleanUser)
      .get();

    if (!userDoc.exists) return;
    const tokens = userDoc.data().fcmTokens || [];
    if (tokens.length === 0) return;

    const message = {
      notification: { title, body },
      data: { taskId, click_action: "/" },
      android: {
        priority: "high",
        notification: { sound: "default", channelId: "canilflow_urgent" }
      },
      webpush: {
        headers: { Urgency: "high" },
        fcmOptions: { link: "/" }
      },
      tokens: tokens
    };

    const response = await messaging.sendEachForMulticast(message);

    // Limpa tokens inválidos ou expirados automaticamente
    if (response.failureCount > 0) {
      const validTokens = [];
      response.responses.forEach((resp, idx) => {
        if (resp.success) validTokens.push(tokens[idx]);
      });
      await userDoc.ref.update({ fcmTokens: validTokens });
    }
  } catch (error) {
    console.error(`Erro ao enviar push para ${cleanUser}:`, error);
  }
}

// 1. Disparar Push quando uma NOVA TAREFA for criada
exports.onTaskCreated = onDocumentCreated(
  {
    document: `artifacts/${APP_ID}/public/data/tasks/{taskId}`,
    database: "bancodedadoscanil1",
    region: "southamerica-east1"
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

// 2. Disparar Push nas ATUALIZAÇÕES (Cobrança do Chefe, Refação ou Conclusão c/ Foto)
exports.onTaskUpdated = onDocumentUpdated(
  {
    document: `artifacts/${APP_ID}/public/data/tasks/{taskId}`,
    database: "bancodedadoscanil1",
    region: "southamerica-east1"
  },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after) return;

    const taskId = event.params.taskId;

    // A) Chefe clicou no sino de cobrança (nudgeCount aumentou)
    if ((after.nudgeCount || 0) > (before.nudgeCount || 0) && after.status !== "concluida") {
      await sendPushToUser(
        after.assignedTo,
        "🔔 Cobrança da Gerência",
        `Atenção à tarefa: "${after.title}" (Prevista: ${after.scheduledTime})`,
        taskId
      );
    }

    // B) Chefe reprovou a foto e exigiu refação
    if (before.status !== "reprovada" && after.status === "reprovada") {
      await sendPushToUser(
        after.assignedTo,
        "⚠️ Refação Exigida",
        `Tarefa "${after.title}" reprovada: ${after.rejectReason || "Verifique a foto."}`,
        taskId
      );
    }

    // C) Funcionário concluiu com foto -> Notifica os Chefes
    if (before.status !== "concluida" && after.status === "concluida") {
      const teamSnap = await db
        .collection("artifacts")
        .doc(APP_ID)
        .collection("public")
        .doc("data")
        .collection("team_users")
        .where("role", "==", "chefe")
        .get();

      const bosses = new Set(["adm0000"]);
      teamSnap.forEach((doc) => bosses.add(doc.id));

      for (const bossUser of bosses) {
        if (bossUser !== after.completedBy) {
          await sendPushToUser(
            bossUser,
            "📸 Tarefa Concluída c/ Foto",
            `${after.completedBy} finalizou "${after.title}" às ${after.completedAtStr || ""}`,
            taskId
          );
        }
      }
    }
  }
);