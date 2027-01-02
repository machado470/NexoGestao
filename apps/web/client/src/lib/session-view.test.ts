import { TRPCClientError } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_CHANGED_MESSAGE } from "@shared/session-view";
import { dropPreviousPerson, holdSessionView, onSessionChanged, pinSessionView, sessionViewHeaders, sessionViewLink } from "./session-view";

const open = (path = "customers.list", type = "query") => {
  let server: any; const op: any = { path, type, context: {} }, got = vi.fn(), failed = vi.fn(), done = vi.fn();
  (sessionViewLink as any)()({ op, next: (sent: any) => { op.sent = sent; return observable<any, any>(observer => { server = observer; }); } }).subscribe({ next: got, error: failed, complete: done });
  return { op: op.sent, got, failed, done, answer: (v: unknown) => { server.next(v); server.complete(); }, fail: (e: unknown) => server.error(e) };
};
const changed = () => TRPCClientError.from({ error: { message: SESSION_CHANGED_MESSAGE, code: -32012, data: { code: "PRECONDITION_FAILED", httpStatus: 412 } } } as any);

describe("sessão em que a aba nasceu", () => {
  beforeEach(() => pinSessionView(undefined));
  it("antes da primeira confirmação sai como pendente, nunca sem marca; depois envia a sessão do momento em que o pedido nasceu", () => {
    expect(sessionViewHeaders([open().op])).toEqual({ "x-session-view": "pending" }); pinSessionView("ana"); const write = open("appointments.create", "mutation"); pinSessionView("bia");
    expect(sessionViewHeaders([write.op])).toEqual({ "x-session-view": "ana" });
  });
  it("lote com pedidos de sessões diferentes é recusado inteiro", () => { pinSessionView("ana"); const a = open(); pinSessionView("bia"); expect(sessionViewHeaders([a.op, open().op])).toEqual({ "x-session-view": "pending" }); });
  it("em dúvida, tudo sai marcado para recusa", () => { pinSessionView("ana"); holdSessionView(); expect(sessionViewHeaders([open().op])).toEqual({ "x-session-view": "pending" }); });
  it("resposta, sucesso ou erro da pessoa anterior nunca chega à tela da nova", () => {
    pinSessionView("ana"); const read = open(), write = open("appointments.create", "mutation"), broken = open(); dropPreviousPerson();
    read.answer(1); write.answer(1); broken.fail(changed()); for (const item of [read, write, broken]) { expect(item.got).not.toHaveBeenCalled(); expect(item.failed).not.toHaveBeenCalled(); expect(item.done).not.toHaveBeenCalled(); }
  });
  it("quem descobre a sessão atual não é descartado", () => { const me = open("session.me"); dropPreviousPerson(); me.answer(1); expect(me.got).toHaveBeenCalled(); });
  it("recusa do servidor avisa uma conferência e ainda chega a quem pediu", () => {
    const listener = vi.fn(), stop = onSessionChanged(listener); pinSessionView("ana"); const item = open(); item.fail(changed()); expect(listener).toHaveBeenCalledTimes(1); expect(item.failed).toHaveBeenCalled(); stop();
  });
});
