const clips=["读屏","读我的排班","放大字号","缩小字号","开始上岗","暂停计时","结束本班","呼叫店长","恢复上岗","欢迎顾客","推荐招牌","提醒取杯","请稍候","字号 100%","字号 125%","字号 150%","请先完成必修无障碍课程打卡后再开始远程上岗。","已有员工在岗，请先完成交接。","没有执行，请只说一条明确的操作。","欢迎光临同心咖啡厅。","请在取餐台领取您的咖啡。","请稍候，您的咖啡正在制作中。","今天推荐我们的招牌咖啡。","语音助手已就绪。","没有听清，请再说一次。","麦克风未授权，可以输入口令。","请确认：开始上岗","请确认：暂停计时","请确认：结束本班","请确认：呼叫店长","请确认：恢复上岗","请确认：欢迎顾客","请确认：推荐招牌","请确认：提醒取杯","请确认：请稍候","您好，欢迎光临同心咖啡厅，吧台低位点单屏与语音菜单均已就绪，请按适合您的节奏点单。","好的，燕麦拿铁可以为您做去冰少糖，现磨浓缩马上为您制作，请放心。","您好，8号单桂花美式已出品完成，请前往无障碍低位取杯台取用，小心杯口余温。","正在为您精心萃制饮品，无障碍洗手间位于吧台右侧平坡通道尽头，感谢您的等候。","去冰少糖","请确认：去冰少糖","请确认：播报八号取杯","播报八号取杯"];
let request:AbortController|undefined, audio:HTMLAudioElement|undefined, url=''
export function silence(){
 request?.abort();request=undefined;audio?.pause();audio=undefined
 if(url)URL.revokeObjectURL(url);url='';window.speechSynthesis?.cancel();delete document.body.dataset.reading
}
export async function readAloud(text:string){
 silence();const turn=new AbortController();request=turn;document.body.dataset.reading='preparing'
 const finish=()=>{if(turn===request)silence()}
 const fallback=()=>{if(request!==turn||document.body.dataset.reading==='system')return;if(!window.speechSynthesis){finish();return}
 const msg=new SpeechSynthesisUtterance(text);msg.lang='zh-CN';msg.onend=finish;msg.onerror=finish;document.body.dataset.reading='system';speechSynthesis.speak(msg)}
 try{
 const clip=clips.indexOf(text);if(clip>=0){audio=new Audio('/assets/voice/v'+clip+'.mp3');audio.onended=finish;audio.onerror=fallback;document.body.dataset.reading='playing';await audio.play();return}
 const cloud=location.hostname==='cafe.citygenius.top'
 const api=cloud?'https://hub.citygenius.top':''
 const res=await fetch(api+'/api/cafe/voice/read',{method:'POST',credentials:cloud?'include':'same-origin',headers:{'Content-Type':'application/json'},signal:AbortSignal.any([turn.signal,AbortSignal.timeout(5500)]),body:JSON.stringify({text})})
 if(!res.ok)throw Error();const blob=await res.blob();if(turn.signal.aborted)return
 url=URL.createObjectURL(blob);audio=new Audio(url);audio.onended=finish;audio.onerror=fallback;document.body.dataset.reading='playing';await audio.play()
 }catch{fallback()}
}
export function keyName(e:KeyboardEvent){if(!/^(Key[A-Z]|Digit[0-9])$/.test(e.code)||(!e.altKey&&!e.ctrlKey&&!e.metaKey))return ''
 return [e.ctrlKey?'Control':'',e.metaKey?'Meta':'',e.altKey?'Alt':'',e.shiftKey?'Shift':'',e.code.replace(/^(Key|Digit)/,'')].filter(Boolean).join('+')}
export function shortcut(){try{const s=localStorage.getItem('cafe-voice-key')||'';if(/^(Control\+|Meta\+|Alt\+)(Alt\+)?(Shift\+)?[A-Z0-9]$/.test(s))return s}catch{}return 'Alt+V'}
export function configureShortcut(el:HTMLElement){
 const control=el.querySelector<HTMLButtonElement>('[data-record]')!,reset=el.querySelector<HTMLButtonElement>('[data-reset]')!,status=el.querySelector('p')!
 function set(s:string){try{localStorage.setItem('cafe-voice-key',s)}catch{status.textContent='无法保存快捷键';return}control.textContent=s;status.textContent='快捷键已设为 '+s;document.querySelectorAll('.voice-launch').forEach(b=>{b.setAttribute('title','语音助手 · '+s);b.setAttribute('aria-keyshortcuts',s);b.setAttribute('aria-label','语音助手 '+s)});notifyHost()}
 control.textContent=shortcut();control.onclick=()=>{status.textContent='按下 Alt 或 Ctrl 与字母组合';control.focus()}
 control.onkeydown=e=>{if(['Tab','Escape'].includes(e.key))return;e.preventDefault();e.stopPropagation();if(e.repeat)return;const key=keyName(e);if(!key||/^(Alt\+[1-5HMRS]|(Control|Meta)\+[BCVQWTRLPAXZ])$/.test(key)||e.ctrlKey&&e.metaKey){status.textContent='请换一个组合，例如 Alt+K';return}set(key)}
 reset.onclick=()=>set('Alt+V');
}
export function notifyHost(){if(window.parent!==window)window.parent.postMessage({type:'cafe:shortcut',key:shortcut()},location.hostname.endsWith('.citygenius.top')?'https://hub.citygenius.top':'http://'+location.hostname+':4180')}
