import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(backendRoot, '.env') });

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  MONGO_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/notes_query_assistant'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev_access_secret_change_me_in_production'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev_refresh_secret_change_me_in_production'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  AI_SERVICE_URL: z.string().url().default('http://127.0.0.1:8000'),
  INTERNAL_API_KEY: z.string().min(8).default('dev_internal_api_key_change_me'),
  UPLOAD_DIR: z.string().default('uploads'),
  MAX_FILE_SIZE_MB: z.coerce.number().positive().default(20),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const data = parsed.data;

if (data.NODE_ENV === 'production') {
  const insecureDefaults = [
    'dev_access_secret_change_me_in_production',
    'dev_refresh_secret_change_me_in_production',
    'dev_internal_api_key_change_me',
  ];
  if (
    insecureDefaults.includes(data.JWT_ACCESS_SECRET) ||
    insecureDefaults.includes(data.JWT_REFRESH_SECRET) ||
    insecureDefaults.includes(data.INTERNAL_API_KEY)
  ) {
    throw new Error('Production secrets must be explicitly set in .env');
  }
}

export const env = {
  ...data,
  BACKEND_ROOT: backendRoot,
  UPLOAD_ROOT: path.resolve(backendRoot, data.UPLOAD_DIR),
  MAX_FILE_SIZE_BYTES: Math.floor(data.MAX_FILE_SIZE_MB * 1024 * 1024),
};
