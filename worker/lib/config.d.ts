export declare const RESOLUTION_PRESETS: Readonly<Record<string, {
  width: number;
  height: number;
  formatContract: string;
  videoBitrate: string;
}>>;
export declare const SUPPORTED_JOB_TYPES: readonly string[];
export declare function resolveResolutionPreset(value?: string | null): {
  width: number;
  height: number;
  formatContract: string;
  videoBitrate: string;
};
export declare function parseWorkerCliArgs(argv?: string[]): {
  editionId: string | null;
  resolution: string | null;
  once: boolean;
};
export declare function loadWorkerEnv(): Record<string, string>;
