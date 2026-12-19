import {configureShortcut,silence,readAloud} from './reader.ts'
export const actions = {
  '读屏':'barista-read-page', '读我的排班':'barista-speak-shifts', '放大字号':'font-up', '缩小字号':'font-down',
  '开始上岗':'barista-clock-in', '暂停计时':'barista-clock-pause', '结束本班':'barista-clock-out',
  '呼叫店长':'barista-handover-btn','恢复上岗':'barista-resume-btn',
  '欢迎顾客':'robot-tile-greet', '去冰少糖':'robot-tile-recommend', '播报八号取杯':'robot-tile-pickup','请稍候':'robot-tile-wait'
} as const
export type Action = keyof typeof actions
export function matchAction(raw:string):Action|null {
 if(/[?？]|不要|别|取消|不想|可能|如果|是否|能否|还没|几点|什么|怎么|为什么|可以吗|帮他|帮她/.test(raw))return null
 const t=raw.trim().replace(/[，。！？、,.!?\s]/g,'').replace(/^(请帮我|帮我|请)/,'')
 const aliases:Record<string,Action>={'朗读':'读屏','读一下':'读屏','读当前页面':'读屏','朗读当前页面':'读屏','读一下排班':'读我的排班','播报我的排班':'读我的排班','把字放大':'放大字号','字大一点':'放大字号','开大字':'放大字号','把字缩小':'缩小字号','字小一点':'缩小字号','开始计时':'开始上岗','上班':'开始上岗','暂停记账':'暂停计时','暂停工作':'暂停计时','结束计时':'结束本班','结束工作':'结束本班','紧急接管':'呼叫店长','请顾客稍候':'请稍候','顾客稍候':'请稍候','取杯提醒':'播报八号取杯','朗读本页':'读屏','读一下我的排班':'读我的排班','朗读我的排班':'读我的排班','我的排班':'读我的排班','大字':'放大字号','放大字体':'放大字号','缩小字体':'缩小字号','开始远程上岗':'开始上岗','下班':'结束本班','结束上岗':'结束本班','叫店长':'呼叫店长','呼叫店长接管':'呼叫店长','礼貌迎客':'欢迎顾客','稍候':'请稍候','回应去冰少糖':'去冰少糖','提醒取餐':'播报八号取杯','提醒取杯':'播报八号取杯','播报8号取杯':'播报八号取杯'}
 return Object.hasOwn(actions,t)?t as Action:Object.hasOwn(aliases,t)?aliases[t]:null
}
export function setupAccess(isStaff:()=>boolean, speak:(text:string)=>void, stopChat:()=>void){
 const dialog=document.createElement('dialog');dialog.className='access-panel';dialog.setAttribute('aria-labelledby','access-title')
 dialog.innerHTML='<header><strong id="access-title">语音助手</strong><button id="start-chat" class="btn-quiet" type="button">连续对话</button><button aria-label="关闭语音助手" class="btn-quiet" type="button">关闭</button></header><button class="orb-retry" id="listen-again" type="button" aria-label="重新听取口令"><span class="voice-orb" aria-hidden="true"><i></i><i></i><i></i><svg viewBox="0 0 40 40"><path d="M9 20h2m3-5v10m4-15v20m4-17v14m4-11v8m3-4h2" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"/></svg></span></button><p role="status" aria-live="polite"></p><form><input aria-label="操作口令" maxlength="60" placeholder="读我的排班" class="input-ctrl"><button class="btn-tint">执行</button></form><section class="voice-keys"><small>对话快捷键</small><button class="btn-quiet" type="button" data-record aria-label="录入对话快捷键"></button><button class="btn-quiet" type="button" data-reset>恢复默认</button></section><details><summary>可用口令</summary><div class="access-actions"></div></details><button type="button" class="btn-tint" id="access-confirm" hidden>确认</button>'
 document.body.append(dialog);configureShortcut(dialog)
 const status=dialog.querySelector('p')!,input=dialog.querySelector('input')!,confirm=dialog.querySelector<HTMLButtonElement>('#access-confirm')!,group=dialog.querySelector('div')!
 let pending:Action|null=null,rec:any=null
 function clear(){dialog.dataset.phase='ready';pending=null;confirm.hidden=true;confirm.textContent='确认'}
 function halt(){if(rec){const old=rec;rec=null;old.abort()}}
 function run(a:Action){if(!isStaff())return;const btn=document.getElementById(actions[a]) as HTMLButtonElement|null
  if(!btn||btn.disabled){clear();status.textContent=a+'暂不可用，请检查培训和上岗状态';speak(status.textContent);return}
  clear();dialog.close();halt();btn.click()
 }
 function accept(raw:string){if(!isStaff())return false
  const action=matchAction(raw);if(!action)return false
  halt();clear();if(['读屏','读我的排班','放大字号','缩小字号'].includes(action)){run(action);return true}
  if(!dialog.open)dialog.showModal();dialog.dataset.phase='confirm';pending=action;confirm.hidden=false;confirm.textContent='确认'+action;status.textContent='请确认：'+action;confirm.focus();speak(status.textContent);return true
 }
 confirm.onclick=()=>{if(pending)run(pending)};dialog.querySelector('header [aria-label="关闭语音助手"]')!.addEventListener('click',()=>dialog.close());dialog.onclose=()=>{if(!dialog.open){halt();clear();input.value='';dialog.querySelector('details')!.open=false}}
 input.oninput=()=>{halt();clear();status.textContent='输入后按回车'};dialog.querySelector('form')!.onsubmit=e=>{e.preventDefault();if(!accept(input.value)){clear();status.textContent='未识别，请选下方操作'}}
 for(const label of Object.keys(actions)){const btn=document.createElement('button');btn.type='button';btn.className='btn-quiet';btn.textContent=label;btn.onclick=()=>accept(label);btn.onfocus=()=>{halt();if(btn.matches(':focus-visible'))void readAloud(label)};group.append(btn)}
 function listen(){silence();halt();clear();input.value='';input.focus();status.textContent='例如：读我的排班、放大字号。'
  const C=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition
  if(!C){status.textContent='浏览器不支持语音识别，请输入或选择操作';return}
  const r=new C();rec=r;r.lang='zh-CN';r.interimResults=true;r.continuous=false
  r.onstart=()=>{if(rec===r){dialog.dataset.phase='listening';status.textContent='正在听，请说出操作'}}
  r.onresult=(event:any)=>{if(rec!==r||!dialog.open)return;const result=event.results[event.resultIndex];input.value=result[0].transcript;if(!result.isFinal)return;halt();clear();if(!accept(input.value)){status.textContent='未执行，请换个说法或选择操作'}}
  r.onerror=()=>{if(rec===r){clear();status.textContent='没听到声音，点球重试或打字';void readAloud('麦克风未授权，可以输入口令。')}}
  r.onend=()=>{if(rec===r){rec=null;clear();if(status.textContent?.startsWith('正在听'))status.textContent='没有听清，请输入或重新打开'}}
  try{r.start()}catch{rec=null;status.textContent='请输入或选择操作'}
 }
 function open(){if(!isStaff())return;if(dialog.open){dialog.close();return}stopChat();dialog.showModal();listen()}
 dialog.querySelector('.voice-keys')!.addEventListener('focusin',halt)
 dialog.querySelector('#start-chat')!.addEventListener('click',()=>{halt();dialog.close();document.dispatchEvent(new Event('cafe-conversation'))})
 dialog.querySelector('#listen-again')!.addEventListener('click',listen)
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open){halt();dialog.close()}})
 return {open,accept,close:()=>{halt();dialog.close()}}
}
