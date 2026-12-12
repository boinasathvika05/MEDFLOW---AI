/**
 * WhatsApp appointment reminders.
 *
 * Provider-neutral core (scheduling, consent, queue) with a Meta WhatsApp Cloud API sender.
 * Sending only happens when WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set and the
 * message template has been approved by Meta. Until then reminders simply stay queued.
 */
import { getSupabaseServerClient } from '../config/env';

export type ReminderKind = 'APPT_24H' | 'APPT_2H';
export type ReminderLanguage = 'en' | 'te' | 'hi';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const REMINDER_OFFSETS_MS: Record<ReminderKind, number> = {
  APPT_24H: 24 * 60 * 60 * 1000,
  APPT_2H: 2 * 60 * 60 * 1000,
};
const MAX_ATTEMPTS = 3;

/** Parses "11:00", "9:30", "02:15 PM" into 24h hours/minutes, or null. */
export function parseTimeSlot(slot: string): { h: number; m: number } | null {
  const match = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)?\s*$/i.exec(slot);
  if (!match) return null;
  let h = Number(match[1]);
  const m = Number(match[2]);
  const mer = match[3]?.toUpperCase();
  if (m > 59) return null;
  if (mer) {
    if (h < 1 || h > 12) return null;
    if (mer === 'PM' && h !== 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
  } else if (h > 23) return null;
  return { h, m };
}

/** Appointment date (YYYY-MM-DD) + slot are India local time. Returns the real instant. */
export function appointmentInstant(dateIso: string, timeSlot: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateIso);
  const t = parseTimeSlot(timeSlot);
  if (!d || !t) return null;
  const asUtc = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), t.h, t.m);
  return new Date(asUtc - IST_OFFSET_MS);
}

/** Reminders that are still in the future. A 24h reminder is skipped if the visit is booked <24h ahead. */
export function planReminders(start: Date, now: Date = new Date()): Array<{ kind: ReminderKind; sendAfter: Date }> {
  const plans: Array<{ kind: ReminderKind; sendAfter: Date }> = [];
  (Object.keys(REMINDER_OFFSETS_MS) as ReminderKind[]).forEach((kind) => {
    const sendAfter = new Date(start.getTime() - REMINDER_OFFSETS_MS[kind]);
    if (sendAfter.getTime() > now.getTime()) plans.push({ kind, sendAfter });
  });
  return plans;
}

export function isWhatsAppConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim());
}

export function templateNameFor(language: ReminderLanguage): string {
  const base = (process.env.WHATSAPP_TEMPLATE_NAME || 'appointment_reminder').trim();
  return `${base}_${language}`;
}

export interface ReminderMessage {
  to: string; // E.164, e.g. +919876543210
  language: ReminderLanguage;
  patientFirstName: string;
  doctorName: string;
  hospitalName: string;
  dateLabel: string;
  timeLabel: string;
}

export type SendResult = { ok: true; messageId: string } | { ok: false; error: string; retryable: boolean };

/** Sends one approved template message through the Meta WhatsApp Cloud API. */
export async function sendWhatsAppTemplate(msg: ReminderMessage): Promise<SendResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !phoneId) return { ok: false, error: 'WhatsApp is not configured.', retryable: false };
  const version = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
  const body = {
    messaging_product: 'whatsapp',
    to: msg.to.replace(/^\+/, ''),
    type: 'template',
    template: {
      name: templateNameFor(msg.language),
      language: { code: msg.language },
      components: [
        {
          type: 'body',
          parameters: [msg.patientFirstName, msg.doctorName, msg.hospitalName, msg.dateLabel, msg.timeLabel].map((text) => ({
            type: 'text',
            text: String(text).slice(0, 60),
          })),
        },
      ],
    },
  };
  try {
    const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: Array<{ id: string }>; error?: { message?: string } };
    if (res.ok && json.messages?.[0]?.id) return { ok: true, messageId: json.messages[0].id };
    return {
      ok: false,
      error: (json.error?.message || `WhatsApp API returned ${res.status}`).slice(0, 280),
      retryable: res.status >= 500 || res.status === 429,
    };
  } catch (e) {
    return { ok: false, error: (e instanceof Error ? e.message : 'Network error').slice(0, 280), retryable: true };
  }
}

