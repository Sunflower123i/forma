import type { Currency, RoomType, UnitSystem } from '../types/house';

export const FT_TO_M = 0.3048;
export const SQFT_TO_SQM = 0.092903;
export const INR_PER_USD = 84;

export function formatLength(feet: number, unit: UnitSystem, decimals?: number): string {
  if (unit === 'm') {
    const m = feet * FT_TO_M;
    return `${m.toFixed(decimals ?? 2)} m`;
  }
  const d = decimals ?? (Number.isInteger(Math.round(feet * 10) / 10) ? 1 : 1);
  return `${Number(feet.toFixed(d))}'`;
}

export function formatLengthPair(wFt: number, dFt: number, unit: UnitSystem): string {
  return `${formatLength(wFt, unit, 1)} × ${formatLength(dFt, unit, 1)}`;
}

export function formatArea(sqft: number, unit: UnitSystem): string {
  if (unit === 'm') {
    return `${Math.round(sqft * SQFT_TO_SQM).toLocaleString()} m²`;
  }
  return `${Math.round(sqft).toLocaleString()} sq.ft`;
}

export function formatMoney(inr: number, currency: Currency, compact = false): string {
  if (currency === 'USD') {
    const usd = inr / INR_PER_USD;
    if (compact) {
      if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`;
      if (usd >= 1_000) return `$${(usd / 1_000).toFixed(1)}K`;
    }
    return `$${Math.round(usd).toLocaleString('en-US')}`;
  }
  if (compact) {
    if (inr >= 10_000_000) return `₹${(inr / 10_000_000).toFixed(2)} Cr`;
    if (inr >= 100_000) return `₹${(inr / 100_000).toFixed(2)} L`;
    if (inr >= 1_000) return `₹${(inr / 1_000).toFixed(0)}K`;
  }
  return `₹${Math.round(inr).toLocaleString('en-IN')}`;
}

export function formatRate(inrPerSqft: number, currency: Currency, unit: UnitSystem): string {
  let val = inrPerSqft;
  const areaLabel = unit === 'm' ? 'm²' : 'sq.ft';
  if (unit === 'm') val = val / SQFT_TO_SQM;
  if (currency === 'USD') {
    return `$${(val / INR_PER_USD).toFixed(1)}/${areaLabel}`;
  }
  return `₹${Math.round(val).toLocaleString('en-IN')}/${areaLabel}`;
}

export const ROOM_META: Record<RoomType, { label: string; colorDark: string; colorPaper: string; minWidth: number; minArea: number }> = {
  living: { label: 'Living', colorDark: 'rgba(255, 255, 255, 0.05)', colorPaper: '#fbfbfd', minWidth: 10, minArea: 120 },
  dining: { label: 'Dining', colorDark: 'rgba(255, 255, 255, 0.04)', colorPaper: '#f7f8fa', minWidth: 8, minArea: 80 },
  kitchen: { label: 'Kitchen', colorDark: 'rgba(148, 163, 184, 0.09)', colorPaper: '#f2f4f7', minWidth: 7, minArea: 60 },
  master_bedroom: { label: 'Master Suite', colorDark: 'rgba(255, 255, 255, 0.05)', colorPaper: '#f8f9fb', minWidth: 11, minArea: 140 },
  bedroom: { label: 'Bedroom', colorDark: 'rgba(255, 255, 255, 0.04)', colorPaper: '#f9fafc', minWidth: 9, minArea: 100 },
  bathroom: { label: 'Bath', colorDark: 'rgba(148, 163, 184, 0.12)', colorPaper: '#eef1f5', minWidth: 4.5, minArea: 28 },
  foyer: { label: 'Foyer', colorDark: 'rgba(255, 255, 255, 0.035)', colorPaper: '#f5f6f8', minWidth: 5, minArea: 30 },
  staircase: { label: 'Stair', colorDark: 'rgba(148, 163, 184, 0.1)', colorPaper: '#f0f1f4', minWidth: 6, minArea: 48 },
  balcony: { label: 'Balcony', colorDark: 'rgba(148, 163, 184, 0.06)', colorPaper: '#f3f5f7', minWidth: 4, minArea: 24 },
  terrace: { label: 'Terrace', colorDark: 'rgba(148, 163, 184, 0.06)', colorPaper: '#f3f5f7', minWidth: 6, minArea: 60 },
  theatre: { label: 'Home Theatre', colorDark: 'rgba(30, 41, 59, 0.35)', colorPaper: '#eceef2', minWidth: 11, minArea: 140 },
  study: { label: 'Study', colorDark: 'rgba(255, 255, 255, 0.045)', colorPaper: '#f6f7f9', minWidth: 7, minArea: 60 },
  garage: { label: 'Parking', colorDark: 'rgba(100, 116, 139, 0.09)', colorPaper: '#edeef1', minWidth: 9, minArea: 120 },
  utility: { label: 'Utility', colorDark: 'rgba(148, 163, 184, 0.09)', colorPaper: '#eff1f4', minWidth: 4.5, minArea: 25 },
  courtyard: { label: 'Courtyard', colorDark: 'rgba(71, 105, 86, 0.16)', colorPaper: '#eef5ef', minWidth: 6, minArea: 48 },
  pooja: { label: 'Sanctuary', colorDark: 'rgba(255, 255, 255, 0.05)', colorPaper: '#f8f7f4', minWidth: 4, minArea: 20 },
  walk_in: { label: 'Walk-in', colorDark: 'rgba(148, 163, 184, 0.07)', colorPaper: '#f3f4f6', minWidth: 4.5, minArea: 24 },
  shop: { label: 'Shop', colorDark: 'rgba(59, 130, 246, 0.14)', colorPaper: '#eef2f6', minWidth: 8, minArea: 80 },
};
