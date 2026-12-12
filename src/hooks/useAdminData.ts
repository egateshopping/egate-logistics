import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Order, Dispute, Profile } from '@/lib/supabase';

// Everything the admin screens list: orders with their customer, open disputes, and shipments.
export type AdminOrder = Order & { profiles?: Profile; shipment_id?: string | null; package_code?: string | null };
export type AdminDispute = Dispute & { orders?: Order; profiles?: Profile };
export type AdminShipment = {
  id: string; carrier: string; master_tracking_number: string | null; status: string; payment_status: string;
  last_status: string | null; last_location: string | null; last_update: string | null;
  chargeable_weight: number; total_cost: number; cod_amount: number; created_at: string; updated_at: string; user_id: string;
  profiles?: Profile;
};

export function useAdminData(enabled: boolean) {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [disputes, setDisputes] = useState<AdminDispute[]>([]);
  const [shipments, setShipments] = useState<AdminShipment[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [{ data: o }, { data: d }, { data: s }] = await Promise.all([
      supabase.from('orders').select('*').order('created_at', { ascending: false }),
      supabase.from('disputes').select('*').eq('status', 'open').order('created_at', { ascending: false }),
      supabase.from('shipments').select('*').order('updated_at', { ascending: false }),
    ]);
    const userIds = [...new Set([...(o ?? []), ...(d ?? []), ...(s ?? [])].map((x: { user_id: string }) => x.user_id))];
    const { data: p } = userIds.length
      ? await supabase.from('profiles').select('*').in('user_id', userIds)
      : { data: [] as Profile[] };
    const pm = new Map((p ?? []).map((x) => [x.user_id, x as Profile]));
    const om = new Map((o ?? []).map((x) => [x.id, x as Order]));
    setOrders((o ?? []).map((x) => ({ ...(x as Order), profiles: pm.get(x.user_id) })) as AdminOrder[]);
    setDisputes((d ?? []).map((x) => ({ ...(x as Dispute), orders: om.get(x.order_id), profiles: pm.get(x.user_id) })) as AdminDispute[]);
    setShipments((s ?? []).map((x) => ({ ...(x as unknown as AdminShipment), profiles: pm.get(x.user_id) })));
    setLoading(false);
  }, []);

  useEffect(() => { if (enabled) load(); }, [enabled, load]);
  return { orders, disputes, shipments, loading, reload: load };
}
