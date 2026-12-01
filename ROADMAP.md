# 🗺️ Roadmap — CanilFlow

Este documento acompanha a evolução contínua do **CanilFlow**, registrando o que já foi entregue em produção e as próximas melhorias planejadas para operação, experiência do tutor, segurança, mobile e engenharia.

> **Status atual:** `v2.1.0` em produção ([canilsistema1.web.app](https://canilsistema1.web.app)) • Veja o histórico técnico em [CHANGELOG.md](./CHANGELOG.md).

---

## ✅ Já Entregue (v1.0 → v2.1)

- [x] **Core Operacional & RBAC:** Portal do Tutor (SMS Phone Auth), Área da Equipe/ADM, Checklist com foto auditada e trilha de auditoria (`audit_logs`).
- [x] **IA Gemini Vision (Firebase AI Logic):** Leitura automática de carteirinhas de vacinação + alertas automáticos de vacinas vencidas/próximas do vencimento.
- [x] **Reservas & Anti-Overbooking:** Mapa de ocupação de 7 dias, configuração de boxes/diária e aba de gestão de reservas pela equipe.
- [x] **Diário do Pet em Tempo Real:** Linha do tempo ao vivo (`logs_diarios`) com fotos, atividades e Push Notifications (FCM).
- [x] **Backend Zero-Trust (Cloud Functions v2):** Gestão real de contas Auth da equipe, registro de tokens FCM, geração automática de rotinas de alimentação/medicação no check-in e blindagem total contra sessões anônimas.
- [x] **Contrato Digital & Assinatura:** Termo de hospedagem v1.0, assinatura em Canvas, contatos de emergência e veterinário.
- [x] **Financeiro, Pix Offline & Fluxo de Caixa:** Pix Copia e Cola + QR Code 100% local (EMVCo/BCB), controle de despesas, filtro mensal e relatórios em CSV/PDF.
- [x] **Engenharia & Qualidade:** Migração para Vite + Tailwind CSS compilado, modularização em ES Modules, UX com Toasts/Modais customizados e suíte de testes das Firestore Rules.

---

## 🚀 Próximas Entregas — v2.2 (Operação Avançada & Automação)

- [ ] **`[Operação]` Recorrência Diária Automática (Cloud Scheduler):** Cron job diário às 06h para gerar automaticamente as tarefas de alimentação e medicação de todos os hóspedes com status `ativo` durante estadias de múltiplos dias.
- [ ] **`[Operação]` Mapa Visual de Boxes (Drag & Drop / Status por Canil):** Grade visual interativa mostrando cada box (*Livre, Ocupado, Em Higienização, Reservado*) com acesso rápido à ficha do pet alocado.
- [ ] **`[Tutor]` Histórico de Estadias & Recibos no Portal do Tutor:** Permitir que o tutor consulte estadias anteriores, baixe o recibo PDF e visualize o termo assinado diretamente no próprio portal.
- [ ] **`[Financeiro]` Serviços Extras / Adicionais na Estadia:** Lançamento de itens avulsos durante a hospedagem (*banho extra, táxi dog, tosa higiênica, ração avulsa*) somados automaticamente no fechamento do check-out.
- [ ] **`[Alertas]` Lembretes Automáticos de Vacina Vencendo:** Envio automático de notificação Push / link WhatsApp 15 dias antes do vencimento de V8/V10, Raiva ou Gripe de clientes recorrentes.

---

## 📱 Médio Prazo — v2.3 (Mobile, Offline-First & Escalabilidade)

- [ ] **`[PWA / Mobile]` Modo Offline-First com Fila de Sincronização:** Persistência local do Firestore (`persistentLocalCache`) para a equipe operar o checklist mesmo em áreas do canil com sinal fraco de Wi-Fi/4G.
- [ ] **`[Android]` Build & Assinatura do App Nativo (Capacitor):** Integração nativa de câmera, notificações push Android (FCM) e fluxo de publicação na Play Store / distribuição interna.
- [ ] **`[Performance]` Code-Splitting & Lazy Loading (Vite):** Separar chunks por módulo (Portal do Tutor, Painel Equipe, Financeiro/QR Code, IA) para reduzir o bundle inicial abaixo de 300 KB.
- [ ] **`[UX]` Galeria de Fotos da Estadia (Álbum do Pet):** Agrupamento automático das fotos do Diário por estadia com botão de download em pacote para o tutor.

---

## 🏗️ Longo Prazo — v3.0 (SaaS Multi-Canil, IA & DevOps)

- [ ] **`[DevOps]` Pipeline CI/CD no GitHub Actions:** Execução automática de `npm run build`, lint, testes das Firestore Rules (com Emulator em Java 21) e deploy automatizado a cada merge na `main`.
- [ ] **`[Arquitetura]` Suporte Multi-Tenant (SaaS):** Isolamento completo por organização (`tenants/{tenantId}`), permitindo que múltiplos hotéis/creches caninas utilizem a mesma infraestrutura com domínio e identidade próprios.
- [ ] **`[IA]` Resumo Diário Inteligente para o Tutor (Gemini):** Geração automática de um resumo amigável no fim do dia consolidando refeições, brincadeiras e comportamento do pet a partir dos registros do Diário.
- [ ] **`[Financeiro]` Integração com Gateway de Pagamento / Pix Dinâmico (Webhook):** Conciliação bancária automática com baixa instantânea do status `Pendente` → `Pago` via webhook seguro em Cloud Function.
- [ ] **`[Segurança]` Enforcement Completo do Firebase App Check & Logs Estruturados:** Ativação obrigatória de App Check em todos os serviços (Firestore, Storage, AI Logic e Functions) + monitoramento de métricas e alertas de anomalia.

---

> 💡 **Sugestões ou melhorias?** Este projeto está em evolução contínua — acompanhe os commits na branch `main` ou abra uma *Issue* descrevendo a ideia.
