// 후보는 페이지 좌표로 계산하고 거리 판단에만 화면 배율을 적용한다.
export function snapMove(box,others,delta,page,{scale=1,locked,alt=false,previous,settings={}}={}) {
  const result={...delta,guides:[],held:{}};
  if(alt || (settings.snap===false && settings.guides===false))return result;
  for(const axis of ['x','y']){
    if(axis===locked)continue;
    const [lo,hi,cross,end,other]=axis==='x'?['left','right','top','bottom','y']:['top','bottom','left','right','x'];
    const from=box[lo],size=box[hi]-from,mid=from+size/2;
    const distance=move=>Math.abs(move-delta[axis])*scale;
    const held=previous?.held?.[axis];
    let best,keep=false;
    function offer(move,guide){
      if(keep)return;
      if(held && move===held.move && distance(move)<=10 && Boolean(guide.gaps)===Boolean(held.gaps)){
        best={axis,move,...guide};
        keep=true;
        return;
      }
      if(distance(move)>12 || (best && distance(best.move)<=distance(move)))return;
      if(from+move < -1e-6 || box[hi]+move > page[axis]+1e-6)return;
      best={axis,move,...guide};
    }
    if(settings.center!==false)offer(page[axis]/2-mid,{value:page[axis]/2});
    if(settings.edges!==false){
      offer(-from,{value:0});
      offer(page[axis]-box[hi],{value:page[axis]});
    }
    if(settings.objects!==false)for(const target of others){
      const center=(target[lo]+target[hi])/2;
      offer(center-mid,{value:center,target});
      for(const side of [lo,hi])offer(target[side]-box[side],{value:target[side],target});
    }
    if(settings.spacing!==false){
      const row=others.filter(o=>o[end]>box[cross]+delta[other] && o[cross]<box[end]+delta[other])
        .sort((a,b)=>a[lo]-b[lo]);
      // 끝에 이어 놓거나 중간에 끼울 때 모두, 인접한 상자 사이의 실제 빈 거리를 맞춘다.
      for(let i=1;i<row.length;i++){
        const a=row[i-1],b=row[i],gap=b[lo]-a[hi];
        if(gap<=0)continue;
        const half=(gap-size)/2;
        if(half>0)offer(a[hi]+half-from,{gaps:[[a[hi],a[hi]+half],[b[lo]-half,b[lo]]]});
        if(i===1 || row[i-2][hi]<=a[lo]-gap-size)
          offer(a[lo]-gap-size-from,{gaps:[[a[lo]-gap,a[lo]],[a[hi],b[lo]]]});
        if(i+1===row.length || row[i+1][lo]>=b[hi]+gap+size)
          offer(b[hi]+gap-from,{gaps:[[a[hi],b[lo]],[b[hi],b[hi]+gap]]});
      }
    }
    if(!best)continue;
    const snapped=settings.snap!==false && (keep || distance(best.move)<=6);
    if(snapped){
      result[axis]=best.move;
      result.held[axis]=best;
    }
    if(settings.guides!==false)result.guides.push({...best,snapped});
  }
  return result;
}
