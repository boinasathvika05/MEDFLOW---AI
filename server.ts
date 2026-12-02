import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs/promises';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createClient } from '@supabase/supabase-js';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Firebase Admin Auth (verifyIdToken requires ZERO IAM & works on Starter Tier)
if (!getApps().length && firebaseConfig?.projectId) {
  initializeApp({ projectId: firebaseConfig.projectId });
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '15mb' }));

// ============================================================================
// TRUSTED PLATFORM GOVERNANCE: SINGLE SUPER ADMIN, ATOMIC MFH IDs, PRIVATE DOCS
// ============================================================================

const PLATFORM_SUPER_ADMIN_EMAIL = (
  process.env.PLATFORM_SUPER_ADMIN_EMAIL?.trim() || 'boinasathvika05@gmail.com'
).toLowerCase();

const DOCUMENT_SIGNING_SECRET =
  process.env.DOCUMENT_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const PRIVATE_DOCS_ROOT = path.resolve(__dirname, '.private-hospital-docs');
const ALLOWED_DOC_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const MAX_DOC_BYTES = 10 * 1024 * 1024;

// Atomic in-process monotonic counter for backend-issued MFH-YYYY-XXXXXX IDs
let serverMediflowSequence = 105;
const issuedMediflowNumbers = new Set<string>(['MFH-2026-000101', 'MFH-2026-000102']);
const privateDocRegistry = new Map<
  string,
  {
    docId: string;
    applicationId: string;
    filePath: string;
    fileName: string;
    mimeType: string;
    uploadedAt: string;
  }
>();

function normalizeSupabaseOriginUrl(rawUrl?: string): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

interface VerifiedRequestUser {
  email: string;
  emailVerified: boolean;
  uid?: string;
  isSuperAdmin: boolean;
  authSource: 'firebase-id-token' | 'owner-prototype-header';
}

async function resolveSuperAdminAuth(req: Request): Promise<VerifiedRequestUser | null> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    if (idToken && getApps().length > 0) {
      try {
        const decoded = await getAuth().verifyIdToken(idToken);
        const email = (decoded.email || '').trim().toLowerCase();
        if (email === PLATFORM_SUPER_ADMIN_EMAIL && decoded.email_verified !== false) {
          return {
            email,
            emailVerified: true,
            uid: decoded.uid,
            isSuperAdmin: true,
            authSource: 'firebase-id-token',
          };
        }
        return null;
      } catch {
        return null;
      }
    }
  }

  // Prototype mode header fallback (strictly locked to the single owner email & non-production)
  const ownerHeader = String(req.headers['x-mediflow-owner-email'] || '').trim().toLowerCase();
  const roleHeader = String(req.headers['x-mediflow-role'] || '').trim().toLowerCase();
  if (
    process.env.NODE_ENV !== 'production' &&
    roleHeader === 'super-admin' &&
    ownerHeader === PLATFORM_SUPER_ADMIN_EMAIL
  ) {
    return {
      email: ownerHeader,
      emailVerified: true,
      isSuperAdmin: true,
      authSource: 'owner-prototype-header',
    };
  }

  return null;
}

function signDocumentStreamToken(payload: {
  docId: string;
  exp: number;
  aud: string;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', DOCUMENT_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyDocumentStreamToken(token: string): {
  valid: boolean;
  reason?: string;
  payload?: { docId: string; exp: number; aud: string };
} {
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false, reason: 'Malformed signed token.' };
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', DOCUMENT_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Invalid or tampered document signature.' };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      docId: string;
      exp: number;
      aud: string;
    };
    if (!payload.docId || typeof payload.exp !== 'number') {
      return { valid: false, reason: 'Invalid token payload.' };
    }
    if (Date.now() > payload.exp) {
      return { valid: false, reason: 'Signed document URL has expired.' };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false, reason: 'Corrupt token payload.' };
  }
}

