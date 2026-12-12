// The order journey grouped into the stages the team works in, and the shipment steps.
// One source for the overview queues, the order tabs, the warehouse tabs and the steppers.

export type Lang = 'en' | 'ar';
export type StageKey = 'price' | 'payment' | 'buy' | 'inbound' | 'warehouse' | 'transit' | 'delivered' | 'issues' | 'cancelled';

type O = { status: string; total_amount?: number | string | null; shipment_id?: string | null };

export const STAGES: { key: StageKey; en: string; ar: string; hint_en: string; hint_ar: string; tone: string }[] = [
  { key: 'price', en: 'Needs a price', ar: 'بانتظار التسعير', hint_en: 'New orders with no price yet', hint_ar: 'طلبات جديدة لم تُسعَّر', tone: 'warning' },
  { key: 'payment', en: 'Awaiting payment', ar: 'بانتظار الدفع', hint_en: 'Priced, the customer has not paid', hint_ar: 'سُعّرت ولم يدفع العميل', tone: 'warning' },
  { key: 'buy', en: 'To buy', ar: 'للشراء', hint_en: 'Paid, buy from the store', hint_ar: 'مدفوعة، تُشترى من المتجر', tone: 'primary' },
  { key: 'inbound', en: 'On the way to warehouse', ar: 'في الطريق إلى المخزن', hint_en: 'Bought, travelling inside the US', hint_ar: 'اشتُريت وتُشحن داخل أمريكا', tone: 'primary' },
  { key: 'warehouse', en: 'At warehouse', ar: 'في المخزن', hint_en: 'Weigh, measure and ship', hint_ar: 'وزن وقياس وشحن', tone: 'primary' },
  { key: 'transit', en: 'In transit', ar: 'في الطريق للعميل', hint_en: 'Flying, in customs or out for delivery', hint_ar: 'في الطيران أو الجمارك أو قيد التوصيل', tone: 'primary' },
  { key: 'delivered', en: 'Delivered', ar: 'تم التسليم', hint_en: 'Completed', hint_ar: 'مكتملة', tone: 'success' },
  { key: 'issues', en: 'Issues', ar: 'مشكلات', hint_en: 'Under investigation', hint_ar: 'قيد المراجعة', tone: 'destructive' },
  { key: 'cancelled', en: 'Cancelled', ar: 'ملغاة', hint_en: 'Cancelled orders', hint_ar: 'طلبات ملغاة', tone: 'muted' },
];

export function stageOf(o: O): StageKey {
  switch (o.status) {
    case 'pending_payment': return Number(o.total_amount) > 0 ? 'payment' : 'price';
    case 'payment_received': case 'purchasing': return 'buy';
    case 'purchased': case 'domestic_shipping': return 'inbound';
    case 'at_warehouse': return 'warehouse';
    case 'international_shipping': case 'customs': case 'out_for_delivery': return 'transit';
    case 'delivered': return 'delivered';
    case 'under_investigation': return 'issues';
    case 'cancelled': return 'cancelled';
    default: return 'price';
  }
}

export const stageLabel = (k: StageKey, lang: Lang) => {
  const s = STAGES.find((x) => x.key === k)!;
  return lang === 'ar' ? s.ar : s.en;
};

// the customer-facing journey, used by the order stepper
export const ORDER_STEPS: { statuses: string[]; en: string; ar: string }[] = [
  { statuses: ['pending_payment'], en: 'Ordered', ar: 'تم الطلب' },
  { statuses: ['payment_received', 'purchasing'], en: 'Paid', ar: 'تم الدفع' },
  { statuses: ['purchased', 'domestic_shipping'], en: 'Bought', ar: 'تم الشراء' },
  { statuses: ['at_warehouse'], en: 'Warehouse', ar: 'المخزن' },
  { statuses: ['international_shipping', 'customs'], en: 'Shipping', ar: 'الشحن الدولي' },
  { statuses: ['out_for_delivery'], en: 'Out for delivery', ar: 'قيد التوصيل' },
  { statuses: ['delivered'], en: 'Delivered', ar: 'تم التسليم' },
];
export const orderStepIndex = (status: string) => ORDER_STEPS.findIndex((s) => s.statuses.includes(status));

export const SHIPMENT_STEPS: { status: string; en: string; ar: string }[] = [
  { status: 'Ready for Pickup', en: 'Ready', ar: 'جاهزة' },
  { status: 'Picked Up', en: 'Picked up', ar: 'استُلمت' },
  { status: 'In Transit', en: 'In transit', ar: 'في الطريق' },
  { status: 'Out for Delivery', en: 'Out for delivery', ar: 'قيد التوصيل' },
  { status: 'Delivered', en: 'Delivered', ar: 'تم التسليم' },
];
export const shipmentStepIndex = (status: string | null | undefined) => SHIPMENT_STEPS.findIndex((s) => s.status === status);

export const toneClass: Record<string, string> = {
  warning: 'bg-warning/10 text-warning border-warning/30',
  primary: 'bg-primary/10 text-primary border-primary/30',
  success: 'bg-success/10 text-success border-success/30',
  destructive: 'bg-destructive/10 text-destructive border-destructive/30',
  muted: 'bg-muted text-muted-foreground border-border',
};
