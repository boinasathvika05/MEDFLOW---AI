import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '3mb' }));

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface AssistantContext {
  userRole?: 'admin' | 'doctor' | 'patient';
  language?: string;
  mcpStatus?: string;
  authorizedTools?: string[];
  hospitals?: Array<{ name: string; address: string; phone: string; opdHours: string; emergencyHours: string }>;
  departments?: Array<{ name: string; floor: string; wing: string; description: string }>;
  packages?: Array<{ name: string; category: string; priceDisplayDemo: string; includedServices: string[] }>;
  publicLocations?: Array<{ name: string; floor: string; wing: string; roomCode: string; walkMinutes: number }>;
  doctors?: Array<{
    name: string;
    departmentName: string;
    specialization: string;
    roomNumber: string;
    fee: number;
    availability: string;
    active: boolean;
    startTime: string;
    endTime: string;
    waitingCount: number;
    nowServingToken: string | null;
    estimatedWaitMinutes: number;
    delayMinutes: number;
    paused: boolean;
    availableSlotsToday: string[];
  }>;
  activePatient?: {
    name: string;
    activeToken?: {
      tokenNumber: string;
      doctorName: string;
      departmentName: string;
      nowServing: string | null;
      patientsAhead: number;
      estimatedWaitMinutes: number;
      status: string;
      visitCode?: string;
      visitStatus?: string;
    } | null;
    appointments: Array<{
      bookingCode: string;
      doctorName: string;
      departmentName: string;
      date: string;
      timeSlot: string;
      status: string;
    }>;
  };
  activeDoctor?: {
    name: string;
    departmentName: string;
    waitingCount: number;
    nowServingToken: string | null;
    delayMinutes: number;
    todayAppointmentsCount: number;
  };
  analytics?: Record<string, number>;
  bedSummary?: { total: number; available: number; occupied: number; reserved: number; cleaning: number };
  congestedQueues?: Array<{ doctor: string; waiting: number; delayMinutes: number }>;
  todayDate?: string;
}

function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.length > 10);
}

const MEDICAL_ADVICE_PATTERNS = [
  /\b(diagnos(e|is|ing)|prescrib(e|ed|ing|tion)|dosage|dose|mg\b|milligram|antibiotic|painkiller|medicine for|medication for|drug for|treatment for|treat my|cure for|what disease|do i have|symptoms? mean|should i take|take pills?|chest pain|heart attack|stroke|bleeding heavily|shortness of breath|suicid)/i,
];

function isMedicalAdviceQuery(text: string): boolean {
  return MEDICAL_ADVICE_PATTERNS.some((regex) => regex.test(text));
}