// Read-only Supabase health endpoint (never leaks URL or key in logs/responses)
app.get('/api/supabase/health', async (_req: Request, res: Response) => {
  const originUrl = normalizeSupabaseOriginUrl(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  );
  const publishableKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();

  if (!originUrl || !publishableKey) {
    res.json({
      configured: false,
      connected: false,
      mode: 'local-demo-fallback',
      message:
        'Supabase environment variables (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY) are not set in runtime secrets. Local demo persistence remains active.',
    });
    return;
  }

  try {
    const sb = createClient(originUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const authRes = await fetch(`${originUrl}/auth/v1/health`, {
      headers: { apikey: publishableKey },
    });
    const probe = await sb.from('hospitals').select('id', { count: 'exact', head: true });
    res.json({
      configured: true,
      connected: authRes.ok,
      authHealthStatus: authRes.status,
      hospitalsTableReachable: !probe.error,
      mode: 'supabase-ready-readonly',
      message: authRes.ok
        ? 'Supabase read-only connectivity verified.'
        : 'Supabase endpoint responded with non-200 status.',
    });
  } catch {
    res.status(502).json({
      configured: true,
      connected: false,
      mode: 'connection-error',
      message: 'Unable to reach configured Supabase endpoint.',
    });
  }
});

// Concurrency-safe backend generator for Hospital UUID, MediFlow ID (MFH-YYYY-XXXXXX), and primary branch code
app.post('/api/platform/hospitals/generate-id', async (req: Request, res: Response) => {
  const user = await resolveSuperAdminAuth(req);
  if (!user || !user.isSuperAdmin) {
    res.status(403).json({
      error: 'Forbidden: only the Platform Super Admin owner may generate official MediFlow hospital IDs.',
    });
    return;
  }

  const year = new Date().getUTCFullYear();
  let mediflowRegNumber = '';
  // Atomic synchronous increment in Node.js single-threaded event loop prevents duplicate IDs under concurrent Promise.all calls
  do {
    serverMediflowSequence += 1;
    mediflowRegNumber = `MFH-${year}-${String(serverMediflowSequence).padStart(6, '0')}`;
  } while (issuedMediflowNumbers.has(mediflowRegNumber));
  issuedMediflowNumbers.add(mediflowRegNumber);

  const hospitalUuid = crypto.randomUUID();
  const branchUuid = crypto.randomUUID();
  const branchCode = `BR-${mediflowRegNumber.slice(-4)}-01`;

  res.json({
    hospitalUuid,
    mediflowRegNumber,
    branchUuid,
    branchCode,
    nextSequence: serverMediflowSequence,
    issuedBy: user.email,
    issuedAt: new Date().toISOString(),
  });
});

// Explicitly block any attempt to promote or create another Platform Super Admin
app.post('/api/platform/super-admin/promote', (_req: Request, res: Response) => {
  res.status(403).json({
    error:
      'Security policy violation: Platform Super Admin is strictly limited to the single creator account. Promotion is permanently disabled.',
  });
});

// Private verification document upload (stores outside public web root; never publicly accessible)
app.post('/api/platform/documents/upload', async (req: Request, res: Response) => {
  try {
    const { applicationId, fileName, mimeType, base64Data } = req.body as {
      applicationId?: string;
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
    };

    if (!applicationId || !fileName || !mimeType || !base64Data) {
      res.status(400).json({ error: 'applicationId, fileName, mimeType, and base64Data are required.' });
      return;
    }
    if (!ALLOWED_DOC_MIMES.has(mimeType)) {
      res.status(400).json({ error: 'Only PDF, JPG, and PNG official verification documents are allowed.' });
      return;
    }

    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_DOC_BYTES) {
      res.status(400).json({ error: 'Document must be between 1 byte and 10 MB.' });
      return;
    }

    const docId = `doc-${crypto.randomUUID()}`;
    const ext = mimeType === 'application/pdf' ? 'pdf' : mimeType === 'image/png' ? 'png' : 'jpg';
    const safeAppFolder = applicationId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetDir = path.resolve(PRIVATE_DOCS_ROOT, safeAppFolder);
    const targetPath = path.resolve(targetDir, `${docId}.${ext}`);

    if (!targetPath.startsWith(PRIVATE_DOCS_ROOT + path.sep)) {
      res.status(400).json({ error: 'Invalid storage path.' });
      return;
    }

    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(targetPath, buffer);

    privateDocRegistry.set(docId, {
      docId,
      applicationId: safeAppFolder,
      filePath: targetPath,
      fileName: path.basename(fileName),
      mimeType,
      uploadedAt: new Date().toISOString(),
    });

    res.status(201).json({
      docId,
      storageKey: `private-hospital-docs/${safeAppFolder}/${docId}.${ext}`,
      fileSizeBytes: buffer.length,
    });
  } catch {
    res.status(500).json({ error: 'Failed to store private verification document.' });
  }
});

