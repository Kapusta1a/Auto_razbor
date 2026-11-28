const $=id=>document.getElementById(id);let catalog=null,selected=null,vinCandidate=null;
async function api(url,options={}){const r=await fetch(url,{credentials:"same-origin",...options,headers:{"content-type":"application/json",...(options.headers||{})}});let data={};try{data=await r.json()}catch{}if(!r.ok)throw new Error(data.error||"Ошибка запроса");return data}
function idify(s){return String(s||"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")}
function stats(){const models=catalog.brands.reduce((n,b)=>n+b.models.length,0),gens=catalog.brands.reduce((n,b)=>n+b.models.reduce((m,x)=>m+x.generations.length,0),0);$("stats").textContent=catalog.brands.length+" марок · "+models+" моделей · "+gens+" поколений"}
function renderTree(){const root=$("tree");root.innerHTML="";for(const b of catalog.brands){root.append(node(b.name+" · марка","brand",b.id));for(const m of b.models){root.append(node("↳ "+m.name,"model",m.id));for(const g of m.generations)root.append(node("· "+g.code+" ("+g.years+")","generation",g.id))}}}
function node(label,type,id){const b=document.createElement("button");b.className="tree-item "+(type==="model"?"tree-model":type==="generation"?"tree-gen":"")+(selected?.id===id?" selected":"");b.textContent=label;b.onclick=()=>select(type,id);return b}
function find(type,id){for(const b of catalog.brands){if(type==="brand"&&b.id===id)return b;for(const m of b.models){if(type==="model"&&m.id===id)return m;if(type==="generation"){const g=m.generations.find(x=>x.id===id);if(g)return g}}}return null}
function select(type,id){selected={type,id};const item=find(type,id);if(!item)return;$("empty").classList.add("hidden");$("editForm").classList.remove("hidden");$("type").textContent=type==="brand"?"МАРКА":type==="model"?"МОДЕЛЬ":"ПОКОЛЕНИЕ";$("heading").textContent=item.name||item.code;$("id").value=item.id;$("name").value=item.name||item.code;$("country").value=item.country||"";$("years").value=item.years||"";$("markets").value=(item.markets||[]).join(", ");$("countryWrap").classList.toggle("hidden",type!=="brand");$("yearsWrap").classList.toggle("hidden",type!=="generation");$("marketsWrap").classList.toggle("hidden",type!=="generation");$("generationFields").classList.toggle("hidden",type!=="generation");$("childrenActions").innerHTML="";if(type==="brand")action("＋ Добавить модель",()=>addModel(item));if(type==="model")action("＋ Добавить поколение",()=>addGeneration(item));if(type==="generation"){ $("photoSearchUrl").value=item.photoSearchUrl||"";$("images").value=JSON.stringify(item.images||[],null,2);$("specifications").value=JSON.stringify(item.specifications||[],null,2);$("premiumContent").value=JSON.stringify(item.premiumContent||{},null,2)}$("editorMessage").textContent="";renderTree()}
function action(label,fn){const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent=label;b.onclick=fn;$("childrenActions").append(b)}
function addBrand(){const name=prompt("Название марки");if(!name?.trim())return;const country=prompt("Страна производителя","Unknown")||"Unknown";const id=idify(name);if(find("brand",id)){alert("Такая марка уже есть");return}const item={id,name:name.trim(),country,models:[]};catalog.brands.push(item);renderTree();select("brand",id)}
function addModel(brand){const name=prompt("Название модели");if(!name?.trim())return;const id=idify(brand.id+"-"+name);if(find("model",id)){alert("Такая модель уже есть");return}brand.models.push({id,name:name.trim(),generations:[]});renderTree();select("model",id)}
function addGeneration(model){const code=prompt("Код поколения, например G30");if(!code?.trim())return;const id=idify(model.id+"-"+code);if(find("generation",id)){alert("Такое поколение уже есть");return}model.generations.push({id,code:code.trim(),years:"Годы уточняются",markets:["Global"],specifications:[],images:[],researchStatus:"needs-verification"});renderTree();select("generation",id)}
function saveEditor(){if(!selected)return;const item=find(selected.type,selected.id);const nextId=$("id").value.trim();if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(nextId))throw Error("ID: только латинские строчные буквы, цифры и дефисы");if(nextId!==item.id&&find(selected.type,nextId))throw Error("Такой ID уже существует");item.id=nextId;if(selected.type==="brand"){item.name=$("name").value.trim();item.country=$("country").value.trim()}else if(selected.type==="model"){item.name=$("name").value.trim()}else{item.code=$("name").value.trim();item.years=$("years").value.trim();item.markets=$("markets").value.split(",").map(x=>x.trim()).filter(Boolean);item.photoSearchUrl=$("photoSearchUrl").value.trim();item.images=JSON.parse($("images").value||"[]");item.specifications=JSON.parse($("specifications").value||"[]");item.premiumContent=JSON.parse($("premiumContent").value||"{}");}selected.id=nextId;renderTree();stats();$("editorMessage").textContent="Поля обновлены. Нажми «Сохранить изменения», чтобы записать каталог на сервер."}
async function boot(){try{const s=await api("/api/admin/session");if(!s.configured){$("loginMessage").textContent="Админ-панель ещё не настроена: владелец сервера должен задать ADMIN_PASSWORD и ADMIN_SESSION_SECRET.";return}if(s.authenticated)await enter()}catch(e){$("loginMessage").textContent=e.message+" — панель доступна на серверном домене, а не на статическом GitHub Pages."}}
async function enter(){catalog=await api("/api/admin/catalog");$("login").classList.add("hidden");$("workspace").classList.remove("hidden");$("status").textContent="Администратор";stats();renderTree()}
$("loginForm").onsubmit=async e=>{e.preventDefault();$("loginMessage").textContent="";try{await api("/api/admin/login",{method:"POST",body:JSON.stringify({password:$("password").value})});$("password").value="";await enter()}catch(err){$("loginMessage").textContent=err.message}};
$("addBrand").onclick=addBrand;$("editForm").onsubmit=e=>{e.preventDefault();try{saveEditor()}catch(err){$("editorMessage").textContent=err.message}};
$("save").onclick=async()=>{try{if(selected)saveEditor();const r=await api("/api/admin/catalog",{method:"PUT",body:JSON.stringify(catalog)});$("editorMessage").textContent="Сохранено на сервере. Марок: "+r.brands+"."}catch(e){$("editorMessage").textContent="Не удалось сохранить: "+e.message}};
$("delete").onclick=()=>{if(!selected||!confirm("Точно удалить эту запись? Действие нельзя отменить после сохранения."))return;const {type,id}=selected;if(type==="brand")catalog.brands=catalog.brands.filter(x=>x.id!==id);else if(type==="model"){for(const b of catalog.brands)b.models=b.models.filter(x=>x.id!==id)}else for(const b of catalog.brands)for(const m of b.models)m.generations=m.generations.filter(x=>x.id!==id);selected=null;$("editForm").classList.add("hidden");$("empty").classList.remove("hidden");renderTree();stats()};