function buildSimulatedReply(message: string, ctx: AssistantContext): string {
  const q = message.toLowerCase().trim();
  const role = ctx.userRole ?? 'patient';

  if (isMedicalAdviceQuery(q)) {
    return (
      'I cannot provide medical diagnoses, prescriptions, dosages, or clinical treatment recommendations. ' +
      'For urgent or severe symptoms, please visit the 24/7 Emergency Department or contact emergency services immediately.\n\n' +
      'I can help you locate departments, check doctor queues, discover hospital packages, or manage appointments.'
    );
  }

  // Admin AI operational queries
  if (role === 'admin' && /(report|analytics|congestion|bed|occupancy|summary|kpi|performance|stat)/i.test(q)) {
    const a = ctx.analytics ?? {};
    const beds = ctx.bedSummary;
    const congested = ctx.congestedQueues ?? [];
    const lines = [
      `Hospital Command Operational Snapshot (${ctx.todayDate ?? 'Today'} · Prototype Data):`,
      `• Checked-In Visits: ${a.checkedInVisits ?? 0} · Completed Visits Today: ${a.completedVisits ?? 0}`,
      `• Patients Waiting: ${a.patientsWaiting ?? 0} · In Consultation: ${a.inConsultationNow ?? 0} · Completed: ${a.completedConsultations ?? 0}`,
      `• Average Wait Time: ~${a.averageWaitTimeMinutes ?? 0} min · Delayed Doctors: ${a.delayedDoctorsCount ?? 0}`,
      beds
        ? `• Beds: ${beds.available} available / ${beds.occupied} occupied / ${beds.reserved} reserved / ${beds.cleaning} cleaning (Total: ${beds.total})`
        : '',
      congested.length > 0
        ? `• Queue Congestion Alerts: ${congested.map((c) => `${c.doctor} (${c.waiting} waiting, +${c.delayMinutes}m delay)`).join('; ')}`
        : '• Queue Congestion Alerts: None currently above threshold.',
      '\nMCP Architecture: Controlled local prototype tools active (external MCP server not connected).',
    ].filter(Boolean);
    return lines.join('\n');
  }

  // Doctor AI queries
  if (role === 'doctor' && /(today|waiting|queue|delay|summary|schedule|patient)/i.test(q)) {
    const doc = ctx.activeDoctor;
    if (doc) {
      return (
        `Doctor Operational Summary — ${doc.name} (${doc.departmentName}):\n` +
        `• Today's Scheduled Appointments: ${doc.todayAppointmentsCount}\n` +
        `• Now Serving Token: ${doc.nowServingToken ? `#${doc.nowServingToken}` : 'Idle'}\n` +
        `• Patients Currently Waiting: ${doc.waitingCount}\n` +
        `• Reported Delay: ${doc.delayMinutes > 0 ? `+${doc.delayMinutes} minutes` : 'On schedule'}\n\n` +
        `Reminder: Completing a consultation automatically advances your queue to the next eligible patient and updates waiting estimates.`
      );
    }
  }

  // Packages & Services discovery
  if (/(package|maternity|delivery|c-section|checkup|mri|ct|physio|price|cost|surgery package)/i.test(q)) {
    const pkgs = ctx.packages ?? [];
    const matched = pkgs.filter(
      (p) =>
        q.includes(p.category.toLowerCase().split(' ')[0]) ||
        p.name.toLowerCase().split(' ').some((w) => w.length > 3 && q.includes(w))
    );
    const list = (matched.length > 0 ? matched : pkgs.slice(0, 5)).map(
      (p) => `• ${p.name} (${p.category}) — ${p.priceDisplayDemo}`
    );
    return `MediFlow Discover Packages (Fictional Demo Pricing):\n${list.join('\n')}\n\nOpen Packages & Services to inspect full inclusions, exclusions, or submit a booking enquiry.`;
  }

  // Indoor / Outdoor Navigation directions
  if (/(direction|where is|floor|room|navigate|map|parking|pharmacy|lab|mri|cafeteria|emergency|maternity)/i.test(q)) {
    const locs = ctx.publicLocations ?? [];
    const matched = locs.filter((l) =>
      l.name.toLowerCase().split(' ').some((w) => w.length > 3 && q.includes(w))
    );
    const list = (matched.length > 0 ? matched : locs.slice(0, 5)).map(
      (l) => `• ${l.name} — ${l.floor}, ${l.wing} (${l.roomCode}) · ~${l.walkMinutes} min walk from Main Atrium`
    );
    return `MediFlow Navigate Public Directions (Restricted clinical zones excluded):\n${list.join('\n')}\n\nOpen Hospital Navigation for interactive floor maps and accessible elevator routes.`;
  }

  // Queue status
  if (/(queue|token|wait|ahead|serving|turn|position|check-in)/i.test(q)) {
    const t = ctx.activePatient?.activeToken;
    if (role === 'patient' && t) {
      return (
        `Live Queue & Visit Status for ${ctx.activePatient?.name}:\n` +
        `• Token: #${t.tokenNumber} · Visit: ${t.visitCode ?? 'Active'} (${t.visitStatus ?? 'CHECKED_IN'})\n` +
        `• Doctor: ${t.doctorName} (${t.departmentName})\n` +
        `• Now Serving: ${t.nowServing ? `#${t.nowServing}` : 'Preparing'}\n` +
        `• Patients Ahead: ${t.patientsAhead}\n` +
        `• Estimated Wait: ~${t.estimatedWaitMinutes} minutes (approximate, subject to clinical pace)`
      );
    }
    const active = (ctx.doctors ?? []).filter((d) => d.active && (d.waitingCount > 0 || d.nowServingToken));
    if (active.length > 0) {
      return (
        'Active Hospital Doctor Queues:\n' +
        active
          .map(
            (d) =>
              `• ${d.name} (${d.departmentName}): Serving ${d.nowServingToken ? `#${d.nowServingToken}` : 'Idle'}, ${d.waitingCount} waiting (~${d.estimatedWaitMinutes}m est.)`
          )
          .join('\n')
      );
    }
  }

  // Doctors & available slots
  if (/(doctor|specialist|slot|book|appointment|cardio|neuro|ortho|pediat|gyne|derma|general)/i.test(q)) {
    const docs = (ctx.doctors ?? []).filter((d) => d.active);
    const matched = docs.filter(
      (d) =>
        q.includes(d.departmentName.toLowerCase()) ||
        d.name.toLowerCase().split(' ').some((w) => w.length > 3 && q.includes(w))
    );
    const list = (matched.length > 0 ? matched : docs.slice(0, 5)).map(
      (d) =>
        `• ${d.name} (${d.departmentName}, ${d.roomNumber}) — ${d.startTime}–${d.endTime} · Fee $${d.fee} · Open slots today: ${d.availableSlotsToday.slice(0, 3).join(', ') || 'Next day'}`
    );
    return `Active Specialists & Open Slots (${ctx.todayDate ?? 'Today'}):\n${list.join('\n')}`;
  }

  // Hospital info
  if (/(hospital|branch|address|hour|open|phone)/i.test(q)) {
    const list = (ctx.hospitals ?? []).map(
      (h) => `• ${h.name} — ${h.address} · OPD: ${h.opdHours} · Emergency: ${h.emergencyHours} · Tel: ${h.phone}`
    );
    return `MediFlow Partner Hospitals:\n${list.join('\n')}`;
  }

  return (
    `MediFlow AI (${role.toUpperCase()} Assistant · Text-Only) is ready to assist.\n` +
    (role === 'admin'
      ? 'Ask for operational reports, bed availability, queue congestion alerts, or department analytics.'
      : role === 'doctor'
      ? 'Ask for your today’s appointment summary, waiting queue status, or clinic delay overview.'
      : 'Ask about your live queue position, appointment bookings, indoor directions, hospital packages, or available doctor slots.') +
    '\n\nNote: Text-only scheduling & operational assistant — does not provide clinical diagnoses or prescriptions.'
  );
}

