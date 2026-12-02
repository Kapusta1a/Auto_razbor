const tg = window.Telegram?.WebApp;
if (tg) { tg.ready(); tg.expand(); }
const root = document.getElementById("generationContent");
const API_BASE_URL = String(window.AUTO_RAZBOR_API_BASE || "").trim().replace(/\/+$/, "");
const apiUrl = path => API_BASE_URL ? API_BASE_URL + path : path;
const params = new URLSearchParams(location.search);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safe = value => { try { const u=new URL(String(value||""),location.href); return ["https:","http:"].includes(u.protocol)?u.href:"#"; } catch { return "#"; } };

async function applyCatalogEnrichment(target) {
  try {
    const response = await fetch("./catalog.enrichment.json?v=20261129");
    if (!response.ok) return target;
    const enrichment = await response.json();
    const patches = new Map((enrichment.generations || []).map(item => [item.id, item]));
    for (const brand of target.brands || []) {
      for (const model of brand.models || []) {
        for (const generation of model.generations || []) {
          const patch = patches.get(generation.id);
          if (patch) {
            const { premiumContent, ...publicPatch } = patch;
            Object.assign(generation, publicPatch);
          }
        }
      }
    }
  } catch { /* Optional enrichment: keep the base catalog available. */ }
  return target;
}

async function start() {
  try {
    let response = await fetch(apiUrl("/api/catalog"));
    if (!response.ok && !API_BASE_URL) response = await fetch("./catalog.json");
    if (!response.ok) throw new Error("catalog");
    const catalog = await applyCatalogEnrichment(await response.json());
    const brand = catalog.brands.find(x=>x.id===params.get("brand"));
    const model = brand?.models.find(x=>x.id===params.get("model"));
    const gen = model?.generations.find(x=>x.id===params.get("generation"));
    if (!brand || !model || !gen) throw new Error("generation");
    const initData = tg?.initData || "";
    if (initData) {
      try {
        const statusResponse = await fetch(apiUrl("/api/telegram/pro/status"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ initData })
        });
        if (statusResponse.ok) {
          const status = await statusResponse.json();
          if (status.active) {
            const premiumResponse = await fetch(apiUrl("/api/telegram/pro/generation"), {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ initData, generationId: gen.id })
            });
            if (premiumResponse.ok) {
              const premiumResult = await premiumResponse.json();
              gen.premiumContent = premiumResult.premiumContent || {};
            }
          }
        }
      } catch { /* Without server confirmation, premium sections stay locked. */ }
    }
    document.title = brand.name+" "+model.name+" "+gen.code+" — AUTO_RAZBOR";
    render(brand,model,gen);
    // Always open the generation card at its beginning, not at a restored scroll position.
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      root.scrollIntoView({ block: "start", behavior: "instant" });
    });
    if (!gen.images?.length) loadCommonsPhoto(brand.name,model.name,gen);
  } catch {
    root.innerHTML = '<a class="back" href="./index.html">← Вернуться в каталог</a><p class="pending-data">Не удалось найти это поколение. Вернитесь в каталог и откройте карточку ещё раз.</p>';
  }
}

