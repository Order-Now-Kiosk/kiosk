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
 if(told(pending))return null;
 if(pending.kind?pending.kind==='OFFER':!pending.groupId)return is('yes')||is('no')?[{op:'ANSWER',questionId:pending.questionId,accepted:is('yes'),choices:[],said}]:null;
 const g=seed.groups.find(g=>g.groupId===pending.groupId),rest=t.replace(/(으로|로|게|거|것|걸로)?(할게요|해주세요|주세요|줘요|줘|이요|요)?$/,'');
 const hit=g.options.filter(o=>pending.optionIds.includes(o.optionId)&&optionWords(o).some(w=>[rest,t].includes(w.join(''))));
 return hit.length===1?[{op:'ANSWER',questionId:pending.questionId,accepted:null,choices:[{groupId:g.groupId,optionIds:[hit[0].optionId],said}],said}]:null}

/* ── 2-1. 앞의 말에 이어서 하는 말 ── */
/* 글을 한 글자 표로 바꿔 모양을 본다. N 메뉴 이름, O 선택, Q 수량. 나머지는 손님 말 그대로다 */
const HEAD='(?:아이고|아이참|아이|아니근데|어머|에이|잠깐만요?|잠시만요?|죄송한데요?|그러니까|그럼|그러면|그게|저기|아|어|음|참|네|예)*';
const NOT='(?:그게아니라|그게아니고|그거아니고|그거말고|이거말고|아니에요|아니예요|아니고요?|아니라|아니요|아니야|아니다|아니|아뇨|틀렸어요?|잘못들었어요?)',NOTX='(?:이|가|은|는|을|를|도)?(?:아니라고요?|아니라|아니고요?|아니구요?|아니에요|아니예요|아니요|아니야|아닌데요?|아니|말고요?)';
const TOLD='이?(?:라고요?|라구요?|라니까요?|라고했어요?|라고했는데요?)',ENDS='(?:으로|로|걸로|거로|거)?(?:바꿔|해|담아)?(?:주세요|주시겠어요|줄래요?|줘요?|할게요|이에요|예요|이요|에요|요)?';
const TAKE='(?:빼|뺄|없애|없앨|지워|지울|삭제해?|삭제할|치워|치울)(?:줘요?|주세요|주시겠어요|주실래요?|줄래요?|줄수있어요|달라고요?|게요|래요)?',WANT='(?:담아|주문해?|추가해?)?(?:주세요|주시겠어요|줄래요?|줘요?)|(?:담을|시킬|먹을|마실|할)게요';
/** 모두를 가리키는 말. ‘둘 다’, ‘셋 다’는 정말 둘, 셋일 때만 모두다 */
const every=(...n)=>`(?:싹다?|몽땅|전부다?|모두다?|다${n.includes(2)?'|둘다':''}${n.includes(3)?'|셋다':''})`,sum=ls=>ls.reduce((n,l)=>n+l.quantity,0);
const LEAVE='(?:만)?(?:은|는|을|를)?(?:빼고|말고|남기고|남겨두고|놔두고|두고)(?:나머지)?(?:은|는|를)?';
const OPT='O(?:운|게|한|하게|은|컵|사이즈)?(?:으로|로|걸로|거로|거|걸)?',WHAT='(?:지금까지|지금|방금|아까|금방|여태)?(?:담은|시킨|고른|넣은|주문한)?(?:이거|그거|이것|그것|거|것|메뉴|음식)?',JOSA='(?:은|는|을|를|도|만|좀|이랑|랑|하고|과|와|그리고)*';
/** 답을 기다리는 물음이 아니라, 이어서 말할 수 있는 알림. 해석기에는 넘기지 않는다 */
export const told=p=>['WHICH','ABOUT'].includes(p?.kind);
/** 떠 있는 팝업이나 방금 한 일을 보아야 뜻이 정해지는 말. “그거 하나 주세요”, “콜라가 아니라 사이다요”, “어떤 메뉴요?”에 “콜라요”.
    모양에 꼭 맞을 때만 할 일을 낸다. 남는 말이 하나라도 있으면 null 이고 해석기에 보낸다.
    pending 은 서버가 기억한 물음 전체다. 키오스크의 것에는 kind 가 없어 묻지 않는다 */
