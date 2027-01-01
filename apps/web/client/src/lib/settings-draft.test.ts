import { describe, expect, it } from "vitest";
import {
  hasSettingsChanges,
  initialSettingsDraft,
  settingsConflicts,
  settingsDraftReducer as reduce,
  type SettingsValues,
} from "./settings-draft";
const original: SettingsValues = {
  name: "Oficina",
  timezone: "UTC",
  currency: "BRL",
};
const loaded = () =>
  reduce(initialSettingsDraft, { type: "received", values: original });
describe("settings draft across query refreshes", () => {
  it("loads persisted values without marking them dirty", () => {
    expect(loaded().values).toEqual(original);
    expect(hasSettingsChanges(loaded())).toBe(false);
  });
  it("preserves local changes while adopting refreshed untouched fields", () => {
    const editing = reduce(loaded(), {
      type: "edit",
      values: { name: "Nome em edição" },
    });
    const refreshed = reduce(editing, {
      type: "received",
      values: {
        name: "Alterado remotamente",
        timezone: "Europe/Lisbon",
        currency: "EUR",
      },
    });
    expect(refreshed.values).toEqual({
      name: "Nome em edição",
      timezone: "Europe/Lisbon",
      currency: "EUR",
    });
    expect(hasSettingsChanges(refreshed)).toBe(true);
  });
  it("preserves every edited field across repeated refreshes", () => {
    let state = reduce(loaded(), {
      type: "edit",
      values: {
        name: "Rascunho",
        timezone: "America/Sao_Paulo",
        currency: "USD",
      },
    });
    for (const name of ["Remoto A", "Remoto B"])
      state = reduce(state, {
        type: "received",
        values: { ...original, name },
      });
    expect(state.values).toEqual({
      name: "Rascunho",
      timezone: "America/Sao_Paulo",
      currency: "USD",
    });
  });
  it("discards into the latest server values rather than the initial snapshot", () => {
    let state = reduce(loaded(), {
      type: "edit",
      values: { name: "Rascunho" },
    });
    const latest = { ...original, name: "Remoto" };
    state = reduce(state, { type: "received", values: latest });
    state = reduce(state, { type: "discard" });
    expect(state.values).toEqual(latest);
    expect(hasSettingsChanges(state)).toBe(false);
  });
  it("recognizes the mutation response as saved without requiring another read", () => {
    const state = reduce(loaded(), {
      type: "edit",
      values: { name: "  Oficina nova  " },
    });
    const confirmed = { ...original, name: "Oficina nova" };
    const saved = reduce(state, { type: "confirmed", values: confirmed });
    expect(saved.values).toEqual(confirmed);
    expect(hasSettingsChanges(saved)).toBe(false);
  });
  it("becomes clean if another administrator saved the same values", () => {
    const state = reduce(loaded(), {
      type: "edit",
      values: { name: "Novo nome" },
    });
    expect(
      hasSettingsChanges(
        reduce(state, {
          type: "received",
          values: { ...original, name: "Novo nome" },
        })
      )
    ).toBe(false);
  });
  it("a refresh while editing keeps what the person had seen and reports the conflict", () => {
    let state = reduce(loaded(), { type: "edit", values: { name: "Meu nome" } });
    state = reduce(state, { type: "received", values: { ...original, name: "Nome da outra pessoa", currency: "EUR" } });
    // É isto que vai em `expected`: a API precisa recusar enquanto ninguém reconheceu a mudança.
    expect(state.seen).toEqual({ name: "Oficina", timezone: "UTC", currency: "EUR" });
    expect(settingsConflicts(state)).toEqual([{ field: "name", current: "Nome da outra pessoa", typed: "Meu nome" }]);
    state = reduce(state, { type: "received", values: { ...original, name: "Terceiro nome", currency: "EUR" } });
    expect(state.seen?.name).toBe("Oficina");
    const accepted = reduce(state, { type: "acknowledge" });
    expect(accepted.seen?.name).toBe("Terceiro nome");
    expect(accepted.values.name).toBe("Meu nome");
    expect(settingsConflicts(accepted)).toEqual([]);
    // Nova mudança depois do reconhecimento volta a ser conflito.
    expect(settingsConflicts(reduce(accepted, { type: "received", values: { ...original, name: "Quarto nome" } }))).toHaveLength(1);
  });
  it("does not report a conflict for a field the person is not editing or that ended up equal", () => {
    const editing = reduce(loaded(), { type: "edit", values: { name: "Meu nome" } });
    expect(settingsConflicts(reduce(editing, { type: "received", values: { ...original, timezone: "Europe/Lisbon" } }))).toEqual([]);
    expect(settingsConflicts(reduce(editing, { type: "received", values: { ...original, name: "Meu nome" } }))).toEqual([]);
    expect(settingsConflicts(reduce(editing, { type: "discard" }))).toEqual([]);
  });
  it("updates a reverted field on the next refresh", () => {
    let state = reduce(loaded(), {
      type: "edit",
      values: { name: "Rascunho" },
    });
    state = reduce(state, { type: "edit", values: { name: original.name } });
    expect(
      reduce(state, {
        type: "received",
        values: { ...original, name: "Remoto" },
      }).values.name
    ).toBe("Remoto");
  });
});
