import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const edge = fs.readFileSync(new URL('../supabase/functions/admin-login/index.ts', import.meta.url), 'utf8');
const migration = fs.readFileSync(new URL('../supabase/migrations/202608130002_admin_step_session_auth.sql', import.meta.url), 'utf8');
const teacher = fs.readFileSync(new URL('../teacher_app.html', import.meta.url), 'utf8');

test('管理者画面はMagic Link UIとメール送信処理を持たない', () => {
  assert.doesNotMatch(admin, /adminEmail|sendLoginLink|sendAdminLoginLink|\/auth\/v1\/otp|consumeAdminAuthHash/);
  assert.match(admin, /STEPスタッフログインが必要です。/);
  assert.match(admin, /STEP資産管理へ戻る/);
});

test('起動時は認証画面も管理画面も隠し、STEP共通トークンをEdgeへ送る', () => {
  assert.match(admin, /id="authGate" class="authGate hidden"/);
  assert.match(admin, /id="adminApp" class="wrap hidden"/);
  assert.match(admin, /STEP_STAFF_AUTH_KEY = 'stepStaffAppAuth'/);
  assert.match(admin, /systemPortalSessionToken/);
  assert.match(admin, /\/functions\/v1\/admin-login/);
  assert.doesNotMatch(admin, /stepStaffAppPassword/);
});

test('Edge Functionは正式verifySystemPortalだけでスタッフセッションを検証する', () => {
  assert.match(edge, /action: "verifySystemPortal"/);
  assert.match(edge, /systemPortalSessionToken: sessionToken/);
  assert.match(edge, /ADMIN_PERMISSION_LEVELS = new Set\(\["2", "3", "4"\]\)/);
  assert.doesNotMatch(edge, /staffLogin|password/);
});

