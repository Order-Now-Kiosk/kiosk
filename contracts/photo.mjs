/* 고른 것에 맞는 사진. 서버·앱·키오스크가 같은 그림을 그려야 한다.
   photoLayers(메뉴판, 상품 번호, 고른 것) → 뒤에서 앞으로 겹칠 사진 [{photoId, url400, url1200, cupHeightMm}, …] */
const met=(when,options,item)=>when.every(w=>!item.groupIds.includes(w.groupId)||(options[w.groupId]||[]).some(o=>w.optionIds.includes(o)));
export function photoLayers(catalog,itemId,options={}){
 const item=catalog.items.find(i=>i.itemId===itemId),photo=id=>catalog.photos.find(p=>p.photoId===id);if(!item)return [];
 const layers=item.photoWhen.find(w=>met(w.when,options,item))?.layers||(item.photoId?[{photoId:item.photoId}]:[]);
 return layers.map(l=>{if(l.photoId)return photo(l.photoId);
  const g=catalog.groups.find(g=>g.groupId===l.groupId),o=g.options.find(o=>(options[l.groupId]||[]).includes(o.optionId))||g.options[0];return photo(o.photoId)}).filter(Boolean);
}
/** 한 줄에 놓인 컵의 높이 비율. 가장 큰 컵이 1. 높이를 모르면 1 */
export const cupScale=(photos,p)=>p.cupHeightMm?p.cupHeightMm/Math.max(...photos.map(x=>x.cupHeightMm||0)):1;
