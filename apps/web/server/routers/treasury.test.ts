import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient",()=>({nexoFetch:vi.fn()}));
import { nexoFetch } from "../_core/nexoClient";
import { treasuryRouter } from "./treasury";
import { treasuryOverviewSchema, treasuryTransferInput, treasuryReversalInput, treasurySourcesSchema } from "../../shared/treasury";

const fetch = vi.mocked(nexoFetch);
const context = (role:string)=>({user:{token:"local-audit-token",validated:true,role},req:{headers:{},cookies:{}},res:{}}) as any;
const page = {items:[],page:1,limit:20,total:0,pages:0};
const data = {accounts:page,payables:page,movements:page,writesEnabled:false};
beforeEach(()=>fetch.mockReset());

describe("Treasury V9 BFF",()=>{
  it.each(["ADMIN","MANAGER"])("authorizes %s and forwards only validated pages",async role=>{
    fetch.mockResolvedValue(data);
    await expect(treasuryRouter.createCaller(context(role)).overview({accountPage:1,payablePage:2,movementPage:3})).resolves.toEqual(data);
    expect(fetch.mock.calls[0][1]).toBe("/finance/treasury/overview?accountPage=1&payablePage=2&movementPage=3");
  });
  it.each(["STAFF","VIEWER","CONTRACTOR"])("rejects %s before reaching API",async role=>{
    await expect(treasuryRouter.createCaller(context(role)).overview({})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(fetch).not.toHaveBeenCalled();
  });
  it("reads source documents with scoped pagination and no write capability",async()=>{
    const sourceData={receipts:page,expenses:page};
    fetch.mockResolvedValue(sourceData);
    await expect(treasuryRouter.createCaller(context("ADMIN")).sources({receiptPage:2,expensePage:3})).resolves.toEqual(sourceData);
    expect(fetch.mock.calls[0][1]).toBe("/finance/treasury/sources?receiptPage=2&expensePage=3");
    fetch.mockClear();
    await expect(treasuryRouter.createCaller(context("STAFF")).sources({})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(treasuryRouter.createCaller(context("ADMIN")).sources({receiptPage:0})).rejects.toThrow();
    await expect(treasuryRouter.createCaller(context("ADMIN")).sources({orgId:"other"} as any)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(treasurySourcesSchema.safeParse({...sourceData,writesEnabled:true}).success).toBe(false);
  });
  it("validates cash flow periods and forwards scoped read filters",async()=>{
    const flow={currency:"BRL",timezone:"America/Sao_Paulo",today:"2026-12-14",start:"2026-11-15",horizon:"2027-01-13",accountId:null,accountCount:0,openingCents:0,balanceCents:null,incomingCents:0,outgoingCents:0,realized:[],accountOptions:[],accountOptionsLimited:false,currencies:["BRL"],projection:{overdueCents:0,dueCents:0,future:[],projectedBalanceCents:null,incomingAssumedCents:0}};
    fetch.mockResolvedValue(flow);
    await expect(treasuryRouter.createCaller(context("ADMIN")).cashFlow({currency:"BRL",historyDays:30,forecastDays:30})).resolves.toEqual(flow);
    expect(fetch.mock.calls[0][1]).toBe("/finance/treasury/cash-flow?historyDays=30&forecastDays=30&currency=BRL");
    fetch.mockClear();
    await expect(treasuryRouter.createCaller(context("ADMIN")).cashFlow({historyDays:31} as any)).rejects.toThrow();
    await expect(treasuryRouter.createCaller(context("ADMIN")).cashFlow({orgId:"foreign"} as any)).rejects.toThrow();
    await expect(treasuryRouter.createCaller(context("STAFF")).cashFlow({})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects invalid page or tenant injection",async()=>{
    const caller=treasuryRouter.createCaller(context("ADMIN"));
    await expect(caller.overview({accountPage:0})).rejects.toThrow();
    await expect(caller.overview({orgId:"other"} as any)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("validates compensation details without accepting a second amount or tenant override",()=>{
    const movementId="6c7d8e9f-0a1b-4c2d-8e3f-4a5b6c7d8e9f";
    const input={entryKey:"r",movementId,reason:"Correção de lançamento",reference:"QA"};
    expect(treasuryReversalInput.safeParse(input).success).toBe(true);
    for(const invalid of [{...input,reason:"curto"},{...input,amountCents:1},{...input,orgId:"other"},{...input,reference:" "}]) expect(treasuryReversalInput.safeParse(invalid).success).toBe(false);
    const movement={id:movementId,kind:"TRANSFER",currency:"BRL",amountCents:100,reference:"QA",createdAt:"2026-12-13T12:00:00Z",fromAccount:{id:"b1a0a8cf-4c7c-4e96-9b51-b2431a235919",name:"Banco"},toAccount:{id:"0d3a5972-4c83-4791-9a58-067f3d626900",name:"Caixa"},payable:null};
    const reversal={id:"f192101a-468e-42a0-b088-8d6a0ec4f823",reason:input.reason,reference:input.reference,createdAt:"2026-12-14T12:00:00Z"};
    const withMovement=(m:unknown)=>({...data,movements:{...page,items:[m],total:1,pages:1}});
    expect(treasuryOverviewSchema.safeParse(withMovement(movement)).success).toBe(true);
    expect(treasuryOverviewSchema.safeParse(withMovement({...movement,reversal})).success).toBe(true);
    expect(treasuryOverviewSchema.safeParse(withMovement({...movement,reversal:{...reversal,reason:""}})).success).toBe(false);
    expect(treasuryOverviewSchema.safeParse(withMovement({...movement,reversal:{...reversal,actorUserId:"internal"}})).success).toBe(false);
  });
  it("blocks all five valid write requests at the BFF before reaching the API",async()=>{
    const caller=treasuryRouter.createCaller(context("ADMIN"));
    const fromAccountId="b1a0a8cf-4c7c-4e96-9b51-b2431a235919";
    const toAccountId="0d3a5972-4c83-4791-9a58-067f3d626900";
    const debit={entryKey:"k",fromAccountId,currency:"BRL",amountCents:100,reference:"QA"};
    for(const call of [
      ()=>caller.createAccount({entryKey:"k",name:"Banco",currency:"BRL",openingBalanceCents:0}),
      ()=>caller.createPayables({entryKey:"k",title:"Fornecedor",currency:"BRL",totalCents:100,dueDates:["2027-01-15"]}),
      ()=>caller.transfer({...debit,toAccountId}),
      ()=>caller.payPayable({...debit,payableId:toAccountId}),
      ()=>caller.reverseMovement({entryKey:"k",movementId:toAccountId,reason:"Correção de lançamento",reference:"QA"}),
    ]) await expect(call()).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects an upstream write-enabled or malformed response instead of exposing controls",()=>{
    expect(treasuryOverviewSchema.safeParse({...data,writesEnabled:true}).success).toBe(false);
    expect(treasuryOverviewSchema.safeParse({...data,accounts:{...page,items:[{balanceCents:100,currency:"BRL"}]}}).success).toBe(false);
    expect(treasuryTransferInput.safeParse({entryKey:"k",currency:"BRL",amountCents:0}).success).toBe(false);
  });
});