export function followOps({seed,hints,text,cart=[],lastChange:last,pending,dropped=[]}){
 const t=plain(text),raw=[...text.normalize('NFC')],at=raw.flatMap((c,i)=>plain(c)?[i]:[]),said=(a=0,b=t.length)=>raw.slice(at[a],at[b-1]+1).join('');
 if(!t||pending&&!pending.kind)return null;
 const item=id=>seed.items.find(i=>i.itemId===id),groups=id=>seed.groups.filter(g=>item(id).groupIds.includes(g.groupId)),units=hints.units.join('|'),parts=[];
 const put=(k,l)=>{for(const x of l)if(!parts.some(p=>touch(p.s,x.s)))parts.push({k,...x})};
 const held=pending?.held||[],mine=[...new Set([...held,...cart].map(l=>l.itemId))],near=[...new Map(mine.flatMap(groups).map(g=>[g.groupId,g])).values()];
 put('N',namesIn(t,seed));put('O',optionsIn(t,near));put('Q',numbersIn(t,hints).map(n=>({...n,s:[n.s[0],n.s[1]+(t.slice(n.s[1]).match(new RegExp(`^(?:${units})`))?.[0].length||0)]})));
 parts.sort((a,b)=>a.s[0]-b.s[0]);let form='',k=0;for(const p of parts){form+=t.slice(k,p.s[0])+p.k;k=p.s[1]}form+=t.slice(k);
 const is=(...r)=>new RegExp('^'+HEAD+r.join('')+'$').test(form),N=parts.filter(p=>p.k==='N'),O=parts.filter(p=>p.k==='O'),Q=parts.filter(p=>p.k==='Q'),whole=said();
 const answer=(more)=>[{op:'ANSWER',questionId:pending.questionId,accepted:true,choices:[],said:whole,...more}],choice=(itemId,ps)=>ps.flatMap(p=>optionsIn(t,groups(itemId)).filter(o=>inside(o.s,[p.s])).slice(0,1)).map(o=>({groupId:o.groupId,optionIds:[o.optionId],said:said(...o.s)}));
 const no=()=>is('(?:아니요?|아니에요|아니예요|아니야|아니다|아뇨|됐어요?|됐습니다|괜찮아요?|괜찮습니다|안할래요?|안해요?|안뺄래요?|그만둘게요?|그냥둬요?|그냥두세요|취소해?(?:줘요?|주세요)?)+');

 /* 뺀 것(back)을 도로 담고 말한 줄(out)을 뺀다. 하나만 뺐던 것이면(part) 하나만 뺀다 */
 const swapped=(back,out,part)=>[{op:'RESTORE',lines:back,lineId:out.lineId,less:part?sum(back):null,said:whole}];

 /* “어떤 메뉴요?”에 대답하기. 하려던 일(pending.op)은 서버가 기억한다 */
 if(pending?.kind==='WHICH'){
  const lines=cart.filter(l=>pending.lineIds.includes(l.lineId)),tail=pending.op.op==='REMOVE'?`${JOSA}(?:${TAKE})?(?:요|이요|이에요|예요)?`:`${JOSA}${ENDS}`;
  if(no())return answer({accepted:false});
  if(is(every(lines.length,sum(lines)),tail)||lines.length===1&&is('(?:이거|그거|네|예|맞아요?)',tail))return answer({lineIds:lines.map(l=>l.lineId)});
  /* “쿠키 빼고 다요”. 말한 것을 남기고 나머지다 */
  if(N.length&&!O.length&&!Q.length&&is('N(?:(?:이랑|랑|하고|과|와)N)*',LEAVE,every(),tail)){const ids=lines.filter(l=>!N.some(n=>n.itemId===l.itemId));return ids.length&&ids.length<lines.length?answer({lineIds:ids.map(l=>l.lineId)}):null}
  if(!N.length&&O.length&&is(`(?:${OPT})+`,tail)){const fit=lines.filter(l=>choice(l.itemId,O).length===O.length&&choice(l.itemId,O).every(c=>l.options[c.groupId]?.includes(c.optionIds[0])));if(fit.length)return answer({lineIds:fit.map(l=>l.lineId),sure:fit.length===1})}
  if(N.length&&Q.length<2&&is(`(?:${NOT}${HEAD})?(?:(?:N|Q|${OPT})${JOSA})+`,tail)){
   const ids=[];for(const n of N){const own=lines.filter(l=>l.itemId===n.itemId),fit=own.filter(l=>choice(n.itemId,O).every(c=>l.options[c.groupId]?.includes(c.optionIds[0])));if(!own.length)return answer({lineIds:[],name:said(...n.s)});ids.push(...(fit.length?fit:own).map(l=>l.lineId))}
   return answer({lineIds:[...new Set(ids)],sure:N.every(n=>lines.filter(l=>ids.includes(l.lineId)&&l.itemId===n.itemId).length===1),...(Q[0]?{quantity:Q[0].v}:{})})}
 }
 /* 값이나 있는지를 알려 준 메뉴를 담기. “그거 하나 주세요” */
 if(pending?.kind==='ABOUT'&&!N.length&&Q.length<2&&is('(?:그걸로|이걸로|그거로|이거로|그것|이것|그걸|이걸|그거|이거)?(?:을|를|로|도|은|는)?',`(?:${OPT})*(?:Q만?)?(?:${WANT}${Q.length?'|이요|요|':''})`)){
  const c=choice(held[0].itemId,O);if(c.length===O.length)return answer({choices:c,...(Q[0]?{quantity:Q[0].v}:{})})}

 /* 같은 것을 다른 메뉴로 묻기. “사이다는요?” */
 if(pending?.kind==='ABOUT'&&form.replace(new RegExp('^'+HEAD),'').match(/^N(?:은|는)(?:요|이요)?$/))return [{op:'ASK',topic:pending.topic,itemId:N[0].itemId,name:null,choices:[],quantity:null,filter:null,said:whole}];
 /* 고쳐 말하기. “콜라가 아니라 사이다요”, “아니 사이다요”, “사이다라고요”, “하나가 아니라 두 개요” */
 const Y=`(?:${OPT})*N(?:${OPT}|으로|로)*Q?|Q`,fixing=[[`(?:N|Q|${OPT})${NOTX}${HEAD}(?:${Y})(?:${TOLD}|${ENDS})`,1],[`${NOT}${HEAD}(?:${Y})(?:${TOLD}|${ENDS})`,0],[`(?:${Y})${TOLD}`,0]].find(([r])=>is(r));
 if(fixing){
  const x=fixing[1]?parts[0]:null,ys=x?parts.slice(1):parts,y=ys.find(p=>p.k==='N')||ys[0],q=ys.find(p=>p.k==='Q'),os=ys.filter(p=>p.k==='O'),part=said(ys[0].s[0],t.length),means=(g,p,id)=>optionsIn(t.slice(...p.s),[g]).some(o=>!id||o.optionId===id),wants=new RegExp(`(?:${WANT})$`).test(form);
  /* 세트의 음료처럼, 고른 것 가운데 하나를 고치는 말인가 */
  const swap=l=>{if(y.k!=='N')return null;const gs=groups(l.itemId).filter(g=>pending?.groupId===g.groupId||(l.options[g.groupId]||[]).some(id=>!x||means(g,x,id)));for(const g of gs){const o=optionsIn(t.slice(...y.s),[g])[0];if(o)return [{groupId:g.groupId,optionIds:[o.optionId],said:said(...y.s)}]}return null};
  if(['ASK','OFFER'].includes(pending?.kind)){
   if(y.k==='Q')return held.length===1?answer({quantity:q.v}):null;
   const own=x?.k==='N'?held.filter(l=>l.itemId===x.itemId):held;
   const some=held.find(l=>swap(l));if(some&&(!x||!own.length)&&some.itemId!==y.itemId)return answer({index:held.indexOf(some),choices:swap(some)});
   if(own.length!==1||x&&x.k!=='N'||own[0].itemId===y.itemId)return null;
   return answer({index:held.indexOf(own[0]),itemId:y.itemId,choices:choice(y.itemId,os),...(q?{quantity:q.v}:{})})}
  const recent=last&&cart.find(l=>l.lineId===last.lineId),change=(l,more,words=whole)=>[{op:'CHANGE',lineId:l.lineId,itemId:null,applyTo:null,quantity:q?.v??null,choices:[],without:[],unsupported:[],said:words,...more}];
  if(pending?.kind==='ABOUT'&&y.k==='N'&&!q&&!wants&&(!x||held[0].itemId===x.itemId)&&held[0].itemId!==y.itemId)return [{op:'ASK',topic:pending.topic,itemId:y.itemId,name:null,choices:choice(y.itemId,os),quantity:null,filter:null,said:whole}];
  /* 알림이 떠 있으면 ‘아니’는 그 알림을 두고 한 말이다. 앞서 담은 것은 건드리지 않는다 */
  if(told(pending)&&!x)return pending.kind==='ABOUT'&&y.k==='Q'?answer({quantity:q.v}):y.k==='N'?[{op:'ADD',itemId:y.itemId,name:null,quantity:q?.v??null,choices:choice(y.itemId,os),unsupported:[],said:part}]:null;
  if(pending?.kind==='WHICH'&&x?.k==='N'&&y.k==='N'){const ids=cart.filter(l=>l.itemId===y.itemId&&pending.lineIds.includes(l.lineId)).map(l=>l.lineId);return answer(ids.length?{lineIds:ids,sure:ids.length===1}:{lineIds:[],name:said(...y.s)})}
  if(y.k==='Q'){const l=recent||(cart.length===1?cart[0]:null);return l&&(x?x.k==='Q':last?.addedQuantity>0)?change(l,{},part):null}
  if(x?.k==='N'){
   const own=cart.filter(l=>l.itemId===x.itemId),just=last?.addedQuantity>0,l=own.includes(recent)?recent:own[0];
   /* 엉뚱한 것을 뺐다. 뺀 것을 도로 담고 말한 것을 뺀다. 하나만 뺐으면 하나만 뺀다 */
   const back=just?[]:dropped.filter(d=>d.itemId===x.itemId),out=cart.findLast(l=>l.itemId===y.itemId);
   if(back.length)return !out||q||os.length||y.itemId===x.itemId?null:swapped(back,out,own.length);
   /* 방금 담은 세트 안의 것이 먼저다. 따로 담아 둔 콜라는 그대로 둔다 */
   if(just&&recent&&!own.includes(recent)&&swap(recent))return change(recent,{quantity:null,choices:swap(recent)});
   if(l){if(l.itemId===y.itemId)return null;const to={itemId:y.itemId,choices:choice(y.itemId,os)};return own.length>1&&!(just&&l===recent)?change(l,{...to,lineId:null,ask:own.map(l=>l.lineId)}):change(l,to,l===recent&&just?part:whole)}
   /* 이미 그렇게 고쳤다. 같은 말을 또 해도 그대로 둔다 */
   if(just&&recent?.itemId===y.itemId)return change(recent,{quantity:q&&q.v!==recent.quantity?q.v:null,choices:choice(y.itemId,os)});
   const sets=cart.filter(l=>swap(l)),set=recent&&swap(recent)?recent:sets.length===1?sets[0]:null;if(set)return change(set,{quantity:null,choices:swap(set)});
   if(sets.length)return new Set(sets.map(l=>swap(l)[0].groupId)).size===1?change(sets[0],{quantity:null,choices:swap(sets[0]),lineId:null,ask:sets.map(l=>l.lineId)}):null;
   if(recent&&y.k==='N')for(const g of groups(recent.itemId)){const o=optionsIn(t.slice(...y.s),[g])[0];if(o&&means(g,x)&&recent.options[g.groupId]?.includes(o.optionId))return change(recent,{quantity:null,choices:[{groupId:g.groupId,optionIds:[o.optionId],said:said(...y.s)}]})}
   /* 담지 않은 것을 말고 다른 것을 달라고 했다. “콜라 말고 사이다 하나 주세요” */
   if(y.k==='N'&&(q||wants))return [{op:'ADD',itemId:y.itemId,name:null,quantity:q?.v??null,choices:choice(y.itemId,os),unsupported:[],said:part}];
   return null}
  if(x||!recent||!(last.addedQuantity>0))return null;
  if(recent.itemId===y.itemId)return change(recent,{quantity:q&&q.v!==recent.quantity?q.v:null,choices:choice(y.itemId,os)});
  const c=!q&&swap(recent);return c?change(recent,{choices:c}):change(recent,{itemId:y.itemId,choices:choice(y.itemId,os)})}

 if(['ASK','OFFER'].includes(pending?.kind)){
  /* 대답에 개수를 붙인 말. “세트로 두 개 주세요”, “콜라 하나 주세요”. 따로도 파는 것(콜라)의 개수가 다르면 무엇이 두 개인지 몰라 다시 듣는다 */
  const pick=parts.filter(p=>p.k!=='Q');
  if(pending.kind==='ASK'&&pick.length===1&&Q.length===1&&is(`[NO](?:으로|로|은|는|을|를)?Q만?${ENDS}`)){const g=seed.groups.find(g=>g.groupId===pending.groupId),os=optionsIn(t.slice(...pick[0].s),[g]).filter(o=>pending.optionIds.includes(o.optionId)),v=Q[0].v,same=v===1||held.some(l=>l.quantity===v);
   if(os.length===1)return same||held.length===1&&pick[0].k==='O'?answer({choices:[{groupId:g.groupId,optionIds:[os[0].optionId],said:said(...pick[0].s)}],...(same?{}:{quantity:v})}):[]}
  /* 개수만 고치기. “두 개요”. ‘둘이요’가 고를 것의 이름이면 답이다 */
  if(held.length===1&&Q.length===1&&t.length>Q[0].s[1]-Q[0].s[0]&&new RegExp(`(?:${units})$`).test(t.slice(...Q[0].s))&&!optionsIn(t,groups(held[0].itemId)).length&&is(`Q만?${ENDS}`))return answer({quantity:Q[0].v});
  return null}
 /* 이름 없이 빼 달라는 말. “지금 담은 메뉴 없애 주세요” */
 if(!parts.length){
  const ask=[{op:'REMOVE',lineId:null,name:null,count:null,ask:cart.map(l=>l.lineId),said:whole}];
  if(is(WHAT,JOSA,every(cart.length,sum(cart)),'(?:을|를)?',TAKE)||is('(?:지금까지|이때까지|여태까지|여태)(?:담은|시킨|고른|넣은|주문한)(?:거|것|메뉴|음식)?',JOSA,TAKE)||is('장바구니(?:를|을)?(?:다|전부|모두)?비워(?:줘요?|주세요)?'))return [{op:'CLEAR',said:whole}];
  if(is(WHAT,JOSA,'(?:둘다|셋다)(?:을|를)?',TAKE)||pending?.kind==='ABOUT'&&is('(?:이거|그거|이것|그것|이걸|그걸)?',JOSA,TAKE))return ask;
  if(is(WHAT,JOSA,TAKE))return last?.addedQuantity>0?[{op:'UNDO',said:whole}]:[{op:'REMOVE',lineId:null,name:null,count:null,said:whole}]}
 /* 이름을 말한 빼기. 같은 메뉴가 여러 줄이면 방금 담은 줄, 그것도 아니면 묻는다 */
 const recentOf=ls=>last?.addedQuantity>0&&ls.find(l=>l.lineId===last.lineId),remove=(n,words=whole,q)=>{const own=cart.filter(l=>l.itemId===n.itemId),l=recentOf(own)||(own.length===1?own[0]:null);
  if(!own.length)return cart.some(l=>optionsIn(t.slice(...n.s),groups(l.itemId)).length)?null:{op:'REMOVE',lineId:null,name:said(...n.s),count:null,said:words};
  return {op:'REMOVE',lineId:l?.lineId??null,name:null,count:q&&(!l||q.v<l.quantity)?q.v:null,...(l?{}:{ask:own.map(l=>l.lineId)}),said:words}};
 const LIST='N(?:(?:이랑|랑|하고|과|와|그리고)?N)*',once=N.filter((n,i)=>N.findIndex(m=>m.itemId===n.itemId)===i),every1=every(once.length,cart.filter(l=>N.some(n=>n.itemId===l.itemId)).length);
 /* “콜라 없애 주세요”, “콜라 하나 빼 주세요” */
 if(N.length===1&&!O.length&&Q.length<2&&is(`N${JOSA}(?:Q만?)?${JOSA}${TAKE}`)){const o=remove(N[0],whole,Q[0]);if(o)return [o]}
 /* “콜라 말고 사이다 빼 주세요”. 방금 콜라를 뺐으면 도로 담는다 */
 if(N.length===2&&!O.length&&!Q.length&&is(`N${NOTX}${HEAD}N${JOSA}${TAKE}`)){const back=last?.addedQuantity>0?[]:dropped.filter(d=>d.itemId===N[0].itemId),out=cart.filter(l=>l.itemId===N[1].itemId);
  if(back.length&&out.length===1)return swapped(back,out[0],cart.some(l=>l.itemId===N[0].itemId));const o=remove(N[1],said(N[1].s[0]));return o&&[o]}
 /* “쿠키랑 와플 다 빼 주세요”. 하나라도 어느 줄인지 모르면 해석기에 보낸다 */
 if(N.length&&!O.length&&!Q.length&&is(LIST,JOSA,`(?:${every1}(?:을|를)?)?`,TAKE)){const all=is(LIST,JOSA,every1,'(?:을|를)?',TAKE),os=once.flatMap(n=>{const own=cart.filter(l=>l.itemId===n.itemId);return all&&own.length?own.map(l=>({op:'REMOVE',lineId:l.lineId,name:null,count:null,said:whole})):[remove(n)]});
  return os.every(o=>o&&(!o.ask||os.length===1))?os:null}
 /* 아니라는 말 없이 개수만 고치기. “아, 세 개예요” */
 if(!pending&&recentOf(cart)&&Q.length===1&&parts.length===1&&new RegExp(`(?:${units})$`).test(t.slice(...Q[0].s))&&is('Q만?(?:이에요|예요|이요|요)'))return [{op:'CHANGE',lineId:last.lineId,itemId:null,applyTo:null,quantity:Q[0].v,choices:[],without:[],unsupported:[],said:whole}];
 /* “쿠키만 남기고 다 빼 주세요” */
 if(N.length&&!O.length&&!Q.length&&is(LIST,LEAVE,every(),'(?:을|를)?',TAKE)){const keep=cart.filter(l=>N.some(n=>n.itemId===l.itemId));return keep.length?[{op:'KEEP',lineIds:keep.map(l=>l.lineId),said:whole}]:null}
 return null}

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
     if(w&&!cov&&!['네','예'].includes(w)&&!hints.filler.includes(w)&&!cut.includes(w)&&!/(은|는|이|가|도|고|서|요|랑|하고|에|의|로|면|데|게|만|라|을|를|용|줘)$/.test(w)&&!/[,.!?…]$/.test(b[2]))no(i,`모르는 메뉴일 수 있다 ‘${b[2]} ${pos[j][2]}’`)}}}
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
 /* 빼지 말라는 말, 남기라는 말을 빼라는 말로 듣지 않는다. 물음에 개수를 붙여 대답했으면 흘려듣지 않는다 */
 if(ops.some(o=>['REMOVE','CLEAR','UNDO'].includes(o.op))&&/(?:빼|없애|지우|삭제하|치우)지(?:는|도)?(?:마|말|않)|남기|남겨|놔두|놔둬|냅두|냅둬/.test(t))bad.push('빼지 말라는 말');
 if(pending?.kind==='ASK')for(const o of ops)if(o.op==='ANSWER'&&o.accepted!==false&&!o.quantity&&ops.length===1)for(const n of nums)if(n.v>1&&!(pending.held||[]).some(h=>h.quantity===n.v)&&!names.some(x=>inside(n.s,[x.s]))&&!o.choices.some(c=>span(c.said).some(c=>optionsIn(t.slice(...c),seed.groups).some(x=>touch(n.s,[c[0]+x.s[0],c[0]+x.s[1]])))))bad.push(`빠뜨린 말 ‘${t.slice(...n.s)}’`);
 /* 말했는데 아무 일에도 쓰이지 않은 것이 남으면 안 된다. ‘말고’, ‘아니’로 고쳐 말한 것은 빼고 본다 */
 const left=(s)=>!inside(s,covered)&&!covered.some(c=>touch(c,s))&&!cancelled(s);
 for(const n of names)if(!usedItems.has(n.itemId)&&left(n.s))bad.push(`빠뜨린 말 ‘${t.slice(...n.s)}’`);
 for(const n of nums)if(left(n.s)&&!names.some(x=>inside(n.s,[x.s])))bad.push(`빠뜨린 말 ‘${t.slice(...n.s)}’`);
 const gs=seed.groups.filter(g=>[...usedItems].some(id=>item(id)?.groupIds.includes(g.groupId)));
 for(const o of optionsIn(t,gs))if(left(o.s)&&!names.some(n=>touch(n.s,o.s)))bad.push(`빠뜨린 말 ‘${t.slice(...o.s)}’`);
 /* 모르는 단위로 센 수는 짐작하지 않는다. “두 보따리” */
 {let k=0;const raw=ctx.text.normalize('NFC').split(/\s+/).map(w=>{const s=[k,k+=plain(w).length];return {w:plain(w),s}});raw.forEach((x,i)=>{if(/^[한두세석네넉]$/.test(x.w)&&raw[i+1]&&!(i===0&&x.w==='네'&&names.some(n=>n.s[0]===1))&&!nums.some(n=>n.s[0]===x.s[0])&&!covered.some(c=>touch(c,x.s))&&!/^번/.test(raw[i+1].w))bad.push(`모르는 단위 ‘${x.w} ${raw[i+1].w}’`)})}
 for(const m of t.matchAll(/빼고|빼줘|빼주|없이|없애|지워|삭제|추가/g))if(!(m[0]==='추가'&&nums.some(n=>n.s[1]<=m.index&&m.index-n.s[1]<=2))&&left([m.index,m.index+m[0].length]))bad.push(`빠뜨린 말 ‘${m[0]}’`);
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
  if(a.accepted!==false&&pending.kind==='WHICH'){
   if(!a.lineIds)return retry('NOT_UNDERSTOOD');if(!a.lineIds.length)return tell({topic:'NOT_IN_CART',name:a.name||null});if(a.sure===false)return tell({topic:'WHICH',items:before.filter(l=>a.lineIds.includes(l.lineId)).map(l=>l.itemId),lineIds:a.lineIds,op:pending.op});
   return decide(pending.op.op==='REMOVE'&&!a.quantity&&a.lineIds.length===before.length?[{op:'CLEAR'}]:a.lineIds.map(lineId=>({...pending.op,lineId,...(pending.op.op==='REMOVE'?{name:null,count:a.quantity??pending.op.count??null}:{})})),{...ctx,pending:null})}
  const held=clone(pending.held||[]),now=held[a.index??0];
  /* 물음이 떠 있는데 메뉴나 개수를 고쳐 말했다. 이미 고른 것은 새 메뉴에도 있으면 그대로 둔다 */
  if(a.itemId){const ids=item(a.itemId).groupIds;now.itemId=a.itemId;now.options=Object.fromEntries(Object.entries(now.options).filter(([g])=>ids.includes(g)))}if(a.quantity)now.quantity=a.quantity;
  /* 물어보기 전에 하려던 고치기와, 이어서 답하려던 것을 되살린다 */
  if(a.accepted!==false){for(const st of pending.steps||[]){steps.push(st);const l=cart.find(l=>l.lineId===st.lineId);if(st.op==='REMOVE')l.quantity=0;else if(st.op==='SET_QUANTITY')l.quantity=st.quantity;else if(st.op==='SET_OPTIONS')l.options=st.options;else if(st.op==='CLEAR')cart.length=0}follow.push(...(pending.then||[]))}
  if(pending.kind!=='ASK'){if(a.accepted===null&&!a.choices.length)return retry('NOT_UNDERSTOOD');if(a.accepted===false&&ops.length===1)return tell({topic:'KEPT'});if(a.accepted!==false){now.options=put(now.options,a.choices);fresh.push(...held)}}
  else if(a.accepted===false){if(ops.length===1)return tell({topic:'KEPT'})}
  else{const l=a.itemId||a.index!=null?now:held.find(l=>missing(l)===pending.groupId)||held[0];l.options=put(l.options,a.choices);fresh.push(...held)}}
 else if(ops.some(o=>o.op==='ANSWER'))return retry('STALE_QUESTION');
 const base=fresh.length,change=(l,o)=>{const old=clone(l),recent=last?.lineId===l.lineId&&last.addedQuantity>0&&!itemNames(item(l.itemId)).some(n=>plain(o.said).includes(n)),n=Math.min(o.applyTo??(recent?last.addedQuantity:l.quantity),l.quantity);
   let to={itemId:o.itemId||l.itemId,options:{},quantity:n};const src=item(to.itemId);for(const g in l.options)if(src.groupIds.includes(g))to.options[g]=l.options[g];
   for(const w of o.without)to.options[w.groupId]=(to.options[w.groupId]||[]).filter(x=>!w.optionIds.includes(x));
   to.options=put(to.options,o.choices);if(o.quantity)to.quantity=o.quantity;return {old,n,to}};
 /* 이름을 말하지 않은 ‘빼기’의 대상. 방금 고친 줄이거나 하나뿐인 줄. 방금 몇 개를 뺀 줄이면 남은 것까지 빼지 않고 묻는다 */
 const take=o=>/빼|뺄|없애|지[워울]|삭제|치[워울]|취소/.test(plain(o.said)),alone=()=>!(ctx.dropped||[]).length&&cart.find(l=>l.lineId===last?.lineId)||(cart.length===1?cart[0]:null),which=({ask,...o})=>{const ls=before.filter(l=>!ask||ask.includes(l.lineId));return tell({topic:'WHICH',items:ls.map(l=>l.itemId),...(ls.length?{lineIds:ls.map(l=>l.lineId),op:o.op==='UNDO'?{op:'REMOVE',lineId:null,name:null,count:null}:o}:{})})};
 for(const o of ops){if(stop)break;
  if(o.op==='ADD'){const it=item(o.itemId),cs=o.choices;
   if(!it){const n=plain(o.name),a=seed.alternatives.find(a=>a.names.some(x=>n.includes(plain(x))));if(!a){stop=retry('NOT_UNDERSTOOD',{name:o.name});break}
    const line={itemId:a.itemId,options:put(a.options||{},cs.filter(c=>item(a.itemId).groupIds.includes(c.groupId))),quantity:o.quantity??1};fresh.push(line);offer??={reason:'NOT_SOLD',line}}
   else{const line={itemId:it.itemId,options:put({},cs.filter(c=>it.groupIds.includes(c.groupId))),quantity:o.quantity??1},un=[...o.unsupported,...cs.filter(c=>!it.groupIds.includes(c.groupId)).map(c=>c.said)];
    for(const u of un){const x=near(u,it);if(x)line.options=put(line.options,[x])}fresh.push(line);if(un.length)offer??={reason:'OPTION_UNAVAILABLE',line,unsupported:un}}}
  else if(o.op==='CHANGE'&&/^new_/.test(o.lineId||'')){const l=fresh[base+(+o.lineId.slice(4))-1];if(!l){stop=retry('NOT_UNDERSTOOD');break}const {n,to}=change({...l,lineId:o.lineId},{...o,applyTo:o.applyTo??l.quantity});
   if(hidden(to,o.choices)){offer??={reason:'OPTION_UNAVAILABLE',line:l,unsupported:o.choices.map(c=>c.said)};continue}l.quantity-=n;fresh.push(to);if(!l.quantity)fresh.splice(fresh.indexOf(l),1);if(o.unsupported.length)offer??={reason:'OPTION_UNAVAILABLE',line:to,unsupported:o.unsupported}}
  else if(['CHANGE','MORE','REMOVE'].includes(o.op)){const l=cart.find(l=>l.lineId===o.lineId)||o.op==='REMOVE'&&!o.name&&!o.lineId&&!o.ask&&take(o)&&alone();
   if(!l){stop=o.op==='REMOVE'&&o.name||!cart.length?tell({topic:'NOT_IN_CART',name:o.name||null}):which(o);break}
   if(o.op==='MORE'){l.quantity+=o.count;if(l.quantity>item(l.itemId).maxQuantity){stop=tell({topic:'TOO_MANY'});break}steps.push({op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity})}
   else if(o.op==='REMOVE'){l.quantity=o.count?Math.max(0,l.quantity-o.count):0;steps.push(l.quantity?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity}:{op:'REMOVE',lineId:l.lineId})}
   else{if(o.unsupported.length){stop=tell({topic:'NO_SUCH_OPTION',unsupported:o.unsupported,staffSuggested:true});break}const {n,to}=change(l,o);
    if(hidden(to,o.choices)){stop=tell({topic:'NO_SUCH_OPTION'});break}
    if(o.itemId){steps.push(n<l.quantity?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity-n}:{op:'REMOVE',lineId:l.lineId});l.quantity-=n;fresh.push(to)}
    else{const q=to.quantity;if(o.choices.length||o.without.length){const m=missing(to);if(m){l.quantity-=n;ask??={line:to,groupId:m};fresh.push({...to,_from:l.lineId});steps.push(n<before.find(b=>b.lineId===l.lineId).quantity?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity}:{op:'REMOVE',lineId:l.lineId});continue}
      steps.push({op:'SET_OPTIONS',lineId:l.lineId,options:to.options,...(n<l.quantity?{applyQuantity:n}:{})});if(n<l.quantity){l.quantity-=n;cart.push({...to,quantity:n,lineId:null})}else l.options=to.options}
     if(o.quantity){l.quantity=l.quantity-n+q;steps.push({op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity})}}}}
  else if(o.op==='RESTORE'){const l=cart.find(l=>l.lineId===o.lineId);l.quantity=o.less?Math.max(0,l.quantity-o.less):0;steps.push(l.quantity?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity}:{op:'REMOVE',lineId:l.lineId});fresh.push(...clone(o.lines))}
  else if(o.op==='KEEP'){for(const l of cart)if(!o.lineIds.includes(l.lineId)){l.quantity=0;steps.push({op:'REMOVE',lineId:l.lineId})}}
  else if(o.op==='CLEAR'){if(!cart.length){stop=tell({topic:'NOT_IN_CART',name:null});break}cart.length=0;steps.push({op:'CLEAR'})}
  else if(o.op==='UNDO'){
   /* 방금 담은 것이 없는데 “빼 달라”고 했다. 되돌리면 뺀 것이 도로 담기므로, 하나뿐이면 그것을 빼고 아니면 묻는다 */
   if(!(last?.addedQuantity>0)&&take(o)&&!/취소/.test(o.said)){const l=cart.length&&alone();if(!l){stop=cart.length?which(o):tell({topic:'NOT_IN_CART',name:null});break}l.quantity=0;steps.push({op:'REMOVE',lineId:l.lineId});continue}
   if(!last){stop=which(o);break}if(ops.length===1)undo=true;const l=cart.find(l=>l.lineId===last.lineId);if(l&&last.addedQuantity){l.quantity-=last.addedQuantity;if(!undo)steps.push(l.quantity>0?{op:'SET_QUANTITY',lineId:l.lineId,quantity:l.quantity}:{op:'REMOVE',lineId:l.lineId})}else if(!undo){stop=retry('NOT_UNDERSTOOD');break}}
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
export function resolve(ops,ctx){const list=followOps(ctx)||quickOps(ctx)||ops,why=list.length?checkOps(list,ctx):[],r=why.length?{next:'RETRY',reason:'LOW_CONFIDENCE',why,cart:clone(ctx.cart||[])}:decide(list,ctx);
 if(r.next!=='RETRY'||!ctx.similar||ctx.pending&&!told(ctx.pending))return r;const line={itemId:ctx.similar,options:{},quantity:1};return {next:'OFFER',reason:'HEARD_SIMILAR',offerItem:line.itemId,offerOptions:{},held:[line],cart:r.cart}}
