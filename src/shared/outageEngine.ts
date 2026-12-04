import { getScenarioById } from "./feederScenarios.js";
import type {
  CallerContext,
  CrewDispatchStatus,
  DispatchCallReceipt,
  FeederTelemetry,
  HandoffPayload,
  IncomingRelayMessage,
  OutageAssessment,
  OutagePriority,
  SafetyChecklistItem,
  ScadaAction,
  ScadaBreakerState,
  SupportedLanguage,
  TranscriptEntry,
  WireFrameEvent
} from "./protocol.js";
import { maskAccountNumber, maskMeterNumber, maskPhoneNumber, sanitizeHandoffPacket } from "./redaction.js";

export interface LlmConfig {
  provider: "deterministic" | "gemini" | "openai";
  apiKey?: string;
  model?: string;
}

export function normalizeLanguage(raw?: string): SupportedLanguage {
  const v = (raw || "").trim().toLowerCase();
  if (v.startsWith("vi")) return "vi-VN";
  if (v.startsWith("es")) return "es-US";
  return "en-US";
}

export function getDefaultTelemetry(feederId?: string): FeederTelemetry {
  return { ...getScenarioById(feederId).telemetry };
}

export function getDefaultCallerContext(feederId?: string): CallerContext {
  return { ...getScenarioById(feederId).callerContext };
}

const P0_DOWNED_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "downed_power_line", regex: /\b(?:downed|fallen|snapped|broken)\s+(?:power\s+)?(?:line|wire|cable|conductor)\b/i },
  { label: "wire_on_ground", regex: /\b(?:wire|line|cable|conductor)\s+(?:on|across|in|touching)\s+(?:(?:the|our|my|a|this|that)\s+)?(?:ground|road|street|asphalt|driveway|yard|water|car|vehicle|fence)\b/i },
  { label: "live_energized_wire", regex: /\b(?:live\s+wire|energized\s+line|energized\s+wire|sparking\s+on\s+the\s+(?:street|ground|road|fence)|wire\s+is\s+sparking)\b/i },
  { label: "de_energize_urgent", regex: /\b(?:de-?energize|cut\s+the\s+feeder|kill\s+the\s+line|electrocution)\b/i },
  { label: "vi_downed_wire", regex: /dây\s+điện\s+(?:đứt|rơi|chạm\s+đất|tóe\s+lửa)|đứt\s+dây\s+điện/i },
  { label: "es_downed_wire", regex: /cable\s+(?:ca[ií]do|energizado|roto)|l[ií]nea\s+ca[ií]da|chispas\s+en\s+la\s+calle/i }
];

const P1_MEDICAL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "life_support", regex: /\b(?:life[\s-]?support|medical\s+baseline|medical\s+priority)\b/i },
  { label: "oxygen_ventilator", regex: /\b(?:oxygen\s+concentrator|ventilator|dialysis|cpap|bipap|suction\s+pump|infusion\s+pump)\b/i },
  { label: "medical_battery_low", regex: /\b(?:battery\s+(?:backup|reserve|running\s+low)|hours?\s+left\s+on\s+battery)\b/i },
  { label: "vi_medical", regex: /máy\s+thở|máy\s+tạo\s+oxy|thiết\s+bị\s+y\s+tế|chạy\s+thận/i },
  { label: "es_medical", regex: /soporte\s+vital|concentrador\s+de\s+ox[ií]geno|respirador|di[aá]lisis/i }
];

const P2_ARC_FAULT_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "transformer_bang", regex: /\b(?:transformer\s+(?:blew|exploded|popped|sparking|arcing|smoking|on\s+fire)|loud\s+bang\b.*\btransformer)\b/i },
  { label: "pole_arc_fault", regex: /\b(?:arc(?:ing)?\s+flash|blue\s+arc|pole\s+(?:smoking|sparking|burning)|fuse\s+cutout|blown\s+fuse|burnt\s+smell)\b/i },
  { label: "partial_voltage", regex: /\b(?:half[\s-]?power|half\s+the\s+building\s+lights|flickering\s+dim|brownout|partial\s+voltage)\b/i },
  { label: "vi_transformer", regex: /nổ\s+biến\s+áp|trạm\s+biến\s+áp\s+nổ|cột\s+điện\s+tóe\s+lửa|mùi\s+khét/i },
  { label: "es_transformer", regex: /transformador\s+(?:explot[oó]|quem[oó])|chispas\s+en\s+el\s+poste|olor\s+a\s+quemado/i }
];

export interface EvaluateOutageInput {
  utterances: string[];
  language: SupportedLanguage;
  telemetry: FeederTelemetry;
  callerContext: CallerContext;
  dtmfHistory: string[];
  hazardLockOverride?: boolean;
  medicalPriorityOverride?: boolean;
  bucketCrewDispatchedOverride?: boolean;
  supervisorEscalatedOverride?: boolean;
}

export interface EvaluateOutageOutput {
  assessment: OutageAssessment;
  spokenResponse: string;
}

function priorityRank(p: OutagePriority): 0 | 1 | 2 | 3 {
  switch (p) {
    case "P0_DOWNED_ENERGIZED_LINE":
      return 0;
    case "P1_MEDICAL_BASELINE_OUTAGE":
      return 1;
    case "P2_TRANSFORMER_ARC_FAULT":
      return 2;
    case "P3_RESIDENTIAL_OUTAGE":
      return 3;
  }
}

