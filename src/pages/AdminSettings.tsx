import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, DollarSign, Save, Loader2, Settings, RefreshCw } from 'lucide-react';
import { Layout } from '@/components/layout/Layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';

export default function AdminSettings() {
  const { user, isAdmin, isLoading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [marketRate, setMarketRate] = useState('1500');
  const [officialRate, setOfficialRate] = useState('1320');
  const [shippingRate, setShippingRate] = useState('10');
  const [minShipping, setMinShipping] = useState('8');
  const [customsRate, setCustomsRate] = useState('10');
  const [serviceFee, setServiceFee] = useState('2');

  useEffect(() => {
    if (!authLoading && (!user || !isAdmin)) { navigate('/'); return; }
    if (isAdmin) fetchSettings();
  }, [user, isAdmin, authLoading]);

  const fetchSettings = async () => {
    const { data } = await supabase.from('app_settings').select('key, value');
    if (data) {
      data.forEach(({ key, value }) => {
        if (key === 'market_rate') setMarketRate(value);
        if (key === 'official_rate') setOfficialRate(value);
        if (key === 'shipping_rate_per_lb') setShippingRate(value);
        if (key === 'min_shipping') setMinShipping(value);
        if (key === 'customs_rate') setCustomsRate(value);
        if (key === 'service_fee') setServiceFee(value);
      });
    }
    setIsLoading(false);
  };

  const handleSave = async () => {
    setIsSaving(true);
    const settings = [
      { key: 'market_rate', value: marketRate },
      { key: 'official_rate', value: officialRate },
      { key: 'shipping_rate_per_lb', value: shippingRate },
      { key: 'min_shipping', value: minShipping },
      { key: 'customs_rate', value: customsRate },
      { key: 'service_fee', value: serviceFee },
    ];

    const { error } = await supabase
      .from('app_settings')
      .upsert(settings, { onConflict: 'key' });

    setIsSaving(false);
    if (error) { toast.error('Failed to save settings'); return; }
    toast.success('✅ Settings saved successfully');
  };

  if (authLoading || isLoading) {
    return (
      <Layout>
        <div className="container py-12 flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </Layout>
    );
  }

  // Live preview calculations
  const mRate = Number(marketRate);
  const oRate = Number(officialRate);
  const sRate = Number(shippingRate);
  const sFee = Number(serviceFee);
  const productUSD = 100;
  const weightLbs = 2;

  const A = productUSD * mRate;
  const shippingIQD = weightLbs * sRate * mRate;
  const serviceFeeIQD = sFee * mRate;
  const D = (A * 1.1) + shippingIQD + serviceFeeIQD;

  const B = productUSD * oRate;
  const E = (B * 1.1) + (weightLbs * sRate * oRate) + (sFee * oRate);
  const customsIQD = D - E;

  return (
    <Layout>
      <div className="container py-8 max-w-2xl">
        <Button variant="ghost" onClick={() => navigate('/admin')} className="mb-6">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Admin
        </Button>

        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
            <Settings className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-display font-bold">Pricing Settings</h1>
            <p className="text-muted-foreground text-sm mt-0.5">Control exchange rates and shipping fees</p>
          </div>
        </div>

        <div className="space-y-6">

          {/* Exchange Rates */}
          <div className="p-6 rounded-2xl bg-card border border-border space-y-4">
            <div className="flex items-center gap-2 mb-2">
              <DollarSign className="h-5 w-5 text-primary" />
              <h2 className="font-semibold">Exchange Rates</h2>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label htmlFor="market_rate">Market Exchange Rate (IQD per $1)</Label>
                <Input
                  id="market_rate"
                  type="number"
                  value={marketRate}
                  onChange={(e) => setMarketRate(e.target.value)}
                  className="text-lg font-bold"
                />
                <p className="text-xs text-muted-foreground">Used to calculate customer price</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="official_rate">Official Exchange Rate (IQD per $1)</Label>
                <Input
                  id="official_rate"
                  type="number"
                  value={officialRate}
                  onChange={(e) => setOfficialRate(e.target.value)}
                  className="text-lg font-bold"
                />
                <p className="text-xs text-muted-foreground">Used to calculate customs deduction</p>
              </div>
            </div>
          </div>

          {/* Shipping & Fees */}
          <div className="p-6 rounded-2xl bg-card border border-border space-y-4">
            <h2 className="font-semibold">Shipping & Fees</h2>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label>Shipping Rate ($ per lb)</Label>
                <Input type="number" step="0.5" value={shippingRate}
                  onChange={(e) => setShippingRate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Minimum Shipping ($)</Label>
                <Input type="number" step="0.5" value={minShipping}
                  onChange={(e) => setMinShipping(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Customs Rate (%)</Label>
                <Input type="number" step="1" value={customsRate}
                  onChange={(e) => setCustomsRate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Service Fee ($)</Label>
                <Input type="number" step="0.5" value={serviceFee}
                  onChange={(e) => setServiceFee(e.target.value)} />
              </div>
            </div>
          </div>

          {/* Live Preview */}
          <div className="p-5 rounded-2xl bg-primary/5 border border-primary/20">
            <div className="flex items-center gap-2 mb-3">
              <RefreshCw className="h-4 w-4 text-primary" />
              <span className="font-medium text-sm">Live Preview — Product $100, 2 lbs</span>
            </div>
            <div className="space-y-1.5 text-sm">
              {[
                ['🛒 Product (market)', `${A.toLocaleString()} IQD`, `$${productUSD} × ${mRate.toLocaleString()}`],
                ['📦 Shipping', `${shippingIQD.toLocaleString()} IQD`, `${weightLbs} lbs × $${sRate} × ${mRate.toLocaleString()}`],
                ['⚙️ Service Fee', `${serviceFeeIQD.toLocaleString()} IQD`, `$${sFee} × ${mRate.toLocaleString()}`],
              ].map(([label, value, detail]) => (
                <div key={label as string} className="flex justify-between">
                  <span className="text-muted-foreground">{label}</span>
                  <div className="text-right">
                    <span>{value}</span>
                    <span className="text-xs text-muted-foreground ml-2">({detail})</span>
                  </div>
                </div>
              ))}

              <div className="border-t pt-2 mt-2 flex justify-between font-bold">
                <span>D — Customer Pays</span>
                <div className="text-right">
                  <p className="text-primary">{Math.round(D).toLocaleString()} IQD</p>
                  <p className="text-xs text-muted-foreground font-normal">${(D / mRate).toFixed(2)} USD</p>
                </div>
              </div>

              <div className="flex justify-between text-muted-foreground">
                <span>E — Official Price</span>
                <span>{Math.round(E).toLocaleString()} IQD</span>
              </div>

              <div className="flex justify-between font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 px-3 py-2 rounded-lg -mx-1">
                <span>🏛️ Customs (D − E)</span>
                <span>{Math.round(customsIQD).toLocaleString()} IQD</span>
              </div>
            </div>
          </div>

          <Button onClick={handleSave} disabled={isSaving} className="w-full gradient-hero border-0" size="lg">
            {isSaving ? (
              <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</>
            ) : (
              <><Save className="h-4 w-4 mr-2" />Save Settings</>
            )}
          </Button>
        </div>
      </div>
    </Layout>
  );
}
