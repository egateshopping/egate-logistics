import { productHref } from '@/lib/links';
import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  Package,
  MessageCircle,
  User,
  ChevronDown,
  ChevronUp,
  DollarSign,
  ExternalLink,
  Wand2,
  Loader2,
  Truck,
  MapPin,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase";
import { Stepper } from "@/components/staff/Stepper";
import { ORDER_STEPS, orderStepIndex } from "@/components/staff/stages";
import { toast } from "sonner";
import type { Order, OrderStatus, Profile } from "@/lib/supabase";
import { getStatusLabel } from "@/lib/supabase";
import { useAppSettings } from "@/hooks/useAppSettings";
import { useLanguage } from "@/contexts/LanguageContext";
import { loadCountries, findCountry, type CountryRow } from "@/hooks/useCurrency";
import { stageOf } from "@/components/staff/stages";

interface AdminOrderCardProps {
  order: Order;
  profile?: Profile;
  onUpdate: () => void;
}

const orderStatuses: OrderStatus[] = [
  "pending_payment",
  "payment_received",
  "purchasing",
  "purchased",
  "domestic_shipping",
  "at_warehouse",
  "international_shipping",
  "customs",
  "out_for_delivery",
  "delivered",
  "under_investigation",
  "cancelled",
];

const DOMESTIC_CARRIERS = ["UPS", "FedEx", "USPS", "DHL", "OnTrac", "Royal Mail", "Aramex", "Other"];
const INTERNATIONAL_CARRIERS = ["DHL", "FedEx", "Aramex", "UPS", "Other"];

const SHIPPING_RATE = 10;
const MIN_SHIPPING = 8;
const CUSTOMS_RATE = 0.1;
const SERVICE_FEE = 2;
const USD_TO_AED = 3.67;

