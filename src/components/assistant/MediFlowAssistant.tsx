import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Globe,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { UserRole } from '../../types/mediflow';
import { MCP_TOOL_CATALOG } from '../../mcp/toolRegistry';
import { sendAiChatApi } from '../../services/apiClient';
import { t } from '../../i18n';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: 'gemini' | 'simulated-demo';
}

interface MediFlowAssistantProps {
  role: UserRole;
  embedded?: boolean;
  open?: boolean;
  onClose?: () => void;
}

const ROLE_PROMPTS: Record<UserRole, string[]> = {
  'super-admin': [
    'Summarize pending hospital applications and verification status',
    'List active MediFlow registered hospitals and operational statuses',
    'Review recent platform security and approval audit entries',
    'Show Hospital Admin invitation and MFA activation coverage',
  ],
  patient: [
    'What is my current live queue position and estimated wait?',
    'How do I get from the Main Entrance to Cardiology OPD?',
    'What maternity and full-body health checkup packages are available?',
    'Which doctors are available today and what are OPD hours?',
  ],
  doctor: [
    'Summarize my live waiting queue and today’s schedule',
    'How many consultations have I completed and are there delays?',
    'What is current inpatient bed availability across departments?',
    'Where is the Diagnostic Lab located for patient referrals?',
  ],
  admin: [
    'Give me today’s hospital command summary and queue congestion',
    'Which departments have the longest wait times right now?',
    'Summarize current bed occupancy, surgeries, and lab/pharmacy backlogs',
    'List active hospital packages and campus branches',
  ],
  pharmacist: [
    'Summarize pending prescription reviews and low-stock medicines',
    'Which pharmacy orders are currently ready for pickup or delivery?',
    'List hospital pharmacy branches and active dispensing hours',
    'How do I check stock alerts for my hospital branch?',
  ],
  receptionist: [
    'Which patients are awaiting front-desk check-in at my branch?',
    'Show live waiting queue counts for doctors at this campus',
    'Which doctors are currently available for walk-in appointments?',
    'Summarize today’s scheduled appointments for my branch',
  ],
};

