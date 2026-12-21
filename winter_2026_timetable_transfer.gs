// この転記処理は固定の2026冬期時間割のみを対象とする。
// 2026冬期講習・担当欄一括入力（このスプレッドシートのみ）
const WINTER_SHEETS = {'神領':'★神領冬時間割','大手町':'★大手町冬時間割'};
const WINTER_SLOTS = ['13:00','14:20','15:45','17:10','18:35','20:00'];
function onOpen(){
  SpreadsheetApp.getUi().createMenu('❄️ 冬休み講習').addItem('講師担当欄へ一括入力','winterTransfer').addItem('使い方','winterTransferHelp').addToUi();
}
function winterTransferHelp(){
  SpreadsheetApp.getUi().alert('管理者画面で「時間割へ一括入力データをコピー」を押し、このメニューの「講師担当欄へ一括入力」で貼り付けてください。既存担当欄は保持し、生徒がいない時間帯も出勤可能な講師を入力します。');
}
function winterDate_(s){
  const m=String(s||'').match(/^(\d{1,2})[\/／](\d{1,2})(?:\s|[（(]|$)/);
  if(!m)return '';
  const month=Number(m[1]),day=Number(m[2]);
  if((month===12&&day>=20&&day<=31)||(month===1&&day>=1&&day<=8))return (month===12?'2026':'2027')+'/'+('0'+month).slice(-2)+'/'+('0'+day).slice(-2);
  return '';
}
function winterNorm_(v){return String(v||'').normalize('NFKC').replace(/[\s　△○]/g,'');}
function winterInput_(s){
  const x=JSON.parse(s);
  if(x.version!=='STEP_WINTER_2026_V1'||!Array.isArray(x.entries)||x.entries.length>15000)throw new Error('冬休み2026の転記データではありません。');
  const map=new Map(), names=new Map();
  const roster=Array.isArray(x.roster)?x.roster:null;
  if(roster){
    if(!roster.length||roster.length>2000)throw new Error('講師一覧が不正です。');
    for(const t of roster){const code=String(t.code||''),name=String(t.name||'').trim();if(!/^\d{4,8}$/.test(code)||!name||name.length>80||/^[=+\-@]/.test(name)||names.has(code))throw new Error('講師一覧が不正です。');names.set(code,name);}
  }
  x.entries.forEach(r=>{
    const school=String(r.school||''),date=String(r.date||''),slot=Number(r.slot_index),code=String(r.teacher_code||''),name=String(r.teacher_name||'').trim(),value=String(r.value||'');
    if(!WINTER_SHEETS[school]||!/^202[67]\/\d{2}\/\d{2}$/.test(date)||!Number.isInteger(slot)||slot<0||slot>5||!/^\d{4,8}$/.test(code)||!name||name.length>80||/^[=+\-@]/.test(name)||!['○','△'].includes(value))return;
    const key=school+'|'+date+'|'+slot;
    if(!map.has(key))map.set(key,new Map());
    const old=map.get(key).get(code);
    if(!old||value==='○')map.get(key).set(code,{code,name,value});
    if(roster&&names.get(code)!==name)throw new Error('回答と講師一覧が一致しません。');
    names.set(code,name);
  });
  if(!map.size&&!roster)throw new Error('有効な出勤可能日がありません。');
  return {map,names,completeRoster:!!roster};
}
function winterRead_(ss, schools=Object.keys(WINTER_SHEETS)){
  const groups=[],warnings=[],sheets=new Map();
  for(const school of schools){
    const sh=ss.getSheetByName(WINTER_SHEETS[school]);
    if(!sh)throw new Error('対象シートがありません：'+WINTER_SHEETS[school]);
    const n=sh.getLastRow();
    if(n<2||n>2000)throw new Error('行数が想定範囲外です：'+school);
    const rg=sh.getRange(1,1,n,26), v=rg.getDisplayValues(), formulas=rg.getFormulas();
    const merges=rg.getMergedRanges();
    sheets.set(school,{sh,values:v,formulas,ranges:merges.map(m=>({
      row:m.getRow(),rows:m.getNumRows(),column:m.getColumn(),columns:m.getNumColumns()
    }))});
    const slots=[...Array(6)].map((_,i)=>({student:3+i*4,subject:4+i*4,teacher:5+i*4}));
    if(!slots.every((p,i)=>String(v[0][p.student-1]).replaceAll('：',':').startsWith(WINTER_SLOTS[i])&&v[0][p.teacher-1]==='担当'))throw new Error('時間割の列構成が変わりました：'+school);
    const dates=[];let date='';
    for(let r=2;r<=n;r++){
      const raw=String(v[r-1][0]||'');const next=winterDate_(raw);if(next||/^\d{1,2}[\/／]\d{1,2}/.test(raw))date=next;
      dates[r]=date;
    }
    const covered=new Set();
    for(let i=0;i<6;i++){
      const p=slots[i];
      const actual=(r)=>r>=2&&r<=n&&dates[r]&&String(v[r-1][p.student-1]).trim()&&String(v[r-1][p.subject-1]).trim()&&!/授業予定なし|全県模試|本日の授業数/.test(v[r-1][p.student-1]);
      for(const m of merges){
        if(m.getColumn()!==p.teacher||m.getNumRows()!==2||m.getNumColumns()!==1)continue;
        const row=m.getRow();
        if(row<2||!dates[row]||dates[row]!==dates[row+1])continue;
        covered.add(row+'|'+i);covered.add((row+1)+'|'+i);
        const existing=String(v[row-1][p.teacher-1]||'').trim();
        groups.push({school,date:dates[row],slot:i,row,col:p.teacher,existing,formula:formulas[row-1][p.teacher-1],sh,students:Number(!!actual(row))+Number(!!actual(row+1))});
      }
      for(let row=2;row<=n;row++)if(actual(row)&&!covered.has(row+'|'+i))warnings.push(school+' '+dates[row]+' '+WINTER_SLOTS[i]+' 行'+row);
    }
  }
  return {groups,warnings,sheets};
}
function winterPlan_(input,groups,allowConditional,school){
  const used=new Map(), counts=new Map(), out=[], shortages=[], kept=groups.filter(g=>g.existing||g.formula).length;
  const key=g=>g.date+'|'+g.slot;
  function reserve(g,code){if(!used.has(key(g)))used.set(key(g),new Set());used.get(key(g)).add(code);counts.set(code,(counts.get(code)||0)+1);}
  for(const g of groups.filter(g=>g.existing)){
    const n=winterNorm_(g.existing);
    for(const [code,name] of input.names){const surname=String(name).trim().split(/[\s　]+/)[0];if(n===winterNorm_(name)||n===winterNorm_(surname))reserve(g,code);}
  }
  const candidate=g=>[...(input.map.get(g.school+'|'+g.date+'|'+g.slot)||new Map()).values()].filter(t=>allowConditional||t.value==='○').filter(t=>!(used.get(key(g))||new Set()).has(t.code));
  const remaining=groups.filter(g=>(!school||g.school===school)&&!g.existing&&!g.formula).slice().sort((a,b)=>a.date.localeCompare(b.date)||a.slot-b.slot||Number(b.students>0)-Number(a.students>0)||candidate(a).length-candidate(b).length||a.school.localeCompare(b.school)||a.row-b.row);
  for(const g of remaining){
    const pool=candidate(g).sort((a,b)=>(a.value==='○'?0:1)-(b.value==='○'?0:1)||(counts.get(a.code)||0)-(counts.get(b.code)||0)||a.code.localeCompare(b.code));
    if(!pool.length){if(g.students>0)shortages.push(g);continue;}
    const t=pool[0];reserve(g,t.code);out.push({...g,code:t.code,name:(t.value==='△'?'△':'')+t.name,conditional:t.value==='△'});
  }
  return {out,shortages,kept,used,conditional:out.filter(g=>g.conditional).length};
}
function winterTransfer(){
  const ui=SpreadsheetApp.getUi(), ss=SpreadsheetApp.getActiveSpreadsheet();
  if(!ss||ss.getId()!=='1a20-wWWmTgzXDR7J0cO2VNZUWE9o171GcO-708mLjnA'){ui.alert('対象の冬休み時間割で実行してください。');return;}
  const p=ui.prompt('冬休み講師担当欄へ一括入力','管理者画面でコピーした転記用データを貼り付けてください。',ui.ButtonSet.OK_CANCEL);
  if(p.getSelectedButton()!==ui.Button.OK)return;
  try{
    const input=winterInput_(p.getResponseText());
    const useConditional=ui.alert('△の講師も候補にしますか？','「はい」は○を優先し不足時に△も仮入力。「いいえ」は○のみです。',ui.ButtonSet.YES_NO)===ui.Button.YES;
    const read=winterRead_(ss),plan=winterPlan_(input,read.groups,useConditional);
    if(!plan.out.length){ui.alert('転記対象の空欄がありません。既存担当：'+plan.kept+'／不足：'+plan.shortages.length);return;}
    const totals=(school?[school]:Object.keys(WINTER_SHEETS)).map(s=>s+'校：'+plan.out.filter(g=>g.school===s).length+'件').join('\n');
    const examples=plan.out.slice(0,12).map(g=>g.school+' '+g.date+' '+WINTER_SLOTS[g.slot]+' '+g.name).join('\n');
    if(ui.alert('仮担当の確認',totals+'\n既存担当を保持：'+plan.kept+'件\n未割当：'+plan.shortages.length+'件\n△：'+plan.conditional+'件\n結合未確認のため除外：'+read.warnings.length+'行\n\n入力例（最大12件）\n'+examples+'\n\n生徒のいない時間帯も担当欄に入力します。科目適性は別途確認してください。入力しますか？',ui.ButtonSet.YES_NO)!==ui.Button.YES)return;
    const lock=LockService.getScriptLock();lock.waitLock(20000);
    try{
      const fresh=winterRead_(ss),again=winterPlan_(input,fresh.groups,useConditional);
      const signature=q=>JSON.stringify(q.out.map(g=>[g.school,g.row,g.col,g.name]));
      if(signature(again)!==signature(plan))throw new Error('確認中に時間割が変更されました。もう一度実行してください。');
      const written=[];
      for(const g of again.out){
        const cell=g.sh.getRange(g.row,g.col);
        if(cell.getDisplayValue()||cell.getFormula())continue;
        cell.setValue(g.name);written.push(g);
      }
      SpreadsheetApp.flush();
      const verified=written.filter(g=>g.sh.getRange(g.row,g.col).getDisplayValue()===g.name).length;
      ui.alert('入力結果',verified+'件入力を確認しました。\n未割当：'+again.shortages.length+'件\n△は確認のうえ確定してください。',ui.ButtonSet.OK);
    }finally{lock.releaseLock();}
  }catch(e){ui.alert('一括入力できませんでした：'+e.message);}
}

const WINTER_DIRECT_ID = '1a20-wWWmTgzXDR7J0cO2VNZUWE9o171GcO-708mLjnA';
const WINTER_ADMIN_URL = 'https://stepkobetsu-hub.github.io/teacher_schedule/winter_admin.html';
function winterDirectHash_(s){
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,s,Utilities.Charset.UTF_8));
}
function winterDirectPlan_(input,groups,conditional,overwrite,school){
  const submitted=new Map();
  for(const [k,rows] of input.map){
    const school=k.split('|')[0];
    if(!submitted.has(school))submitted.set(school,new Set());
    for(const code of rows.keys())submitted.get(school).add(code);
  }
  const originals=new Map(),key=g=>g.school+'|'+g.row+'|'+g.col;
  const eligible=g=>{
    if((school&&g.school!==school)||!overwrite||g.formula||!g.existing)return false;
    const n=winterNorm_(g.existing),matches=[];
    for(const [code,name] of input.names){
      const surname=String(name).trim().split(/[\s　]+/)[0];
      if(n===winterNorm_(name)||n===winterNorm_(surname))matches.push(code);
    }
    return matches.length===1&&(input.completeRoster||(submitted.get(g.school)||new Set()).has(matches[0]));
  };
  const cleaned=groups.map(g=>{
    if(!eligible(g))return g;
    originals.set(key(g),g);return {...g,existing:''};
  });
  const p=winterPlan_(input,cleaned,conditional,school);
  const assigned=new Map(p.out.map(g=>[key(g),g]));
  const changes=[];
  for(const g of p.out){
    const old=originals.get(key(g))?.existing||'';
    if(old!==g.name)changes.push({...g,oldValue:old});
  }
  for(const [k,g] of originals)if(!assigned.has(k))changes.push({...g,oldValue:g.existing,name:'',conditional:false});
  return {...p,changes,updated:changes.filter(g=>g.oldValue&&g.name).length,cleared:changes.filter(g=>g.oldValue&&!g.name).length,kept:groups.filter(g=>g.existing||g.formula).length-changes.filter(g=>g.oldValue).length};
}
function winterTeacherOverflowPlan_(input, read, plan, conditional, school) {
  const overflow = new Map(), conflicts = [];
  for (const [key, teachers] of input.map) {
    const [campus,date,slotText] = key.split('|'), slot = Number(slotText);
    if (school && campus !== school) continue;
    const existing = read.groups.filter(g=>g.school===campus && g.date===date && g.slot===slot &&
      g.existing && !plan.changes.some(c=>c.school===campus && c.row===g.row && c.col===g.col));
    const assigned = plan.out.filter(g=>g.school===campus && g.date===date && g.slot===slot);
    const used = plan.used.get(date+'|'+slot) || new Set();
    for (const t of teachers.values()) {
      if (!conditional && t.value!=='○') continue;
      const match = existing.some(g=>[t.name,t.name.trim().split(/[\s　]+/)[0]].some(n=>winterNorm_(n)===winterNorm_(g.existing)));
      if (match || assigned.some(g=>g.code===t.code)) continue;
      if (used.has(t.code)) {
        conflicts.push(campus+' '+date+' '+WINTER_SLOTS[slot]+' '+t.name);
        continue;
      }
      const dayKey = campus+'|'+date.replaceAll('/','-');
      if (!overflow.has(dayKey)) overflow.set(dayKey,new Map());
      const slots = overflow.get(dayKey);
      if (!slots.has(slot)) slots.set(slot,[]);
      slots.get(slot).push({...t,name:(t.value==='△'?'△':'')+t.name});
      used.add(t.code);
      plan.used.set(date+'|'+slot,used);
    }
  }
  const expansions=[], extra=[], formulaCells=[];
  for (const [campus,data] of read.sheets) {
    const dates=new Map([...overflow].filter(([key])=>key.startsWith(campus+'|'))
      .map(([key,slots])=>[key.split('|')[1],[...slots.keys()]]));
    if (!dates.size) continue;
    const {sh,values,formulas,ranges}=data,sheetId=sh.getSheetId();
    const layouts=winterExpansionLayouts_(campus,sheetId,values,formulas,ranges,read.groups,[],WINTER_SLOTS,[],sh.getMaxRows(),dates);
    for (const [date] of dates) {
      const layout=layouts.find(x=>x.date===date);
      if (!layout) throw new Error(campus+'校 '+date+' の担当欄を増やせる位置が見つかりません。');
      const key=campus+'|'+date, slots=overflow.get(key);
      expansions.push({...layout,key,extendTotals:true,rowCount:2*Math.max(...[...slots.values()].map(rows=>rows.length))});
      for (const [slot,teachers] of slots) teachers.forEach((t,i)=>extra.push({
        school:campus,date:date.replaceAll('-','/'),slot,row:i*2,col:5+slot*4,sheetId,insertKey:key,name:t.name,oldValue:''
      }));
    }
    formulas.forEach((row,i)=>row.slice(0,2).forEach((formula,j)=>{
      if (formula) formulaCells.push({sheetId,row:i+1,column:j+1,formula});
    }));
  }
  return {...plan,changes:[...plan.changes,...extra],expansions,formulaCells,conflicts,
    conditional:plan.conditional+extra.filter(g=>g.name.startsWith('△')).length};
}

