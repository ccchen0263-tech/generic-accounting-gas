/**
 * 公版展示環境專用：試用帳號
 *
 * 只有「示範模式」才有試用帳號；客戶的正式環境不是示範模式，
 * 不會建立試用帳號，登入頁也不會顯示任何帳號密碼。
 *
 * 示範模式要同時符合兩件事：
 *  1. 指令碼屬性 DEMO_MODE＝是（由擁有者在公版的 Apps Script「專案設定 → 指令碼屬性」手動加上，預設沒有＝否）
 *  2. 指令碼屬性 DEMO_HUB_ID＝目前這份集團主檔的試算表 ID（執行 setupDemoTrialUser 時自動記下）
 * 第 2 點是保險：萬一有人把公版展示試算表整份複製給客戶，複本的試算表 ID 不同，就不算示範模式。
 *
 * 固定密碼只寫在這個檔案（與 README 的試用說明），其他地方一律不出現；
 * 存進試算表時照系統既有方式加鹽雜湊，正式的密碼規則不放寬。
 */
var DEMO_TRIAL = { username: 'test', password: 'test1234', name: '試用帳號', role: '管理者' };
var DEMO_MODE_PROP = 'DEMO_MODE';
var DEMO_HUB_PROP = 'DEMO_HUB_ID';

/** 指令碼屬性 DEMO_MODE 是否為「是」（只是開關，還要搭配 DEMO_HUB_ID 才算示範模式） */
function demoFlagOn_() {
  try { return str_(PropertiesService.getScriptProperties().getProperty(DEMO_MODE_PROP)) === '是'; }
  catch (e) { return false; }
}

/** 是否為公版展示環境；任何一步出錯都當作「不是」 */
function isDemoMode_() {
  try {
    if (!demoFlagOn_()) return false;
    var bound = str_(PropertiesService.getScriptProperties().getProperty(DEMO_HUB_PROP));
    return !!bound && bound === hubSs_().getId();
  } catch (e) {
    return false;
  }
}

/** 是不是受保護的試用帳號：只有示範模式才算；正式環境剛好叫 test 的帳號不受任何限制 */
function isTrialUser_(username) {
  return str_(username).toLowerCase() === DEMO_TRIAL.username && isDemoMode_();
}

/** 示範模式下，試用帳號不能被改名、停用、降權、改密碼、重設密碼 */
function guardTrialUser_(username, what) {
  if (isTrialUser_(username)) throw new Error('「' + DEMO_TRIAL.username + '」是公版展示用的試用帳號，不能' + what);
}

/**
 * 登入頁要不要顯示試用帳號：示範模式，而且試用帳號真的存在、啟用中、是集團管理者才顯示。
 * 回傳 { username, password } 或 null。
 */
function trialForLogin_() {
  try {
    if (!isDemoMode_()) return null;
    var u = findUser_(DEMO_TRIAL.username);
    if (!u || !u.enabled || u.role !== DEMO_TRIAL.role) return null;
    return { username: DEMO_TRIAL.username, password: DEMO_TRIAL.password };
  } catch (e) {
    return null;
  }
}

/** 建立或修復試用帳號（呼叫前要先確認是示範模式） */
function ensureTrialUser_() {
  return withLock_(function () {
    var u = findUser_(DEMO_TRIAL.username);
    var created = !u;
    if (created) {
      createUser_(DEMO_TRIAL.username, DEMO_TRIAL.name, DEMO_TRIAL.role);
      u = findUser_(DEMO_TRIAL.username);
    }
    setPassword_(u, DEMO_TRIAL.password);
    updateCells_(SHEETS.USERS, u._row, { '姓名': DEMO_TRIAL.name, '角色': DEMO_TRIAL.role, '啟用': '是' });
    // 集團管理者可進入所有公司，不需要逐家公司的權限列
    deleteRowNumbers_(SHEETS.ACCESS, loadAccess_().filter(function (a) { return a.username.toLowerCase() === DEMO_TRIAL.username; }).map(function (a) { return a._row; }));
    return created;
  });
}

/**
 * 公版展示環境：建立（或修復）試用帳號。只能從 Apps Script 編輯器執行。
 * 先決條件：指令碼屬性 DEMO_MODE＝是；沒有就拒絕，客戶的正式環境因此建不出試用帳號。
 */
function setupDemoTrialUser() {
  requireEditor_();
  CTX.company = null;
  if (!demoFlagOn_()) throw new Error('這不是公版展示環境，不能建立試用帳號。（只有公版展示環境才在指令碼屬性加上 ' + DEMO_MODE_PROP + '＝是；客戶的正式環境請不要加）');
  var props = PropertiesService.getScriptProperties();
  var hubId = hubSs_().getId();
  var bound = str_(props.getProperty(DEMO_HUB_PROP));
  if (bound && bound !== hubId) throw new Error('這份試算表不是原本登記的公版展示試算表（可能是複製出來的），不能建立試用帳號。');
  if (!loadUsers_().length) throw new Error('請先執行 setup 完成初始設定，再建立試用帳號');
  props.setProperty(DEMO_HUB_PROP, hubId);
  var created = ensureTrialUser_();
  log_('system', '建立試用帳號', DEMO_TRIAL.username + (created ? '' : '（已存在，重設為預設狀態）'));
  var msg = '試用帳號 ' + DEMO_TRIAL.username + ' 已' + (created ? '建立' : '重設為預設狀態') + '（集團管理者），登入頁會顯示帳號密碼與「一鍵填入」按鈕。';
  Logger.log(msg);
  notify_(msg);
}
