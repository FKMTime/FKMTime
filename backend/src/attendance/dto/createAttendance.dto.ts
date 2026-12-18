import { IsInt, IsObject, IsOptional } from 'class-validator';
import { PhoneProof } from 'src/phone-key/phone-tap.service';

export class CreateAttendaceDto {
  @IsInt()
  cardId: number;

  @IsInt()
  espId: number;

  /** A phone's proof, when a phone was tapped */
  @IsOptional()
  @IsObject()
  phone?: PhoneProof;
}
