/* 말로 주문의 기준. 해석기(A.X 모델 또는 GPT)가 낸 할 일 목록을 손님 말과 견주고, 다음에 할 일을 정한다.
   키오스크와 서버가 같은 파일을 쓴다. 가격과 담을 수 있는지는 price.mjs 가 정한다.
   ctx = {seed, hints, text, cart:[{lineId,itemId,options,quantity}], lastChange, pending, screen} */
import {priceSelection,visibleGroups,optionsKey} from './price.mjs';

/** 띄어쓰기와 부호를 뺀 글. 견줄 때는 늘 이것으로 견준다 */
export const plain=s=>(s||'').normalize('NFC').replace(/[^0-9A-Za-z가-힣]/g,'');
const itemNames=i=>[...new Set([i.name,i.easyName,...i.aliases].map(plain).filter(n=>n.length>1))];
const optionWords=o=>[...new Set([o.name.replace(/\(.*/,''),o.easyName,...(o.aliases||[])])].map(w=>w.trim().split(/\s+/).map(plain).filter(Boolean)).filter(w=>w.length);
const all=(text,w)=>{const o=[];for(let i=text.indexOf(w);i>=0;i=text.indexOf(w,i+1))o.push([i,i+w.length]);return o};
const inside=(a,list)=>list.some(b=>b[0]<=a[0]&&a[1]<=b[1]),touch=(a,b)=>a[0]<b[1]&&b[0]<a[1];

/** 받아 적을 때 넣는 힌트. 메뉴와 선택지 이름, 자주 쓰는 말 */
export const hintList=(seed,hints)=>[...new Set([...seed.items.flatMap(i=>[i.name,i.easyName,...i.aliases]),...seed.groups.flatMap(g=>g.options.flatMap(o=>[o.name.replace(/\s*\(.*/,''),o.easyName])),...hints.say])];

/* ── 1. 소리가 비슷한 메뉴 이름 바로잡기 ── */
/** 두 말의 소리 차이. 0 이면 같다. 자모로 풀어 다른 글자 수를 앞말 길이로 나눈다 */
export function soundGap(a,b){a=a.normalize('NFD');b=b.normalize('NFD');let p=[...Array(b.length+1).keys()];
 for(let i=1;i<=a.length;i++){const q=[i];for(let j=1;j<=b.length;j++)q.push(Math.min(p[j]+1,q[j-1]+1,p[j-1]+(a[i-1]!==b[j-1])));p=q}return p[b.length]/a.length}
/** 받아쓰기는 “방금 거 취소해 줘”의 ‘거’를 ‘거취, 더, 그, 도’로 적을 때가 있다. 바로 뒤에 취소나 빼 달라는 말이 올 때만 고친다 */
const JUST_NOW=/방금\s*(?:거취|더|그|도)\s*(?=취소|빼\s?[줘주])/g;
/** 받아쓰기는 말끝이 올라가면 물음표를 붙인다. 개수나 ‘주세요’로 끝난 말은 묻는 말이 아니라 주문이므로 뗀다. “아아 하나요?” */
const ordered=h=>new RegExp(`((?:하나|둘|셋|넷|(?:${Object.values(h.numbers).flat().join('|')})\\s*(?:${h.units.join('|')}))(?:이?요)?|주세요|줘요?|할게요)\\?$`);
/** {text, ask}. 0.15 이하는 고친다. 0.25 이하이거나 둘이 비슷하면 고치지 않고 ask 에 적는다.
    ask 는 끝내 못 알아들었을 때만 “○○ 말씀이세요?”로 쓴다. 띄어 쓴 낱말의 처음에서만 찾는다. ‘프라푸치노’ 안에서 ‘카푸치노’를 찾지 않는다 */
export function fixNames(text,{seed,hints},fix=.15,ask=.25){
 text=text.normalize('NFC').trim().replace(JUST_NOW,'방금 거 ').replace(ordered(hints),'$1.');const t=plain(text);
 if(t.length<=3){const w=[...hints.short.undo,...hints.short.yes,...hints.short.no].map(plain).filter(w=>w.length>1&&soundGap(w,t)<=ask);if(w.length===1&&w[0]!==t)return {text:w[0],ask:null};return {text,ask:null}}
 const at=[],head=new Set();[...text.normalize('NFC')].forEach((c,i,a)=>{if(plain(c)){if(!i||!plain(a[i-1]))head.add(at.length);at.push(i)}});
 const known=[...seed.items.flatMap(itemNames),...seed.groups.flatMap(g=>g.options.flatMap(o=>optionWords(o).flat())),...hints.say.map(plain),...seed.alternatives.flatMap(a=>a.names.map(plain))].flatMap(w=>all(t,w));
 const c=[];for(const it of seed.items)for(const n of itemNames(it)){if(n.length<3)continue;for(const L of [n.length-1,n.length,n.length+1])for(const i of head){const s=[i,i+L];if(s[1]>t.length)continue;if(known.some(k=>touch(s,k)&&k[1]-k[0]>1&&inside(k,[s])===false)||inside(s,known))continue;const d=soundGap(n,t.slice(i,i+L));if(d<=ask)c.push({itemId:it.itemId,n,s,d})}}
 c.sort((a,b)=>a.d-b.d||b.n.length-a.n.length);let out=[...text.normalize('NFC')];const used=[],maybe=[];
 for(const x of c){if(used.some(u=>touch(u,x.s)))continue;used.push(x.s);const rival=c.some(y=>y.itemId!==x.itemId&&touch(y.s,x.s)&&y.d<=x.d+.05);
  if(x.d===0||namesIn(t,seed).some(n=>n.itemId===x.itemId))continue;if(x.d<=fix&&!rival){for(let i=x.s[0];i<x.s[1];i++)out[at[i]]='';out[at[x.s[0]]]=x.n}else maybe.push(x.itemId)}
 return {text:out.join(''),ask:maybe[0]||null}}

/* ── 2. 짧은 대답은 규칙으로 ── */
/** “네”, “차갑게요”, “취소”처럼 뜻이 하나뿐인 말. 아니면 null 이고 해석기에 보낸다 */
export function quickOps({text,seed,hints,pending}){
 const t=plain(text),is=k=>hints.short[k].some(w=>plain(w)===t),said=text.trim();
 if(is('undo'))return [{op:'UNDO',said}];if(!pending)return null;
 if(pending.kind==='OFFER')return is('yes')||is('no')?[{op:'ANSWER',questionId:pending.questionId,accepted:is('yes'),choices:[],said}]:null;
 const g=seed.groups.find(g=>g.groupId===pending.groupId),rest=t.replace(/(으로|로|게|거|것|걸로)?(할게요|해주세요|주세요|줘요|줘|이요|요)?$/,'');
 const hit=g.options.filter(o=>pending.optionIds.includes(o.optionId)&&optionWords(o).some(w=>[rest,t].includes(w.join(''))));
 return hit.length===1?[{op:'ANSWER',questionId:pending.questionId,accepted:null,choices:[{groupId:g.groupId,optionIds:[hit[0].optionId],said}],said}]:null}

/* ── 3. 근거 대조 ── */
/** 글에 나온 수. 말이 수로 읽히는 자리와 값 */
export function numbersIn(t,hints){const u='(?:'+hints.units.join('|')+')',o=[];
 for(const m of t.matchAll(new RegExp(`(\\d{1,2})(?=${u}|만|씩|$)`,'g')))o.push({v:+m[1],s:[m.index,m.index+m[0].length]});
 for(const [v,ws] of Object.entries(hints.numbers))for(const w of ws)for(const s of all(t,w)){const next=t.slice(s[1]);if(/^[한두세석네넉열]$/.test(w)?new RegExp('^'+u).test(next):!(/^[둘셋넷]/.test(w)&&/^다/.test(next)))o.push({v:+v,s})}
 return o.filter(a=>!o.some(b=>b!==a&&inside(a.s,[b.s])&&b.s[1]-b.s[0]>a.s[1]-a.s[0]))}
/** 글에 나온 메뉴 이름. 긴 이름이 먼저다. ‘핫 치킨버거’ 안의 ‘치킨버거’는 세지 않는다 */
export function namesIn(t,seed){const c=seed.items.flatMap(i=>itemNames(i).flatMap(n=>all(t,n).map(s=>({itemId:i.itemId,s}))));
 return c.filter(a=>!c.some(b=>inside(a.s,[b.s])&&b.s[1]-b.s[0]>a.s[1]-a.s[0]))}
/** 글에 나온 선택지. 낱말이 모두 가까이(여섯 글자 안) 있어야 하고, 같은 묶음에서는 더 자세한 것이 이긴다.
    사이에 ‘넣’이 끼면 다른 말이다. “피클은 넣고 양파만 빼고”의 ‘피클 … 빼’ */
export function optionsIn(t,groups){const o=[];
 for(const g of groups)for(const x of g.options)for(const w of optionWords(x))for(const f of all(t,w[0])){let s=[...f],ok=true;for(const k of w.slice(1)){const n=all(t.slice(0,s[1]+6+k.length),k).find(q=>q[0]>=s[1]);if(!n||/넣|추가|많/.test(t.slice(s[1],n[0]))){ok=false;break}s[1]=n[1]}
  if(ok)o.push({groupId:g.groupId,optionId:x.optionId,n:w.join('').length,s})}
 return o.filter(a=>!o.some(b=>b!==a&&b.groupId===a.groupId&&b.optionId!==a.optionId&&touch(a.s,b.s)&&b.n>a.n))}

/** 할 일 목록이 손님 말과 맞는지. 빈 목록이면 통과. 하나라도 있으면 담지 않고 넘긴다(RETRY) */
export function checkOps(ops,ctx){
 const {seed,hints,cart=[],lastChange,pending}=ctx,t=plain(ctx.text),bad=[],no=(i,w)=>bad.push(`${i+1}번째 ${w}`),nums=numbersIn(t,hints),names=namesIn(t,seed),item=id=>seed.items.find(i=>i.itemId===id),fresh=ops.filter(o=>o.op==='ADD');
 const span=s=>{const p=plain(s);return p&&t.includes(p)?all(t,p):[]},covered=[],claim=(s)=>covered.push(...s),usedItems=new Set();
 const cut=hints.cancel.map(plain),cancelled=s=>cut.some(w=>new RegExp(`^(${hints.units.join('|')})?(은|는|이|가|도|거|걸로|로)?${w}`).test(t.slice(s[1])));
 const lineItem=id=>/^new_\d+$/.test(id||'')?fresh[+id.slice(4)-1]?.itemId:cart.find(l=>l.lineId===id)?.itemId;
 ops.forEach((o,i)=>{const sp=span(o.said);if(!sp.length)return no(i,`말하지 않은 부분 ‘${o.said}’`);
  const own=o.op==='ADD'||o.op==='ASK'?o.itemId:o.op==='CHANGE'&&o.itemId?o.itemId:lineItem(o.lineId);
  if(o.itemId&&!item(o.itemId))return no(i,`없는 메뉴 ${o.itemId}`);
  if(own)usedItems.add(own);if('lineId'in o&&lineItem(o.lineId))usedItems.add(lineItem(o.lineId));
  if('lineId'in o&&o.lineId&&!lineItem(o.lineId))return no(i,`없는 줄 ${o.lineId}`);
  if((o.op==='ADD'||o.op==='CHANGE')&&o.itemId){const mine=names.filter(n=>n.itemId===o.itemId&&inside(n.s,sp));if(!mine.length)return no(i,`말하지 않은 메뉴 ‘${item(o.itemId).name}’`);
   /* 이름 바로 앞에 모르는 말이 붙어 있으면 다른 메뉴일 수 있다. “바닐라 크림 콜드브루” */
   for(const m of mine){const raw=ctx.text.normalize('NFC').split(/\s+/),pos=[];let k=0;for(const w of raw){pos.push([k,k+=plain(w).length,w])}const j=pos.findIndex(p=>p[0]<=m.s[0]&&m.s[0]<p[1]),b=pos[j-1];
    if(j>0&&pos[j][0]===m.s[0]&&b){const w=plain(b[2]),cov=[...names.map(n=>n.s),...nums.map(n=>n.s),...optionsIn(t,seed.groups).map(x=>x.s),...ops.flatMap(x=>[...(x.unsupported||[]),...(x.choices||[]).map(c=>c.said),...(x.without||[]).map(c=>c.said),...(x===o?[]:[x.said])]).flatMap(span)].some(s=>touch([b[0],b[1]],s));
     if(w&&!cov&&!hints.filler.includes(w)&&!cut.includes(w)&&!/(은|는|이|가|도|고|서|요|랑|하고|에|의|로|면|데|게|만|라|을|를|용|줘)$/.test(w)&&!/[,.!?…]$/.test(b[2]))no(i,`모르는 메뉴일 수 있다 ‘${b[2]} ${pos[j][2]}’`)}}}
  /* 메뉴 이름을 말했으면 그 메뉴의 줄이어야 하고, 말하지 않았으면 방금 담은 줄이거나 하나뿐인 줄이어야 한다 */
  if('lineId'in o&&o.lineId&&!o.lineId.startsWith('new_')){const said=names.filter(n=>inside(n.s,sp)&&!(o.op==='CHANGE'&&n.itemId===o.itemId)),id=lineItem(o.lineId),gs=(o.choices||[]).map(c=>c.groupId),asDrink=n=>(o.choices||[]).some(c=>span(c.said).some(s=>touch(s,n.s)));
   if(said.length?!said.some(n=>n.itemId===id||asDrink(n)):!(lastChange?.lineId===o.lineId||cart.length===1||(gs.length&&cart.filter(l=>gs.every(g=>item(l.itemId).groupIds.includes(g))).length===1)||cart.length===ops.filter(x=>x.op===o.op).length))no(i,'어느 메뉴인지 말하지 않았다')}
  /* “피클 빼 줘”는 메뉴를 빼라는 말이 아니다 */
  if(['REMOVE','MORE'].includes(o.op)&&own&&!names.some(n=>inside(n.s,sp))){const l=cart.find(l=>l.lineId===o.lineId);for(const h of optionsIn(plain(o.said),seed.groups.filter(g=>item(own).groupIds.includes(g.groupId))))if(!l?.options[h.groupId]?.includes(h.optionId))no(i,`선택을 말한 것이다 ‘${seed.groups.find(g=>g.groupId===h.groupId).options.find(x=>x.optionId===h.optionId).name}’`)}
  for(const [k,v] of [['quantity',o.quantity],['count',o.count],['applyTo',o.applyTo]])if(v!=null){const m=nums.filter(n=>inside(n.s,sp)&&n.v===v),both=k==='applyTo'&&/둘다|모두|전부|다/.test(plain(o.said));if(!m.length&&!both)no(i,`말하지 않은 수량 ${v}`);claim(m.map(n=>n.s))}
  const gs=seed.groups.filter(g=>!own||item(own).groupIds.includes(g.groupId));
  for(const c of [...(o.choices||[]),...(o.without||[])]){const cs=span(c.said);if(!cs.length){no(i,`말하지 않은 부분 ‘${c.said}’`);continue}const G=seed.groups.find(g=>g.groupId===c.groupId),heard=optionsIn(plain(c.said),G?[G]:[]);
   const loose=(o.without||[]).includes(c)&&G?.options.filter(x=>c.optionIds.includes(x.optionId)).every(x=>optionWords(x).some(w=>plain(c.said).includes(w[0])));
   for(const id of c.optionIds)if(!heard.some(h=>h.optionId===id)&&!loose)no(i,`말하지 않은 선택 ‘${G?.name||c.groupId} ${G?.options.find(x=>x.optionId===id)?.name||id}’`);claim(cs)}
  for(const u of o.unsupported||[]){const s=span(u);if(!s.length)no(i,`말하지 않은 부분 ‘${u}’`);claim(s)}
  if(o.name&&!o.itemId){const s=span(o.name);if(!s.length)no(i,`말하지 않은 이름 ‘${o.name}’`);claim(s)}
  if(!['ADD','CHANGE'].includes(o.op))claim(sp);if(o.op==='ANSWER'&&pending)for(const h of pending.held||[])usedItems.add(h.itemId);});
 /* 말했는데 아무 일에도 쓰이지 않은 것이 남으면 안 된다. ‘말고’, ‘아니’로 고쳐 말한 것은 빼고 본다 */
 const left=(s)=>!inside(s,covered)&&!covered.some(c=>touch(c,s))&&!cancelled(s);
 for(const n of names)if(!usedItems.has(n.itemId)&&left(n.s))bad.push(`빠뜨린 말 ‘${t.slice(...n.s)}’`);
 for(const n of nums)if(left(n.s)&&!names.some(x=>inside(n.s,[x.s])))bad.push(`빠뜨린 말 ‘${t.slice(...n.s)}’`);
 const gs=seed.groups.filter(g=>[...usedItems].some(id=>item(id)?.groupIds.includes(g.groupId)));
 for(const o of optionsIn(t,gs))if(left(o.s)&&!names.some(n=>touch(n.s,o.s)))bad.push(`빠뜨린 말 ‘${t.slice(...o.s)}’`);
 /* 모르는 단위로 센 수는 짐작하지 않는다. “두 보따리” */
 {let k=0;const raw=ctx.text.normalize('NFC').split(/\s+/).map(w=>{const s=[k,k+=plain(w).length];return {w:plain(w),s}});raw.forEach((x,i)=>{if(/^[한두세석네넉]$/.test(x.w)&&raw[i+1]&&!nums.some(n=>n.s[0]===x.s[0])&&!covered.some(c=>touch(c,x.s))&&!/^번/.test(raw[i+1].w))bad.push(`모르는 단위 ‘${x.w} ${raw[i+1].w}’`)})}
 for(const m of t.matchAll(/빼고|빼줘|빼주|없이|추가/g))if(!(m[0]==='추가'&&nums.some(n=>n.s[1]<=m.index&&m.index-n.s[1]<=2))&&left([m.index,m.index+m[0].length]))bad.push(`빠뜨린 말 ‘${m[0]}’`);
 return [...new Set(bad)]}

/* ── 4. 다음에 할 일 정하기 ── */
const clone=v=>JSON.parse(JSON.stringify(v));
const PLACES=['INGREDIENT','PLACE','OTHER'];
/** 할 일 목록 → {next, …}. 장바구니는 바꾸지 않는다. cart 는 그대로 했을 때의 결과다 */
export function decide(ops,ctx){
 const {seed,pending,screen='MENU'}=ctx,before=clone(ctx.cart||[]),last=ctx.lastChange,item=id=>seed.items.find(i=>i.itemId===id),group=id=>seed.groups.find(g=>g.groupId===id);
 const retry=(reason,more={})=>({next:'RETRY',reason,cart:before,...more}),tell=(more)=>({next:'TELL',cart:before,...more});
 if(!ops.length)return retry('NOT_UNDERSTOOD');
 const cart=clone(before),fresh=[],steps=[],follow=[];let offer=null,ask=null,stop=null,undo=false;
 const put=(opts,cs)=>{const o=clone(opts);for(const c of cs){const g=group(c.groupId);o[c.groupId]=g.max>1?[...new Set([...(o[c.groupId]||[]),...c.optionIds])]:c.optionIds.slice(-1)}return o};
 /* 고를 수 없는 것과 가장 가까운 선택지. “소스 빼고” → 소스 적게, “오트 우유” → 두유 */
 const near=(u,it)=>{const less=/빼|없이|말고/.test(u),n=plain(u).replace(/(은|는|을|를)?(빼|넣|추가|없|많이|적게).*$/,'');for(const id of it.groupIds){const g=group(id),o=g.options.find(o=>n.length>1&&plain(o.name).includes(n)&&/빼|적게|없이|덜/.test(o.name)===less);if(o)return {groupId:id,optionIds:[o.optionId]};if(!less&&n.includes(plain(g.name))&&g.min===0)return {groupId:id,optionIds:[g.options.find(o=>o.optionId!==g.defaultOptionId).optionId]}}return null};
 const missing=l=>(priceSelection(seed,l).errors||[]).find(e=>e.code==='OPTION_REQUIRED')?.field.slice(8);
 const hidden=(l,cs)=>cs.some(c=>!visibleGroups(seed,l.itemId,l.options)?.some(g=>g.groupId===c.groupId));
 if(pending&&ops.some(o=>o.op==='ANSWER')){const a=ops.find(o=>o.op==='ANSWER');if(a.questionId!==pending.questionId)return retry('STALE_QUESTION');
  const held=clone(pending.held||[]);
  /* 물어보기 전에 하려던 고치기와, 이어서 답하려던 것을 되살린다 */
  if(a.accepted!==false){for(const st of pending.steps||[]){steps.push(st);const l=cart.find(l=>l.lineId===st.lineId);if(st.op==='REMOVE')l.quantity=0;else if(st.op==='SET_QUANTITY')l.quantity=st.quantity;else if(st.op==='SET_OPTIONS')l.options=st.options;else if(st.op==='CLEAR')cart.length=0}follow.push(...(pending.then||[]))}
  if(pending.kind==='OFFER'){if(a.accepted===null&&!a.choices.length)return retry('NOT_UNDERSTOOD');if(a.accepted===false&&ops.length===1)return tell({topic:'KEPT'});if(a.accepted!==false){held[0].options=put(held[0].options,a.choices);fresh.push(...held)}}
  else if(a.accepted===false){if(ops.length===1)return tell({topic:'KEPT'})}
  else{const l=held.find(l=>missing(l)===pending.groupId)||held[0];l.options=put(l.options,a.choices);fresh.push(...held)}}
 else if(ops.some(o=>o.op==='ANSWER'))return retry('STALE_QUESTION');
 const base=fresh.length,change=(l,o)=>{const old=clone(l),recent=last?.lineId===l.lineId&&last.addedQuantity>0&&!itemNames(item(l.itemId)).some(n=>plain(o.said).includes(n)),n=Math.min(o.applyTo??(recent?last.addedQuantity:l.quantity),l.quantity);
   let to={itemId:o.itemId||l.itemId,options:{},quantity:n};const src=item(to.itemId);for(const g in l.options)if(src.groupIds.includes(g))to.options[g]=l.options[g];
   for(const w of o.without)to.options[w.groupId]=(to.options[w.groupId]||[]).filter(x=>!w.optionIds.includes(x));
   to.options=put(to.options,o.choices);if(o.quantity)to.quantity=o.quantity;return {old,n,to}};
 for(const o of ops){if(stop)break;
  if(o.op==='ADD'){const it=item(o.itemId),cs=o.choices;
   if(!it){const n=plain(o.name),a=seed.alternatives.find(a=>a.names.some(x=>n.includes(plain(x))));if(!a){stop=retry('NOT_UNDERSTOOD',{name:o.name});break}
    const line={itemId:a.itemId,options:put(a.options||{},cs.filter(c=>item(a.itemId).groupIds.includes(c.groupId))),quantity:o.quantity??1};fresh.push(line);offer??={reason:'NOT_SOLD',line}}
   else{const line={itemId:it.itemId,options:put({},cs.filter(c=>it.groupIds.includes(c.groupId))),quantity:o.quantity??1},un=[...o.unsupported,...cs.filter(c=>!it.groupIds.includes(c.groupId)).map(c=>c.said)];
    for(const u of un){const x=near(u,it);if(x)line.options=put(line.options,[x])}fresh.push(line);if(un.length)offer??={reason:'OPTION_UNAVAILABLE',line,unsupported:un}}}
  else if(o.op==='CHANGE'&&/^new_/.test(o.lineId||'')){const l=fresh[base+(+o.lineId.slice(4))-1];if(!l){stop=retry('NOT_UNDERSTOOD');break}const {n,to}=change({...l,lineId:o.lineId},{...o,applyTo:o.applyTo??l.quantity});
   if(hidden(to,o.choices)){offer??={reason:'OPTION_UNAVAILABLE',line:l,unsupported:o.choices.map(c=>c.said)};continue}l.quantity-=n;fresh.push(to);if(!l.quantity)fresh.splice(fresh.indexOf(l),1);if(o.unsupported.length)offer??={reason:'OPTION_UNAVAILABLE',line:to,unsupported:o.unsupported}}
  else if(['CHANGE','MORE','REMOVE'].includes(o.op)){const l=cart.find(l=>l.lineId===o.lineId);
   if(!l){stop=o.op==='REMOVE'&&o.name||!cart.length?tell({topic:'NOT_IN_CART',name:o.name||null}):tell({topic:'WHICH',items:before.map(x=>x.itemId)});break}
   if(o.op==='MORE'){l.quantity+=o.count;if(l.quantity>item(l.itemId).maxQuantity){stop=tell({topic:'TOO_MANY'});break}steps.push({op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity})}
   else if(o.op==='REMOVE'){l.quantity=o.count?Math.max(0,l.quantity-o.count):0;steps.push(l.quantity?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity}:{op:'REMOVE',lineId:l.lineId})}
   else{if(o.unsupported.length){stop=tell({topic:'NO_SUCH_OPTION',unsupported:o.unsupported,staffSuggested:true});break}const {n,to}=change(l,o);
    if(hidden(to,o.choices)){stop=tell({topic:'NO_SUCH_OPTION'});break}
    if(o.itemId){steps.push(n<l.quantity?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity-n}:{op:'REMOVE',lineId:l.lineId});l.quantity-=n;fresh.push(to)}
    else{const q=to.quantity;if(o.choices.length||o.without.length){const m=missing(to);if(m){l.quantity-=n;ask??={line:to,groupId:m};fresh.push({...to,_from:l.lineId});steps.push(n<before.find(b=>b.lineId===l.lineId).quantity?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity}:{op:'REMOVE',lineId:l.lineId});continue}
      steps.push({op:'SET_OPTIONS',lineId:l.lineId,options:to.options,...(n<l.quantity?{applyQuantity:n}:{})});if(n<l.quantity){l.quantity-=n;cart.push({...to,quantity:n,lineId:null})}else l.options=to.options}
     if(o.quantity){l.quantity=l.quantity-n+q;steps.push({op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity})}}}}
  else if(o.op==='CLEAR'){if(!cart.length){stop=tell({topic:'NOT_IN_CART',name:null});break}cart.length=0;steps.push({op:'CLEAR'})}
  else if(o.op==='UNDO'){if(!last){stop=tell({topic:'WHICH',items:before.map(x=>x.itemId)});break}if(ops.length===1)undo=true;const l=cart.find(l=>l.lineId===last.lineId);if(l&&last.addedQuantity){l.quantity-=last.addedQuantity;if(!undo)steps.push(l.quantity>0?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity}:{op:'REMOVE',lineId:l.lineId})}else if(!undo){stop=retry('NOT_UNDERSTOOD');break}}
  else if(o.op==='FULFILLMENT')steps.push({op:'SET_FULFILLMENT',fulfillment:o.fulfillment});
  else if(o.op==='ASK'){if(!o.itemId&&o.name){const a=seed.alternatives.find(a=>a.names.some(x=>plain(o.name).includes(plain(x))));if(a){const line={itemId:a.itemId,options:put(a.options||{},o.choices.filter(c=>item(a.itemId).groupIds.includes(c.groupId))),quantity:o.quantity??1};fresh.push(line);offer??={reason:'NOT_SOLD',line}}else follow.push(retry('NOT_UNDERSTOOD',{name:o.name}));continue}
   follow.push(tell({topic:o.topic,itemId:o.itemId,...(PLACES.includes(o.topic)?{staffSuggested:true}:{})}))}
  else if(o.op==='GUIDE')follow.push({next:'POINT',target:screen==='DONE'?'ORDER_NUMBER':screen==='PAY'?'CARD_SLOT':cart.length+fresh.length?'PAY_BUTTON':'MENU'});
  else if(o.op==='PAY')follow.push(screen==='DONE'?{next:'POINT',target:'ORDER_NUMBER'}:!cart.length&&!fresh.length?tell({topic:'EMPTY_CART'}):{next:'OPEN_PAYMENT',screen:screen==='PAY'&&!fresh.length&&!steps.length?(o.method==='CASH'?'CASH':o.method==='ANY'?'PAY':'CARD'):screen==='REVIEW'&&!fresh.length&&!steps.length?'PAY':'REVIEW'});
  else if(o.op==='STAFF')follow.push({next:'STAFF'})}
 if(stop)return stop;
 const strip=({_from,...l})=>l,merge=ls=>{const o=[];for(const l of ls){if(!(l.quantity>0))continue;const p=priceSelection(seed,l),k=l.itemId+'|'+(p.ok?optionsKey(p.options):JSON.stringify(l.options)),s=o.find(x=>x.k===k);if(s)s.quantity+=l.quantity;else o.push({k,itemId:l.itemId,options:p.ok?p.options:l.options,quantity:l.quantity})}return o.map(({k,...l})=>l)};
 const bare=({cart,...x})=>x,then=follow.length?{then:follow.map(bare)}:{},held=()=>({held:merge(fresh.map(strip)),...(steps.length?{steps}:{}),cart:before,...then});
 if(offer)return {next:'OFFER',reason:offer.reason,offerItem:offer.line.itemId,offerOptions:offer.line.options,...(offer.unsupported?{unsupported:offer.unsupported}:{}),...held()};
 for(const l of fresh){const m=missing(l);if(m){ask={line:l,groupId:m};break}}
 if(ask)return {next:'ASK',askItem:ask.line.itemId,askGroup:ask.groupId,...held()};
 for(const l of fresh)if(l.quantity>item(l.itemId).maxQuantity)return tell({topic:'TOO_MANY'});
 if(undo)return {next:'UNDO',cart:merge(cart)};
 const after=merge([...cart,...fresh.map(strip)]);
 if(steps.length)return {next:'CHANGE',commands:[...steps,...(fresh.length?[{op:'ADD',lines:merge(fresh.map(strip))}]:[])],cart:after,...then};
 if(fresh.length)return {next:'ADD',lines:merge(fresh.map(strip)),cart:after,...then};
 if(!follow.length)return tell({topic:'KEPT'});
 const [a,...b]=follow;return {cart:before,...a,...(b.length?{then:b.map(bare)}:{})}}

/** 한 번에. 근거가 없으면 담지 않고 넘긴다(RETRY). similar 는 fixNames 의 ask. 못 알아들었을 때만 “○○ 말씀이세요?”로 권한다 */
export function resolve(ops,ctx){const list=quickOps(ctx)||ops,why=list.length?checkOps(list,ctx):[],r=why.length?{next:'RETRY',reason:'LOW_CONFIDENCE',why,cart:clone(ctx.cart||[])}:decide(list,ctx);
 if(r.next!=='RETRY'||!ctx.similar||ctx.pending)return r;const line={itemId:ctx.similar,options:{},quantity:1};return {next:'OFFER',reason:'HEARD_SIMILAR',offerItem:line.itemId,offerOptions:{},held:[line],cart:r.cart}}
