export type SupportedLanguage = "en-US" | "vi-VN" | "es-US";

export type OutagePriority =
  | "P0_DOWNED_ENERGIZED_LINE"
  | "P1_MEDICAL_BASELINE_OUTAGE"
  | "P2_TRANSFORMER_ARC_FAULT"
  | "P3_RESIDENTIAL_OUTAGE";

export type ScadaBreakerState =
  | "ENERGIZED"
  | "TRIPPED_LOCKOUT"
  | "DE_ENERGIZED_LOCKED"
  | "LATERAL_ISOLATED";

export type ScadaAction =
  | "OPEN_BREAKER_LOCKOUT"
  | "PRIORITY_SWITCH_REROUTE"
  | "ISOLATE_LATERAL_FUSE"
  | "VERIFY_AMI_PING";

export type CrewDispatchStatus =
  | "STANDBY"
  | "BUCKET_DISPATCHED"
  | "EMERGENCY_FIRST_RESPONDER"
  | "SUPERVISOR_ESCALATED";

export type SafetyChecklistStatus = "ENFORCED" | "REQUIRED" | "VERIFIED" | "MONITOR";

export interface SafetyChecklistItem {
  id: string;
  label: string;
  status: SafetyChecklistStatus;
}

export type IncomingRelayMessage =
  | {
      type: "setup";
      callSid: string;
      from?: string;
      to?: string;
      customParameters?: Record<string, string>;
    }
  | {
      type: "prompt";
      voicePrompt: string;
      lang?: string;
    }
  | {
      type: "interrupt";
      utteranceUntilInterrupt?: string;
      durationUntilInterruptMs?: number;
    }
  | {
      type: "dtmf";
      digit: string;
    };

export interface OutgoingTextMessage {
  type: "text";
  token: string;
  last: boolean;
}

export interface OutgoingEndMessage {
  type: "end";
  handoffData?: string;
}

export interface OutgoingLanguageMessage {
  type: "language";
  ttsLanguage: SupportedLanguage;
  transcriptionLanguage: SupportedLanguage;
}

export type OutgoingRelayMessage =
  | OutgoingTextMessage
  | OutgoingEndMessage
  | OutgoingLanguageMessage;

export interface FeederTelemetry {
  feederId: string;
  substationName: string;
  voltageKv: number;
  breakerState: ScadaBreakerState;
  feederCustomerCount: number;
  affectedLateralCustomers: number;
  medicalBaselineOnFeeder: number;
  amiMetersOffline: number;
  windGustMph: number;
  rainStormActive: boolean;
  nearestCrewUnit: string;
  baseCrewEtaMin: number;
}

export interface CallerContext {
  callerLocation: string;
  poleTag: string;
  accountNumber: string;
  meterNumber: string;
  medicalBaselineEnrolled: boolean;
  backupBatteryHours: number | null;
}

export interface OutageAssessment {
  priority: OutagePriority;
  severityRank: 0 | 1 | 2 | 3;
  hazardLocked: boolean;
  medicalPriorityConfirmed: boolean;
  bucketCrewDispatched: boolean;
  supervisorEscalated: boolean;
  clearanceFeet: number;
  scadaAction: ScadaAction;
  recommendedBreakerState: ScadaBreakerState;
  crewDispatchStatus: CrewDispatchStatus;
  crewUnitId: string;
  crewEtaMin: number;
  feederCustomerCount: number;
  affectedCustomers: number;
  estimatedRestorationMin: number;
  etrLabel: string;
  safetyChecklist: SafetyChecklistItem[];
  matchedSignals: string[];
  callerSafetyInstruction: string;
  dispatcherAction: string;
  requiresImmediateSupervisorTransfer: boolean;
}

export interface RedactionAudit {
  accountNumbersRedacted: number;
  meterIdsRedacted: number;
  phoneNumbersMasked: number;
  medicalSerialsRedacted: number;
  emailAddressesRedacted: number;
  safeForExternalDispatch: boolean;
  redactionHash: string;
  auditedAt: string;
}

export interface HandoffPayload {
  callSid: string;
  feederId: string;
  substationName: string;
  voltageKv: number;
  language: SupportedLanguage;
  callerMasked: string;
  accountMasked: string;
  meterMasked: string;
  poleTag: string;
  sectorLocation: string;
  priority: OutagePriority;
  hazardLocked: boolean;
  medicalPriorityConfirmed: boolean;
  bucketCrewDispatched: boolean;
  clearanceFeet: number;
  scadaAction: ScadaAction;
  recommendedBreakerState: ScadaBreakerState;
  crewDispatchStatus: CrewDispatchStatus;
  crewUnitId: string;
  crewEtaMin: number;
  feederCustomerCount: number;
  affectedCustomers: number;
  estimatedRestorationMin: number;
  etrLabel: string;
  safetyChecklist: SafetyChecklistItem[];
  redactedSummary: string;
  callerSafetyInstruction: string;
  dispatcherAction: string;
  dtmfHistory: string[];
  bargeInCount: number;
  redactionAudit: RedactionAudit;
  dispatchedAt: string;
}

export interface TranscriptEntry {
  id: string;
  role: "caller" | "dispatcher" | "system";
  text: string;
  language: SupportedLanguage;
  timestamp: string;
  interrupted?: boolean;
}

export interface WireFrameEvent {
  id: string;
  callSid: string;
  direction: "IN" | "OUT" | "SYS";
  eventType: string;
  summary: string;
  payload: unknown;
  timestamp: string;
}

export interface DispatchCallReceipt {
  callSid: string;
  language: SupportedLanguage;
  callerMasked: string;
  callState: "active" | "interrupted" | "escalated" | "completed";
  telemetry: FeederTelemetry;
  callerContext: CallerContext;
  assessment: OutageAssessment;
  dtmfHistory: string[];
  bargeInCount: number;
  transcript: TranscriptEntry[];
  handoff: HandoffPayload | null;
  updatedAt: string;
}
