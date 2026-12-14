import { z } from "zod";

// Independently closed at the web boundary; must be reviewed together with the API gate.
export const TREASURY_WRITE_RELEASE_ENABLED: boolean = false;
export const treasuryWriteResult = z.object({ids:z.array(z.string().uuid()).min(1).max(60)}).strict();

const currency = z.string().regex(/^[A-Z]{3}$/);
const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positiveCents = z.number().int().positive().max(2147483647);
const openingCents = z.number().int().nonnegative().max(2147483647);
const key = z.string().trim().min(1).max(120);
const label = z.string().trim().min(1).max(200);
const id = z.string().uuid();
const civil = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timestamp = z.string().datetime({offset:true});
const paging = z.number().int().min(1).max(100000).default(1);
export const treasuryPages = z.object({accountPage:paging,payablePage:paging,movementPage:paging}).strict();
export const treasuryAccountInput = z.object({entryKey:key,name:label,currency,openingBalanceCents:openingCents}).strict();
export const treasuryPayablesInput = z.object({entryKey:key,title:label,currency,totalCents:positiveCents,dueDates:z.array(civil).min(1).max(60)}).strict();
export const treasuryTransferInput = z.object({entryKey:key,fromAccountId:id,toAccountId:id,currency,amountCents:positiveCents,reference:label}).strict();
export const treasuryPaymentInput = z.object({entryKey:key,fromAccountId:id,payableId:id,currency,amountCents:positiveCents,reference:label}).strict();

export const treasuryReversalInput = z.object({entryKey:key,movementId:id,reason:z.string().trim().min(10).max(200),reference:label}).strict();

const accountRef = z.object({id,name:z.string()}).strict();
const payableRef = z.object({id,title:z.string(),installmentNumber:z.number().int().positive(),installmentCount:z.number().int().positive()}).strict();
const account = accountRef.extend({currency,openingBalanceCents:cents,balanceCents:cents,createdAt:timestamp}).strict();
const payable = payableRef.extend({currency,amountCents:positiveCents,balanceCents:cents,dueDate:civil}).strict().refine(p=>p.balanceCents<=p.amountCents&&p.installmentNumber<=p.installmentCount);
const movement = z.object({
  id,kind:z.enum(["TRANSFER","PAYABLE_PAYMENT"]),currency,amountCents:positiveCents,reference:z.string(),createdAt:timestamp,
  fromAccount:accountRef,toAccount:accountRef.nullable(),payable:payableRef.nullable(),
  reversal:z.object({id,reason:z.string().min(10).max(200),reference:z.string().min(1).max(200),createdAt:timestamp}).strict().optional(),
}).strict().refine(m=>m.kind==="TRANSFER"?m.toAccount!==null&&m.toAccount.id!==m.fromAccount.id&&m.payable===null:m.payable!==null&&m.toAccount===null);
const page = <T extends z.ZodTypeAny>(item:T) => z.object({
  items:z.array(item).max(20),page:z.number().int().positive(),limit:z.literal(20),total:z.number().int().nonnegative(),pages:z.number().int().nonnegative(),
}).strict();
export const treasuryOverviewSchema = z.object({accounts:page(account),payables:page(payable),movements:page(movement),writesEnabled:z.boolean().refine(v=>!v||TREASURY_WRITE_RELEASE_ENABLED,"Escrita ainda não habilitada nesta versão.")}).strict();
export type TreasuryOverview = z.infer<typeof treasuryOverviewSchema>;


export const treasurySourcePages = z.object({receiptPage:paging,expensePage:paging}).strict();
const settlementStatus = z.enum(["ACTIVE","VOIDED"]);
const sourceSettlement = z.object({id,status:settlementStatus,grossCents:cents,feeCents:cents,netCents:cents,settledAt:timestamp}).strict();
const sourceCredit = z.object({
  id,netCents:positiveCents,reference:label,createdAt:timestamp,account:accountRef,
  settlement:z.object({id,status:settlementStatus}).strict(),
  compensation:z.object({id,reason:z.string().min(10).max(200),reference:label,createdAt:timestamp}).strict().nullable(),
}).strict();
const sourceReceipt = z.object({
  id,origin:z.enum(["CHARGES","POS"]),kind:z.enum(["RECEIPT","REFUND","REFUND_REVERSAL"]),method:z.string(),
  amountCents:cents,currency:z.string(),occurredAt:timestamp,chargeId:z.string().nullable(),salesOrderId:z.string().nullable(),
  relatedAdjustments:z.boolean(),settlement:sourceSettlement.nullable(),credit:sourceCredit.nullable(),
}).strict();
const sourceExpense = z.object({
  id,title:z.string(),amountCents:cents,currency:z.string().nullable(),occurredAt:timestamp,recurrence:z.string(),isActive:z.boolean(),
  link:z.object({id,currency,amountCents:positiveCents,reference:label,payable:z.object({id,title:z.string()}).strict()}).strict().nullable(),
  linkNeedsReview:z.boolean(),
}).strict();
export const treasurySourcesSchema = z.object({receipts:page(sourceReceipt),expenses:page(sourceExpense)}).strict();
export type TreasurySources = z.infer<typeof treasurySourcesSchema>;
