// test_undo_delete.cjs — ws moduli bilan xavfsiz mahalliy Chrome CDP E2E testi
// SAVATCHI 5-soniyalik o'chirishni bekor qilish (Undo Delete) testi — faqat lokal test muhiti uchun
'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');

const CDP_PORT = Number(process.env.TEST_CDP_PORT) || 9222;
const BASE_URL = (process.env.TEST_BASE_URL || process.env.SAVATCHI_TEST_BASE_URL || 'http://127.0.0.1:5188').replace(/\/+$/, '');
const CHROME_PATH = process.env.TEST_CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const OWNER_EMAIL = 'owner.audit@savatchi.test';
const OWNER_PASS = 'AuditPass#2026';
const STORE_ID = 'audit_store';
const TEST_PROD_ID = 'prod-undo-cjs-001';
const TEST_PROD_NAME = 'Undo CJS Olma';
const TEST_DEBT_ID = 'debt-undo-cjs-001';
const TEST_DEBT_NAME = 'Farhod Undo Qarzdor';

function parseEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  const out = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function assertSafeLocalTarget() {
  let parsed;
  try {
    parsed = new URL(BASE_URL);
  } catch {
    console.error(`[SAFETY BLOCK] Noto'g'ri TEST_BASE_URL: ${BASE_URL}`);
    process.exit(1);
  }

  const host = parsed.hostname.toLowerCase();
  const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  const lowerUrl = BASE_URL.toLowerCase();

  if (lowerUrl.includes('savatchi.uz') || lowerUrl.includes('.supabase.co') || lowerUrl.includes('rzrrvodiegjfwtebxxvo')) {
    console.error(`[SAFETY BLOCK] Cloud yoki Production URL taqiqlangan: ${BASE_URL}`);
    process.exit(1);
  }
  if (host !== '127.0.0.1' && host !== 'localhost') {
    console.error(`[SAFETY BLOCK] TEST_BASE_URL faqat localhost/127.0.0.1 bo'lishi shart: ${BASE_URL}`);
    process.exit(1);
  }
  if (port === '3000') {
    console.error(`[SAFETY BLOCK] Port 3000 Production .env.local dev serveri uchun band. Test rejimida --mode test (masalan http://127.0.0.1:5188) ishlating.`);
    process.exit(1);
  }

  const testEnv = parseEnvFile(path.join(__dirname, '.env.test.local'));
  const supaCandidates = [
    ['process.env.VITE_SUPABASE_URL', process.env.VITE_SUPABASE_URL],
    ['process.env.SUPABASE_URL', process.env.SUPABASE_URL],
    ['.env.test.local VITE_SUPABASE_URL', testEnv.VITE_SUPABASE_URL],
  ];
  for (const [label, val] of supaCandidates) {
    if (!val) continue;
    const low = String(val).toLowerCase();
    if (low.includes('rzrrvodiegjfwtebxxvo') || low.includes('.supabase.co') || low.includes('savatchi.uz')) {
      console.error(`[SAFETY BLOCK] ${label} Production/cloud Supabase ga ishora qilmoqda: ${val}`);
      process.exit(1);
    }
  }
}

assertSafeLocalTarget();

function psql(sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_LOYIHA', 'psql', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8' }
  ).trim();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 15000, intervalMs = 200, label = 'condition') {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timeout (${timeoutMs}ms) waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error('HTTP timeout')));
    req.on('error', reject);
  });
}

function wrapWS(ws) {
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { res, rej, timer } = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
      else res(msg.result);
    } else if (msg.method) {
      for (const fn of listeners) {
        try { fn(msg); } catch {}
      }
    }
  });

  ws.on('close', () => {
    for (const { rej, timer } of pending.values()) {
      clearTimeout(timer);
      rej(new Error('CDP WebSocket closed'));
    }
    pending.clear();
  });

  return {
    send(method, params = {}, timeoutMs = 20000) {
      const id = nextId++;
      if (!Number.isSafeInteger(id) || id <= 0 || id >= 2147483647) {
        throw new Error(`Invalid CDP request id: ${id}`);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`CDP timeout (${timeoutMs}ms) on ${method} (id=${id})`));
        }, timeoutMs);
        pending.set(id, { res, rej, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    close() {
      try { ws.close(); } catch {}
    },
  };
}

