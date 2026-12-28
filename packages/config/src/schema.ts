export type ConfigProfile = 'development' | 'test' | 'production';

export type PersistenceDriver = 'memory' | 'file';

export interface PersistenceConfig {
  readonly driver: PersistenceDriver;
  readonly dir: string;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LoggingConfig {
  readonly level: LogLevel;
}

export interface LimitsConfig {
  readonly maxTaskConcurrency: number;
  readonly maxQueueDepth: number;
  readonly defaultTimeoutMs: number;
}

export interface ProviderConfig {
  readonly kind: 'fake' | 'openai-compatible';
  readonly baseUrl?: string;
  readonly model?: string;
  readonly apiKeyEnv?: string;
}

export interface ProvidersConfig {
  readonly defaultProviderId?: string;
  readonly provider?: ProviderConfig;
}

export interface AgentConfig {\n  /** Maximum tool calls per agent run; 0 explicitly disables this count limit. */\n  readonly maxToolCalls: number;\n}\n\nexport interface OrgConfig {
  readonly enabledDepartments: readonly string[];
}

export interface SecurityConfig {
  readonly severityThreshold?: 'low' | 'medium' | 'high' | 'critical';
  readonly exclusions?: readonly string[];
}

export interface AppConfig {
  readonly profile: ConfigProfile;
  readonly persistence: PersistenceConfig;
  readonly logging: LoggingConfig;
  readonly limits: LimitsConfig;
  readonly providers: ProvidersConfig;
  readonly org: OrgConfig;\n  readonly agent: AgentConfig;
  readonly projectRoot?: string;
  readonly security?: SecurityConfig;
}