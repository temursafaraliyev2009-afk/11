// test_undo_delete_feature.js
// SAVATCHI — 5 soniyalik o'chirishni bekor qilish E2E testlari
// Chrome CDP (Remote Debugging) orqali avtomatlashtirilgan

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

// ─── CDP Transport ───────────────────────────────────────────────────────────
const CDP_PORT = Number(process.env.TEST_CDP_PORT) || 9488;
const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
let spawnedChromeProc = null;
let spawnedProfileDir = null;

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch { resolve(data); }
      });
    }).on('error', reject);
  });
}

let nextCdpMsgId = 1;
function wsSend(ws, msg) {
  return new Promise((resolve, reject) => {
    const id = nextCdpMsgId++;
    const payload = JSON.stringify({ id, ...msg });
    const timer = setTimeout(() => {
      ws.off('message', pending);
      reject(new Error(`CDP timeout for ${msg.method}`));
    }, 15000);
    const pending = (data) => {
      try {
        const parsed = JSON.parse(data.toString());
        if (parsed.id === id) {
          clearTimeout(timer);
          ws.off('message', pending);
          if (parsed.error) reject(new Error(JSON.stringify(parsed.error)));
          else resolve(parsed.result);
        }
      } catch {}
    };
    ws.on('message', pending);
    ws.send(payload);
  });
}

function connectWS(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
    setTimeout(() => reject(new Error('WS connection timeout')), 5000);
  });
}

async function launchChromeAndConnect() {

  // Try to find existing CDP endpoint
  try {
    const targets = await httpGet(`http://localhost:${CDP_PORT}/json`);
    if (Array.isArray(targets) && targets.length > 0) {
      const target = targets.find(t => t.type === 'page') || targets[0];
      const ws = await connectWS(target.webSocketDebuggerUrl);
      console.log(`✅ 1. Mavjud Chrome brauzeriga ulanildi (Port: ${CDP_PORT})`);
      return ws;
    }
  } catch {}

  // Launch isolated Chrome test instance
  spawnedProfileDir = path.join(os.tmpdir(), `savatchi_undo_cdp_${Date.now()}`);
  fs.mkdirSync(spawnedProfileDir, { recursive: true });
  const args = [
    `--remote-debugging-port=${CDP_PORT}`,
    '--remote-allow-origins=*',
    '--disable-gpu',
    `--user-data-dir=${spawnedProfileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1280,900',
    ...(process.env.TEST_HEADED === '1' ? [] : ['--headless=new']),
    'about:blank'
  ];
  spawnedChromeProc = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args, {
    stdio: 'ignore',
    detached: false
  });

  for (let i = 0; i < 30; i++) {
    await sleep(300);
    try {
      const targets = await httpGet(`http://127.0.0.1:${CDP_PORT}/json`);
      if (Array.isArray(targets) && targets.length > 0) {
        const target = targets.find(t => t.type === 'page') || targets[0];
        const ws = await connectWS(target.webSocketDebuggerUrl);
        console.log(`✅ 1. Google Chrome brauzeri ishga tushirildi (Port: ${CDP_PORT})`);
        return ws;
      }
    } catch {}
  }
  throw new Error(`Chrome CDP port ${CDP_PORT} bilan bog'lanib bo'lmadi.`);
}

