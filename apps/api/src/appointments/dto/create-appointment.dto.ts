import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator'

// Enums alinhados com o schema Prisma: AppointmentStatus
const APPOINTMENT_STATUSES = [
  'SCHEDULED',
  'CONFIRMED',
  'CANCELED',
  'DONE',
  'NO_SHOW',
] as const

export class CreateAppointmentDto {
  @IsString()
  @IsNotEmpty()
  customerId!: string

  @IsOptional()
  @IsString()
  assignedToPersonId?: string

  // ISO string (validação final no service com Date)
  @IsString()
  @IsNotEmpty()
  startsAt!: string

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
  @MaxLength(200)
  idempotencyKey?: string

  /** F2 · Lote 8: ADMIN/MANAGER confirmam marcar fora da jornada ou durante ausência (auditado). */
  @IsOptional()
  @IsBoolean()
  allowOutsideAvailability?: boolean
}