app.get('/api/ai/status', (_req, res) => {
  res.json({
    configured: isGeminiConfigured(),
    mode: isGeminiConfigured() ? 'gemini' : 'simulated',
    model: isGeminiConfigured() ? 'gemini-4-hydrogen' : 'simulated-demo',
    mcpConnected: false,
    mcpArchitecture: 'MCP-ready controlled tool schema (local prototype)',
  });
});

app.post('/api/ai/chat', async (req, res) => {
  try {
    const { message, history = [], context = {} } = req.body as {
      message?: string;
      history?: ChatMessage[];
      context?: AssistantContext;
    };

    if (!message || typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Please enter a message.' });
      return;
    }

    const trimmedMessage = message.trim();

    if (isMedicalAdviceQuery(trimmedMessage)) {
      res.json({
        reply: buildSimulatedReply(trimmedMessage, context),
        mode: isGeminiConfigured() ? 'gemini' : 'simulated',
        guardrailTriggered: true,
      });
      return;
    }

    if (!isGeminiConfigured()) {
      res.json({
        reply: buildSimulatedReply(trimmedMessage, context),
        mode: 'simulated',
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const role = context.userRole ?? 'patient';
    const langInstruction = context.language && context.language !== 'English'
      ? `Respond naturally in ${context.language}.`
      : 'Respond in clear, professional English.';

    const systemInstruction = `You are MediFlow AI, a text-only hospital operations and patient coordination assistant operating in ${role.toUpperCase()} role mode.
${langInstruction}
STRICT RULES:
1. NEVER provide medical diagnosis, clinical advice, symptom triage, prescriptions, or dosage recommendations.
2. NEVER expose other patients' names, phone numbers, or private details to a patient user.
3. NEVER expose restricted hospital zones (Operating Theatres, ICU clinical bays, private inpatient rooms) to unauthorized users.
4. Never promise exact waiting times; always describe estimates as approximate.
5. Never claim an external MCP server is connected; note that MCP-compatible tools are running locally in prototype mode if asked.
6. Ground every answer strictly in the live JSON operational context below. Keep responses concise (under 200 words) with clear bullet points.

LIVE OPERATIONAL CONTEXT:
${JSON.stringify(context)}`;

    const conversationParts = [
      ...history.slice(-6).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`),
      `User: ${trimmedMessage}`,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: conversationParts,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
      },
    });

    const text = response.text?.trim();
    if (!text) {
      res.status(502).json({ error: 'Gemini returned an empty response. Please try again.' });
      return;
    }

    res.json({ reply: text, mode: 'gemini' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected server error while querying AI assistant.';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MediFlow AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