// ─── Helper: Evaluate JS in page ─────────────────────────────────────────────
async function evaluate(ws, expr) {
  const trimmed = String(expr || '').trim();
  const needsWrap = (trimmed.includes('\n') || trimmed.includes(';') || /\breturn\b/.test(trimmed)) && !trimmed.startsWith('(');
  const code = needsWrap ? `(() => {\n${trimmed}\n})()` : trimmed;
  const result = await wsSend(ws, {
    method: 'Runtime.evaluate',
    params: { expression: code, returnByValue: true, awaitPromise: true }
  });
  if (result?.exceptionDetails) {
    throw new Error(`Browser eval error: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
  }
  return result.result ? result.result.value : undefined;
}

async function navigate(ws, url) {
  await wsSend(ws, { method: 'Page.navigate', params: { url } });
  await sleep(3000);
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitForUrlLeaveLogin(ws, timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const url = await evaluate(ws, 'window.location.href');
    if (url && !url.includes('/login') && !url.includes('/register')) return url;
    await sleep(300);
  }
  return await evaluate(ws, 'window.location.href');
}

async function waitForCondition(ws, jsBoolExpr, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await evaluate(ws, jsBoolExpr);
    if (ok) return true;
    await sleep(300);
  }
  return false;
}

async function registerAccount(ws, { name, email, pass }) {
  await evaluate(ws, 'localStorage.clear(); sessionStorage.clear();');
  await navigate(ws, `${BASE_URL}/login`);
  await evaluate(ws, 'localStorage.clear(); sessionStorage.clear();');
  await wsSend(ws, { method: 'Page.reload' });
  await sleep(1000);

  await evaluate(ws, `
    const btns = Array.from(document.querySelectorAll('button, a'));
    const reg = btns.find(b => b.innerText && b.innerText.includes('Ro'));
    if (reg) reg.click();
  `);
  await sleep(600);

  await evaluate(ws, `
    const inputs = Array.from(document.querySelectorAll('input'));
    function setVal(el, val) {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      nativeSetter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const nameInput = inputs.find(i => i.type === 'text' || i.name === 'name' || (i.placeholder && i.placeholder.toLowerCase().includes('ism')));
    const emailInput = inputs.find(i => i.type === 'email');
    const passInputs = inputs.filter(i => i.type === 'password');
    if (nameInput) setVal(nameInput, ${JSON.stringify(name)});
    if (emailInput) setVal(emailInput, ${JSON.stringify(email)});
    if (passInputs[0]) setVal(passInputs[0], ${JSON.stringify(pass)});
    if (passInputs[1]) setVal(passInputs[1], ${JSON.stringify(pass)});
    const form = document.querySelector('form');
    if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  `);

  const afterUrl = await waitForUrlLeaveLogin(ws, 12000);
  if (afterUrl.includes('/login') || afterUrl.includes('/register')) {
    const bodyErr = await evaluate(ws, 'document.body.innerText.slice(0, 400)');
    throw new Error(`Ro'yxatdan o'tish yakunlanmadi (${email}): ${bodyErr}`);
  }
  return afterUrl;
}

async function loginAccount(ws, { email, pass }) {
  await evaluate(ws, 'localStorage.clear(); sessionStorage.clear();');
  await navigate(ws, `${BASE_URL}/login`);
  await evaluate(ws, 'localStorage.clear(); sessionStorage.clear();');
  await wsSend(ws, { method: 'Page.reload' });
  await sleep(1000);

  await evaluate(ws, `
    const btns = Array.from(document.querySelectorAll('button, a'));
    const loginTab = btns.find(b => b.innerText && b.innerText.trim() === 'Kirish');
    if (loginTab) loginTab.click();
  `);
  await sleep(400);

  await evaluate(ws, `
    const inputs = Array.from(document.querySelectorAll('input'));
    function setVal(el, val) {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      nativeSetter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const emailInput = inputs.find(i => i.type === 'email');
    const passInput = inputs.find(i => i.type === 'password');
    if (emailInput) setVal(emailInput, ${JSON.stringify(email)});
    if (passInput) setVal(passInput, ${JSON.stringify(pass)});
    const form = document.querySelector('form');
    if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  `);

  const afterUrl = await waitForUrlLeaveLogin(ws, 12000);
  if (afterUrl.includes('/login')) {
    const bodyErr = await evaluate(ws, 'document.body.innerText.slice(0, 400)');
    throw new Error(`Kirish yakunlanmadi (${email}): ${bodyErr}`);
  }
  return afterUrl;
}

async function clickSidebarTab(ws, keywords, waitTabParam = null) {
  await evaluate(ws, `
    const kws = ${JSON.stringify(keywords)};
    const aside = document.querySelector('aside');
    const findInAside = () => {
      const root = aside || document;
      const btns = Array.from(root.querySelectorAll('button, a, [role="tab"]'));
      return btns.find(b => b.innerText && kws.some(kw => b.innerText.includes(kw)));
    };
    let target = findInAside();
    if (!target && aside) {
      const othersBtn = Array.from(aside.querySelectorAll('button')).find(b => b.innerText && b.innerText.includes('Boshqalar'));
      if (othersBtn) {
        othersBtn.click();
      }
    }
  `);
  await sleep(300);
  const clicked = await evaluate(ws, `
    const kws = ${JSON.stringify(keywords)};
    const aside = document.querySelector('aside');
    const btns = Array.from((aside || document).querySelectorAll('button, a, [role="tab"]'));
    const target = btns.find(b => b.innerText && kws.some(kw => b.innerText.includes(kw)));
    if (target) {
      target.click();
      return target.innerText.trim();
    }
    return null;
  `);
  if (waitTabParam) {
    await waitForCondition(ws, `window.location.href.includes(${JSON.stringify('tab=' + waitTabParam)})`, 6000);
  }
  await sleep(800);
  return clicked;
}

async function addProductViaUI(ws, { name, price, costPrice, stock }) {
  const clickedBtn = await evaluate(ws, `
    const btns = Array.from(document.querySelectorAll('button'));
    const addBtn = btns.find(b => b.innerText && (b.innerText.includes('Mahsulot qo‘shish') || b.innerText.includes("Mahsulot qo'shish") || b.innerText.includes('Mahsulot qo')));
    if (!addBtn) throw new Error('Mahsulot qo\\'shish tugmasi topilmadi (' + window.location.href + ')');
    addBtn.click();
    return addBtn.innerText.trim();
  `);

  const formReady = await waitForCondition(ws, `document.querySelectorAll('form').length > 0`, 4000);
  if (!formReady) {
    const dbg = await evaluate(ws, `JSON.stringify({ url: window.location.href, clickedBtn: ${JSON.stringify(clickedBtn)}, fixedCount: document.querySelectorAll('.fixed').length, snippet: document.body.innerText.slice(0, 350) })`);
    throw new Error('Mahsulot formasi topilmadi: ' + dbg);
  }

  await evaluate(ws, `
    const forms = Array.from(document.querySelectorAll('form'));
    const form = forms[forms.length - 1];
    if (!form) throw new Error('Mahsulot formasi topilmadi');
    function setVal(el, val) {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      nativeSetter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const textInputs = Array.from(form.querySelectorAll('input[type="text"]'));
    const numInputs = Array.from(form.querySelectorAll('input[type="number"]'));
    if (textInputs[0]) setVal(textInputs[0], ${JSON.stringify(name)});
    if (numInputs[0]) setVal(numInputs[0], ${JSON.stringify(String(price))});
    if (numInputs[1]) setVal(numInputs[1], ${JSON.stringify(String(costPrice))});
    if (numInputs[2]) setVal(numInputs[2], ${JSON.stringify(String(stock))});
    const sub = form.querySelector('button[type="submit"]');
    if (sub) sub.click();
  `);

  const ok = await waitForCondition(
    ws,
    `Array.from(document.querySelectorAll('tbody tr')).some(r => r.innerText && r.innerText.includes(${JSON.stringify(name)}))`,
    10000
  );
  if (!ok) {
    throw new Error(`UI orqali mahsulot qo'shilmadi: ${name}`);
  }
}

async function addDebtViaUI(ws, { name, phone, amount }) {
  await evaluate(ws, `
    const btns = Array.from(document.querySelectorAll('button'));
    const addBtn = btns.find(b => b.innerText && b.innerText.includes('Qarz qo'));
    if (!addBtn) throw new Error('Qarz qo\\'shish tugmasi topilmadi');
    addBtn.click();
  `);
  await sleep(500);

  await evaluate(ws, `
    const forms = Array.from(document.querySelectorAll('form'));
    const form = forms[forms.length - 1];
    if (!form) throw new Error('Qarz formasi topilmadi');
    function setVal(el, val) {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      nativeSetter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const textInputs = Array.from(form.querySelectorAll('input[type="text"]'));
    const numInputs = Array.from(form.querySelectorAll('input[type="number"]'));
    if (textInputs[0]) setVal(textInputs[0], ${JSON.stringify(name)});
    if (textInputs[1]) setVal(textInputs[1], ${JSON.stringify(phone)});
    if (numInputs[0]) setVal(numInputs[0], ${JSON.stringify(String(amount))});
    const sub = form.querySelector('button[type="submit"]');
    if (sub) sub.click();
  `);

  const ok = await waitForCondition(
    ws,
    `Array.from(document.querySelectorAll('tbody tr')).some(r => r.innerText && r.innerText.includes(${JSON.stringify(name)}))`,
    10000
  );
  if (!ok) {
    throw new Error(`UI orqali qarz qo'shilmadi: ${name}`);
  }
}

const FIND_SCOPED_KEY_FN = `
  function getActiveAuthUserId() {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('sb-') && k.endsWith('-auth-token')) {
        try {
          const parsed = JSON.parse(localStorage.getItem(k) || '{}');
          const uid = parsed?.user?.id || parsed?.currentSession?.user?.id;
          if (uid) return uid;
        } catch {}
      }
    }
    try {
      const u = JSON.parse(localStorage.getItem('savatchi_current_user') || '{}');
      if (u?.id) return u.id;
    } catch {}
    return null;
  }
  function findScopedKey(entity) {
    const keys = Object.keys(localStorage);
    const uid = getActiveAuthUserId();
    if (uid) {
      const exactPrefix = 'savatchi_' + uid + '_' + entity + '_';
      const exact = keys.find(k => k.startsWith(exactPrefix));
      if (exact) return exact;
    }
    const uuidRe = new RegExp('^savatchi_[0-9a-f-]{36}_' + entity + '_', 'i');
    return (
      keys.find(k => uuidRe.test(k)) ||
      keys.find(k => k.includes('_' + entity + '_') || k.endsWith('_' + entity))
    );
  }
  function pickDeleteButton(container) {
    const btns = Array.from(container.querySelectorAll('button'));
    return (
      btns.find(b => {
        const title = (b.title || b.getAttribute('aria-label') || '').toLowerCase();
        return title.includes("o'chir") || title.includes('o‘chir') || title.includes('delete');
      }) ||
      btns[btns.length - 1]
    );
  }
  function getConfirmDeleteModal() {
    return Array.from(document.querySelectorAll('.fixed .rounded-3xl')).find(m => {
      const btns = Array.from(m.querySelectorAll('button'));
      const hasCancel = btns.some(b => b.innerText && b.innerText.trim() === 'Bekor qilish');
      const hasDelete = btns.some(b => (b.className || '').includes('bg-rose-600') || (b.innerText && (b.innerText.trim() === 'O‘chirish' || b.innerText.trim() === "O'chirish")));
      return hasCancel && hasDelete;
    });
  }
  function clickConfirmDeleteModal() {
    const modal = getConfirmDeleteModal();
    if (!modal) return false;
    const btns = Array.from(modal.querySelectorAll('button'));
    const delBtn = btns.find(b => (b.className || '').includes('bg-rose-600') || (b.innerText && (b.innerText.trim() === 'O‘chirish' || b.innerText.trim() === "O'chirish")))
      || btns[btns.length - 1];
    if (!delBtn) return false;
    delBtn.click();
    return true;
  }
`;

// ─── MAIN TESTS ───────────────────────────────────────────────────────────────
async function runTests() {
  let ws;
  try {
    ws = await launchChromeAndConnect();
    await wsSend(ws, { method: 'Page.enable' });

    // ── STEP 1: Navigate & ensure authenticated Owner + real Staff ───────────
    await navigate(ws, BASE_URL);
    const currentUrl = await evaluate(ws, 'window.location.href');
    console.log('▶ 2. Joriy URL tekshirilmoqda:', currentUrl);

    const ts = Date.now();
    const pass = 'TestPass123!';
    const staffEmail = `undo_staff_${ts}@test.uz`;
    const ownerEmail = `undo_owner_${ts}@test.uz`;
    let didInviteStaff = false;

    if (currentUrl.includes('/login') || currentUrl.includes('/register')) {
      console.log('   1) Sinov xodimi akkaunti ro\'yxatdan o\'tkazilmoqda...');
      await registerAccount(ws, { name: 'Shoxrux Kassir', email: staffEmail, pass });

      console.log('   2) Do\'kon egasi ro\'yxatdan o\'tkazilmoqda...');
      const urlAfterLogin = await registerAccount(ws, { name: 'Test Egasi', email: ownerEmail, pass });

      if (urlAfterLogin.includes('select-store')) {
        console.log('   Do\'kon ochilmoqda...');
        await evaluate(ws, `
          const btns = Array.from(document.querySelectorAll('button'));
          const btn = btns.find(b => b.innerText && (b.innerText.includes('Yangi') || b.innerText.includes("Do'kon") || b.innerText.includes('Do‘kon') || b.innerText.includes('Oching')));
          if (btn) btn.click();
        `);
        await sleep(800);
        await evaluate(ws, `
          const sub = document.querySelector('button[type="submit"]');
          if (sub) sub.click();
        `);
        await waitForCondition(ws, `window.location.href.includes('/dashboard')`, 10000);
        await sleep(1200);
      }
      didInviteStaff = true;
    } else if (currentUrl.includes('select-store')) {
      await evaluate(ws, `
        const btns = Array.from(document.querySelectorAll('button'));
        const btn = btns.find(b => b.innerText && (b.innerText.includes('Yangi') || b.innerText.includes("Do'kon") || b.innerText.includes('Do‘kon')));
        if (btn) btn.click();
      `);
      await sleep(800);
      await evaluate(ws, `
        const sub = document.querySelector('button[type="submit"]');
        if (sub) sub.click();
      `);
      await waitForCondition(ws, `window.location.href.includes('/dashboard')`, 10000);
      await sleep(1200);
    }

    // ── STEP 2: Create real synced test records via UI ────────────────────────
    console.log('▶ 3. Sinov ma\'lumotlarini haqiqiy UI va bazaga kiritish...');

    // 2a. Add Products in Ombor tab
    await clickSidebarTab(ws, ['Ombor', 'Mahsulotlar', 'Inventar'], 'inventory');
    const existingProds = await evaluate(ws, `
      const txt = document.body.innerText || '';
      return JSON.stringify({ hasOlma: txt.includes('Olma Qizil'), hasBanan: txt.includes('Banan 1kg') });
    `);
    const ep = JSON.parse(existingProds || '{}');
    if (!ep.hasOlma) {
      await addProductViaUI(ws, { name: 'Olma Qizil 1kg', price: 15000, costPrice: 10000, stock: 40 });
    }
    if (!ep.hasBanan) {
      await addProductViaUI(ws, { name: 'Banan 1kg', price: 22000, costPrice: 16000, stock: 30 });
    }

    // 2b. Add Debt in Qarzlar tab
    await clickSidebarTab(ws, ['Qarz', 'Nasiya'], 'debtors');
    const hasFarhodAlready = await evaluate(ws, `document.body.innerText.includes('Farhod Qarzdor')`);
    if (!hasFarhodAlready) {
      await addDebtViaUI(ws, { name: 'Farhod Qarzdor', phone: '+998905556677', amount: 350000 });
    }

    // 2c. Invite and accept real Staff member so Employees Undo runs cleanly against Supabase
    if (didInviteStaff) {
      await clickSidebarTab(ws, ['Xodim', 'Hodim', 'Staff'], 'staff');
      await evaluate(ws, `
        const btns = Array.from(document.querySelectorAll('button'));
        const btn = btns.find(b => b.innerText && (b.innerText.includes('Xodim qo') || b.innerText.includes('Xodim taklif')));
        if (!btn) throw new Error('Xodim qo\\'shish tugmasi topilmadi');
        btn.click();
      `);
      await sleep(600);
      await evaluate(ws, `
        const forms = Array.from(document.querySelectorAll('form'));
        const form = forms[forms.length - 1];
        if (!form) throw new Error('Xodim qidiruv formasi topilmadi');
        const input = form.querySelector('input[type="text"]');
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        nativeSetter.call(input, ${JSON.stringify(staffEmail)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const checkBtn = Array.from(form.querySelectorAll('button')).find(b => b.innerText && b.innerText.includes('Tekshirish'));
        if (checkBtn) checkBtn.click();
      `);
      const inviteReady = await waitForCondition(
        ws,
        `Array.from(document.querySelectorAll('button[type="submit"]')).some(b => !b.disabled && b.innerText && b.innerText.includes('Xodimlik taklifini yuborish'))`,
        10000
      );
      if (!inviteReady) {
        const modalTxt = await evaluate(ws, `document.body.innerText.slice(0, 600)`);
        throw new Error(`Xodim taklif tugmasi faollashmadi: ${modalTxt}`);
      }
      await evaluate(ws, `
        const subBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find(b => b.innerText && b.innerText.includes('Xodimlik taklifini yuborish'));
        if (subBtn) subBtn.click();
      `);
      await waitForCondition(
        ws,
        `!Array.from(document.querySelectorAll('button[type="submit"]')).some(b => b.innerText && b.innerText.includes('Xodimlik taklifini yuborish'))`,
        8000
      );
      await sleep(1000);

      // Staff logs in & accepts invitation
      console.log('   Xodim taklifni Pochta orqali qabul qilmoqda...');
      await loginAccount(ws, { email: staffEmail, pass });
      const staffMailReady = await waitForCondition(
        ws,
        `Array.from(document.querySelectorAll('button')).some(b => b.innerText && b.innerText.includes('Taklifni ochish'))`,
        10000
      );
      if (!staffMailReady) throw new Error('Xodim pochta taklif tugmasi topilmadi');
      await evaluate(ws, `
        const btns = Array.from(document.querySelectorAll('button'));
        const openBtn = btns.find(b => b.innerText && b.innerText.includes('Taklifni ochish'))
          || btns.find(b => b.innerText && b.innerText.includes('Pochta'));
        if (openBtn) openBtn.click();
      `);
      const acceptBtnReady = await waitForCondition(
        ws,
        `Array.from(document.querySelectorAll('button')).some(b => b.innerText && (b.innerText.trim() === 'Taklifni qabul qilish' || b.innerText.trim() === 'Qabul qilish'))`,
        8000
      );
      if (!acceptBtnReady) {
        const bodyTxt = await evaluate(ws, `document.body.innerText.slice(0, 800)`);
        throw new Error(`Qabul qilish tugmasi topilmadi: ${bodyTxt}`);
      }
      await evaluate(ws, `
        const btns = Array.from(document.querySelectorAll('button'));
        const accBtn = btns.find(b => b.innerText && (b.innerText.trim() === 'Taklifni qabul qilish' || b.innerText.trim() === 'Qabul qilish'));
        if (accBtn) accBtn.click();
      `);
      await waitForCondition(
        ws,
        `document.body.innerText.includes('qabul qilindi') || document.body.innerText.includes('qo‘shilgansiz') || window.location.href.includes('/dashboard')`,
        10000
      );
      await sleep(1000);

      // Log back in as Owner
      console.log('   Do\'kon egasi qayta kirmoqda...');
      await loginAccount(ws, { email: ownerEmail, pass });
      await waitForCondition(
        ws,
        `window.location.href.includes('/dashboard') || Array.from(document.querySelectorAll('button')).some(b => b.innerText && (b.innerText.includes('o‘tish') || b.innerText.includes("o'tish")))`,
        10000
      );
      const afterOwnerUrl = await evaluate(ws, 'window.location.href');
      if (afterOwnerUrl.includes('select-store')) {
        await evaluate(ws, `
          const btns = Array.from(document.querySelectorAll('button'));
          const enterBtn = btns.find(b => b.innerText && (b.innerText.includes('o‘tish') || b.innerText.includes("o'tish")));
          if (enterBtn) enterBtn.click();
        `);
      }
      await waitForCondition(ws, `window.location.href.includes('/dashboard')`, 10000);
      await sleep(1800);
    }

    // Navigate to inventory tab and confirm IDs
    await clickSidebarTab(ws, ['Ombor', 'Mahsulotlar', 'Inventar'], 'inventory');
    await waitForCondition(
      ws,
      `Array.from(document.querySelectorAll('tbody tr')).some(r => r.innerText && r.innerText.includes('Olma'))`,
      10000
    );
    const initialIdsRaw = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const prodKey = findScopedKey('products');
      const debtKey = findScopedKey('debts');
      const empKey = findScopedKey('employees');
      const prods = JSON.parse(localStorage.getItem(prodKey) || '[]');
      const debts = JSON.parse(localStorage.getItem(debtKey) || '[]');
      const emps = JSON.parse(localStorage.getItem(empKey) || '[]');
      const olma = prods.find(p => (p.name || '').includes('Olma Qizil'));
      const banan = prods.find(p => (p.name || '').includes('Banan 1kg'));
      const farhod = debts.find(d => (d.name || d.customerName || '').includes('Farhod'));
      const shoxrux = emps.find(e => (e.name || '').includes('Shoxrux'));
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const hasOlma = rows.some(r => r.innerText && r.innerText.includes('Olma'));
      return JSON.stringify({
        prodKey, debtKey, empKey,
        olmaId: olma?.id || null,
        bananId: banan?.id || null,
        farhodId: farhod?.id || null,
        shoxruxId: shoxrux?.id || null,
        rowCount: rows.length,
        hasOlma,
        url: window.location.href
      });
    `);
    console.log('   Yuklangan kalitlar va ID lar:', initialIdsRaw);
    const ids = JSON.parse(initialIdsRaw || '{}');
    if (!ids.hasOlma || !ids.olmaId || !ids.bananId) {
      throw new Error('Sinov mahsulotlari Ombor sahifasida ko\'rinmadi: ' + initialIdsRaw);
    }

    // ==========================================================================
    // TEST B: Mahsulotni o'chirish va 5 soniya ichida BEKOR QILISH
    // ==========================================================================
    console.log('\n▶ [TEST B] Mahsulotni o\'chirish va 5 soniya ichida BEKOR QILISH...');

    const clickResult = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const row = rows.find(r => r.innerText && r.innerText.includes('Olma'));
      if (!row) return JSON.stringify({ success: false, reason: 'Qator topilmadi. Rows: ' + rows.length });

      const delBtn = pickDeleteButton(row);
      if (!delBtn) return JSON.stringify({ success: false, reason: "O'chirish tugmasi topilmadi" });
      delBtn.click();
      return JSON.stringify({ success: true, btnText: delBtn.title || delBtn.innerText });
    `);
    console.log('   O\'chirish tugmasi:', clickResult);

    if (!JSON.parse(clickResult || '{}').success) {
      throw new Error('O\'chirish tugmasi bosilmadi: ' + clickResult);
    }
    await sleep(600);

    const modalState = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const modal = getConfirmDeleteModal();
      const allBtns = modal ? Array.from(modal.querySelectorAll('button')).map(b => b.innerText.trim()) : [];
      return JSON.stringify({ hasModal: !!modal, buttons: allBtns });
    `);
    console.log('   Modal holati:', modalState);

    if (!(await evaluate(ws, `${FIND_SCOPED_KEY_FN}\nreturn clickConfirmDeleteModal();`))) {
      throw new Error('Tasdiqlash modali tugmasi topilmadi');
    }
    await sleep(600);

    const bannerState = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const allBtns = Array.from(document.querySelectorAll('button'));
      const hasUndoBtn = allBtns.some(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && b.className.includes('blue'));
      const hasTimer = document.body.innerText.includes('soniya');

      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const isHiddenInUI = !rows.some(r => r.innerText && r.innerText.includes('Olma'));

      const prodKey = findScopedKey('products');
      const saved = JSON.parse(localStorage.getItem(prodKey) || '[]');
      const stillInStorage = saved.some(p => String(p.id) === ${JSON.stringify(String(ids.olmaId))});

      return JSON.stringify({ hasUndoBtn, hasTimer, isHiddenInUI, stillInStorage });
    `);
    console.log('   Undo banner holati:', bannerState);
    const bs = JSON.parse(bannerState || '{}');

    if (!bs.hasUndoBtn) {
      throw new Error('Undo banner (Bekor qilish tugmasi) topilmadi!');
    }
    if (!bs.isHiddenInUI) {
      throw new Error('Mahsulot 5 soniyalik oynada UI dan yashirilmadi!');
    }
    if (!bs.stillInStorage) {
      throw new Error('Mahsulot 5 soniya tugamasdan bazadan o\'chirildi!');
    }
    console.log('   ✅ Undo banner chiqdi, mahsulot bazada saqlanmoqda.');

    await sleep(500);
    await evaluate(ws, `
      const btns = Array.from(document.querySelectorAll('button'));
      const undoBtn = btns.find(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && b.className.includes('blue'));
      if (undoBtn) undoBtn.click();
      else {
        const anyUndo = btns.find(b => b.innerText && b.innerText.trim() === 'Bekor qilish');
        if (anyUndo) anyUndo.click();
      }
    `);
    await sleep(800);

    const restoredState = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const isRestoredInUI = rows.some(r => r.innerText && r.innerText.includes('Olma'));

      const prodKey = findScopedKey('products');
      const saved = JSON.parse(localStorage.getItem(prodKey) || '[]');
      const stillInStorage = saved.some(p => String(p.id) === ${JSON.stringify(String(ids.olmaId))});

      const noBannerBtn = !Array.from(document.querySelectorAll('button')).some(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && b.className.includes('blue'));

      return JSON.stringify({ isRestoredInUI, stillInStorage, noBannerBtn });
    `);
    console.log('   Bekor qilish natijasi:', restoredState);
    const rs = JSON.parse(restoredState || '{}');

    if (!rs.isRestoredInUI) {
      throw new Error('Mahsulot UI ga qaytarilmadi!');
    }
    if (!rs.stillInStorage) {
      throw new Error('Mahsulot bazadan o\'chirildi (bekor qilinganda saqlanishi kerak edi)!');
    }
    console.log('   ✅ TEST B PASS: Mahsulot UI ga qaytarildi va bazada saqlanmoqda.');

    // ==========================================================================
    // TEST A: Mahsulotni o'chirish va 5+ soniya kutish
    // ==========================================================================
    console.log('\n▶ [TEST A] Mahsulotni o\'chirish va 5.5 soniya kutish (avtomatik o\'chirish)...');

    await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const row = rows.find(r => r.innerText && r.innerText.includes('Olma'));
      if (row) {
        const delBtn = pickDeleteButton(row);
        if (delBtn) delBtn.click();
      }
    `);
    await sleep(600);

    if (!(await evaluate(ws, `${FIND_SCOPED_KEY_FN}\nreturn clickConfirmDeleteModal();`))) {
      throw new Error('Tasdiqlash modali tugmasi topilmadi');
    }
    await sleep(500);
    console.log('   5.5 soniya kutilmoqda...');
    await sleep(5800);

    const afterAutoDelete = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const prodKey = findScopedKey('products');
      const saved = JSON.parse(localStorage.getItem(prodKey) || '[]');
      const isDeleted = !saved.some(p => String(p.id) === ${JSON.stringify(String(ids.olmaId))});
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const notInUI = !rows.some(r => r.innerText && r.innerText.includes('Olma'));
      return JSON.stringify({ isDeleted, notInUI });
    `);
    console.log('   5 soniya keyin holat:', afterAutoDelete);
    const as = JSON.parse(afterAutoDelete || '{}');

    if (!as.isDeleted || !as.notInUI) {
      throw new Error('5 soniyadan keyin mahsulot bazadan o\'chirilmadi!');
    }
    console.log('   ✅ TEST A PASS: 5 soniyadan keyin mahsulot bazadan o\'chirildi.');

    // ==========================================================================
    // TEST F: O'chirish jarayonida sahifani yangilash (F5 xavfsizlik testi)
    // ==========================================================================
    console.log('\n▶ [TEST F] O\'chirish jarayonida F5 bosish (xavfsizlik testi)...');

    await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const row = rows.find(r => r.innerText && r.innerText.includes('Banan'));
      if (!row) throw new Error('TEST F uchun Banan 1kg topilmadi');
      const delBtn = pickDeleteButton(row);
      if (delBtn) delBtn.click();
    `);
    await sleep(600);
    if (!(await evaluate(ws, `${FIND_SCOPED_KEY_FN}\nreturn clickConfirmDeleteModal();`))) {
      throw new Error('Tasdiqlash modali tugmasi topilmadi');
    }
    await sleep(800);
    console.log('   Bekor qilish banneri chiqdi, sahifa yangilanmoqda...');
    await wsSend(ws, { method: 'Page.reload' });
    await sleep(2500);

    const afterReload = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const prodKey = findScopedKey('products');
      const saved = JSON.parse(localStorage.getItem(prodKey) || '[]');
      const stillSafe = saved.some(p => String(p.id) === ${JSON.stringify(String(ids.bananId))});
      const restoredBanner = Array.from(document.querySelectorAll('button')).some(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && b.className.includes('blue'));
      return JSON.stringify({ stillSafe, restoredBanner, savedCount: saved.length });
    `);
    console.log('   Reload keyin holat:', afterReload);
    const fr = JSON.parse(afterReload || '{}');

    if (!fr.stillSafe) {
      throw new Error('Sahifa yangilanganda o\'chirilmagan mahsulot bazadan yo\'qoldi!');
    }
    // Cancel the restored F5 undo banner cleanly so Banan remains safe and banner doesn't interfere with TEST C
    await evaluate(ws, `
      const btns = Array.from(document.querySelectorAll('button'));
      const ub = btns.find(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && (b.className || '').includes('blue'));
      if (ub) ub.click();
    `);
    await sleep(500);
    console.log('   ✅ TEST F PASS: Sahifa yangilanganda mahsulot xavfsiz saqlanib qoldi.');

    // ==========================================================================
    // TEST C: Qarz o'chirish va bekor qilish
    // ==========================================================================
    console.log('\n▶ [TEST C] Qarzni o\'chirish va bekor qilish...');

    await clickSidebarTab(ws, ['Qarz', 'Nasiya'], 'debtors');

    const debtPageState = await evaluate(ws, `
      return JSON.stringify({
        url: window.location.href,
        hasFarhod: document.body.innerText.includes('Farhod')
      });
    `);
    console.log('   Qarz sahifasi:', debtPageState);

    const debtDel = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const rows = Array.from(document.querySelectorAll('tr, [data-id]'));
      const row = rows.find(r => r.innerText && r.innerText.includes('Farhod'));
      if (!row) return JSON.stringify({ success: false, reason: 'Farhod Qarzdor topilmadi' });
      const delBtn = pickDeleteButton(row);
      if (!delBtn) return JSON.stringify({ success: false, reason: 'Tugma topilmadi' });
      delBtn.click();
      return JSON.stringify({ success: true, btnText: delBtn.title || delBtn.innerText });
    `);
    console.log('   Qarz o\'chirish:', debtDel);
    if (!JSON.parse(debtDel || '{}').success) {
      throw new Error('Qarz o\'chirish tugmasi bosilmadi: ' + debtDel);
    }
    await sleep(600);

    if (!(await evaluate(ws, `${FIND_SCOPED_KEY_FN}\nreturn clickConfirmDeleteModal();`))) {
      throw new Error('Tasdiqlash modali tugmasi topilmadi');
    }
    await sleep(600);

    const debtBanner = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const hasUndo = Array.from(document.querySelectorAll('button')).some(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && (b.className || '').includes('blue'));
      const debtKey = findScopedKey('debts');
      const saved = JSON.parse(localStorage.getItem(debtKey) || '[]');
      const stillSafe = ${ids.farhodId ? `saved.some(d => String(d.id) === ${JSON.stringify(String(ids.farhodId))})` : `saved.some(d => (d.name || d.customerName || '').includes('Farhod'))`};
      return JSON.stringify({ hasUndo, stillSafe, debtKey });
    `);
    console.log('   Qarz undo holati:', debtBanner);
    const db = JSON.parse(debtBanner || '{}');

    if (!db.hasUndo || !db.stillSafe) {
      throw new Error('TEST C muvaffaqiyatsiz: Qarz undo banner yoki bazada saqlanish tasdiqlanmadi: ' + debtBanner);
    }

    await evaluate(ws, `
      const btns = Array.from(document.querySelectorAll('button'));
      const ub = btns.find(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && (b.className || '').includes('blue'));
      if (ub) ub.click();
    `);
    await sleep(700);
    const debtRestored = await evaluate(ws, `document.body.innerText.includes('Farhod')`);
    if (!debtRestored) {
      throw new Error('Qarz UI ga qaytarilmadi!');
    }
    console.log('   ✅ TEST C PASS: Qarz o\'chirish bekor qilindi.');

    // ==========================================================================
    // TEST D: Xodim o'chirish va bekor qilish
    // ==========================================================================
    console.log('\n▶ [TEST D] Xodimni o\'chirish va bekor qilish...');

    await clickSidebarTab(ws, ['Xodim', 'Hodim', 'Staff']);

    const empDel = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const cards = Array.from(document.querySelectorAll('tr, [data-id], .rounded-3xl'));
      const row = cards.find(r => r.innerText && r.innerText.includes('Shoxrux') && r.querySelector('button'));
      if (!row) return JSON.stringify({ success: false, reason: 'Shoxrux Kassir topilmadi' });
      const delBtn = pickDeleteButton(row);
      if (!delBtn) return JSON.stringify({ success: false, reason: 'Tugma topilmadi' });
      delBtn.click();
      return JSON.stringify({ success: true, btnText: delBtn.title || delBtn.innerText });
    `);
    console.log('   Xodim o\'chirish:', empDel);
    if (!JSON.parse(empDel || '{}').success) {
      throw new Error('Xodim o\'chirish tugmasi bosilmadi: ' + empDel);
    }
    await sleep(600);

    if (!(await evaluate(ws, `${FIND_SCOPED_KEY_FN}\nreturn clickConfirmDeleteModal();`))) {
      throw new Error('Tasdiqlash modali tugmasi topilmadi');
    }
    await sleep(600);

    const empBanner = await evaluate(ws, `
      ${FIND_SCOPED_KEY_FN}
      const hasUndo = Array.from(document.querySelectorAll('button')).some(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && (b.className || '').includes('blue'));
      const empKey = findScopedKey('employees');
      const saved = JSON.parse(localStorage.getItem(empKey) || '[]');
      const stillSafe = ${ids.shoxruxId ? `saved.some(e => String(e.id) === ${JSON.stringify(String(ids.shoxruxId))})` : `saved.some(e => (e.name || '').includes('Shoxrux'))`};
      return JSON.stringify({ hasUndo, stillSafe, empKey });
    `);
    console.log('   Xodim undo holati:', empBanner);
    const eb = JSON.parse(empBanner || '{}');

    if (!eb.hasUndo || !eb.stillSafe) {
      throw new Error('TEST D muvaffaqiyatsiz: Xodim undo banner yoki bazada saqlanish tasdiqlanmadi: ' + empBanner);
    }

    await evaluate(ws, `
      const btns = Array.from(document.querySelectorAll('button'));
      const ub = btns.find(b => b.innerText && b.innerText.trim() === 'Bekor qilish' && (b.className || '').includes('blue'));
      if (ub) ub.click();
    `);
    await sleep(700);
    const empRestored = await evaluate(ws, `document.body.innerText.includes('Shoxrux')`);
    if (!empRestored) {
      throw new Error('Xodim UI ga qaytarilmadi!');
    }
    console.log('   ✅ TEST D PASS: Xodim o\'chirish bekor qilindi.');

    // ==========================================================================
    // YAKUNIY NATIJALAR
    // ==========================================================================
    console.log('\n================================================================');
    console.log('YAKUNIY NATIJALAR:');
    console.log('  TEST A ✅ — 5s kutgach mahsulot avtomatik o\'chirildi');
    console.log('  TEST B ✅ — Mahsulot o\'chirishni bekor qilish ishladi');
    console.log('  TEST C ✅ — Qarz o\'chirishni bekor qilish ishladi');
    console.log('  TEST D ✅ — Xodim o\'chirishni bekor qilish ishladi');
    console.log('  TEST F ✅ — Sahifa yangilanganda ma\'lumot xavfsiz qoldi');
    console.log('================================================================');

  } catch (err) {
    console.error('\n❌ TEST XATOSI:', err.message);
    process.exitCode = 1;
  } finally {
    if (ws) {
      try { ws.close(); } catch {}
    }
    if (spawnedChromeProc && spawnedChromeProc.pid) {
      try { process.kill(spawnedChromeProc.pid); } catch {}
    }
    if (spawnedProfileDir) {
      try { fs.rmSync(spawnedProfileDir, { recursive: true, force: true }); } catch {}
    }
  }
}

runTests();
