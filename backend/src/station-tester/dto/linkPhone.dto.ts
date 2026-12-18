import { IsHexadecimal, IsString, Length } from 'class-validator';

export class LinkPhoneDto {
  @IsString()
  personId: string;

  /** Compressed P-256 public key, hex */
  @IsHexadecimal()
  @Length(66, 66)
  publicKey: string;
}
