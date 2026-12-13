import React from 'react';
import { motion } from 'motion/react';
import {
  BarChart3,
  FileLock2,
  KeyRound,
  Languages,
  MapPinned,
  MessageCircle,
  ShieldCheck,
  ScrollText,
  UserCheck,
  UsersRound,
  Layers,
  Radio,
  ImagePlus,
} from 'lucide-react';
import { t } from '../../i18n';

/** Fades and lifts a block into view once as it scrolls on screen. */
export const Reveal: React.FC<{ children: React.ReactNode; delay?: number; className?: string }> = ({
  children,
  delay = 0,
  className,
}) => (
  <motion.div
    className={className}
    initial={{ opacity: 0, y: 22 }}
    whileInView={{ opacity: 1, y: 0 }}
    viewport={{ once: true, margin: '-60px' }}
    transition={{ duration: 0.5, delay, ease: [0.16, 1, 0.3, 1] }}
  >
    {children}
  </motion.div>
);

const STRIP = [
  { icon: Layers, value: '6', label: 'Role-based portals' },
  { icon: Languages, value: '3', label: 'Languages: English, Telugu, Hindi' },
  { icon: Radio, value: 'Live', label: 'Queue updates in real time' },
  { icon: ScrollText, value: 'Full', label: 'Audit trail on every action' },
];

export const TrustStrip: React.FC = () => (
  <section aria-label="Platform at a glance" className="bg-white border-b border-slate-200/70">
    <div className="max-w-[1200px] mx-auto px-5 sm:px-8 py-8 grid grid-cols-2 lg:grid-cols-4 gap-6">
      {STRIP.map((s, i) => (
        <Reveal key={s.label} delay={i * 0.06} className="flex items-center gap-3.5">
          <span className="w-11 h-11 rounded-xl bg-sky-50 text-[#1D6FE0] flex items-center justify-center shrink-0 ring-1 ring-sky-100">
            <s.icon className="w-5 h-5" />
          </span>
          <div>
            <div className="text-2xl font-display font-bold text-[#0F172A] leading-none">{t(s.value)}</div>
            <div className="text-[13px] text-slate-600 mt-1 leading-snug">{t(s.label)}</div>
          </div>
        </Reveal>
      ))}
    </div>
  </section>
);

const HIGHLIGHTS = [
  { icon: MessageCircle, title: 'WhatsApp reminders', text: 'Appointment reminders in English, Telugu or Hindi, sent only to patients who agreed.' },
  { icon: Languages, title: 'Telugu and Hindi screens', text: 'Every portal can be switched to the patient\'s or staff member\'s own language.' },
  { icon: UsersRound, title: 'Secure staff invites', text: 'One-time invite codes that expire, so only people you invite can join your hospital.' },
  { icon: UserCheck, title: 'Check-in verification', text: 'Reception confirms identity and details before a patient enters the queue.' },
  { icon: MapPinned, title: 'Floor-plan navigation', text: 'Patients and visitors are guided to departments, labs and pharmacy on the hospital map.' },
  { icon: ImagePlus, title: 'Your hospital, shown well', text: 'Upload photos and patients see a cinematic gallery of your hospital.' },
  { icon: KeyRound, title: 'Join with a hospital code', text: 'Patients find your hospital with its join code and request registration securely.' },
  { icon: BarChart3, title: 'Analytics add-on', text: 'Completion, no-show and cancellation rates with charts and CSV export.' },
];

export const PlatformHighlights: React.FC = () => (
  <section id="whats-new" className="py-20 sm:py-24 bg-white border-y border-slate-200/70">
    <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
      <Reveal className="max-w-2xl">
        <p className="text-sm font-semibold text-[#1D6FE0] mb-3">{t('Built for real hospitals')}</p>
        <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#0F172A]">
          {t('Everything a busy front desk and a worried patient need.')}
        </h2>
      </Reveal>
      <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {HIGHLIGHTS.map((h, i) => (
          <Reveal key={h.title} delay={(i % 4) * 0.06}>
            <div className="h-full p-6 rounded-2xl bg-white border border-sky-100 shadow-[0_10px_30px_-18px_rgba(29,111,224,0.35)] hover:-translate-y-1 hover:shadow-[0_18px_40px_-18px_rgba(29,111,224,0.45)] transition-all duration-300">
              <span className="w-11 h-11 rounded-xl bg-sky-50 text-[#1D6FE0] flex items-center justify-center ring-1 ring-sky-100">
                <h.icon className="w-5 h-5" />
              </span>
              <h3 className="mt-4 font-semibold text-[#0F172A]">{t(h.title)}</h3>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{t(h.text)}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </div>
  </section>
);

const SECURITY = [
  { icon: KeyRound, title: 'Multi-factor sign-in', text: 'Staff accounts are protected with a second step at login.' },
  { icon: ShieldCheck, title: 'Hospital data kept apart', text: 'Row-level security keeps each hospital and branch inside its own data.' },
  { icon: ScrollText, title: 'Tamper-evident audit log', text: 'Every important action is recorded in a chained log that cannot be edited.' },
  { icon: FileLock2, title: 'Private documents', text: 'Medical files stay private and open only through short-lived links.' },
];

export const SecurityBand: React.FC = () => (
  <section id="security" className="py-20 sm:py-24 text-white" style={{ background: '#0C2A47' }}>
    <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
      <Reveal className="max-w-2xl">
        <p className="text-sm font-semibold text-sky-300 mb-3">{t('Security first')}</p>
        <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight" style={{ color: '#ffffff' }}>
          {t('Patient data is protected at every layer.')}
        </h2>
      </Reveal>
      <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {SECURITY.map((s, i) => (
          <Reveal key={s.title} delay={i * 0.06}>
            <div className="h-full p-6 rounded-2xl border" style={{ background: 'rgba(255,255,255,0.07)', borderColor: 'rgba(186,230,253,0.18)' }}>
              <span className="w-11 h-11 rounded-xl flex items-center justify-center" style={{ background: 'rgba(56,189,248,0.16)', color: '#7dd3fc' }}>
                <s.icon className="w-5 h-5" />
              </span>
              <h3 className="mt-4 font-semibold" style={{ color: '#ffffff' }}>{t(s.title)}</h3>
              <p className="mt-1.5 text-sm leading-relaxed" style={{ color: '#cfe8fb' }}>{t(s.text)}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </div>
  </section>
);
