# 📋 Changelog — CanilFlow

Todas as mudanças relevantes deste projeto são documentadas neste arquivo, seguindo o padrão [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Unreleased]

- Histórico de estadias e download de recibos no Portal do Tutor.
- Lembretes automáticos de vacinas vencendo para clientes recorrentes.
- Login alternativo gratuito para tutores (Google / E-mail) reduzindo custo de SMS.
- Pipeline CI/CD com GitHub Actions + Emulator de Firestore Security Rules.
- Code-splitting no Vite para otimização do bundle inicial.

---

## [2.3.0] — 2026-12-03

### Adicionado
- **Montagem de Escala Personalizável (Exclusiva Chefe / Gerência):** Nova aba **Escala** (`src/modules/schedule.js`) iniciando automaticamente no dia seguinte (**Amanhã**), com atalhos *Hoje / Amanhã / +2 dias*, botão **Copiar Dia Anterior**, criação/edição/remoção de períodos personalizados (*Manhã, Tarde, Plantão* ou qualquer turno customizado), atribuição e remoção de funcionários por período em 1 clique, resumo automático **Escalados vs. Folga** e botão **Copiar p/ WhatsApp**.
- **Notificação Push Individual na Publicação (`publishTeamSchedule`):** Nova Cloud Function v2 boss-only que publica a escala, dispara notificações Push (FCM) personalizadas listando exatamente os períodos/horários de cada funcionário escalado e avisa automaticamente quem foi removido em uma republicação.
- **Banner "Minha Escala" para Funcionários:** Faixa somente leitura no topo do painel da equipe exibindo os turnos publicados de Hoje e Amanhã (ou aviso de Folga), sem acesso à tela de montagem ou a rascunhos.

### Segurança
- **Firestore Security Rules (`schedules/{dateId}`):** Leitura/escrita/exclusão e visualização de rascunhos estritamente restritas ao `isChefe(appId)`; funcionários comuns podem apenas ler escalas já `publicada`; tutores e usuários anônimos totalmente bloqueados. Novos casos de teste em `tests/firestore.rules.test.mjs`.

---

## [2.2.0] — 2026-12-02

### Adicionado
- **Checklist por Data & Recorrência Diária Automática:** Campo `taskDate` (`YYYY-MM-DD`) com filtro **Hoje / Ontem / Histórico**, Cloud Scheduler (`generateDailyRoutineTasksCron` às 06:00 BRT) e botão sob demanda (`generateTodayRoutineForAllActive`) com idempotência anti-duplicação.
- **Gestão Completa de Pré-Check-in & Estadia Ativa:** Pré-visualização de fotos da carteirinha/capa/assinatura no card pendente, cancelamento com motivo (`status: 'cancelado'`), alerta de box ocupado no check-in e modal **Editar Estadia** para trocar box, prorrogar saída ou ajustar rotina.
- **Serviços Extras, Descontos & Forma de Pagamento no Check-out:** Adição de itens extras (*Banho de Saída, Táxi Dog, Tosa Higiênica* ou customizado), campo de desconto, seleção de forma de pagamento (`Pix`, `Cartão Crédito`, `Cartão Débito`, `Dinheiro`, `Pacote`), detalhamento no WhatsApp/PDF e painel de **Conferência por Forma de Pagamento** no Financeiro.
- **Check-in Rápido para Clientes Recorrentes:** Modal na recepção para puxar ficha/vacinas salvas em 1 clique e preenchimento automático no Portal do Tutor para pets já cadastrados.
- **Persistência Offline-First (`persistentLocalCache`):** Cache local multi-aba no Firestore para resiliência em áreas com sinal fraco de internet.

