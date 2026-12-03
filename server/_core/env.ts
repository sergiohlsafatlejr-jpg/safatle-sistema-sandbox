function envString(envName: string, fallback = "") {
  return {
    get(): string {
      const val = process.env[envName];
      return val !== undefined && val !== "" ? val : fallback;
    },
    set(v: string) {
      process.env[envName] = v;
    },
    enumerable: true,
    configurable: true,
  };
}

export const ENV = {} as {
  appId: string;
  cookieSecret: string;
  databaseUrl: string;
  oAuthServerUrl: string;
  ownerOpenId: string;
  isProduction: boolean;
  forgeApiUrl: string;
  forgeApiKey: string;
  s3Endpoint: string;
  s3PublicEndpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKeyId: string;
  s3SecretAccessKey: string;
  s3UrlTtlSeconds: number;
  geminiApiKey: string;
  geminiModel: string;
  pgAtendimentosHost: string;
  pgAtendimentosPort: string;
  pgAtendimentosDatabase: string;
  pgAtendimentosUser: string;
  pgAtendimentosPassword: string;
  warleineDbHost: string;
  warleineDbPort: string;
  warleineDbName: string;
  warleineDbUser: string;
  warleineDbPassword: string;
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  publicAppUrl: string;
  relatoriosInteligentesCronEnabled: boolean;
};

Object.defineProperties(ENV, {
  appId: envString("VITE_APP_ID", "easyvision-portal"),
  cookieSecret: envString("JWT_SECRET", ""),
  databaseUrl: envString("DATABASE_URL", ""),
  oAuthServerUrl: envString("OAUTH_SERVER_URL", ""),
  ownerOpenId: envString("OWNER_OPEN_ID", ""),
  isProduction: {
    get: () => process.env.NODE_ENV === "production",
    set: (v: boolean) => {
      process.env.NODE_ENV = v ? "production" : "development";
    },
    enumerable: true,
    configurable: true,
  },
  forgeApiUrl: envString("BUILT_IN_FORGE_API_URL", ""),
  forgeApiKey: envString("BUILT_IN_FORGE_API_KEY", ""),
  s3Endpoint: envString("S3_ENDPOINT", ""),
  s3PublicEndpoint: envString("S3_PUBLIC_ENDPOINT", ""),
  s3Region: envString("S3_REGION", "us-east-1"),
  s3Bucket: envString("S3_BUCKET", ""),
  s3AccessKeyId: envString("S3_ACCESS_KEY_ID", ""),
  s3SecretAccessKey: envString("S3_SECRET_ACCESS_KEY", ""),
  s3UrlTtlSeconds: {
    get: () => {
      const parsed = Number(process.env.S3_PRESIGN_TTL_SECONDS || "3600");
      return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 3600;
    },
    set: (v: number) => {
      process.env.S3_PRESIGN_TTL_SECONDS = String(v);
    },
    enumerable: true,
    configurable: true,
  },
  geminiApiKey: envString("GEMINI_API_KEY", ""),
  geminiModel: envString("GEMINI_MODEL", "gemini-2.5-flash"),
  pgAtendimentosHost: envString("PG_ATENDIMENTOS_HOST", ""),
  pgAtendimentosPort: envString("PG_ATENDIMENTOS_PORT", "5432"),
  pgAtendimentosDatabase: envString("PG_ATENDIMENTOS_DATABASE", ""),
  pgAtendimentosUser: envString("PG_ATENDIMENTOS_USER", ""),
  pgAtendimentosPassword: envString("PG_ATENDIMENTOS_PASSWORD", ""),
  warleineDbHost: envString("WARLEINE_DB_HOST", ""),
  warleineDbPort: envString("WARLEINE_DB_PORT", "5432"),
  warleineDbName: envString("WARLEINE_DB_NAME", ""),
  warleineDbUser: envString("WARLEINE_DB_USER", ""),
  warleineDbPassword: envString("WARLEINE_DB_PASSWORD", ""),
  smtpHost: envString("SMTP_HOST", ""),
  smtpPort: envString("SMTP_PORT", "587"),
  smtpUser: envString("SMTP_USER", ""),
  smtpPass: envString("SMTP_PASS", ""),
  smtpFrom: envString("SMTP_FROM", ""),
  publicAppUrl: envString("PUBLIC_APP_URL", "https://app.easyvision.com.br"),
  relatoriosInteligentesCronEnabled: {
    get: () => process.env.RELATORIOS_INTELIGENTES_CRON_ENABLED === "true",
    set: (v: boolean) => {
      process.env.RELATORIOS_INTELIGENTES_CRON_ENABLED = v ? "true" : "false";
    },
    enumerable: true,
    configurable: true,
  },
});
