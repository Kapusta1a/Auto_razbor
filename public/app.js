const tg = window.Telegram?.WebApp;
if (tg) { tg.ready(); tg.expand(); }

const $ = (id) => document.getElementById(id);
const API_BASE_URL = (() => {
  let value = String(window.AUTO_RAZBOR_API_BASE || "").trim();
  while (value.endsWith("/")) value = value.slice(0, -1);
  return value;
})();
const apiUrl = (path) => API_BASE_URL ? `${API_BASE_URL}${path}` : path;
let catalog = { brands: [] };
let activeBrand = null;
let activeModel = null;
let telegramInitData = "";
let proActive = false;
let favorites = new Set(JSON.parse(localStorage.getItem("ar-favorites") || "[]"));
const brandLogoCache = new Map();
const brandLogoObserver = typeof IntersectionObserver === "function"
  ? new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        brandLogoObserver.unobserve(entry.target);
        const brand = catalog.brands.find(item => item.id === entry.target.dataset.brand);
        if (brand) loadLogoIntoCard(entry.target, brand);
      });
    }, { rootMargin: "240px" })
  : null;

function setTelegramProfile(user) {
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ") || user?.username || "Гость";
  $("profileName").textContent = name;
  $("profileTitle").textContent = user?.first_name ? "Профиль" : "Профиль гостя";
  const initials = name === "Гость" ? "?" : name.trim().split(/\s+/).slice(0,2).map(part => part[0]).join("").toUpperCase();
  ["profileAvatar","profileAvatarLarge"].forEach(id => {
    const host = $(id);
    if (!host) return;
    host.textContent = initials;
    if (user?.photo_url) {
      const img = document.createElement("img");
      img.src = user.photo_url;
      img.alt = "Фото профиля Telegram";
      img.referrerPolicy = "no-referrer";
      host.replaceChildren(img);
    }
  });
}
function toggleProDetails() {
  const panel = $("proDetails");
  const button = $("proDetailsToggle");
  if (!panel || !button) return;
  panel.hidden = !panel.hidden;
  const expanded = !panel.hidden;
  button.setAttribute("aria-expanded", String(expanded));
  button.innerHTML = expanded ? 'Свернуть <span aria-hidden="true">⌃</span>' : 'Подробнее <span aria-hidden="true">⌄</span>';
}
function openProfile() { $("profileOverlay").hidden = false; document.body.classList.add("profile-open"); }
function closeProfile() { $("profileOverlay").hidden = true; document.body.classList.remove("profile-open"); }
$("proDetailsToggle")?.addEventListener("click", toggleProDetails);

async function loadProConfig() {
  try {
    const response = await fetch(apiUrl("/api/telegram/pro/config"));
    if (!response.ok) return;
    const config = await response.json();
    const price = $("proPrice");
    if (price && Number.isFinite(config.priceStars)) price.textContent = config.priceStars + " ⭐";
  } catch { /* Keep the displayed default price while the API is unavailable. */ }
}

async function refreshProStatus() {
  if (!telegramInitData) return false;
  try {
    const response = await fetch(apiUrl("/api/telegram/pro/status"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ initData: telegramInitData })
    });
    if (!response.ok) return false;
    const status = await response.json();
    proActive = Boolean(status.active);
    const note = $("paymentNote");
    if (note) {
      note.textContent = proActive
        ? "⭐ AUTO_RAZBOR PRO активен до " + new Date(status.expiresAt).toLocaleDateString("ru-RU") + ". Подписку можно продлить заранее."
        : "Оплата проходит через Telegram Stars. Подписка автоматически продлевается каждые 30 дней; отменить автопродление можно в настройках Telegram.";
    }
    document.querySelectorAll("[data-buy-plan]").forEach(button => {
      button.textContent = proActive ? "Продлить PRO" : "Оформить PRO";
    });
    return proActive;
  } catch { return false; }
}

