// One purchase is one receipt. Amounts stay in integer fen until the ledger boundary.
((W)=>{
  'use strict';
  const {el,btn,input,field,select,check,heading,note,people,pick,chat,chats,names,data,uid,save,notice,close,icon,action,section,emptyState}=W;
  const page=(view,...args)=>W.workspace('receipts',view,...args);
  const money=n=>'¥'+(n/100).toFixed(2);
  const spaces=()=>[...new Set(getCoupleSpaces().map(s=>s.charId).filter(id=>chat(id)))];
  const sum=items=>items.reduce((n,i)=>n+i.fen*i.qty,0);
  function line(name,count,price){
    const p=String(price).trim(),qty=Number(count);
    if(!String(name).trim()||!Number.isSafeInteger(qty)||qty<1||!/^\d+(?:\.\d{1,2})?$/.test(p))
      throw Error('请检查商品名称、正整数数量和单价。单价最多两位小数。');
    const [yuan,part='']=p.split('.'),fen=Number(yuan)*100+Number(part.padEnd(2,'0'));
    if(!Number.isSafeInteger(fen*qty))throw Error('金额过大，请重新填写。');
    return {name:String(name).trim(),qty,fen};
  }
  function text(r){return r.date+' · '+r.store+'\n'+r.items.map(x=>x.name+' × '+x.qty+'　'+money(x.qty*x.fen)).join('\n')+'\n合计 '+money(sum(r.items));}
  function validate(r){
    if(!r.items.length||sum(r.items)<=0||!Number.isSafeInteger(sum(r.items)))throw Error('请填写商品，合计金额需要大于零。');
    if(!r.store||!r.date)throw Error('请填店名和日期。');
    if(r.owner&&!chat(r.owner))throw Error('请先选择角色。');
    if(r.spaces.some(id=>!spaces().includes(id)||(r.owner&&id!==r.owner)))throw Error('情侣空间已变更，请重新选择。');
    if(r.readers.some(id=>!chat(id)))throw Error('请重新选择可见角色。');
  }
  async function commit(list){
    list.forEach(validate);
    const previous=data.receipts.slice(),undo=[];
    try{
      for(const r of list){
        const old=data.receipts.find(x=>x.id===r.id);
        if(old) data.receipts[data.receipts.indexOf(old)]=r;else data.receipts.unshift(r);
        for(const id of new Set([...(old?.spaces||[]),...r.spaces])){
          const key='coupleFinance_'+id;
          undo.push([key,localStorage.getItem(key)]);
          upsertReceiptInLedger(id,r,r.spaces.includes(id),text(r),sum(r.items));
        }
      }
      await save();
    }catch(err){
      data.receipts=previous;
      for(const [k,v] of undo.reverse()){if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v);}
      throw err;
    }
  }
  function newReceipt(open){
    const button=btn('',open,'pw-cover pw-new-receipt');
    const art=el('span','pw-illustration');
    art.setAttribute('aria-hidden','true');
    // The artwork is static. Shop and item names always go through el() as text.
    art.innerHTML=`<svg viewBox="0 0 180 150" fill="none" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="91" cy="125" rx="62" ry="8" fill="#317c65" opacity=".14"/>
      <g stroke="#20594e" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" transform="rotate(-7 90 75)">
        <path d="M38 61 51 40q3-5 10-5h69q8 0 11 7l9 25v34q0 10-10 10H52q-14 0-14-13Z" fill="#5bb69c"/>
        <path d="M39 62 51 40q3-5 10-5h69q8 0 11 7l8 22" fill="#a2e2c8"/>
        <rect x="35" y="58" width="115" height="49" rx="13" fill="#78ceaf"/>
        <path d="M65 48h59" stroke-width="5.5"/>
        <path d="M71 48V21q0-6 7-6h47q-6 2-6 9v24" fill="#fffdf5"/>
        <path d="M119 28h13q1-13-7-13-6 0-6 9Z" fill="#d5e5d8"/>
        <path d="M81 26h19m-19 7h12m12 0h4" opacity=".55"/>
        <path d="M46 72h82" stroke-width="7"/>
        <circle cx="139" cy="72" r="3.7" fill="#ffd58c"/>
        <path d="M137 86h4m-4 6h4" stroke-width="2"/>
        <path d="M53 72h68l-3 32q-2 20-18 30l-6-5-6.5 4-6-5-7 4-6-5-7 4-6-5-7 4-6-5-9 3q16-13 17-32Z" fill="#fffdf6"/>
        <path d="M62 84h21m16 0h10M61 92h28m9 0h10M57 108h16m12 0h17" stroke-width="2.8"/>
        <path d="m58 100 49 1" stroke-width="1.8" stroke-dasharray="2 4" opacity=".65"/>
        <path d="m54 114-2 4m6-4-2 4m6-4-2 4m8-4-2 4m7-4-2 5m6-5-2 5m8-5-2 5m8-5-2 5m6-5-2 5" stroke-width="1.6" opacity=".65"/>
      </g>
      <path d="M37 17Q38 29 50 30 38 32 37 43 35 32 24 30 35 29 37 17Z" fill="#ffcb74" stroke="#25594b" stroke-width="2" stroke-linejoin="round"/>
      <path d="M157 26v11m-5.5-5.5h11M15 85v10m-5-5h10" stroke="#31866e" stroke-width="2.8" stroke-linecap="round"/>
      <circle cx="18" cy="53" r="3" fill="#66bda2"/><circle cx="169" cy="99" r="3.5" fill="#f5ba63"/>
    </svg>`;
    button.append(el('span','pw-plus','＋ '),el('span','pw-cover-label','记一张小票'),art);
    return button;
  }
  function editor(existing,back,mode='self',fromPhone=false){
    const user=mode==='self',day=mode==='day';
    const main=page('editor',existing?'小票联动':user?'记一张小票':day?'生成一天的小票':'生成一次购物',back);
    const owner=select({'':'选择角色',...Object.fromEntries(chats().map(c=>[c.id,c.name]))},existing?.owner||'');
    const date=input('日期',existing?.date||W.date(),'date'),store=input('店名或购物场景');
    const list=el('div','pw-items'),total=el('strong','pw-total');
    const lines=[];
    function items(){return lines.map(([n,q,p])=>line(n.value,q.value,p.value));}
    function update(){
      try{
        total.replaceChildren(el('span','','合计 '),money(sum(items())));
        total.classList.remove('pw-incomplete');
      }catch{
        total.textContent='请补全商品明细';
        total.classList.add('pw-incomplete');
      }
    }
    function add(){
      const n=input('商品'),q=input('数量',1,'number'),p=input('单价','','number');
      q.min=1;p.min=0;p.step='0.01';p.inputMode='decimal';
      const fields=[n,q,p];lines.push(fields);
      const remove=btn('−',()=>{if(lines.length===1)return notice('至少保留一件商品');lines.splice(lines.indexOf(fields),1);box.remove();update();},'pw-danger');
      remove.setAttribute('aria-label','移除商品');
      const box=el('div','pw-line',...fields,remove);box.oninput=update;list.append(box);update();
    }
    if(existing)main.append(ticket(existing));
    else{
      if(!user)main.append(field('消费人',owner));
      main.append(field('购物日期',date));
      if(user){
        add();
        const labels=el('div','pw-line-labels',el('span','','商品'),el('span','','数量'),el('span','','单价（元）'));
        main.append(field('店名',store),labels,list,btn('＋ 添加商品',add,'pw-add'),total);
      }else main.append(el('div','pw-hint',icon(day?'calendar':'basket'),note('根据角色人设、记忆和最近的聊天生成购物明细，核对后再保存。')));
    }
    const coupling=check('同步到情侣空间记账',existing?.spaces.length);
    const area=el('div','pw-options');let targets;
    function redraw(){
      const ids=spaces().filter(id=>user||id===owner.value);
      targets=pick(ids.map(id=>[id,chat(id).name]),existing?.spaces||[]);
      area.replaceChildren(note(user?'只记入你勾选的空间，计入你的支出。':'只计入该角色自己的支出。'),targets);
      area.hidden=!coupling.box.checked;
    }
    redraw();coupling.box.onchange=redraw;owner.onchange=redraw;
    const phone=check(user?'在 My Phone 显示':'在角色手机显示',existing?.phone??fromPhone);
    const readers=people(existing?.readers);
    const reply=select({phone:'在 My Phone 回复',chat:'在单聊回复'},existing?.reply||'phone');
    const access=el('div','pw-options',heading('允许哪些角色查看'),readers,field('自然查看时',reply));
    phone.box.onchange=()=>access.hidden=!phone.box.checked;
    phone.box.onchange();
    main.append(section('联动','link'),coupling,area,phone);
    if(user)main.append(access);
    const preview=el('div','pw-preview');
    const submit=btn(existing?'保存联动':user?'保存小票':'生成并核对',async()=>{
      const links=()=> {
        const ids=coupling.box.checked?targets.ids():[];
        if(coupling.box.checked&&!ids.length)throw Error('请选择要同步的情侣空间。');
        return {spaces:ids,phone:phone.box.checked,readers:user&&phone.box.checked?readers.ids():[],reply:reply.value};
      };
      const opts=links();
      if(!date.value)throw Error('请先填写日期。');
      if(existing||user){
        const r=existing?{...existing,...opts}:{id:uid(),owner:'',date:date.value,store:store.value.trim(),items:items(),created:Date.now(),...opts};
        await commit([r]);detail(r,back);return;
      }
      const c=chat(owner.value),dayKey=date.value;
      if(!c)throw Error('请先选择消费人。');
      preview.replaceChildren(note('正在生成购物明细…'));
      try{
        const result=await W.ask('模拟该角色在指定日期的'+(day?'全天购物，按购物次数分开':'一次购物')+'。只返回 JSON 对象 {"receipts":[{"store":"店名","items":[{"name":"商品","qty":1,"price":12.50}]}]}。金额为元，数量为正整数。',{...await W.context(c),购物日期:dayKey},c,'购物小票');
        if(!Array.isArray(result?.receipts)||!result.receipts.length)throw Error('没有收到购物明细，请重试。');
        const records=(day?result.receipts:result.receipts.slice(0,1)).map(r=>({id:uid(),owner:c.id,date:dayKey,store:String(r.store||'').trim(),created:Date.now(),
          items:r.items.map(x=>line(x.name||'',x.qty,x.price)),...opts}));
        records.forEach(validate);
        preview.replaceChildren(heading(c.name+' · 待保存'),...records.map(ticket),btn('确认保存',async()=>{
          if(c.id!==owner.value||dayKey!==date.value)throw Error('角色或日期已更改，请重新生成。');
          await commit(records.map(r=>({...r,...links()})));back();notice('已保存 '+records.length+' 张小票');
        },'pw-primary'));
        preview.scrollIntoView({block:'start'});
      }catch(err){preview.replaceChildren();throw err;}
    },'pw-primary');
    main.append(submit,preview);
  }
  function ticket(r){
    const slip=el('article','pw-ticket',
      el('div','pw-stamp',icon('bag')),heading(r.store),note(r.date+' · '+(r.owner?names([r.owner]):'我')),
      el('div','pw-purchases',...r.items.map(i=>el('div','pw-purchase',
        el('span','',i.name),el('small','',money(i.fen)+' × '+i.qty),el('b','',money(i.qty*i.fen))))),
      el('strong','pw-total',el('span','','合计 '),money(sum(r.items))),
      el('div','pw-barcode'));
    return el('div','pw-paper',slip);
  }
  function syncRow(symbol,title,status){
    return el('div','pw-sync',icon(symbol),el('span','',title),el('span',status?'pw-synced':'',status||'未同步'));
  }
  function detail(r,back){
    const go=()=>detail(data.receipts.find(x=>x.id===r.id),back);
    const main=page('detail','购物小票',back,action('link','联动',()=>editor(r,back,r.owner?'once':'self')));
    main.append(ticket(r),syncRow('heart','情侣空间',names(r.spaces)),
      syncRow('phone',r.owner?'角色手机':'My Phone',r.phone?'已同步':''));
    if(r.phone&&!r.owner)W.responses(main,r,go);
    if(!r.owner)for(const id of r.spaces){
      const c=chat(id);if(!c)continue;
      const ledger=()=>JSON.parse(localStorage.getItem('coupleFinance_'+id)||'[]');
      const item=ledger().find(i=>i.id==='receipt_'+r.id);
      if(!item)continue;
      main.append(heading(c.name+' · 情侣空间'),...(item.comments||[]).map(a=>note((a.author==='char'?c.name:'我')+' · '+a.content)),
        btn('让TA看看这笔账',async button=>{
          const result=await generateCoupleSpaceFinanceComment(c,{itemId:item.id,itemTitle:item.title,itemType:'expense',itemAmount:item.amount,itemNote:item.note});
          const list=ledger(),entry=list.find(i=>i.id===item.id);
          if(!entry||!spaces().includes(id))return;
          const content=typeof result==='string'?result:result?.comment;
          if(!content)throw Error('未收到评论，请重试。');
          (entry.comments||=[]).push({author:'char',content,timestamp:Date.now(),realDates:{timestamp:Date.now()}});
          localStorage.setItem('coupleFinance_'+id,JSON.stringify(list));if(button.isConnected)go();
        }));
    }
  }
  function entry(r,back){
    const b=btn('',()=>detail(r,back),'pw-entry');
    const who=r.owner?names([r.owner]):'我';
    const summary=el('small','',r.date+' · '+who+' · ',el('span','pw-count',r.items.length+' 种商品'));
    if(W.$('phone-works').dataset.workspace==='receipts')b.append(el('span','pw-store',icon('receipt')));
    b.append(el('div','',r.store,summary),el('strong','',money(sum(r.items))));
    return b;
  }
  async function receipts(scope='all',id){
    await W.init();
    const go=()=>receipts(scope,id);
    const main=page('home',scope==='character'?'TA 的购物小票':'购物小票',close);
    if(scope!=='character')main.append(newReceipt(()=>editor(null,go,'self',scope==='mine')));
    if(scope==='all'){
      const once=action('basket','一次购物',()=>editor(null,go,'once'));
      const day=action('calendar','一整天',()=>editor(null,go,'day'));
      for(const b of [once,day])b.append(icon('next'));
      main.append(section('为角色生成'),el('div','pw-shopping-options',once,day));
    }
    const list=data.receipts.filter(r=>scope==='all'||(r.phone&&(scope==='mine'?!r.owner:r.owner===id)));
    main.append(section('小票记录'),...(list.length?list.map(r=>entry(r,go)):[emptyState('receipt','这里还没有小票。')]));
  }
  Object.assign(W,{receipts:W.safe(receipts),receiptEntry:entry,receiptText:text,receiptSum:sum,receiptLine:line,commitReceipts:commit});
})(window.PhoneWorks);
