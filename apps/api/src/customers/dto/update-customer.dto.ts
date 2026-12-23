import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength } from 'class-validator'

export class UpdateCustomerDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  email?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(32)
  cpfCnpj?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(240)
  address?: string | null

  @IsOptional()
  @IsBoolean()
  active?: boolean

  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string

  /** F2 · Lote 10: confirma o uso de um telefone que já está em outro cadastro. */
  @IsOptional()
  @IsBoolean()
  allowSharedPhone?: boolean
}