async function purchasePro(button) {
  const note = $("paymentNote");
  const showNote = message => { if (note) note.textContent = message; };
  if (!telegramInitData || !tg) {
    showNote("Для покупки открой AUTO_RAZBOR через Telegram-бота, чтобы Telegram мог подтвердить аккаунт.");
    return;
  }
  if (!$("proTermsAccepted")?.checked) {
    showNote("Перед оплатой прочитай условия командой /terms в боте и отметь согласие с условиями.");
    return;
  }
  const originalText = button?.textContent || "Оформить PRO";
  if (button) { button.disabled = true; button.textContent = "Создаём счёт…"; }
  try {
    const response = await fetch(apiUrl("/api/telegram/pro/invoice"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ initData: telegramInitData })
    });
    const result = await response.json();
    if (!response.ok || !result.invoiceUrl) throw new Error(result.error || "Не удалось создать счёт");
    showNote("Счёт создан. Подтверди оплату в окне Telegram Stars.");
    if (typeof tg.openInvoice !== "function") {
      window.open(result.invoiceUrl, "_blank", "noopener");
      showNote("Счёт открыт в Telegram. После оплаты вернись в приложение и обнови профиль.");
      return;
    }
    tg.openInvoice(result.invoiceUrl, async paymentStatus => {
      if (paymentStatus === "paid") {
        showNote("Платёж получен Telegram. Проверяем активацию PRO…");
        for (let attempt = 0; attempt < 6; attempt++) {
          if (await refreshProStatus()) break;
          await new Promise(resolve => setTimeout(resolve, 1200));
        }
        if (proActive) showNote("⭐ AUTO_RAZBOR PRO активирован! Все экспертные материалы доступны.");
        else showNote("Telegram подтвердил оплату. Активация доступа обрабатывается — обнови профиль через несколько секунд.");
      } else if (paymentStatus === "cancelled") {
        showNote("Оплата отменена. Деньги не списаны.");
      } else if (paymentStatus === "failed") {
        showNote("Не удалось провести оплату. Попробуй ещё раз.");
      } else if (paymentStatus === "pending") {
        showNote("Платёж обрабатывается. Проверь статус немного позже.");
      }
    });
  } catch (error) {
    showNote(error.message || "Не удалось начать оплату. Попробуй позже.");
  } finally {
    if (button) { button.disabled = false; button.textContent = proActive ? "Продлить PRO" : originalText; }
  }
}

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

async function init() {
  try {
    let response = await fetch(apiUrl("/api/catalog"));
    if (!response.ok && !API_BASE_URL) response = await fetch("./catalog.json");
    if (!response.ok) throw new Error("catalog");
    catalog = await applyCatalogEnrichment(await response.json());
    const stats = catalog.brands.reduce((a, b) => {
      a.models += b.models.length;
      a.generations += b.models.reduce((n, m) => n + m.generations.length, 0);
      return a;
    }, { models: 0, generations: 0 });
    $("count").textContent = `${catalog.brands.length} марок · ${stats.models} моделей · ${stats.generations} поколений`;
    renderBrands();
    const initData = tg?.initData;
    if (initData) {
      telegramInitData = initData;
      try {
        const auth = await fetch(apiUrl("/api/telegram/auth"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ initData })
        });
        if (auth.ok) {
          const result = await auth.json();
          setTelegramProfile({ ...(tg?.initDataUnsafe?.user || {}), ...(result.user || {}) });
        } else setTelegramProfile(tg?.initDataUnsafe?.user);
      } catch { setTelegramProfile(tg?.initDataUnsafe?.user); }
      await loadProConfig();
      await refreshProStatus();
    }
  } catch {
    $("catalog").innerHTML = '<p class="loading">Не удалось загрузить каталог. Попробуйте обновить приложение.</p>';
  }
}

function allModels() {
  return catalog.brands.flatMap(brand => brand.models.map(model => ({ brand, model })));
}

