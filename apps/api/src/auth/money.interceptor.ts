import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { map } from 'rxjs';
import type { CurrentUser } from './auth.service.js';

/** Le prix d'une place n'est pas un secret ; les recettes, si. */
const MONEY = /(Xof|Bp)$|^commission/;
export const withoutMoney = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutMoney);
  if (!value || typeof value !== 'object') return value;
  const proto: unknown = Object.getPrototypeOf(value);
  // Une date, un fichier : tels quels.
  if (proto && proto !== Object.prototype) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key === 'priceXof' || !MONEY.test(key))
      .map(([key, v]) => [key, withoutMoney(v)]),
  );
};

/** Aucune réponse faite à un assistant ne contient de montant, quelle que soit la route. */
@Injectable()
export class MoneyInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const { user } = ctx.switchToHttp().getRequest<{ user?: CurrentUser }>();
    // Chez une compagnie d'assurance, répondre à une demande, c'est accepter un montant.
    return user?.access === 'assistant' && user.role !== 'insurer'
      ? next.handle().pipe(map(withoutMoney))
      : next.handle();
  }
}
