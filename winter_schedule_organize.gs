// ④ 冬期時間割整理。元の時間帯、日付、行、結合、集計式を変更しない。
const WINTER_ORGANIZE_TAG='STEP_WINTER_ORGANIZE_V1';
const WINTER_ORGANIZE_COLORS={
  '英語':{red:.8667,green:.9373,blue:.8471},
  '数学':{red:1,green:.9373,blue:.7765},
  '算数':{red:.87,green:.93,blue:1},
  '国語':{red:.9569,green:.8588,blue:.8863},
  '理科':{red:.88,green:.96,blue:.92},
  '社会':{red:.92,green:.88,blue:.97},
  'その他':{red:1,green:1,blue:1}
};
function winterOrganizeSubject_(value){
  const s=String(value??'').normalize('NFKC').trim().replace(/^通常/,'').replace(/\s*\d{1,2}\/\d{1,2}$/,'');
  return Object.prototype.hasOwnProperty.call(WINTER_ORGANIZE_COLORS,s)&&s!=='その他'?s:'その他';
}
function winterOrganizeGrade_(label){
  const s=String(label??'').normalize('NFKC');
  const m=s.match(/\((小(?:学)?|中(?:学)?|高(?:校)?)\s*([1-6])(?:年(?:生)?)?\s*\)\s*$/);
  if(!m)return 99;
  const n=Number(m[2]);
  return m[1][0]==='小'?n:m[1][0]==='中'&&n<=3?6+n:m[1][0]==='高'&&n<=3?9+n:99;
}
function winterOrganizeSort_(lessons){
  return lessons.slice().sort((a,b)=>
    Number(winterOrganizeSubject_(a.subject)==='その他')-Number(winterOrganizeSubject_(b.subject)==='その他')||
    winterOrganizeGrade_(a.name)-winterOrganizeGrade_(b.name)||a.row-b.row);
}
function winterOrganizeReadPlan_(ss,school){
  if(!Object.prototype.hasOwnProperty.call(WINTER_SHEETS,school))throw new Error('対象校舎を選択してください。');
  const sh=ss.getSheetByName(WINTER_SHEETS[school]);
  if(!sh)throw new Error('対象時間割がありません。');
  const n=sh.getLastRow(),id=sh.getSheetId();
  if(n<2||n>2000)throw new Error('時間割の行数を確認してください。');
  const grid=sh.getRange(1,1,n,26),v=grid.getDisplayValues(),values=grid.getValues(),formulas=grid.getFormulas(),notes=grid.getNotes();
  if(!WINTER_SLOTS.every((s,k)=>String(v[0][2+4*k]).normalize('NFKC').startsWith(s)&&v[0][4+4*k]==='担当'))throw new Error('時間割の列構成が変わりました。');
  const merges=grid.getMergedRanges().map(m=>({r:m.getRow()-1,c:m.getColumn()-1,n:m.getNumRows(),w:m.getNumColumns()}));
  // 左のA・B列の集計欄と、右の授業欄は独立している。
  // 集計見出し・集計式の行にも授業があるため、次の日付の直前までを同じ日として扱う。
  const markers=[];
  for(let i=1;i<n;i++){
    const match=String(v[i][0]||'').normalize('NFKC').match(/^(\d{1,2})\/(\d{1,2})(?:\s|\(|$)/);
    if(!match)continue;
    markers.push({start:i,month:Number(match[1]),day:Number(match[2])});
  }
  const days=markers.map((m,i)=>({...m,end:markers[i+1]?.start??n}))
    .filter(m=>(m.month===12&&m.day>=15&&m.day<=31)||(m.month===1&&m.day>=1&&m.day<=8));
  if(!days.length)throw new Error('冬期の日付を確認できません。');
  const edits=[],colorRanges=Array.from({length:6},()=>[]),stats={slots:0,students:0,teachers:0,studentMoves:0,teacherMoves:0,protected:0};
  const occupied=(r,c)=>!!(v[r][c]||formulas[r][c]||notes[r][c]);
  const intersects=(m,r,c,w)=>m.r<=r&&r<m.r+m.n&&m.c<c+w&&m.c+m.w>c;
  const canMoveValue=(r,c)=>!formulas[r][c]&&!notes[r][c]&&(typeof values[r][c]==='string'||values[r][c]==='');
  const set=(r,c,value)=>{if(v[r][c]!==value)edits.push({r,c,value});};
  for(const {start,end} of days)for(let k=0;k<6;k++){
    const c=2+k*4;
    const groups=merges.filter(m=>m.c===c+2&&m.w===1&&m.n===2&&m.r>=start&&m.r+2<=end).sort((a,b)=>a.r-b.r);
    const byRow=new Map();groups.forEach(g=>{byRow.set(g.r,g);byRow.set(g.r+1,g);});
    const blocked=new Set();
    for(let r=start;r<end;r++){
      const name=v[r][c],subject=v[r][c+1];
      // 特訓・休校・メモ・数式・結合された見出しは固定する。
      const protectedRow=(!!name!==!!subject)||(name&&winterOrganizeGrade_(name)===99)||
        !canMoveValue(r,c)||!canMoveValue(r,c+1)||occupied(r,c+3)||
        merges.some(m=>intersects(m,r,c,2));
      if(protectedRow){blocked.add(r);if(byRow.has(r)){blocked.add(byRow.get(r).r);blocked.add(byRow.get(r).r+1);}}
    }
    for(const g of groups){
      if(!canMoveValue(g.r,c+2)||occupied(g.r+1,c+2)){
        blocked.add(g.r);blocked.add(g.r+1);
      }
    }
    // 担当欄が未結合で値を持つ行は既存の備考・割当を保護。
    for(let r=start;r<end;r++)if(!byRow.has(r)&&occupied(r,c+2))blocked.add(r);
    const rows=[];
    for(let r=start;r<end;r++){
      if(blocked.has(r)){if(occupied(r,c)||occupied(r,c+1)||occupied(r,c+2))stats.protected++;continue;}
      if(byRow.has(r)||(v[r][c]&&v[r][c+1]))rows.push(r);
    }
    const teacherRows=groups.filter(g=>!blocked.has(g.r)&&!blocked.has(g.r+1)).map(g=>g.r);
    const lessons=rows.filter(r=>v[r][c]&&v[r][c+1]).map(r=>({row:r,name:v[r][c],subject:v[r][c+1]}));
    const teachers=teacherRows.filter(r=>v[r][c+2]).map(r=>({row:r,name:v[r][c+2]}));
    if(!rows.length&&!teacherRows.length)continue;
    stats.slots++;stats.students+=lessons.length;stats.teachers+=teachers.length;
    const sorted=winterOrganizeSort_(lessons);
    rows.forEach((r,i)=>{
      const next=sorted[i];if(next&&next.row!==r)stats.studentMoves++;
      set(r,c,next?.name||'');set(r,c+1,next?.subject||'');
      const ranges=colorRanges[k],prev=ranges[ranges.length-1];
      if(prev&&prev.endRowIndex===r)prev.endRowIndex=r+1;
      else ranges.push({sheetId:id,startRowIndex:r,endRowIndex:r+1,startColumnIndex:c,endColumnIndex:c+2});
    });
    teacherRows.forEach((r,i)=>{const t=teachers[i];if(t&&t.row!==r)stats.teacherMoves++;set(r,c+2,t?.name||'');});
  }
  const signature=winterDirectHash_(JSON.stringify([v,formulas,notes,merges,edits,colorRanges]));
  return {ss,sh,school,id,edits,colorRanges,stats,signature};
}
function winterOrganizeRules_(plan){
  const requests=[];
  // 古い④専用ルールだけを削除。既存の他の条件付き書式はそのまま残す。
  const rules=plan.sh.getConditionalFormatRules();
  for(let i=rules.length-1;i>=0;i--){
    const condition=rules[i].getBooleanCondition();
    if(condition&&condition.getCriteriaValues().some(v=>String(v).includes(WINTER_ORGANIZE_TAG)))
      requests.push({deleteConditionalFormatRule:{sheetId:plan.id,index:i}});
  }
  for(let k=0;k<6;k++){
    if(!plan.colorRanges[k].length)continue;
    const col=String.fromCharCode(68+4*k);
    const expr='TRIM(INDIRECT("'+col+'"&ROW()))';
    const pattern='^(通常)?(英語|数学|算数|国語|理科|社会)([ ]*[0-9]{1,2}/[0-9]{1,2})?$';
    for(const [subject,color] of Object.entries(WINTER_ORGANIZE_COLORS)){
      const check=subject==='その他'?'NOT(REGEXMATCH(TO_TEXT('+expr+'),"'+pattern+'"))':
        'REGEXMATCH(TO_TEXT('+expr+'),"^(通常)?'+subject+'([ ]*[0-9]{1,2}/[0-9]{1,2})?$")';
      const formula='=AND(N("'+WINTER_ORGANIZE_TAG+'")=0,'+check+')';
      requests.push({addConditionalFormatRule:{index:0,rule:{ranges:plan.colorRanges[k],booleanRule:{
        condition:{type:'CUSTOM_FORMULA',values:[{userEnteredValue:formula}]},format:{backgroundColor:color}
      }}}});
    }
  }
  return requests;
}
function winterOrganizePreview_(school,staff,token){
  const plan=winterOrganizeReadPlan_(SpreadsheetApp.openById(WINTER_DIRECT_ID),school),s=plan.stats;
  if(!s.slots)return winterDirectPage_('整理対象なし',school+'校の整理対象時間帯がありません。','',undefined,school);
  const nonce=Utilities.getUuid();
  CacheService.getUserCache().put('winterOrganize:'+nonce,JSON.stringify({school,staff,token,signature:plan.signature}),600);
  const message=school+'校：'+s.slots+'時間帯\n生徒・科目：'+s.students+'件（移動 '+s.studentMoves+'件）\n講師：'+s.teachers+'件（移動 '+s.teacherMoves+'件）\n特訓・備考・数式など保護した箇所：'+s.protected+'行\n\n生徒と科目をセットで、英語・数学・算数・国語・理科・社会を上に学年順、その直下にFP・計算・プログラミングなどを学年順に並べます。講師は同じ日・時間帯の空欄を上につめます。授業内容・人数・日付・時間帯は変えません。講師との組合せは整理後にご確認ください。\n実行前に非表示のバックアップを作成します。';
  const js='const b=document.getElementById("apply"),r=document.getElementById("result");b.textContent="④ 空欄カット＆授業整理を実行する";b.onclick=()=>{if(b.disabled)return;b.disabled=true;b.textContent="整理中…";google.script.run.withSuccessHandler(v=>{r.textContent=v;b.textContent="✓ 整理完了";b.classList.add("done");r.classList.add("done")}).withFailureHandler(e=>{r.textContent="整理できませんでした。"+e.message;b.textContent="管理画面から再実行してください";b.classList.add("failed");r.classList.add("failed")}).winterOrganizeApply('+JSON.stringify(nonce)+');};';
  return winterDirectPage_('④ 空欄カット＆授業整理',message,js,undefined,school);
}
function winterOrganizeApply(nonce){
  if(typeof nonce!=='string'||!/^[-a-f0-9]{36}$/.test(nonce))throw new Error('確認情報が不正です。');
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try{
    const cache=CacheService.getUserCache(),key='winterOrganize:'+nonce,raw=cache.get(key);
    if(!raw)throw new Error('確認期限が切れました。管理画面から再実行してください。');
    const p=JSON.parse(raw);
    if(winterStudentAuth_(p.token)!==p.staff)throw new Error('管理者権限を確認できません。');
    const plan=winterOrganizeReadPlan_(SpreadsheetApp.openById(WINTER_DIRECT_ID),p.school);
    if(plan.signature!==p.signature)throw new Error('確認後に時間割が変更されました。再実行してください。');
    const ids=new Set(plan.ss.getSheets().map(s=>s.getSheetId()));let backupId=2000000000;while(ids.has(backupId))backupId++;
    const stamp=Utilities.formatDate(new Date(),'Asia/Tokyo','yyyyMMdd_HHmmss');
    const requests=[{duplicateSheet:{sourceSheetId:plan.id,newSheetId:backupId,newSheetName:'整理前バックアップ_'+p.school+'_'+stamp+'_'+nonce.slice(0,8)}},{updateSheetProperties:{properties:{sheetId:backupId,hidden:true},fields:'hidden'}}];
    for(const e of plan.edits)requests.push({updateCells:{start:{sheetId:plan.id,rowIndex:e.r,columnIndex:e.c},rows:[{values:[e.value?{userEnteredValue:{stringValue:e.value}}:{}]}],fields:'userEnteredValue'}});
    requests.push(...winterOrganizeRules_(plan));
    Sheets.Spreadsheets.batchUpdate({requests},plan.ss.getId());
    cache.remove(key);
    return p.school+'校の授業整理が完了しました。\n生徒 '+plan.stats.studentMoves+'件・講師 '+plan.stats.teacherMoves+'件を移動し、科目別の色分けを設定しました。\n整理前のバックアップを保存しました。';
  }finally{lock.releaseLock();}
}
// エディタでの本番書き込みなし確認。
function winterOrganizeDryRun(){
  const ss=SpreadsheetApp.openById(WINTER_DIRECT_ID);
  for(const school of Object.keys(WINTER_SHEETS)){
    const p=winterOrganizeReadPlan_(ss,school);
    console.log(school+' '+JSON.stringify(p.stats)+' セル変更='+p.edits.length+' 書式ルール='+winterOrganizeRules_(p).length);
  }
}
