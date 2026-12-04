import type { HandoffPayload, RedactionAudit } from "./protocol.js";

const ACCOUNT_REGEX =
  /\b(?:ACCT|ACCOUNT|ACC|UTIL(?:ITY)?\s*ID|TÀI KHOẢN|CUENTA)\s*(?:NO\.?|NUMBER|#|:|-)?\s*[A-Z0-9]{2,4}-?[0-9]{4,12}(?:-[0-9]{2,6})?\b/gi;

const METER_REGEX =
  /\b(?:MTR|METER|AMI|CÔNG TƠ|MEDIDOR)\s*(?:NO\.?|NUMBER|#|:|-)?\s*[A-Z0-9]{2,4}-?[0-9]{4,10}\b/gi;

const MEDICAL_SERIAL_REGEX =
  /\b(?:SN-OXY|O2-SER|VENT|MED-ID|LIFE-SUP|SERIAL)\s*(?:#|:|-)\s*[A-Z0-9-]{4,14}\b|\b(?:SN-OXY|O2-SER|MED-ID|LIFE-SUP)\s+[A-Z0-9-]{4,14}\b/gi;

const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

const PHONE_REGEX =
  /(?:\+?(?:1|44|84|34|65|61)[-\s.]?)?(?:\(?\d{3}\)?[-\s.]?\d{3,4}[-\s.]?\d{4})\b|\+\d{8,15}\b/g;

export function maskPhoneNumber(rawPhone?: string): string {
  if (!rawPhone || !rawPhone.trim()) return "***-***-0000";
  if (/^\*{3}-\*{3}-\d{4}$/.test(rawPhone.trim())) return rawPhone.trim();
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length < 4) return "***-***-0000";
  return `***-***-${digits.slice(-4)}`;
}

export function maskAccountNumber(rawAccount?: string): string {
  if (!rawAccount || !rawAccount.trim()) return "ACCT-***-0000";
  if (/^ACCT-\*{3}-\d{4}$/.test(rawAccount.trim())) return rawAccount.trim();
  const digits = rawAccount.replace(/\D/g, "");
  if (digits.length < 4) return "ACCT-***-0000";
  return `ACCT-***-${digits.slice(-4)}`;
}

export function maskMeterNumber(rawMeter?: string): string {
  if (!rawMeter || !rawMeter.trim()) return "MTR-***-0000";
  if (/^MTR-\*{3}-\d{4}$/.test(rawMeter.trim())) return rawMeter.trim();
  const digits = rawMeter.replace(/\D/g, "");
  if (digits.length < 4) return "MTR-***-0000";
  return `MTR-***-${digits.slice(-4)}`;
}

function deterministicHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `${part1}${part2}`;
}

export interface TextRedactionResult {
  redactedText: string;
  accountNumbersRedacted: number;
  meterIdsRedacted: number;
  phoneNumbersMasked: number;
  medicalSerialsRedacted: number;
  emailAddressesRedacted: number;
}

export function redactUtilityText(text: string): TextRedactionResult {
  let accountNumbersRedacted = 0;
  let meterIdsRedacted = 0;
  let phoneNumbersMasked = 0;
  let medicalSerialsRedacted = 0;
  let emailAddressesRedacted = 0;

  let output = text.replace(EMAIL_REGEX, () => {
    emailAddressesRedacted += 1;
    return "[REDACTED-EMAIL]";
  });

  output = output.replace(MEDICAL_SERIAL_REGEX, () => {
    medicalSerialsRedacted += 1;
    return "[REDACTED-MEDICAL-ID]";
  });

  output = output.replace(ACCOUNT_REGEX, () => {
    accountNumbersRedacted += 1;
    return "[REDACTED-ACCOUNT]";
  });

  output = output.replace(METER_REGEX, () => {
    meterIdsRedacted += 1;
    return "[REDACTED-METER]";
  });

  output = output.replace(PHONE_REGEX, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length < 7) return match;
    phoneNumbersMasked += 1;
    return maskPhoneNumber(match);
  });

  return {
    redactedText: output,
    accountNumbersRedacted,
    meterIdsRedacted,
    phoneNumbersMasked,
    medicalSerialsRedacted,
    emailAddressesRedacted
  };
}

export function sanitizeHandoffPacket(
  payload: Omit<HandoffPayload, "redactionAudit">,
  rawCallerPhone?: string,
  rawAccountNumber?: string,
  rawMeterNumber?: string
): HandoffPayload {
  const summaryRes = redactUtilityText(payload.redactedSummary);
  const instructionRes = redactUtilityText(payload.callerSafetyInstruction);
  const actionRes = redactUtilityText(payload.dispatcherAction);
  const locationRes = redactUtilityText(payload.sectorLocation);

  const callerMasked = rawCallerPhone
    ? maskPhoneNumber(rawCallerPhone)
    : maskPhoneNumber(payload.callerMasked);

  const accountSource = rawAccountNumber || payload.accountMasked;
  const accountWasRaw = Boolean(
    accountSource && !/^ACCT-\*{3}-\d{4}$/.test(accountSource.trim())
  );
  const accountMasked = maskAccountNumber(accountSource);

  const meterSource = rawMeterNumber || payload.meterMasked;
  const meterWasRaw = Boolean(
    meterSource && !/^MTR-\*{3}-\d{4}$/.test(meterSource.trim())
  );
  const meterMasked = maskMeterNumber(meterSource);

  const accountCount =
    summaryRes.accountNumbersRedacted +
    instructionRes.accountNumbersRedacted +
    actionRes.accountNumbersRedacted +
    locationRes.accountNumbersRedacted +
    (accountWasRaw ? 1 : 0);

  const meterCount =
    summaryRes.meterIdsRedacted +
    instructionRes.meterIdsRedacted +
    actionRes.meterIdsRedacted +
    locationRes.meterIdsRedacted +
    (meterWasRaw ? 1 : 0);

  const phoneCount =
    summaryRes.phoneNumbersMasked +
    instructionRes.phoneNumbersMasked +
    actionRes.phoneNumbersMasked +
    locationRes.phoneNumbersMasked +
    (rawCallerPhone ? 1 : 0);

  const medicalCount =
    summaryRes.medicalSerialsRedacted +
    instructionRes.medicalSerialsRedacted +
    actionRes.medicalSerialsRedacted +
    locationRes.medicalSerialsRedacted;

  const emailCount =
    summaryRes.emailAddressesRedacted +
    instructionRes.emailAddressesRedacted +
    actionRes.emailAddressesRedacted +
    locationRes.emailAddressesRedacted;

  const audit: RedactionAudit = {
    accountNumbersRedacted: accountCount,
    meterIdsRedacted: meterCount,
    phoneNumbersMasked: phoneCount,
    medicalSerialsRedacted: medicalCount,
    emailAddressesRedacted: emailCount,
    safeForExternalDispatch: true,
    redactionHash: deterministicHash(
      `${payload.callSid}|${summaryRes.redactedText}|${callerMasked}|${accountMasked}|${meterMasked}`
    ),
    auditedAt: new Date().toISOString()
  };

  return {
    ...payload,
    callerMasked,
    accountMasked,
    meterMasked,
    sectorLocation: locationRes.redactedText,
    redactedSummary: summaryRes.redactedText,
    callerSafetyInstruction: instructionRes.redactedText,
    dispatcherAction: actionRes.redactedText,
    redactionAudit: audit
  };
}
