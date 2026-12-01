import { Injectable } from '@angular/core';
import { DecimalPipe } from '@angular/common';

@Injectable({
  providedIn: 'root',
})
export class CoordinatesService {
  constructor(
    private decimalPipe: DecimalPipe,
  ) {}

  getLatLong(lat: string, long: string): string {
    const latText = this.getLat(lat);
    const longText = this.getLong(long);

    if (latText && longText) {
      return `${latText}, ${longText}`;
    }

    return '';
  }

  getLat(lat: string): string {
    return this.formatCoordinate(lat, 'N', 'S');
  }

  getLong(long: string): string {
    return this.formatCoordinate(long, 'E', 'W');
  }

  getUnitLat(lat: string): string {
    if (!lat || lat === '---') {
      return '';
    }

    return lat.indexOf('-') > -1 ? ' S' : ' N';
  }

  getUnitLong(long: string): string {
    if (!long || long === '---') {
      return '';
    }

    return long.indexOf('-') > -1 ? ' W' : ' E';
  }

  private formatCoordinate(value: string, positiveUnit: string, negativeUnit: string): string {
    if (!value || value === '---') {
      return '';
    }

    const isNegative = value.indexOf('-') > -1;

    const numberValue = Math.abs(Number(value));

    if (isNaN(numberValue)) {
      return '';
    }

    const formattedValue = this.decimalPipe.transform(numberValue, '0.0-5');

    if (!formattedValue) {
      return '';
    }

    return `${formattedValue} ${isNegative ? negativeUnit : positiveUnit}`;
  }

  /** No external reverse-geocoding requests; coordinate displays remain unchanged. */
  async getNearby(_vessel: any): Promise<string> {
    return '';
  }
}
