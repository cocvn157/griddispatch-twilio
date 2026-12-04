import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeLanguage } from "../shared/outageEngine.js";
import type { HandoffPayload, SupportedLanguage } from "../shared/protocol.js";

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export interface TwimlRelayOptions {
  wsUrl: string;
  handoffActionUrl: string;
  language?: string;
  feederId?: string;
  welcomeGreeting?: string;
}

const DEFAULT_GREETINGS: Record<SupportedLanguage, string> = {
  "en-US":
    "GridDispatch Voice electrical outage control. Describe your outage, pole tag, or wire hazard, or press 1 to confirm life-support medical priority, 2 for a downed energized line hazard lock, 3 to dispatch a bucket crew, or 9 to transfer to the Control-Room Supervisor.",
  "vi-VN":
    "Tổng đài điều độ sự cố điện GridDispatch Voice xin nghe. Vui lòng mô tả vị trí mất điện hoặc dây điện đứt, hoặc bấm phím 1 xác nhận ưu tiên y tế, phím 2 khóa khẩn cấp dây điện đứt có điện, phím 3 điều xe gầu kỹ thuật, phím 9 gặp điều độ viên trưởng.",
  "es-US":
    "Centro de despacho electrico GridDispatch Voice. Describa el corte o cable caido, o presione 1 para prioridad medica de soporte vital, 2 para bloqueo por linea energizada caida, 3 para despachar camion canasta, o 9 para el Supervisor de Sala de Control."
};

export function buildConversationRelayTwiml(opts: TwimlRelayOptions): string {
  const lang = normalizeLanguage(opts.language);
  const feederId = opts.feederId || "FDR-402";
  const greeting = opts.welcomeGreeting || DEFAULT_GREETINGS[lang];

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${escapeXml(opts.handoffActionUrl)}">
    <ConversationRelay url="${escapeXml(opts.wsUrl)}" welcomeGreeting="${escapeXml(greeting)}" ttsProvider="Google" transcriptionProvider="Deepgram" language="${escapeXml(lang)}" interruptible="true" dtmfDetection="true">
      <Language code="en-US" ttsProvider="Google" transcriptionProvider="Deepgram" />
      <Language code="vi-VN" ttsProvider="Google" transcriptionProvider="Deepgram" />
      <Language code="es-US" ttsProvider="Google" transcriptionProvider="Deepgram" />
      <Parameter name="language" value="${escapeXml(lang)}" />
      <Parameter name="feederId" value="${escapeXml(feederId)}" />
    </ConversationRelay>
  </Connect>
</Response>`;
}

export function buildHandoffTwiml(
  handoff: HandoffPayload | null,
  supervisorNumber: string
): string {
  const dialNumber = escapeXml(supervisorNumber);
  if (!handoff) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">Transferring outage call to the Control-Room System Operator and Field Crew Dispatch desk.</Say>
  <Dial>${dialNumber}</Dial>
</Response>`;
  }

  const feeder = escapeXml(handoff.feederId);
  const crew = escapeXml(handoff.crewUnitId);
  const eta = escapeXml(String(handoff.crewEtaMin));

  if (handoff.priority === "P0_DOWNED_ENERGIZED_LINE") {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">Emergency P0 downed energized line lockout on feeder ${feeder}. Maintain 35 feet clearance. Crew ${crew} ETA is ${eta} minutes. Connecting immediately to the Control-Room Supervisor.</Say>
  <Dial>${dialNumber}</Dial>
</Response>`;
  }

  if (handoff.priority === "P1_MEDICAL_BASELINE_OUTAGE") {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">Priority P1 medical baseline outage on feeder ${feeder}. Priority bucket crew ${crew} ETA is ${eta} minutes. Connecting to the Control-Room Supervisor.</Say>
  <Dial>${dialNumber}</Dial>
</Response>`;
  }

  const priorityLabel = escapeXml(handoff.priority.replace(/_/g, " "));
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">Connecting ${priorityLabel} packet for feeder ${feeder} with crew ${crew}, ETA ${eta} minutes, to the Control-Room Supervisor.</Say>
  <Dial>${dialNumber}</Dial>
</Response>`;
}

export function computeTwilioSignature(
  authToken: string,
  fullUrl: string,
  params: Record<string, string>
): string {
  const sortedKeys = Object.keys(params).sort();
  let data = fullUrl;
  for (const key of sortedKeys) {
    data += key + params[key];
  }
  return createHmac("sha1", authToken).update(data, "utf-8").digest("base64");
}

export function verifyTwilioSignature(
  authToken: string,
  fullUrl: string,
  params: Record<string, string>,
  headerSignature: string | undefined
): boolean {
  if (!authToken || !headerSignature) return false;
  const expected = computeTwilioSignature(authToken, fullUrl, params);
  const a = Buffer.from(expected, "utf-8");
  const b = Buffer.from(headerSignature.trim(), "utf-8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
