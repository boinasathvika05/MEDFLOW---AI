import { Router, type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { ENV, getSupabaseServerClient, isGeminiConfigured } from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { createRateLimiter } from '../utils/security';
import { validateBody, aiChatBody } from '../utils/validate';

const MAX_MESSAGE_LENGTH = 1500;
const MAX_HISTORY_ITEMS = 6;

const MEDICAL_ADVICE_PATTERNS = [
  /\b(diagnos(e|is|ing)|prescrib(e|ed|ing|tion)|dosage|dose|mg\b|milligram|antibiotic|painkiller|medicine for|medication for|drug for|treatment for|treat my|cure for|what disease|do i have|symptoms? mean|should i take|take pills?|chest pain|heart attack|stroke|bleeding heavily|shortness of breath|suicid)/i,
];

function isMedicalAdviceQuery(text: string): boolean {
  return MEDICAL_ADVICE_PATTERNS.some((regex) => regex.test(text));
}

export function createAiRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  const aiRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 20,
    keyPrefix: 'ai-chat',
  });

  // Safe status check (no API key exposure)
  router.get('/api/ai/status', (_req: Request, res: Response) => {
    const configured = isGeminiConfigured();
    res.json({
      configured,
      mode: configured ? 'gemini' : 'unconfigured',
      model: configured ? 'gemini-4-hydrogen' : null,
      mcpConnected: false,
      mcpArchitecture: 'Role-scoped operational assistant (no external MCP connected)',
    });
  });

  // Authenticated, rate-limited, role-authorized Gemini operational assistant
  router.post(
    '/api/ai/chat',
    auth.authenticateFirebaseUser,
    aiRateLimiter,
    validateBody(aiChatBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      try {
        const { message, history = [], language = 'English' } = req.body as {
          message?: unknown;
          history?: Array<{ role?: string; content?: string }>;
          language?: string;
        };

        if (typeof message !== 'string' || !message.trim()) {
          res.status(400).json({ error: 'Please enter a valid text message.' });
          return;
        }

        const trimmedMessage = message.trim();
        if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
          res.status(400).json({
            error: `Message exceeds maximum allowed length of ${MAX_MESSAGE_LENGTH} characters.`,
          });
          return;
        }

        // Strict non-diagnostic clinical guardrail
        if (isMedicalAdviceQuery(trimmedMessage)) {
          await recordAuditLog({
            actorUid: user.uid,
            actorRole: user.platformRole,
            action: 'AI_CLINICAL_GUARDRAIL_TRIGGERED',
            targetType: 'ai_assistant',
            targetId: user.uid,
            outcome: 'SUCCESS',
            requestId: req.requestId,
          });
          res.json({
            reply:
              'I cannot provide medical diagnoses, prescriptions, dosages, or clinical treatment recommendations. ' +
              'For urgent or severe symptoms, please visit the 24/7 Emergency Department or contact emergency services immediately.\n\n' +
              'I can help with appointments, approximate live queue status, public department navigation, and hospital operations.',
            mode: isGeminiConfigured() ? 'gemini' : 'guardrail',
            guardrailTriggered: true,
          });
          return;
        }

        // Never fabricate or simulate AI replies when GEMINI_API_KEY is missing
        if (!isGeminiConfigured()) {
          res.status(503).json({
            error:
              'MediFlow AI Assistant requires GEMINI_API_KEY to be configured in Settings > Secrets.',
            code: 'AI_NOT_CONFIGURED',
          });
          return;
        }

        // Build trusted operational context from server-verified identity & database (NEVER trust browser-supplied patient/hospital data)
        const trustedContext: Record<string, unknown> = {
          verifiedRole: user.platformRole,
          hospitalCount: user.memberships.filter((m) => m.active).length,
          todayDate: new Date().toISOString().slice(0, 10),
        };

        const sb = getSupabaseServerClient();
        if (sb) {
          if (user.platformRole === 'patient' && user.patientId) {
            const { data: activeQueue } = await sb
              .from('queue_entries')
              .select('token_number, status, extended_status, checked_in_at')
              .eq('patient_id', user.patientId)
              .in('status', ['waiting', 'called', 'in-consultation'])
              .limit(3);
            trustedContext.patientActiveQueue = activeQueue ?? [];
          } else if (user.platformRole === 'doctor' && user.doctorId) {
            const { count } = await sb
              .from('queue_entries')
              .select('id', { count: 'exact', head: true })
              .eq('doctor_id', user.doctorId)
              .eq('status', 'waiting');
            trustedContext.doctorWaitingCount = count ?? 0;
          }
        }

        const ai = new GoogleGenAI({
          apiKey: ENV.GEMINI_API_KEY,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const safeLang =
          typeof language === 'string' && /^[a-zA-Z\s-]{2,32}$/.test(language)
            ? language.trim()
            : 'English';

        const systemInstruction = `You are MediFlow AI, a text-only hospital operations and patient coordination assistant operating strictly in ${user.platformRole.toUpperCase()} role mode.
Respond clearly in ${safeLang}.
STRICT RULES:
1. NEVER provide medical diagnosis, clinical triage, prescriptions, or dosage recommendations.
2. NEVER expose other patients' names, phone numbers, or private details.
3. NEVER expose restricted hospital clinical zones (Operating Theatres, ICU bays, inpatient rooms) to unauthorized users.
4. NEVER fabricate or promise exact waiting times; always describe estimates as approximate.
5. NEVER claim an external MCP server is connected.
6. Ground operational answers only in the server-verified context below. Keep responses concise (under 200 words).

SERVER-VERIFIED OPERATIONAL CONTEXT:
${JSON.stringify(trustedContext)}`;

        const safeHistory = Array.isArray(history)
          ? history
              .slice(-MAX_HISTORY_ITEMS)
              .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
              .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content!.slice(0, 600)}`)
          : [];

        const contents = [...safeHistory, `User: ${trimmedMessage}`].join('\n');

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
          },
        });

        const text = response.text?.trim();
        if (!text) {
          res.status(502).json({ error: 'AI service returned an empty response. Please retry.' });
          return;
        }

        res.json({ reply: text, mode: 'gemini' });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unexpected AI service error.';
        res.status(502).json({ error: msg });
      }
    }
  );

  return router;
}