function render(brand,model,gen) {
  const photos=(gen.images||[]).map(p=>photoMarkup(p,model,gen)).join("");
  const specGroups = [
    {id:"engines",label:"Двигатели",fields:[["Двигатель", "engine"],["Объём", "displacement"],["Топливо", "fuel"],["Мощность", "power"],["Крутящий момент", "torque"],["КПП", "transmission"],["Привод", "drivetrain"]]},
    {id:"dynamics",label:"Расход и динамика",fields:[["Разгон 0–100 км/ч", "acceleration"],["Максимальная скорость", "topSpeed"],["Расход в городе", "fuelConsumptionCity"],["Расход на трассе", "fuelConsumptionHighway"],["Смешанный расход", "fuelConsumptionCombined"]]},
    {id:"dimensions",label:"Габариты",fields:[["Длина", "length"],["Ширина", "width"],["Высота", "height"],["Колёсная база", "wheelbase"],["Дорожный просвет", "groundClearance"]]},
    {id:"practical",label:"Багажник и практичность",fields:[["Объём багажника", "bootVolume"],["Объём бака", "fuelTank"],["Снаряжённая масса", "curbWeight"],["Количество мест", "seats"],["Количество дверей", "doors"]]}
  ];
  const specifications=gen.specifications||[];
  const specs=specifications.length
    ? '<div class="spec-tabs" role="tablist" aria-label="Разделы характеристик">'+specGroups.map((g,i)=>'<button class="spec-tab'+(i===0?' is-active':'')+'" type="button" role="tab" aria-selected="'+(i===0?'true':'false')+'" data-spec-tab="'+g.id+'">'+g.label+'</button>').join('')+'</div>'
      + specGroups.map((g,i)=>{
        const cards=specifications.map(spec=>{
          const rows=g.fields.filter(([label,key])=>spec[key]).map(([label,key])=>'<div><dt>'+label+'</dt><dd>'+esc(spec[key])+'</dd></div>').join('');
          if(!rows)return '';
          return '<article class="spec-card"><b>'+esc(spec.variant||'Версия двигателя')+'</b><small>'+esc(spec.market||'Рынок не указан')+'</small><dl>'+rows+'</dl>'+(spec.source?'<a class="spec-source" href="'+safe(spec.source)+'" target="_blank" rel="noopener">'+esc(spec.sourceLabel||'Источник данных')+'</a>':'')+'</article>';
        }).join('');
        return '<section class="spec-panel'+(i===0?' is-active':'')+'" data-spec-panel="'+g.id+'" '+(i===0?'':'hidden')+'>'+(cards||'<p class="pending-data">Подтверждённые данные для этого раздела пока не добавлены.</p>')+'</section>';
      }).join('')
    : '<p class="pending-data">Подтверждённые характеристики для этого поколения пока не добавлены. <a href="'+safe(gen.researchUrl)+'" target="_blank" rel="noopener">Открыть источники для проверки ↗</a></p>';
  const premium=gen.premiumContent||{};
  const hasPremium=["weaknesses","bestEngines","worstEngines","pros","cons","buyingTips"].some(k=>Array.isArray(premium[k])&&premium[k].length);
  const premiumHtml=hasPremium?`
    <div class="premium-content">
      ${section("Типичные болячки",premium.weaknesses)}
      ${section("Лучшие моторы",premium.bestEngines)}
      ${section("Моторы, к которым стоит присмотреться с осторожностью",premium.worstEngines)}
      ${section("Плюсы поколения",premium.pros)}
      ${section("Минусы поколения",premium.cons)}
      ${section("Что проверить перед покупкой",premium.buyingTips)}
      <small>Материалы следует сверять с конкретным рынком, мотором и годом выпуска.</small>
    </div>`:`
    <div class="premium-lock"><div class="lock-icon">✦</div><h3>Полный разбор поколения — в подписке</h3>
      <p>Типичные неисправности и слабые места, лучшие и проблемные двигатели, плюсы и минусы, ресурс узлов, чек-лист осмотра и советы перед покупкой.</p>
      <a class="subscribe-cta" href="./index.html?openSubscriptions=1#subscriptions" style="display:inline-block;text-decoration:none">Посмотреть подписки</a>
      <small>Подробные материалы добавляются после проверки источников. Непроверенные советы не выдаём за факты.</small>
    </div>`;
  root.innerHTML=`
    <a class="back" href="./index.html">← Назад в каталог</a>
    <p class="detail-kicker">КАРТОЧКА ПОКОЛЕНИЯ</p>
    <h1 style="font-size:clamp(25px,5vw,38px);margin:7px 0">${esc(brand.name)} ${esc(model.name)} · ${esc(gen.code)}</h1>
    <p class="generation-years">${esc(gen.years)} · ${esc((gen.markets||[]).join(", ")||"Рынки не указаны")}</p>
    <h4>Фотографии</h4>
    <div class="generation-gallery" id="generationGallery">${photos||'<p class="pending-data">Проверяем наличие фотографии с подходящей лицензией…</p>'}</div>
    <h4>Технические характеристики</h4>
    ${specs||'<p class="pending-data">Подтверждённые характеристики для этого поколения пока не добавлены. <a href="'+safe(gen.researchUrl)+'" target="_blank" rel="noopener">Открыть источники для проверки ↗</a></p>'}
    <p class="data-note">Параметры зависят от рынка, года выпуска и комплектации. Для точного подбора запчастей сверяйте VIN и код двигателя.</p>
    <h4>Подробный экспертный разбор</h4>
    ${premiumHtml}`;
  root.querySelectorAll("[data-spec-tab]").forEach(button=>button.addEventListener("click",()=>{
    const target=button.dataset.specTab;
    root.querySelectorAll("[data-spec-tab]").forEach(tab=>{
      const active=tab===button;
      tab.classList.toggle("is-active",active);
      tab.setAttribute("aria-selected",String(active));
    });
    root.querySelectorAll("[data-spec-panel]").forEach(panel=>{
      const active=panel.dataset.specPanel===target;
      panel.hidden=!active;
      panel.classList.toggle("is-active",active);
    });
  }));
}

