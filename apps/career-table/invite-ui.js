// Shared by the main app and the standalone activity. Render player text as text.
function senderProfile({name,badge}){
  const profile=document.createElement('div');
  profile.className='inviter-profile';
  profile.style.cssText='display:grid;min-width:0;justify-items:center;align-content:center;gap:7px';
  const ring=document.createElement('div');
  ring.setAttribute('aria-hidden','true');
  ring.style.cssText='width:62px;height:62px;box-sizing:border-box;padding:2px;border-radius:50%;background:linear-gradient(35deg,#ffb553 10%,#ef5785 48%,#ae67e8 90%)';
  const disc=document.createElement('div');
  disc.style.cssText='width:100%;height:100%;box-sizing:border-box;display:grid;place-items:center;border-radius:50%;border:3px solid var(--yffm-bg-surface-1,#111827);background:var(--yffm-bg-surface-2,#243044);font-size:17px;font-weight:650';
  const label=document.createElement('span');
  label.style.cssText='max-width:100%;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:13px;font-weight:600;line-height:1.4';
  label.title=label.textContent=name;
  const fallback=()=>{disc.textContent=Array.from(name||'经理').slice(0,2).join('')};
  fallback();
  if(/^\/cosmetic\/(club|country|llm)\/[a-z0-9-]+$/.test(badge)){
    const img=document.createElement('img');
    img.alt='';img.width=38;img.height=38;img.style.cssText='display:block;width:38px;height:38px;object-fit:contain';
    img.onload=()=>disc.replaceChildren(img);
    img.onerror=fallback;
    img.src=new URL('.'+badge,import.meta.url).href;
  }
  ring.append(disc);profile.append(ring,label);
  return profile;
}

export function watchInvites({identity,request,accepted,stats=()=>{},onInvite=()=>{}}){
  let active='',node=null,key='',busy=false,timer,stopped=false;
  function clear(){node?.remove();node=null;key=''}
  async function poll(){
    const who=identity();
    if(active!==who){clear();active=who}
    try{
      if(!who||busy||document.hidden)return;
      const result=await request('activity');
      if(identity()!==who||stopped||busy)return;
      stats(result.daily);
      const invite=result.invites[0];
      if(!invite){clear();return}
      const mount=[...document.querySelectorAll('dialog[open]')].at(-1)||document.body;
      if(key===invite.id&&node?.parentNode===mount)return;
      clear();key=invite.id;
      node=document.createElement('aside');
      node.setAttribute('aria-label','猜球员邀请');node.setAttribute('aria-live','polite');
      node.style.cssText='position:fixed;bottom:max(16px,env(safe-area-inset-bottom));right:16px;width:min(316px,calc(100vw - 32px));box-sizing:border-box;border:1px solid var(--yffm-border-subtle,#273244);border-radius:var(--yffm-radius-lg,10px);padding:18px;color:var(--yffm-text-primary,#f8fafc);background:var(--yffm-bg-surface-1,#111827);box-shadow:var(--yffm-shadow-modal,0 12px 32px #0005);z-index:2147483646;font:500 14px/1.55 Inter,"PingFang SC","HarmonyOS Sans SC","Noto Sans SC","Microsoft YaHei",sans-serif';
      const title=document.createElement('strong'),msg=document.createElement('p');
      const notice=document.querySelector('#release-notice');
      const ref=notice?.querySelector('.release-history-body li, .release-history-body dd')||notice?.querySelector('.release-history-body');
      if(ref){
        const style=getComputedStyle(ref);
        for(const k of ['fontFamily','fontSize','lineHeight','fontWeight','letterSpacing','color'])msg.style[k]=style[k];
        node.style.fontFamily=style.fontFamily;
      }
      msg.style.margin='8px 0 16px';msg.style.overflowWrap='anywhere';title.style.fontSize='16px';
      const layout=document.createElement('div'),copy=document.createElement('div'),actions=document.createElement('div');
      layout.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) minmax(64px,29%);gap:12px;align-items:center';
      actions.style.cssText='display:flex;gap:8px';
      copy.style.minWidth='0';
      title.textContent='猜球员 · 对战邀请';
      msg.append('邀请你加入对战',document.createElement('br'),'题库 · '+invite.pool);
      copy.append(title,msg,actions);layout.append(copy,senderProfile(invite));node.append(layout);
      for(const yes of [true,false]){
        const btn=document.createElement('button');btn.type='button';btn.textContent=yes?'接受':'拒绝';
        btn.className=yes?'button primary':'button secondary';
        btn.style.cssText='min-height:38px;width:72px;min-width:0;padding:0;cursor:pointer';
        if(!notice)btn.style.cssText+=';border-radius:6px;font:600 14px system-ui;color:'+(yes?'#071b22':'#f8fafc')+';background:'+(yes?'#00b894':'#253247');
        btn.onclick=async()=>{
          if(busy||identity()!==who)return;
          busy=true;
          try{const reply=await request(yes?'acceptInvite':'declineInvite',{inviteId:invite.id});clear();if(yes&&identity()===who)await accepted(reply)}
          catch(e){msg.textContent=e.message}
          finally{busy=false}
        };actions.append(btn);
      }
      Object.assign(node.style,{top:'auto',left:'auto',margin:'0'});
      mount.append(node);
      if(node.showPopover){node.popover='manual';node.showPopover()}
      onInvite(invite);
    }catch{}finally{if(!stopped)timer=setTimeout(poll,3000)}
  }
  poll();return ()=>{stopped=true;clearTimeout(timer);clear()};
}

