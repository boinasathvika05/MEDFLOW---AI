import { getFreshIdToken } from '../lib/firebaseClient';

export interface ServerAuthProfile {
  uid: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  phone: string | null;
  platformRole:
    | 'platform_super_admin'
    | 'hospital_admin'
    | 'receptionist'
    | 'doctor'
    | 'pharmacist'
    | 'patient';
  active: boolean;
  memberships: Array<{
    id: string;
    hospitalId: string;
    branchId: string | null;
    role: 'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist' | 'patient';
    active: boolean;
    hospitalStatus: string;
    hospitalOperationalActive: boolean;
  }>;
  patientId: string | null;
  doctorId: string | null;
  authSource: 'firebase-id-token';
}

export interface ApiResponse<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & { idTokenOverride?: string; skipAuth?: boolean } = {}
): Promise<ApiResponse<T>> {
  const { idTokenOverride, skipAuth = false, headers: customHeaders, ...fetchOpts } = options;

  const execute = async (forceRefresh: boolean): Promise<Response> => {
    const headers = new Headers(customHeaders);
    if (!headers.has('Content-Type') && fetchOpts.body && typeof fetchOpts.body === 'string') {
      headers.set('Content-Type', 'application/json');
    }

    if (!skipAuth) {
      const token = idTokenOverride || (await getFreshIdToken(forceRefresh));
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    }

    return fetch(url, { ...fetchOpts, headers });
  };

  try {
    let res = await execute(false);
    if (res.status === 401 && !skipAuth && !idTokenOverride) {
      res = await execute(true);
    }

    const contentType = res.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
      ? ((await res.json()) as Record<string, unknown>)
      : undefined;

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          (typeof payload?.error === 'string' && payload.error) ||
          `Request failed with status ${res.status}.`,
        code: typeof payload?.code === 'string' ? payload.code : undefined,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: payload as T,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error reaching MediFlow API.',
    };
  }
}

export async function fetchAuthenticatedProfile(
  idTokenOverride?: string
): Promise<ApiResponse<ServerAuthProfile>> {
  return apiFetch<ServerAuthProfile>('/api/auth/me', {
    method: 'GET',
    idTokenOverride,
  });
}

export async function auditLogoutApi(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout-audit', { method: 'POST' });
  } catch {
    // non-fatal audit call on logout
  }
}

export async function generateHospitalIdsApi(): Promise<
  ApiResponse<{
    hospitalUuid: string;
    mediflowRegNumber: string;
    branchUuid: string;
    branchCode: string;
    nextSequence?: number;
  }>
> {
  return apiFetch('/api/platform/hospitals/generate-id', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function uploadPrivateVerificationDocApi(payload: {
  applicationId: string;
  fileName: string;
  mimeType: string;
  base64Data: string;
}): Promise<
  ApiResponse<{
    docId: string;
    storageKey: string;
    fileSizeBytes: number;
  }>
> {
  return apiFetch('/api/platform/documents/upload', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function sendAiChatApi(payload: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  language: string;
}): Promise<
  ApiResponse<{
    reply: string;
    mode: string;
    guardrailTriggered?: boolean;
  }>
> {
  return apiFetch('/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