function renderBrands(filter = $("search").value) {
  if (brandLogoObserver) brandLogoObserver.disconnect();
  const q = filter.trim().toLocaleLowerCase("ru");
  const modelMatchesFor = brand => q ? brand.models.filter(model => {
    const haystack = [model.name, ...model.generations.flatMap(gen => [gen.code, gen.years, ...(gen.markets || [])])]
      .join(" ").toLocaleLowerCase("ru");
    return haystack.includes(q);
  }) : [];
  const matches = catalog.brands.filter(brand => {
    const haystack = [brand.name, brand.country, ...brand.models.flatMap(model =>
      [model.name, ...model.generations.flatMap(gen => [gen.code, gen.years, ...(gen.markets || [])])]
    )].join(" ").toLocaleLowerCase("ru");
    return haystack.includes(q);
  });
  const matchedModelCount = matches.reduce((sum, brand) => sum + modelMatchesFor(brand).length, 0);
  const totals = catalog.brands.reduce((sum, brand) => {
    sum.models += brand.models.length;
    sum.generations += brand.models.reduce((count, model) => count + model.generations.length, 0);
    return sum;
  }, {models:0,generations:0});
  $("catalog").innerHTML = matches.map(brand => {
    const modelMatches = modelMatchesFor(brand);
    const matchLine = modelMatches.length
      ? `<small class="model-years">Совпадения: ${modelMatches.slice(0, 3).map(model => escapeHtml(model.name)).join(", ")}${modelMatches.length > 3 ? " +" + (modelMatches.length - 3) : ""}</small>`
      : "";
    return `
    <button class="brand-card" data-brand="${escapeHtml(brand.id)}">
      <span class="brand-monogram">${escapeHtml(monogram(brand.name))}</span>
      <span class="card-copy"><b>${escapeHtml(brand.name)}</b><small>${brand.models.length} моделей · ${escapeHtml(brand.country)}</small>${matchLine}</span>
      <span class="card-arrow">↗</span>
    </button>`;
  }).join("") || '<p class="loading">Ничего не найдено. Попробуйте другую марку, модель или код поколения.</p>';
  $("catalog").querySelectorAll("[data-brand]").forEach((btn, index) => {
    btn.addEventListener("click", () => showBrand(btn.dataset.brand));
    const brand = catalog.brands.find(item => item.id === btn.dataset.brand);
    if (brand && brandLogoObserver) brandLogoObserver.observe(btn);
    else if (brand && index < 12) loadLogoIntoCard(btn, brand);
  });
  $("count").textContent = q
    ? `${matches.length} марок · ${matchedModelCount} совпадений по моделям`
    : `${catalog.brands.length} марок · ${totals.models} моделей · ${totals.generations} поколений`;
}

function showBrand(id) {
  activeBrand = catalog.brands.find(brand => brand.id === id);
  activeModel = null;
  if (!activeBrand) return;
  $("details").classList.remove("hidden");
  $("details").innerHTML = `
    <button class="back" id="backBrands">← Все марки</button>
    <div class="detail-kicker">МАРКА · ${escapeHtml(activeBrand.country)}</div>
    <div class="detail-heading"><div><h2>${escapeHtml(activeBrand.name)}</h2><p>${activeBrand.models.length} моделей в каталоге</p><p id="brandLogoCredit" class="brand-logo-credit">Поиск логотипа с указанием лицензии…</p></div><span class="detail-monogram" id="brandDetailLogo">${escapeHtml(monogram(activeBrand.name))}</span></div>
    <div class="model-list">${activeBrand.models.map(model => `
      <button class="model-card model-card-rich" data-model="${escapeHtml(model.id)}">
        <span class="model-card-image">${model.generations.find(gen => gen.images?.length)?.images?.[0] ? `<img src="${safeUrl(model.generations.find(gen => gen.images?.length).images[0].url)}" alt="${escapeHtml(activeBrand.name + " " + model.name)}" loading="lazy">` : `<span class="model-image-placeholder"><b>${escapeHtml(monogram(model.name))}</b></span>`}</span>
        <span class="model-card-copy"><b>${escapeHtml(model.name)}</b><small>${model.generations.length ? model.generations.length + " поколений" : "Поколения уточняются"}</small><span class="model-years">${escapeHtml(yearRange(model.generations))}</span>${(() => { const codes = model.externalSources?.vehiclesDb?.availableMarkets || []; const labels = codes.slice(0, 3).map(marketLabel); return codes.length ? `<small class="model-years">В базе отмечены рынки: ${escapeHtml(labels.join(", "))}${codes.length > 3 ? " +" + (codes.length - 3) : ""}</small>` : model.researchStatus === "needs-verification" ? "<small class=\"model-years\">Поколения и версии проверяются</small>" : ""; })()}<span class="model-card-link">Смотреть модель <span aria-hidden="true">↗</span></span></span>
      </button>`).join("")}</div>
    <div id="modelDetails"></div>`;
  $("backBrands").addEventListener("click", closeDetails);
  loadBrandLogo(activeBrand).then(logo => {
    const mark = $("brandDetailLogo"), credit = $("brandLogoCredit");
    if (!logo || !mark || !credit) return;
    mark.innerHTML = '<img class="brand-logo-img detail-brand-logo" src="' + safeUrl(logo.url) + '" alt="' + escapeHtml(activeBrand.name) + ' логотип">';
    credit.innerHTML = 'Логотип: <a href="' + safeUrl(logo.sourceUrl) + '" target="_blank" rel="noopener">источник</a> · ' + escapeHtml(logo.license) + ' · ' + escapeHtml(logo.artist) + (logo.licenseUrl ? ' · <a href="' + safeUrl(logo.licenseUrl) + '" target="_blank" rel="noopener">условия лицензии</a>' : "");
  });
  $("details").querySelectorAll("[data-model]").forEach(btn =>
    btn.addEventListener("click", () => showModel(btn.dataset.model))
  );
  $("details").querySelectorAll(".model-card-rich").forEach((card, index) => {
    const model = activeBrand.models[index];
    if (model && model.generations.length && !model.generations.some(gen => gen.images?.length)) {
      loadCommonsPhoto(card, activeBrand.name, model.name, {code:"", years:yearRange(model.generations)});
    }
  });
  $("details").scrollIntoView({ behavior: "smooth", block: "start" });
}