function buildSafetyChecklist(params: {
  priority: OutagePriority;
  hazardLocked: boolean;
  medicalPriorityConfirmed: boolean;
  bucketCrewDispatched: boolean;
  supervisorEscalated: boolean;
}): SafetyChecklistItem[] {
  const {
    priority,
    hazardLocked,
    medicalPriorityConfirmed,
    bucketCrewDispatched,
    supervisorEscalated
  } = params;

  const items: SafetyChecklistItem[] = [];

  if (priority === "P0_DOWNED_ENERGIZED_LINE" || hazardLocked) {
    items.push(
      {
        id: "clearance-35ft",
        label: "Maintain 35-foot exclusion perimeter from downed conductor and fences",
        status: "ENFORCED"
      },
      {
        id: "scada-lockout",
        label: "Block automatic recloser & open feeder breaker via SCADA",
        status: "ENFORCED"
      },
      {
        id: "standby-911",
        label: "Alert local Fire/Police perimeter guard while line crew rolls",
        status: "REQUIRED"
      }
    );
  } else if (priority === "P2_TRANSFORMER_ARC_FAULT") {
    items.push(
      {
        id: "clearance-25ft",
        label: "Keep 25 feet clear of arcing pole and switch off sensitive loads",
        status: "ENFORCED"
      },
      {
        id: "lateral-isolate",
        label: "Verify lateral cutout isolation before transformer inspection",
        status: "REQUIRED"
      }
    );
  } else {
    items.push({
      id: "verify-breaker",
      label: "Confirm main service panel breaker & check AMI smart-meter ping",
      status: "MONITOR"
    });
  }

  if (priority === "P1_MEDICAL_BASELINE_OUTAGE" || medicalPriorityConfirmed) {
    items.push({
      id: "medical-priority",
      label: "Life-support / medical baseline priority flagged on outage ticket",
      status: medicalPriorityConfirmed ? "VERIFIED" : "REQUIRED"
    });
  }

  items.push({
    id: "crew-dispatch",
    label: "Field bucket / trouble crew assigned with live ETA telemetry",
    status: bucketCrewDispatched ? "VERIFIED" : "REQUIRED"
  });

  if (supervisorEscalated) {
    items.push({
      id: "supervisor-transfer",
      label: "Warm transfer queued to Control-Room System Operator",
      status: "ENFORCED"
    });
  }

  return items;
}

