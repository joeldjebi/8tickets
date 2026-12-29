import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  ForgotDto,
  LoginDto,
  PasswordDto,
  RegisterDto,
  ResetDto,
  VerifyDto,
} from './auth.dto.js';
import { COOKIE, Public, User } from './auth.guard.js';
import { AuthService, SESSION_MS, type CurrentUser } from './auth.service.js';

/** Par adresse e-mail et par IP : en mobile, beaucoup de clients partagent une IP. */
const loginTracker = (req: Record<string, any>) =>
  `${req.ip}:${String(req.body?.email).trim().toLowerCase()}`;

@Controller('auth')
export class AuthController {
  private readonly cookie: {
    httpOnly: true;
    sameSite: 'lax';
    secure: boolean;
    path: string;
  };

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    this.cookie = {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.getOrThrow<string>('WEB_ORIGIN').startsWith('https:'),
      path: '/',
    };
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @Post('verify')
  async verify(
    @Body() dto: VerifyDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.set(res, await this.auth.verify(dto));
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000, getTracker: loginTracker } })
  @HttpCode(200)
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.set(res, await this.auth.login(dto));
    return { ok: true };
  }

  @Public()
  @HttpCode(200)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = (req.cookies as Record<string, unknown>)[COOKIE];
    if (typeof token === 'string') await this.auth.logout(token);
    res.clearCookie(COOKIE, this.cookie);
    return { ok: true };
  }

  @Get('me')
  me(@User() user: CurrentUser) {
    return user;
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @HttpCode(200)
  @Post('forgot')
  forgot(@Body() dto: ForgotDto) {
    return this.auth.forgot(dto.email);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @HttpCode(200)
  @Post('reset')
  async reset(
    @Body() dto: ResetDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.set(res, await this.auth.reset(dto));
    return { ok: true };
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @HttpCode(200)
  @Post('password')
  password(
    @User() user: CurrentUser,
    @Body() dto: PasswordDto,
    @Req() req: Request,
  ) {
    const token = (req.cookies as Record<string, string>)[COOKIE];
    return this.auth.change(user, dto, token);
  }

  private set(res: Response, token: string) {
    res.cookie(COOKIE, token, { ...this.cookie, maxAge: SESSION_MS });
  }
}
