/**
 * HL7 FHIR R4 export of a diagnostic report, shaped as an ABDM-style "Document Bundle"
 * (Composition + Patient + Practitioner + Organization + DiagnosticReport + Observations).
 * This is the data layer for ABDM health-record sharing. It has NOT yet been validated against the
 * NHA sandbox or the NRCeS Implementation Guide: that happens during ABDM M2/M3 testing.
 */
export interface FhirReportInput {
  reportId: string;
  reportCode: string;
  testName: string;
  category: string;
  issuedAt: string;
  conclusion?: string | null;
  results: Array<{
    parameter: string;
    value: string | number;
    unit?: string | null;
    refLow?: number | null;
    refHigh?: number | null;
    flag?: 'LOW' | 'HIGH' | 'NORMAL' | null;
  }>;
  patient: { id: string; name: string; gender?: string | null; dateOfBirth?: string | null; phone?: string | null; abhaNumber?: string | null; abhaAddress?: string | null };
  practitioner: { name: string; license?: string | null };
  organization: { id: string; name: string };
}

const ABHA_SYSTEM = 'https://healthid.abdm.gov.in';
const urn = (kind: string, id: string) => `urn:uuid:${id}:${kind}`;

const GENDER: Record<string, 'male' | 'female' | 'other' | 'unknown'> = {
  Male: 'male', Female: 'female', 'Non-binary': 'other', Other: 'other',
};

const FLAG_CODE: Record<string, { code: string; display: string }> = {
  LOW: { code: 'L', display: 'Low' },
  HIGH: { code: 'H', display: 'High' },
  NORMAL: { code: 'N', display: 'Normal' },
};

export function buildDiagnosticReportBundle(r: FhirReportInput): Record<string, unknown> {
  const patientRef = urn('Patient', r.patient.id);
  const practRef = urn('Practitioner', r.reportId);
  const orgRef = urn('Organization', r.organization.id);
  const drRef = urn('DiagnosticReport', r.reportId);
  const compRef = urn('Composition', r.reportId);

  const identifiers: Array<Record<string, unknown>> = [];
  if (r.patient.abhaNumber) identifiers.push({ system: ABHA_SYSTEM, value: r.patient.abhaNumber });
  if (r.patient.abhaAddress) identifiers.push({ system: `${ABHA_SYSTEM}/address`, value: r.patient.abhaAddress });

  const observations = r.results.map((o, i) => {
    const numeric = typeof o.value === 'number' || (typeof o.value === 'string' && o.value.trim() !== '' && Number.isFinite(Number(o.value)));
    const obs: Record<string, unknown> = {
      resourceType: 'Observation',
      id: `${r.reportId}-obs-${i + 1}`,
      status: 'final',
      code: { text: o.parameter },
      subject: { reference: patientRef },
      effectiveDateTime: r.issuedAt,
    };
    if (numeric) {
      obs.valueQuantity = { value: Number(o.value), ...(o.unit ? { unit: o.unit } : {}) };
    } else {
      obs.valueString = String(o.value);
    }
    if (o.flag && FLAG_CODE[o.flag]) {
      obs.interpretation = [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', ...FLAG_CODE[o.flag] }] }];
    }
    if (o.refLow != null || o.refHigh != null) {
      obs.referenceRange = [{
        ...(o.refLow != null ? { low: { value: o.refLow, ...(o.unit ? { unit: o.unit } : {}) } } : {}),
        ...(o.refHigh != null ? { high: { value: o.refHigh, ...(o.unit ? { unit: o.unit } : {}) } } : {}),
      }];
    }
    return obs;
  });
  const obsRefs = observations.map((o) => ({ reference: `urn:uuid:${String(o.id)}` }));

  const entries: Array<Record<string, unknown>> = [
    {
      fullUrl: compRef,
      resource: {
        resourceType: 'Composition',
        id: `${r.reportId}-composition`,
        status: 'final',
        type: { coding: [{ system: 'http://snomed.info/sct', code: '721981007', display: 'Diagnostic studies report' }], text: 'Diagnostic Report-Record' },
        subject: { reference: patientRef },
        date: r.issuedAt,
        author: [{ reference: practRef }],
        title: 'Diagnostic Report-Record',
        custodian: { reference: orgRef },
        section: [{ title: r.testName, entry: [{ reference: drRef }] }],
      },
    },
    {
      fullUrl: patientRef,
      resource: {
        resourceType: 'Patient',
        id: r.patient.id,
        ...(identifiers.length ? { identifier: identifiers } : {}),
        name: [{ text: r.patient.name }],
        gender: GENDER[r.patient.gender ?? ''] ?? 'unknown',
        ...(r.patient.dateOfBirth ? { birthDate: r.patient.dateOfBirth } : {}),
        ...(r.patient.phone ? { telecom: [{ system: 'phone', value: r.patient.phone }] } : {}),
      },
    },
    {
      fullUrl: practRef,
      resource: {
        resourceType: 'Practitioner',
        id: `${r.reportId}-practitioner`,
        name: [{ text: r.practitioner.name }],
        ...(r.practitioner.license ? { identifier: [{ system: 'https://doctor.ndhm.gov.in', value: r.practitioner.license }] } : {}),
      },
    },
    { fullUrl: orgRef, resource: { resourceType: 'Organization', id: r.organization.id, name: r.organization.name } },
    {
      fullUrl: drRef,
      resource: {
        resourceType: 'DiagnosticReport',
        id: r.reportId,
        identifier: [{ system: 'https://waitlessturn.app/diagnostic-report', value: r.reportCode }],
        status: 'final',
        category: [{ text: r.category }],
        code: { text: r.testName },
        subject: { reference: patientRef },
        issued: r.issuedAt,
        performer: [{ reference: orgRef }],
        result: obsRefs,
        ...(r.conclusion ? { conclusion: r.conclusion } : {}),
      },
    },
    ...observations.map((o) => ({ fullUrl: `urn:uuid:${String(o.id)}`, resource: o })),
  ];

  return {
    resourceType: 'Bundle',
    id: `${r.reportId}-bundle`,
    meta: { lastUpdated: r.issuedAt, versionId: '1' },
    identifier: { system: 'https://waitlessturn.app/bundle', value: r.reportCode },
    type: 'document',
    timestamp: r.issuedAt,
    entry: entries,
  };
}

export function flagForResult(value: string | number, low?: number | null, high?: number | null): 'LOW' | 'HIGH' | 'NORMAL' | null {
  const n = typeof value === 'number' ? value : value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(n) || (low == null && high == null)) return null;
  if (low != null && n < low) return 'LOW';
  if (high != null && n > high) return 'HIGH';
  return 'NORMAL';
}
