const root=document.getElementById("newsFeed");
const status=document.getElementById("newsStatus");
const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
function render(items){
 if(!items.length){root.innerHTML='<p class="empty">Пока нет свежих публикаций. Лента обновится при следующем запуске сборщика.</p>';return;}
 root.innerHTML=items.map(item=>`<article class="news-card"><div class="news-meta"><span>${escapeHtml(item.sourceLabel||"Автомобильные новости")}</span><time datetime="${escapeHtml(item.publishedAt||"")}">${item.publishedAt?new Date(item.publishedAt).toLocaleDateString("ru-RU"):"Дата не указана"}</time></div><h2>${escapeHtml(item.title)}</h2><p>${escapeHtml(item.summary||"Откройте публикацию, чтобы прочитать подробности.")}</p><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Читать источник ↗</a></article>`).join("");
}
async function load(){
 try{
  const response=await fetch("./news-feed.json?v="+Date.now(),{cache:"no-store"});
  if(!response.ok)throw new Error("Лента пока не опубликована");
  const data=await response.json();render(Array.isArray(data.items)?data.items:[]);
  status.textContent=data.updatedAt?"Обновлено: "+new Date(data.updatedAt).toLocaleString("ru-RU"):"Автоматическая лента";
 }catch(error){status.textContent="Не удалось загрузить ленту";root.innerHTML='<p class="empty">Новости временно недоступны. Попробуйте позже.</p>';}
}
load();