function buildLocalizedSpokenResponse(params: {
  language: SupportedLanguage;
  telemetry: FeederTelemetry;
  callerContext: CallerContext;
  assessment: OutageAssessment;
}): string {
  const { language, telemetry, callerContext, assessment } = params;
  const fdr = telemetry.feederId;
  const pole = callerContext.poleTag;
  const crew = assessment.crewUnitId;
  const eta = assessment.crewEtaMin;
  const etr = assessment.estimatedRestorationMin;
  const affected = assessment.affectedCustomers;

  if (language === "vi-VN") {
    if (assessment.priority === "P0_DOWNED_ENERGIZED_LINE") {
      return `Cảnh báo khẩn cấp P0 dây điện đứt trên tuyến ${fdr} tại trụ ${pole}. Đứng cách xa ít nhất 35 feet, coi dây vẫn đang có điện và không chạm vào hàng rào hay vũng nước. SCADA đã khóa máy cắt bảo vệ, đội xe gầu ${crew} dự kiến có mặt trong ${eta} phút. Bấm phím 9 để nối máy trực ban điều độ ngay.`;
    }
    if (assessment.priority === "P1_MEDICAL_BASELINE_OUTAGE") {
      return `Đã xác nhận ưu tiên y tế P1 trên tuyến ${fdr} ảnh hưởng ${affected} khách hàng. Xe gầu ${crew} đang di chuyển với thời gian dự kiến ${eta} phút, thời gian khôi phục ước tính ${etr} phút. Bấm phím 3 để xác nhận điều xe gầu hoặc phím 9 để gặp điều độ viên trưởng.`;
    }
    if (assessment.priority === "P2_TRANSFORMER_ARC_FAULT") {
      return `Đã ghi nhận sự cố phóng điện máy biến áp P2 trên tuyến ${fdr} ảnh hưởng ${affected} khách hàng. Giữ khoảng cách an toàn 25 feet quanh trụ ${pole}. Xe gầu ${crew} dự kiến đến trong ${eta} phút, ước tính khôi phục sau ${etr} phút.`;
    }
    return `Đã ghi nhận mất điện khu vực P3 trên tuyến ${fdr} với ${affected} khách hàng bị ảnh hưởng. Hệ thống đo đếm AMI đang kiểm tra cầu chì nhánh, đội xử lý sự cố ${crew} dự kiến đến trong ${eta} phút và khôi phục khoảng ${etr} phút.`;
  }

  if (language === "es-US") {
    if (assessment.priority === "P0_DOWNED_ENERGIZED_LINE") {
      return `Alerta critica P0 por cable caido en el alimentador ${fdr}, poste ${pole}. Mantengase al menos a 35 pies de distancia, asuma que la linea esta energizada y no toque cercas ni charcos. SCADA bloqueo el reconectador y la cuadrilla ${crew} llegara en ${eta} minutos. Presione 9 para transferir al supervisor de control.`;
    }
    if (assessment.priority === "P1_MEDICAL_BASELINE_OUTAGE") {
      return `Prioridad medica P1 confirmada en el alimentador ${fdr} con ${affected} clientes afectados. La cuadrilla ${crew} tiene llegada estimada en ${eta} minutos y restauracion estimada en ${etr} minutos. Presione 3 para confirmar camion canasta o 9 para el supervisor.`;
    }
    if (assessment.priority === "P2_TRANSFORMER_ARC_FAULT") {
      return `Falla de arco en transformador P2 registrada en el alimentador ${fdr} con ${affected} clientes afectados. Mantengase a 25 pies del poste ${pole}. La cuadrilla ${crew} llegara en ${eta} minutos, con restauracion estimada en ${etr} minutos.`;
    }
    return `Corte residencial P3 registrado en el alimentador ${fdr} con ${affected} clientes sin servicio. El equipo ${crew} tiene llegada estimada en ${eta} minutos y restauracion estimada en ${etr} minutos.`;
  }

  // Default: en-US
  if (assessment.priority === "P0_DOWNED_ENERGIZED_LINE") {
    const medSuffix = assessment.medicalPriorityConfirmed
      ? " Medical baseline priority is also locked on this ticket."
      : "";
    return `Emergency P0 downed energized line on feeder ${fdr} near pole ${pole}. Stay at least 35 feet away, assume the wire is live, and do not touch fences, vehicles, or standing water. Control room SCADA is locking out the recloser to de-energize ${fdr}; bucket crew ${crew} ETA is ${eta} minutes.${medSuffix} Press 9 to transfer directly to the Control-Room Supervisor.`;
  }
  if (assessment.priority === "P1_MEDICAL_BASELINE_OUTAGE") {
    const batteryNote =
      callerContext.backupBatteryHours !== null
        ? ` We logged ${callerContext.backupBatteryHours} hours of backup battery reserve.`
        : "";
    return `Priority P1 medical baseline outage confirmed on feeder ${fdr} affecting ${affected} of ${telemetry.feederCustomerCount} feeder customers.${batteryNote} Priority bucket crew ${crew} ETA is ${eta} minutes with estimated restoration in ${etr} minutes. Press 3 to confirm bucket dispatch or press 9 for the Control-Room Supervisor.`;
  }
  if (assessment.priority === "P2_TRANSFORMER_ARC_FAULT") {
    return `Priority P2 transformer arc fault logged on feeder ${fdr} near pole ${pole}, affecting ${affected} customers. Stay at least 25 feet clear of the pole and switch off major appliances. Heavy bucket crew ${crew} ETA is ${eta} minutes with estimated restoration in ${etr} minutes.`;
  }
  return `Residential outage P3 logged on feeder ${fdr} affecting ${affected} of ${telemetry.feederCustomerCount} feeder customers. Smart-meter AMI telemetry confirms lateral isolation; trouble crew ${crew} ETA is ${eta} minutes with estimated restoration in ${etr} minutes. Press 1 for life-support medical priority or 2 if you see a downed wire.`;
}

