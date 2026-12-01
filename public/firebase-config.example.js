// Copie este arquivo para "public/firebase-config.js" e preencha com os dados do seu projeto Firebase.
// O arquivo "public/firebase-config.js" está no .gitignore para evitar expor credenciais no repositório.
self.CANILFLOW_FIREBASE_CONFIG = {
  appId: "SEU_APP_NAMESPACE",
  databaseId: "(default)",
  // Opcional (recomendado em produção): Site Key do reCAPTCHA Enterprise para Firebase App Check
  appCheckSiteKey: "",
  // Opcional (para Push em segundo plano): Par de Chaves Web Push (VAPID Key) do Cloud Messaging
  vapidKey: "",
  firebaseConfig: {
    apiKey: "SUA_FIREBASE_API_KEY",
    authDomain: "SEU_PROJETO.firebaseapp.com",
    projectId: "SEU_PROJETO",
    storageBucket: "SEU_PROJETO.firebasestorage.app",
    messagingSenderId: "SEU_MESSAGING_SENDER_ID",
    appId: "1:SEU_SENDER_ID:web:SEU_WEB_APP_ID",
    measurementId: "G-XXXXXXXXXX"
  }
};