function showModel(id) {
  activeModel = activeBrand?.models.find(model => model.id === id);
  if (!activeModel) return;
  const isFavorite = favorites.has(activeModel.id);
  $("modelDetails").innerHTML = `
    <section class="model-detail">
      <div class="model-detail-top">
        <div><p class="detail-kicker">КАРТОЧКА МОДЕЛИ</p><h3>${escapeHtml(activeBrand.name)} ${escapeHtml(activeModel.name)}</h3></div>
        <button class="favorite-btn ${isFavorite ? "is-favorite" : ""}" id="favoriteBtn" aria-label="Добавить в избранное">${isFavorite ? "★ В избранном" : "☆ В избранное"}</button>
      </div>
      <p class="model-summary">${activeModel.generations.length ? "Выбери поколение, чтобы посмотреть фотографии, характеристики и подробный разбор." : "Модель найдена в глобальном каталоге. Поколения и технические характеристики ещё проходят проверку."}</p>
      <div class="generation-list">${activeModel.generations.length ? activeModel.generations.map((gen, index) => {
        const photo = gen.images?.[0];
        return `
        <button type="button" class="generation-card generation-card-rich generation-open" data-generation="${escapeHtml(gen.id)}">
          <span class="generation-card-image">${photo ? `<img src="${safeUrl(photo.url)}" alt="${escapeHtml(photo.caption || activeModel.name + " " + gen.code)}" loading="lazy">` : `<span class="generation-image-placeholder"><b>${escapeHtml(gen.code)}</b><small>AUTO_RAZBOR</small></span>`}</span>
          <span class="generation-info">
            <span class="generation-card-kicker">ПОКОЛЕНИЕ ${String(index + 1).padStart(2, "0")}</span>
            <b>${escapeHtml(activeModel.name)} · ${escapeHtml(gen.code)}</b>
            <span class="generation-years">${escapeHtml(gen.years)}</span>
            <small>${escapeHtml((gen.markets || []).join(" · ") || "Рынки уточняются")}</small>
            <span class="generation-card-link">Открыть карточку <span aria-hidden="true">↗</span></span>
          </span>
        </button>`;
      }).join("") : '<p class="data-note">Поколения будут добавлены после проверки официальных источников. Мы не подставляем неподтверждённые годы и характеристики.</p>'}</div>
      <p class="data-note">Характеристики зависят от рынка, года выпуска и комплектации. Для точного подбора запчастей сверяйте VIN и код двигателя.</p>
    </section>`;
  $("favoriteBtn").addEventListener("click", toggleFavorite);
  $("details").querySelectorAll("[data-generation]").forEach(button =>
    button.addEventListener("click", () => { const params = new URLSearchParams({ brand: activeBrand.id, model: activeModel.id, generation: button.dataset.generation }); const target = new URL("./generation.html", window.location.href); target.search = params.toString(); target.hash = "generationContent"; window.location.assign(target.href); })
  );
  $("details").querySelectorAll(".generation-card-rich").forEach((card, index) => {
    const gen = activeModel.generations[index];
    if (gen && !gen.images?.length) loadCommonsPhoto(card, activeBrand.name, activeModel.name, gen);
  });
  // После выбора модели сразу показываем её карточку, а не оставляем её внизу списка.
  requestAnimationFrame(() => $("modelDetails")?.scrollIntoView({ behavior: "smooth", block: "start" }));
}

