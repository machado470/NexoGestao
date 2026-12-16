import { describe, expect, it } from "vitest";
import { buildOrderTrail, checklistProgress } from "./service-order-trail";

const states = (status: string, charge: Parameters<typeof buildOrderTrail>[0]["charge"] = null) =>
  buildOrderTrail({ status, charge })?.map(step => step.state);

describe("trilha da O.S.", () => {
  it("segue somente o estado oficial", () => {
    expect(states("OPEN")).toEqual(["current", "todo", "todo"]);
    expect(states("IN_PROGRESS")).toEqual(["done", "current", "todo"]);
    expect(states("DONE")).toEqual(["done", "done", "done"]);
  });
  it("não desenha etapas para cancelada ou estado desconhecido", () => {
    expect(buildOrderTrail({ status: "CANCELED", charge: "pending" })).toBeNull();
    expect(buildOrderTrail({ status: "", charge: null })).toBeNull();
  });
  it("mostra a cobrança só quando ela é conhecida", () => {
    expect(states("DONE", "paid")?.[3]).toBe("done");
    expect(states("DONE", "overdue")?.[3]).toBe("alert");
    expect(states("DONE", "none")?.[3]).toBe("current");
    expect(states("DONE", null)).toHaveLength(3);
  });
});

describe("progresso do checklist", () => {
  it("não calcula progresso de lista vazia ou não carregada", () => {
    expect(checklistProgress(undefined)).toBeNull();
    expect(checklistProgress([])).toBeNull();
    expect(checklistProgress([{ completed: true }, { completed: false }])).toEqual({ done: 1, total: 2 });
  });
});