export function evaluateOutage(input: EvaluateOutageInput): EvaluateOutageOutput {
  const combined = input.utterances.join(" \n ");
  const matchedSignals: string[] = [];

  let detectedDowned = false;
  let detectedMedical = input.callerContext.medicalBaselineEnrolled;
  let detectedArcFault = false;

  for (const rule of P0_DOWNED_PATTERNS) {
    if (rule.regex.test(combined)) {
      detectedDowned = true;
      matchedSignals.push(rule.label);
    }
  }
  for (const rule of P1_MEDICAL_PATTERNS) {
    if (rule.regex.test(combined)) {
      detectedMedical = true;
      matchedSignals.push(rule.label);
    }
  }
  for (const rule of P2_ARC_FAULT_PATTERNS) {
    if (rule.regex.test(combined)) {
      detectedArcFault = true;
      matchedSignals.push(rule.label);
    }
  }

  const dtmf1 = input.dtmfHistory.includes("1");
  const dtmf2 = input.dtmfHistory.includes("2");
  const dtmf3 = input.dtmfHistory.includes("3");
  const dtmf9 = input.dtmfHistory.includes("9");

  if (dtmf1) matchedSignals.push("dtmf_1_medical_priority");
  if (dtmf2) matchedSignals.push("dtmf_2_downed_line_lock");
  if (dtmf3) matchedSignals.push("dtmf_3_bucket_crew_dispatch");
  if (dtmf9) matchedSignals.push("dtmf_9_supervisor_transfer");

  const hazardLocked = Boolean(input.hazardLockOverride || detectedDowned || dtmf2);
  const medicalPriorityConfirmed = Boolean(
    input.medicalPriorityOverride || detectedMedical || dtmf1
  );
  const supervisorEscalated = Boolean(input.supervisorEscalatedOverride || dtmf9);

  let priority: OutagePriority = "P3_RESIDENTIAL_OUTAGE";
  if (hazardLocked) {
    priority = "P0_DOWNED_ENERGIZED_LINE";
  } else if (medicalPriorityConfirmed) {
    priority = "P1_MEDICAL_BASELINE_OUTAGE";
  } else if (detectedArcFault) {
    priority = "P2_TRANSFORMER_ARC_FAULT";
  }

  const bucketCrewDispatched = Boolean(
    input.bucketCrewDispatchedOverride ||
      dtmf3 ||
      priority === "P0_DOWNED_ENERGIZED_LINE" ||
      priority === "P1_MEDICAL_BASELINE_OUTAGE"
  );

  const stormPenaltyMin =
    (input.telemetry.rainStormActive ? 10 : 0) +
    (input.telemetry.windGustMph >= 40 ? 15 : input.telemetry.windGustMph >= 25 ? 5 : 0);

  let clearanceFeet = 0;
  let scadaAction: ScadaAction = "VERIFY_AMI_PING";
  let recommendedBreakerState: ScadaBreakerState = input.telemetry.breakerState;
  let crewDispatchStatus: CrewDispatchStatus = "STANDBY";
  let crewEtaMin = input.telemetry.baseCrewEtaMin;
  let estimatedRestorationMin = 65 + stormPenaltyMin;
  let affectedCustomers = Math.max(
    1,
    input.telemetry.affectedLateralCustomers || input.telemetry.amiMetersOffline
  );

  if (priority === "P0_DOWNED_ENERGIZED_LINE") {
    clearanceFeet = 35;
    scadaAction = "OPEN_BREAKER_LOCKOUT";
    recommendedBreakerState = "DE_ENERGIZED_LOCKED";
    crewDispatchStatus = supervisorEscalated
      ? "SUPERVISOR_ESCALATED"
      : "EMERGENCY_FIRST_RESPONDER";
    crewEtaMin = Math.max(6, Math.min(12, input.telemetry.baseCrewEtaMin));
    estimatedRestorationMin = 75 + stormPenaltyMin;
    // Opening the main feeder breaker affects the whole feeder segment until sectionalized.
    affectedCustomers = input.telemetry.feederCustomerCount;
  } else if (priority === "P1_MEDICAL_BASELINE_OUTAGE") {
    clearanceFeet = 0;
    scadaAction = "PRIORITY_SWITCH_REROUTE";
    recommendedBreakerState = "LATERAL_ISOLATED";
    crewDispatchStatus = supervisorEscalated ? "SUPERVISOR_ESCALATED" : "BUCKET_DISPATCHED";
    crewEtaMin = Math.max(8, input.telemetry.baseCrewEtaMin - (dtmf3 ? 2 : 0));
    estimatedRestorationMin = 35 + Math.round(stormPenaltyMin * 0.5);
  } else if (priority === "P2_TRANSFORMER_ARC_FAULT") {
    clearanceFeet = 25;
    scadaAction = "ISOLATE_LATERAL_FUSE";
    recommendedBreakerState = "LATERAL_ISOLATED";
    crewDispatchStatus = supervisorEscalated
      ? "SUPERVISOR_ESCALATED"
      : bucketCrewDispatched
        ? "BUCKET_DISPATCHED"
        : "STANDBY";
    crewEtaMin = Math.max(12, input.telemetry.baseCrewEtaMin - (dtmf3 ? 3 : 0));
    estimatedRestorationMin = 55 + stormPenaltyMin;
  } else {
    clearanceFeet = 0;
    scadaAction = "VERIFY_AMI_PING";
    recommendedBreakerState =
      input.telemetry.amiMetersOffline > 0 ? "LATERAL_ISOLATED" : "ENERGIZED";
    crewDispatchStatus = supervisorEscalated
      ? "SUPERVISOR_ESCALATED"
      : bucketCrewDispatched
        ? "BUCKET_DISPATCHED"
        : "STANDBY";
    crewEtaMin = Math.max(15, input.telemetry.baseCrewEtaMin - (dtmf3 ? 4 : 0));
    estimatedRestorationMin = 60 + stormPenaltyMin;
  }

  const etrLabel =
    priority === "P0_DOWNED_ENERGIZED_LINE"
      ? `~${estimatedRestorationMin} min (post-clearance)`
      : priority === "P1_MEDICAL_BASELINE_OUTAGE"
        ? `~${estimatedRestorationMin} min (medical priority)`
        : `~${estimatedRestorationMin} min`;

  const safetyChecklist = buildSafetyChecklist({
    priority,
    hazardLocked,
    medicalPriorityConfirmed,
    bucketCrewDispatched,
    supervisorEscalated
  });

  const callerSafetyInstruction =
    priority === "P0_DOWNED_ENERGIZED_LINE"
      ? "Stay at least 35 feet away from the downed conductor, assume it is energized at 12.47 kV+, keep bystanders back from fences and standing water, and await Fire/Line-Crew clearance."
      : priority === "P1_MEDICAL_BASELINE_OUTAGE"
        ? "Keep portable backup oxygen/ventilator battery active; notify 911 immediately if battery falls below 30 minutes while utility bucket crew executes priority feeder switching."
        : priority === "P2_TRANSFORMER_ARC_FAULT"
          ? "Maintain 25-foot clearance from the pole transformer, switch off HVAC/major appliances to prevent voltage surge damage, and do not touch service meter panels."
          : "Verify your main service breaker is closed, keep refrigerator doors shut to preserve cold storage, and avoid connecting unapproved generators to wall outlets.";

  const dispatcherAction =
    priority === "P0_DOWNED_ENERGIZED_LINE"
      ? `SCADA OPEN_BREAKER_LOCKOUT on ${input.telemetry.feederId} (${input.telemetry.substationName}); roll ${input.telemetry.nearestCrewUnit} (ETA ${crewEtaMin} min) with 911 perimeter standby.`
      : priority === "P1_MEDICAL_BASELINE_OUTAGE"
        ? `Flag OMS medical-baseline priority on ${input.telemetry.feederId}; dispatch ${input.telemetry.nearestCrewUnit} (ETA ${crewEtaMin} min) and stage portable backup generator if ETR exceeds battery reserve.`
        : priority === "P2_TRANSFORMER_ARC_FAULT"
          ? `Isolate lateral cutout at ${input.callerContext.poleTag}; dispatch heavy bucket crew ${input.telemetry.nearestCrewUnit} (ETA ${crewEtaMin} min) with replacement transformer.`
          : `Confirm AMI smart-meter outage cluster (${affectedCustomers} customers) on ${input.telemetry.feederId}; route ${input.telemetry.nearestCrewUnit} (ETA ${crewEtaMin} min).`;

  const assessment: OutageAssessment = {
    priority,
    severityRank: priorityRank(priority),
    hazardLocked,
    medicalPriorityConfirmed,
    bucketCrewDispatched,
    supervisorEscalated,
    clearanceFeet,
    scadaAction,
    recommendedBreakerState,
    crewDispatchStatus,
    crewUnitId: input.telemetry.nearestCrewUnit,
    crewEtaMin,
    feederCustomerCount: input.telemetry.feederCustomerCount,
    affectedCustomers,
    estimatedRestorationMin,
    etrLabel,
    safetyChecklist,
    matchedSignals,
    callerSafetyInstruction,
    dispatcherAction,
    requiresImmediateSupervisorTransfer: supervisorEscalated
  };

  const spokenResponse = buildLocalizedSpokenResponse({
    language: input.language,
    telemetry: input.telemetry,
    callerContext: input.callerContext,
    assessment
  });

  return { assessment, spokenResponse };
}

