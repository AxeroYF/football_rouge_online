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

export function installMain(getAccount,navigate,refresh=()=>{}){
  let template;
  const id=()=>getAccount()?.profile?.id;
  async function request(action,data={}){
    const account=getAccount();
    const reply=await fetch('/api/versus/mini-game',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({playerId:account.profile.id,accountToken:account.accountToken,action,...data}),signal:AbortSignal.timeout(9000)});
    const body=await reply.json();
    if(!reply.ok||body.error)throw Error(body.error||'活动暂不可用');
    if(account.profile.id!==id())throw Error('账号已切换');
    return body;
  }

  const page=()=>document.querySelector('yffm-guess-player');
  const url=file=>new URL(file,import.meta.url).href;
  function remember(reply){
    if(sessionStorage.ctEmbedOwner!==id())delete sessionStorage.ctEmbedRoom;
    sessionStorage.ctEmbedOwner=id();
    sessionStorage.ctEmbedSession=reply.session;
    if(reply.code)sessionStorage.ctEmbedRoom=reply.code;
  }
  function loadTemplate(){
    return template ??= fetch(url('./'),{signal:AbortSignal.timeout(9000)}).then(async res=>{
      if(!res.ok) throw Error('活动页面加载失败');
      const parsed=new DOMParser().parseFromString(await res.text(),'text/html');
      const body=parsed.body;
      if(!body.querySelector('#panel')) throw Error('活动页面不完整');
      body.querySelectorAll('script, #theme-toggle, .brand-mark, .brand-text').forEach(el=>el.remove());
      body.querySelector('.brand').textContent='猜球员';
      return body;
    }).catch(e=>{template=null;throw e});
  }
  class GuessPlayerPage extends HTMLElement {
    constructor(){super();this.attachShadow({mode:'open'})}
    connectedCallback(){this.start()}
    async start(reply){
      this.dispose?.();this.dispose=null;
      this.observer?.disconnect();
      const owner=this.owner=id(), run=this.run=Symbol();
      const current=()=>this.isConnected && this.run===run && owner && id()===owner;
      const root=this.shadowRoot;
      root.textContent='正在读取猜球员…';
      try {
        const [auth,body,{mountGame}]=await Promise.all([reply||request('open'),loadTemplate(),import('./client.js')]);
        if(!current())return;
        const html=document.createElement('html');
        const syncTheme=()=>{html.dataset.theme=document.documentElement.dataset.leagueTheme==='light'?'light':'dark'};
        this.observer=new MutationObserver(syncTheme);
        this.observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-league-theme']});
        syncTheme();
        html.append(document.importNode(body,true));
        const css=document.createElement('link');
        css.rel='stylesheet';css.href=url('./style.css');
        const loaded=new Promise((resolve,reject)=>{
          css.onload=resolve;css.onerror=()=>reject(Error('活动样式加载失败'));
        });
        root.replaceChildren(css);
        await loaded;
        if(!current())return;
        remember(auth);
        root.append(html);
        this.dispose=mountGame(root,()=>this.start());
      } catch(e) {
        if(!current())return;
        const retry=document.createElement('button');retry.textContent='重试';retry.onclick=()=>this.start();
        root.replaceChildren('活动加载失败。'+e.message+' ',retry);
      }
    }
    disconnectedCallback(){
      this.run=null;
      this.observer?.disconnect();
      this.dispose?.();this.dispose=null;
      this.shadowRoot.replaceChildren();
      if(sessionStorage.ctEmbedOwner===this.owner)delete sessionStorage.ctEmbedSession;
      if(id()===this.owner)queueMicrotask(()=>{if(id()===this.owner&&!page())refresh()});
    }
  }
  customElements.define('yffm-guess-player',GuessPlayerPage);
  watchInvites({identity:()=>!page()?.dispose && id(),request,accepted:async reply=>{
    remember(reply);
    if(page())await page().start(reply);
    else await navigate();
  }});
}
