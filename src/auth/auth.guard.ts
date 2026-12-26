import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiDomainError } from '../common/api-response';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY, ROLES_KEY } from './auth.decorators';
import { AuthService } from './auth.service';
import { AuthUser, getActiveEffectiveRoles, RoleName } from './auth.types';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest();
    const authHeader = (req.headers?.authorization as string | undefined) || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const token = bearer || (req.cookies?.access_token as string | undefined) || null;

    if (!token) {
      if (isPublic) return true;
      throw new ApiDomainError('UNAUTHORIZED', 'Authentication required', HttpStatus.UNAUTHORIZED);
    }

    try {
      const user = await this.authService.verifyAccessToken(token);
      req.user = user;
      return true;
    } catch (err) {
      if (isPublic) return true;
      throw err;
    }
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<RoleName[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredPerms = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if ((!requiredRoles || requiredRoles.length === 0) && (!requiredPerms || requiredPerms.length === 0)) {
      return true;
    }

    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    if (!user) {
      throw new ApiDomainError('UNAUTHORIZED', 'Authentication required', HttpStatus.UNAUTHORIZED);
    }

    const effectiveRoles = getActiveEffectiveRoles(user);
    const isSuperAdmin = effectiveRoles.has('SUPER_ADMIN');

    if (requiredRoles && requiredRoles.length > 0) {
      const hasRole = requiredRoles.some((role) => effectiveRoles.has(role));
      if (!hasRole) {
        throw new ApiDomainError('FORBIDDEN', 'Insufficient role authorization', HttpStatus.FORBIDDEN);
      }
    }

    if (requiredPerms && requiredPerms.length > 0) {
      const hasPerm = isSuperAdmin || requiredPerms.some((p) => user.permissions.includes(p));
      if (!hasPerm) {
        throw new ApiDomainError('FORBIDDEN', 'Insufficient permissions', HttpStatus.FORBIDDEN);
      }
    }

    return true;
  }
}
