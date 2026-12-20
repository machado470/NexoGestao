# Nexo Modular — dependência comercial do WhatsApp no ciclo da cobrança (FI-1, decisão 5.2)

> **Situação:** planejamento. **Nenhuma restrição está ativa.** `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`.
> Decisão do proprietário (08/12/2026): o lembrete fica no ciclo da cobrança (Gestão de serviços), e a dependência comercial do módulo WhatsApp fica documentada. **Quando as restrições forem ativadas (MOD-03b), o envio passa a exigir também o direito ao WhatsApp.**

## 1. O que já está no código (PR da FI-1, sem efeito)

Em `apps/api/src/common/commercial/commercial-entitlements.ts`:
- `COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS` declara `POST /finance/charges/:chargeId/remind` → `requires: ['whatsapp']`;
- `commercialExtraRequirements(route)` devolve os módulos exigidos **além** da área da rota. Nada a usa fora dos testes.

Os testes garantem que:
- a rota declarada existe no inventário real e exige sessão;
- `whatsapp` é um módulo do catálogo;
- o interruptor de aplicação continua desligado.

## 2. Onde o WhatsApp é acionado no ciclo da cobrança

A busca no código encontrou **seis pontos de envio**. Só um deles é uma rota HTTP explícita de "enviar":

| Ponto | Origem | Tipo |
|---|---|---|
| `POST /finance/charges/:chargeId/remind` → `remindChargeInOrg` → `sendPaymentReminderWhatsApp` | Ação do usuário | **Explícito** |
| `OperationalActionsService` (`SEND_PAYMENT_REMINDER`) → `remindChargeInOrg` | Ação operacional assistida | Explícito, sem rota própria de cobrança |
| `GovernanceActionService` (`charge.send_whatsapp`) → `remindChargeInOrg` | Ação de governança (`POST /governance/actions/execute`) | Explícito, sem rota própria de cobrança |
| `automateOverdueLifecycle` → `sendPaymentReminderWhatsApp` | Automação de vencidos (Financeiro) | Implícito |
| `ExecutionRunner` → `sendChargeWhatsApp` / `sendPaymentReminderWhatsApp` | Motor de execução | Implícito |
| Criação de cobrança → `sendChargeWhatsApp`; recebimento → `sendPaymentConfirmationWhatsApp` | Efeito colateral do ciclo | Implícito |

**Consequência para o MOD-03b:** uma guarda HTTP no `remind` **não basta**. O mesmo envio parte de ações internas e automações.

## 3. Regra a aplicar no MOD-03b (planejada)

1. **Envio explícito** (`remind`, ação operacional e ação de governança): exige o módulo da área **e** `whatsapp`. Sem o WhatsApp, a resposta é a mesma recusa comercial padronizada do MOD-03b (por exemplo, `402`/`403` com `module: 'whatsapp'`). Nada é enfileirado.
2. **Envio implícito** (criação, confirmação de recebimento, automações): **nunca bloqueia o ciclo.** Sem o WhatsApp:
   - a cobrança é criada e o recebimento é registrado normalmente;
   - o envio é **pulado** e registrado com `{ status: 'skipped', reason: 'module_not_entitled' }`, no mesmo formato dos pulos que já existem (`missing_phone`, `charge_closed`).
3. **Ponto único de verificação:** a checagem fica no envio, em `WhatsAppService.enqueueMessage` ou num invólucro em `FinanceService`, consultando o direito efetivo da organização (`CommercialEntitlementsService`). Assim os seis pontos ficam cobertos, sem uma segunda regra por chamador. `COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS` continua sendo a fonte da exigência para a guarda HTTP e para a tela.
4. **Tela (MOD-06b):** o botão "Lembrar cliente" fica visível, mas **desabilitado, com explicação**, para quem não tem WhatsApp. Ele nunca some sem aviso.
5. **Rotas sem sessão** (callbacks do WhatsApp) continuam fora de qualquer guarda (A7).

## 4. Testes previstos para a ativação (MOD-03b, fora desta PR)

- Com a aplicação ligada, num ambiente de teste, uma organização com Gestão de serviços e **sem** WhatsApp:
  - o `remind` é recusado e nada é enfileirado;
  - criar a cobrança e registrar o recebimento funcionam, e a mensagem implícita é pulada com `module_not_entitled`.
- **Com** WhatsApp, o comportamento é o de hoje.
- Ação operacional e ação de governança seguem a regra 1.
- Com a aplicação desligada (estado atual), o comportamento é idêntico ao de hoje. É um teste de regressão.

## 5. O que não muda agora

Nenhuma rota, papel, guarda, resposta, fila ou envio. A ativação depende das três condições do MOD-03b:
- relatório de impacto validado;
- D4/D5 aprovadas;
- autorização explícita para aplicar.