function showGeneration(generationId) {
  const gen = activeModel?.generations.find(item => item.id === generationId);
  if (!gen) return;
  const photos = (gen.images || []).map(photo => `
    <figure class="generation-photo"><img src="${safeUrl(photo.url)}" alt="${escapeHtml(photo.caption || activeModel.name + " " + gen.code)}"><figcaption>Фото: <a href="${safeUrl(photo.sourceUrl)}" target="_blank" rel="noopener">источник</a> · ${escapeHtml(photo.author || "")} · ${escapeHtml(photo.license || "")}</figcaption></figure>`).join("");
  const specs = (gen.specifications || []).map(spec => `
    <section class="spec-card"><b>${escapeHtml(spec.variant)}</b><small>${escapeHtml(spec.market)}</small><dl>${[["Двигатель",spec.engine],["Объём",spec.displacement],["Топливо",spec.fuel],["Мощность",spec.power],["Крутящий момент",spec.torque],["КПП",spec.transmission],["Привод",spec.drivetrain]].filter(pair=>pair[1]).map(pair=>`<div><dt>${pair[0]}</dt><dd>${escapeHtml(pair[1])}</dd></div>`).join("")}</dl><a class="spec-source" href="${safeUrl(spec.source)}" target="_blank" rel="noopener">${escapeHtml(spec.sourceLabel || "Источник данных")}</a></section>`).join("");
  const premium = gen.premiumContent || {};
  const hasPremium = ["weaknesses","bestEngines","worstEngines","pros","cons","buyingTips"].some(key => Array.isArray(premium[key]) && premium[key].length);
  const premiumBlock = hasPremium ? `
    <div class="premium-content">
      ${premiumSection("Типичные болячки", premium.weaknesses)}
      ${premiumSection("Лучшие моторы", premium.bestEngines)}
      ${premiumSection("Моторы, к которым стоит присмотреться с осторожностью", premium.worstEngines)}
      ${premiumSection("Плюсы поколения", premium.pros)}
      ${premiumSection("Минусы поколения", premium.cons)}
      ${premiumSection("Что проверить перед покупкой", premium.buyingTips)}
      <small>Материалы должны проверяться по конкретному рынку, мотору и году выпуска.</small>
    </div>` : `
    <div class="premium-lock">
      <div class="lock-icon">✦</div><h3>Полный разбор поколения — в подписке</h3>
      <p>Типичные неисправности, ресурс узлов, лучшие и проблемные моторы, плюсы и минусы, чек-лист осмотра и советы перед покупкой.</p>
      <button type="button" class="subscribe-cta" data-subscriptions>Посмотреть подписки</button>
      <small>Экспертные материалы для этого поколения ещё готовятся. Не будем выдавать непроверенные советы за факты.</small>
    </div>`;
  $("modelDetails").innerHTML = `
    <section class="generation-page">
      <button type="button" class="back" id="backToModel">← Назад к поколениям</button>
      <p class="detail-kicker">КАРТОЧКА ПОКОЛЕНИЯ</p>
      <h3>${escapeHtml(activeBrand.name)} ${escapeHtml(activeModel.name)} · ${escapeHtml(gen.code)}</h3>
      <p class="generation-years">${escapeHtml(gen.years)} · ${escapeHtml((gen.markets || []).join(", "))}</p>
      <div class="generation-gallery">${photos}<div id="generationPhotoLookup"></div></div>
      <h4>Характеристики</h4>
      ${specs || '<p class="pending-data">Подтверждённые характеристики для этого поколения пока добавляются. <a href="' + safeUrl(gen.researchUrl) + '" target="_blank" rel="noopener">Открыть источники для проверки ↗</a></p>'}
      <p class="data-note">Параметры зависят от рынка и комплектации. Проверяйте VIN и код двигателя.</p>
      <h4>Подробный разбор</h4>
      ${premiumBlock}
    </section>`;
  $("backToModel").addEventListener("click", () => showModel(activeModel.id));
  $("modelDetails").querySelector("[data-subscriptions]")?.addEventListener("click", () => {
    openProfile();
  });
  if (!gen.images?.length) loadCommonsPhoto($("generationPhotoLookup"), activeBrand.name, activeModel.name, gen);
  $("modelDetails").scrollIntoView({behavior:"smooth",block:"start"});
}

