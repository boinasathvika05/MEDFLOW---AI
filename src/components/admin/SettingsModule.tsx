import React, { useState } from 'react';
import { RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { t } from '../../i18n';

export const SettingsModule: React.FC = () => {
  const { state, activeHospital, updateHospital, updateQueuePolicy, resetDemoData } = useMediFlow();

  const [name, setName] = useState(activeHospital.name);
  const [address, setAddress] = useState(activeHospital.address);
  const [city, setCity] = useState(activeHospital.city);
  const [phone, setPhone] = useState(activeHospital.phone);
  const [email, setEmail] = useState(activeHospital.email);
  const [opdHours, setOpdHours] = useState(activeHospital.opdHours);
  const [emergencyHours, setEmergencyHours] = useState(activeHospital.emergencyHours);

  const [apptWindowMins, setApptWindowMins] = useState(
    state.queuePolicy.appointmentWindowMinutes
  );
  const [graceMins, setGraceMins] = useState(state.queuePolicy.lateArrivalGraceMinutes);
  const [congestionThreshold, setCongestionThreshold] = useState(
    state.queuePolicy.congestionThresholdWaiting
  );
  const [walkInNote, setWalkInNote] = useState(state.queuePolicy.walkInInsertionNote);
  const [allowEmergency, setAllowEmergency] = useState(state.queuePolicy.allowEmergencyOverride);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateHospital(activeHospital.id, {
      name: name.trim(),
      address: address.trim(),
      city: city.trim(),
      phone: phone.trim(),
      email: email.trim(),
      opdHours: opdHours.trim(),
      emergencyHours: emergencyHours.trim(),
    });
    updateQueuePolicy({
      appointmentWindowMinutes: Number(apptWindowMins) || 15,
      lateArrivalGraceMinutes: Number(graceMins) || 15,
      congestionThresholdWaiting: Number(congestionThreshold) || 4,
      walkInInsertionNote: walkInNote.trim(),
      allowEmergencyOverride: allowEmergency,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-[#546860]">
          {t("Hospital Configuration, Queue Policy & Prototype Scope Disclosure")}
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
          {t("Hospital Settings")}
        </h1>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-white border border-[#E2EAE6] rounded-xl p-6">
          <h2 className="text-base font-semibold text-[#10211B]">
            {t("Hospital Identity, Hours & Queue Policy")}
          </h2>
          <p className="text-xs text-[#546860] mt-0.5">
            {t("Changes update across Admin, Doctor, Patient, Live Queues, and Waitless Turn immediately.")}
          </p>

          <form onSubmit={handleSave} className="space-y-4 mt-5">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Active Hospital Name")}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Street Address")}
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("City / ZIP")}</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Phone")}</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Email")}</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Outpatient (OPD) Hours")}
                </label>
                <input
                  type="text"
                  value={opdHours}
                  onChange={(e) => setOpdHours(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Emergency Desk Hours")}
                </label>
                <input
                  type="text"
                  value={emergencyHours}
                  onChange={(e) => setEmergencyHours(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-[#E8EFEA] space-y-3">
              <h3 className="text-sm font-semibold text-[#10211B]">{t("Configurable Queue Policies")}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                    {t("Appointment Window (Min)")}
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={apptWindowMins}
                    onChange={(e) => setApptWindowMins(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                    {t("Late Arrival Grace (Min)")}
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={graceMins}
                    onChange={(e) => setGraceMins(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                    {t("Congestion Alert (Waiting)")}
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={25}
                    value={congestionThreshold}
                    onChange={(e) => setCongestionThreshold(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Walk-in Insertion & Queue Scheduling Policy")}
                </label>
                <input
                  type="text"
                  value={walkInNote}
                  onChange={(e) => setWalkInNote(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#10211B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowEmergency}
                  onChange={(e) => setAllowEmergency(e.target.checked)}
                  className="accent-[#0F7655]"
                />
                {t("Allow authorized receptionists to trigger Emergency Queue Priority Override")}
              </label>
            </div>

            <div className="pt-3 border-t border-[#E8EFEA] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={resetDemoData}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t("Reset All Demo Data")}
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                <Save className="w-4 h-4" />
                {t("Save Hospital Settings")}
              </button>
            </div>
          </form>
        </section>

        <section className="xl:col-span-5 bg-white border border-[#E2EAE6] rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#0F7655] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#10211B]">
                {t("Prototype vs. Production Architecture")}
              </h2>
              <p className="text-xs text-[#546860] mt-0.5">
                {t("Transparent scope boundary for hospital demonstrations")}
              </p>
            </div>
          </div>

          <div className="divide-y divide-[#ECF2EE] text-xs">
            {[
              {
                capability: 'Role-Isolated Authentication',
                prototype: 'Separate Admin, Doctor (with invitation tokens), and Patient (simulated OTP) portals backed by browser session storage',
                production: 'Enterprise SSO/OIDC, real SMS OTP gateway, MFA, RBAC & immutable HIPAA/NABH audit trails',
              },
              {
                capability: 'Manual Reception Check-in & Live Queues',
                prototype: 'Receptionists manually check in arriving appointment patients or register walk-ins into independent doctor queues with live automatic progression and wait estimation',
                production: 'Multi-branch reception consoles synced over real-time WebSockets with hospital HIS/EMR and display boards',
              },
              {
                capability: 'Patient Notifications',
                prototype: 'In-app Simulated SMS / WhatsApp / App Push / Email feed (no real external messages dispatched)',
                production: 'Twilio SMS, WhatsApp Business API, and native iOS/Android push notifications',
              },
              {
                capability: 'Waitless Turn Navigate',
                prototype: 'Interactive multi-floor SVG campus maps and step-by-step indoor directions (no live BLE/GPS hardware)',
                production: 'Real campus GIS + indoor BLE/UWB beacons + accessible corridor routing',
              },
              {
                capability: 'Text-Only AI & MCP Tool Layer',
                prototype: 'Server-side Gemini text assistant grounded in local MCP-compatible tool catalog (no external MCP server connected)',
                production: 'BAA-covered LLM connected to governed hospital MCP servers with strict RBAC enforcement',
              },
            ].map((row) => (
              <div key={row.capability} className="py-3">
                <div className="font-semibold text-[#10211B]">{row.capability}</div>
                <div className="mt-1 text-[#546860]">
                  <span className="font-medium text-[#0F7655]">{t("Prototype:")}</span> {row.prototype}
                </div>
                <div className="mt-0.5 text-[#647870]">
                  <span className="font-medium text-[#3C5048]">{t("Production:")}</span> {row.production}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
