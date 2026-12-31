/**
 * Comercial · Lote A: cancelar itens, reembolso manual e identificar o cliente depois gravam dados que versões anteriores
 * não entendem. Desligado por padrão; ligar só depois que todas as instâncias estiverem nesta versão (Plano Mestre, 27).
 * Leitura, suspensão e ajuste da cobrança, encerramento de links e registro de pagamento tardio não dependem desta chave.
 */
export const closingWritesEnabled = () => process.env.COMMERCIAL_CLOSING_WRITES_ENABLED === 'true'
export const CLOSING_WRITES_OFF = 'Esta ação ainda não está liberada neste ambiente. Nada foi registrado.'
