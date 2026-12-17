import fs from 'node:fs';
import path from 'node:path';

export const PRODUCTION_SUPABASE_REF = 'rzrrvodiegjfwtebxxvo';
export const DEFAULT_LOCAL_SUPABASE_URL = 'http://127.0.0.1:54321';

export const LIVE_OR_BROWSER_EXCLUDED_TESTS = new Set([
  'run_all_tests.js',
  'test_local_postgresql_harness.js',
  'test_e2e_employee_browser.js',
  'test_browser_live.js',
  'test_same_browser_workflow.js',
  'test_search_exact.js',
  'test_search_robust.js',
  'test_undo_delete_feature.js',
]);

export function parseEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  const out = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function isLocalSupabaseUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return false;
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url);
}

export function isProductionSupabaseTarget(rawUrl) {
  const url = String(rawUrl || '').trim().toLowerCase();
  if (!url) return false;
  if (isLocalSupabaseUrl(url)) return false;
  return (
    url.includes(PRODUCTION_SUPABASE_REF)
    || url.includes('.supabase.co')
    || url.includes('savatchi.uz')
  );
}

export function assertSafeTestEnvironment({ env = process.env, targetUrl = '', contextName = 'Test runner' } = {}) {
  const candidates = [
    ['targetUrl', targetUrl],
    ['SAVATCHI_TEST_SUPABASE_URL', env.SAVATCHI_TEST_SUPABASE_URL],
    ['VITE_SUPABASE_URL', env.VITE_SUPABASE_URL],
    ['SUPABASE_URL', env.SUPABASE_URL],
  ];

  for (const [label, value] of candidates) {
    if (value && isProductionSupabaseTarget(value)) {
      throw new Error(
        `[SAFETY BLOCK] ${contextName}: ${label} points to Production/cloud Supabase (${value}). Production bazasiga qarshi test ishlatish taqiqlangan!`
      );
    }
  }

  if (targetUrl && !isLocalSupabaseUrl(targetUrl)) {
    throw new Error(
      `[SAFETY BLOCK] ${contextName}: targetUrl (${targetUrl}) faqat localhost/127.0.0.1 bo'lishi shart!`
    );
  }
}

export function buildSanitizedTestEnv(baseEnv = process.env, testEnvFile = null) {
  void testEnvFile;
  const cleanEnv = { ...baseEnv };
  // Unit va mock regression testlar Production yoki jonli Supabase instance'ga
  // tasodifan ulanib ketmasligi uchun barcha cloud/live kalitlarni tozalaymiz.
  delete cleanEnv.VITE_SUPABASE_URL;
  delete cleanEnv.VITE_SUPABASE_ANON_KEY;
  delete cleanEnv.SUPABASE_URL;
  delete cleanEnv.SUPABASE_ANON_KEY;
  delete cleanEnv.SUPABASE_SERVICE_ROLE_KEY;
  cleanEnv.SAVATCHI_TEST_SAFE_MODE = '1';
  return cleanEnv;
}
