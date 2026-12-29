import type { ConfigService } from '@nestjs/config';
import { FileMailTransport, SmtpTransport } from '@nestjs/mail';
import { join } from 'node:path';

/** Avec SMTP_URL, les e-mails partent. Sans, ils sont écrits dans STORAGE_DIR/mail. */
export function mailOptions(config: ConfigService) {
  const url = config.get<string>('SMTP_URL');
  if (!url && config.get('NODE_ENV') === 'production')
    throw new Error(
      'SMTP_URL manque : personne ne recevrait son code d’inscription.',
    );
  return {
    transport: url
      ? new SmtpTransport({ url })
      : new FileMailTransport({
          directory: join(config.getOrThrow<string>('STORAGE_DIR'), 'mail'),
        }),
    from:
      config.get<string>('MAIL_FROM') ||
      '8Tickets <ne-pas-repondre@8tickets.com>',
  };
}
