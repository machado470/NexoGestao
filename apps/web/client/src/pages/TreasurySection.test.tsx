import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/trpc",()=>({trpc:{}}));
import { TreasuryRecords, TreasurySection } from "./TreasurySection";
import { TreasuryOperations, treasuryAmountCents, treasuryOperationsAllowed } from "./TreasuryOperations";
import type { TreasuryOverview } from "@shared/treasury";

const empty = {items:[],page:1,limit:20 as const,total:0,pages:0};
const data: TreasuryOverview = {
  writesEnabled:false,
  accounts:{...empty,total:2,pages:1,items:[
    {id:"a",name:"Banco QA",currency:"BRL",openingBalanceCents:1000,balanceCents:700,createdAt:"2026-12-13T12:00:00Z"},
    {id:"b",name:"Conta USD",currency:"USD",openingBalanceCents:200,balanceCents:200,createdAt:"2026-12-13T12:00:00Z"},
  ]},
  payables:{...empty,total:1,pages:1,items:[{id:"p",title:"Fornecedor QA",currency:"BRL",amountCents:500,balanceCents:200,dueDate:"2027-01-15",installmentNumber:1,installmentCount:2}]},
  movements:empty,
};

describe("Tesouraria V9 — consulta",()=>{
  it("does not mount the query before explicit expansion",()=>{
    const html=renderToStaticMarkup(<TreasurySection/>);
    expect(html).toContain("Tesouraria");
    expect(html).toContain("Somente leitura");
    expect(html).not.toContain("Banco QA");
  });
  it("keeps balances in their own currency and states the declared opening value",()=>{
    const html=renderToStaticMarkup(<TreasuryRecords data={data} section="accounts"/>);
    expect(html).toContain("BRL");
    expect(html).toContain("USD");
    expect(html).toContain("7,00");
    expect(html).toContain("2,00");
    expect(html).toContain("Saldo inicial declarado");
  });
  it("preserves the civil due date and partial payable balance",()=>{
    const html=renderToStaticMarkup(<TreasuryRecords data={data} section="payables" timezone="America/Sao_Paulo"/>);
    expect(html).toContain("15/01/2027");
    expect(html).toContain("Parcial");
    expect(html).toContain("2,00");
    expect(html).toContain("3,00");
  });
  it("preserves the original transfer and shows the compensation without a write action",()=>{
    const original = {id:"m",kind:"TRANSFER" as const,currency:"BRL",amountCents:300,reference:"Original QA",createdAt:"2026-12-13T12:00:00Z",fromAccount:{id:"a",name:"Banco"},toAccount:{id:"b",name:"Caixa"},payable:null,reversal:{id:"r",reason:"Correção de lançamento",reference:"Comprovante QA",createdAt:"2026-12-14T12:00:00Z"}};
    const html=renderToStaticMarkup(<TreasuryRecords data={{...data,movements:{...empty,items:[original],total:1,pages:1}}} section="movements" timezone="America/Sao_Paulo"/>);
    expect(html).toContain("Transferência interna");
    expect(html).toContain("Original QA");
    expect(html).toContain("Estornado integralmente");
    expect(html).toContain("Comprovante QA");
    expect(html).toContain("3,00");
    expect(html).not.toContain("<button");
  });
  it("does not expose forms even if the upstream advertises write access prematurely",()=>{
    for(const writesEnabled of [false,true]){
      const candidate={...data,writesEnabled};
      expect(treasuryOperationsAllowed(candidate)).toBe(false);
      expect(renderToStaticMarkup(<TreasuryOperations data={candidate} role="ADMIN" onSaved={()=>{}}/>)).toBe("");
    }
  });
  it("converts decimal input to exact integer cents and rejects ambiguous values",()=>{
    for(const [input,expected] of [["0",0],["1,01",101],["0.29",29],["21474836,47",2147483647]] as const) expect(treasuryAmountCents(input)).toBe(expected);
    for(const input of ["","1.234,56","1.001","1e2","-1","21474836,48"]) expect(()=>treasuryAmountCents(input)).toThrow();
  });
  it("distinguishes an empty page from an empty treasury",()=>{
    const html=renderToStaticMarkup(<TreasuryRecords data={{...data,accounts:{...empty,page:2,total:2,pages:1}}} section="accounts"/>);
    expect(html).toContain("Nenhum registro nesta página");
  });
});