export function tokenizeForRelay(text: string): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 3) {
    const slice = words.slice(i, i + 3).join(" ");
    chunks.push(i + 3 < words.length ? `${slice} ` : slice);
  }
  return chunks;
}

export interface SessionHandleResult {
  tokens: string[];
  fullResponse: string;
  endCall: boolean;
  handoff: HandoffPayload | null;
  receipt: DispatchCallReceipt;
  events: WireFrameEvent[];
}

export class OutageDispatchSession {
  private callSid = `CA-GD-${Math.random().toString(16).slice(2, 8).toUpperCase()}`;
  private language: SupportedLanguage = "en-US";
  private rawCallerPhone = "";
  private callerMasked = "***-***-0000";
  private callState: DispatchCallReceipt["callState"] = "active";
  private telemetry: FeederTelemetry = getDefaultTelemetry();
  private callerContext: CallerContext = getDefaultCallerContext();
  private utterances: string[] = [];
  private dtmfHistory: string[] = [];
  private bargeInCount = 0;
  private hazardLocked = false;
  private medicalPriorityConfirmed = false;
  private bucketCrewDispatched = false;
  private supervisorEscalated = false;
  private transcript: TranscriptEntry[] = [];
  private handoff: HandoffPayload | null = null;
  private assessment: OutageAssessment;
  private eventSeq = 0;

  constructor(private readonly llmConfig: LlmConfig = { provider: "deterministic" }) {
    this.assessment = evaluateOutage({
      utterances: [],
      language: this.language,
      telemetry: this.telemetry,
      callerContext: this.callerContext,
      dtmfHistory: []
    }).assessment;
  }

  public getCallSid(): string {
    return this.callSid;
  }

  public getRawCallerPhone(): string {
    return this.rawCallerPhone;
  }

  public getRawAccountNumber(): string {
    return this.callerContext.accountNumber;
  }

  public getRawMeterNumber(): string {
    return this.callerContext.meterNumber;
  }

  private nextId(prefix: string): string {
    this.eventSeq += 1;
    return `${prefix}-${this.eventSeq}`;
  }

  private makeEvent(
    direction: WireFrameEvent["direction"],
    eventType: string,
    summary: string,
    payload: unknown
  ): WireFrameEvent {
    return {
      id: this.nextId("evt"),
      callSid: this.callSid,
      direction,
      eventType,
      summary,
      payload,
      timestamp: new Date().toISOString()
    };
  }