/** Queue reminders for a new appointment. No-op unless the hospital has the WhatsApp feature on. */
export async function scheduleAppointmentReminders(appt: {
  id: string;
  hospital_id: string;
  branch_id: string;
  patient_id: string;
  appointment_date: string;
  time_slot: string;
}): Promise<number> {
  const sb = getSupabaseServerClient();
  if (!sb) return 0;
  const { data: feat } = await sb
    .from('hospital_features')
    .select('whatsapp_reminders')
    .eq('hospital_id', appt.hospital_id)
    .maybeSingle();
  if (!feat?.whatsapp_reminders) return 0;
  const start = appointmentInstant(appt.appointment_date, appt.time_slot);
  if (!start) return 0;
  const plans = planReminders(start);
  if (plans.length === 0) return 0;
  const { error } = await sb.from('reminder_queue').upsert(
    plans.map((p) => ({
      hospital_id: appt.hospital_id,
      branch_id: appt.branch_id,
      patient_id: appt.patient_id,
      appointment_id: appt.id,
      kind: p.kind,
      send_after: p.sendAfter.toISOString(),
    })),
    { onConflict: 'appointment_id,kind', ignoreDuplicates: true }
  );
  return error ? 0 : plans.length;
}

function istLabels(start: Date): { dateLabel: string; timeLabel: string } {
  const ist = new Date(start.getTime() + IST_OFFSET_MS);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const h24 = ist.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const min = String(ist.getUTCMinutes()).padStart(2, '0');
  return { dateLabel: `${dd}-${mm}-${ist.getUTCFullYear()}`, timeLabel: `${h12}:${min} ${h24 >= 12 ? 'PM' : 'AM'}` };
}

export interface ProcessSummary {
  configured: boolean;
  due: number;
  sent: number;
  failed: number;
  skipped: number;
}

/** Sends due reminders. Called by a scheduler (Vercel Cron or any pinger) with the cron secret. */
export async function processDueReminders(limit = 50): Promise<ProcessSummary> {
  const summary: ProcessSummary = { configured: isWhatsAppConfigured(), due: 0, sent: 0, failed: 0, skipped: 0 };
  const sb = getSupabaseServerClient();
  if (!sb || !summary.configured) return summary;

  const { data: due } = await sb
    .from('reminder_queue')
    .select('id, hospital_id, patient_id, appointment_id, attempts')
    .eq('status', 'PENDING')
    .lte('send_after', new Date().toISOString())
    .order('send_after', { ascending: true })
    .limit(limit);
  summary.due = due?.length ?? 0;

  for (const r of due ?? []) {
    const close = async (patch: Record<string, unknown>) =>
      sb.from('reminder_queue').update(patch).eq('id', r.id).eq('status', 'PENDING');
    const skip = async (reason: string) => {
      summary.skipped++;
      await close({ status: 'SKIPPED', last_error: reason });
    };

    const [{ data: appt }, { data: consent }, { data: feat }] = await Promise.all([
      sb.from('appointments').select('status, appointment_date, time_slot, doctor_id, hospital_id').eq('id', r.appointment_id).maybeSingle(),
      sb.from('whatsapp_consents').select('phone_e164, consented, language').eq('patient_id', r.patient_id).maybeSingle(),
      sb.from('hospital_features').select('whatsapp_reminders').eq('hospital_id', r.hospital_id).maybeSingle(),
    ]);
    if (!feat?.whatsapp_reminders) { await skip('WhatsApp reminders are off for this hospital'); continue; }
    if (!appt || appt.status !== 'confirmed') { await skip('Appointment is no longer confirmed'); continue; }
    if (!consent?.consented) { await skip('Patient has not opted in'); continue; }
    const start = appointmentInstant(appt.appointment_date, appt.time_slot);
    if (!start || start.getTime() < Date.now()) { await skip('Appointment time has passed'); continue; }

    const [{ data: patient }, { data: doctor }, { data: hospital }] = await Promise.all([
      sb.from('patients').select('full_name').eq('id', r.patient_id).maybeSingle(),
      sb.from('doctors').select('full_name').eq('id', appt.doctor_id).maybeSingle(),
      sb.from('hospitals').select('display_name').eq('id', r.hospital_id).maybeSingle(),
    ]);
    const result = await sendWhatsAppTemplate({
      to: consent.phone_e164,
      language: consent.language as ReminderLanguage,
      patientFirstName: String(patient?.full_name || 'Patient').split(' ')[0],
      doctorName: doctor?.full_name || 'your doctor',
      hospitalName: hospital?.display_name || 'the hospital',
      ...istLabels(start),
    });
    const attempts = (r.attempts ?? 0) + 1;
    if (result.ok) {
      summary.sent++;
      await close({ status: 'SENT', attempts, provider_message_id: result.messageId, sent_at: new Date().toISOString(), last_error: null });
    } else if (result.retryable && attempts < MAX_ATTEMPTS) {
      await close({ attempts, last_error: result.error });
    } else {
      summary.failed++;
      await close({ status: 'FAILED', attempts, last_error: result.error });
    }
  }
  return summary;
}