function photoMarkup(p,model,gen) {
  const license=p.licenseUrl?` · <a href="${safe(p.licenseUrl)}" target="_blank" rel="noopener">${esc(p.license||"Условия лицензии")}</a>`:` · ${esc(p.license||"Лицензия не указана")}`;
  return `<figure class="generation-photo"><img src="${safe(p.url)}" alt="${esc(p.caption||model.name+" "+gen.code)}" loading="lazy"><figcaption>Фото: <a href="${safe(p.sourceUrl)}" target="_blank" rel="noopener">источник</a> · ${esc(p.author||"Автор не указан")}${license}</figcaption></figure>`;
}
function section(title,items) {
  if(!Array.isArray(items)||!items.length)return "";
  return `<section class="premium-section"><h4>${title}</h4><ul>${items.map(x=>"<li>"+esc(x)+"</li>").join("")}</ul></section>`;
}
async function loadCommonsPhoto(brand,model,gen) {
  const host=document.getElementById("generationGallery");
  const year=(String(gen.years||"").match(/(?:19|20)\d{2}/)||[])[0]||"";
  const q=[brand,model,gen.code,year].filter(Boolean).join(" ");
  const url=new URL("https://commons.wikimedia.org/w/api.php");
  url.search=new URLSearchParams({action:"query",generator:"search",gsrsearch:q,gsrnamespace:"6",gsrlimit:"20",prop:"imageinfo",iiprop:"url|extmetadata",iiurlwidth:"1200",format:"json",origin:"*"}).toString();
  try {
    const r=await fetch(url); if(!r.ok)throw new Error();
    const pages=Object.values((await r.json()).query?.pages||{});
    const normalize=value=>String(value||"").normalize("NFKD").toLowerCase().replace(/[^a-z0-9а-яё]+/g,"");
    const brandKey=normalize(brand),modelKey=normalize(model),codeKey=normalize(gen.code),yearKey=normalize(year);
    const relevant=pages.filter(page=>{
      const info=page.imageinfo?.[0],meta=info?.extmetadata||{};
      const license=String(meta.LicenseShortName?.value||meta.UsageTerms?.value||"");
      const licenseKey=license.toLowerCase(),titleKey=normalize(page.title);
      const modelMatch=modelKey.length>=3&&titleKey.includes(modelKey);
      const contextMatch=(brandKey&&titleKey.includes(brandKey))||(codeKey&&titleKey.includes(codeKey))||(yearKey&&titleKey.includes(yearKey));
      const reusableLicense=/(public domain|cc0|cc-zero|cc by(?:-sa|-nd)?(?:\s|$)|cc-by(?:-sa|-nd)?(?:\s|$))/i.test(licenseKey)
        &&!/(non.?commercial|\bNC\b)/i.test(licenseKey);
      return modelMatch&&contextMatch&&(info?.thumburl||info?.url)&&info?.descriptionurl
        &&(meta.Artist?.value||meta.Credit?.value)&&reusableLicense;
    }).sort((a,b)=>{
      const score=page=>{
        const titleKey=normalize(page.title);
        return (modelKey&&titleKey.includes(modelKey)?5:0)+(brandKey&&titleKey.includes(brandKey)?4:0)
          +(codeKey&&titleKey.includes(codeKey)?3:0)+(yearKey&&titleKey.includes(yearKey)?2:0);
      };
      return score(b)-score(a);
    });
    const seen=new Set();
    const items=relevant.map(page=>page.imageinfo?.[0]).filter(info=>{
      if(!info||seen.has(info.descriptionurl))return false;
      seen.add(info.descriptionurl);return true;
    }).slice(0,4);
    if(!items.length){host.innerHTML='<p class="pending-data">Фото с подтверждённой лицензией пока не найдено. <a href="'+safe(gen.photoSearchUrl)+'" target="_blank" rel="noopener">Посмотреть варианты ↗</a></p>';return;}
    const clean=(m,k)=>String(m[k]?.value||"").replace(/<[^>]*>/g,"").trim();
    host.innerHTML=items.map(info=>{
      const m=info.extmetadata||{};
      return photoMarkup({url:info.thumburl||info.url,sourceUrl:info.descriptionurl,author:clean(m,"Artist")||clean(m,"Credit"),license:clean(m,"LicenseShortName")||clean(m,"UsageTerms"),licenseUrl:clean(m,"LicenseUrl")}, {name:model},gen);
    }).join("");
    host.querySelectorAll("figcaption").forEach((caption,index)=>{
      const info=items[index],licenseUrl=clean(info.extmetadata||{},"LicenseUrl");
      if(licenseUrl){caption.append(" · ");const a=document.createElement("a");a.href=safe(licenseUrl);a.target="_blank";a.rel="noopener";a.textContent="условия лицензии";caption.append(a);}
    });
  } catch {host.innerHTML='<p class="pending-data">Не удалось загрузить фото сейчас. <a href="'+safe(gen.photoSearchUrl)+'" target="_blank" rel="noopener">Открыть поиск фотографий ↗</a></p>';}
}
start();
