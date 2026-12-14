import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient",()=>({nexoFetch:vi.fn()}));
import { nexoFetch } from "../_core/nexoClient";
import { treasuryRouter } from "./treasury";
import { treasuryOverviewSchema, treasuryTransferInput } from "../../shared/treasury";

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
  it("rejects invalid page or tenant injection",async()=>{
    const caller=treasuryRouter.createCaller(context("ADMIN"));
    await expect(caller.overview({accountPage:0})).rejects.toThrow();
    await expect(caller.overview({orgId:"other"} as any)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects an upstream write-enabled or malformed response instead of exposing controls",()=>{
    expect(treasuryOverviewSchema.safeParse({...data,writesEnabled:true}).success).toBe(false);
    expect(treasuryOverviewSchema.safeParse({...data,accounts:{...page,items:[{balanceCents:100,currency:"BRL"}]}}).success).toBe(false);
    expect(treasuryTransferInput.safeParse({entryKey:"k",currency:"BRL",amountCents:0}).success).toBe(false);
  });
});
