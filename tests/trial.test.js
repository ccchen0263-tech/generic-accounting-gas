/**
 * 公版試用帳號：只有示範模式才有；客戶的正式環境建不出來、登入頁不顯示、也不受保護規則影響
 * 執行：npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadApp } = require('./load');

const root = path.join(__dirname, '..');

function setupApp() {
  const app = loadApp({ now: '2026-02-10T10:00:00+08:00' });
  app.setup();
  const pw = /臨時密碼：(\S+)/.exec(app.__logs.join('\n'))[1];
  const adminToken = app.login('admin', pw).data.token;
  const as = (token) => (action, payload) => app.api(token, action, payload);
  return { app, adminToken, admin: as(adminToken), as };
}

/** 公版展示環境：擁有者手動加指令碼屬性 DEMO_MODE＝是，再執行 setupDemoTrialUser */
function demoApp() {
  const ctx = setupApp();
  ctx.app.__props.DEMO_MODE = '是';
  ctx.app.setupDemoTrialUser();
  ctx.trial = ctx.app.DEMO_TRIAL;
  return ctx;
}

function userRow(app, username) {
  return app.loadUsers_().filter((u) => u.username === username)[0];
}

/** 模擬 doGet 帶進登入頁的樣板變數 */
function doGetVars(app) {
  let tpl = null;
  app.HtmlService.createTemplateFromFile = () => {
    tpl = { evaluate: () => ({ setTitle() { return this; }, addMetaTag() { return this; } }) };
    return tpl;
  };
  app.doGet();
  return tpl;
}

test('正式環境（預設）：不是示範模式，補建函式拒絕、不會有試用帳號', () => {
  const { app } = setupApp();
  assert.equal(app.isDemoMode_(), false);
  assert.throws(() => app.setupDemoTrialUser(), /不是公版展示環境/);
  assert.equal(app.findUser_('test'), null);
  assert.equal(app.trialForLogin_(), null);
  assert.equal(app.login('test', app.DEMO_TRIAL.password).ok, false);
  // DEMO_MODE 不是「是」一律不算
  ['否', '', 'true', 'yes', '1'].forEach((v) => {
    app.__props.DEMO_MODE = v;
    assert.throws(() => app.setupDemoTrialUser(), /不是公版展示環境/);
  });
  assert.equal(app.findUser_('test'), null);
});

test('setup 與一般操作都不會建立試用帳號或打開示範模式', () => {
  const { app } = setupApp();
  app.setup();
  assert.equal(app.loadUsers_().map((u) => u.username).join(','), 'admin');
  assert.equal(app.__props.DEMO_MODE, undefined);
  assert.equal(app.__props.DEMO_HUB_ID, undefined);
});

test('補建函式只能從編輯器執行（網頁訪客呼叫會被拒絕）', () => {
  const { app } = setupApp();
  app.__props.DEMO_MODE = '是';
  app.__session.email = '';
  assert.throws(() => app.setupDemoTrialUser(), /只能從試算表/);
  app.__session.email = 'visitor@example.com';
  assert.throws(() => app.setupDemoTrialUser(), /只能從試算表/);
  assert.equal(app.findUser_('test'), null);
});

test('示範模式：建立試用帳號（集團管理者），密碼雜湊儲存，可登入並看到所有公司', () => {
  const { app, admin, trial } = demoApp();
  assert.equal(app.isDemoMode_(), true);
  const u = userRow(app, 'test');
  assert.equal(u.role, '管理者');
  assert.equal(u.enabled, true);
  assert.equal(u.name, '試用帳號');
  // 試算表裡沒有明碼
  const raw = JSON.stringify(app.__ss.getSheetByName(app.SHEETS.USERS).data);
  assert.equal(raw.includes(trial.password), false);
  assert.equal(app.validatePasswordStrength_(trial.password), '', '試用密碼本身就符合正式密碼規則，沒有放寬');

  const co = admin('createCompany', { name: '公版食品有限公司', industries: ['食品製造'] });
  assert.equal(co.ok, true, co.error);
  const login = app.login(trial.username, trial.password);
  assert.equal(login.ok, true, login.error);
  const boot = app.api(login.data.token, 'bootstrap', {});
  assert.equal(boot.ok, true, boot.error);
  assert.equal(boot.data.user.groupRole, '管理者');
  assert.equal(boot.data.companies.length, 2);
  assert.ok(boot.data.allowed.includes('saveUser'));
});

