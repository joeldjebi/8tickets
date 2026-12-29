export type Level = 'minor' | 'medium' | 'major';
export interface UpdateRules {
  minorHours: number;
  mediumHours: number;
}
export const DEFAULT_UPDATES: UpdateRules = { minorHours: 48, mediumHours: 24 };
export const LEVELS: Level[] = ['minor', 'medium', 'major'];

/** Positif si `a` est plus récente que `b`. « 1.0.10 » vient après « 1.0.9 ». */
export function compare(a: string, b: string) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Pages de l'app dans les magasins. */
export const STORES = {
  ios: 'https://apps.apple.com/app/id6853269708',
  android:
    'https://play.google.com/store/apps/details?id=com.huittickets.android',
};
