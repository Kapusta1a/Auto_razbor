import fs from "node:fs/promises";
import path from "node:path";
const channels=[
 {id:"UChfxDWfcygcggdWKblriXOQ",label:"Александр Михельсон TV"},
 {id:"UCaw90UeD80AuH0ZJXL3yxHw",label:"Дром"},
 {id:"UCqbqVFErhI8HbqSerYFIn7Q",label:"Авторевю",category:"Авто"},
 {id:"UCtWY35eYO7jI9LnCRJxBGRQ",label:"Bulkin",category:"Игры"}
];
const decode=s=>String(s||"").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">").trim();
const tag=(xml,name)=>{const re=new RegExp("<(?:[\\w-]+:)?"+name+"(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?"+name+">","i");const m=xml.match(re);return m?decode(m[1]):""};
const items=[];
for(const channel of channels){
 try{
  const url="https://www.youtube.com/feeds/videos.xml?channel_id="+encodeURIComponent(channel.id);
  const response=await fetch(url,{headers:{"user-agent":"AUTO_RAZBOR-VideoFeed/1.0","accept":"application/atom+xml, application/xml, text/xml"},signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error("HTTP "+response.status);
  const xml=await response.text();
  const entries=xml.match(/<entry\b[\s\S]*?<\/entry>/gi)||[];
  for(const entry of entries){
   const videoId=tag(entry,"videoId"),title=tag(entry,"title"),published=tag(entry,"published"),linkMatch=entry.match(/<link[^>]+href=["']([^"']+)["']/i);
   if(!videoId||!title)continue;
   const publishedAt=published&&!Number.isNaN(Date.parse(published))?new Date(published).toISOString():null;
   if(publishedAt&&Date.now()-Date.parse(publishedAt)>30*86400000)continue;
   items.push({id:videoId,videoId,title,url:linkMatch?decode(linkMatch[1]):"https://www.youtube.com/watch?v="+videoId,channel:channel.label,category:channel.category||"Авто",publishedAt,thumbnail:"https://i.ytimg.com/vi/"+encodeURIComponent(videoId)+"/hqdefault.jpg"});
  }
 }catch(error){console.warn("Video feed failed:",channel.label,error.message);}
}
const unique=[...new Map(items.map(item=>[item.videoId,item])).values()].sort((a,b)=>(Date.parse(b.publishedAt||0)||0)-(Date.parse(a.publishedAt||0)||0)).slice(0,40);
const target=path.resolve("public/video-feed.json");
await fs.mkdir(path.dirname(target),{recursive:true});
await fs.writeFile(target,JSON.stringify({updatedAt:new Date().toISOString(),items:unique},null,2)+"\n");
console.log("Video feed updated:",unique.length,"items");