test('示範模式：試用者可以照常修改資料', () => {
  const { app, as, trial } = demoApp();
  const t = as(app.login(trial.username, trial.password).data.token);
  const st = t('saveSettings', { companyName: '公版餐飲有限公司', taxId: '', industries: ['餐飲'], vatType: '一般稅額', fyStartMonth: 1, openingDate: '2026-01-01' });
  assert.equal(st.ok, true, st.error);
  assert.equal(t('addByIndustry', { industries: ['餐飲'] }).ok, true);
  const v = t('saveVoucher', { date: '2026-01-15', type: '支出', memo: '試用者新增', lines: [{ code: '6121', debit: 1000 }, { code: '1113', credit: 1000 }] });
  assert.equal(v.ok, true, v.error);
  const nu = t('saveUser', { isNew: true, username: 'newbie', name: '新人', groupRole: '管理者' });
  assert.equal(nu.ok, true, nu.error);
});

test('示範模式：試用帳號不能被改名、停用、降權、改密碼、重設密碼', () => {
  const { app, admin, as, trial } = demoApp();
  const before = userRow(app, 'test');
  const t = as(app.login(trial.username, trial.password).data.token);
  const tries = [
    admin('saveUser', { username: 'test', name: '改名', groupRole: '管理者', enabled: true }),
    admin('saveUser', { username: 'test', name: '試用帳號', groupRole: '管理者', enabled: false }),
    admin('saveUser', { username: 'TEST', name: '試用帳號', groupRole: '成員', access: [{ companyId: 'C01', role: '助理' }] }),
    admin('saveUser', { username: 'test', role: '助理' }),
    admin('resetPassword', { username: 'test' }),
    admin('resetPassword', { username: 'Test' }),
    t('saveUser', { username: 'test', name: '自己改', groupRole: '管理者', enabled: true }),
    t('resetPassword', { username: 'test' }),
    t('changePassword', { oldPassword: trial.password, newPassword: 'Another123' })
  ];
  tries.forEach((r, i) => {
    assert.equal(r.ok, false, '第 ' + (i + 1) + ' 個動作應該被拒絕');
    assert.match(r.error, /試用帳號/);
  });
  const after = userRow(app, 'test');
  assert.deepEqual(
    [after.name, after.role, after.enabled, after.salt, after.hash],
    [before.name, before.role, before.enabled, before.salt, before.hash]
  );
  assert.equal(app.loadAccess_().filter((a) => a.username.toLowerCase() === 'test').length, 0);
  assert.equal(app.login(trial.username, trial.password).ok, true, '原本的帳密仍可登入');
  // 不能再建一個同名帳號
  assert.equal(admin('saveUser', { isNew: true, username: 'test', name: 'x', groupRole: '管理者' }).ok, false);
  // 其他帳號不受影響
  assert.equal(admin('saveUser', { isNew: true, username: 'acct', name: '王會計', groupRole: '成員', access: [{ companyId: 'C01', role: '會計' }] }).ok, true);
  assert.equal(admin('resetPassword', { username: 'acct' }).ok, true);
  assert.equal(admin('saveUser', { username: 'acct', name: '王會計', groupRole: '成員', enabled: false, access: [] }).ok, true);
});

test('示範模式：帳號清單把試用帳號標成 trial；正式環境不標', () => {
  const demo = demoApp();
  const list = demo.admin('listUsers', {}).data.users;
  assert.equal(list.filter((u) => u.username === 'test')[0].trial, true);
  assert.equal(list.filter((u) => u.username === 'admin')[0].trial, false);

  const prod = setupApp();
  prod.admin('saveUser', { isNew: true, username: 'test', name: '測試人員', groupRole: '管理者' });
  assert.equal(prod.admin('listUsers', {}).data.users.filter((u) => u.username === 'test')[0].trial, false);
});

test('補建函式可重複執行：把被改壞的試用帳號修回預設狀態', () => {
  const { app, trial } = demoApp();
  // 模擬有人直接在試算表把帳號停用、降成成員、改了密碼
  const u = userRow(app, 'test');
  app.setPassword_(u, 'Changed999');
  app.updateCells_(app.SHEETS.USERS, u._row, { '角色': '成員', '啟用': '否', '姓名': '被改掉' });
  app.appendObjects_(app.SHEETS.ACCESS, [{ '帳號': 'test', '公司代碼': 'C01', '角色': '助理' }]);
  assert.equal(app.trialForLogin_(), null, '帳號停用或不是管理者時，登入頁不顯示');
  assert.equal(app.login(trial.username, trial.password).ok, false);

  app.setupDemoTrialUser();
  const fixed = userRow(app, 'test');
  assert.deepEqual([fixed.name, fixed.role, fixed.enabled], ['試用帳號', '管理者', true]);
  assert.equal(app.loadUsers_().filter((x) => x.username.toLowerCase() === 'test').length, 1);
  assert.equal(app.loadAccess_().filter((a) => a.username === 'test').length, 0);
  assert.equal(app.login(trial.username, trial.password).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(app.trialForLogin_())), { username: trial.username, password: trial.password });
});

