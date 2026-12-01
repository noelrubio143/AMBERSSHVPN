// Subscription plans: 1 to 12 months, PHP 50 per month (matches the app's price grid
// and the 12 GCash QR codes: 50, 100, ... 600).
export const SUBSCRIPTION_DAYS = 30;
export const PRICE_PER_MONTH = 50;
export const MAX_MONTHS = 12;

export function priceFor(months) {
  return months * PRICE_PER_MONTH;
}
