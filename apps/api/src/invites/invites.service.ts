import { Injectable, NotFoundException, BadRequestException, UnauthorizedException, ServiceUnavailableException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { v4 as uuidv4 } from 'uuid';
import * as bcrypt from 'bcrypt';
import { ConfigService } from '@nestjs/config';
import type { UserRole } from '@prisma/client';
import type { InviteUserRole } from './dto/create-invite.dto';
import type { ActorSession } from '../auth/actor-session';
import { AuthService } from '../auth/auth.service';
import { BCRYPT_ROUNDS, compareSecretOrDummy } from '../auth/password-hashing';
import { assertActiveAdmin, assertIdentityVerified, holdOrganization, lockOrganization } from '../auth/identity-gate';
import { assertSeatAvailable } from '../quotas/seat-limit';
import { emailInUse, lockInviteOrganizations, releaseRevokedInvite } from './revoked-invite';

const EMAIL_IN_USE_MESSAGE = 'Este e-mail já possui uma conta ou convite.';

/** Same answer for an unknown e-mail, no pending invite, an expired invite and a wrong token. */
export const INVALID_INVITE_MESSAGE = 'Convite inválido ou expirado.';
export const INVALID_INVITE_CODE = 'INVITE_INVALID';

@Injectable()
export class InvitesService {
  constructor(
    private prisma: PrismaService,
    private emailService: EmailService,
    private configService: ConfigService,
    private authService: AuthService,
  ) {}

  async createInvite(orgId: string, invitedEmail: string, inviterName: string, role: InviteUserRole, actor: ActorSession) {
    const actorUserId = actor.userId;
    const prismaRole = role as UserRole;
    invitedEmail = invitedEmail.trim().toLowerCase();
    const frontendUrl = this.configService.get<string>('FRONTEND_URL');
    if (!frontendUrl) {
      throw new ServiceUnavailableException('Envio de convites indisponível.');
    }

    const token = uuidv4();
    const hashedToken = await bcrypt.hash(token, BCRYPT_ROUNDS);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const invite = await this.prisma.$transaction(async tx => {
      const originOrgId = await lockInviteOrganizations(tx, invitedEmail, orgId);
      await assertActiveAdmin(tx, orgId, actor);
      await assertIdentityVerified(tx, orgId, actorUserId);
      await releaseRevokedInvite(tx, invitedEmail, originOrgId);
      // E-mail é globalmente único: um convite jamais pode transferir uma conta.
      if (await emailInUse(tx, invitedEmail)) throw new BadRequestException(EMAIL_IN_USE_MESSAGE);
      await assertSeatAvailable(tx, orgId);
      const created = await tx.user.create({
        data: { email: invitedEmail, inviteToken: hashedToken, orgId, inviteExpiresAt: expiresAt, role: prismaRole, active: false },
      });
      await tx.auditEvent.create({ data: {
        orgId, actorUserId, action: 'INVITE_CREATED', entityType: 'USER', entityId: created.id,
        context: 'Convite criado', metadata: { role },
      } });
      return created;
    }).catch((error: unknown) => {
      // Outra empresa convidou o mesmo e-mail no mesmo instante.
      if ((error as { code?: string })?.code === 'P2002') throw new ConflictException(EMAIL_IN_USE_MESSAGE);
      throw error;
    });

    const inviteLink = `${frontendUrl}/auth/accept-invite?token=${token}&email=${encodeURIComponent(invitedEmail)}`;

    let delivered = false;
    try {
      delivered = await this.emailService.sendInvite(invitedEmail, inviteLink, inviterName);
    } catch {
      delivered = false;
    }
    if (!delivered) {
      await this.prisma.$transaction(async tx => {
        await holdOrganization(tx, orgId);
        await tx.user.deleteMany({ where: { id: invite.id, orgId, active: false, inviteToken: hashedToken } });
        await tx.auditEvent.create({ data: { orgId, actorUserId, action: 'INVITE_DELIVERY_FAILED', entityType: 'USER', entityId: invite.id, metadata: { role } } });
      });
      throw new ServiceUnavailableException('Não foi possível enviar o convite. Tente novamente.');
    }

    return { id: invite.id, email: invite.email, role: invite.role, inviteExpiresAt: invite.inviteExpiresAt };
  }

  /** Convite não aceito: conta inativa, sem pessoa. A senha não entra na regra (há convites antigos com senha gravada pela redefinição). */
  private invitationWhere(orgId: string, id: string) {
    return { id, orgId, active: false, inviteExpiresAt: { not: null }, person: { is: null } };
  }

  async resendInvite(orgId: string, id: string, inviterName: string, actor: ActorSession) {
    const actorUserId = actor.userId;
    const frontendUrl = this.configService.get<string>('FRONTEND_URL');
    if (!frontendUrl) throw new ServiceUnavailableException('Envio de convites indisponível.');
    const where = this.invitationWhere(orgId, id);
    const previous = await this.prisma.user.findFirst({ where });
    if (!previous) throw new NotFoundException('Convite não encontrado.');
    const token = uuidv4();
    const hashedToken = await bcrypt.hash(token, BCRYPT_ROUNDS);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await this.prisma.$transaction(async tx => {
      await lockOrganization(tx, orgId);
      await assertActiveAdmin(tx, orgId, actor);
      await assertIdentityVerified(tx, orgId, actorUserId);
      // Convite vencido ou revogado não ocupa vaga; reenviar volta a ocupar.
      const occupiesSeat = Boolean(previous.inviteToken) && previous.inviteExpiresAt! > new Date();
      if (!occupiesSeat) await assertSeatAvailable(tx, orgId);
      const result = await tx.user.updateMany({
        where: { ...where, inviteToken: previous.inviteToken, inviteExpiresAt: previous.inviteExpiresAt },
        data: { inviteToken: hashedToken, inviteExpiresAt: expiresAt },
      });
      if (result.count !== 1) throw new ConflictException('O convite foi alterado. Atualize a lista.');
      await tx.auditEvent.create({ data: { orgId, actorUserId, action: 'INVITE_RESEND_REQUESTED', entityType: 'USER', entityId: id } });
    });
    let delivered = false;
    try {
      delivered = await this.emailService.sendInvite(previous.email,
        `${frontendUrl}/auth/accept-invite?token=${token}&email=${encodeURIComponent(previous.email)}`, inviterName);
    } catch { delivered = false; }
    if (!delivered) {
      // Não sobrescreve um aceite, revogação ou reenvio posterior.
      await this.prisma.$transaction(async tx => {
        await holdOrganization(tx, orgId);
        await tx.user.updateMany({
          where: { ...where, inviteToken: hashedToken },
          data: { inviteToken: previous.inviteToken, inviteExpiresAt: previous.inviteExpiresAt },
        });
        await tx.auditEvent.create({ data: { orgId, actorUserId, action: 'INVITE_RESEND_FAILED', entityType: 'USER', entityId: id } });
      });
      throw new ServiceUnavailableException('Não foi possível reenviar o convite. Tente novamente.');
    }
    return { id, email: previous.email, role: previous.role, inviteExpiresAt: expiresAt };
  }

  /** Revogar libera o e-mail para outro convite, em qualquer empresa. O registro fica na Auditoria. */
  async revokeInvite(orgId: string, id: string, actor: ActorSession) {
    const actorUserId = actor.userId;
    const where = this.invitationWhere(orgId, id);
    return this.prisma.$transaction(async tx => {
      await lockOrganization(tx, orgId);
      await assertActiveAdmin(tx, orgId, actor);
      const invitation = await tx.user.findFirst({ where });
      if (!invitation) {
        // Repetir o pedido não é erro, tenha o e-mail sido liberado por revogação ou por limpeza de convite antigo.
        const revoked = await tx.auditEvent.findFirst({ where: { orgId, action: { in: ['INVITE_REVOKED', 'INVITE_EMAIL_RELEASED'] }, entityType: 'USER', entityId: id }, select: { id: true } });
        if (revoked) return { success: true };
        throw new NotFoundException('Convite não encontrado.');
      }
      const result = await tx.user.deleteMany({
        where: { ...where, inviteToken: invitation.inviteToken, inviteExpiresAt: invitation.inviteExpiresAt },
      });
      if (result.count !== 1) throw new ConflictException('O convite foi alterado. Atualize a lista.');
      await tx.auditEvent.create({ data: {
        orgId, actorUserId, action: invitation.inviteToken ? 'INVITE_REVOKED' : 'INVITE_EMAIL_RELEASED', entityType: 'USER', entityId: id,
        context: 'Convite revogado e e-mail liberado', metadata: { invitedEmail: invitation.email, role: invitation.role },
      } });
      return { success: true };
    });
  }

  async acceptInvite(email: string, rawToken: string, name: string, password?: string) {
    const user = await this.prisma.user.findFirst({
      where: { email: email.trim().toLowerCase(), active: false, inviteToken: { not: null }, inviteExpiresAt: { gt: new Date() }, person: { is: null } },
    });

    // One answer and one bcrypt comparison whether or not this e-mail has a pending invite.
    const isTokenValid = await compareSecretOrDummy(rawToken, user?.inviteToken);
    if (!user || !isTokenValid) {
      throw new UnauthorizedException({ message: INVALID_INVITE_MESSAGE, code: INVALID_INVITE_CODE });
    }

    if (!password || password.length < 8) {
      throw new BadRequestException('A senha deve ter no mínimo 8 caracteres.');
    }

    const safeName = (name ?? '').trim() || email.split('@')[0] || 'Usuário';
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const updatedUser = await this.prisma.$transaction(async tx => {
      await holdOrganization(tx, user.orgId);
      const claimed = await tx.user.updateMany({
        where: { id: user.id, orgId: user.orgId, active: false, inviteToken: user.inviteToken, inviteExpiresAt: { gt: new Date() } },
        // O link só chegou a este e-mail: aceitar também comprova o endereço.
        data: { password: hashedPassword, active: true, inviteToken: null, inviteExpiresAt: null, resetToken: null, resetTokenExpiresAt: null, emailVerifiedAt: new Date() },
      });
      if (claimed.count !== 1) throw new ConflictException('Convite alterado, revogado ou já utilizado.');
      const activated = await tx.user.update({
        where: { id: user.id },
        data: { person: { create: { name: safeName, email: user.email, role: user.role, orgId: user.orgId } } },
        include: { person: true },
      });
      await tx.auditEvent.create({ data: { orgId: user.orgId, actorUserId: user.id, action: 'INVITE_ACCEPTED', entityType: 'USER', entityId: user.id } });
      return activated;
    });

    return {
      success: true,
      message: 'Convite aceito com sucesso.',
      ...(await this.authService.createSessionPayload(updatedUser)),
    };
  }

  async getOrganizationMembers(orgId: string) {
    const users = await this.prisma.user.findMany({
      where: { orgId },
      select: { id: true, email: true, role: true, active: true, updatedAt: true, createdAt: true, person: { select: { name: true } } },
    });

    const evaluatedAt = new Date();
    const records = await this.prisma.user.findMany({
      where: { orgId, active: false, inviteExpiresAt: { not: null }, person: { is: null } },
      select: { id: true, email: true, inviteExpiresAt: true, inviteToken: true, role: true, createdAt: true },
    });
    const invitations = records.map(({ inviteToken, ...invitation }) => ({
      ...invitation,
      status: !inviteToken ? 'REVOKED' : invitation.inviteExpiresAt! > evaluatedAt ? 'PENDING' : 'EXPIRED',
    }));
    const pendingInvites = invitations.filter(invitation => invitation.status === 'PENDING');
    return { users, pendingInvites, invitations };
  }
}
