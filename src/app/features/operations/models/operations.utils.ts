export function formatInrMoney(value: number | null | undefined): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value ?? 0));
}

export function formatFundLabel(fundType: string | null | undefined): string {
  return fundType === 'ACCOUNT' ? 'Account' : (fundType === 'PETTY_CASH' ? 'Petty Cash' : '—');
}

export function hasCashDifference(value: number | null | undefined): boolean {
  return Number(value ?? 0) !== 0;
}

export function getLocalDateString(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
