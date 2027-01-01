import { Transform, type TransformFnParams } from 'class-transformer'
import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'

// The application's global pipe enables implicit conversion. Inspect the raw
// property so numbers/arrays cannot become valid credentials or names first.
const plainValue = ({ obj, key }: TransformFnParams) => obj[key]
const trim = (params: TransformFnParams) => {
  const value = plainValue(params)
  return typeof value === 'string' ? value.trim() : value
}

export class AuthEmailDto {
  @Transform(trim)
  @IsString()
  @IsEmail()
  @MaxLength(254)
  email!: string
}

export class RegisterDto extends AuthEmailDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  orgName!: string

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  adminName!: string

  @Transform(plainValue)
  @IsString()
  @MinLength(8)
  @MaxLength(1024)
  password!: string
}

export class LoginDto extends AuthEmailDto {
  // Existing accounts may have passwords shorter than today's registration rule.
  @Transform(plainValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  password!: string
}

export class AuthTokenDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token!: string
}

/** CFG-01: sem a sessão da própria conta, a confirmação pede a senha. */
export class VerifyEmailDto extends AuthTokenDto {
  @IsOptional()
  @Transform(plainValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  password?: string
}

export class ResetPasswordDto extends AuthTokenDto {
  @Transform(plainValue)
  @IsString()
  @MinLength(8)
  @MaxLength(1024)
  password!: string
}

/** F2 · Lote 12: troca de senha pela própria pessoa (a atual pode ser antiga e mais curta que a regra de hoje). */
export class ChangePasswordDto {
  @Transform(plainValue)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  currentPassword!: string

  @Transform(plainValue)
  @IsString()
  @MinLength(8)
  @MaxLength(1024)
  newPassword!: string
}
