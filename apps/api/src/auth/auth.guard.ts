import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Access as Level } from '../db/schema.js';
import { AuthService, type CurrentUser } from './auth.service.js';

export const COOKIE = 'session';
const PUBLIC = 'public';
const ROLE = 'role';
const ACCESS = 'access';

type AuthedRequest = Request & {
  user?: CurrentUser;
  cookies: Record<string, unknown>;
};

/** Sans ce décorateur, toute route exige une connexion. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Plusieurs rôles : l'un d'eux suffit. */
export const Role = (...roles: CurrentUser['role'][]) =>
  SetMetadata(ROLE, roles);
/**
 * Rôles admis en plus du responsable. Sans lui, une route d'organisateur est réservée
 * au responsable, et une route du super admin à lui seul.
 */
export const Access = (...levels: Exclude<Level, 'owner'>[]) =>
  SetMetadata(ACCESS, levels);
export const User = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user,
);

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = req.cookies[COOKIE];
    const user =
      typeof token === 'string' ? await this.auth.userFor(token) : null;
    if (!user)
      throw new UnauthorizedException('Connectez-vous pour continuer.');
    const roles = this.reflector.getAllAndOverride<string[]>(ROLE, targets);
    const levels = this.reflector.getAllAndOverride<Level[]>(ACCESS, targets);
    if (!allowed(user, roles, levels))
      throw new ForbiddenException('Votre rôle ne permet pas cette action.');
    req.user = user;
    return true;
  }
}

function allowed(user: CurrentUser, roles?: string[], levels?: Level[]) {
  if (!roles) return true;
  if (user.role === 'insurer')
    return (
      roles.includes('insurer') &&
      (user.access === 'owner' || !!levels?.includes(user.access))
    );
  // Les dossiers d'une compagnie sont médicaux : le super admin lui-même n'y entre pas.
  const role = roles.find((r) => r !== 'insurer');
  if (!role) return false;
  // Le super admin valide comme un admin et crée comme un organisateur.
  if (user.role === 'super_admin') return true;
  const named = !!levels?.includes(user.access);
  if (user.role === 'organizer')
    return role === 'organizer' && (user.access === 'owner' || named);
  // Équipe 8Tickets : les routes `admin` sont celles de l'assistant, sauf mention contraire.
  if (role === 'organizer') return false;
  return levels ? named : role === 'admin' && user.access === 'assistant';
}
