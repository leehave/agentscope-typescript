/**
 * TTSModelCard — metadata about a TTS model.
 *
 * Port of agentscope.tts._tts_model_card.TTSModelCard
 */

export type TTSStatus = 'active' | 'deprecated' | 'sunset';

export interface TTSModelCardConfig {
  name: string;
  label: string;
  status?: TTSStatus;
  deprecatedAt?: string | null;
  inputTypes?: string[];
  outputTypes?: string[];
  realtime?: boolean;
  parameterSchema: Record<string, unknown>;
  parametersOverrides: Record<string, Record<string, unknown>>;
}

export class TTSModelCard {
  type: 'tts_model' = 'tts_model';
  name: string;
  label: string;
  status: TTSStatus;
  deprecatedAt: string | null;
  inputTypes: string[];
  outputTypes: string[];
  realtime: boolean;
  parameterSchema: Record<string, unknown>;
  parametersOverrides: Record<string, Record<string, unknown>>;

  constructor(config: TTSModelCardConfig) {
    this.name = config.name;
    this.label = config.label;
    this.status = config.status ?? 'active';
    this.deprecatedAt = config.deprecatedAt ?? null;
    this.inputTypes = config.inputTypes ?? ['text/plain'];
    this.outputTypes = config.outputTypes ?? ['audio/wav'];
    this.realtime = config.realtime ?? false;
    this.parameterSchema = config.parameterSchema;
    this.parametersOverrides = config.parametersOverrides;
  }
}