export function installMain(getAccount,notify,refresh=()=>{}){
  let dialog,owner,opening=false;
  const id=()=>getAccount()?.profile?.id;
  async function request(action,data={}){
    const account=getAccount();
    const reply=await fetch('/api/versus/mini-game',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({playerId:account.profile.id,accountToken:account.accountToken,action,...data}),signal:AbortSignal.timeout(9000)});
    const body=await reply.json();
    if(!reply.ok||body.error)throw Error(body.error||'活动暂不可用');
    if(account.profile.id!==id())throw Error('账号已切换');
    return body;
  }
  function open(reply){
    if(dialog)return;
    owner=id();
    if(sessionStorage.ctEmbedOwner!==owner)delete sessionStorage.ctEmbedRoom;
    sessionStorage.ctEmbedSession=reply.session;sessionStorage.ctEmbedOwner=owner;
    if(reply.code)sessionStorage.ctEmbedRoom=reply.code;
    dialog=document.createElement('dialog');dialog.setAttribute('aria-label','猜球员');
    dialog.style.cssText='width:min(1200px,100vw);height:96dvh;max-width:100vw;max-height:100dvh;border:1px solid rgba(148,163,184,0.22);padding:0;background:#0B0F17;color:#F8FAFC;border-radius:14px;margin:auto;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,0.65)';
    const bar=document.createElement('div');
    bar.style.cssText='height:46px;padding:0 14px;display:flex;align-items:center;justify-content:space-between;background:#111827;border-bottom:1px solid rgba(148,163,184,0.18)';
    const back=document.createElement('button');back.textContent='← 返回 YFFM';back.type='button';
    back.style.cssText='height:32px;padding:0 12px;border-radius:6px;border:1px solid rgba(148,163,184,0.28);background:#1E293B;color:#F8FAFC;font:600 13px/1 Inter,"PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer';
    back.onclick=()=>dialog.close();
    const badge=document.createElement('span');badge.textContent='猜球员 · 限时活动';
    badge.style.cssText='font:700 12px/1 Inter,"PingFang SC","Microsoft YaHei",sans-serif;color:#10B981;padding:4px 10px;border-radius:999px;border:1px solid rgba(16,185,129,0.4);background:rgba(16,185,129,0.14)';
    bar.append(back,badge);
    const frame=document.createElement('iframe');frame.title='猜球员 · 限时活动';frame.src='/mini-game/';frame.style.cssText='display:block;border:0;width:100%;height:calc(100% - 46px)';
    dialog.append(bar,frame);document.body.append(dialog);dialog.onclose=()=>{dialog.remove();dialog=null;delete sessionStorage.ctEmbedSession;if(id()===owner)refresh()};dialog.showModal();
  }
  document.addEventListener('click',async e=>{
    if(!e.target.closest?.('[data-mini-game]')||opening||dialog)return;
    opening=true;
    try{open(await request('open'))}catch(e){notify(e.message)}finally{opening=false}
  });
  watchInvites({identity:()=>{if(dialog&&id()!==owner)dialog.close();return !dialog&&id()},request,accepted:open});
}
