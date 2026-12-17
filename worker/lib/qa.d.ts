export interface QaCheck {
  check_code: string;
  severity: "blocking" | "warning";
  result: "passed" | "failed" | "error";
  measured_metrics?: Record<string, unknown>;
}
export declare const MAX_SILENCE_SEC: number;
export declare const MAX_AV_DURATION_DIFF_SEC: number;
export declare const MAX_AV_START_OFFSET_SEC: number;
export declare function parseSilenceDetectOutput(stderr: unknown): Array<{ startSec: number | null; endSec: number; durationSec: number }>;
export declare function evaluateProbeReport(probeJson: unknown, expectedWidth: number, expectedHeight: number): { integrityCheck: QaCheck; avSyncCheck: QaCheck };
export declare function hasBlockingFailure(checks: QaCheck[]): boolean;
export declare function buildRenderFailureQaCheck(error: unknown, stage?: string): QaCheck;
export declare function runTechnicalQa(input: Record<string, unknown>): Promise<{ passed: boolean; hasBlockingFailure: boolean; checks: QaCheck[] }>;
