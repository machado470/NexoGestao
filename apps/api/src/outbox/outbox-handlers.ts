import { Injectable } from '@nestjs/common'
import type { OperationalOutboxEvent } from '@prisma/client'

export type OutboxHandler = (event: OperationalOutboxEvent) => Promise<void>

/**
 * §32 — internal Outbox consumers by event type. Events with a registered handler are delivered ONLY to that handler
 * (never to the tenant's external webhooks); every other event keeps the existing webhook dispatch unchanged.
 * A handler must be idempotent: the worker retries with backoff and a stale lock can be reclaimed by another worker.
 */
@Injectable()
export class OutboxHandlerRegistry {
  private readonly handlers = new Map<string, OutboxHandler>()

  register(eventType: string, handler: OutboxHandler) {
    if (this.handlers.has(eventType)) throw new Error(`Outbox handler já registrado: ${eventType}`)
    this.handlers.set(eventType, handler)
  }

  get(eventType: string) {
    return this.handlers.get(eventType)
  }
}