  public buildRedactedHandoff(): HandoffPayload {
    const rawSummary =
      this.utterances.join(" | ") ||
      `Outage ticket ${this.assessment.priority} on feeder ${this.telemetry.feederId} at pole ${this.callerContext.poleTag}.`;

    const sanitized = sanitizeHandoffPacket(
      {
        callSid: this.callSid,
        feederId: this.telemetry.feederId,
        substationName: this.telemetry.substationName,
        voltageKv: this.telemetry.voltageKv,
        language: this.language,
        callerMasked: this.callerMasked,
        accountMasked: maskAccountNumber(this.callerContext.accountNumber),
        meterMasked: maskMeterNumber(this.callerContext.meterNumber),
        poleTag: this.callerContext.poleTag,
        sectorLocation: this.callerContext.callerLocation,
        priority: this.assessment.priority,
        hazardLocked: this.assessment.hazardLocked,
        medicalPriorityConfirmed: this.assessment.medicalPriorityConfirmed,
        bucketCrewDispatched: this.assessment.bucketCrewDispatched,
        clearanceFeet: this.assessment.clearanceFeet,
        scadaAction: this.assessment.scadaAction,
        recommendedBreakerState: this.assessment.recommendedBreakerState,
        crewDispatchStatus: this.assessment.crewDispatchStatus,
        crewUnitId: this.assessment.crewUnitId,
        crewEtaMin: this.assessment.crewEtaMin,
        feederCustomerCount: this.assessment.feederCustomerCount,
        affectedCustomers: this.assessment.affectedCustomers,
        estimatedRestorationMin: this.assessment.estimatedRestorationMin,
        etrLabel: this.assessment.etrLabel,
        safetyChecklist: this.assessment.safetyChecklist,
        redactedSummary: rawSummary,
        callerSafetyInstruction: this.assessment.callerSafetyInstruction,
        dispatcherAction: this.assessment.dispatcherAction,
        dtmfHistory: [...this.dtmfHistory],
        bargeInCount: this.bargeInCount,
        dispatchedAt: new Date().toISOString()
      },
      this.rawCallerPhone,
      this.callerContext.accountNumber,
      this.callerContext.meterNumber
    );

    this.handoff = sanitized;
    return sanitized;
  }

  public getReceipt(): DispatchCallReceipt {
    return {
      callSid: this.callSid,
      language: this.language,
      callerMasked: this.callerMasked,
      callState: this.callState,
      telemetry: { ...this.telemetry },
      callerContext: {
        ...this.callerContext,
        accountNumber: maskAccountNumber(this.callerContext.accountNumber),
        meterNumber: maskMeterNumber(this.callerContext.meterNumber)
      },
      assessment: {
        ...this.assessment,
        safetyChecklist: this.assessment.safetyChecklist.map((i) => ({ ...i })),
        matchedSignals: [...this.assessment.matchedSignals]
      },
      dtmfHistory: [...this.dtmfHistory],
      bargeInCount: this.bargeInCount,
      transcript: this.transcript.map((t) => ({ ...t })),
      handoff: this.handoff ? { ...this.handoff } : null,
      updatedAt: new Date().toISOString()
    };
  }

  public updateTelemetry(
    telemetryPatch?: Partial<FeederTelemetry>,
    callerPatch?: Partial<CallerContext>
  ): DispatchCallReceipt {
    if (telemetryPatch) {
      this.telemetry = { ...this.telemetry, ...telemetryPatch };
    }
    if (callerPatch) {
      this.callerContext = { ...this.callerContext, ...callerPatch };
    }
    const evaluated = evaluateOutage({
      utterances: this.utterances,
      language: this.language,
      telemetry: this.telemetry,
      callerContext: this.callerContext,
      dtmfHistory: this.dtmfHistory,
      hazardLockOverride: this.hazardLocked,
      medicalPriorityOverride: this.medicalPriorityConfirmed,
      bucketCrewDispatchedOverride: this.bucketCrewDispatched,
      supervisorEscalatedOverride: this.supervisorEscalated
    });
    this.assessment = evaluated.assessment;
    this.telemetry.breakerState = evaluated.assessment.recommendedBreakerState;
    return this.getReceipt();
  }