function premiumSection(title, items) {
  if (!Array.isArray(items) || !items.length) return "";
  return `<section class="premium-section"><h4>${title}</h4><ul>${items.map(item=>`<li>${escapeHtml(item)}</li>`).join("")}</ul></section>`;
}

function toggleFavorite() {
  if (!activeModel) return;
  if (favorites.has(activeModel.id)) favorites.delete(activeModel.id);
  else favorites.add(activeModel.id);
  localStorage.setItem("ar-favorites", JSON.stringify([...favorites]));
  showModel(activeModel.id);
}

function closeDetails() {
  $("details").classList.add("hidden");
  $("details").innerHTML = "";
  activeBrand = null;
  activeModel = null;
}

function yearRange(generations) {
  if (!generations.length) return "Годы не указаны";
  const years = generations.map(g => g.years).filter(Boolean);
  return years.length ? years[0].split(/[–-]/)[0] + " — " + years[years.length - 1].split(/[–-]/).pop() : "Годы не указаны";
}
const regionNames = (() => {
  try { return new Intl.DisplayNames(["ru"], {type:"region"}); }
  catch { return null; }
})();
function marketLabel(code) {
  const value = String(code || "").toUpperCase();
  if (!value) return "";
  try { return regionNames?.of(value) || value; }
  catch { return value; }
}
async function loadBrandLogo(brand) {
  if (brandLogoCache.has(brand.id)) return brandLogoCache.get(brand.id);
  const task = (async () => {
    try {
      // Use Wikidata logo property (P154), never a general image search.
      const search = new URL("https://www.wikidata.org/w/api.php");
      search.search = new URLSearchParams({action:"wbsearchentities",search:brand.name,language:"en",format:"json",origin:"*"}).toString();
      const sr = await fetch(search.toString()); if (!sr.ok) return null;
      const hits = (await sr.json()).search || [];
      let filename = "";
      // Prefer an exact company-name match; avoid accidentally displaying a similarly
      // named product, team, person, or unrelated organization as the car marque logo.
      const normalizedName = String(brand.name).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
      const rankedHits = [...hits].sort((a, b) => {
        const score = item => {
          const label = String(item.label || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
          const description = String(item.description || "").toLowerCase();
          return (label === normalizedName ? 100 : label.includes(normalizedName) ? 50 : 0)
            + (/automobile|motor|vehicle|car manufacturer|automotive/i.test(description) ? 20 : 0);
        };
        return score(b) - score(a);
      });
      for (const hit of rankedHits.slice(0, 8)) {
        const entityUrl = new URL("https://www.wikidata.org/w/api.php");
        entityUrl.search = new URLSearchParams({action:"wbgetentities",ids:hit.id,props:"claims|labels|descriptions",languages:"en",format:"json",origin:"*"}).toString();
        const er = await fetch(entityUrl.toString()); if (!er.ok) continue;
        const entity = (await er.json()).entities?.[hit.id];
        const label = String(entity?.labels?.en?.value || hit.label || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
        const description = String(entity?.descriptions?.en?.value || hit.description || "");
        const exactOrClose = label === normalizedName || label.includes(normalizedName) || normalizedName.includes(label);
        const automotive = /automobile|motor|vehicle|car manufacturer|automotive|motor vehicle/i.test(description);
        const claim = entity?.claims?.P154?.[0]?.mainsnak?.datavalue?.value;
        if (claim && typeof claim === "string" && (exactOrClose || automotive)) { filename = claim; break; }
      }
      if (!filename) return null;
      const commons = new URL("https://commons.wikimedia.org/w/api.php");
      commons.search = new URLSearchParams({action:"query",titles:"File:"+filename,prop:"imageinfo",iiprop:"url|extmetadata",iiurlwidth:"240",format:"json",origin:"*"}).toString();
      const cr = await fetch(commons.toString()); if (!cr.ok) return null;
      const pages = Object.values((await cr.json()).query?.pages || {});
      const page = pages.find(item => item.imageinfo?.[0]); if (!page) return null;
      const info = page.imageinfo[0], meta = info.extmetadata || {};
      const clean = key => String(meta[key]?.value || "").replace(/<[^>]*>/g, "").trim();
      const license = clean("LicenseShortName") || clean("UsageTerms") || "";
      const licenseKey = license.toLowerCase();
      const acceptable = /public domain|pd-textlogo|pd-ineligible|cc by|cc-by|cc by-sa|cc-by-sa|creative commons/i.test(licenseKey);
      if (!acceptable || !(info.thumburl || info.url)) return null;
      return {url:info.thumburl || info.url,sourceUrl:info.descriptionurl,license:license,licenseUrl:clean("LicenseUrl"),artist:clean("Artist") || clean("Credit") || "Сведения об авторе — на странице файла"};
    } catch { return null; }
  })();
  brandLogoCache.set(brand.id, task); return task;
}

function loadLogoIntoCard(btn, brand) {
  loadBrandLogo(brand).then(logo => {
    if (!logo || !btn.isConnected) return;
    const mark = btn.querySelector(".brand-monogram");
    if (mark) mark.innerHTML = '<img class="brand-logo-img" src="' + safeUrl(logo.url) + '" alt="' + escapeHtml(brand.name) + ' логотип" loading="lazy">';
    btn.title = "Логотип: " + logo.license + " · " + logo.artist + " · Источник: Wikimedia Commons";
  });
}

function monogram(name) { return String(name).replace(/[^A-Za-zА-Яа-я0-9]/g, "").slice(0, 2).toUpperCase(); }
async function loadCommonsPhoto(card, brandName, modelName, gen) {
  const host = card.querySelector(".generation-card-image, .model-card-image");
  if (!host || card.dataset.photoLookup === "done") return;
  card.dataset.photoLookup = "done";
  const yearMatch = String(gen.years || "").match(/(?:19|20)\d{2}/);
  const year = yearMatch ? yearMatch[0] : "";
  const terms = [brandName, modelName, gen.code, year].filter(Boolean).join(" ");
  const endpoint = new URL("https://commons.wikimedia.org/w/api.php");
  endpoint.search = new URLSearchParams({
    action: "query", generator: "search", gsrsearch: terms, gsrnamespace: "6",
    gsrlimit: "8", prop: "imageinfo", iiprop: "url|extmetadata",
    iiurlwidth: "1000", format: "json", origin: "*"
  }).toString();
  try {
    const response = await fetch(endpoint.toString());
    if (!response.ok) throw new Error("Commons API unavailable");
    const payload = await response.json();
    const pages = Object.values(payload.query?.pages || {});
    const normalize = value => String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9а-яё]+/g, "");
    const brandKey = normalize(brandName), modelKey = normalize(modelName);
    const codeKey = normalize(gen.code), yearKey = normalize(year);
    const candidate = pages.filter(page => {
      const meta = page.imageinfo?.[0]?.extmetadata || {};
      const license = String(meta.LicenseShortName?.value || meta.UsageTerms?.value || "");
      const licenseKey = license.toLowerCase();
      const artist = meta.Artist?.value || meta.Credit?.value || "";
      const info = page.imageinfo?.[0];
      const url = info?.thumburl || info?.url;
      const titleKey = normalize(page.title);
      const modelMatch = modelKey.length >= 3 && titleKey.includes(modelKey);
      const contextMatch = (brandKey && titleKey.includes(brandKey))
        || (codeKey && titleKey.includes(codeKey))
        || (yearKey && titleKey.includes(yearKey));
      const reusableLicense = /(public domain|cc0|cc-zero|cc by(?:-sa|-nd)?(?:\s|$)|cc-by(?:-sa|-nd)?(?:\s|$))/i.test(licenseKey)
        && !/(non.?commercial|\bNC\b)/i.test(licenseKey);
      return url && info?.descriptionurl && modelMatch && contextMatch
        && reusableLicense && artist && !/unknown|no license|без лицензии/i.test(licenseKey);
    }).sort((a, b) => {
      const score = page => {
        const titleKey = normalize(page.title);
        return (brandKey && titleKey.includes(brandKey) ? 4 : 0)
          + (codeKey && titleKey.includes(codeKey) ? 3 : 0)
          + (yearKey && titleKey.includes(yearKey) ? 2 : 0)
          + (modelKey && titleKey.includes(modelKey) ? 5 : 0);
      };
      return score(b) - score(a);
    })[0];
    if (!candidate || !card.isConnected) return;
    const info = candidate.imageinfo[0], meta = info.extmetadata || {};
    const value = key => String(meta[key]?.value || "").replace(/<[^>]*>/g, "").trim();
    const license = value("LicenseShortName") || value("UsageTerms");
    const artist = value("Artist") || value("Credit") || "Автор указан на странице файла";
    const img = document.createElement("img");
    img.src = info.thumburl || info.url;
    img.alt = [brandName, modelName, gen.code].filter(Boolean).join(" ");
    img.loading = "lazy";
    img.title = "Фото: " + artist + " · Лицензия: " + license + " · Источник: Wikimedia Commons";
    host.replaceChildren(img);
  } catch {
    // Keep the neutral placeholder if a licensed photo cannot be verified.
  }
}

