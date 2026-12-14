import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/trpc",()=>({trpc:{}}));
import { TreasurySourceRecords } from "./TreasurySourceReview";
import type { TreasurySources } from "@shared/treasury";

const page={page:1,limit:20 as const,total:1,pages:1};
const data:TreasurySources={
  receipts:{...page,items:[{id:"r",origin:"POS",kind:"RECEIPT",method:"PIX",amountCents:500,currency:"BRL",occurredAt:"2026-12-14T12:00:00Z",chargeId:null,salesOrderId:"sale",relatedAdjustments:true,
    settlement:{id:"s",status:"VOIDED",grossCents:500,feeCents:20,netCents:480,settledAt:"2026-12-14T12:00:00Z"},
    credit:{id:"c",netCents:480,reference:"Extrato QA",createdAt:"2026-12-14T13:00:00Z",account:{id:"a",name:"Banco QA"},settlement:{id:"s",status:"VOIDED"},compensation:null}}]},
  expenses:{...page,items:[{id:"e",title:"Despesa QA",amountCents:550,currency:null,occurredAt:"2026-12-14T12:00:00Z",recurrence:"NONE",isActive:true,linkNeedsReview:true,
    link:{id:"l",currency:"BRL",amountCents:500,reference:"NF QA",payable:{id:"p",title:"Fornecedor QA"}}}]},
};
describe("V9 origens financeiras",()=>{
  it("distinguishes net bank credit, voided settlement and refund warning",()=>{
    const html=renderToStaticMarkup(<TreasurySourceRecords data={data} tab="receipts" timezone="America/Sao_Paulo"/>);
    expect(html).toContain("PDV");
    expect(html).toContain("4,80");
    expect(html).toContain("Liquidação anulada");
    expect(html).toContain("Conferir devolução");
    expect(html).toContain("Não presumir débito bancário");
    expect(html).not.toContain("<button");
  });
  it("does not infer currency or payment from an expense, and flags changed links",()=>{
    const html=renderToStaticMarkup(<TreasurySourceRecords data={data} tab="expenses"/>);
    expect(html).toContain("Moeda ou valor não informado");
    expect(html).toContain("Fornecedor QA");
    expect(html).toContain("A despesa mudou desde o vínculo");
    expect(html).toContain("não comprova pagamento");
  });
});
