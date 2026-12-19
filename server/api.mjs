import {asr,tts,normalizeWav} from './voice.mjs'
let busy=false
export function voiceApi(req,res,next){
 if(!['/api/cafe/voice/read','/api/cafe/voice/turn'].includes(req.url))return next()
 const fail=(code,error)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error}))}
 if(req.method!=='POST'||!['localhost','127.0.0.1'].some(host=>req.headers.host===host+':'+req.socket.localPort&&req.headers.origin==='http://'+req.headers.host))return fail(403,'只允许本机同源访问')
 const apiKey=process.env.DEEPSEEK_TOOLS_API_KEY||process.env.DEEPSEEK_API_KEY
 const read=req.url.endsWith('/read');const max=read?4096:1500000
 if(!apiKey||(!read&&!process.env.OPENDESIGN_API_KEY))return fail(503,'服务端未配置语音，请使用文字或本机朗读')
 if(busy)return fail(429,'正在处理，请稍后再试')
 busy=true
 const controller=new AbortController();res.on('close',()=>controller.abort());const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(50000)])
 const upstream=(url,init)=>fetch(url,{...init,signal,redirect:'error'})
 ;(async()=>{try{
 const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>max)return fail(413,'录音过长');chunks.push(chunk)}
 let data;try{data=JSON.parse(Buffer.concat(chunks).toString())}catch{return fail(400,'格式不正确')}
 let text=data?.text,answer=text
 if(!read){
 if(typeof data?.wav!=='string'||typeof data.context!=='string'||data.context.length>1000)return fail(400,'录音无效')
 const wav=Buffer.from(data.wav,'base64');if(wav.length<1000||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')return fail(400,'录音无效')
 text=(await asr({apiKey},wav,'audio/wav',upstream)).text
 const history=(Array.isArray(data.history)?data.history:[]).slice(-6).filter(m=>['assistant','user'].includes(m?.role)&&typeof m.content==='string').map(m=>({role:m.role,content:m.content.slice(0,400)}))
 const r=await upstream('https://amr-link.open-design.ai/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENDESIGN_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:'deepseek-v4.1-flash-eco',thinking:{type:'disabled'},messages:[{role:'system',content:'根据班表回答，限80字，不能代替用户操作，不得声称已执行。'},...history,{role:'user',content:data.context+'。'+text}]})});if(!r.ok)throw Error();answer=(await r.json()).choices[0].message.content.trim().slice(0,300)
 }
 if(typeof answer!=='string'||!answer.trim()||answer.length>400)return fail(400,'播报内容无效')
 const audio=normalizeWav(Buffer.from(await (await tts({apiKey},answer,'stella',upstream)).arrayBuffer()))
 if(audio.toString('ascii',0,4)!=='RIFF')throw Error()
 res.writeHead(200,{'Cache-Control':'no-store','Content-Type':read?'audio/wav':'application/json'});res.end(read?audio:JSON.stringify({text,answer,audio:audio.toString('base64')}))
 }catch{if(!res.headersSent)fail(502,'语音服务不可用，请重试')}finally{busy=false}})()
}
