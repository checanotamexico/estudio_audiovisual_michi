export declare const ELEVENLABS_MODEL_ID: "eleven_flash_v2_5";
export declare const OFFICIAL_CHARACTER_CODES: readonly string[];
export declare function resolveCharacterVoiceId(characterCode: string, voiceProfileSpec?: { providerVoiceRef?: string }): string;
export declare function synthesizeSpeechWithElevenLabs(input: {
  apiKey: string;
  voiceId: string;
  text: string;
  voiceSettings?: Record<string, number>;
  fetchImpl?: typeof fetch;
}): Promise<{ audioBuffer: Buffer; characterCount: number; modelId: string; mimeType: string }>;
