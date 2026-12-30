import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

/** Signatures JPEG, PNG et WebP : on ne se fie pas au type annoncé par le navigateur. */
const isPhoto = (b: Buffer) =>
  b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
  b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ||
  (b.toString('latin1', 0, 4) === 'RIFF' &&
    b.toString('latin1', 8, 12) === 'WEBP');

@Injectable()
export class CoversService {
  readonly dir: string;
  /** Photos de salles : à part, car les affiches sont publiques. */
  readonly halls: string;
  /** Logos des moyens de paiement. */
  readonly logos: string;
  constructor(config: ConfigService) {
    const root = resolve(config.getOrThrow<string>('STORAGE_DIR'));
    this.dir = join(root, 'covers');
    this.halls = join(root, 'halls');
    this.logos = join(root, 'logos');
  }

  /** Réencode l'image : taille maîtrisée et données cachées (GPS…) supprimées. */
  async save(input: Buffer | undefined, dir = this.dir) {
    if (!input || !isPhoto(input))
      throw new BadRequestException('Envoyez une image JPG, PNG ou WebP.');
    let out;
    try {
      out = await sharp(input, { limitInputPixels: 50_000_000 })
        .rotate()
        .resize(1800, 1800, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 84 })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new BadRequestException(
        'Cette image est illisible ou trop grande.',
      );
    }
    const { width, height } = out.info;
    if (Math.min(width, height) < 300)
      throw new BadRequestException(
        'Image trop petite : 300 pixels au minimum de chaque côté.',
      );
    // Une salle peut être photographiée en panorama.
    if (
      dir === this.dir &&
      Math.max(width, height) / Math.min(width, height) > 3
    )
      throw new BadRequestException('Image trop allongée pour une affiche.');
    const file = `${randomUUID()}.webp`;
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, file), out.data);
    return { file, width, height };
  }

  /** Un logo : petit, net, et sans le vide transparent autour, pour que tous aient la même taille. */
  async saveLogo(input: Buffer | undefined) {
    if (!input || !isPhoto(input))
      throw new BadRequestException('Envoyez une image PNG, JPG ou WebP.');
    let out;
    try {
      const open = (b: Buffer) => sharp(b, { limitInputPixels: 50_000_000 });
      let image = await open(input).rotate().png().toBuffer();
      if (!(await open(image).stats()).isOpaque)
        image = await open(image)
          .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 10 })
          .png()
          .toBuffer();
      out = await open(image)
        .resize(480, 320, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90, alphaQuality: 100 })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new BadRequestException(
        'Cette image est illisible ou trop grande.',
      );
    }
    const { width, height } = out.info;
    if (Math.max(width, height) < 80)
      throw new BadRequestException(
        'Logo trop petit : 80 pixels au minimum en largeur.',
      );
    if (Math.max(width, height) / Math.min(width, height) > 6)
      throw new BadRequestException('Logo trop allongé.');
    const file = `${randomUUID()}.webp`;
    await mkdir(this.logos, { recursive: true });
    await writeFile(join(this.logos, file), out.data);
    return file;
  }

  async remove(file: string, dir = this.dir) {
    await unlink(join(dir, file)).catch(() => undefined);
  }
}
