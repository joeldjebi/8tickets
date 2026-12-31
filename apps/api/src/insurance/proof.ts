import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

/**
 * Justificatifs des clients, souvent médicaux. Chiffrés sur le disque (AES-256-GCM),
 * hors des dossiers publics, avec un secret gardé hors de la base.
 */
@Injectable()
export class ProofStore {
  private readonly dir: string;
  private readonly secret: string;
  constructor(config: ConfigService) {
    this.dir = join(
      resolve(config.getOrThrow<string>('STORAGE_DIR')),
      'claims',
    );
    this.secret = config.get<string>('PARTNER_KEY_SECRET') ?? '';
  }

  /** Une photo est réencodée : données cachées (GPS…) supprimées. Un PDF est gardé tel quel. */
  async save(id: string, input: Buffer | undefined) {
    const { data, type } = await this.read(input);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    // Lié à sa demande : recopié ailleurs, il ne s'ouvre pas.
    cipher.setAAD(Buffer.from(id));
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(
      join(this.dir, id),
      Buffer.concat([iv, cipher.getAuthTag(), body]),
      { mode: 0o600 },
    );
    return { file: id, type };
  }

  private async read(input: Buffer | undefined) {
    if (!input?.length)
      throw new BadRequestException('Ajoutez votre justificatif.');
    if (input.toString('latin1', 0, 5) === '%PDF-')
      return { data: input, type: 'application/pdf' };
    try {
      const data = await sharp(input, { limitInputPixels: 60_000_000 })
        .rotate()
        .resize(2400, 2400, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      return { data, type: 'image/jpeg' };
    } catch {
      throw new BadRequestException(
        'Envoyez une photo (JPG, PNG ou WebP) ou un PDF.',
      );
    }
  }

  async open(id: string) {
    const bytes = await readFile(join(this.dir, id)).catch(() => null);
    if (!bytes) throw new NotFoundException('Ce justificatif a été effacé.');
    const open = createDecipheriv(
      'aes-256-gcm',
      this.key(),
      bytes.subarray(0, 12),
    );
    open.setAAD(Buffer.from(id));
    open.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([open.update(bytes.subarray(28)), open.final()]);
  }

  async remove(id: string) {
    await unlink(join(this.dir, id)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }

  private key() {
    if (!/^[0-9a-f]{64}$/i.test(this.secret))
      throw new ServiceUnavailableException(
        'Il manque PARTNER_KEY_SECRET dans les réglages du serveur.',
      );
    return Buffer.from(this.secret, 'hex');
  }
}
