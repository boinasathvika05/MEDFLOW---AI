# ABDM (Ayushman Bharat Digital Mission) — status and next steps

## What is built now (the data layer)
- Patients can save their ABHA number and ABHA address. Saved details are marked **not verified**; only the ABDM gateway can verify.
- Diagnostic reports are stored as structured results and shown in the patient's profile.
- Every report can be exported as an HL7 FHIR R4 document bundle (Composition, Patient, Practitioner, Organization, DiagnosticReport, Observations), which is the format ABDM uses for record sharing.
- Aadhaar numbers are never stored.

## What is NOT built yet (needs your NHA account and certification)
ABDM compliance is certified per software product, so it cannot be claimed until all of these are done:
1. Register the facility in the Healthcare Facility Registry (HFR) and get a facility ID.
2. Register the product on the ABDM sandbox and get a sandbox client ID and secret from NHA.
3. M1: create/verify ABHA and link care contexts (ABHA APIs need the client ID and secret).
4. M2: act as a Health Information Provider: discovery, linking, consent notification, encrypted data transfer.
5. M3: act as a Health Information User: request records with the patient's consent.
6. Validate the FHIR bundles against the NRCeS implementation guide (the bundles here are shaped for it but have not been validated).
7. Security test by a CERT-In empanelled auditor, then apply for sandbox exit and demo to NHA.
8. Get production credentials, then deploy.

Until step 8, describe the product as "ABDM-ready data layer", not "ABDM certified".
