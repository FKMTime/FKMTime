import { IsEnum, IsInt, IsOptional, IsString } from 'class-validator';

enum DeviceType {
  STATION = 'STATION',
  STAFF_ATTENDANCE = 'STAFF_ATTENDANCE',
}
export class RequestToConnectDto {
  @IsInt()
  espId: number;

  @IsInt()
  signKey: number;

  @IsEnum(DeviceType)
  type: DeviceType;

  /** Missing on firmware that doesn't report its hardware. Requests arrive
   * over the station socket, where these decorators aren't applied */
  @IsOptional()
  @IsString()
  hw?: unknown;
}

/** A connect request waiting for approval. existingDevice is set when a device
 * already in the database asks again, e.g. after a reset gave it a new sign key */
export type DeviceRequest = Omit<RequestToConnectDto, 'hw'> & {
  /** Empty when the device reported no hardware, or something other than text */
  hw: string;
  existingDevice?: { id: string; name: string };
};

/** Requests arrive over the station socket unvalidated. espId is a database
 * lookup key, so a filter object there would let a device pick which stored
 * device it is matched with */
export const isWellFormedConnectRequest = (data: RequestToConnectDto) =>
  Number.isInteger(data.espId) &&
  Number.isInteger(data.signKey) &&
  Object.values<unknown>(DeviceType).includes(data.type);
