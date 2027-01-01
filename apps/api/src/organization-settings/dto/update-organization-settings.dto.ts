import { Transform, Type } from 'class-transformer'
import { IsObject, IsOptional, IsString, ValidateNested, IsIn, IsNotEmpty, IsTimeZone, ValidateIf, Matches } from 'class-validator'

const trimText = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value

/** Valores que a tela tinha lido ao começar a edição. */
export class ExpectedOrganizationSettingsDto {
  @IsOptional()
  @IsString()
  name?: string

  @IsOptional()
  @IsString()
  timezone?: string

  @IsOptional()
  @IsString()
  currency?: string
}

export class UpdateOrganizationSettingsDto {
  /** CFG-01: se outra pessoa mudou o mesmo campo depois da leitura, a gravação responde 409. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ExpectedOrganizationSettingsDto)
  expected?: ExpectedOrganizationSettingsDto

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(trimText)
  @IsString()
  @IsNotEmpty({ message: 'Informe o nome da organização.' })
  name?: string

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(trimText)
  @IsString()
  @Matches(/^(?![+-])/, { message: 'Use um fuso horário nomeado, como America/Sao_Paulo ou UTC.' })
  @IsTimeZone({ message: 'Informe um fuso horário válido, como America/Sao_Paulo ou UTC.' })
  timezone?: string

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsIn(['BRL', 'USD', 'EUR'], { message: 'Moeda inválida. Use BRL, USD ou EUR.' })
  currency?: string
}
