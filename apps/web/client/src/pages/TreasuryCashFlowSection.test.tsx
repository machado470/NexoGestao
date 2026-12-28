import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/trpc",()=>({trpc:{}}));
import { CashFlowRecords, projectedReceivables } from "./TreasuryCashFlowSection";
import { isMenuItemActive } from "@/lib/navigation-areas";
import type { TreasuryCashFlow } from "@shared/treasury";

const data:TreasuryCashFlow={currency:"BRL",timezone:"America/Sao_Paulo",today:"2026-12-14",start:"2026-11-15",horizon:"2027-01-13",accountId:null,accountCount:1,openingCents:1000,balanceCents:850,incomingCents:100,outgoingCents:250,realized:[],accountOptions:[],accountOptionsLimited:false,currencies:["BRL"],projection:{overdueCents:0,dueCents:250,future:[{day:"2026-12-20",amountCents:250}],projectedBalanceCents:600,incomingAssumedCents:0}};
const charge={id:"a",status:"PENDING",currency:"BRL",balanceCents:200,dueDate:"2026-12-20T12:00:00Z"};
describe("V9 cash flow and navigation",()=>{
  it("estimates only complete valid open receivables in the currency and horizon",()=>{
    const calc=(rows:Parameters<typeof projectedReceivables>[0])=>projectedReceivables(rows,"BRL","America/Sao_Paulo","2027-01-13");
    expect(calc(undefined)).toBeNull();
    expect(calc([])).toBe(0);
    expect(calc([charge,{...charge,id:"b",currency:"USD"},{...charge,id:"c",status:"PAID"},{...charge,id:"d",dueDate:"2027-02-20T12:00:00Z"}])).toBe(200);
    expect(calc([charge,charge])).toBeNull();
    expect(calc([{...charge,balanceCents:null}])).toBeNull();
    expect(calc([{...charge,currency:undefined}])).toBeNull();
  });
  it("renders separate registered balances and gross collection scenarios",()=>{
    const html=renderToStaticMarkup(<CashFlowRecords data={data} receivables={[charge]}/>);
    expect(html).toContain("6,00");
    expect(html).toContain("8,00");
    expect(html).toContain("Sem garantia");
    expect(html).toContain("Transferências internas excluídas");
    expect(renderToStaticMarkup(<CashFlowRecords data={data}/>)).toContain("Recebíveis não estimados");
  });
  it("keeps empty treasury balance unknown rather than an invented zero",()=>{
    const html=renderToStaticMarkup(<CashFlowRecords data={{...data,accountCount:0,balanceCents:null,projection:{...data.projection!,projectedBalanceCents:null}}}/>);
    expect(html).toContain("isso não significa saldo zero no banco");
  });
  it("recognizes all three finance workspaces without matching unrelated prefixes",()=>{
    for(const path of ["/finances","/financial-health","/financial-ledger?month=2026-12"])expect(isMenuItemActive(path,{id:"finances",route:"/finances"})).toBe(true);
    for(const path of ["/expenses","/finances-other","/financial-ledgers"])expect(isMenuItemActive(path,{id:"finances",route:"/finances"})).toBe(false);
  });
});
