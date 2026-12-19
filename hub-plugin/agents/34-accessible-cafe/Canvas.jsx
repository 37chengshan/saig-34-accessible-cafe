import React,{useState,useEffect,useRef} from 'react'

// The actual workbench owns all attendance and payroll records, including inside the Hub.
export default function CafeWorkspace({patchMeta}) {
 const iframe=useRef(null), sent=useRef(0)
 const [ready,setReady]=useState(false)
 const url=new URL(location.hostname.endsWith('.citygenius.top')?'https://cafe.citygenius.top/':(import.meta.env.VITE_CAFE_URL||'http://'+location.hostname+':4192/'))
 url.searchParams.set('from','hub')
 useEffect(()=>{
   if(!ready)return
   for(const {seq,payload} of patchMeta?.queue||[]){
     if(seq<=sent.current)continue
     sent.current=seq
     iframe.current?.contentWindow?.postMessage({type:'cafe:request',payload},url.origin)
   }
 },[ready,patchMeta?.seq])
 return <iframe allow="microphone" ref={iframe} title="同心咖啡厅工作台" src={url.href} onLoad={()=>setReady(true)} style={{width:'100%',height:'100%',minHeight:'60vh',flex:'1 1 auto',border:0,background:'transparent'}}/>
}