async function openCDPSession() {
  let port = CDP_PORT;
  let spawnedProc = null;
  let tempDir = null;
  let targets = null;

  try {
    targets = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
  } catch {
    port = Number(process.env.TEST_SPAWN_CDP_PORT) || 9279;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'savatchi-undo-cdp-'));
    spawnedProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${tempDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1280,900',
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    targets = await waitFor(
      () => httpGetJson(`http://127.0.0.1:${port}/json/list`).then((t) => (Array.isArray(t) && t.length > 0 ? t : null)),
      12000,
      200,
      `headless Chrome CDP on port ${port}`
    );
  }

  let wsUrl;
  let createdTargetId = null;

  if (spawnedProc) {
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    wsUrl = pageTarget.webSocketDebuggerUrl;
  } else {
    const browserTarget = targets.find((t) => t.type === 'page') || targets[0];
    const wsBrowser = new WebSocket(browserTarget.webSocketDebuggerUrl);
    await new Promise((res, rej) => { wsBrowser.once('open', res); wsBrowser.once('error', rej); });
    const browserCdp = wrapWS(wsBrowser);
    const created = await browserCdp.send('Target.createTarget', { url: 'about:blank' });
    createdTargetId = created.targetId;
    browserCdp.close();

    const updated = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
    const fresh = updated.find((t) => t.id === createdTargetId);
    assert.ok(fresh && fresh.webSocketDebuggerUrl, 'Created CDP page target');
    wsUrl = fresh.webSocketDebuggerUrl;
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const cdp = wrapWS(ws);

  const prodRequests = [];
  const localRequests = [];
  const pageErrors = [];

  cdp.onEvent(async (msg) => {
    if (msg.method === 'Fetch.requestPaused') {
      const reqUrl = msg.params?.request?.url || '';
      const low = reqUrl.toLowerCase();
      if (low.includes('supabase.co') || low.includes('rzrrvodiegjfwtebxxvo') || low.includes('savatchi.uz')) {
        prodRequests.push(reqUrl);
        await cdp.send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'Aborted' }).catch(() => {});
      } else {
        await cdp.send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {});
      }
    } else if (msg.method === 'Network.responseReceived') {
      const reqUrl = msg.params?.response?.url || '';
      if (reqUrl.includes('127.0.0.1:54321') || reqUrl.includes('localhost:54321')) {
        localRequests.push({ url: reqUrl, status: msg.params.response.status });
      }
    } else if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Runtime error');
    }
  });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Fetch.enable', {
    patterns: [
      { urlPattern: '*supabase.co*' },
      { urlPattern: '*rzrrvodiegjfwtebxxvo*' },
      { urlPattern: '*savatchi.uz*' },
    ],
  });

  const evalJs = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value;
  };

  const cleanup = async () => {
    if (createdTargetId && !spawnedProc) {
      await cdp.send('Target.closeTarget', { targetId: createdTargetId }).catch(() => {});
    }
    cdp.close();
    if (spawnedProc) {
      try { spawnedProc.kill('SIGKILL'); } catch {}
    }
    if (tempDir) {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  };

  return { cdp, evalJs, prodRequests, localRequests, pageErrors, cleanup };
}

function seedLocalTestRecords() {
  const ownerId = psql(`SELECT id FROM auth.users WHERE email = '${OWNER_EMAIL}' LIMIT 1;`);
  assert.ok(ownerId, `Lokal test owner (${OWNER_EMAIL}) topilmadi`);
  psql(`
    UPDATE public.profiles SET active_store_id = '${STORE_ID}' WHERE id = '${ownerId}'::uuid;

    INSERT INTO public.products (store_id, id, name, category, unit, price, cost_price, stock, status, store_type, metadata)
    VALUES ('${STORE_ID}', '${TEST_PROD_ID}', '${TEST_PROD_NAME}', 'Meva', 'kg', 12000, 8000, 25, 'Yetarli', 'food', '{"emoji":"🍏"}'::jsonb)
    ON CONFLICT (store_id, id) DO UPDATE SET name = EXCLUDED.name, stock = 25, status = 'Yetarli';

    INSERT INTO public.debts (store_id, id, name, phone, amount, original_amount, paid_amount, is_paid, status, note)
    VALUES ('${STORE_ID}', '${TEST_DEBT_ID}', '${TEST_DEBT_NAME}', '+998901112233', 350000, 350000, 0, false, 'Kutilmoqda', 'Undo CJS test qarzi')
    ON CONFLICT (store_id, id) DO UPDATE SET name = EXCLUDED.name, amount = 350000, original_amount = 350000, paid_amount = 0, is_paid = false, status = 'Kutilmoqda';
  `);
}

function cleanupLocalTestRecords() {
  try {
    psql(`
      DELETE FROM public.products WHERE store_id = '${STORE_ID}' AND id = '${TEST_PROD_ID}';
      DELETE FROM public.debts WHERE store_id = '${STORE_ID}' AND id = '${TEST_DEBT_ID}';
    `);
  } catch {}
}