  private async maybeRewriteWithByoLlm(
    deterministicText: string,
    signal?: AbortSignal
  ): Promise<string> {
    if (
      this.llmConfig.provider === "deterministic" ||
      !this.llmConfig.apiKey ||
      signal?.aborted
    ) {
      return deterministicText;
    }
    // Optional BYO-LLM enhancement; falls back immediately on error or abort.
    try {
      if (this.llmConfig.provider === "openai") {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.llmConfig.apiKey}`
          },
          body: JSON.stringify({
            model: this.llmConfig.model || "gpt-4o-mini",
            max_tokens: 140,
            temperature: 0.2,
            messages: [
              {
                role: "system",
                content:
                  "You are GridDispatch Voice, an electrical utility emergency dispatcher. Keep every safety clearance distance, feeder ID, ETA, and ETR number exact. Respond in <= 3 concise spoken sentences."
              },
              { role: "user", content: deterministicText }
            ]
          }),
          signal
        });
        if (!res.ok) return deterministicText;
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const out = json.choices?.[0]?.message?.content?.trim();
        return out || deterministicText;
      }
    } catch {
      return deterministicText;
    }
    return deterministicText;
  }

  public async handleMessage(
    msg: IncomingRelayMessage,
    signal?: AbortSignal
  ): Promise<SessionHandleResult> {
    const events: WireFrameEvent[] = [];

    if (msg.type === "setup") {
      if (msg.callSid) this.callSid = msg.callSid;
      if (msg.from) {
        this.rawCallerPhone = msg.from;
        this.callerMasked = maskPhoneNumber(msg.from);
      }

      const cp = msg.customParameters || {};
      if (cp.language) this.language = normalizeLanguage(cp.language);

      const scenario = getScenarioById(cp.scenarioId || cp.feederId);
      this.telemetry = { ...scenario.telemetry };
      this.callerContext = { ...scenario.callerContext };

      if (cp.feederId) this.telemetry.feederId = cp.feederId;
      if (cp.poleTag) this.callerContext.poleTag = cp.poleTag;
      if (cp.callerLocation) this.callerContext.callerLocation = cp.callerLocation;
      if (cp.accountNumber) this.callerContext.accountNumber = cp.accountNumber;
      if (cp.meterNumber) this.callerContext.meterNumber = cp.meterNumber;
      if (cp.medicalBaselineEnrolled === "true") {
        this.callerContext.medicalBaselineEnrolled = true;
      }
      if (cp.feederCustomerCount && !Number.isNaN(Number(cp.feederCustomerCount))) {
        this.telemetry.feederCustomerCount = Number(cp.feederCustomerCount);
      }
      if (cp.affectedLateralCustomers && !Number.isNaN(Number(cp.affectedLateralCustomers))) {
        this.telemetry.affectedLateralCustomers = Number(cp.affectedLateralCustomers);
      }

      this.callState = "active";
      const evaluated = evaluateOutage({
        utterances: this.utterances,
        language: this.language,
        telemetry: this.telemetry,
        callerContext: this.callerContext,
        dtmfHistory: this.dtmfHistory,
        hazardLockOverride: this.hazardLocked,
        medicalPriorityOverride: this.medicalPriorityConfirmed,
        bucketCrewDispatchedOverride: this.bucketCrewDispatched,
        supervisorEscalatedOverride: this.supervisorEscalated
      });
      this.assessment = evaluated.assessment;

      this.transcript.push({
        id: this.nextId("tr"),
        role: "system",
        text: `ConversationRelay connected on ${this.telemetry.feederId} (${this.telemetry.substationName}, ${this.telemetry.voltageKv} kV). Caller ${this.callerMasked}.`,
        language: this.language,
        timestamp: new Date().toISOString()
      });

      events.push(
        this.makeEvent(
          "IN",
          "setup",
          `Session bound ${this.callSid} · ${this.telemetry.feederId} (${this.language})`,
          {
            callSid: this.callSid,
            callerMasked: this.callerMasked,
            feederId: this.telemetry.feederId,
            language: this.language
          }
        )
      );

      return {
        tokens: [],
        fullResponse: "",
        endCall: false,
        handoff: null,
        receipt: this.getReceipt(),
        events
      };
    }

    if (msg.type === "interrupt") {
      this.bargeInCount += 1;
      this.callState = "interrupted";
      const lastDispatcher = [...this.transcript]
        .reverse()
        .find((t) => t.role === "dispatcher");
      if (lastDispatcher) {
        lastDispatcher.interrupted = true;
      }

      this.transcript.push({
        id: this.nextId("tr"),
        role: "system",
        text: `Caller barge-in detected (${msg.durationUntilInterruptMs ?? 0} ms) — active TTS token stream aborted via AbortController.`,
        language: this.language,
        timestamp: new Date().toISOString()
      });

      events.push(
        this.makeEvent(
          "IN",
          "interrupt",
          `Barge-in #${this.bargeInCount} aborted active token stream`,
          {
            bargeInCount: this.bargeInCount,
            durationUntilInterruptMs: msg.durationUntilInterruptMs ?? 0,
            utteranceUntilInterrupt: msg.utteranceUntilInterrupt || ""
          }
        )
      );

