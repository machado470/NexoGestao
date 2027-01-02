import { validatePersistedSession } from '../auth/persisted-session'
import { Controller, Get, HttpException, HttpStatus, Param, Patch, Post, Query, Request, Res, UseGuards } from '@nestjs/common'
import type { Response } from 'express'
import { NotificationsService } from './notifications.service'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { NOTIFICATION_LIST_LIMIT, releasePageRead, SessionReadThrottle } from '../common/throttling/throttling'
import { PrismaService } from '../prisma/prisma.service'
import { heartbeatFrame, NotificationStreamHub, notificationFrame, StreamWriter } from './notification-stream-hub.service'
import { isSafeLastEventId, NOTIFICATION_TRANSPORT_KIND, NOTIFICATION_TRANSPORT_VERSION } from './notification-transport'

/** Não há como prever quando outra aba fecha: espera conservadora, sem promessa de vaga. */
const STREAM_CAPACITY_RETRY_AFTER_SECONDS = 30

@Controller('notifications')
@UseGuards(JwtAuthGuard, ActiveUserGuard)
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly prisma: PrismaService,
    private readonly hub: NotificationStreamHub,
  ) {}

  @Get('stream')
  @SessionReadThrottle()
  async stream(@Request() req, @Res() res: Response) {
    if (res.destroyed) return
    const orgId = req.user.orgId as string
    const userId = req.user.sub as string
    // Capture the authenticated claims once; never adopt a newer role/version.
    const session = { ...req.user }
    const marker = req.headers['last-event-id']
    let closed = false
    const write = async (frame: string) => {
      if (closed) return false
      try {
        if (!Number.isFinite(session.exp) || session.exp * 1000 <= Date.now()) { close(); return false }
        await validatePersistedSession(this.prisma, session)
        if (closed || session.exp * 1000 <= Date.now()) { close(); return false }
        return await this.writeFrame(res, frame, () => closed)
      } catch { close(); return false }
    }
    const registration = this.hub.add(orgId, userId, write, () => res.end())
    // A vaga é decidida antes dos cabeçalhos: depois deles, o status não muda mais. O teto vale por usuário em cada réplica.
    if (!registration) {
      res.setHeader('Retry-After', String(STREAM_CAPACITY_RETRY_AFTER_SECONDS))
      throw new HttpException({ code: 'STREAM_CAPACITY', message: 'Limite de abas com atualização em tempo real atingido.' }, HttpStatus.TOO_MANY_REQUESTS)
    }
    let heartbeat: NodeJS.Timeout | undefined
    let expiry: NodeJS.Timeout | undefined
    const close = () => {
      if (closed) return
      closed = true
      if (heartbeat) clearInterval(heartbeat)
      if (expiry) clearTimeout(expiry)
      registration.remove()
      if (!res.writableEnded) res.end()
    }
    // IncomingMessage.close means that the request body has been consumed too.  For
    // a GET that happens immediately after the headers and is not a disconnect.
    req.once('aborted', close); res.once('close', close); res.once('error', close)

    const expiresIn = Math.max(1, Number(session.exp ?? 0) * 1000 - Date.now())
    expiry = setTimeout(close, Math.min(expiresIn, 2_147_483_647))
    try {
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Content-Encoding': 'identity',
      })
      res.flushHeaders()
      releasePageRead(req)
      const replayed = await this.replay(orgId, userId, marker, write)
      if (closed) return
      if (!replayed || !await registration.finishReplay(replayed)) {
        await write('event: resync\ndata: {"kind":"resync"}\n\n')
        close(); return
      }
      let heartbeatPending = false
      heartbeat = setInterval(() => {
        if (heartbeatPending || closed) return
        heartbeatPending = true
        void write(heartbeatFrame()).then(ok => { if (!ok) close() }).finally(() => { heartbeatPending = false })
      }, 25_000)
    } catch { close() }
  }

  private async writeFrame(res: Response, frame: string, closed: () => boolean) {
    if (closed() || res.destroyed || res.writableEnded) return false
    try {
      if (res.write(frame)) return true
      return await new Promise<boolean>(resolve => {
        let settled = false
        const finish = (result: boolean) => {
          if (settled) return
          settled = true
          res.removeListener('drain', onDrain); res.removeListener('close', onClose); res.removeListener('error', onClose)
          resolve(result)
        }
        const onDrain = () => finish(!closed())
        const onClose = () => finish(false)
        res.once('drain', onDrain); res.once('close', onClose); res.once('error', onClose)
        if (closed() || res.destroyed || res.writableEnded) finish(false)
      })
    } catch { return false }
  }

  private async replay(orgId: string, userId: string, marker: unknown, write: StreamWriter) {
    const replayed = new Set<string>()
    if (marker === undefined) return await write('event: ready\ndata: {"kind":"ready"}\n\n') ? replayed : null
    if (!isSafeLastEventId(marker)) return await write('event: resync\ndata: {"kind":"resync"}\n\n') ? replayed : null
    const cursor = await this.prisma.notificationRecipient.findFirst({
      where: { id: marker, userId, notification: { orgId } }, select: { id: true, createdAt: true },
    })
    if (!cursor) return await write('event: resync\ndata: {"kind":"resync"}\n\n') ? replayed : null
    const rows = await this.prisma.notificationRecipient.findMany({
      where: { userId, notification: { orgId }, OR: [
        { createdAt: { gt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { gt: cursor.id } },
      ] },
      select: { id: true, userId: true, createdAt: true, notification: { select: { id: true, orgId: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 101,
    })
    if (rows.length > 100) return await write('event: resync\ndata: {"kind":"resync"}\n\n') ? replayed : null
    for (const row of rows) {
      replayed.add(row.id)
      if (!await write(notificationFrame({
      version: NOTIFICATION_TRANSPORT_VERSION, kind: NOTIFICATION_TRANSPORT_KIND,
      eventId: row.id, orgId: row.notification.orgId, userId: row.userId,
      notificationId: row.notification.id, createdAt: row.createdAt.toISOString(),
      }))) return null
    }
    return replayed
  }

  @Get()
  @SessionReadThrottle(NOTIFICATION_LIST_LIMIT)
  getMyNotifications(
    @Request() req,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('category') category?: string,
  ) {
    return this.notificationsService.getNotifications(req.user.orgId, req.user.sub, {
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      category,
      role: req.user.role ?? null,
    })
  }

  @Get('unread-count')
  async getUnreadCount(@Request() req) {
    const unreadCount = await this.notificationsService.getUnreadCount(req.user.orgId, req.user.sub, req.user.role ?? null)
    return { unreadCount }
  }

  @Post('read-all')
  markAllAsRead(@Request() req) {
    return this.notificationsService.markAllAsRead(req.user.orgId, req.user.sub, req.user.role ?? null)
  }

  @Patch(':id/read')
  markAsRead(@Request() req, @Param('id') id: string) {
    return this.notificationsService.markAsRead(req.user.orgId, req.user.sub, id)
  }
}
