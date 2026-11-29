const tg=window.Telegram?.WebApp;
if(tg){tg.ready();tg.expand();}
const $=s=>document.querySelector(s);
const $$=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let catalog={brands:[]};
const chosen={a:null,b:null};
const specsMap=[
  ["Мощность","power"],["Крутящий момент","torque"],["Разгон 0–100 км/ч","acceleration"],
  ["Максимальная скорость","topSpeed"],["Расход в городе","fuelConsumptionCity"],
  ["Расход на трассе","fuelConsumptionHighway"],["Смешанный расход","fuelConsumptionCombined"],
  ["Объём багажника","bootVolume"],["Объём бака","fuelTank"],["Длина","length"],
  ["Ширина","width"],["Высота","height"],["Колёсная база","wheelbase"],
  ["Дорожный просвет","groundClearance"],["Снаряжённая масса","curbWeight"]
];
const premiumMap=[["Слабые места","weaknesses"],["Лучшие двигатели","bestEngines"],["Двигатели с оговорками","worstEngines"],["Плюсы поколения","pros"],["Минусы поколения","cons"]];
function option(label,value){return '<option value="'+esc(value)+'">'+esc(label)+'</option>';}
function setOptions(select,items,placeholder){select.innerHTML=option(placeholder,"")+items.map(x=>option(x.label,x.value)).join("");select.disabled=!items.length;}
function picker(id){return document.querySelector('[data-car="'+id+'"]');}
function getField(id,name){return picker(id).querySelector('[data-field="'+name+'"]');}
function getSelected(id){
 const brand=catalog.brands.find(x=>x.id===getField(id,"brand").value);
 const model=brand?.models.find(x=>x.id===getField(id,"model").value);
 const gen=model?.generations.find(x=>x.id===getField(id,"generation").value);
 const versions=gen?.specifications||[];
 const engineValue=getField(id,"engine").value,gearValue=getField(id,"gearbox").value;
 const engineSpec=engineValue!==""?versions[Number(engineValue)]:null;
 const candidates=engineSpec?versions.filter(v=>v.engine===engineSpec.engine):versions;
 const gearSpec=gearValue!==""?versions[Number(gearValue)]:null;
 const spec=gearSpec&&candidates.includes(gearSpec)?gearSpec:(engineSpec||null);
 return brand&&model&&gen?{brand,model,gen,spec}:null;
}
function resetAfter(id,field){
 const order=["model","generation","engine","gearbox"],start=order.indexOf(field);
 for(let i=start;i<order.length;i++){const s=getField(id,order[i]);s.innerHTML=option(i===0?"Сначала выбери марку":i===1?"Сначала выбери модель":"Сначала выбери поколение","");s.disabled=true;}
 chosen[id]=null;picker(id).querySelector("[data-picked]").textContent="";
 $("#compareButton").disabled=!(getSelected("a")&&getSelected("b"));
 $("#compareResults").hidden=true;
}
function initPicker(id){
 const brandSelect=getField(id,"brand");
 setOptions(brandSelect,catalog.brands.map(b=>({label:b.name,value:b.id})),"Выбрать марку");
 brandSelect.addEventListener("change",()=>{
  resetAfter(id,"model");
  const brand=catalog.brands.find(b=>b.id===brandSelect.value);
  const modelSelect=getField(id,"model");
  setOptions(modelSelect,(brand?.models||[]).map(m=>({label:m.name,value:m.id})),"Выбрать модель");
 });
 getField(id,"model").addEventListener("change",()=>{
  resetAfter(id,"generation");
  const brand=catalog.brands.find(b=>b.id===brandSelect.value);
  const model=brand?.models.find(m=>m.id===getField(id,"model").value);
  setOptions(getField(id,"generation"),(model?.generations||[]).map(g=>({label:g.code+" · "+g.years,value:g.id})),"Выбрать поколение");
 });
 getField(id,"generation").addEventListener("change",()=>{
  resetAfter(id,"engine");
  const car=getSelectedFromPartial(id);
  const versions=car?.gen.specifications||[];
  setOptions(getField(id,"engine"),versions.map((s,i)=>({label:[s.engine,s.displacement,s.power].filter(Boolean).join(" · ")||s.variant||("Версия "+(i+1)),value:String(i)})),"Любой двигатель / нет данных");
  getField(id,"engine").disabled=!versions.length;
  setOptions(getField(id,"gearbox"),versions.map((s,i)=>({label:s.transmission||"КПП не указана · версия "+(i+1),value:String(i)})),"Любая коробка");
  getField(id,"gearbox").disabled=!versions.length;
  updateReady(id);
 });
 getField(id,"engine").addEventListener("change",()=>{
  const selected=getField(id,"engine").value;
  const versions=getSelectedFromPartial(id)?.gen.specifications||[];
  const gearbox=getField(id,"gearbox");
  const matches=versions.map((s,i)=>({s,i})).filter(({s})=>selected===""||s.engine===versions[Number(selected)]?.engine);
  setOptions(gearbox,matches.map(({s,i})=>({label:s.transmission||"КПП не указана · версия "+(i+1),value:String(i)})),"Любая коробка");
  gearbox.disabled=!matches.length;
  updateReady(id);
 });
 getField(id,"gearbox").addEventListener("change",()=>updateReady(id));
}
function getSelectedFromPartial(id){
 const brand=catalog.brands.find(x=>x.id===getField(id,"brand").value);
 const model=brand?.models.find(x=>x.id===getField(id,"model").value);
 const gen=model?.generations.find(x=>x.id===getField(id,"generation").value);
 return brand&&model&&gen?{brand,model,gen}:null;
}
function updateReady(id){
 chosen[id]=getSelected(id);
 const car=chosen[id];
 picker(id).querySelector("[data-picked]").textContent=car?car.brand.name+" "+car.model.name+" · "+car.gen.code:"";
 $("#compareButton").disabled=!(chosen.a&&chosen.b);
 $("#compareResults").hidden=true;
}
function valuesFor(car,key){
 const vals=(car.gen.specifications||[]).map(s=>s?.[key]).filter(Boolean);
 if(car.spec?.[key])return [car.spec[key]];
 return [...new Set(vals)];
}
function listFor(car,key){
 const items=car.gen.premiumContent?.[key];
 return Array.isArray(items)?items:[];
}
function valueCell(car,key){
 const values=valuesFor(car,key);
 return values.length?values.join(" / "):"Нет подтверждённых данных";
}
function metricValue(value){
 const match=String(value||"").replace(",",".").match(/[0-9]+(?:\\.[0-9]+)?/);
 return match?Number(match[0]):null;
}
function makeVerdict(a,b,use){
 const av=a.spec||{},bv=b.spec||{};
 if(use==="economy"||use==="city"){
  const x=metricValue(use==="city"?(av.fuelConsumptionCity||av.fuelConsumptionCombined):(av.fuelConsumptionCombined||av.fuelConsumptionHighway));
  const y=metricValue(use==="city"?(bv.fuelConsumptionCity||bv.fuelConsumptionCombined):(bv.fuelConsumptionCombined||bv.fuelConsumptionHighway));
  if(x!==null&&y!==null&&x!==y)return (x<y?a:b).brand.name+" "+(x<y?a:b).model.name+" показывает меньший заявленный расход по выбранным версиям ("+Math.min(x,y)+" против "+Math.max(x,y)+"). Это сравнение только расхода, а не общей стоимости владения.";
 }
 if(use==="dynamic"){
  const ap=metricValue(av.power),bp=metricValue(bv.power);
  const aa=metricValue(av.acceleration),ba=metricValue(bv.acceleration);
  if(ap!==null&&bp!==null&&ap!==bp)return (ap>bp?a:b).brand.name+" "+(ap>bp?a:b).model.name+" мощнее по указанным данным ("+Math.max(ap,bp)+" против "+Math.min(ap,bp)+"). Мощность сама по себе не определяет динамику и удовольствие от езды.";
  if(aa!==null&&ba!==null&&aa!==ba)return (aa<ba?a:b).brand.name+" "+(aa<ba?a:b).model.name+" быстрее разгоняется до 100 км/ч по указанным данным.";
 }
 return "Пока недостаточно сопоставимых подтверждённых данных, чтобы честно выбрать победителя. Сравни комплектации, историю обслуживания, состояние конкретных экземпляров и цены обслуживания на своём рынке.";
}
function renderComparison(){
 const a=chosen.a||getSelected("a"),b=chosen.b||getSelected("b");
 if(!a||!b)return;
 const use=$("#useCase").value;
 const rows=specsMap.map(([label,key])=>'<tr><th>'+label+'</th><td>'+esc(valueCell(a,key))+'</td><td>'+esc(valueCell(b,key))+'</td></tr>').join("");
 const engines=car=>'<ul>'+((car.gen.specifications||[]).map(s=>[s.engine,s.displacement,s.power,s.transmission].filter(Boolean).join(" · ")).filter(Boolean).map(x=>"<li>"+esc(x)+"</li>").join("")||"<li>Нет данных по версиям</li>")+'</ul>';
 const premium=key=>'<div class="compare-premium-grid">'+[a,b].map(car=>'<div><b>'+esc(car.brand.name+" "+car.model.name)+'</b>'+((listFor(car,key).length)?'<ul>'+listFor(car,key).map(x=>"<li>"+esc(x)+"</li>").join("")+'</ul>':'<p>Проверенные сведения пока не добавлены.</p>')+'</div>').join("")+'</div>';
 const verdict=makeVerdict(a,b,use);
 $("#compareResults").innerHTML=
  '<div class="compare-results-head"><p class="eyebrow">РЕЗУЛЬТАТ СРАВНЕНИЯ</p><h2>'+esc(a.brand.name+" "+a.model.name+" · "+a.gen.code)+' <span>VS</span> '+esc(b.brand.name+" "+b.model.name+" · "+b.gen.code)+'</h2></div>'+
  '<div class="compare-table-wrap"><table class="compare-table"><thead><tr><th>Параметр</th><th>'+esc(a.brand.name+" "+a.model.name)+'</th><th>'+esc(b.brand.name+" "+b.model.name)+'</th></tr></thead><tbody><tr><th>Поколение</th><td>'+esc(a.gen.code+" · "+a.gen.years)+'</td><td>'+esc(b.gen.code+" · "+b.gen.years)+'</td></tr><tr><th>Рынки</th><td>'+esc((a.gen.markets||[]).join(", ")||"Не указаны")+'</td><td>'+esc((b.gen.markets||[]).join(", ")||"Не указаны")+'</td></tr>'+rows+'</tbody></table></div>'+
  '<h3>Двигатели и коробки</h3><div class="compare-premium-grid"><div><b>'+esc(a.brand.name+" "+a.model.name)+'</b>'+engines(a)+'</div><div><b>'+esc(b.brand.name+" "+b.model.name)+'</b>'+engines(b)+'</div></div>'+
  '<h3>Надёжность и слабые места</h3>'+premium("weaknesses")+
  '<h3>Лучшие и спорные двигатели</h3><div class="compare-premium-grid">'+["bestEngines","worstEngines"].map(key=>'<div><b>'+ (key==="bestEngines"?"Удачные варианты":"Варианты с оговорками")+'</b>'+premium(key)+'</div>').join("")+'</div>'+
  '<h3>Плюсы и минусы</h3>'+premium("pros")+' '+premium("cons")+
  '<section class="compare-verdict"><p class="eyebrow">ВЕРДИКТ AUTO_RAZBOR</p><p>'+esc(verdict)+'</p><small>Подсказка строится только по данным каталога. Не учитывает состояние конкретной машины, пробег, обслуживание, цены запчастей и условия эксплуатации.</small></section>';
 $("#compareResults").hidden=false;
 $("#compareResults").scrollIntoView({behavior:"smooth",block:"start"});
}
const API_BASE_URL=(()=>{
 let value=String(window.AUTO_RAZBOR_API_BASE||"").trim();
 while(value.endsWith("/"))value=value.slice(0,-1);
 return value;
})();
const apiUrl=path=>API_BASE_URL?API_BASE_URL+path:path;
async function applyCatalogEnrichment(target){
 try{
  const response=await fetch("./catalog.enrichment.json?v=20261129");
  if(!response.ok)return target;
  const enrichment=await response.json();
  const patches=new Map((enrichment.generations||[]).map(item=>[item.id,item]));
  for(const brand of target.brands||[]){
   for(const model of brand.models||[]){
    for(const generation of model.generations||[]){
     const patch=patches.get(generation.id);
     if(patch)Object.assign(generation,patch);
    }
   }
  }
 }catch{/* Keep the base catalog usable if optional enrichment is unavailable. */}
 return target;
}
async function start(){
 try{
  let r=await fetch(apiUrl("/api/catalog"));
  if(!r.ok&&!API_BASE_URL)r=await fetch("./catalog.json");
  if(!r.ok)throw Error("catalog");
  catalog=await applyCatalogEnrichment(await r.json());
  if(!Array.isArray(catalog.brands))throw Error("invalid catalog");
  initPicker("a");initPicker("b");
  $("#compareButton").addEventListener("click",renderComparison);
 }catch(error){
  console.error("AUTO_RAZBOR comparison catalog:",error);
  $(".compare-selectors").innerHTML='<p class="pending-data">Не удалось загрузить каталог. Вернись позже и попробуй снова.</p>';
 }
}
start();