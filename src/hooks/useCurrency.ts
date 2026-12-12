import { useEffect, useState } from 'react';
import { untyped } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';

// The customer's own currency, from the countries table the admin edits (the same rates as the website's
// calculator). A profile country can be a code ("AE") or an older free-text name ("Iraq"). No match: dollars only.
export type CountryRow = {
  code: string; name_en: string; name_ar: string; currency: string; currency_en: string; currency_ar: string;
  usd_rate: number; decimals: number; round_to: number | null; sort: number;
};

let cache: Promise<CountryRow[]> | null = null;
export const loadCountries = () => {
  cache ??= (async () => {
    const { data } = await untyped.from('countries')
      .select('code, name_en, name_ar, currency, currency_en, currency_ar, usd_rate, decimals, round_to, sort').order('sort');
    return (data as CountryRow[]) ?? [];
  })();
  return cache;
};

export const findCountry = (list: CountryRow[], value: string | null | undefined) => {
  const v = (value ?? '').trim().toLowerCase();
  if (!v) return null;
  return list.find((c) => c.code.toLowerCase() === v || c.name_en.toLowerCase() === v || c.name_ar === value?.trim()) ?? null;
};

export function useCurrency() {
  const { profile } = useAuth();
  const [countries, setCountries] = useState<CountryRow[]>([]);
  useEffect(() => { loadCountries().then(setCountries); }, []);
  const country = findCountry(countries, (profile as { country?: string } | null)?.country);

  const toLocal = (usd: number) => {
    if (!country) return null;
    let n = Number(usd) * Number(country.usd_rate);
    if (country.round_to) n = Math.ceil(n / Number(country.round_to)) * Number(country.round_to);
    return n;
  };
  const formatLocal = (usd: number | string | null | undefined) => {
    const n = toLocal(Number(usd) || 0);
    if (n === null || !Number(usd)) return null;
    return `${n.toLocaleString('en-US', { minimumFractionDigits: country!.decimals, maximumFractionDigits: country!.decimals })} ${country!.currency}`;
  };
  return { countries, country, formatLocal };
}