test('登入頁顯示條件：示範模式＋帳號存在且啟用；doGet 只在這時帶出帳密', () => {
  const prod = setupApp();
  let vars = doGetVars(prod.app);
  assert.equal(vars.trialUser, '');
  assert.equal(vars.trialPass, '');

  // 正式環境剛好有 test 帳號：不顯示
  prod.admin('saveUser', { isNew: true, username: 'test', name: '測試人員', groupRole: '管理者' });
  vars = doGetVars(prod.app);
  assert.equal(vars.trialUser + vars.trialPass, '');

  // 只開了旗標、還沒建立試用帳號：不顯示
  const half = setupApp();
  half.app.__props.DEMO_MODE = '是';
  assert.equal(half.app.isDemoMode_(), false);
  vars = doGetVars(half.app);
  assert.equal(vars.trialUser + vars.trialPass, '');

  const demo = demoApp();
  vars = doGetVars(demo.app);
  assert.equal(vars.trialUser, demo.trial.username);
  assert.equal(vars.trialPass, demo.trial.password);

  // 關掉示範模式（例如把屬性改成否）：立刻不顯示，保護也解除
  demo.app.__props.DEMO_MODE = '否';
  vars = doGetVars(demo.app);
  assert.equal(vars.trialUser + vars.trialPass, '');
  assert.equal(demo.admin('resetPassword', { username: 'test' }).ok, true);
});

test('正式環境剛好叫 test 的帳號不受任何限制', () => {
  const { app, admin, as } = setupApp();
  const made = admin('saveUser', { isNew: true, username: 'test', name: '測試人員', groupRole: '管理者' });
  assert.equal(made.ok, true, made.error);
  const t = as(app.login('test', made.data.tempPassword).data.token);
  const changed = t('changePassword', { oldPassword: made.data.tempPassword, newPassword: 'MyOwnPass1' });
  assert.equal(changed.ok, true, changed.error);
  assert.equal(admin('saveUser', { username: 'test', name: '改名了', groupRole: '成員', access: [{ companyId: 'C01', role: '助理' }] }).ok, true);
  assert.equal(admin('resetPassword', { username: 'test' }).ok, true);
  assert.equal(admin('saveUser', { username: 'test', name: '改名了', groupRole: '成員', enabled: false, access: [] }).ok, true);
  assert.equal(userRow(app, 'test').enabled, false);
});

test('展示試算表被整份複製（試算表 ID 不同）：不算示範模式，也不能補建', () => {
  const { app, admin } = demoApp();
  app.__props.DEMO_HUB_ID = 'some-other-spreadsheet';
  assert.equal(app.isDemoMode_(), false);
  assert.equal(app.trialForLogin_(), null);
  assert.throws(() => app.setupDemoTrialUser(), /不是原本登記的公版展示試算表/);
  // 保護解除：管理者可以把這個帳號停用
  assert.equal(admin('saveUser', { username: 'test', name: '試用帳號', groupRole: '管理者', enabled: false }).ok, true);
});

test('固定密碼只出現在示範程式與 README', () => {
  const pw = loadApp().DEMO_TRIAL.password;
  const hits = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (['node_modules', '.git', 'shots', 'dist'].indexOf(e.name) < 0) walk(p); return; }
    if (!/\.(js|html|json|md|gs)$/.test(e.name) || e.name === 'preview.html') return;
    if (fs.readFileSync(p, 'utf8').includes(pw)) hits.push(path.relative(root, p).replace(/\\/g, '/'));
  });
  walk(root);
  assert.deepEqual(hits.sort(), ['README.md', 'src/55_Demo.js']);
  // 手動貼上版：只在 Code.gs（由 55_Demo.js 合併而來），登入頁 HTML 不含帳密
  assert.equal(fs.readFileSync(path.join(root, 'dist', 'Index.html'), 'utf8').includes(pw), false);
});
