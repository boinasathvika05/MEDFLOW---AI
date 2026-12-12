import { getSupabaseServerClient } from '../config/env';

export interface HospitalFeatures {
  analyticsAddon: boolean;
  whatsappReminders: boolean;
}

/** Paid features are off unless the platform owner switched them on for this hospital. */
export async function getHospitalFeatures(hospitalId: string): Promise<HospitalFeatures> {
  const sb = getSupabaseServerClient();
  if (!sb) return { analyticsAddon: false, whatsappReminders: false };
  const { data } = await sb
    .from('hospital_features')
    .select('analytics_addon, whatsapp_reminders')
    .eq('hospital_id', hospitalId)
    .maybeSingle();
  return { analyticsAddon: Boolean(data?.analytics_addon), whatsappReminders: Boolean(data?.whatsapp_reminders) };
}