export function AdminOrderCard({ order, profile, onUpdate }: AdminOrderCardProps) {
  const { settings } = useAppSettings();
  const ar = useLanguage().lang === "ar";
  const [countries, setCountries] = useState<CountryRow[]>([]);
  useEffect(() => { loadCountries().then(setCountries); }, []);
  // the customer's own currency for the price message (falls back to dollars only)
  const custCountry = findCountry(countries, (profile as { country?: string } | undefined)?.country);
  const localText = (usd: number) => {
    if (!custCountry) return "";
    let n = usd * Number(custCountry.usd_rate);
    if (custCountry.round_to) n = Math.ceil(n / Number(custCountry.round_to)) * Number(custCountry.round_to);
    return ` (${n.toLocaleString("en-US", { minimumFractionDigits: custCountry.decimals, maximumFractionDigits: custCountry.decimals })} ${custCountry.currency})`;
  };
  // what the team does next with this order, in plain words
  const NEXT: Record<string, [string, string]> = {
    price: ["Next: set the price and send it to the customer", "التالي: ضع السعر وأرسله للعميل"],
    payment: ["Next: confirm the payment when it arrives", "التالي: أكّد الدفع عند وصوله"],
    buy: ["Next: buy from the store and add the US tracking number", "التالي: اشترِ من المتجر وأضف رقم التتبع الأمريكي"],
    inbound: ["Next: receive it at the warehouse, weigh and measure", "التالي: استلمه في المخزن ثم زِنه وقِسه"],
    warehouse: ["Next: add it to a shipment and send the tracking", "التالي: أضفه إلى شحنة وأرسل رقم التتبع"],
    transit: ["Next: follow the tracking until delivery", "التالي: تابع التتبع حتى التسليم"],
    issues: ["Next: review the customer's report", "التالي: راجع بلاغ العميل"],
  };
  const next = NEXT[stageOf(order)];
  const [isOpen, setIsOpen] = useState(false);
  const [isPricingDialogOpen, setIsPricingDialogOpen] = useState(false);
  const [isTrackingDialogOpen, setIsTrackingDialogOpen] = useState(false);
  const [isPaymentDialogOpen, setIsPaymentDialogOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // weighed and measured at the warehouse: saved to product memory so the same product is priced exactly next time
  const [measuredAtWarehouse, setMeasuredAtWarehouse] = useState(false);
  const [isFetchingImage, setIsFetchingImage] = useState(false);
  const [isLoyalLoading, setIsLoyalLoading] = useState(false);
  const [isDelayDialogOpen, setIsDelayDialogOpen] = useState(false);
  const [delayReason, setDelayReason] = useState('');

  const isLoyal = (profile as any)?.is_loyal;

  const [pricing, setPricing] = useState({
    base_item_cost: Number(order.base_item_cost) || 0,
    international_shipping: Number(order.international_shipping) || 0,
    customs: Number(order.customs) || 0,
    weight_lbs: Number(order.weight_lbs) || 0,
    length_in: Number(order.length_in) || 0,
    width_in: Number(order.width_in) || 0,
    height_in: Number(order.height_in) || 0,
  });
  const [productImageUrl, setProductImageUrl] = useState(order.product_image || "");

  // Payment state
  const [depositPaid, setDepositPaid] = useState(Number((order as any).deposit_paid) || 0);
  const [paymentNotes, setPaymentNotes] = useState((order as any).payment_notes || "");

  // Tracking state
  const [domesticTracking, setDomesticTracking] = useState((order as any).domestic_tracking || "");
  const [domesticCarrier, setDomesticCarrier] = useState((order as any).domestic_carrier || "");
  const [internationalTracking, setInternationalTracking] = useState((order as any).international_tracking || "");
  const [internationalCarrier, setInternationalCarrier] = useState((order as any).international_carrier || "");
  const [eta, setEta] = useState(order.eta || "");

  // Package code state
  const [packageCode, setPackageCode] = useState((order as any).package_code || "");
  const [isSavingCode, setIsSavingCode] = useState(false);

  const handleSavePackageCode = async () => {
    setIsSavingCode(true);
    const { error } = await supabase
      .from("orders")
      .update({ package_code: packageCode || null } as any)
      .eq("id", order.id);
    setIsSavingCode(false);
    if (error) {
      toast.error("Failed to save package code");
      return;
    }
    toast.success("✅ Package code saved");
    onUpdate();
  };

  const calcPricing = () => {
    const vol = (pricing.length_in * pricing.width_in * pricing.height_in) / 139;
    const chargeable = Math.max(pricing.weight_lbs, vol);
    const shipping = chargeable < 0.5 ? MIN_SHIPPING : parseFloat((chargeable * SHIPPING_RATE).toFixed(2));
    const customs = parseFloat((pricing.base_item_cost * CUSTOMS_RATE).toFixed(2));
    const total = pricing.base_item_cost + shipping + customs + SERVICE_FEE;
    const remaining = Math.max(0, total - depositPaid);
    return {
      shipping: parseFloat(shipping.toFixed(2)),
      customs: parseFloat(customs.toFixed(2)),
      total: parseFloat(total.toFixed(2)),
      totalAED: parseFloat((total * USD_TO_AED).toFixed(2)),
      chargeable: parseFloat(chargeable.toFixed(2)),
      remaining: parseFloat(remaining.toFixed(2)),
    };
  };

  useEffect(() => {
    const { shipping, customs } = calcPricing();
    setPricing((prev) => ({ ...prev, international_shipping: shipping, customs }));
  }, [pricing.weight_lbs, pricing.length_in, pricing.width_in, pricing.height_in, pricing.base_item_cost]);

  const handleStatusChange = async (newStatus: OrderStatus) => {
    const { error } = await supabase.from("orders").update({ status: newStatus }).eq("id", order.id);
    if (error) {
      toast.error("Failed to update status");
      return;
    }
    toast.success("Status updated");
    onUpdate();
  };

  const handleAutoFetch = async () => {
    if (!order.product_url) {
      toast.error("No product URL");
      return;
    }
    setIsFetchingImage(true);
    try {
      const { data, error } = await supabase.functions.invoke("fetch-metadata", { body: { url: order.product_url } });
      if (!error && data?.image) {
        setProductImageUrl(data.image);
        toast.success("✅ Image fetched");
      }
    } catch {
      toast.error("Failed to fetch");
    } finally {
      setIsFetchingImage(false);
    }
  };

  const handleSavePricing = async () => {
    setIsSaving(true);
    const { shipping, customs, total, chargeable, remaining } = calcPricing();
    const { error } = await supabase
      .from("orders")
      .update({
        base_item_cost: pricing.base_item_cost,
        international_shipping: shipping,
        customs,
        weight_lbs: pricing.weight_lbs,
        length_in: pricing.length_in,
        width_in: pricing.width_in,
        height_in: pricing.height_in,
        chargeable_weight: chargeable,
        total_amount: total,
        product_image: productImageUrl || null,
        status: "pending_payment",
      })
      .eq("id", order.id);
    if (!error && measuredAtWarehouse && order.quantity === 1 && pricing.weight_lbs > 0) {
      const { error: memoryError } = await supabase.from("product_memory").upsert({
        url: order.product_url,
        product_title: order.product_title,
        image_url: productImageUrl || order.product_image || null,
        price: pricing.base_item_cost || null,
        weight: pricing.weight_lbs,
        length_in: pricing.length_in || null,
        width_in: pricing.width_in || null,
        height_in: pricing.height_in || null,
        source: "warehouse",
        measured_at: new Date().toISOString(),
        order_id: order.id,
      } as any, { onConflict: "url_key" });
      if (memoryError) toast.error("Pricing saved, but the measured weight was not saved to product memory");
      else toast.success("📦 Measured weight saved: this product will be priced exactly next time");
    }
    setIsSaving(false);
    if (error) {
      toast.error("Failed to save");
      return;
    }
    toast.success("✅ Pricing saved");
    setIsPricingDialogOpen(false);
    onUpdate();
  };

  const handleSavePayment = async () => {
    setIsSaving(true);
    const { total, remaining } = calcPricing();
    const { error } = await supabase
      .from("orders")
      .update({
        deposit_paid: depositPaid,
        remaining_amount: remaining,
        payment_notes: paymentNotes || null,
        status: depositPaid > 0 ? "payment_received" : order.status,
      } as any)
      .eq("id", order.id);
    setIsSaving(false);
    if (error) {
      toast.error("Failed to save payment");
      return;
    }
    toast.success(`✅ Deposit $${depositPaid} saved — Remaining: $${remaining}`);
    setIsPaymentDialogOpen(false);
    onUpdate();
  };

  const handleSaveTracking = async () => {
    setIsSaving(true);
    const { error } = await supabase
      .from("orders")
      .update({
        domestic_tracking: domesticTracking || null,
        domestic_carrier: domesticCarrier || null,
        international_tracking: internationalTracking || null,
        international_carrier: internationalCarrier || null,
        eta: eta || null,
      })
      .eq("id", order.id);
    setIsSaving(false);
    if (error) {
      toast.error("Failed to save tracking");
      return;
    }
    toast.success("✅ Tracking saved");
    setIsTrackingDialogOpen(false);
    onUpdate();
  };

  // إرسال إشعار تأخير عبر WhatsApp — #15
  const sendDelayNotification = () => {
    if (!profile?.phone) { toast.error('No phone number'); return; }
    const phone = profile.phone.replace(/[^0-9]/g, '');
    const name = profile.full_name || 'Customer';
    const orderId = `#${order.id.slice(0, 8).toUpperCase()}`;
    const reason = delayReason || 'customs or logistics';
    const msg = `Hi ${name} 👋\n\nWe wanted to update you on your order ${orderId}.\n\nUnfortunately, your order has been slightly delayed due to ${reason}.\n\nWe apologize for the inconvenience and will keep you updated.\n\nThank you for your patience 🙏\nEgate Shopping`;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank');
    setIsDelayDialogOpen(false);
    setDelayReason('');
    toast.success('Delay notification sent via WhatsApp');
  };

  // ترفيع العميل إلى Loyal
  const handleToggleLoyalty = async () => {
    if (!profile) return;
    setIsLoyalLoading(true);
    const newStatus = !isLoyal;
    const { error } = await supabase
      .from("profiles")
      .update({ is_loyal: newStatus } as any)
      .eq("user_id", order.user_id);
    setIsLoyalLoading(false);
    if (error) {
      toast.error("Failed to update");
      return;
    }
    toast.success(newStatus ? "⭐ Customer upgraded to Loyal!" : "Customer set to Standard");
    onUpdate();
  };

  // إرسال WhatsApp مع تفاصيل السعر
  const openWhatsApp = (type: "status" | "price" | "tracking") => {
    if (!profile?.phone) {
      toast.error("No phone number");
      return;
    }
    const { total, remaining } = calcPricing();
    const name = profile.full_name || "Customer";
    const orderId = `#${order.id.slice(0, 8).toUpperCase()}`;
    const phone = profile.phone.replace(/[^0-9]/g, "");

    let msg = "";

    if (type === "price") {
      msg =
        `Hi ${name} 👋\n\nYour order ${orderId} is ready!\n\n` +
        `🛒 Product: ${order.product_title || "Your Order"}\n` +
        `💰 Total: $${total}${localText(total)}\n` +
        (depositPaid > 0 ? `✅ Deposit Paid: $${depositPaid}\n💳 Remaining: $${remaining}\n` : "") +
        `\nPlease confirm to proceed. Thank you! 🙏\nEgate International`;
    } else if (type === "tracking") {
      msg = `Hi ${name} 👋\n\nYour order ${orderId} has shipped! ✈️\n\n`;
      if (domesticTracking) msg += `📦 Domestic: ${domesticCarrier} — ${domesticTracking}\n`;
      if (internationalTracking) msg += `✈️ International: ${internationalCarrier} — ${internationalTracking}\n`;
      if (eta) msg += `📅 Expected: ${eta}\n`;
      msg += `\nTrack at: https://www.17track.net\nEgate International`;
    } else {
      msg = `Hi ${name} 👋\n\nUpdate on your order ${orderId}:\nStatus: ${getStatusLabel(order.status)}\n\nThank you for choosing Egate International!`;
    }

    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank");
  };

  const { shipping, customs, total, chargeable, remaining } = calcPricing();
  const depositPaidSaved = Number((order as any).deposit_paid) || 0;
  const remainingSaved = Number((order as any).remaining_amount) || 0;

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <div className="p-4 rounded-2xl bg-card border border-border">
        <div className="flex flex-col sm:flex-row gap-4">
          {/* صورة المنتج */}
          <div className="h-16 w-16 shrink-0 rounded-xl bg-muted overflow-hidden flex items-center justify-center">
            {order.product_image ? (
              <img
                src={order.product_image}
                alt={order.product_title || "Product"}
                className="h-full w-full object-cover"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              <Package className="h-8 w-8 text-muted-foreground" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div>
                <h3 className="font-medium">#{order.id.slice(0, 8).toUpperCase()}</h3>
                <p className="text-sm text-muted-foreground truncate max-w-xs">
                  {order.product_title || order.product_url}
                </p>
              </div>
              <Select value={order.status} onValueChange={handleStatusChange}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {orderStatuses.map((status) => (
                    <SelectItem key={status} value={status}>
                      {getStatusLabel(status)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* معلومات العميل */}
            {profile && (
              <div className="flex flex-wrap items-center gap-2 text-sm mb-2">
                <Link
                  to={`/admin/customer/${order.user_id}`}
                  className="flex items-center gap-1 text-primary hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  <User className="h-3 w-3" />
                  <strong>{profile.full_name}</strong>
                </Link>
                {isLoyal && (
                  <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/30 text-xs">
                    <Star className="h-3 w-3 mr-1" />
                    Loyal
                  </Badge>
                )}
                {!profile.is_verified && (
                  <Badge variant="outline" className="text-warning border-warning/50 text-xs">
                    Unverified
                  </Badge>
                )}
              </div>
            )}

            {next && (
              <p className="mb-2 text-sm font-medium text-primary">{ar ? next[1] : next[0]}</p>
            )}

            {/* where the order is in its journey */}
            {order.status !== 'cancelled' && order.status !== 'under_investigation' && (
              <div className="mb-3 max-w-xl">
                <Stepper steps={ORDER_STEPS.map((x) => (document.documentElement.lang === 'ar' ? x.ar : x.en))}
                  current={Math.max(0, orderStepIndex(order.status))} />
              </div>
            )}

            {/* تفاصيل الطلب */}
            <div className="flex flex-wrap gap-3 p-2 bg-muted/50 rounded-lg text-sm mb-3">
              {order.color && (
                <span>
                  <strong className="text-primary">Color:</strong> {order.color}
                </span>
              )}
              {order.size && (
                <span>
                  <strong className="text-primary">Size:</strong> {order.size}
                </span>
              )}
              <span>
                Qty: <strong>{order.quantity}</strong>
              </span>
              {(order as any).package_code && (
                <span>
                  <strong className="text-primary">📦 Code:</strong> {(order as any).package_code}
                </span>
              )}
              {order.special_notes && (
                <span className="text-warning">
                  <strong>Notes:</strong> {order.special_notes}
                </span>
              )}
              {depositPaidSaved > 0 && (
                <span className="text-success">
                  <strong>Deposit:</strong> ${depositPaidSaved} | <strong>Remaining:</strong> ${remainingSaved}
                </span>
              )}
            </div>

            {/* Package Code Input - shown for at_warehouse status */}
            {['at_warehouse', 'international_shipping', 'customs', 'out_for_delivery', 'delivered'].includes(order.status || '') && (
              <div className="flex items-center gap-2 mb-3">
                <Input
                  value={packageCode}
                  onChange={(e) => setPackageCode(e.target.value.toUpperCase())}
                  placeholder="Enter package code (e.g. ERM)"
                  className="max-w-[200px] h-8 text-sm font-mono"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleSavePackageCode}
                  disabled={isSavingCode || packageCode === ((order as any).package_code || "")}
                  className="h-8"
                >
                  {isSavingCode ? <Loader2 className="h-3 w-3 animate-spin" /> : "Save Code"}
                </Button>
              </div>
            )}

            {/* أزرار الإجراءات */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* Set Price */}
              <Dialog open={isPricingDialogOpen} onOpenChange={setIsPricingDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="gradient-accent border-0">
                    <DollarSign className="h-4 w-4 mr-1" />
                    {ar ? "التسعير" : "Set price"}
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>Set Order Price</DialogTitle>
                    <DialogDescription>Order #{order.id.slice(0, 8).toUpperCase()}</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        className="flex-1 justify-start gap-2 text-primary"
                        onClick={() => window.open(order.product_url, "_blank")}
                      >
                        <ExternalLink className="h-4 w-4" />
                        Open Product Link
                      </Button>
                      <Button variant="outline" onClick={handleAutoFetch} disabled={isFetchingImage}>
                        {isFetchingImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                        Auto
                      </Button>
                    </div>

                    <div className="space-y-2">
                      <Label>Product Image URL</Label>
                      <div className="flex gap-2">
                        <Input
                          value={productImageUrl}
                          onChange={(e) => setProductImageUrl(e.target.value)}
                          placeholder="https://..."
                          className="flex-1"
                        />
                        <div className="h-12 w-12 shrink-0 rounded-lg border bg-muted overflow-hidden flex items-center justify-center">
                          {productImageUrl ? (
                            <img
                              src={productImageUrl}
                              alt="Preview"
                              className="h-full w-full object-cover"
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = "none";
                              }}
                            />
                          ) : (
                            <Package className="h-5 w-5 text-muted-foreground" />
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label>Product Price $</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={pricing.base_item_cost}
                        onChange={(e) =>
                          setPricing((prev) => ({ ...prev, base_item_cost: parseFloat(e.target.value) || 0 }))
                        }
                        placeholder="0.00"
                      />
                    </div>

                    <div className="space-y-2 p-3 bg-muted/30 rounded-lg border">
                      <Label className="text-sm font-medium">⚖️ Weight & Dimensions</Label>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">Weight (lbs)</Label>
                          <Input
                            type="number"
                            step="0.1"
                            min="0"
                            value={pricing.weight_lbs || ""}
                            onChange={(e) =>
                              setPricing((prev) => ({ ...prev, weight_lbs: parseFloat(e.target.value) || 0 }))
                            }
                            placeholder="0.0"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">Chargeable</Label>
                          <div className="h-9 flex items-center px-3 bg-primary/10 rounded-md border border-primary/20">
                            <span className="font-semibold text-primary text-sm">{chargeable} lbs</span>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {["length_in", "width_in", "height_in"].map((dim, i) => (
                          <div key={dim} className="space-y-1">
                            <Label className="text-xs text-muted-foreground">{["L", "W", "H"][i]} (in)</Label>
                            <Input
                              type="number"
                              step="0.1"
                              min="0"
                              value={(pricing as any)[dim] || ""}
                              onChange={(e) =>
                                setPricing((prev) => ({ ...prev, [dim]: parseFloat(e.target.value) || 0 }))
                              }
                              placeholder="0"
                            />
                          </div>
                        ))}
                      </div>
                      <label className="flex items-start gap-2 pt-1 text-xs cursor-pointer">
                        <Checkbox
                          checked={measuredAtWarehouse}
                          disabled={order.quantity !== 1}
                          onCheckedChange={(v) => setMeasuredAtWarehouse(v === true)}
                        />
                        <span>
                          Weighed and measured at the warehouse — save to product memory
                          {order.quantity !== 1 && <span className="block text-muted-foreground">Only for single-item orders, so the weight is per unit</span>}
                        </span>
                      </label>
                    </div>

                    <div className="space-y-2 p-3 bg-muted/30 rounded-lg border">
                      <Label className="text-sm font-medium">💰 Price Breakdown</Label>
                      {[
                        ["🛒 Product Price", `$${pricing.base_item_cost.toFixed(2)}`],
                        [`✈️ Shipping (${chargeable} lbs × $10)`, `$${shipping}`],
                        ["🏛️ Customs (10%)", `$${customs}`],
                        ["⚙️ Service Fee", `$${SERVICE_FEE}`],
                      ].map(([label, value]) => (
                        <div key={label} className="flex justify-between text-sm">
                          <span className="text-muted-foreground">{label}</span>
                          <span className="font-medium">{value}</span>
                        </div>
                      ))}
                      <div className="border-t pt-2 flex justify-between items-center">
                        <span className="font-semibold">Total</span>
                        <div className="text-right">
                          <p className="font-semibold text-lg text-primary">${total}</p>
                          {custCountry && <p className="text-xs text-muted-foreground">{localText(total).replace(/[()]/g, "").trim()}</p>}
                        </div>
                      </div>
                      {/* IQD breakdown */}
                      <div className="border-t pt-2 mt-1 space-y-1.5">
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">💱 Price in IQD (market)</span>
                          <span className="font-semibold text-primary">{Math.round(total * settings.marketRate).toLocaleString()} IQD</span>
                        </div>
                        <div className="flex justify-between text-sm font-medium bg-amber-500/10 text-amber-700 dark:text-amber-400 px-2 py-1.5 rounded-lg">
                          <span>🏛️ Customs (IQD)</span>
                          <span>{Math.round(total * settings.marketRate - total * settings.officialRate).toLocaleString()} IQD</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setIsPricingDialogOpen(false)}>
                      Cancel
                    </Button>
                    <Button onClick={handleSavePricing} disabled={isSaving} className="gradient-accent border-0">
                      {isSaving ? "Saving..." : "Save & Set Pending"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {/* Deposit / Payment */}
              <Dialog open={isPaymentDialogOpen} onOpenChange={setIsPaymentDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    {ar ? "الدفعة" : "Payment"}
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-sm">
                  <DialogHeader>
                    <DialogTitle>Record Deposit</DialogTitle>
                    <DialogDescription>
                      Order #{order.id.slice(0, 8).toUpperCase()} — Total: ${total}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <div className="space-y-1">
                      <Label>Deposit Received $</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={depositPaid}
                        onChange={(e) => setDepositPaid(parseFloat(e.target.value) || 0)}
                        placeholder="0.00"
                      />
                    </div>
                    <div className="p-3 bg-muted/30 rounded-lg space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Total Amount</span>
                        <span className="font-medium">${total}</span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Deposit Paid</span>
                        <span className="font-medium text-success">${depositPaid}</span>
                      </div>
                      <div className="flex justify-between text-sm border-t pt-2">
                        <span className="font-semibold">Remaining on Delivery</span>
                        <span className="font-semibold text-warning">${remaining}</span>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label>Payment Notes</Label>
                      <Input
                        value={paymentNotes}
                        onChange={(e) => setPaymentNotes(e.target.value)}
                        placeholder="e.g., Paid via bank transfer..."
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setIsPaymentDialogOpen(false)}>
                      Cancel
                    </Button>
                    <Button onClick={handleSavePayment} disabled={isSaving} className="gradient-hero border-0">
                      {isSaving ? "Saving..." : "Save Payment"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {/* Tracking */}
              <Dialog open={isTrackingDialogOpen} onOpenChange={setIsTrackingDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    <Truck className="h-4 w-4 mr-1" />
                    {ar ? "التتبع" : "Tracking"}
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>Tracking Numbers</DialogTitle>
                    <DialogDescription>Order #{order.id.slice(0, 8).toUpperCase()}</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-5 py-4">
                    <div className="space-y-3 p-3 bg-muted/30 rounded-lg border">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-primary" />
                        <Label className="font-medium">📦 Domestic Tracking</Label>
                      </div>
                      <p className="text-xs text-muted-foreground">From seller → Our Warehouse</p>
                      <Select value={domesticCarrier} onValueChange={setDomesticCarrier}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select carrier..." />
                        </SelectTrigger>
                        <SelectContent>
                          {DOMESTIC_CARRIERS.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        value={domesticTracking}
                        onChange={(e) => setDomesticTracking(e.target.value)}
                        placeholder="e.g., 1Z999AA10123456784"
                      />
                    </div>

                    <div className="space-y-3 p-3 bg-muted/30 rounded-lg border">
                      <div className="flex items-center gap-2">
                        <Truck className="h-4 w-4 text-primary" />
                        <Label className="font-medium">✈️ International Tracking</Label>
                      </div>
                      <p className="text-xs text-muted-foreground">From Our Warehouse → Customer</p>
                      <Select value={internationalCarrier} onValueChange={setInternationalCarrier}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select carrier..." />
                        </SelectTrigger>
                        <SelectContent>
                          {INTERNATIONAL_CARRIERS.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        value={internationalTracking}
                        onChange={(e) => setInternationalTracking(e.target.value)}
                        placeholder="e.g., JD014600006261234567"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label>Expected Delivery Date</Label>
                      <Input type="date" value={eta} onChange={(e) => setEta(e.target.value)} />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setIsTrackingDialogOpen(false)}>
                      Cancel
                    </Button>
                    <Button onClick={handleSaveTracking} disabled={isSaving} className="gradient-hero border-0">
                      {isSaving ? "Saving..." : "Save Tracking"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {/* WhatsApp */}
              {profile?.phone && (
                <div className="flex gap-1">
                  <Button size="sm" variant="outline"
                    className="h-8 gap-1.5 border-success/40 text-success hover:text-success"
                    onClick={() => openWhatsApp("price")}>
                    <MessageCircle className="h-4 w-4" />{ar ? "إرسال السعر" : "Send price"}
                  </Button>
                  <Button size="sm" variant="outline"
                    className="h-8 gap-1.5 border-success/40 text-success hover:text-success"
                    onClick={() => openWhatsApp("tracking")}>
                    <MessageCircle className="h-4 w-4" />{ar ? "إرسال التتبع" : "Send tracking"}
                  </Button>
                  {/* زر إشعار التأخير — #15 */}
                  <Dialog open={isDelayDialogOpen} onOpenChange={setIsDelayDialogOpen}>
                    <DialogTrigger asChild>
                      <Button size="sm" variant="outline"
                        className="h-8 gap-1.5 border-warning/40 text-warning hover:text-warning">
                        <MessageCircle className="h-4 w-4" />{ar ? "إشعار تأخير" : "Delay notice"}
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="sm:max-w-sm">
                      <DialogHeader>
                        <DialogTitle>Send Delay Notification</DialogTitle>
                        <DialogDescription>
                          Notify {profile.full_name} about order delay via WhatsApp
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-3 py-3">
                        <Label>Reason for delay (optional)</Label>
                        <Input
                          value={delayReason}
                          onChange={(e) => setDelayReason(e.target.value)}
                          placeholder="e.g., customs clearance, weather conditions..."
                        />
                        <div className="p-3 bg-muted/30 rounded-lg text-xs text-muted-foreground">
                          A WhatsApp message will open with a pre-written delay notification for this customer.
                        </div>
                      </div>
                      <DialogFooter>
                        <Button variant="outline" onClick={() => setIsDelayDialogOpen(false)}>Cancel</Button>
                        <Button onClick={sendDelayNotification} className="bg-warning text-warning-foreground hover:bg-warning/90 border-0">
                          <MessageCircle className="h-4 w-4 mr-2" />
                          Send via WhatsApp
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
              )}

              {/* Loyal Toggle */}
              <Button
                size="sm"
                variant="ghost"
                className={isLoyal ? "text-yellow-600 hover:text-yellow-700" : "text-muted-foreground"}
                onClick={handleToggleLoyalty}
                disabled={isLoyalLoading}
                title={isLoyal ? "Remove Loyal Status" : "Set as Loyal Customer"}
              >
                {isLoyalLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Star className="h-4 w-4" />}
              </Button>

              {/* السعر */}
              {order.total_amount > 0 && (
                <Badge variant="outline" className="text-primary border-primary/30">
                  ${Number(order.total_amount).toFixed(2)}
                </Badge>
              )}

              {/* رقم التتبع */}
              {(order as any).international_tracking && (
                <Badge variant="outline" className="text-success border-success/30 text-xs">
                  ✈️ {(order as any).international_carrier} — {(order as any).international_tracking}
                </Badge>
              )}
            </div>
          </div>

          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm">
              {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </Button>
          </CollapsibleTrigger>
        </div>

        <CollapsibleContent className="mt-4 pt-4 border-t border-border space-y-4">
          <div>
            <Label className="text-xs text-muted-foreground">Product URL</Label>
            <a
              href={productHref(order.product_url) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 text-sm text-primary hover:underline truncate"
            >
              {order.product_url}
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 bg-muted/30 rounded-lg">
              <Label className="text-xs text-muted-foreground">📦 Domestic</Label>
              <p className="text-sm font-medium mt-1">
                {(order as any).domestic_carrier || "—"}{" "}
                {(order as any).domestic_tracking ? `· ${(order as any).domestic_tracking}` : ""}
              </p>
            </div>
            <div className="p-3 bg-muted/30 rounded-lg">
              <Label className="text-xs text-muted-foreground">✈️ International</Label>
              <p className="text-sm font-medium mt-1">
                {(order as any).international_carrier || "—"}{" "}
                {(order as any).international_tracking ? `· ${(order as any).international_tracking}` : ""}
              </p>
            </div>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
