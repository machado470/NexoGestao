import { Matches } from 'class-validator'

export class CompleteAccessReviewDto {
  /** Identidade da lista que a pessoa viu, devolvida por `GET /auth/organization/access-review`. */
  @Matches(/^[a-f0-9]{64}$/, { message: 'Atualize a página e confira a lista antes de concluir.' })
  snapshot!: string
}
