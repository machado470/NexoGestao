# Webhooks: recuperar uma entrega parada

Vale para entregas em `PENDING` há mais de 10 minutos ou em `FAILED`. Só administrador com e-mail comprovado reenvia.

## O que cada estado diz

| Estado | Significado |
|---|---|
| `SUCCESS` | O destino confirmou. Nunca é reenviada. |
| `FAILED` | As tentativas acabaram sem confirmação, ou o endereço estava desligado. |
| `PENDING` recente | Na fila ou em envio. Aguarde. |
| `PENDING` há mais de 10 minutos | **Resultado desconhecido.** O destino pode já ter recebido. |

Cada entrega é tentada algumas vezes e pode chegar **mais de uma vez**: se o destino recebeu e a resposta se perdeu, a próxima tentativa repete. Também pode **não chegar**: se o destino continua indisponível, as tentativas acabam e o reenvio depende de uma pessoa.

## Passo a passo

1. Com a sessão do administrador da empresa, consulte `GET /v1/webhooks/deliveries?status=PENDING` (ou `FAILED`). A lista traz só entregas da própria empresa, até 200.
2. Olhe `lastAttemptAt`; se estiver vazio, `createdAt`. Menos de 10 minutos: não faça nada.
3. Pergunte ao responsável pelo destino se já chegou uma chamada com o cabeçalho `x-nexo-delivery-id` igual ao `id` da entrega. Se chegou e foi processada, não reenvie.
4. Confirme que o endereço está ativo e correto. O reenvio usa o endereço gravado no momento do envio.
5. Reenvie com `POST /v1/webhooks/deliveries/{id}/replay`.
6. Consulte de novo. Só `SUCCESS` significa entregue. A Auditoria registra o pedido (`WEBHOOK_REPLAY_REQUESTED`), não a entrega.

`409` quer dizer que já há envio em andamento ou que o endereço está desligado.

`503` quer dizer que a fila está indisponível. Isso pode acontecer antes de o pedido ser aceito ou logo depois de ele ser registrado; no segundo caso a Auditoria mostra o pedido e a entrega volta para `FAILED`. Qualquer outro erro ou queda de conexão deixa o resultado incerto. Nos dois casos, consulte o estado da entrega e a Auditoria antes de pedir de novo.

## Para quem recebe

`x-nexo-delivery-id` é igual em todas as tentativas e reenvios da mesma entrega. Guarde os já processados e descarte repetidos. O corpo e a assinatura (`x-nexo-signature`) não mudaram.

## Desligar ou alterar um endereço

Vale para todo envio que ainda não começou. Uma chamada já em andamento termina, e o resultado dela é gravado.