function safeUrl(value) {
  try { const url = new URL(String(value || ""), window.location.href); return ["https:", "http:"].includes(url.protocol) ? url.href : "#"; }
  catch { return "#"; }
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

$("profileButton").addEventListener("click", openProfile);
$("closeProfile").addEventListener("click", closeProfile);
$("profileOverlay").addEventListener("click", event => { if (event.target === $("profileOverlay")) closeProfile(); });
document.addEventListener("keydown", event => { if (event.key === "Escape") closeProfile(); });

$("search").addEventListener("input", () => {
  closeDetails();
  renderBrands();
});
document.querySelectorAll("[data-buy-plan]").forEach(button => {
  button.addEventListener("click", () => {
    purchasePro(button);
    $("paymentNote").scrollIntoView({behavior:"smooth",block:"nearest"});
  });
});
setTelegramProfile(tg?.initDataUnsafe?.user);
init();


const upcomingTabs = {
  news: {title:"Автомобильные новости",description:"Новинки автопрома, премьеры, рестайлинги, новые двигатели и новости автомобильного рынка — готовим для тебя."},
  video: {title:"Видео",description:"Обзоры, тест-драйвы, проекты владельцев и автомобильные видео появятся в этом разделе."}
};
function activateMainTab(tab) {
  document.querySelectorAll("[data-main-tab]").forEach(button => button.classList.toggle("is-active", button.dataset.mainTab === tab));
  const isCatalog = tab === "catalog" || tab === "profile";
  $("heroSection").hidden = !isCatalog;
  $("catalogView").hidden = !isCatalog;
  $("comingSoonView").hidden = isCatalog;
  if (tab === "profile") {
    document.querySelector('[data-main-tab="catalog"]').classList.remove("is-active");
    document.querySelector('[data-main-tab="profile"]').classList.add("is-active");
    openProfile();
    return;
  }
  if (tab === "catalog") {
    window.scrollTo({top:0,behavior:"smooth"});
    return;
  }
  if (tab === "news") { window.location.href = "./news.html"; return; }
  if (tab === "video") { window.location.href = "./video.html"; return; }
  const section = upcomingTabs[tab];
  if (section) {
    $("comingSoonTitle").textContent = section.title;
    $("comingSoonDescription").textContent = section.description;
    window.scrollTo({top:0,behavior:"smooth"});
  }
}
document.querySelectorAll("[data-main-tab]").forEach(button => {
  button.addEventListener("click", () => activateMainTab(button.dataset.mainTab));
});
const pageParams = new URLSearchParams(location.search);
const requestedTab = pageParams.get("tab");
if (requestedTab && ["catalog","video","profile"].includes(requestedTab)) activateMainTab(requestedTab);
if (pageParams.get("openSubscriptions") === "1") {
  activateMainTab("profile");
  requestAnimationFrame(() => $("subscriptions")?.scrollIntoView({behavior:"smooth",block:"start"}));
}
