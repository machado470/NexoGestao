export type SettingsValues = {
  name: string;
  timezone: string;
  currency: "BRL" | "USD" | "EUR";
};
export type SettingsDraft = {
  /** Último valor conhecido no servidor. */
  baseline: SettingsValues | null;
  /** O que a pessoa tinha na tela ao começar a editar cada campo. Só muda num campo editado com reconhecimento explícito. */
  seen: SettingsValues | null;
  values: SettingsValues;
};
export const initialSettingsDraft: SettingsDraft = {
  baseline: null,
  seen: null,
  values: { name: "", timezone: "", currency: "BRL" },
};
type Action =
  | { type: "received" | "confirmed"; values: SettingsValues }
  | { type: "edit"; values: Partial<SettingsValues> }
  | { type: "discard" }
  | { type: "acknowledge" };

const FIELDS = ["name", "timezone", "currency"] as const;

function pick(choose: (field: keyof SettingsValues) => string): SettingsValues {
  return Object.fromEntries(FIELDS.map(field => [field, choose(field)])) as SettingsValues;
}

export function settingsDraftReducer(
  state: SettingsDraft,
  action: Action
): SettingsDraft {
  if (action.type === "edit") {
    const values = { ...state.values, ...action.values };
    const { baseline, seen } = state;
    if (!baseline || !seen) return { ...state, values };
    // Voltou ao valor atual: o campo deixou de estar em edição.
    return { ...state, values, seen: pick(field => (values[field] === baseline[field] ? baseline[field] : seen[field])) };
  }
  if (action.type === "discard")
    return state.baseline ? { ...state, seen: { ...state.baseline }, values: { ...state.baseline } } : state;
  // A pessoa viu o valor atual e decidiu substituir.
  if (action.type === "acknowledge")
    return state.baseline ? { ...state, seen: { ...state.baseline } } : state;
  const baseline = {
    name: action.values.name,
    timezone: action.values.timezone,
    currency: action.values.currency,
  };
  if (action.type === "confirmed" || !state.baseline)
    return { baseline, seen: { ...baseline }, values: { ...baseline } };
  const previous = state.baseline;
  const seen = state.seen ?? previous;
  // Adopt refreshed values only for fields the user has not changed.
  const values = pick(field => (state.values[field] === previous[field] ? baseline[field] : state.values[field]));
  return {
    baseline,
    values,
    // Consultar de novo (foco, atualização) não conta como ter visto o valor novo de um campo em edição.
    seen: pick(field => (values[field] === baseline[field] ? baseline[field] : seen[field])),
  };
}

/** Campos em edição que outra pessoa mudou depois que a edição começou. */
export function settingsConflicts(state: SettingsDraft): Array<{ field: keyof SettingsValues; current: string; typed: string }> {
  const { baseline, seen, values } = state;
  if (!baseline || !seen) return [];
  return FIELDS.filter(field => values[field] !== baseline[field] && seen[field] !== baseline[field]).map(field => ({
    field,
    current: baseline[field],
    typed: values[field],
  }));
}

export function hasSettingsChanges(state: SettingsDraft): boolean {
  return Boolean(
    state.baseline &&
    (Object.keys(state.values) as Array<keyof SettingsValues>).some(
      key => state.values[key] !== state.baseline![key]
    )
  );
}
