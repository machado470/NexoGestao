import { plainText } from "./search-destinations";

export type SettingsEntry = { key: string; label: string; hint: string; words: string; href?: string; anchor?: string };
export type SettingsGroup = { group: string; entries: SettingsEntry[] };

/** Tudo que se configura hoje, pelo assunto. Cada entrada leva a uma tela ou seção que já existe. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { group: "Empresa", entries: [
    { key: "company", label: "Dados e preferências", hint: "Nome, fuso horário e moeda", words: "nome organizacao fuso horario moeda real dolar", anchor: "settings-company" },
    { key: "appearance", label: "Aparência", hint: "Tema claro ou escuro neste aparelho", words: "tema claro escuro cores", anchor: "settings-appearance" },
  ] },
  { group: "Pessoas e acessos", entries: [
    { key: "access", label: "Equipe e acessos", hint: "Convites, papéis e bloqueio de acesso", words: "usuarios convite permissao papel membro", href: "/settings/access" },
    { key: "roles", label: "O que cada papel pode fazer", hint: "Guia de permissões por papel", words: "permissao papel administrador gestor operador leitura", href: "/governance?area=access" },
  ] },
  { group: "Plano e conexões", entries: [
    { key: "plan", label: "Assinatura e planos", hint: "Plano atual, módulos, uso e limites", words: "plano modulo limite assinatura uso", href: "/billing" },
    { key: "connections", label: "Conexões e integrações", hint: "Áreas do Nexo e provedores externos", words: "whatsapp stripe google email integracao conexao mapa", anchor: "nexo-connections" },
  ] },
  { group: "Controle", entries: [
    { key: "changes", label: "Histórico de alterações", hint: "Quem mudou estas configurações", words: "auditoria historico mudanca", href: "/audit?action=ORGANIZATION_SETTINGS_UPDATED" },
    { key: "audit", label: "Auditoria completa", hint: "Registros administrativos da empresa", words: "auditoria registros exportar csv", href: "/audit" },
    { key: "retention", label: "Central de armazenamento", hint: "Espaço usado, retenção, arquivos e manutenção", words: "armazenamento espaco arquivo backup copia retencao dados lgpd exclusao anonimizacao volume", href: "/settings/retention" },
    { key: "cockpit", label: "Cockpit operacional", hint: "Falhas, filas e webhooks", words: "webhook fila saude tecnica", href: "/cockpit/operations" },
  ] },
];

export function filterSettings(groups: readonly SettingsGroup[], term: string): SettingsGroup[] {
  const parts = plainText(term).split(/\s+/).filter(Boolean);
  if (!parts.length) return groups.map(group => ({ ...group, entries: [...group.entries] }));
  return groups
    .map(group => ({ ...group, entries: group.entries.filter(entry => { const text = plainText(`${group.group} ${entry.label} ${entry.hint} ${entry.words}`); return parts.every(part => text.includes(part)); }) }))
    .filter(group => group.entries.length > 0);
}

/** Fusos oferecidos na busca do campo; o texto livre continua valendo e a validação é a mesma. */
export function timezoneSuggestions(): string[] {
  // A lib do TypeScript do projeto é anterior a supportedValuesOf; navegadores antigos também não têm.
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] };
  const list = intl.supportedValuesOf?.("timeZone") ?? [];
  const brazil = ["America/Sao_Paulo", "America/Manaus", "America/Cuiaba", "America/Fortaleza", "America/Belem", "America/Recife", "America/Bahia", "America/Campo_Grande", "America/Porto_Velho", "America/Boa_Vista", "America/Rio_Branco", "America/Noronha"];
  return [...brazil, ...list.filter(zone => !brazil.includes(zone))];
}
