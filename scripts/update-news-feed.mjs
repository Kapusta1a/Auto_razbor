import fs from "node:fs/promises";
import path from "node:path";
const feeds=[
 {label:"Google News · Автомобили",url:"https://news.google.com/rss/search?q=автомобили+автопром+новинки+when:7d&hl=ru&gl=RU&ceid=RU:ru"},
 {label:"Google News · Электромобили",url:"https://news.google.com/rss/search?q=электромобили+автопроизводители+when:7d&hl=ru&gl=RU&ceid=RU:ru"}
];
const decode=s=>String(s||"").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
const tag=(xml,name)=>{const m=xml.match(new RegExp("<"+name+"(?:\\s[^>]*)?>([\\s\\S]*?)</"+name+">","i"));return m?decode(m[1]):""};
const items=[];
for(const feed of feeds){
 try{
  const response=await fetch(feed.url,{headers:{"user-agent":"AUTO_RAZBOR-NewsBot/1.0","accept":"application/rss+xml, application/xml, text/xml"},signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error("HTTP "+response.status);
  const xml=await response.text();
  for(const block of xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi)||[]){
   const title=tag(block,"title"),link=tag(block,"link"),description=tag(block,"description"),date=tag(block,"pubDate");
   if(!title||!/^https?:\/\//i.test(link))continue;
   const publishedAt=date&&!Number.isNaN(Date.parse(date))?new Date(date).toISOString():null;
   if(publishedAt&&Date.now()-Date.parse(publishedAt)>7*86400000)continue;
   items.push({id:link,title,summary:description.slice(0,320),url:link,sourceLabel:feed.label,publishedAt});
  }
 }catch(error){console.warn("News feed failed:",feed.label,error.message);}
}
const unique=[...new Map(items.map(item=>[item.url,item])).values()].sort((a,b)=>(Date.parse(b.publishedAt||0)||0)-(Date.parse(a.publishedAt||0)||0)).slice(0,40);
const target=path.resolve("public/news-feed.json");
await fs.mkdir(path.dirname(target),{recursive:true});
await fs.writeFile(target,JSON.stringify({updatedAt:new Date().toISOString(),items:unique},null,2)+"\n");
console.log("News feed updated:",unique.length,"items");
if(!unique.length)process.exitCode=1;
