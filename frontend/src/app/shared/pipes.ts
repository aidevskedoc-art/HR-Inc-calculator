import { Pipe, PipeTransform } from '@angular/core';
import { dateTime, day, humanise, inr, monthLabel } from '../core/utils/format';

@Pipe({ name: 'inr' })
export class InrPipe implements PipeTransform {
  transform(value: string | number | null | undefined, decimals = 0): string {
    return inr(value, decimals);
  }
}

@Pipe({ name: 'day' })
export class DayPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return day(value);
  }
}

@Pipe({ name: 'dateTime' })
export class DateTimePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return dateTime(value);
  }
}

@Pipe({ name: 'month' })
export class MonthPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return monthLabel(value);
  }
}

@Pipe({ name: 'humanise' })
export class HumanisePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return humanise(value);
  }
}

export const SHARED_PIPES = [InrPipe, DayPipe, DateTimePipe, MonthPipe, HumanisePipe] as const;