### Segurança & LGPD
- **Conformidade LGPD (Art. 18):** Nova Cloud Function boss-only `manageClientLGPD` com portabilidade de dados em JSON (`export`) e anonimização irreversível de PII preservando integridade contábil (`anonymize`).
- **HTTP Security Headers (`firebase.json`):** `Strict-Transport-Security` (HSTS), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` e `Content-Security-Policy` (`frame-ancestors 'none'`).
- **Hardening das Regras & Client:** Removido `window.db` global em `src/config/firebase.js`, corrigido filtro mensal inicial do Financeiro, bloqueio estrito contra alteração de check-out já concluído/cancelado por não-administradores em `firestore.rules` e novos testes em `tests/firestore.rules.test.mjs`.

---

## [2.1.0] — 2026-12-01

### Adicionado
- **Backend Zero-Trust (`functions/index.js`):** 5 novas Cloud Functions v2 *Callables* (`registerPushToken`, `createTeamMemberAccount`, `resetTeamMemberPassword`, `deleteTeamMemberAccount` e `generatePetRoutineTasks`) com validação estrita de papel (`assertStaff` / `assertBoss`) no servidor.
- **Notificações Push FCM reais (`src/services/push.js`):** Registro de dispositivo e listener em primeiro plano tanto para a equipe quanto para tutores verificados via SMS.
- **Gestão Real de Contas da Equipe:** Criação de login/senha no Firebase Auth, redefinição de senha e revogação de acesso diretamente pela aba **Equipe**.
- **Termo de Hospedagem Digital & Assinatura (`src/services/signature.js`):** Canvas de assinatura (mouse e touch), contatos de emergência/veterinário e rotina de alimentação/medicação no Pré-Check-in.
- **Rotina Automática no Check-in:** Geração em lote de tarefas de *Alimentação* e *Medicação* no Checklist ao receber o cão.
- **Pix Offline EMVCo/BCB (`src/services/pix.js`):** Geração local de *Pix Copia e Cola* e QR Code (`qrcode`) no Check-out, WhatsApp e Comprovante PDF sem envio de dados a terceiros.
- **Despesas & Fluxo de Caixa:** Coleção `expenses` (restrita ao Chefe/ADM), filtro mensal, KPIs de Entradas/A Receber/Despesas/Saldo Líquido, baixa de check-out em 1 clique e exportação unificada CSV/PDF.
- **UX & Produtividade:** Botões de **Cobrar (🔔)** e **Reprovar/Refação (↺)** nas tarefas, busca instantânea em Hóspedes/Reservas/Check-outs e sistema completo de Toasts/Modais customizados (`src/services/toast.js`) substituindo `alert`/`confirm`/`prompt`.

### Segurança
- **Blindagem contra sessões anônimas:** Introdução de `isVerifiedTutor()` e `isVerifiedUser()` em `firestore.rules` e `storage.rules`, impedindo leitura anônima de `settings` (chave Pix), `occupancy`, `clients`, `pre_checkins`, `agendamentos` e `expenses`.
- **Uploads públicos isolados por UID:** Sessão anônima transitória descartada logo após envio (`signOut`), restrita às pastas `vaccines/{uid}/` e `signatures/{uid}/` sem permissão de listagem (`allow list: if isStaff()`).
- Novos casos de teste em `tests/firestore.rules.test.mjs` cobrindo sessões anônimas e coleção `expenses`.

---

## [2.0.0] — 2026-11-30

### Adicionado
- Migração completa para **Vite + Tailwind CSS v3 compilado** e arquitetura modular em ES Modules (`src/config`, `src/state`, `src/services`, `src/modules`).
- **Aba Reservas (Equipe):** Confirmação, recusa com motivo e conversão em 1 clique para Pré-Check-in.
- **Validação Automática de Vacinas:** Badges automáticos de vacinas válidas, vencendo ou vencidas comparadas à data de entrada.
- **Mapa de Ocupação (7 dias) & Anti-Overbooking:** Coleções `settings/kennel` e `occupancy/{dateId}`.
- **Histórico de Check-outs:** Comprovante pronto para WhatsApp e recibo imprimível em PDF.
- **Sincronização Check-in → Ficha Permanente (`clients`)** e **Exportação Financeira CSV/PDF**.
- **Firebase App Check (`ReCaptchaEnterpriseProvider`)** e suíte automatizada de testes das regras (`@firebase/rules-unit-testing`).
- Triggers Cloud Functions v2 para Push em novas reservas, confirmação/recusa e postagens no Diário do Pet.

---

## [1.0.0] — 2026-11-29

### Adicionado
- Versão inicial em produção com Portal do Tutor (Auth SMS), Pré-Check-in com leitura de carteirinha via **Firebase AI Logic (Gemini Vision)**, Diário do Pet em tempo real, Check-in com foto de pertences, Check-out, Checklist SLA da equipe e tema Claro/Escuro.
