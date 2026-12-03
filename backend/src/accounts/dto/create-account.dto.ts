import { IsIn, IsNumber, IsOptional, IsString, Length, MaxLength } from 'class-validator'

export class CreateAccountDto {
  @IsString() @Length(1, 80) name!: string
  @IsIn(['BANK', 'CASH', 'SAVINGS', 'CREDIT_CARD', 'OTHER']) type!: 'BANK' | 'CASH' | 'SAVINGS' | 'CREDIT_CARD' | 'OTHER'
  @IsString() @Length(3, 3) currency!: string
  @IsNumber({ maxDecimalPlaces: 4 }) openingBalance!: number
  @IsOptional() @IsString() @MaxLength(80) institution?: string
  @IsOptional() @IsString() @MaxLength(8) accountNumberMasked?: string
  @IsOptional() @IsString() @MaxLength(500) notes?: string
}
