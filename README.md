# 🐾 CanilFlow — Gestão, Auditoria & Portal do Tutor para Hotelaria Canina

Aplicação web e mobile (**PWA / Capacitor Android**) full-stack serverless desenvolvida para gestão operacional de hotéis e creches caninas, combinando **painel da equipa em tempo real**, **portal do tutor autenticado via SMS**, **auditoria fotográfica de tarefas e pertences**, **Diário do Pet ao vivo** e **leitura inteligente de carteirinhas de vacinação com IA (Gemini Vision via Firebase AI Logic)**.

> **Demo em produção:** https://canilsistema1.web.app

---

## Principais Funcionalidades

### Portal do Responsável (Tutor)
- **Pré-Check-in com Leitor de Vacinas por IA (Gemini Vision):** Ao anexar a foto da carteirinha de vacinação, o **Firebase AI Logic** extrai automaticamente as datas de validade (**V8/V10, Raiva, Gripe**, além de vermífugo e antipulgas quando visíveis) em JSON estruturado e preenche o formulário antes do envio.
- **Acesso seguro via SMS (Phone Auth + reCAPTCHA):** Autenticação sem senha pelo WhatsApp/celular, com fluxo automático de primeiro cadastro (LGPD).
- **Agendamentos Futuros:** Modal interativo para agendar novas hospedagens selecionando o pet, datas de entrada/saída com cálculo de diárias, acompanhamento em tempo real e cancelamento.
- **Diário do Pet (Linha do Tempo em Tempo Real):** Feed cronológico alimentado pela equipa com atividades (Refeição, Brincadeira, Soneca, Casa de Banho), horários, observações e fotos com visualização ampliada (lightbox).

### Área da Equipa & Administração
- **Dashboard com KPIs em Tempo Real (`onSnapshot`):** Contagem ao vivo de tarefas do dia, concluídas com foto, alertas de SLA, hóspedes ativos e chegadas pendentes.
- **Fluxo completo de Check-in e Check-out com Devolução de Pertences:**
  - Receção de chegadas pendentes com captura obrigatória da **foto dos pertences** (coleira, trela, ração, brinquedos).
  - Secção de **Hóspedes Ativos** com botão **Efetuar Check-out**, abrindo o modal de conferência com a foto original dos pertences e gravação do carimbo exato de saída no Firestore.
- **Diário de Bordo Rápido:** Envio instantâneo de atualizações com ícones e foto opcional direto para a subcoleção `logs_diarios` do cão.
- **Checklist Operacional com Auditoria & SLA:** Comprovação obrigatória por foto (comprimida e carimbada via HTML5 Canvas), cobrança/refação e notificações Push via **Cloud Functions v2 + FCM**.
- **Módulos Administrativos (RBAC):** Day Care, Check-out, Banhos, Controle Financeiro de pacotes, Gestão de Escala/Equipa e Trilha de Auditoria imutável.
- **Tema Claro e Escuro:** Alternância instantânea com persistência em `localStorage`.

---

## Stack Tecnológica

| Camada | Tecnologias |
| --- | --- |
| **Frontend** | HTML5, JavaScript ES Modules, Tailwind CSS, FontAwesome, HTML5 Canvas |
| **Backend Serverless** | Firebase Authentication (Email/Senha & Phone SMS), Cloud Firestore (Enterprise/Native), Cloud Storage, Cloud Functions v2 (Node.js 24), Firebase Cloud Messaging (FCM), Firebase Hosting |
| **Inteligência Artificial** | Firebase AI Logic (`firebase/ai` • Gemini Developer API / Gemini Vision multimodal com saída JSON estruturada) |
| **Mobile** | Capacitor (Android) |

---

## Arquitetura & Segurança

O projeto implementa defesa em profundidade nas regras de segurança do Firebase:

- **Firestore Security Rules ([firestore.rules](./firestore.rules)):**
  - **RBAC:** Separação entre visitantes públicos (apenas criação validada de pré-check-in pendente), tutores autenticados via SMS, funcionários e administradores (`chefe`).
  - **Isolamento de PII:** Tutores só acessam seus próprios documentos em `clients`, `pre_checkins`, `logs_diarios` e `agendamentos`.
  - **Validação estrita em `create` e `update`:** Checagem de campos permitidos (`hasOnly`), tipos, URLs, limites de tamanho e transições de status (impedindo autoaprovação de check-in ou adulteração de dados financeiros).
  - **Trilha de auditoria append-only:** `audit_logs` bloqueia `update` e `delete`.
- **Storage Security Rules ([storage.rules](./storage.rules)):**
  - Separação por escopo de leitura: `/proofs/` (auditoria interna, restrito à equipa), `/belongings/`, `/diary/` e `/vaccines/` (imagens validadas até 5 MB).
- **Proteção de Credenciais:**
  - As chaves locais ficam isoladas em `firebase-config.js` (listado no `.gitignore`), com modelo em [firebase-config.example.js](./firebase-config.example.js) e fallback automático para `/__/firebase/init.json` no Firebase Hosting.

---

## Estrutura do Repositório

```text
.
├── index.html                   # Interface completa (Portal do Tutor + Painel da Equipa/ADM)
├── firebase-config.example.js   # Template de configuração do Firebase Web
├── firebase-messaging-sw.js     # Service Worker para notificações Push (FCM)
├── firestore.rules              # Regras de segurança do Cloud Firestore
├── storage.rules                # Regras de segurança do Cloud Storage
├── firebase.json                # Configuração de Hosting, Firestore, Storage e Functions
├── functions/
│   ├── index.js                 # Cloud Functions v2 (triggers de Push Notifications)
│   └── package.json
├── capacitor.config.json        # Configuração do app Android (Capacitor)
└── android/                     # Projeto nativo Android (arquivos de build ignorados no Git)
```

---

## Como Rodar Localmente

1. **Clone o repositório:**
   ```bash
   git clone https://github.com/SEU_USUARIO/canilflow.git
   cd canilflow
   ```

2. **Configure o Firebase:**
   - Copie o arquivo de exemplo e preencha com as credenciais do seu projeto Firebase:
     ```bash
     cp firebase-config.example.js firebase-config.js
     ```
   - Ative no Console do Firebase: **Authentication** (Email/Senha e Telefone), **Cloud Firestore**, **Cloud Storage** e **Firebase AI Logic** (`firebase init ailogic`).

3. **Execute localmente com Firebase CLI:**
   ```bash
   firebase serve --only hosting
   ```

4. **Deploy (opcional):**
   ```bash
   firebase deploy --only firestore:rules,storage,hosting
   ```

---

## Checklist de Segurança Recomendado em Produção

Mesmo com `firebase-config.js` fora do Git, configurações Web do Firebase são públicas no navegador por natureza. Em produção, recomenda-se sempre manter ativo no Google Cloud / Firebase Console:

1. **Restrição por HTTP Referrer** na chave de API do navegador (permitindo apenas o domínio oficial, ex.: `https://canilsistema1.web.app/*`).
2. **Firebase App Check** (reCAPTCHA Enterprise) para proteger a cota do **Firebase AI Logic**, Firestore e Storage.
3. **Alertas de orçamento (Billing Budgets)** no Google Cloud.

---

## Próximos Passos (Roadmap)
- [ ] Modularizar o JavaScript de `index.html` em módulos ES dedicados (`src/services/`, `src/views/`).
- [ ] Adicionar confirmação de reservas pela equipa com notificação automática ao tutor.
- [ ] Exportação de relatórios financeiros mensais em PDF/CSV.
