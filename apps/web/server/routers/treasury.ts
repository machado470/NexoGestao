import { TRPCError } from "@trpc/server";
import { financeReaderProcedure, rolesProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import { treasuryPages, treasuryOverviewSchema, treasuryCashFlowInput, treasuryCashFlowSchema, treasurySourcePages, treasurySourcesSchema, treasuryAccountInput, treasuryPayablesInput, treasuryTransferInput, treasuryPaymentInput, treasuryReversalInput, treasuryWriteResult, TREASURY_WRITE_RELEASE_ENABLED } from "../../shared/treasury";

const adminOnly = rolesProcedure([]);
function assertWriteRelease() {
  if (!TREASURY_WRITE_RELEASE_ENABLED) throw new TRPCError({code:"FORBIDDEN",message:"Tesouraria em conferência: novos lançamentos ainda não estão habilitados."});
}

export const treasuryRouter = router({
  overview: financeReaderProcedure.input(treasuryPages).query(async ({ctx,input})=>{
    const query = new URLSearchParams({accountPage:String(input.accountPage),payablePage:String(input.payablePage),movementPage:String(input.movementPage)});
    return treasuryOverviewSchema.parse(unwrapNexoApiResponse(await nexoFetch(ctx,`/finance/treasury/overview?${query.toString()}`,{method:"GET"})));
  }),
  cashFlow: financeReaderProcedure.input(treasuryCashFlowInput).query(async ({ctx,input})=>{
    const query = new URLSearchParams({historyDays:String(input.historyDays),forecastDays:String(input.forecastDays)});
    if(input.currency) query.set("currency",input.currency);
    if(input.accountId) query.set("accountId",input.accountId);
    return treasuryCashFlowSchema.parse(unwrapNexoApiResponse(await nexoFetch(ctx,`/finance/treasury/cash-flow?${query.toString()}`,{method:"GET"})));
  }),
  sources: financeReaderProcedure.input(treasurySourcePages).query(async ({ctx,input})=>{
    const query = new URLSearchParams({receiptPage:String(input.receiptPage),expensePage:String(input.expensePage)});
    return treasurySourcesSchema.parse(unwrapNexoApiResponse(await nexoFetch(ctx,`/finance/treasury/sources?${query.toString()}`,{method:"GET"})));
  }),
  createAccount: financeReaderProcedure.input(treasuryAccountInput).mutation(async ({ctx,input})=>{
    assertWriteRelease();
    return treasuryWriteResult.parse(unwrapNexoApiResponse(await nexoFetch(ctx,"/finance/treasury/accounts",{method:"POST",body:JSON.stringify(input)})));
  }),
  createPayables: financeReaderProcedure.input(treasuryPayablesInput).mutation(async ({ctx,input})=>{
    assertWriteRelease();
    return treasuryWriteResult.parse(unwrapNexoApiResponse(await nexoFetch(ctx,"/finance/treasury/payables",{method:"POST",body:JSON.stringify(input)})));
  }),
  transfer: financeReaderProcedure.input(treasuryTransferInput).mutation(async ({ctx,input})=>{
    assertWriteRelease();
    return treasuryWriteResult.parse(unwrapNexoApiResponse(await nexoFetch(ctx,"/finance/treasury/transfers",{method:"POST",body:JSON.stringify(input)})));
  }),
  payPayable: financeReaderProcedure.input(treasuryPaymentInput).mutation(async ({ctx,input})=>{
    assertWriteRelease();
    return treasuryWriteResult.parse(unwrapNexoApiResponse(await nexoFetch(ctx,"/finance/treasury/payable-payments",{method:"POST",body:JSON.stringify(input)})));
  }),
  reverseMovement: adminOnly.input(treasuryReversalInput).mutation(async ({ctx,input})=>{
    assertWriteRelease();
    return treasuryWriteResult.parse(unwrapNexoApiResponse(await nexoFetch(ctx,"/finance/treasury/reversals",{method:"POST",body:JSON.stringify(input)})));
  }),
});