function showSourceResult(value){$("sourceResult").textContent=JSON.stringify(value,null,2)}
$("vinForm").onsubmit=async e=>{e.preventDefault();vinCandidate=null;$("applyVinCandidate").disabled=true;showSourceResult({status:"Запрос к NHTSA…"});try{const result=await api("/api/admin/integrations/nhtsa/decode-vin",{method:"POST",body:JSON.stringify({vin:$("vinInput").value.trim().toUpperCase(),modelYear:Number($("vinYear").value)})});vinCandidate=result;$("applyVinCandidate").disabled=!(result.status==="decoded"&&result.candidate?.make&&result.candidate?.model);showSourceResult(result)}catch(error){showSourceResult({error:error.message})}};
$("modelsYearForm").onsubmit=async e=>{e.preventDefault();showSourceResult({status:"Поиск моделей…"});try{const params=new URLSearchParams({makeId:$("nhtsaMakeId").value,year:$("modelsYear").value});const result=await api("/api/admin/integrations/nhtsa/models-by-year?"+params.toString());showSourceResult(result)}catch(error){showSourceResult({error:error.message})}};
$("applyVinCandidate").onclick=()=>{
  if(!vinCandidate?.candidate||vinCandidate.status!=="decoded")return;
  if(!selected||selected.type!=="generation"){alert("Сначала выбери поколение в дереве каталога.");return}
  const generation=find("generation",selected.id);
  let ownerBrand=null,ownerModel=null;
  for(const brand of catalog.brands)for(const model of brand.models)if(model.generations.some(item=>item.id===generation.id)){ownerBrand=brand;ownerModel=model}
  const candidate=vinCandidate.candidate;
  const norm=value=>String(value||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
  if(!ownerBrand||!ownerModel||norm(ownerBrand.name)!==norm(candidate.make)||norm(ownerModel.name)!==norm(candidate.model)){alert("Марка или модель VIN не совпадает с выбранной записью. Выбери подходящее поколение.");return}
  const years=(String(generation.years||"").match(/(?:19|20)\d{2}/g)||[]).map(Number);
  if(!years.length||candidate.modelYear<Math.min(...years)||candidate.modelYear>Math.max(...years)){alert("Год VIN не попадает в годы выбранного поколения. Проверь поколение и его годы.");return}
  const spec={market:candidate.market,variant:candidate.variant};
  if(candidate.engine)spec.engine=candidate.engine;
  if(candidate.displacementL)spec.displacement=String(candidate.displacementL).replace(".",",")+" л";
  if(candidate.powerHp)spec.power=String(candidate.powerHp)+" л.с.";
  if(candidate.fuel)spec.fuel=candidate.fuel;
  if(candidate.transmission)spec.transmission=candidate.transmission;
  if(candidate.drivetrain)spec.drivetrain=candidate.drivetrain;
  if(candidate.bodyClass)spec.bodyStyle=candidate.bodyClass;
  spec.source=vinCandidate.sourceUrl;
  spec.sourceLabel="NHTSA vPIC VIN Decoder · модельный год "+candidate.modelYear+" · требуется редакторская проверка";
  generation.specifications=Array.isArray(generation.specifications)?generation.specifications:[];
  generation.specifications.push(spec);
  generation.researchStatus="needs-verification";
  select("generation",generation.id);
  $("editorMessage").textContent="Кандидат добавлен в редактор. Проверь характеристики и нажми «Сохранить изменения».";
  $("applyVinCandidate").disabled=true;
  showSourceResult({addedToEditor:true,specification:spec,note:"Изменения пока не сохранены на сервере."});
};
$("logout").onclick=async()=>{try{await api("/api/admin/logout",{method:"POST"})}finally{location.reload()}};boot();