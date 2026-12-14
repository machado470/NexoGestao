import { financeReaderProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import { treasuryPages, treasuryOverviewSchema } from "../../shared/treasury";

// Write endpoints are deliberately not forwarded by the BFF until the API gate is opened
// in a reviewed release. They remain independently blocked by the API.
export const treasuryRouter = router({
  overview: financeReaderProcedure.input(treasuryPages).query(async ({ctx,input})=>{
    const query = new URLSearchParams({accountPage:String(input.accountPage),payablePage:String(input.payablePage),movementPage:String(input.movementPage)});
    return treasuryOverviewSchema.parse(unwrapNexoApiResponse(await nexoFetch(ctx,`/finance/treasury/overview?${query.toString()}`,{method:"GET"})));
  }),
});
