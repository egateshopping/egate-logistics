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

  const [marketRate,   setMarketRate]   = useState('1500');
  const [officialRate, setOfficialRate] = useState('1320');
  const [shippingRate, setShippingRate] = useState('10');
  const [minShipping,  setMinShipping]  = useState('8');
  const [serviceFee,   setServiceFee]   = useState('2');

  useEffect(() => {
    if (!authLoading && (!user || !isAdmin)) { navigate('/'); return; }
    if (isAdmin) fetchSettings();
  }, [user, isAdmin, authLoading]);

  const fetchSettings = async () => {
    const { data } = await supabase.from('app_settings').select('key, value');
    if (data) {
      data.forEach(({ key, value }) => {
        if (key === 'market_rate')          setMarketRate(value);
        if (key === 'official_rate')        setOfficialRate(value);
        if (key === 'shipping_rate_per_lb') setShippingRate(value);
        if (key === 'min_shipping')         setMinShipping(value);
        if (key === 'service_fee')          setServiceFee(value);
      });
    }
    setIsLoading(false);
  };

  const handleSave = async () => {
    setIsSaving(true);
    const rows = [
      { key: 'market_rate',          value: marketRate },
      { key: 'official_rate',        value: officialRate },
      { key: 'shipping_rate_per_lb', value: shippingRate },
      { key: 'min_shipping',         value: minShipping },
      { key: 'service_fee',          value: serviceFee },
    ];
    const { error } = await supabase.from('app_settings').upsert(rows, { onConflict: 'key' });
    setIsSaving(false);
    if (error) { toast.error('Failed to save'); return; }
    toast.success('✅ Settings saved');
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

  // ── معاينة حية — منتج $100، 2 lbs ───────────────────────
  const P  = 100;
  const C  = 2;
  const X  = Number(shippingRate);
  const MR = Number(marketRate);
  const OR = Number(officialRate);
  const SF = Number(serviceFee);

  const A  = P * MR;
  const B  = P * OR;
  const D  = (A * 1.1) + (C * X * MR)  + (SF * MR);
  const E  = (B * 1.1) + (C * X * OR)  + (SF * OR);
  const customs = Math.round(D - E);

  return (
    <Layout>
      <div className="container py-8 max-w-2xl">
        <Button variant="ghost" onClick={() => navigate('/admin')} className="mb-6">
          <ArrowLeft className="h-4 w-4 mr-2" />Back to Admin
        </Button>

        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
            <Settings className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-display font-semibold">Pricing Settings</h1>
            <p className="text-muted-foreground text-sm">Exchange rates and shipping fees</p>
          </div>
        </div>

        <div className="space-y-6">

          {/* أسعار الصرف */}
          <div className="p-6 rounded-2xl bg-card border border-border space-y-5">
            <div className="flex items-center gap-2">
              <DollarSign className="h-5 w-5 text-primary" />
              <h2 className="font-semibold">Exchange Rates</h2>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>
                  سعر السوق
                  <span className="text-xs text-muted-foreground ml-2">(Market Rate)</span>
                </Label>
                <Input type="number" value={marketRate}
                  onChange={e => setMarketRate(e.target.value)} />
                <p className="text-xs text-muted-foreground">
                  ما يحسب عليه سعر الزبون — الآن: ${1} = {Number(marketRate).toLocaleString()} IQD
                </p>
              </div>

              <div className="space-y-2">
                <Label>
                  السعر الرسمي
                  <span className="text-xs text-muted-foreground ml-2">(Official Rate)</span>
                </Label>
                <Input type="number" value={officialRate}
                  onChange={e => setOfficialRate(e.target.value)} />
                <p className="text-xs text-muted-foreground">
                  يستخدم لحساب الجمارك — الآن: ${1} = {Number(officialRate).toLocaleString()} IQD
                </p>
              </div>
            </div>
          </div>

          {/* الشحن والرسوم */}
          <div className="p-6 rounded-2xl bg-card border border-border space-y-4">
            <h2 className="font-semibold">Shipping & Fees</h2>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1">
                <Label className="text-xs">Shipping ($ / lb)</Label>
                <Input type="number" step="0.5" value={shippingRate}
                  onChange={e => setShippingRate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Min Shipping ($)</Label>
                <Input type="number" step="0.5" value={minShipping}
                  onChange={e => setMinShipping(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Service Fee ($)</Label>
                <Input type="number" step="0.5" value={serviceFee}
                  onChange={e => setServiceFee(e.target.value)} />
              </div>
            </div>
          </div>

          {/* معاينة حية */}
          <div className="p-5 rounded-2xl bg-primary/5 border border-primary/20">
            <div className="flex items-center gap-2 mb-4">
              <RefreshCw className="h-4 w-4 text-primary" />
              <span className="font-medium text-sm">Live Preview — Product $100, 2 lbs</span>
            </div>

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">A = $100 × {MR.toLocaleString()} (سعر السوق)</span>
                <span className="font-medium">{A.toLocaleString()} IQD</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">شحن ({C} lbs × ${X} × {MR.toLocaleString()})</span>
                <span>{(C * X * MR).toLocaleString()} IQD</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">رسوم خدمة (${SF} × {MR.toLocaleString()})</span>
                <span>{(SF * MR).toLocaleString()} IQD</span>
              </div>

              <div className="border-t pt-2 flex justify-between font-semibold text-primary">
                <span>D = ما يدفعه الزبون</span>
                <span>{Math.round(D).toLocaleString()} IQD</span>
              </div>

              <div className="border-t pt-2 mt-1 space-y-1 text-muted-foreground text-xs">
                <div className="flex justify-between">
                  <span>B = $100 × {OR.toLocaleString()} (رسمي)</span>
                  <span>{B.toLocaleString()} IQD</span>
                </div>
                <div className="flex justify-between">
                  <span>E = السعر الرسمي الكامل</span>
                  <span>{Math.round(E).toLocaleString()} IQD</span>
                </div>
              </div>

              <div className="flex justify-between font-semibold text-warning mt-2 p-2 bg-warning/10 rounded-lg">
                <span>الجمارك = D - E</span>
                <span>{customs.toLocaleString()} IQD</span>
              </div>

              <div className="flex justify-between text-xs text-muted-foreground border-t pt-2">
                <span>بالدولار (D ÷ {MR})</span>
                <span>${(D / MR).toFixed(2)}</span>
              </div>
            </div>
          </div>

          <Button onClick={handleSave} disabled={isSaving} className="w-full gradient-hero border-0" size="lg">
            {isSaving
              ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</>
              : <><Save className="h-4 w-4 mr-2" />Save Settings</>}
          </Button>
        </div>
      </div>
    </Layout>
  );
}
