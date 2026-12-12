import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, BellRing, ImagePlus, Loader2, MessageCircle, Trash2 } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { careApi, type GalleryImage, type HospitalFeatureState, type ReminderRow, type WhatsAppPref } from '../../services/careApi';
import { CinematicHero } from '../common/CinematicHero';
import { t } from '../../i18n';

const card = 'rounded-2xl border border-slate-200 bg-white p-5';
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const btn = 'inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50';
const Err: React.FC<{ msg: string }> = ({ msg }) =>
  msg ? <p className="text-xs text-rose-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {msg}</p> : null;

const MAX_BYTES = 5 * 1024 * 1024;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(file);
  });
}

// ───────────────────────── Admin: hospital images, add-ons, reminder log ─────────────────────────
export const HospitalMediaModule: React.FC = () => {
  const { session, activeHospital, activeBranch } = useMediFlow();
  const live = session?.mode === 'firebase-auth';
  const hospitalId = session?.hospitalId ?? activeHospital.id;
  const [images, setImages] = useState<GalleryImage[]>([]);
  const [features, setFeatures] = useState<HospitalFeatureState | null>(null);
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [g, f, r] = await Promise.all([
      careApi.gallery(hospitalId),
      careApi.features(hospitalId),
      careApi.reminders(hospitalId, activeBranch.id),
    ]);
    if (g.ok && g.data) setImages(g.data.images);
    if (f.ok && f.data) setFeatures(f.data);
    if (r.ok && r.data) setReminders(r.data.reminders);
  }, [hospitalId, activeBranch.id]);
  useEffect(() => { if (live) void load(); }, [live, load]);

  if (!live) return <div className={`${card} text-sm text-slate-600`}>{t("Hospital images are available with live sign-in.")}</div>;

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    if (!['image/jpeg', 'image/png'].includes(file.type)) return setError('Use a JPG or PNG photo.');
    if (file.size > MAX_BYTES) return setError('Photo is larger than 5 MB. Please choose a smaller one.');
    setBusy(true);
    try {
      const base64Data = await readBase64(file);
      const r = await careApi.uploadGalleryImage(hospitalId, {
        fileName: file.name, mimeType: file.type, base64Data, ...(caption.trim() ? { caption: caption.trim() } : {}),
      });
      if (!r.ok) setError(r.error || 'Upload failed.'); else { setCaption(''); await load(); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    setError('');
    const r = await careApi.removeGalleryImage(hospitalId, id);
    if (!r.ok) setError(r.error || 'Could not remove.'); else await load();
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-display font-bold text-[#0F172A] flex items-center gap-2"><ImagePlus className="w-4 h-4 text-[#2563EB]" /> {t("Hospital images")}</h2>
        <p className="text-xs text-slate-600 mt-0.5">{t("Up to 8 photos (JPG or PNG, 5 MB each). Patients see them as a slow, cinematic slideshow on your hospital page.")}</p>
      </div>
      <Err msg={error} />

      <CinematicHero images={images} title={activeHospital.name} subtitle={t("Preview of what patients see")} />

      <div className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${input} sm:max-w-xs`} placeholder={t("Caption (optional)")} value={caption} maxLength={120} onChange={(e) => setCaption(e.target.value)} />
          <label className={`${btn} cursor-pointer ${busy || images.length >= 8 ? 'opacity-50 pointer-events-none' : ''}`}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />} {t("Add photo")}
            <input type="file" accept="image/jpeg,image/png" className="sr-only" onChange={onFile} />
          </label>
          <span className="text-xs text-slate-500">{images.length}/8</span>
        </div>
        {images.length > 0 && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {images.map((img) => (
              <li key={img.id} className="relative overflow-hidden rounded-xl border border-slate-200">
                <img src={img.url} alt={img.caption || 'Hospital'} className="h-24 w-full object-cover" />
                <button type="button" aria-label={t("Remove photo")} onClick={() => void remove(img.id)} className="absolute right-1.5 top-1.5 rounded-md bg-white/90 p-1 text-rose-700"><Trash2 className="w-3.5 h-3.5" /></button>
                {img.caption && <p className="truncate px-2 py-1 text-[11px] text-slate-600">{img.caption}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={`${card} space-y-2`}>
        <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2"><BellRing className="w-4 h-4 text-[#2563EB]" /> {t("Add-ons on your plan")}</h3>
        <ul className="text-sm text-slate-700 space-y-1">
          <li>{t("Advanced analytics:")}{' '} <b>{features?.analyticsAddon ? 'On' : 'Off'}</b></li>
          <li>{t("WhatsApp appointment reminders:")}{' '} <b>{features?.whatsappReminders ? 'On' : 'Off'}</b>{features?.whatsappReminders && !features.whatsappConfigured ? ' (waiting for WhatsApp sender setup)' : ''}</li>
        </ul>
        {(!features?.analyticsAddon || !features?.whatsappReminders) && <p className="text-xs text-slate-500">{t("To switch an add-on on, contact the Waitless Turn team.")}</p>}
      </div>

      {features?.whatsappReminders && (
        <div className={card}>
          <h3 className="text-sm font-bold text-[#0F172A] mb-2">{t("Recent reminders")}</h3>
          {reminders.length === 0 ? <p className="text-xs text-slate-600">{t("No reminders queued yet. They are created when a patient books an appointment.")}</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {reminders.slice(0, 20).map((r) => (
                <li key={r.id} className="py-1.5 flex flex-wrap justify-between gap-2">
                  <span>{r.kind === 'APPT_24H' ? '1 day before' : '2 hours before'} · {new Date(r.send_after).toLocaleString()}</span>
                  <span className="text-xs font-semibold">{r.status.toLowerCase()}{r.last_error ? ` · ${r.last_error}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

// ───────────────────────── Super admin: switch add-ons on per hospital ─────────────────────────
export const HospitalFeatureToggles: React.FC<{ hospitalId: string }> = ({ hospitalId }) => {
  const [f, setF] = useState<HospitalFeatureState | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void careApi.features(hospitalId).then((r) => { if (r.ok && r.data) setF(r.data); else setError(r.error || ''); });
  }, [hospitalId]);
  const set = async (body: { analyticsAddon?: boolean; whatsappReminders?: boolean }) => {
    setError('');
    const r = await careApi.setFeatures(hospitalId, body);
    if (r.ok && r.data) setF((cur) => ({ ...(cur ?? { analyticsAddon: false, whatsappReminders: false }), ...r.data! }));
    else setError(r.error || 'Could not save.');
  };
  if (!f && !error) return <p className="text-xs text-slate-500">{t("Loading add-ons…")}</p>;
  return (
    <div className="space-y-1.5">
      <Err msg={error} />
      <label className="flex items-center gap-2 text-sm text-slate-800">
        <input type="checkbox" checked={Boolean(f?.analyticsAddon)} onChange={(e) => void set({ analyticsAddon: e.target.checked })} />
        {t("Analytics add-on (₹6,000 / month)")}
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-800">
        <input type="checkbox" checked={Boolean(f?.whatsappReminders)} onChange={(e) => void set({ whatsappReminders: e.target.checked })} />
        {t("WhatsApp reminders")}
      </label>
    </div>
  );
};

// ───────────────────────── Patient: WhatsApp reminders opt-in ─────────────────────────
export const WhatsAppCard: React.FC = () => {
  const { session } = useMediFlow();
  const live = session?.mode === 'firebase-auth';
  const [pref, setPref] = useState<WhatsAppPref>({ consent: false, phone: null, language: 'en' });
  const [phone, setPhone] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!live) return;
    void careApi.myWhatsApp().then((r) => { if (r.ok && r.data) { setPref(r.data); setPhone(r.data.phone ?? ''); } });
  }, [live]);
  if (!live) return null;
  const save = async (consent: boolean, language = pref.language) => {
    setMsg('');
    setBusy(true);
    const r = await careApi.saveMyWhatsApp({ consent, phone, language });
    setBusy(false);
    if (r.ok && r.data) { setPref(r.data); setPhone(r.data.phone ?? ''); setMsg(consent ? 'Reminders are on.' : 'Reminders are off.'); }
    else setMsg(r.error || 'Could not save.');
  };
  return (
    <div className={`${card} space-y-3`}>
      <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2"><MessageCircle className="w-4 h-4 text-[#0F7655]" /> {t("WhatsApp appointment reminders")}</h3>
      <p className="text-xs text-slate-600">{t("Get a message a day before and two hours before your visit. Only hospitals that offer this will send them. You can turn it off any time.")}</p>
      <div className="flex flex-wrap gap-2">
        <input className={`${input} sm:max-w-[14rem]`} inputMode="tel" placeholder={t("Mobile number")} value={phone} onChange={(e) => setPhone(e.target.value)} aria-label={t("WhatsApp mobile number")} />
        <select className={`${input} sm:max-w-[10rem]`} value={pref.language} onChange={(e) => setPref({ ...pref, language: e.target.value as WhatsAppPref['language'] })} aria-label={t("Reminder language")}>
          <option value="en">{t("English")}</option>
          <option value="te">తెలుగు</option>
          <option value="hi">हिन्दी</option>
        </select>
        {pref.consent
          ? <button type="button" className={btnGhost} disabled={busy} onClick={() => void save(false)}>{t("Turn off")}</button>
          : null}
        <button type="button" className={btn} disabled={busy || phone.trim().length < 10} onClick={() => void save(true)}>{pref.consent ? 'Update' : 'Turn on reminders'}</button>
      </div>
      {msg && <p className="text-xs text-slate-700">{msg}</p>}
    </div>
  );
};

// ───────────────────────── Patient: cinematic hospital banner ─────────────────────────
export const PatientHospitalHero: React.FC<{ hospitalId: string; hospitalName: string; subtitle?: string; height?: string }> = ({ hospitalId, hospitalName, subtitle, height }) => {
  const { session } = useMediFlow();
  const live = session?.mode === 'firebase-auth';
  const [images, setImages] = useState<GalleryImage[]>([]);
  useEffect(() => {
    setImages([]);
    if (!live || !hospitalId) return;
    let alive = true;
    void careApi.patientGallery(hospitalId).then((r) => { if (alive && r.ok && r.data) setImages(r.data.images); });
    return () => { alive = false; };
  }, [live, hospitalId]);
  return <CinematicHero images={images} title={hospitalName} subtitle={subtitle} height={height} />;
};
