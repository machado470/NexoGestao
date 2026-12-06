import { Type } from "class-transformer";
import { SheetItemDto } from "./product-catalog";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateNested,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  IsDateString,
  IsUUID,
} from "class-validator";
export class ProductDto {
  @IsOptional() @IsIn(["SIMPLE", "PARENT", "VARIANT", "RAW_MATERIAL"])
  kind?: "SIMPLE" | "PARENT" | "VARIANT" | "RAW_MATERIAL";
  @IsOptional() @IsIn(["KG", "L", "M"])
  rawMaterialUnit?: "KG" | "L" | "M";
  @IsOptional() @IsString() @Matches(/^[a-z0-9][a-z0-9._-]{0,63}$/i)
  parentSku?: string;
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsString() @Matches(/^[a-z0-9][a-z0-9._-]{0,63}$/i) sku!: string;
  @IsString() @MinLength(2) @MaxLength(180) name!: string;
  @IsOptional() @IsString() @MaxLength(64) barcode?: string;
  @IsOptional() @IsString() @MaxLength(100) variant?: string;
  @IsInt() @Min(0) @Max(1000000000) minQuantity!: number;
  @IsInt() @Min(0) @Max(2147483647) costCents!: number;
  @IsInt() @Min(0) @Max(2147483647) saleCents!: number;
  /** ECOM-01: optional active category of the same organization. */
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() brandId?: string;
  /** ECOM-02: plain-text content and technical sheet (validated by the service). */
  @IsOptional() @IsUrl({ protocols: ["https"], require_protocol: true, disallow_auth: true }) @MaxLength(2048) imageUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(6000) shortDescription?: string;
  @IsOptional() @IsString() @MaxLength(6000) description?: string;
  @IsOptional() @IsString() @MaxLength(6000) additionalInfo?: string;
  @IsOptional() @IsString() @MaxLength(6000) seoTitle?: string;
  @IsOptional() @IsString() @MaxLength(6000) seoDescription?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SheetItemDto) technicalSheet?: SheetItemDto[];
  /** ECOM-01/11: packaged weight (g) and package dimensions (mm). */
  @IsOptional() @IsInt() @Min(1) @Max(1000000) weightGrams?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10000) lengthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10000) widthMm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10000) heightMm?: number;
}
export class KitComponentDto {
  @IsString() @Matches(/^[a-z0-9][a-z0-9._-]{0,63}$/i) sku!: string;
  @IsInt() @Min(1) @Max(1000000000) quantity!: number;
}
export class KitDto {
  @IsOptional() @IsUrl({ protocols: ["https"], require_protocol: true, disallow_auth: true }) @MaxLength(2048) imageUrl?: string | null;
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsString() @Matches(/^[a-z0-9][a-z0-9._-]{0,63}$/i) sku!: string;
  @IsString() @MinLength(2) @MaxLength(180) name!: string;
  @IsInt() @Min(0) @Max(2147483647) saleCents!: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true })
  @Type(() => KitComponentDto) components!: KitComponentDto[];
}
export class EntryDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
}
export class WithdrawKitDto extends EntryDto {
  @IsInt() @Min(1) @Max(1000000000) quantity!: number;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}
export class ReserveStockDto extends EntryDto {
  @IsString() @MinLength(1) @MaxLength(100) productId!: string;
  @IsString() @MinLength(1) @MaxLength(100) serviceOrderId!: string;
  @IsInt() @Min(1) @Max(1000000000) quantity!: number;
}
export class MovementDto extends EntryDto {
  @IsString() @MinLength(1) @MaxLength(100) productId!: string;
  @IsOptional() @IsIn(["THOUSANDTHS"])
  quantityScale?: "THOUSANDTHS";
  @IsIn(["IN", "OUT"]) direction!: "IN" | "OUT";
  @IsInt() @Min(1) @Max(1000000000) quantity!: number;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @IsOptional() @IsString() @MaxLength(100) serviceOrderId?: string;
}
export class FiscalDraftDto extends EntryDto {
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsString() @MinLength(1) @MaxLength(100) customerId!: string;
  @IsOptional() @IsString() @MaxLength(100) serviceOrderId?: string;
  @IsString() @MinLength(5) @MaxLength(3000) description!: string;
  @IsInt() @Min(1) @Max(2147483647) amountCents!: number;
}
export class RecordedExpenseDto extends EntryDto {
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsString() @MinLength(2) @MaxLength(180) title!: string;
  @IsInt() @Min(1) @Max(2147483647) amountCents!: number;
  @IsDateString() occurredAt!: string;
}

export class ExpenseCurrencyDto {
  @IsString() @MinLength(1) @MaxLength(100) id!: string;
  @IsString() @Matches(/^[A-Z]{3}$/) currency!: string;
}
