import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import {
  assertSafeTestEnvironment,
  buildSanitizedTestEnv,
  isLocalSupabaseUrl,
  isProductionSupabaseTarget,
  LIVE_OR_BROWSER_EXCLUDED_TESTS,
} from './scripts/testSafetyGuard.js';

console.log('=== M9 PRODUCTION TEST GUARD VERIFICATION ===');

// 1. Unit checks on safety guard helpers
assert.equal(isLocalSupabaseUrl('http://127.0.0.1:54321'), true);
assert.equal(isLocalSupabaseUrl('http://localhost:54321'), true);
assert.equal(isLocalSupabaseUrl('https://rzrrvodiegjfwtebxxvo.supabase.co'), false);

assert.equal(isProductionSupabaseTarget('https://rzrrvodiegjfwtebxxvo.supabase.co'), true);
assert.equal(isProductionSupabaseTarget('https://savatchi.uz'), true);
assert.equal(isProductionSupabaseTarget('http://127.0.0.1:54321'), false);

assert.throws(
  () => assertSafeTestEnvironment({ env: { VITE_SUPABASE_URL: 'https://rzrrvodiegjfwtebxxvo.supabase.co' } }),
  /SAFETY BLOCK/
);
assert.throws(
  () => assertSafeTestEnvironment({ targetUrl: 'https://other-cloud.supabase.co' }),
  /SAFETY BLOCK/
);
assert.doesNotThrow(() =>
  assertSafeTestEnvironment({ env: { VITE_SUPABASE_URL: 'http://127.0.0.1:54321' }, targetUrl: 'http://127.0.0.1:54321' })
);

// 2. Sanitized env strips cloud/live Supabase vars & keys
const sanitized = buildSanitizedTestEnv({
  VITE_SUPABASE_URL: 'https://rzrrvodiegjfwtebxxvo.supabase.co',
  SUPABASE_URL: 'https://rzrrvodiegjfwtebxxvo.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'should-be-removed',
});
assert.equal(sanitized.VITE_SUPABASE_URL, undefined);
assert.equal(sanitized.SUPABASE_URL, undefined);
assert.equal(sanitized.SUPABASE_SERVICE_ROLE_KEY, undefined);
assert.equal(sanitized.SAVATCHI_TEST_SAFE_MODE, '1');

// 3. Process-level abort when run_all_tests.js receives Production URL
const runAllProd = spawnSync('node', ['run_all_tests.js'], {
  env: { ...process.env, VITE_SUPABASE_URL: 'https://rzrrvodiegjfwtebxxvo.supabase.co' },
  encoding: 'utf8',
});
assert.notEqual(runAllProd.status, 0, 'run_all_tests.js MUST abort on Production VITE_SUPABASE_URL');
assert.match(`${runAllProd.stdout}\n${runAllProd.stderr}`, /SAFETY BLOCK/);

// 4. Process-level abort when test_e2e_employee_browser.js targets Production URL
const e2eProd = spawnSync('node', ['test_e2e_employee_browser.js'], {
  env: { ...process.env, SAVATCHI_TEST_SUPABASE_URL: 'https://rzrrvodiegjfwtebxxvo.supabase.co' },
  encoding: 'utf8',
});
assert.notEqual(e2eProd.status, 0, 'test_e2e_employee_browser.js MUST abort on Production URL');
assert.match(`${e2eProd.stdout}\n${e2eProd.stderr}`, /SAFETY BLOCK/);

// 5. Verify hardcoded Production URL was removed from test_e2e_employee_browser.js
const e2eSrc = fs.readFileSync('test_e2e_employee_browser.js', 'utf8');
assert.equal(e2eSrc.includes('rzrrvodiegjfwtebxxvo'), false, 'Hardcoded Prod ref removed from test_e2e_employee_browser.js');

// 6. Verify live browser scripts are excluded from default run_all_tests.js filter
assert.equal(LIVE_OR_BROWSER_EXCLUDED_TESTS.has('test_e2e_employee_browser.js'), true);
assert.equal(LIVE_OR_BROWSER_EXCLUDED_TESTS.has('test_browser_live.js'), true);

void execFileSync;
console.log('ALL M9 PRODUCTION GUARD CHECKS: PASS');
