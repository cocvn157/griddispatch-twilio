import type { CallerContext, FeederTelemetry, SupportedLanguage } from "./protocol.js";

export interface OutageScenario {
  id: string;
  label: string;
  shortTag: string;
  description: string;
  language: SupportedLanguage;
  callerPhone: string;
  telemetry: FeederTelemetry;
  callerContext: CallerContext;
  sampleCallerUtterance: string;
  bargeInFollowUp: string;
}

export const OUTAGE_SCENARIOS: OutageScenario[] = [
  {
    id: "p0-downed-line",
    label: "Downed primary conductor on wet asphalt",
    shortTag: "P0",
    description:
      "Tree limb snapped a 12.47 kV overhead phase wire across Cedar Ridge Rd, arcing against a metal chain-link fence.",
    language: "en-US",
    callerPhone: "+14155550192",
    telemetry: {
      feederId: "FDR-402",
      substationName: "Oakridge 115/12.47 kV",
      voltageKv: 12.47,
      breakerState: "ENERGIZED",
      feederCustomerCount: 1840,
      affectedLateralCustomers: 312,
      medicalBaselineOnFeeder: 14,
      amiMetersOffline: 298,
      windGustMph: 46,
      rainStormActive: true,
      nearestCrewUnit: "BUCKET-14",
      baseCrewEtaMin: 9
    },
    callerContext: {
      callerLocation: "1400 Block Cedar Ridge Rd, Sector 4",
      poleTag: "PL-402-19B",
      accountNumber: "ACCT-84920194",
      meterNumber: "MTR-99128473",
      medicalBaselineEnrolled: false,
      backupBatteryHours: null
    },
    sampleCallerUtterance:
      "A tree just snapped the overhead wire on Cedar Ridge Rd near pole PL-402-19B. The downed power line is sparking on the wet street next to our fence. Account ACCT-84920194, callback +14155550192.",
    bargeInFollowUp:
      "Wait, stop — a neighbor is walking toward the fence right now and the wire just flared blue again. De-energize the feeder immediately."
  },
  {
    id: "p1-medical-baseline",
    label: "Life-support oxygen concentrator outage",
    shortTag: "P1",
    description:
      "Enrolled medical baseline residence lost power with 2 hours remaining on portable oxygen battery reserve.",
    language: "en-US",
    callerPhone: "+14155550148",
    telemetry: {
      feederId: "FDR-218",
      substationName: "Mission Creek 69/12.47 kV",
      voltageKv: 12.47,
      breakerState: "TRIPPED_LOCKOUT",
      feederCustomerCount: 1420,
      affectedLateralCustomers: 214,
      medicalBaselineOnFeeder: 9,
      amiMetersOffline: 209,
      windGustMph: 28,
      rainStormActive: true,
      nearestCrewUnit: "BUCKET-07",
      baseCrewEtaMin: 14
    },
    callerContext: {
      callerLocation: "820 Willowbrook Ave, Sector 2",
      poleTag: "PL-218-04A",
      accountNumber: "ACCT-60219344",
      meterNumber: "MTR-77412908",
      medicalBaselineEnrolled: true,
      backupBatteryHours: 2
    },
    sampleCallerUtterance:
      "Our power is out on Willowbrook Ave and my father is on a home oxygen concentrator, serial SN-OXY-884120, with 2 hours left on battery. Meter MTR-77412908.",
    bargeInFollowUp:
      "Can you confirm medical baseline priority and send a bucket crew ETA so I know whether to switch to backup tanks?"
  },
  {
    id: "p2-transformer-arc",
    label: "Pole transformer arc fault & half-voltage",
    shortTag: "P2",
    description:
      "75 kVA pole-mounted transformer popped with blue arc flashes and burning insulation odor along Harborview lateral.",
    language: "en-US",
    callerPhone: "+14155550175",
    telemetry: {
      feederId: "FDR-509",
      substationName: "Harborview 115/13.8 kV",
      voltageKv: 13.8,
      breakerState: "LATERAL_ISOLATED",
      feederCustomerCount: 2210,
      affectedLateralCustomers: 148,
      medicalBaselineOnFeeder: 4,
      amiMetersOffline: 144,
      windGustMph: 31,
      rainStormActive: false,
      nearestCrewUnit: "BUCKET-22",
      baseCrewEtaMin: 19
    },
    callerContext: {
      callerLocation: "305 Dockside Way, Sector 5",
      poleTag: "PL-509-33C",
      accountNumber: "ACCT-33108872",
      meterNumber: "MTR-55801420",
      medicalBaselineEnrolled: false,
      backupBatteryHours: null
    },
    sampleCallerUtterance:
      "We heard a loud bang and saw blue arcing flashes from the pole transformer on Dockside Way. Half the building lights are flickering dim and there is a burnt smell.",
    bargeInFollowUp:
      "The fuse cutout dropped open on pole PL-509-33C and no wires reached the ground. Dispatch a bucket truck to replace the transformer."
  },
  {
    id: "p3-residential-outage",
    label: "Neighborhood feeder tap outage",
    shortTag: "P3",
    description:
      "Block outage with 86 smart meters offline downstream of lateral tap T-105-4; no downed wires or medical alerts.",
    language: "en-US",
    callerPhone: "+14155550133",
    telemetry: {
      feederId: "FDR-105",
      substationName: "Meadowbrook 69/12.47 kV",
      voltageKv: 12.47,
      breakerState: "LATERAL_ISOLATED",
      feederCustomerCount: 980,
      affectedLateralCustomers: 86,
      medicalBaselineOnFeeder: 0,
      amiMetersOffline: 86,
      windGustMph: 14,
      rainStormActive: false,
      nearestCrewUnit: "TROUBLE-03",
      baseCrewEtaMin: 26
    },
    callerContext: {
      callerLocation: "2140 Linden Terrace, Sector 1",
      poleTag: "PL-105-11D",
      accountNumber: "ACCT-11904452",
      meterNumber: "MTR-30419211",
      medicalBaselineEnrolled: false,
      backupBatteryHours: null
    },
    sampleCallerUtterance:
      "All the houses on Linden Terrace lost electricity about 15 minutes ago. No downed lines, no smoke, and no medical devices. Just checking our estimated restoration time.",
    bargeInFollowUp:
      "Thanks — please log my meter MTR-30419211 and let me know when the trouble truck reaches the lateral fuse."
  }
];

export function getScenarioById(id?: string): OutageScenario {
  if (!id) return OUTAGE_SCENARIOS[0];
  return (
    OUTAGE_SCENARIOS.find((s) => s.id === id || s.telemetry.feederId === id) ||
    OUTAGE_SCENARIOS[0]
  );
}
