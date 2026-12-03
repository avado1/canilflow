# 🐾 CanilFlow v2.3 — Gestão, Escala, Auditoria, Fluxo de Caixa & Portal do Tutor

![Status](https://img.shields.io/badge/status-em%20evolu%C3%A7%C3%A3o%20cont%C3%ADnua-10b981?style=flat-square)
![Versão](https://img.shields.io/badge/vers%C3%A3o-2.3.0-6366f1?style=flat-square)
![Stack](https://img.shields.io/badge/stack-Vite%20%7C%20Tailwind%20%7C%20Firebase%20%7C%20Gemini%20Vision-0f172a?style=flat-square)

Aplicação web e mobile (**PWA / Capacitor Android**) full-stack serverless desenvolvida com **Vite + Tailwind CSS compilado + Firebase + Cloud Functions Zero-Trust + Gemini Vision (Firebase AI Logic)** para gestão completa de hotéis e creches caninas.

> **Demo em produção:** https://canilsistema1.web.app • **Evolução do projeto:** [🗺️ Roadmap](./ROADMAP.md) | [📋 Changelog](./CHANGELOG.md)

---

## Principais Funcionalidades

### Portal do Responsável (Tutor)
- **Pré-Check-in Completo com IA (Firebase AI Logic • Gemini Vision) & Contrato Digital:**
  - Extração automática das datas de validade (**V8/V10, Raiva, Gripe**, Vermífugo e Antipulgas) a partir da foto da carteirinha em JSON estruturado, com **alerta automático de vacinas vencidas**.
  - **Contato de Emergência & Veterinário**, rotina de **Alimentação & Medicação** e **Termo de Hospedagem com Assinatura Digital em Canvas** (mouse e touch).
  - Upload seguro de fotos/assinatura mesmo para visitantes públicos usando sessão anônima transitória isolada por UID (descartada imediatamente após envio, com zero permissão de leitura).
- **Acesso seguro via SMS (Phone Auth + reCAPTCHA):** Login sem senha pelo WhatsApp com fluxo automático de cadastro (LGPD) e ativação de **Notificações Push (FCM)**.
- **Agendamentos Futuros com Anti-Overbooking:** Seleção do pet, datas de entrada/saída, estimativa automática de diárias e verificação em tempo real da disponibilidade de boxes.
- **Diário do Pet (Linha do Tempo em Tempo Real):** Feed cronológico ao vivo com atividades (*Refeição, Brincadeira, Soneca, Casa de Banho*), horários, observações, filtro por pet e fotos em lightbox.

### Área da Equipa & Administração
- **Dashboard com KPIs em Tempo Real (`onSnapshot`):** Tarefas do dia, concluídas com foto, alertas de SLA, hóspedes ativos e chegadas pendentes.
- **Mapa de Ocupação (7 dias) & Capacidade:** Visualização diária de boxes ocupados/livres com configuração dinâmica de capacidade e valor da diária.
- **Aba "Reservas" + Busca Instantânea:** Gestão em tempo real dos agendamentos com **Confirmar**, **Recusar** (com motivo), **Enviar para Check-in** e busca rápida por pet/tutor.
- **Fluxo completo Check-in → Rotina Automática → Ficha (`clients`) → Check-out & Pix:**
  - Check-in com alocação de Box/Canil, foto obrigatória dos pertences, sincronização da ficha permanente e **geração automática de tarefas de Alimentação & Medicação no Checklist** via Cloud Function.
  - Check-out com conferência visual dos pertences, cálculo automático de diárias/valor e **Pix Instantâneo Offline (QR Code + Copia e Cola EMVCo/BCB)** gerado 100% no cliente sem APIs terceiras.
  - **Histórico de Check-outs** com busca instantânea, baixa de pagamento em 1 clique, **comprovante WhatsApp + Pix** e **Recibo em PDF com QR Code**.
- **Checklist SLA com Auditoria Completa:** Botões de **Cobrar (🔔)** e **Reprovar / Exigir Refação (⚠️)** com exibição do motivo e disparo automático de Push FCM.
- **Gestão Real de Contas da Equipa (Backend Admin SDK):** Criação de login/senha no Firebase Auth, redefinição de senha e revogação de acesso diretamente no painel via Cloud Functions boss-only.
- **Financeiro, Despesas & Fluxo de Caixa (CSV / PDF):** Filtro mensal, 4 KPIs (**Entradas, A Receber, Despesas, Saldo Líquido**), baixa de check-outs, lançamento de despesas operacionais e exportação completa em **CSV** e **PDF**.
- **UX Polida:** Notificações **Toast** e modais customizados de confirmação/entrada (zero `alert`/`confirm`/`prompt` nativos) + **Tema Claro e Escuro**.

---

## Stack Tecnológica

| Camada | Tecnologias |
| --- | --- |
| **Frontend & Build** | Vite, Tailwind CSS v3 (compilado/purged), JavaScript ES Modules, FontAwesome, HTML5 Canvas, `qrcode` (Pix EMVCo offline) |
| **Backend Serverless** | Firebase Auth (Email/Senha, SMS & Anônimo transitório), Cloud Firestore (Enterprise/Native), Cloud Storage, **Cloud Functions v2 (Node.js 24 — Triggers + Callables Zero-Trust)**, FCM, Firebase Hosting, **Firebase App Check** |
| **Inteligência Artificial** | Firebase AI Logic (`firebase/ai` • Gemini Vision multimodal com saída JSON estruturada) |
| **Testes & Mobile** | `@firebase/rules-unit-testing` (`node:test`), Capacitor (Android) |

---

## Arquitetura & Segurança (Zero-Trust)

- **Cloud Functions Callables (`functions/index.js`):**
  - `registerPushToken`: registra tokens FCM apenas no perfil do próprio usuário verificado (staff ou tutor SMS).
  - `createTeamMemberAccount`, `resetTeamMemberPassword`, `deleteTeamMemberAccount`: gestão completa de credenciais no Firebase Auth validando `assertBoss()` no servidor.
  - `generatePetRoutineTasks`: geração em lote de tarefas diárias no check-in validando `assertStaff()` sem relaxar permissões diretas no Firestore.
- **Firestore Security Rules ([firestore.rules](./firestore.rules)):**
  - RBAC estrito com `isVerifiedTutor()` e `isVerifiedUser()` bloqueando completamente sessões anônimas de ler `settings` (chave Pix), `occupancy`, `clients`, `pre_checkins`, `agendamentos`, `expenses` ou gravar `audit_logs`.
  - Coleção `expenses` (fluxo de caixa) estritamente restrita ao administrador (`isChefe`).
  - Isolamento de PII por tutor, validação completa de schema/tamanho/URLs e `audit_logs` append-only.
- **Storage Security Rules ([storage.rules](./storage.rules)):**
  - Caminhos isolados por UID (`vaccines/{ownerUid}/...` e `signatures/{ownerUid}/...`) com `allow list: if isStaff()`, impedindo leitura cruzada ou exposição pública de documentos e assinaturas.
- **Testes Automatizados das Regras ([tests/firestore.rules.test.mjs](./tests/firestore.rules.test.mjs)):** Cobertura de isolamento PII, bloqueio de sessões anônimas, despesas boss-only, reservas, diário e tarefas.
- **Firebase App Check & Proteção de Credenciais:** Integração com `ReCaptchaEnterpriseProvider` e chaves locais fora do Git (`public/firebase-config.js` no `.gitignore`).

---

## Estrutura do Repositório

```text
.
├── index.html                        # Markup semântico (entrypoint Vite)
├── vite.config.js                    # Configuração de build Vite -> dist/
├── tailwind.config.js                # Configuração do Tailwind CSS compilado
├── public/
│   ├── firebase-config.example.js    # Template de configuração Firebase + App Check + VAPID
│   ├── firebase-messaging-sw.js      # Service Worker Push Notifications (FCM)
│   └── 404.html
├── src/
│   ├── main.js                       # Entrypoint da aplicação
│   ├── styles/main.css               # Tailwind directives + variáveis de tema
│   ├── config/firebase.js            # Firebase App, Auth, Firestore, Functions, Storage, AI & App Check
│   ├── state/appState.js             # Estado centralizado da aplicação
│   ├── services/
│   │   ├── utils.js                  # Segurança, vacinas, WhatsApp, CSV/PDF, compressão Canvas
│   │   ├── toast.js                  # Sistema de Toasts e Modais customizados
│   │   ├── pix.js                    # Gerador local EMVCo/BCB Pix Copia e Cola + QR Code
│   │   ├── push.js                   # Registro FCM + foreground listener
│   │   ├── signature.js              # Canvas de Assinatura Digital (mouse/touch)
│   │   ├── vaccineAI.js              # Leitor de carteirinha com Firebase AI Logic (Gemini Vision)
│   │   └── capacity.js               # Capacidade de boxes, diária, Pix e anti-overbooking
│   └── modules/
│       ├── auth.js                   # Login Equipa, Auth SMS Tutor, Pré-Check-in & Upload isolado
│       ├── staffCheckins.js          # KPIs, Check-in->Clients, Rotina Auto, Check-out + Pix
│       ├── bookings.js               # Agendamentos (Tutor) & Aba Reservas (Equipa)
│       ├── petDiary.js               # Diário do Pet (Equipa + Linha do Tempo Tutor)
│       └── operations.js             # Checklist SLA (Cobrar/Reprovar), Fluxo de Caixa, Equipa Auth
├── functions/index.js                # Cloud Functions v2 (Callables Zero-Trust + Triggers FCM)
├── tests/firestore.rules.test.mjs    # Testes automatizados das Firestore Security Rules
├── firestore.rules                   # Regras de segurança do Cloud Firestore
├── storage.rules                     # Regras de segurança do Cloud Storage
└── android/                          # Projeto nativo Capacitor Android
```

---

## Como Rodar Localmente

1. **Clone e instale as dependências:**
   ```bash
   git clone https://github.com/avado1/canilflow.git
   cd canilflow
   npm install --legacy-peer-deps
   ```

2. **Configure o Firebase:**
   ```bash
   cp public/firebase-config.example.js public/firebase-config.js
   ```
   Preencha `public/firebase-config.js` com as credenciais do seu projeto Firebase (e opcionalmente `appCheckSiteKey` e `vapidKey` para Push FCM em segundo plano).

3. **Desenvolvimento & Build:**
   ```bash
   npm run dev     # Servidor local Vite com HMR
   npm run build   # Build de produção otimizado em dist/
   ```

4. **Testes das Regras de Segurança (com Firebase Emulator — Java 21+):**
   ```bash
   firebase emulators:exec --only firestore "npm run test:rules"
   ```

5. **Deploy completo no Firebase:**
   ```bash
   npm run build
   firebase deploy --only firestore:rules,storage,hosting,functions
   ```

6. **App Android (Capacitor 8) & Push no iPhone (PWA iOS 16.4+):**
   - **Android (APK / Play Store):**
     1. No Firebase Console → *Adicionar app Android* com pacote `com.canilflow.app` e baixe o arquivo `google-services.json` para `android/app/google-services.json` (já protegido pelo `.gitignore`).
     2. Sincronize o build e abra no Android Studio (requer JDK 21+):
        ```bash
        npm run cap:sync
        npm run cap:open
        ```
     3. Gere o APK/AAB em *Build → Generate Signed Bundle / APK*.
   - **iPhone / iPad (sem App Store / sem Mac):**
     1. Abra `https://canilsistema1.web.app` no **Safari** → toque em **Compartilhar → Adicionar à Tela de Início**.
     2. Abra pelo ícone instalado (modo `standalone` via `manifest.webmanifest`) e toque em **Ativar Alertas** — o iOS 16.4+ entrega notificações Push reais via FCM!

---

## 🗺️ Roadmap & Evolução Contínua

Este projeto é mantido e evoluído continuamente com versionamento semântico.

- [x] **v2.2 — Pronto para o Dia 1 & Segurança:** Checklist por data + Cloud Scheduler 06h, cancelar/ver fotos no Pré-Check-in, edição de estadia, Extras/Desconto/Forma de pagamento, Check-in Rápido, Persistência Offline-First, Headers HTTP e LGPD Art. 18.
- [ ] **v2.3 — Portal do Tutor & Mobile:** Histórico/recibos no portal, lembretes de vacinas, login alternativo Google/E-mail, build nativo Capacitor Android e *code-splitting* no Vite.
- [ ] **v3.0 — Escala & DevOps:** Pipeline CI/CD no GitHub Actions (com testes de Security Rules no Emulator), arquitetura Multi-Tenant (SaaS), resumo diário com Gemini e conciliação Pix via webhook.

Acompanhe o detalhamento completo em **[ROADMAP.md](./ROADMAP.md)** e o histórico de versões em **[CHANGELOG.md](./CHANGELOG.md)**.
