import {showBoardImport} from './lineup-import-preview.js';

export function createLineupTransfer({open,close,flush,post,scope,expected,applied,toast}){
  const shell=(title,body)=>open('<header><h2>'+title+'</h2><button type="button" class="icon-button" data-close-league-dialog aria-label="关闭">×</button></header><div class="board-transfer">'+body+'<p data-status role="status"></p></div>','league-lineup-share-dialog');
  const button=(text,attr)=>'<button type="button" class="button secondary" '+attr+'>'+text+'</button>';
  const history='team/lineup-share/backups';
  return {
    async exportBoard(){
      const key=scope(),dialog=shell('保存全赛事战术','<p>保存全部阵容、三阶段战术，以及联赛、杯赛和友谊赛绑定。</p><input data-code readonly aria-label="全赛事备份码" hidden>'+button('复制备份码','data-copy hidden'));
      const status=dialog.querySelector('[data-status]'),input=dialog.querySelector('input'),copy=dialog.querySelector('[data-copy]');
      status.textContent='正在保存…';
      try{
        await flush();if(!dialog.isConnected||key!==scope())return;
        const {lineupShare}=await post('team/lineup-share/export',{format:'YFS2',...expected()});
        if(!dialog.isConnected||key!==scope())return;
        input.value=lineupShare.code;input.hidden=false;copy.hidden=false;
        status.textContent='已保存 '+lineupShare.count+' 套方案，可在「导入 → 我的备份」找回。';
        copy.onclick=async()=>{
          try{await navigator.clipboard.writeText(input.value);status.textContent='备份码已复制。';}
          catch{input.focus();input.select();status.textContent='已选中备份码，可手动复制。';}
        };
      }catch(error){status.textContent=error.message;}
    },
    async importBoard(){
      const key=scope(),dialog=shell('导入阵容与战术','<label>我的备份<select data-history><option value="">选择已保存的全赛事备份</option></select></label><label>备份码或 AI 战术码<textarea rows="3" maxlength="131072" placeholder="YFS2、YFT2、YFT1 或旧版 9 位码"></textarea></label><label>或读取方案文件<input type="file" accept=".json,.txt"></label><div data-preview></div><footer>'+button('预览方案','data-inspect')+button('确认应用','data-apply hidden')+'</footer>');
      const $=s=>dialog.querySelector(s),select=$('select'),input=$('textarea'),file=$('input'),inspect=$('[data-inspect]'),apply=$('[data-apply]'),preview=$('[data-preview]'),status=$('[data-status]');
      let revision=0,signature='',busy=false;
      const current=()=>dialog.isConnected&&key===scope();
      function reset(){
        revision++;signature='';preview.replaceChildren();apply.hidden=true;inspect.disabled=!input.value.trim();status.textContent='';
      }
      input.oninput=reset;select.onchange=()=>{input.value=select.value;reset();};
      file.onchange=async()=>{
        const f=file.files[0];if(!f)return;input.value='';reset();const rev=revision;
        try{if(f.size>131072)throw new Error('文件最大为 128 KiB');const value=await f.text();if(rev===revision){input.value=value;reset();}}
        catch(e){status.textContent=e.message;}finally{file.value='';}
      };
      inspect.onclick=async()=>{
        reset();const rev=revision,code=input.value;inspect.disabled=true;status.textContent='正在匹配本队可用球员…';
        try{
          await flush();if(!current()||revision!==rev)return;
          const {result}=await post('ai-manager/preview',{code});
          if(!current()||revision!==rev)return;
          signature=result.signature;showBoardImport(preview,result);apply.hidden=false;status.textContent='请核对赛事绑定、首发和补位。';
        }catch(e){if(revision===rev)status.textContent=e.message;}
        finally{if(rev===revision)inspect.disabled=false;}
      };
      apply.onclick=async()=>{
        if(!signature||busy)return;busy=true;
        for(const control of [inspect,apply,select,input,file])control.disabled=true;
        status.textContent='正在应用…';
        try{
          await flush();if(!current())return;
          const {result}=await post('ai-manager/apply',{code:input.value,signature});
          if(key!==scope())return;
          if(dialog.isConnected)close();applied(result.teamSave);toast('阵容与战术已应用');
        }catch(e){reset();status.textContent=e.message;}
        finally{busy=false;for(const control of [inspect,apply,select,input,file])control.disabled=false;}
      };
      reset();
      try{const {backups}=await post(history,{});if(!current())return;
        for(const b of backups)select.add(new Option(new Date(b.createdAt).toLocaleString('zh-CN')+' · '+b.code.slice(-6),b.code));
      }catch(e){select.options[0].text='备份列表读取失败，可粘贴战术码';}
    },
  };
}