// Issue short-lived (5 min) HMAC-signed document stream URL — strictly Platform Super Admin only
app.post('/api/platform/documents/:docId/signed-url', async (req: Request, res: Response) => {
  const user = await resolveSuperAdminAuth(req);
  if (!user || !user.isSuperAdmin) {
    res.status(403).json({
      error: 'Access denied: only the Platform Super Admin may request signed URLs for private hospital documents.',
    });
    return;
  }

  const docId = req.params.docId;
  const record = privateDocRegistry.get(docId);
  if (!record) {
    res.status(404).json({ error: 'Private document record not found on server.' });
    return;
  }

  const expiresAt = Date.now() + 5 * 60 * 1000;
  const token = signDocumentStreamToken({ docId, exp: expiresAt, aud: user.email });
  res.json({
    signedUrl: `/api/platform/documents/stream/${encodeURIComponent(token)}`,
    expiresAt: new Date(expiresAt).toISOString(),
  });
});

// Stream private hospital verification document ONLY with valid, unexpired HMAC signature
app.get('/api/platform/documents/stream/:token', async (req: Request, res: Response) => {
  const verification = verifyDocumentStreamToken(req.params.token || '');
  if (!verification.valid || !verification.payload) {
    res.status(403).json({ error: verification.reason || 'Unauthorized document stream request.' });
    return;
  }

  const record = privateDocRegistry.get(verification.payload.docId);
  if (!record || !record.filePath.startsWith(PRIVATE_DOCS_ROOT + path.sep)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  try {
    const fileBytes = await fs.readFile(record.filePath);
    res.setHeader('Content-Type', record.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${record.fileName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(fileBytes);
  } catch {
    res.status(404).json({ error: 'Document binary unavailable.' });
  }
});

// ============================================================================
// MEDIFLOW AI OPERATIONAL ASSISTANT ENDPOINTS
// ============================================================================

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface AssistantContext {
  userRole?: 'super-admin' | 'admin' | 'receptionist' | 'doctor' | 'pharmacist' | 'patient';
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

  if (role === 'doctor' && /(today|waiting|queue|delay|summary|schedule|patient)/i.test(q)) {
    const doc = ctx.activeDoctor;
    if (doc) {
      return (
        `Doctor Operational Summary — ${doc.name} (${doc.departmentName}):\n` +
        `• Today's Scheduled Appointments: ${doc.todayAppointmentsCount}\n` +
        `• Now Serving Token: ${doc.nowServingToken ? `#${doc.nowServingToken}` : 'Idle'}\n` +
        `• Patients Currently Waiting: ${doc.waitingCount}\n` +
        `• Reported Delay: ${doc.delayMinutes > 0 ? `+${doc.delayMinutes} minutes` : 'On schedule'}\n\n` +
        `Reminder: Completing a consultation updates waiting estimates; doctors explicitly call the next patient when ready.`
      );
    }
  }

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
    const langInstruction =
      context.language && context.language !== 'English'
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