      return {
        tokens: [],
        fullResponse: "",
        endCall: false,
        handoff: null,
        receipt: this.getReceipt(),
        events
      };
    }

    if (msg.type === "dtmf") {
      const digit = String(msg.digit || "").trim();
      this.dtmfHistory.push(digit);
      this.callState = "active";

      let responsePrefix = "";
      let shouldEnd = false;

      if (digit === "1") {
        this.medicalPriorityConfirmed = true;
        this.callerContext.medicalBaselineEnrolled = true;
        responsePrefix =
          this.language === "vi-VN"
            ? "Phím 1: Đã xác nhận ưu tiên thiết bị y tế duy trì sự sống. "
            : this.language === "es-US"
              ? "Digito 1: Prioridad medica de soporte vital confirmada. "
              : "DTMF 1 confirmed: Life-support and medical baseline priority is now locked on your outage ticket. ";
      } else if (digit === "2") {
        this.hazardLocked = true;
        responsePrefix =
          this.language === "vi-VN"
            ? "Phím 2: Đã kích hoạt khóa nguy hiểm dây điện đứt có điện. "
            : this.language === "es-US"
              ? "Digito 2: Bloqueo de peligro por linea energizada caida activado. "
              : "DTMF 2 activated: Downed energized line hazard lock engaged. ";
      } else if (digit === "3") {
        this.bucketCrewDispatched = true;
        responsePrefix =
          this.language === "vi-VN"
            ? "Phím 3: Đã điều động xe gầu kỹ thuật tới hiện trường. "
            : this.language === "es-US"
              ? "Digito 3: Camion canasta despachado hacia su sector. "
              : "DTMF 3 confirmed: Field bucket crew dispatch order transmitted to mobile terminal. ";
      } else if (digit === "9") {
        this.supervisorEscalated = true;
        this.callState = "escalated";
        shouldEnd = true;
        responsePrefix =
          this.language === "vi-VN"
            ? "Phím 9: Đang chuyển máy trực tiếp tới Điều độ viên trưởng kèm hồ sơ đã ẩn thông tin cá nhân. "
            : this.language === "es-US"
              ? "Digito 9: Transfiriendo al Supervisor de Sala de Control con paquete redactado. "
              : "DTMF 9 confirmed: Transferring you immediately to the Control-Room Supervisor with your redacted SCADA outage packet. ";
      } else {
        responsePrefix =
          "Unrecognized keypad tone. Press 1 for life-support medical priority, 2 for downed energized line hazard lock, 3 to dispatch bucket crew, or 9 for Control-Room Supervisor. ";
      }

      const evaluated = evaluateOutage({
        utterances: this.utterances,
        language: this.language,
        telemetry: this.telemetry,
        callerContext: this.callerContext,
        dtmfHistory: this.dtmfHistory,
        hazardLockOverride: this.hazardLocked,
        medicalPriorityOverride: this.medicalPriorityConfirmed,
        bucketCrewDispatchedOverride: this.bucketCrewDispatched,
        supervisorEscalatedOverride: this.supervisorEscalated
      });

      this.assessment = evaluated.assessment;
      this.telemetry.breakerState = evaluated.assessment.recommendedBreakerState;

      const fullResponse = `${responsePrefix}${evaluated.spokenResponse}`.trim();
      const tokens = tokenizeForRelay(fullResponse);
      const handoff = shouldEnd ? this.buildRedactedHandoff() : null;

      this.transcript.push({
        id: this.nextId("tr"),
        role: "caller",
        text: `[DTMF ${digit}]`,
        language: this.language,
        timestamp: new Date().toISOString()
      });
      this.transcript.push({
        id: this.nextId("tr"),
        role: "dispatcher",
        text: fullResponse,
        language: this.language,
        timestamp: new Date().toISOString()
      });

      events.push(
        this.makeEvent(
          "IN",
          "dtmf",
          `DTMF ${digit} -> ${this.assessment.priority} (${this.assessment.scadaAction})`,
          {
            digit,
            priority: this.assessment.priority,
            scadaAction: this.assessment.scadaAction,
            crewUnitId: this.assessment.crewUnitId,
            crewEtaMin: this.assessment.crewEtaMin
          }
        )
      );

      events.push(
        this.makeEvent(
          "OUT",
          shouldEnd ? "text+end" : "text",
          shouldEnd
            ? `Streaming ${tokens.length} tokens + ConversationRelay end handoff`
            : `Streaming ${tokens.length} ConversationRelay tokens`,
          { tokenCount: tokens.length, endCall: shouldEnd }
        )
      );

      return {
        tokens,
        fullResponse,
        endCall: shouldEnd,
        handoff,
        receipt: this.getReceipt(),
        events
      };
    }

    // msg.type === "prompt"
    if (msg.lang) {
      this.language = normalizeLanguage(msg.lang);
    }
    const promptText = String(msg.voicePrompt || "").trim();
    if (promptText) {
      this.utterances.push(promptText);
      this.transcript.push({
        id: this.nextId("tr"),
        role: "caller",
        text: promptText,
        language: this.language,
        timestamp: new Date().toISOString()
      });
    }
    this.callState = "active";

    const evaluated = evaluateOutage({
      utterances: this.utterances,
      language: this.language,
      telemetry: this.telemetry,
      callerContext: this.callerContext,
      dtmfHistory: this.dtmfHistory,
      hazardLockOverride: this.hazardLocked,
      medicalPriorityOverride: this.medicalPriorityConfirmed,
      bucketCrewDispatchedOverride: this.bucketCrewDispatched,
      supervisorEscalatedOverride: this.supervisorEscalated
    });

    this.assessment = evaluated.assessment;
    if (evaluated.assessment.hazardLocked) this.hazardLocked = true;
    if (evaluated.assessment.medicalPriorityConfirmed) {
      this.medicalPriorityConfirmed = true;
    }
    if (evaluated.assessment.bucketCrewDispatched) {
      this.bucketCrewDispatched = true;
    }
    this.telemetry.breakerState = evaluated.assessment.recommendedBreakerState;

    const finalText = await this.maybeRewriteWithByoLlm(evaluated.spokenResponse, signal);
    const tokens = tokenizeForRelay(finalText);

    this.transcript.push({
      id: this.nextId("tr"),
      role: "dispatcher",
      text: finalText,
      language: this.language,
      timestamp: new Date().toISOString()
    });

    // Refresh redacted handoff snapshot so GET /api/handoff/:callSid is always current.
    this.buildRedactedHandoff();

    events.push(
      this.makeEvent(
        "IN",
        "prompt",
        `Caller utterance triaged as ${this.assessment.priority} (${this.assessment.clearanceFeet} ft clearance)`,
        {
          priority: this.assessment.priority,
          matchedSignals: this.assessment.matchedSignals,
          scadaAction: this.assessment.scadaAction,
          etrMin: this.assessment.estimatedRestorationMin
        }
      )
    );

    events.push(
      this.makeEvent(
        "OUT",
        "text",
        `Streaming ${tokens.length} ConversationRelay tokens`,
        {
          tokenCount: tokens.length,
          priority: this.assessment.priority
        }
      )
    );

    return {
      tokens,
      fullResponse: finalText,
      endCall: false,
      handoff: null,
      receipt: this.getReceipt(),
      events
    };
  }
}