export const MediFlowAssistant: React.FC<MediFlowAssistantProps> = ({
  role,
  embedded = false,
  open = true,
  onClose,
}) => {
  const { session, activeHospital } = useMediFlow();
  const [language, setLanguage] = useState<'English' | 'Spanish' | 'Hindi' | 'French'>('English');
  const [showTools, setShowTools] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [aiMode, setAiMode] = useState<'gemini' | 'unconfigured'>('unconfigured');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        role === 'admin'
          ? `Waitless Turn Admin Operations Assistant ready for ${activeHospital?.name || 'Waitless Turn'}. Ask about live queue congestion, bed occupancy, doctor schedules, appointment check-ins, or hospital packages.`
          : role === 'receptionist'
            ? `Waitless Turn Front Desk Assistant ready for ${activeHospital?.name || 'Waitless Turn'}. Ask about patient check-ins, branch doctor availability, or live waiting room counts.`
            : role === 'doctor'
              ? `Waitless Turn Clinician Assistant ready for ${session?.name ?? 'Doctor'}. Ask about your live waiting queue, today’s appointment count, bed availability, or campus directions. (Text-only · Non-diagnostic operational assistant.)`
              : role === 'pharmacist'
                ? `Waitless Turn Pharmacy Operations Assistant ready for ${activeHospital?.name || 'Waitless Turn'}. Ask about dispensing workflows, branch hours, or inventory procedures.`
                : `Welcome to Waitless Turn Patient Assistant for ${activeHospital?.name || 'Waitless Turn'}. Ask about your live queue status, doctor availability, hospital directions, appointment check-in steps, or health packages. Note: I provide hospital guidance only — never medical diagnoses or prescriptions.`,
    },
  ]);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch('/api/ai/status')
      .then((r) => r.json())
      .then((data) => {
        setAiMode(data?.mode === 'gemini' ? 'gemini' : 'unconfigured');
      })
      .catch(() => setAiMode('unconfigured'));
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const authorizedTools = useMemo(
    () => MCP_TOOL_CATALOG.filter((t) => t.allowedRoles.includes(role)),
    [role]
  );

  const sendPrompt = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const res = await sendAiChatApi({
        message: trimmed,
        history: nextHistory.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        language,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content:
            res.data?.reply ||
            res.error ||
            'AI assistant is currently unavailable. Please configure GEMINI_API_KEY and sign in with Firebase.',
          mode: res.data?.mode === 'gemini' ? 'gemini' : undefined,
        },
      ]);
      if (res.data?.mode === 'gemini') {
        setAiMode('gemini');
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content:
            'The Waitless Turn service could not be reached. Please try again in a moment.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (!embedded && !open) return null;

  const panelBody = (
    <div
      className={`flex flex-col bg-white border border-[#DCE5E0] rounded-xl overflow-hidden ${
        embedded ? 'h-[calc(100vh-11rem)] min-h-[540px]' : 'h-full rounded-none border-0'
      }`}
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-[#E5ECE8] bg-[#FAFDFB] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#0F7655] text-white flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#10211B] flex items-center gap-2">
              {t("Waitless Turn Assistant ·")}{' '} {role === 'admin' ? 'Operations' : role === 'doctor' ? 'Clinician' : 'Patient'} {t("Mode")}
            </h2>
            <p className="text-[11px] text-[#546860]">
              {t("Text-only assistant ·")}{' '}
              {aiMode === 'gemini' ? 'Live Gemini API' : 'Gemini API Key Not Configured'} {t("· Scoped Tools (")}{authorizedTools.length})
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#DCE5E0] bg-white text-xs">
            <Globe className="w-3.5 h-3.5 text-[#0F7655]" />
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as typeof language)}
              aria-label={t("Assistant language")}
              className="bg-transparent font-medium text-[#10211B] focus:outline-none"
            >
              <option value="English">{t("English")}</option>
              <option value="Spanish">{t("Español")}</option>
              <option value="Hindi">हिन्दी</option>
              <option value="French">{t("Français")}</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => setShowTools((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
              showTools
                ? 'border-[#0F7655] bg-[#ECF6F2] text-[#0F7655]'
                : 'border-[#DCE5E0] bg-white text-[#546860] hover:text-[#10211B]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            {t("MCP Tools (")}{authorizedTools.length})
          </button>

          {!embedded && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Close AI Assistant")}
              className="p-1.5 rounded-lg text-[#546860] hover:bg-[#ECF3EF]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Clinical Guardrail Notice */}
      <div className="px-5 py-2.5 bg-[#FFFBEB] border-b border-[#FDE68A] text-[11px] text-[#92400E] flex items-center gap-2">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>
          <strong>{t("Non-Clinical Operational AI (Text-Only):")}</strong> {t("Does not provide medical diagnoses, prescriptions, dosages, or emergency triage. No external MCP server is connected in this prototype.")}
        </span>
      </div>

      {/* Optional MCP Tool Architecture Inspector */}
      {showTools && (
        <div className="px-5 py-3 bg-[#F6F9F7] border-b border-[#DCE5E0] max-h-48 overflow-y-auto">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F7655] mb-2">
            {t("MCP-Compatible Controlled Tool Blueprint (Authorized for")}{' '} {role.toUpperCase()} {t("· Local Simulation)")}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {authorizedTools.map((tool) => (
              <div
                key={tool.name}
                className="bg-white border border-[#E2EAE6] rounded-lg px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[#10211B]">{tool.name}</span>
                  {tool.requiresConfirmation && (
                    <span className="text-[10px] font-semibold text-[#B45309]">
                      {t("Confirm Required")}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#546860] mt-0.5">{tool.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Messages Stream */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#FAFCFB]">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                msg.role === 'user'
                  ? 'bg-[#0F7655] text-white'
                  : 'bg-white border border-[#DCE5E0] text-[#10211B]'
              }`}
            >
              {msg.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="bg-white border border-[#DCE5E0] rounded-xl px-4 py-3 text-xs text-[#546860] flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[#0F7655]" />
              {t("Querying live hospital state...")}
            </div>
          </div>
        )}
      </div>

      {/* Quick Prompts */}
      <div className="px-5 py-2.5 border-t border-[#E5ECE8] bg-white flex flex-wrap gap-1.5">
        {ROLE_PROMPTS[role].map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => sendPrompt(prompt)}
            className="text-left text-[11px] font-medium px-2.5 py-1.5 rounded-lg bg-[#F6F9F7] hover:bg-[#ECF5F1] border border-[#DCE5E0] text-[#10211B] transition-colors"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Text-only Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="p-4 border-t border-[#E5ECE8] bg-white flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`Type a question in ${language} (text-only assistant)...`}
          className="flex-1 px-3.5 py-2.5 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
        >
          <Send className="w-4 h-4" />
          {t("Send")}
        </button>
      </form>
    </div>
  );

  if (embedded) {
    return (
      <div className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Role-Scoped Operational Intelligence")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Waitless Turn Assistant")}
          </h1>
        </div>
        {panelBody}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Waitless Turn Assistant")}
      className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/40 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-lg h-full mf-glass-modal border-y-0 border-r-0">{panelBody}</div>
    </div>
  );
};
