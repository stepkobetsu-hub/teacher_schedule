/** @OnlyCurrentDoc */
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
  x.entries.forEach(r=>{
    const school=String(r.school||''),date=String(r.date||''),slot=Number(r.slot_index),code=String(r.teacher_code||''),name=String(r.teacher_name||'').trim(),value=String(r.value||'');
    if(!WINTER_SHEETS[school]||!/^202[67]\/\d{2}\/\d{2}$/.test(date)||!Number.isInteger(slot)||slot<0||slot>5||!/^\d{4,8}$/.test(code)||!name||name.length>80||/^[=+\-@]/.test(name)||!['○','△'].includes(value))return;
    const key=school+'|'+date+'|'+slot;
    if(!map.has(key))map.set(key,new Map());
    const old=map.get(key).get(code);
    if(!old||value==='○')map.get(key).set(code,{code,name,value});
    names.set(code,name);
  });
  if(!map.size)throw new Error('有効な出勤可能日がありません。');
  return {map,names};
}
function winterRead_(ss){
  const groups=[],warnings=[];
  for(const school of Object.keys(WINTER_SHEETS)){
    const sh=ss.getSheetByName(WINTER_SHEETS[school]);
    if(!sh)throw new Error('対象シートがありません：'+WINTER_SHEETS[school]);
    const n=sh.getLastRow();
    if(n<2||n>2000)throw new Error('行数が想定範囲外です：'+school);
    const rg=sh.getRange(1,1,n,26), v=rg.getDisplayValues(), formulas=rg.getFormulas();
    const merges=rg.getMergedRanges();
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
  return {groups,warnings};
}
function winterPlan_(input,groups,allowConditional){
  const used=new Map(), counts=new Map(), out=[], shortages=[], kept=groups.filter(g=>g.existing||g.formula).length;
  const key=g=>g.date+'|'+g.slot;
  function reserve(g,code){if(!used.has(key(g)))used.set(key(g),new Set());used.get(key(g)).add(code);counts.set(code,(counts.get(code)||0)+1);}
  for(const g of groups.filter(g=>g.existing)){
    const n=winterNorm_(g.existing);
    for(const [code,name] of input.names){const surname=String(name).trim().split(/[\s　]+/)[0];if(n===winterNorm_(name)||n===winterNorm_(surname))reserve(g,code);}
  }
  const candidate=g=>[...(input.map.get(g.school+'|'+g.date+'|'+g.slot)||new Map()).values()].filter(t=>allowConditional||t.value==='○').filter(t=>!(used.get(key(g))||new Set()).has(t.code));
  const remaining=groups.filter(g=>!g.existing&&!g.formula).slice().sort((a,b)=>a.date.localeCompare(b.date)||a.slot-b.slot||Number(b.students>0)-Number(a.students>0)||candidate(a).length-candidate(b).length||a.school.localeCompare(b.school)||a.row-b.row);
  for(const g of remaining){
    const pool=candidate(g).sort((a,b)=>(a.value==='○'?0:1)-(b.value==='○'?0:1)||(counts.get(a.code)||0)-(counts.get(b.code)||0)||a.code.localeCompare(b.code));
    if(!pool.length){if(g.students>0)shortages.push(g);continue;}
    const t=pool[0];reserve(g,t.code);out.push({...g,code:t.code,name:(t.value==='△'?'△':'')+t.name,conditional:t.value==='△'});
  }
  return {out,shortages,kept,conditional:out.filter(g=>g.conditional).length};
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
    const totals=Object.keys(WINTER_SHEETS).map(s=>s+'校：'+plan.out.filter(g=>g.school===s).length+'件').join('\n');
    const examples=plan.out.slice(0,12).map(g=>g.school+' '+g.date+' '+WINTER_SLOTS[g.slot]+' '+g.name).join('\n');
    if(ui.alert('仮担当の確認',totals+'\n既存担当を保持：'+plan.kept+'件\n未割当：'+plan.shortages.length+'件\n△：'+plan.conditional+'件\n結合未確認のため除外：'+read.warnings.length+'行\n\n入力例（最大12件）\n'+examples+'\n\n生徒のいない時間帯も担当欄に入力します。科目適性は別途確認してください。入力しますか？',ui.ButtonSet.YES_NO)!==ui.Button.YES)return;
    const lock=LockService.getDocumentLock();lock.waitLock(20000);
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
