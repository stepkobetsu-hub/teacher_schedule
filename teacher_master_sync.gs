/**
 * 講師マスター → 出勤登録の共通 teachers テーブル。
 * 既存の認証GASとは別の、所有者限定Apps Scriptプロジェクトで運用する。
 * Script Properties: SCHEDULE_SUPABASE_SERVICE_ROLE_KEY (秘密、GitHubに置かない)
 * 初回は previewScheduleTeacherSync() → syncScheduleTeachers() →
 * installScheduleTeacherSync() の順で実行。Webアプリとして公開しない。
 */
const SCHEDULE_SYNC_MASTER = '1L5aFDXAmfUDkBg8d7X3WqJgMhdMq5tM5sfUZ2G-M58E';
const SCHEDULE_SYNC_URL = 'https://jbiolkvegexkqjcwtyye.supabase.co/rest/v1/teachers';
function scheduleSyncRequest_(method, query, body) {
  const key = PropertiesService.getScriptProperties().getProperty('SCHEDULE_SUPABASE_SERVICE_ROLE_KEY');
  if (!key) throw new Error('同期用の秘密鍵が未設定です');
  const options = {method: method, headers:{apikey:key, Authorization:'Bearer '+key, Prefer:'resolution=merge-duplicates,return=representation'}, muteHttpExceptions:true};
  if (body !== undefined) {options.contentType='application/json'; options.payload=JSON.stringify(body);}
  const response=UrlFetchApp.fetch(SCHEDULE_SYNC_URL+query,options);
  if (response.getResponseCode()<200 || response.getResponseCode()>=300) throw new Error('同期API HTTP '+response.getResponseCode());
  return JSON.parse(response.getContentText());
}
function scheduleSyncPlan_(master, existing) {
  const normalize = s => String(s).normalize('NFKC').replace(/\s/g,'');
  const byCode = new Map(existing.map(r=>[r.code,r]));
  const changes=[], conflicts=[], missing=[];
  for (const row of master) {
    const old=byCode.get(row.code);
    if (old && normalize(old.name)!==normalize(row.name)) {
      conflicts.push(row.code);
      if (old.active) changes.push({code:old.code,name:old.name,school:old.school,email:old.email,active:false});
      continue;
    }
    if (!old && !row.active) continue;
    if (!old || ['name','school','active','email'].some(k=>old[k]!==row[k])) changes.push(row);
  }
  const codes=new Set(master.map(r=>r.code));
  for (const row of existing) if (!codes.has(row.code)) missing.push(row.code);
  return {changes,conflicts,missing};
}
function scheduleSyncRun_(dryRun) {
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('同期実行中');
  try {
    const sheet=SpreadsheetApp.openById(SCHEDULE_SYNC_MASTER).getSheetByName('講師マスター');
    if (!sheet || sheet.getLastRow()<5) throw new Error('講師マスター取得失敗');
    const head=sheet.getRange(4,1,1,16).getDisplayValues()[0];
    if (head[0]!=='コード'||head[1]!=='氏名'||head[3]!=='在籍'||head[15]!=='メールアドレス') throw new Error('列構成変更');
    const n=sheet.getLastRow()-4;
    const a=sheet.getRange(5,1,n,4).getDisplayValues();
    const p=sheet.getRange(5,16,n,1).getDisplayValues(), r=sheet.getRange(5,18,n,1).getDisplayValues();
    const schools={'神領':'神領','大手':'大手町','大手町':'大手町','神領・大手':'神領・大手町','神領・大手町':'神領・大手町'};
    const master=[], seen=new Set();
    a.forEach((v,i)=>{
      const code=v[0].trim(), name=v[1].trim(), status=v[3].trim(), school=schools[r[i][0].trim()];
      if (!code && !name) return;
      if (!/^\d{4,8}$/.test(code)||!name||!school||!['','1'].includes(status)||seen.has(code)) throw new Error('講師マスター要確認: 行 '+(i+5));
      const email=p[i][0].trim() || null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('講師マスターのメールアドレス要確認: 行 '+(i+5));
      seen.add(code); master.push({code,name,school,email,active:status==='1'});
    });
    const active=master.filter(x=>x.active).length;
    if(master.length<90||active<25) throw new Error('講師数の異常な減少');
    const existing=scheduleSyncRequest_('get','?select=code,name,school,active,email&order=code&limit=1000');
    if(!Array.isArray(existing)||existing.length<70||existing.length>=1000) throw new Error('DB取得件数異常');
    const plan=scheduleSyncPlan_(master,existing);
    if(!dryRun && plan.changes.length) {
      const saved=scheduleSyncRequest_('post','?on_conflict=code',plan.changes);
      if(saved.length!==plan.changes.length) throw new Error('更新件数不一致');
      const verified=scheduleSyncRequest_('get','?select=code,name,school,active,email&order=code&limit=1000');
      if(plan.changes.some(x=>!verified.some(y=>['code','name','school','active','email'].every(k=>x[k]===y[k])))) throw new Error('更新後照合失敗');
    }
    const summary={dryRun,master:master.length,active,changes:plan.changes.length,conflicts:plan.conflicts,missing:plan.missing};
    console.log(JSON.stringify(summary));
    return summary;
  } finally {lock.releaseLock();}
}
function previewScheduleTeacherSync(){return scheduleSyncRun_(true);}
function syncScheduleTeachers(){return scheduleSyncRun_(false);}
function installScheduleTeacherSync(){
  previewScheduleTeacherSync();
  const triggers=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncScheduleTeachers');
  if(!triggers.length) ScriptApp.newTrigger('syncScheduleTeachers').timeBased().everyMinutes(5).create();
  else triggers.slice(1).forEach(t=>ScriptApp.deleteTrigger(t));
}
