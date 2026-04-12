import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';

interface AppSettings {
  marketRate: number;      // سعر السوق — لحساب ما يدفعه الزبون
  officialRate: number;    // السعر الرسمي — لحساب الجمارك
  shippingRatePerLb: number;
  minShipping: number;
  customsRate: number;
  serviceFee: number;
}

const DEFAULT: AppSettings = {
  marketRate: 1500,
  officialRate: 1320,
  shippingRatePerLb: 10,
  minShipping: 8,
  customsRate: 10,
  serviceFee: 2,
};

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => { fetchSettings(); }, []);

  const fetchSettings = async () => {
    const { data } = await supabase.from('app_settings').select('key, value');
    if (data) {
      const s = { ...DEFAULT };
      data.forEach(({ key, value }) => {
        const n = parseFloat(value);
        if (key === 'market_rate')         s.marketRate = n;
        if (key === 'official_rate')       s.officialRate = n;
        if (key === 'shipping_rate_per_lb') s.shippingRatePerLb = n;
        if (key === 'min_shipping')        s.minShipping = n;
        if (key === 'customs_rate')        s.customsRate = n;
        if (key === 'service_fee')         s.serviceFee = n;
      });
      setSettings(s);
    }
    setIsLoading(false);
  };

  // ── المعادلة الجديدة ─────────────────────────────────────
  // P  = سعر المنتج بالدولار
  // C  = الوزن بالرطل
  // X  = سعر الشحن لكل رطل ($)
  //
  // A  = P × marketRate
  // B  = P × officialRate
  // D  = (A × 1.1) + (C × X × marketRate)  + (serviceFee × marketRate)
  // E  = (B × 1.1) + (C × X × officialRate) + (serviceFee × officialRate)
  // جمارك IQD = D - E
  // الزبون يدفع = D

  const calcPricingIQD = (productPriceUSD: number, weightLbs: number) => {
    const { marketRate, officialRate, shippingRatePerLb, minShipping, serviceFee } = settings;

    const shipping = weightLbs < 0.5 ? minShipping : weightLbs * shippingRatePerLb;

    const A = productPriceUSD * marketRate;
    const B = productPriceUSD * officialRate;

    const D = (A * 1.1) + (shipping * marketRate)  + (serviceFee * marketRate);
    const E = (B * 1.1) + (shipping * officialRate) + (serviceFee * officialRate);

    const customsIQD  = Math.round(D - E);
    const totalIQD    = Math.round(D);
    const totalUSD    = parseFloat((D / marketRate).toFixed(2));
    const shippingIQD = Math.round(shipping * marketRate);
    const productIQD  = Math.round(A);

    return {
      productIQD,
      shippingIQD,
      customsIQD,
      serviceFeeIQD: Math.round(serviceFee * marketRate),
      totalIQD,
      totalUSD,
    };
  };

  const formatIqd = (usd: number) =>
    Math.round(usd * settings.marketRate).toLocaleString() + ' IQD';

  return { settings, isLoading, formatIqd, calcPricingIQD };
}
