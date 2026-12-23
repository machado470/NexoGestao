import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator'

// Enums alinhados com o schema Prisma: AppointmentStatus
const APPOINTMENT_STATUSES = [
  'SCHEDULED',
  'CONFIRMED',
  'CANCELED',
  'DONE',
  'NO_SHOW',
] as const

export class UpdateAppointmentDto {
  @IsOptional()
  @ValidateIf((_, value) => typeof value === 'string')
  @IsString()
  assignedToPersonId?: string | null

  @IsOptional()
  @IsString()
  startsAt?: string

  @IsOptional()
  @IsString()
  endsAt?: string

  @IsOptional()
  @IsIn(APPOINTMENT_STATUSES as unknown as string[])
  status?: (typeof APPOINTMENT_STATUSES)[number]

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string

  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string
  /** F2 · Lote 8: ADMIN/MANAGER confirmam remarcar fora da jornada ou durante ausência (auditado). */
  @IsOptional()
  @IsBoolean()
  allowOutsideAvailability?: boolean
}
