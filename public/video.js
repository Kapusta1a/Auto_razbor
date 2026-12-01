const root=document.getElementById("videoFeed");
const status=document.getElementById("videoStatus");
const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
function render(items){
 if(!items.length){root.innerHTML='<p class="video-empty">Пока нет свежих роликов. Лента обновится при следующем запуске сборщика.</p>';return;}
 root.innerHTML=items.map(item=>`<article class="video-card"><a class="video-thumb" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy"><span class="video-play">▶</span></a><div class="video-card-body"><div class="video-meta"><span>${escapeHtml(item.channel||"YouTube")}${item.category? " · "+escapeHtml(item.category):""}</span><time>${item.publishedAt?new Date(item.publishedAt).toLocaleDateString("ru-RU"):"Дата не указана"}</time></div><h2>${escapeHtml(item.title)}</h2><a class="video-watch" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Смотреть на YouTube ↗</a></div></article>`).join("");
}
async function load(){
 try{
  const response=await fetch("./video-feed.json?v="+Date.now(),{cache:"no-store"});
  if(!response.ok)throw new Error("Видео пока не опубликованы");
  const data=await response.json();render(Array.isArray(data.items)?data.items:[]);
  status.textContent=data.updatedAt?"Обновлено: "+new Date(data.updatedAt).toLocaleString("ru-RU"):"Автоматическая лента";
 }catch(error){status.textContent="Не удалось загрузить видео";root.innerHTML='<p class="video-empty">Видео временно недоступны. Попробуйте позже.</p>';}
}
load();
