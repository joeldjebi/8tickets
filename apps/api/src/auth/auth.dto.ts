import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

export const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
export const Email = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );

export class LoginDto {
  @Email()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email: string;

  @IsString()
  @Length(1, 200, { message: 'Entrez votre mot de passe.' })
  password: string;
}

/** Le client peut coller le code avec des espaces. */
const Digits = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s/g, '') : value,
  );
const LONG = {
  message: 'Le mot de passe doit contenir au moins 10 caractères.',
};

export class ForgotDto {
  @Email()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email: string;
}

export class ResetDto {
  @IsUUID()
  id: string;

  @Digits()
  @Matches(/^\d{6}$/, { message: 'Entrez les 6 chiffres du code.' })
  code: string;

  @IsString()
  @Length(10, 200, LONG)
  password: string;
}

export class PasswordDto {
  @IsString()
  @Length(1, 200, { message: 'Entrez votre mot de passe actuel.' })
  current: string;

  @IsString()
  @Length(10, 200, LONG)
  password: string;
}

export class RegisterDto {
  @Email()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email: string;

  @IsString()
  @Length(10, 200, LONG)
  password: string;

  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Entrez votre nom.' })
  name: string;

  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Entrez le nom de votre structure.' })
  organization: string;
}

export class VerifyDto {
  @IsUUID()
  id: string;

  @Digits()
  @Matches(/^\d{6}$/, { message: 'Entrez les 6 chiffres du code.' })
  code: string;
}