function winterDirectReadPlan_(ss, raw, conditional, overwrite, school) {
  const input=winterInput_(raw), read=winterRead_(ss);
  const plan=winterDirectPlan_(input,read.groups,conditional,overwrite,school);
  return {read,plan:winterTeacherOverflowPlan_(input,read,plan,conditional,school)};
}

function winterDirectSignature_(p){return winterDirectHash_(JSON.stringify([p.changes.map(g=>[g.school,g.date,g.slot,g.row,g.col,g.oldValue,g.name,g.insertKey]),p.expansions,p.formulaCells,p.conflicts]));}
function winterScheduleNav_(school,returnLabel='管理者画面へ戻る'){
  const gids={'神領':'2026112901','大手町':'2026112902'};
  const schools=Object.hasOwn(gids,school)?[school]:(school==='both'||!school?Object.keys(gids):[]);
  const base='https://docs.google.com/spreadsheets/d/'+WINTER_DIRECT_ID+'/edit?gid=';
  const style='box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 18px;border-radius:8px;color:#fff;font:700 1rem system-ui;text-decoration:none;text-align:center;';
  const sheetLinks=schools.map(s=>'<a target="_blank" rel="noopener noreferrer" href="'+base+gids[s]+'#gid='+gids[s]+'" style="'+style+'background:#17634a">★'+s+'冬時間割を開く</a>').join('');
  return '<nav aria-label="時間割と管理者画面" style="display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:24px">'+sheetLinks+'<a href="'+WINTER_ADMIN_URL+'" style="'+style+'background:#1555bc">'+returnLabel+'</a></nav>';
}
function winterDirectPage_(title,message,js,returnLabel="管理者画面へ戻る",school=""){
  const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  return HtmlService.createHtmlOutput('<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_top"><style>body{font:16px system-ui,sans-serif;background:#eef4ff;color:#17324d;margin:0;padding:24px}main{max-width:720px;margin:auto;background:white;border-radius:16px;padding:24px;box-shadow:0 8px 25px #17324d20}h1{font-size:24px}pre{white-space:pre-wrap;font:inherit;line-height:1.7}button,a{display:inline-block;padding:12px 18px;border-radius:8px;font:inherit;font-weight:700}#apply{box-sizing:border-box;width:100%;min-height:60px;border:0;background:#1555bc;color:white;cursor:pointer;font-size:1.2rem}#apply:disabled{opacity:.55;cursor:default}button#apply.done:disabled{opacity:1;background:#166534;color:#fff}button#apply.failed:disabled{opacity:1;background:#b91c1c;color:#fff}#result.done{font-weight:800;color:#166534}#result.failed{font-weight:800;color:#b91c1c}a{color:#1555bc}#result{white-space:pre-wrap}</style></head><body><main><h1>'+esc(title)+'</h1><pre>'+esc(message)+'</pre>'+(js?'<button id="apply" type="button">担当欄へ反映する</button><p id="result" role="status"></p>':'')+winterScheduleNav_(school,esc(returnLabel))+'</main>'+(js?'<script>'+js+'</script>':'')+'</body></html>').setTitle(title);
}
function doGet(){return ContentService.createTextOutput('冬休み時間割は管理者画面から操作してください。');}
function doPost(e){
  const token=e?.parameter?.stepToken;
  let staff;
  try{staff=winterStudentAuth_(token);}
  catch(e){return ContentService.createTextOutput('STEP管理者としてログインし、管理画面から開き直してください。');}
  try{
    const {studentAction,school:requestedSchool,direct}=e.parameter;
    if(studentAction==='organize')return winterOrganizePreview_(requestedSchool,staff,token);
    if(studentAction==='update'&&direct==='1')return winterStudentQuickApply_(requestedSchool);
    if(studentAction&&studentAction!=='teacher')return winterStudentPreview_(e.parameter);
    const school=studentAction==='teacher'?requestedSchool:'';
    if(studentAction==='teacher'&&!Object.hasOwn(WINTER_SHEETS,school))throw new Error('講師を反映する校舎を選択してください。');
    const raw=String(e&&e.parameter&&e.parameter.payload||'');
    if(!raw||raw.length>1000000)throw new Error('転記データがありません、または大きすぎます。');
    const yes=e.parameter.conditional==='1',overwrite=e.parameter.overwrite==='1';
    const ss=SpreadsheetApp.openById(WINTER_DIRECT_ID);
    const {read,plan}=winterDirectReadPlan_(ss,raw,yes,overwrite,school);
    const conflicts=plan.conflicts.length?'\n同時刻に別校舎で割当済み：\n'+plan.conflicts.join('\n'):'';
    if(!plan.changes.length)return winterDirectPage_('更新なし','最新の回答と時間割に変更はありません。既存担当：'+plan.kept+'件／未割当：'+plan.shortages.length+'件'+conflicts,'',undefined,school);
    const nonce=Utilities.getUuid(),sig=winterDirectSignature_(plan);
    CacheService.getUserCache().put('winterDirect:'+nonce,JSON.stringify({hash:winterDirectHash_(raw),conditional:yes,overwrite,signature:sig,staff,token,school}),600);
    const totals=(school?[school]:Object.keys(WINTER_SHEETS)).map(s=>s+'校：'+plan.changes.filter(g=>g.school===s).length+'件').join('\n');
    const examples=plan.changes.slice(0,20).map(g=>g.school+' '+g.date+' '+WINTER_SLOTS[g.slot]+' '+(g.oldValue?g.oldValue+' → ':'')+(g.name||'（空欄）')).join('\n');
    const message=totals+'\n追加する時間割行：'+plan.expansions.reduce((n,x)=>n+x.rowCount+(x.addSummary?1:0),0)+'行'+conflicts+'\n既存担当の書き換え：'+plan.updated+'件\n回答変更による旧担当解除：'+plan.cleared+'件\n既存担当を保持：'+plan.kept+'件\n未割当の授業枠：'+plan.shortages.length+'件\n△：'+plan.conditional+'件\n結合未確認のため除外：'+read.warnings.length+'行\n\n入力例（最大20件）\n'+examples+'\n\n生徒がいない時間帯も入力対象です。科目適性は別途確認してください。';
    const safe=v=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
    const js='const payload='+safe(raw)+',conditional='+JSON.stringify(yes)+',overwrite='+JSON.stringify(overwrite)+',nonce='+safe(nonce)+';const b=document.getElementById("apply"),r=document.getElementById("result");b.onclick=()=>{if(b.disabled)return;b.disabled=true;b.textContent="反映中…";r.textContent="講師担当欄を反映しています。";google.script.run.withSuccessHandler(v=>{r.textContent=v;b.textContent="✓ 処理完了";b.classList.add("done");r.classList.add("done");}).withFailureHandler(e=>{r.textContent="反映できませんでした。"+e.message;b.textContent="管理者画面から再実行してください";b.classList.add("failed");r.classList.add("failed");}).winterDirectApply(payload,conditional,overwrite,nonce);};';
    return winterDirectPage_('冬休み時間割への一括入力確認',message,js,undefined,school);
  }catch(error){
    const params=e?.parameter||{};
    const quick=params.studentAction==='update'&&params.direct==='1';
    return winterDirectPage_(quick?'変更を反映できません':'一括入力できません',String(error?.message||error),'',
      quick?'閉じて管理画面へ':'管理者画面へ戻る',params.school);
  }
}
function winterDirectApply(raw,conditional,overwrite,nonce){
  if(typeof raw!=='string'||raw.length>1000000||typeof conditional!=='boolean'||typeof overwrite!=='boolean'||!/^[-a-f0-9]{36}$/.test(nonce))throw new Error('不正な転記依頼です。');
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try{
    const cache=CacheService.getUserCache(),key='winterDirect:'+nonce,record=cache.get(key);
    if(!record)throw new Error('確認期限が切れました。管理者画面から再実行してください。');
    const proof=JSON.parse(record);
    if(winterStudentAuth_(proof.token)!==proof.staff)throw new Error('STEP管理者権限を確認できませんでした。');
    if(proof.hash!==winterDirectHash_(raw)||proof.conditional!==conditional||proof.overwrite!==overwrite)throw new Error('確認したデータと一致しません。');
    const ss=SpreadsheetApp.openById(WINTER_DIRECT_ID);
    const {plan:again}=winterDirectReadPlan_(ss,raw,conditional,overwrite,proof.school);
    if(winterDirectSignature_(again)!==proof.signature)throw new Error('確認中に時間割が変更されました。もう一度実行してください。');
    const schools=[...new Set(again.changes.map(g=>g.school))];
    const teacherWrites=again.changes.map(g=>({
      sheetId:g.sheetId ?? g.sh.getSheetId(),row:g.row,column:g.col,insertKey:g.insertKey,value:g.name
    }));
    writeWinterScheduleBatch_({ss,schools,expansions:again.expansions,edits:[],teacherClears:[],teacherWrites,
      formulaCells:again.formulaCells},nonce,'講師時間割バックアップ');
    cache.remove(key);
    return again.changes.length+'件を反映しました。\n追加した時間割行：'+
      again.expansions.reduce((n,x)=>n+x.rowCount+(x.addSummary?1:0),0)+'行\n未割当：'+again.shortages.length+'件。'+
      (again.conflicts.length?'\n同時刻に別校舎で割当済み：\n'+again.conflicts.join('\n'):'');
  }finally{lock.releaseLock();}
}

// 初回のみ実行し、固定の時間割へのアクセス権限を確認する（書き込みなし）。
function winterDirectAuthorize(){const ss=SpreadsheetApp.openById(WINTER_DIRECT_ID);if(!Object.values(WINTER_SHEETS).every(n=>ss.getSheetByName(n)))throw new Error('対象シートが見つかりません。');console.log('冬休み時間割へのアクセス確認成功：'+ss.getName());}