test('管理者権限は改変不能なapp_metadataへ設定される', () => {
  assert.match(edge, /schedule_admin: true/);
  assert.match(edge, /schedule_staff_code: code/);
  assert.match(migration, /app_metadata' ->> 'schedule_admin'/);
  assert.match(migration, /stepkobetsu@gmail\.com/);
  assert.match(migration, /stepkobetsustaff@gmail\.com/);
});

test('講師番号＋誕生日4桁ログインは維持される', () => {
  assert.match(teacher, /id="code"/);
  assert.match(teacher, /id="password"/);
  assert.match(teacher, /\/functions\/v1\/teacher-login/);
  assert.doesNotMatch(teacher, /ログインリンクを送信/);
});

test('only the selected winter timetable button dims, and a second request is prevented', () => {
  const html = fs.readFileSync(new URL('../winter_admin.html', import.meta.url), 'utf8');
  const script = html.slice(html.indexOf('let activeStudentTimetableAction'),html.lastIndexOf('</script>'));
  const actions = [];
  const makeButton = (action,school) => ({disabled:false,dataset:{action,school},addEventListener(name,handler){ this[name]=()=>handler({currentTarget:this}); }});
  const create = makeButton('create','神領');
  const update = makeButton('update','大手町');
  const teacherButton = makeButton('teacher','神領');
  const status = {classList:{remove(){},add(){}},hidden:true};
  const elements = {
    studentTimetableCreate:create, studentTimetableUpdate:update, studentTimetableTeacher:teacherButton,
    includeConditionalTop:{},overwriteTeachersTop:{},
    studentTimetableStatus:status, studentTimetableSchool:{value:'both'},
    adminApp:{classList:{contains:()=>false}}
  };
  let pageshow;
  vm.runInNewContext(script,{
    $:id=>elements[id],teacherTransferBusy:false,bulkWriteSchedule:()=>{},winterAdminSignedOut:()=>false,canLeaveAdminEdits:()=>true,
    getStepStaffAuth:()=>({systemPortalSessionToken:'test'}),
    WINTER_TIMETABLE_TRANSFER_URL:'https://example.test/',
    window:{addEventListener(name,handler){ pageshow=handler; }},
    document:{
      querySelectorAll:()=>[create,update,teacherButton],
      body:{append(){}},
      createElement(tag){
        if(tag!=='form')return {};
        const fields = [];
        return {append(field){fields.push(field);},remove(){},submit(){
          actions.push(Object.fromEntries(fields.map(field=>[field.name,field.value])));
        }};
      }
    }
  });
  create.click();
  assert.deepEqual([create.disabled,update.disabled],[true,false]);
  assert.match(status.textContent,/新規作成/);
  update.click();
  assert.deepEqual(actions,[{studentAction:'create',school:'神領',stepToken:'test',direct:'0'}]);
  pageshow();
  update.click();
  assert.deepEqual([create.disabled,update.disabled],[false,true]);
  assert.match(status.textContent,/変更を反映中/);
  create.click();
  assert.deepEqual(actions[1],{studentAction:'update',school:'大手町',stepToken:'test',direct:'1'});
  assert.equal(actions.length,2);
  pageshow();
  assert.deepEqual([create.disabled,update.disabled],[false,false]);
});

test('winter teacher apply button fills the form width and shows its running state', () => {
  const source = fs.readFileSync(new URL('../winter_2026_timetable_transfer.gs', import.meta.url), 'utf8');
  const button = {disabled:false};
  const result = {};
  let sends = 0;
  const runner = {
    withSuccessHandler(){return this;},withFailureHandler(){return this;},
    winterDirectApply(){sends++;}
  };
  const context = vm.createContext({
    HtmlService:{createHtmlOutput:html=>({setTitle:()=>html})},
    SpreadsheetApp:{openById:()=>({})},
    Utilities:{getUuid:()=> 'nonce'},
    CacheService:{getUserCache:()=>({put(){}})},
    document:{getElementById:id=>id==='apply'?button:result},
    google:{script:{run:runner}}
  });
  vm.runInContext(source,context);
  Object.assign(context,{
    winterInput_:()=>({}),winterRead_:()=>({groups:[],warnings:[]}),
    winterDirectPlan_:()=>({changes:[{school:'神領',date:'2026/12/20',slot:0, name:'テスト'}],shortages:[]}),
    winterDirectSignature_:()=> 'signature',winterDirectHash_:()=> 'hash',winterStudentAuth_:()=> 'staff'
  });
  const html = context.doPost({parameter:{payload:'test',stepToken:'private-token-for-testing'}});
  assert.doesNotMatch(html,/private-token-for-testing/);
  assert.match(html,/#apply\{[^}]*width:100%;min-height:60px/);
  assert.match(html,/#apply:disabled\{opacity:\.55/);
  vm.runInContext(html.match(/<script>([\s\S]*)<\/script>/)[1],context);
  button.onclick();
  assert.equal(button.disabled,true);
  assert.equal(button.textContent,'反映中…');
  assert.equal(result.textContent,'講師担当欄を反映しています。');
  button.onclick();
  assert.equal(sends,1);
});

test('top teacher button opens the existing transfer preview with its own options', async () => {
  const html = fs.readFileSync(new URL('../winter_admin.html', import.meta.url), 'utf8');
  const script = html.slice(html.indexOf('let teacherTransferBusy'),html.indexOf('function setImportBusy'));
  const buttonStates = [];
  const submissions = [];
  const elements = {
    studentTimetableStatus:{classList:{toggle(){}},hidden:true},
    includeConditionalTop:{checked:true},overwriteTeachersTop:{checked:false}
  };
  const context = vm.createContext({
    $:id=>elements[id],tab:'slots',activeStudentTimetableAction:null,
    canLeaveAdminEdits:()=>true,setStudentTimetableBusy:action=>buttonStates.push(action),
    getStepStaffAuth:()=>({systemPortalSessionToken:'test-token'}),
    WINTER_TIMETABLE_TRANSFER_URL:'https://example.test/',
    rest:async query=>query.startsWith('teachers?')?[{code:'1001',name:'テスト講師'}]:[
      {teacher_code:'1001',date:'2026/12/22',slot_index:0,value:'○',school:'神領'},
      {teacher_code:'1001',date:'2026/12/22',slot_index:1,value:'△',school:'大手町'}
    ],
    document:{body:{append(){}},createElement(tag){
      if(tag!=='form')return {};
      const fields = {};
      return {append(field){fields[field.name]=field.value;},remove(){},submit(){submissions.push(fields);}};
    }}
  });
  vm.runInContext(script,context);
  const event = {currentTarget:{dataset:{action:'teacher',school:'大手町'}}};
  await context.bulkWriteSchedule(event);
  await context.bulkWriteSchedule(event);
  assert.deepEqual(buttonStates,[event.currentTarget]);
  assert.equal(submissions.length,1);
  assert.equal(submissions[0].conditional,'1');
  assert.equal(submissions[0].overwrite,'0');
  assert.equal(submissions[0].studentAction,'teacher');
  assert.equal(submissions[0].school,'大手町');
  assert.equal(submissions[0].stepToken,'test-token');
  assert.deepEqual(JSON.parse(submissions[0].payload).entries.map(row=>row.school),['神領','大手町']);
});

test('winter logout opens the login form and prevents automatic common-session sign in', async () => {
  const html = fs.readFileSync(new URL('../winter_admin.html', import.meta.url), 'utf8');
  const range = (start,end) => html.slice(html.indexOf(start),html.indexOf(end));
  const stored = new Map([['stepStaffAppAuth','shared-session']]);
  const code = {value:'old-id'}, password = {value:'old-password'};
  let gates = 0;
  let revoked = 0;
  const context = vm.createContext({
    WINTER_ADMIN_SIGNED_OUT_KEY:'winter-signout',
    localStorage:{getItem:key=>stored.get(key)},
    setLocalStorageSafely:(key,value)=>stored.set(key,value),
    migrateLegacyBackup:async()=>{},
    showStepLoginRequired:()=>{gates++;},
    getStepStaffAuth:()=>{throw new Error('shared sign-in should be skipped');},
    canLeaveAdminEdits:()=>true,confirm:()=>true,
    adminSession:{access_token:'session-token'},SUPABASE_URL:'https://example.test',
    SUPABASE_KEY:'test',fetch:async()=>{revoked++;},
    $:id=>id==='adminLoginCode'?code:password,
    window:{addEventListener(){}}
  });
  vm.runInContext(range('function winterAdminSignedOut','async function getAdminToken')+
    range('async function startAdmin','let msgTimers'),context);
  await context.logoutAdmin();
  assert.equal(stored.get('winter-signout'),'1');
  assert.equal(stored.get('stepStaffAppAuth'),'shared-session');
  assert.equal(revoked,1);
  assert.equal(code.value,'');
  assert.equal(password.value,'');
  await context.startAdmin();
  assert.equal(gates,2);
});

test('unauthenticated winter transfer requests cannot read the spreadsheet', () => {
  const source = fs.readFileSync(new URL('../winter_2026_timetable_transfer.gs', import.meta.url), 'utf8');
  const context = vm.createContext({
    ContentService:{createTextOutput:message=>message},
    SpreadsheetApp:{openById:()=>{throw new Error('spreadsheet should not open');}},
    winterStudentAuth_:()=>{throw new Error('invalid session');}
  });
  vm.runInContext(source,context);
  for (const parameter of [{payload:'test'},{studentAction:'update'}]) {
    assert.match(context.doPost({parameter}),/STEP管理者としてログイン/);
  }
});

test('one-school teacher apply preserves other school assignments and excludes their time conflicts', () => {
  const source = fs.readFileSync(new URL('../winter_2026_timetable_transfer.gs', import.meta.url), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(source,context);
  const a={code:'1001',name:'講師A',value:'○'}, b={code:'1002',name:'講師B',value:'○'};
  const date='2026/12/22';
  const input={
    names:new Map([[a.code,a.name],[b.code,b.name]]),completeRoster:true,
    map:new Map([['神領|'+date+'|0',new Map([[a.code,a],[b.code,b]])]])
  };
  const groups=[
    {school:'神領',date,slot:0,row:4,col:5,existing:'',students:1},
    {school:'大手町',date,slot:0,row:4,col:5,existing:a.name,students:1}
  ];
  const plan = context.winterDirectPlan_(input,groups,false,true,'神領');
  assert.deepEqual(Array.from(plan.changes,change=>[change.school,change.name]),[['神領',b.name]]);
});