async function runTests() {
  console.log('=== SAVATCHI UNDO DELETE REAL CHROME CDP TEST ===');
  console.log(`Target URL: ${BASE_URL}`);
  seedLocalTestRecords();

  const session = await openCDPSession();
  const { cdp, evalJs, prodRequests, localRequests, pageErrors, cleanup } = session;

  let passed = 0;
  let failed = 0;

  try {
    // Login via real UI
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login` });
    await waitFor(() => evalJs(`!!document.querySelector('input[type="email"]')`), 15000, 200, 'login form');
    await evalJs(`(() => {
      const set = (el, v) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set(document.querySelector('input[type="email"]'), ${JSON.stringify(OWNER_EMAIL)});
      set(document.querySelector('input[type="password"]'), ${JSON.stringify(OWNER_PASS)});
      document.querySelector('form button[type="submit"]').click();
    })()`);

    await waitFor(
      () => evalJs(`location.pathname.includes('/dashboard') || location.pathname.includes('/select-store')`),
      15000,
      250,
      'post-login navigation'
    );

    if (await evalJs(`location.pathname.includes('/select-store')`)) {
      await waitFor(
        () => evalJs(`location.pathname.includes('/dashboard') || [...document.querySelectorAll('button')].some(b => b.textContent.includes('Do‘konga o‘tish'))`),
        12000,
        200,
        'select-store cards'
      );
      if (await evalJs(`location.pathname.includes('/select-store')`)) {
        await evalJs(`(() => {
          const btns = [...document.querySelectorAll('button')].filter(b => b.textContent.includes('Do‘konga o‘tish'));
          const pick = btns.find(b => b.closest('div.rounded-3xl, div.border')?.textContent?.includes('Audit Market')) || btns[0];
          if (pick) pick.click();
        })()`);
        await waitFor(() => evalJs(`location.pathname.includes('/dashboard')`), 15000, 250, 'dashboard redirect');
      }
    }

    // TEST 1: Product Undo within 5s + F5 DB retention
    try {
      await evalJs(`location.href = '${BASE_URL}/dashboard?tab=inventory'`);
      await waitFor(
        () => evalJs(`[...document.querySelectorAll('tbody tr')].some(r => r.textContent.includes(${JSON.stringify(TEST_PROD_NAME)}) && r.querySelectorAll('button').length > 0)`),
        15000,
        250,
        'Inventory row for Undo product'
      );
      await sleep(300);

      await evalJs(`(() => {
        const row = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(${JSON.stringify(TEST_PROD_NAME)}));
        const btns = [...row.querySelectorAll('button')];
        btns[btns.length - 1].click();
      })()`);

      await waitFor(
        () => evalJs(`[...document.querySelectorAll('.fixed.inset-0 button')].some(b => /O‘chirish|Ha, o'chirish/.test(b.textContent))`),
        6000,
        150,
        'Product delete modal'
      );
      await evalJs(`(() => {
        const modalBtns = [...document.querySelectorAll('.fixed.inset-0 button')];
        const del = modalBtns.find(b => /O‘chirish|Ha, o'chirish/.test(b.textContent) && /rose|red/i.test(b.className)) || modalBtns[modalBtns.length - 1];
        del.click();
      })()`);

      await waitFor(
        () => evalJs(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Bekor qilish' && /blue/i.test(b.className))`),
        6000,
        150,
        '5s Undo toast Bekor qilish button (Product)'
      );
      await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Bekor qilish' && /blue/i.test(b.className)).click()`);
      await sleep(800);

      await cdp.send('Page.reload');
      await waitFor(
        () => evalJs(`[...document.querySelectorAll('tbody tr')].some(r => r.textContent.includes(${JSON.stringify(TEST_PROD_NAME)}))`),
        15000,
        250,
        'Restored product row after F5'
      );
      const dbCount = psql(`SELECT count(*) FROM public.products WHERE store_id = '${STORE_ID}' AND id = '${TEST_PROD_ID}';`);
      assert.equal(dbCount, '1', 'DB product count must stay 1 after Undo + F5');
      console.log('PASS [TEST 1]: Product delete -> Undo (Bekor qilish) -> F5 retains UI row and DB row (1)');
      passed++;
    } catch (err) {
      console.error('FAIL [TEST 1]:', err.message);
      failed++;
    }

    // TEST 2: Product Delete 5s expiry -> DB delete + F5 stays deleted
    try {
      await waitFor(
        () => evalJs(`[...document.querySelectorAll('tbody tr')].some(r => r.textContent.includes(${JSON.stringify(TEST_PROD_NAME)}) && r.querySelectorAll('button').length > 0)`),
        10000,
        200,
        'Inventory row before 5s expiry delete'
      );
      await evalJs(`(() => {
        const row = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(${JSON.stringify(TEST_PROD_NAME)}));
        const btns = [...row.querySelectorAll('button')];
        btns[btns.length - 1].click();
      })()`);

      await waitFor(
        () => evalJs(`[...document.querySelectorAll('.fixed.inset-0 button')].length > 0`),
        6000,
        150,
        'Second product delete modal'
      );
      await evalJs(`(() => {
        const modalBtns = [...document.querySelectorAll('.fixed.inset-0 button')];
        const del = modalBtns.find(b => /O‘chirish|Ha, o'chirish/.test(b.textContent) && /rose|red/i.test(b.className)) || modalBtns[modalBtns.length - 1];
        del.click();
      })()`);

      await waitFor(
        () => evalJs(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Bekor qilish' && /blue/i.test(b.className))`),
        6000,
        150,
        '5s Undo toast before expiry'
      );
      await sleep(5900);

      await waitFor(
        () => psql(`SELECT count(*) FROM public.products WHERE store_id = '${STORE_ID}' AND id = '${TEST_PROD_ID}';`) === '0',
        10000,
        250,
        'DB product deletion after 5s expiry'
      );
      await cdp.send('Page.reload');
      await waitFor(
        () => evalJs(`document.querySelectorAll('tbody tr').length > 0 && !document.body.innerText.includes(${JSON.stringify(TEST_PROD_NAME)})`),
        15000,
        250,
        'Deleted product remains absent after F5'
      );
      console.log('PASS [TEST 2]: Product delete -> 5.9s expiry -> DB committed deletion (0) + F5 stays deleted');
      passed++;
    } catch (err) {
      console.error('FAIL [TEST 2]:', err.message);
      failed++;
    }

    // TEST 3: Debts Undo within 5s + F5 DB retention
    try {
      await evalJs(`location.href = '${BASE_URL}/dashboard?tab=debtors'`);
      await waitFor(
        () => evalJs(`document.body.innerText.includes(${JSON.stringify(TEST_DEBT_NAME)})`),
        15000,
        250,
        'Debt row visible on Qarzlar page'
      );
      await sleep(300);

      const clickedDebtDelete = await evalJs(`(() => {
        const els = [...document.querySelectorAll('tr, div.rounded-2xl, div.rounded-xl')];
        const card = els.find(el => el.textContent.includes(${JSON.stringify(TEST_DEBT_NAME)}) && el.querySelector('button[title*="chirish"]'));
        if (!card) return false;
        card.querySelector('button[title*="chirish"]').click();
        return true;
      })()`);
      assert.equal(clickedDebtDelete, true, 'Debt delete button clicked');

      await waitFor(
        () => evalJs(`[...document.querySelectorAll('.fixed.inset-0 button')].some(b => /O‘chirish/.test(b.textContent))`),
        6000,
        150,
        'Debt delete confirmation modal'
      );
      await evalJs(`(() => {
        const modalBtns = [...document.querySelectorAll('.fixed.inset-0 button')];
        const del = modalBtns.find(b => /O‘chirish/.test(b.textContent) && /rose|red/i.test(b.className)) || modalBtns[modalBtns.length - 1];
        del.click();
      })()`);

      await waitFor(
        () => evalJs(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Bekor qilish' && /blue/i.test(b.className))`),
        6000,
        150,
        '5s Undo toast Bekor qilish button (Debt)'
      );
      await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Bekor qilish' && /blue/i.test(b.className)).click()`);
      await sleep(800);

      await cdp.send('Page.reload');
      await waitFor(
        () => evalJs(`document.body.innerText.includes(${JSON.stringify(TEST_DEBT_NAME)})`),
        15000,
        250,
        'Restored debt visible after F5'
      );
      const debtDbCount = psql(`SELECT count(*) FROM public.debts WHERE store_id = '${STORE_ID}' AND id = '${TEST_DEBT_ID}';`);
      assert.equal(debtDbCount, '1', 'DB debt count must stay 1 after Undo + F5');
      console.log('PASS [TEST 3]: Debt delete -> Undo (Bekor qilish) -> F5 retains UI record and DB row (1)');
      passed++;
    } catch (err) {
      console.error('FAIL [TEST 3]:', err.message);
      failed++;
    }

    assert.equal(prodRequests.length, 0, `Zero Production Supabase requests allowed, got: ${prodRequests.join(', ')}`);
    assert.ok(localRequests.length > 0, 'Expected real traffic against local Supabase 127.0.0.1:54321');
    console.log(`PASS [SAFETY]: blockedProdRequests=0, localSupabaseResponses=${localRequests.length}, pageErrors=${pageErrors.length}`);
  } finally {
    await cleanup();
    cleanupLocalTestRecords();
  }

  console.log(`\nNATIJA: ${passed} PASS, ${failed} FAIL`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Fatal test_undo_delete error:', err);
  cleanupLocalTestRecords();
  process.exit(1);
});
