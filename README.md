# 🐾 CanilFlow v2.0 — Gestão, Auditoria & Portal do Tutor para Hotelaria Canina

Aplicação web e mobile (**PWA / Capacitor Android**) full-stack serverless desenvolvida com **Vite + Tailwind CSS compilado + Firebase + Gemini Vision (Firebase AI Logic)** para gestão completa de hotéis e creches caninas.

> **Demo em produção:** https://canilsistema1.web.app

---

## Principais Funcionalidades

### Portal do Responsável (Tutor)
- **Pré-Check-in com IA (Firebase AI Logic • Gemini Vision) & Validação de Vacinas:**
  - Extração automática das datas de validade (**V8/V10, Raiva, Gripe**, Vermífugo e Antipulgas) a partir da foto da carteirinha em JSON estruturado.
  - **Alerta automático de vacinas vencidas ou próximas do vencimento** comparado com a data de entrada do pet.
- **Acesso seguro via SMS (Phone Auth + reCAPTCHA):** Login sem senha pelo WhatsApp com fluxo automático de cadastro (LGPD).
- **Agendamentos Futuros com Anti-Overbooking:** Seleção do pet, datas de entrada/saída, estimativa automática de diárias e verificação em tempo real da disponibilidade de boxes antes da confirmação.
- **Diário do Pet (Linha do Tempo em Tempo Real):** Feed cronológico ao vivo com ícones de atividades (*Refeição, Brincadeira, Soneca, Casa de Banho*), horários, observações, filtro por pet e fotos em lightbox.

### Área da Equipa & Administração
- **Dashboard com KPIs em Tempo Real (`onSnapshot`):** Tarefas do dia, concluídas com foto, alertas de SLA, hóspedes ativos e chegadas pendentes.
- **Mapa de Ocupação (7 dias) & Capacidade:** Visualização diária de boxes ocupados/livres com configuração dinâmica de capacidade e valor da diária pelo administrador.
- **Aba "Reservas":** Gestão em tempo real dos agendamentos dos tutores com ações de **Confirmar**, **Recusar** (com motivo) e **Enviar para Check-in** em 1 clique.
- **Fluxo completo de Check-in → Ficha (`clients`) → Check-out & Financeiro:**
  - Check-in com alocação de Box/Canil, foto obrigatória dos pertences e sincronização automática da ficha permanente do pet.
  - Check-out com conferência visual da foto dos pertences, cálculo automático de diárias/valor e gravação de data/hora exata de saída.
  - **Histórico de Check-outs** com envio de **comprovante pronto no WhatsApp** e **Recibo em PDF**.
- **Diário de Bordo Rápido:** Envio imediato de atividades e fotos para a subcoleção `logs_diarios` do cão.
- **Notificações Push Automáticas (Cloud Functions v2 + FCM):** Alertas para tarefas, novas reservas, confirmação/recusa de reservas e novas postagens no Diário do Pet.
- **Financeiro Unificado & Relatórios (CSV / PDF):** Consolida pacotes + diárias de check-outs com exportação em **CSV (Excel/Sheets)** e **Relatório Executivo em PDF**.
- **Tema Claro e Escuro:** Alternância instantânea com persistência em `localStorage`.

---

## Stack Tecnológica

| Camada | Tecnologias |
| --- | --- |
| **Frontend & Build** | Vite, Tailwind CSS v3 (compilado/purged), JavaScript ES Modules, FontAwesome, HTML5 Canvas |
| **Backend Serverless** | Firebase Auth (Email/Senha & SMS), Cloud Firestore (Enterprise/Native), Cloud Storage, Cloud Functions v2 (Node.js 24), FCM, Firebase Hosting, **Firebase App Check** |
| **Inteligência Artificial** | Firebase AI Logic (`firebase/ai` • Gemini Vision multimodal com saída JSON estruturada) |
| **Testes & Mobile** | `@firebase/rules-unit-testing` (`node:test`), Capacitor (Android) |

---

## Arquitetura & Segurança

- **Firestore Security Rules ([firestore.rules](./firestore.rules)):**
  - RBAC estrito (visitante público, tutor SMS, funcionário e chefe/ADM).
  - Isolamento de PII por tutor em `clients`, `pre_checkins`, `logs_diarios` e `agendamentos`.
  - Validação completa de campos, tipos, URLs, limites de tamanho e transições de status em `create` e `update`.
  - Coleções `settings` e `occupancy` sem PII para controle de capacidade/anti-overbooking.
  - `audit_logs` estritamente append-only.
- **Testes Automatizados das Regras ([tests/firestore.rules.test.mjs](./tests/firestore.rules.test.mjs)):** Cobertura de isolamento de PII, bloqueio de autoaprovação, permissões do Diário do Pet, reservas, capacidade e tarefas.
- **Storage Security Rules ([storage.rules](./storage.rules)):** Separação de `/proofs/` (restrito à equipa), `/belongings/`, `/diary/` e `/vaccines/` com validação de imagem até 5 MB.
- **Firebase App Check & Proteção de Credenciais:** Integração pronta com `ReCaptchaEnterpriseProvider`, chaves locais isoladas em `public/firebase-config.js` (no `.gitignore`) com fallback automático para `/__/firebase/init.json` no Hosting.

---

## Estrutura do Repositório

```text
.
├── index.html                        # Markup semântico limpo (entrypoint Vite)
├── vite.config.js                    # Configuração de build Vite -> dist/
├── tailwind.config.js                # Configuração do Tailwind CSS compilado
├── public/
│   ├── firebase-config.example.js    # Template de configuração Firebase + App Check
│   ├── firebase-messaging-sw.js      # Service Worker Push Notifications (FCM)
│   └── 404.html
├── src/
│   ├── main.js                       # Entrypoint da aplicação
│   ├── styles/main.css               # Tailwind directives + variáveis de tema
│   ├── config/firebase.js            # Firebase App, Auth, Firestore, Storage, AI Logic & App Check
│   ├── state/appState.js             # Estado centralizado da aplicação
│   ├── services/
│   │   ├── utils.js                  # Segurança, validação de vacinas, WhatsApp, CSV/PDF, Canvas
│   │   ├── vaccineAI.js              # Leitor de carteirinha com Firebase AI Logic (Gemini Vision)
│   │   └── capacity.js               # Capacidade de boxes e anti-overbooking
│   └── modules/
│       ├── auth.js                   # Login Equipa, Auth SMS Tutor & Pré-Check-in
│       ├── staffCheckins.js          # KPIs, Check-in->Clients, Check-out & Histórico
│       ├── bookings.js               # Agendamentos (Tutor) & Aba Reservas (Equipa)
│       ├── petDiary.js               # Diário do Pet (Equipa + Linha do Tempo Tutor)
│       └── operations.js             # Checklist SLA, Financeiro CSV/PDF, Hóspedes, Equipa, Logs
├── functions/index.js                # Cloud Functions v2 (FCM: Tarefas, Diário, Reservas)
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
   npm install
   ```

2. **Configure o Firebase:**
   ```bash
   cp public/firebase-config.example.js public/firebase-config.js
   ```
   Preencha `public/firebase-config.js` com as credenciais do seu projeto Firebase (e opcionalmente `appCheckSiteKey` do reCAPTCHA Enterprise).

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
