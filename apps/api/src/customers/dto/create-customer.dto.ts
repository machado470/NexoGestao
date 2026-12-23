import { IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator'

export class CreateCustomerDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string

  // aceita qualquer string, normalização (dígitos) fica no service
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  email?: string

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string

  @IsOptional()
  @IsString()
  @MaxLength(32)
  cpfCnpj?: string

  @IsOptional()
  @IsString()
  @MaxLength(240)
  address?: string

  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string

  /** F2 · Lote 10: confirma o uso de um telefone que já está em outro cadastro. */
  @IsOptional()
  @IsBoolean()
  allowSharedPhone?: boolean
}
