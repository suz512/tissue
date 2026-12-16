(() => {
  "use strict";

  /* ───────── 유틸 ───────── */
  const $ = (s) => document.querySelector(s);
  const pad = (n) => String(n).padStart(2, "0");
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  // 새 글은 매일 오전 9시에 바뀌어요. 9시 전에는 전날 이슈를 보여줘요.
  const ROLLOVER_H = 9;
  const issueDate = () => new Date(Date.now() - ROLLOVER_H * 3600000);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dur = (ms) => (reduced ? 1 : ms);
  // Web Animation 완료 대기 (finished가 늦게 오는 환경 대비 타이머 백업)
  const play = (el, kf, opts) => {
    const an = el.animate(kf, opts);
    const p = new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; res(an); } };
      an.finished.then(fin, fin);
      setTimeout(fin, (opts.duration || 0) + (opts.delay || 0) + 120);
    });
    p.anim = an;
    return p;
  };

  const CAT = Object.fromEntries(window.CATEGORIES.map((c, i) => [c.key, { ...c, order: i }]));
  const BY_ID = Object.fromEntries(window.ISSUES.map((a) => [a.id, a]));

  /* ───────── 저장소 ───────── */
  const STORE = "tissue-issue:v1";
  const load = () => {
    try { return JSON.parse(localStorage.getItem(STORE)) || { reads: {}, archive: [] }; }
    catch { return { reads: {}, archive: [] }; }
  };
  const params = new URLSearchParams(location.search);
  if (params.has("reset")) {
    localStorage.removeItem(STORE);
    history.replaceState(null, "", location.pathname);
  }
  let store = load();
  const save = () => localStorage.setItem(STORE, JSON.stringify(store));

  /* ───────── 오늘의 이슈 ───────── */
  let today, articles;
  function setupDay() {
    today = keyOf(issueDate());
    const scheduled = window.SCHEDULE[today];
    if (scheduled) {
      articles = scheduled.map((id) => BY_ID[id]).filter(Boolean);
    } else {
      const dayNo = Math.floor(new Date(today + "T00:00:00").getTime() / 86400000);
      articles = window.CATEGORIES.map((c) => {
        const pool = window.ISSUES.filter((a) => a.cat === c.key);
        return pool.length ? pool[dayNo % pool.length] : null;
      }).filter(Boolean);
    }
    // 하루 순서: 출시 소식(항상 첫 장) → 그래픽 → 마케팅 → 일상 트렌드 → AI → 프로덕트
    articles.sort((x, y) => (CAT[x.cat]?.order ?? 99) - (CAT[y.cat]?.order ?? 99));
  }
  const readIds = () => store.reads[today] || [];
  const unread = () => articles.filter((a) => !readIds().includes(a.id));

  let current = null; // 읽는 중
  let mode = "new"; // new | reread
  let busy = false;

  /* ───────── 읽기 화면 마크업 (휴지 한 칸 = 이 화면을 그대로 축소) ───────── */
  function formatDot(key) {
    const [y, m, d] = key.split("-");
    return `${y}.${m}.${d}`;
  }

  // 제목을 의미 덩어리로 묶어, 줄바꿈이 덩어리 사이에서만 일어나게 함
  // 새 글은 "이스타항공이|20년 만에|소문자가 됐어요"처럼 |로 나누고, 예전 글은 쉼표 기준
  const titleHTML = (t) =>
    (t.includes("|") ? t.split("|").map((x) => x.trim()) : t.split(/(?<=,)\s+/))
      .map((x) => `<span class="tseg">${x}</span>`).join(" ");

  function cardMarkup(a, m = "new", mini = false) {
    const c = CAT[a.cat];
    // 문단 옆 출처 아이콘 (b.s = sources 인덱스 배열)
    const icon = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
    const cite = (b) => mini || !b.s?.length ? "" : b.s.map((i) => a.sources?.[i]).filter(Boolean)
      .map((x) => `<a class="cite" href="${x.url}" target="_blank" rel="noopener noreferrer" data-tip="${x.label.replace(/"/g, "&quot;")}" aria-label="출처: ${x.label.replace(/"/g, "&quot;")}">${icon}</a>`).join("");
    const blocks = (mini ? a.body.slice(0, 5) : a.body)
      .map((b) => (b.t ? `<div class="item" style="--c:${c.color}"><h4>${b.t}</h4><p>${b.p}${cite(b)}</p></div>` : b.p ? `<p>${b.p}${cite(b)}</p>` : b.h ? `<h3>${b.h}</h3>` : b.q ? `<blockquote>${b.q}</blockquote>`
        : b.img ? `<figure class="inline"><img src="${b.img}" alt="${b.alt || ""}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()" />${b.credit ? `<figcaption>${b.credit}</figcaption>` : ""}</figure>` : ""))
      .join("");
    const take = !mini && a.takeaway?.length
      ? `<div class="takeaway"><b>Key takeaways</b><ul>${a.takeaway.map((t) => `<li>${t}</li>`).join("")}</ul></div>`
      : "";
    return `
      <div class="card-head">
        <div class="meta">
          <span class="cat">${c.en}</span>
          <span class="meta-r">${formatDot(a.date || today)} · ${a.minutes}분</span>
        </div>
        ${mini ? "" : `<button class="icon-btn close" data-act="close" aria-label="다시 감기">✕</button>`}
      </div>
      <div class="card-scroll">
        <div class="card-body">
          <h1>${titleHTML(a.title)}</h1>
          <figure class="hero${a.image ? "" : " empty"}" style="--c:${c.color}">
            ${a.image ? `<img src="${a.image}" alt="${a.imageAlt || ""}" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('empty');this.remove()" />` : `<span>${c.en}</span>`}
            ${a.imageCredit ? `<figcaption>${a.imageCredit}</figcaption>` : ""}
          </figure>
          <p class="lead">${a.lead}</p>
          <div class="rule"></div>
          ${blocks}${take}
        </div>
        ${mini ? "" : `<div class="finish">
          <button class="done-btn" data-act="done">${m === "new" ? "다 읽었어요 보관함에 넣기" : "보관함에 다시 넣기"} <span class="arrow">↓</span></button>
          <p class="finish-hint">카드를 잡고 아래로 끌거나 꾸욱 눌러<br />보관함으로 옮겨 넣을 수 있어요</p>
        </div>`}
      </div>`;
  }

  // 읽기 카드 크기 (CSS 변수로도 공유)
  // 펼친 카드가 보관함과 가로로 겹치면(모바일) 위로 붙이고, 보관함 바로 위에서 끝나게 함
  const CARD_ARCHIVE_GAP = 20;
  const cardSize = () => {
    const w = Math.round(Math.min(640, innerWidth * 0.92));
    let h = Math.round(Math.min(innerHeight * 0.88, 940)), top = null;
    const ar = document.getElementById("archiveBtn");
    if (ar && innerWidth / 2 + w / 2 > ar.offsetLeft - 16) {
      top = Math.max(12, Math.round((innerWidth - w) / 2)); // 위 여백 = 양옆 여백
      // 펼친 카드 아래 끝 ~ 보관함 폴더 그래픽 위 끝: 어느 기기든 같은 고정 여백
      h = Math.max(320, Math.floor(ar.offsetTop - CARD_ARCHIVE_GAP - top));
    }
    return { w, h, top };
  };
  function applyCardSize() {
    const { w, h, top } = cardSize();
    document.documentElement.style.setProperty("--cw", `${w}px`);
    document.documentElement.style.setProperty("--ctop", top == null ? "" : `${top}px`);
    document.documentElement.classList.toggle("card-top", top != null);
    document.documentElement.style.setProperty("--ch", `${h}px`);
  }

  // 폭 w에 맞춰 읽기 화면을 그대로 축소한 시트
  function sheetHTML(a, w) {
    const { w: cw, h: ch } = cardSize();
    const k = w / cw;
    return `<div class="sheet" style="width:${w}px;height:${(ch * k).toFixed(1)}px;--c:${CAT[a.cat].color}">
      <div class="sheet-inner card" style="width:${cw}px;height:${ch}px;transform:scale(${k.toFixed(4)})">${cardMarkup(a, "new", true)}</div>
    </div>`;
  }

  /* ───────── 두루마리 (원통 + 한 줄로 이어진 띠) ─────────
   * 띠 좌표 v: 늘어진 끝(아래)에서 위로 잰 길이. 페이지 j는 v ∈ [jP, (j+1)P].
   * 늘어진 부분: y = R ~ R + H (H = 늘어진 길이), 원통 겉면: θ = (v - H) / R 만큼 감겨 올라감.
   */
  const rig = $("#rig");
  const SLICES = 22;
  // 늘어진 휴지를 원통 위로 살짝 겹쳐 올려, 원통과 만나는 정중앙에 틈(흰 줄)이 안 생기게
  const SEAM = 2;
  let G = null; // 기하 정보
  let pages = []; // 남은 페이지 (0 = 늘어진 장)
  let H = 0; // 늘어진 길이(px)
  let hangEl = null, hangStrip = null, slices = [];
  let pullAnim = 0;
  let restH = 0; // 휠로 정한 평소 늘어진 길이
  let wheelTarget = null; // 휠 부드럽게 따라가기 목표값

  const remaining = () => unread().filter((a) => a !== current);

  // 한 칸이 잘리는 위치(읽기 화면 px): 첫 문단(리드 3줄)이 끝난 바로 아래
  const CUT_PAD = 36;
  function measureCut(cw, ch) {
    const probe = document.createElement("div");
    probe.className = "page-card card";
    probe.style.cssText = `width:${cw}px;height:${ch}px;visibility:hidden;left:-9999px;position:fixed`;
    document.body.appendChild(probe);
    // 제목 줄 수가 달라도 모든 칸 높이는 같아야 하므로, 리드가 가장 늦게 끝나는 글 기준
    let cut = 0;
    for (const a of articles) {
      probe.innerHTML = cardMarkup(a, "new", true);
      cut = Math.max(cut, probe.querySelector(".lead").getBoundingClientRect().bottom - probe.getBoundingClientRect().top);
    }
    probe.remove();
    return Math.ceil(cut + CUT_PAD);
  }

  function geometry() {
    const { w: cw, h: ch } = cardSize();
    const pc = articles.length ? measureCut(cw, ch) : ch * 0.86; // 한 칸 높이 (읽기 화면 px)
    const S = Math.round(Math.min(660, innerWidth * (innerWidth < 640 ? 1.0 : 0.6), (innerHeight * 0.8) / (0.289 + 0.617 * (pc / 0.86 / cw))));
    // 모바일은 옆면(rx)을 얇게 하고 줄어든 만큼 종이 면(L)을 넓혀 전체 폭은 그대로
    const rxK = innerWidth < 640 ? 0.06 : 0.105;
    const L = Math.round(S * (0.617 + 2 * (0.105 - rxK))), rx = Math.round(S * rxK), R = Math.round(S * 0.289);
    const P = Math.round(L * (pc / cw)); // 한 칸 = 읽기 화면 윗부분 (리드 끝까지)
    // 첫 칸의 윗변(절취선)이 두루마리 윗부분에 오도록, 첫 칸 일부를 원통에 감아둠
    // HANG_TOP: 원통 위에서 잰 절취선 높이 비율 (0 = 맨 위, 1 = 가운데)
    const HANG_TOP = 0.55;
    const rest = Math.max(P * 0.4, P - R * Math.asin(1 - HANG_TOP));
    return { S, L, rx, R, P, rest, vis: Math.min(1, P / (L * (ch / cw))), k: L / cw, cw, ch: Math.max(ch, Math.ceil(pc)) };
  }

  function pageHTML(a, j, n, full = false) {
    const { L, P, k, cw, ch } = G;
    return `<div class="page" data-j="${j}" style="top:${((n - 1 - j) * P).toFixed(2)}px;width:${L.toFixed(2)}px;height:${P.toFixed(2)}px;--c:${CAT[a.cat].color}">
      <div class="page-card card" style="width:${cw}px;height:${ch}px;transform:scale(${k.toFixed(4)})">${cardMarkup(a, "new", !full)}</div></div>`;
  }
  const stripHTML = () => pages.map((a, j) => pageHTML(a, j, pages.length)).join("");

  function buildRoll() {
    G = geometry();
    const { S, L, rx, R } = G;
    pages = remaining();
    const n = pages.length;
    const strip = pages.map((a, j) => pageHTML(a, j, n, j === 0)).join("");
    rig.style.width = `${(L + 2 * rx).toFixed(0)}px`;
    rig.style.height = `${(n ? R + G.rest + 2 : 2 * R).toFixed(0)}px`;
    rig.style.setProperty("--sx", `${(S * 0.06).toFixed(0)}px`);
    rig.style.setProperty("--sy", `${(S * 0.03).toFixed(0)}px`);
    rig.classList.toggle("empty", n === 0);

    const rad = `${rx.toFixed(1)}px 0 0 ${rx.toFixed(1)}px / ${R.toFixed(1)}px 0 0 ${R.toFixed(1)}px`;
    // 곡면: 정수 픽셀 띠로 잘라 이음매 없이
    const band = 3, bands = [];
    const th = (y) => Math.asin(clamp((R - y) / R, -1, 1));
    for (let y0 = 0; y0 < R; y0 += band) {
      const y1 = Math.min(R, y0 + band);
      const tTop = th(y0), tBot = th(y1);
      // 띠 윗변과 아랫변의 가로 위치를 각각 구해 띠 안에서 기울여 이음 (계단 현상 방지)
      const dxTop = rx * (1 - Math.cos(tTop)), dxBot = rx * (1 - Math.cos(tBot));
      bands.push({ y0, h: y1 - y0, tTop, sc: (y1 - y0) / (R * (tTop - tBot)), dxTop, kx: (dxBot - dxTop) / (y1 - y0) });
    }
    const surfStrip = pages.map((a, j) => pageHTML(a, j, n)).join("");
    let sl = "";
    for (const b of bands)
      sl += `<div class="r-slice" style="top:${b.y0}px;height:${b.h}px;width:${L + rx}px"><div class="strip">${n ? surfStrip : ""}</div></div>`;
    rig.innerHTML = `
      <div class="r-body" style="width:${(rx + L).toFixed(1)}px;height:${(2 * R).toFixed(1)}px;border-radius:${rad}"></div>
      <div class="r-surf" style="width:${(rx + L).toFixed(1)}px;height:${(2 * R).toFixed(1)}px;border-radius:${rad}">${sl}<div class="r-shade"></div></div>
      <div class="r-hang" style="top:${(R - SEAM).toFixed(1)}px;width:${L.toFixed(1)}px"><div class="strip">${strip}</div></div>
      <div class="r-cap" style="left:${L.toFixed(1)}px;width:${(2 * rx).toFixed(1)}px;height:${(2 * R).toFixed(1)}px"><i class="core"><i class="hole"></i></i></div>
      <div class="r-note" style="top:${(R * 0.86).toFixed(1)}px;width:${(L - rx * 0.4).toFixed(1)}px;font-size:${Math.max(12, S * 0.03).toFixed(1)}px"></div>`;
    hangEl = rig.querySelector(".r-hang");
    hangStrip = hangEl.firstElementChild;
    slices = [...rig.querySelectorAll(".r-slice")].map((el, i) => ({ strip: el.firstElementChild, ...bands[i] }));
    bindHang();
    wheelTarget = null;
    setH(n ? G.rest : 0);
    restH = H;
    renderStatus();
  }

  function setH(h) {
    H = Math.max(0, h);
    const { R, P } = G;
    const nP = pages.length * P;
    hangEl.style.height = `${(H + SEAM).toFixed(2)}px`;
    hangEl.classList.toggle("off", !pages.length);
    hangStrip.style.transform = `translateY(${(H - nP + SEAM).toFixed(2)}px)`;
    const sP = nP;
    for (const s of slices) {
      const vTop = H + R * s.tTop;
      const f = (vTop - sP) * s.sc;
      s.strip.style.transform = `matrix(1, 0, ${(s.kx * s.sc).toFixed(5)}, ${s.sc.toFixed(5)}, ${(s.dxTop + s.kx * f).toFixed(3)}, ${f.toFixed(3)})`;
    }
  }

  function animateH(to, ms, ease = (t) => 1 - Math.pow(1 - t, 3)) {
    cancelAnimationFrame(pullAnim);
    wheelTarget = null;
    const from = H, t0 = performance.now();
    return new Promise((res) => {
      const step = (now) => {
        const t = Math.min(1, (now - t0) / dur(ms));
        setH(from + (to - from) * ease(t));
        t < 1 ? (pullAnim = requestAnimationFrame(step)) : res();
      };
      pullAnim = requestAnimationFrame(step);
    });
  }

  // 두루마리에서 새 장이 풀려 내려오며 다시 그리기
  function rollIn() {
    buildRoll();
    if (pages.length) { setH(0); animateH(G.rest, 900); }
  }

  // 두루마리 아래 잠깐 뜨는 안내
  let hintT = 0;
  function showHint(text) {
    let el = document.querySelector(".roll-hint");
    if (!el) {
      el = document.createElement("div");
      el.className = "roll-hint";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add("on");
    clearTimeout(hintT);
    hintT = setTimeout(() => el.classList.remove("on"), 1800);
  }

  // 휠·터치로 정한 목표 길이까지 부드럽게 따라가기
  function follow() {
    if (wheelTarget == null) return;
    const d = wheelTarget - H;
    if (Math.abs(d) < 0.4) { setH(wheelTarget); wheelTarget = null; return; }
    setH(H + d * 0.2);
    pullAnim = requestAnimationFrame(follow);
  }

  /* 잡아당기면 먼저 손을 따라 절취선까지 종이가 딸려 나오고,
   * 절취선이 두루마리에서 떨어지는 지점에 닿으면 그때부터 고무처럼 늘어나다가 한계에서 툭 끊김 */
  const STRETCH_MAX = 46; // 최대로 늘어나는 길이(px)
  const STRETCH_K = 60; // 저항감 (작을수록 빨리 팽팽해짐)
  const BREAK = 72; // 절취선이 팽팽해진 뒤 더 당겨야 끊기는 거리(px)
  const stretchOf = (dy) => STRETCH_MAX * (1 - Math.exp(-Math.max(0, dy) / STRETCH_K));
  function bindHang() {
    let d = null;
    /* 늘어나고 끊기는 곳은 언제나 맨 아래 칸 위의 점선(절취선).
     * 한 칸보다 많이 풀려 있으면 점선이 늘어진 휴지 중간에 있으니, 그 아래 칸만 점선에서 늘어남 */
    const midCut = () => H - G.P > 0.5;
    const page0 = () => hangStrip.querySelector('.page[data-j="0"]');
    const stretchEl = () => (midCut() ? page0() : hangEl);
    const openClip = (on) => {
      // 아래 칸이 기울며 늘어나도 옆·아래가 잘리지 않게 (윗변만 원통에서 가림)
      hangEl.style.overflow = on ? "visible" : "";
      hangEl.style.clipPath = on ? "inset(0px -400px -400px -400px)" : "";
    };
    const resetStretch = (ms = 0) => {
      const p = page0();
      for (const el of [hangEl, p]) {
        if (!el) continue;
        el.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2,1.6,.4,1)` : "none";
        el.style.transform = "";
      }
      if (ms) setTimeout(() => { if (!d) openClip(false); }, ms); else openClip(false);
    };
    const relax = () => {
      resetStretch(450);
      animateH(restH, 420, (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2));
    };
    /* 터치 조작 (헷갈리지 않게 두 가지로만)
     *  · 쓸기: 휴지 어디든 위아래로 쓸면 손가락을 따라 풀리고 말림 (휠과 같은 동작)
     *  · 꾸욱 잡고 당기기: 늘어진 휴지를 잠깐 누르고 있으면 '잡힘'(진동) → 아래로 당기면 늘어나다 뜯김
     *  · 톡 치기(PC는 클릭): 뜯기지 않고 살짝 흔들리며 방법을 알려줌 */
    const GRAB_MS = 260; // 이만큼 가만히 누르고 있으면 잡힘
    const lip = () => Math.round(G.R * 0.22); // 다 감아도 잡을 끝자락은 남김
    const rollTo = (h) => { restH = clamp(h, lip(), pages.length * G.P); setH(restH); };
    const flingRoll = (v) => {
      // 손을 뗀 뒤 관성으로 조금 더 풀리거나 감김
      if (Math.abs(v) < 0.05) return;
      wheelTarget = restH = clamp(H + v * 180, lip(), pages.length * G.P);
      cancelAnimationFrame(pullAnim);
      pullAnim = requestAnimationFrame(follow);
    };
    const trackV = (d, y) => {
      const now = performance.now(), dt = now - d.lt;
      if (dt > 0) d.v = 0.7 * ((y - d.ly) / dt) + 0.3 * (d.v || 0);
      d.ly = y; d.lt = now;
    };
    const releaseV = (d) => (performance.now() - d.lt < 80 ? d.v : 0);
    const nudge = (touch) => {
      // 톡 치면 살짝 당겨졌다 돌아오고, 뜯는 방법 안내
      hangEl.style.transition = "transform .5s cubic-bezier(.2,1.8,.4,1)";
      hangEl.style.transform = "scale(1, 1.035)";
      requestAnimationFrame(() => requestAnimationFrame(() => { hangEl.style.transform = ""; }));
      showHint(touch ? "꾸욱 누른 채 아래로 당기면 뜯겨요" : "아래로 끌어당기면 뜯겨요");
    };

    // 두루마리 몸통(원통)은 쓸기만
    const surf = rig.querySelector(".r-surf");
    let sd = null;
    surf.addEventListener("pointerdown", (e) => {
      if (busy || current || !pages.length || e.pointerType === "mouse") return;
      e.preventDefault();
      cancelAnimationFrame(pullAnim);
      if (wheelTarget != null) { restH = wheelTarget; wheelTarget = null; }
      surf.setPointerCapture(e.pointerId);
      sd = { id: e.pointerId, y0: e.clientY, h0: H, ly: e.clientY, lt: performance.now(), v: 0 };
    });
    surf.addEventListener("pointermove", (e) => {
      if (!sd || e.pointerId !== sd.id) return;
      trackV(sd, e.clientY);
      rollTo(sd.h0 + (e.clientY - sd.y0));
    });
    const surfEnd = (e) => {
      if (!sd || e.pointerId !== sd.id) return;
      const v = releaseV(sd);
      sd = null;
      flingRoll(v);
    };
    surf.addEventListener("pointerup", surfEnd);
    surf.addEventListener("pointercancel", surfEnd);

    // 늘어진 휴지: 마우스는 바로 잡아 당기기, 터치는 쓸기 / 꾸욱 잡기로 나뉨
    const grab = () => {
      if (!d || d.mode) return;
      d.mode = "pull";
      d.x0 = d.lx; d.y0 = d.ly; // 잡힌 자리부터 당김 계산
      d.need = 0;
      hangEl.classList.add("grabbed");
      if (H < G.P - 0.5) {
        // 잡히면 절취선이 원통 끝에 닿을 때까지 휴지가 톡 딸려 나옴 (종이 모양은 그대로)
        d.base = G.P;
        animateH(G.P, 200, (t) => 1 - Math.pow(1 - t, 3));
      } else {
        d.base = H;
        if (midCut()) {
          // 절취선이 늘어진 휴지 중간에 있으면 그 아래 칸만 살짝 당겨짐
          const el = page0();
          openClip(true);
          el.style.transformOrigin = "50% 0";
          el.style.transition = "transform .16s cubic-bezier(.2,.9,.3,1.4)";
          el.style.transform = `scale(1, ${(1 + 8 / G.P).toFixed(4)})`;
          setTimeout(() => { if (d?.mode === "pull") el.style.transition = "none"; }, 160);
        }
      }
      navigator.vibrate?.(12);
    };
    hangEl.addEventListener("contextmenu", (e) => e.preventDefault());
    hangEl.addEventListener("pointerdown", (e) => {
      if (busy || !pages.length || e.button > 0) return;
      e.preventDefault();
      cancelAnimationFrame(pullAnim);
      if (wheelTarget != null) { restH = wheelTarget; wheelTarget = null; }
      hangEl.setPointerCapture(e.pointerId);
      hangEl.style.transition = "none";
      hangEl.style.transformOrigin = "50% 0";
      const touch = e.pointerType !== "mouse";
      if (!touch && Math.abs(H - restH) > 0.5) setH(restH);
      // 절취선이 원통에서 떨어지는 지점(늘어진 부분 윗변)까지 남은 길이
      d = { y0: e.clientY, x0: e.clientX, lx: e.clientX, moved: 0, need: Math.max(0, G.P - restH), touch,
        mode: touch ? null : "pull", h0: H, ly: e.clientY, lt: performance.now(), v: 0 };
      if (touch) d.hold = setTimeout(grab, GRAB_MS);
    });
    hangEl.addEventListener("pointermove", (e) => {
      if (!d) return;
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      d.moved = Math.max(d.moved, Math.hypot(dx, dy));
      if (d.mode == null) {
        d.lx = e.clientX;
        trackV(d, e.clientY);
        if (d.moved < 8) return;
        // 잡히기 전에 움직이면 쓸기
        clearTimeout(d.hold);
        d.mode = "roll";
      }
      if (d.mode === "roll") {
        trackV(d, e.clientY);
        rollTo(d.h0 + dy);
        return;
      }
      const pull = Math.max(0, dy, Math.abs(dx) * 0.8);
      // 1) 절취선까지는 손을 그대로 따라 풀려 나옴
      const peeled = Math.min(d.need, pull);
      const over = pull - peeled;
      if (d.base != null) cancelAnimationFrame(pullAnim);
      setH((d.base ?? restH) + peeled);
      // 2) 절취선이 팽팽해진 뒤부터 늘어남
      const ext = stretchOf(over);
      const el = stretchEl();
      const sy = 1 + ext / Math.max(el === hangEl ? H : G.P, 1);
      const sx = 1 - (ext / STRETCH_MAX) * 0.025;
      const rot = -dx * 0.06 * (0.3 + 0.7 * (ext / STRETCH_MAX));
      if (over > BREAK) {
        const dir = Math.abs(dx) * 0.8 > dy ? Math.sign(dx) : 0;
        clearTimeout(d.hold);
        hangEl.classList.remove("grabbed");
        d = null;
        resetStretch();
        tear(dir, { rot, sx, sy, dx, dy });
        return;
      }
      // 당기는 쪽 윗모서리는 붙어 있고 반대쪽부터 벌어짐
      const cx = ((dx >= 0 ? 1 : -1) * G.L) / 2;
      if (el !== hangEl) {
        openClip(true);
        el.style.transformOrigin = "50% 0";
        el.style.transition = "none";
      }
      // 원통 위로 겹쳐 둔 윗부분(절취선 위 종이)은 같이 늘어나지 않게 잘라냄
      if (el === hangEl) hangEl.style.clipPath = ext > 0.1 ? `inset(${SEAM}px 0px 0px 0px)` : "";
      el.style.transform = `translate(${cx.toFixed(1)}px, 0px) rotate(${rot.toFixed(2)}deg) translate(${(-cx).toFixed(1)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    });
    const end = (cancel) => {
      if (!d) return;
      clearTimeout(d.hold);
      hangEl.classList.remove("grabbed");
      const { mode, touch } = d, v = releaseV(d);
      const tap = !cancel && d.moved < 6;
      d = null;
      if (mode === "roll") flingRoll(v);
      else if (mode === "pull" && touch) relax(); // 잡았다 그냥 놓으면 제자리로
      else if (tap) nudge(touch); // 톡 치거나 클릭: 뜯지 않음
      else relax();
    };
    hangEl.addEventListener("pointerup", () => end(false));
    hangEl.addEventListener("pointercancel", () => end(true));
  }
  const hangScroll = () => hangEl?.querySelector('.page[data-j="0"] .card-scroll');

  /* ───────── 뜯기 → 크게 보기 ───────── */
  const reader = $("#reader");
  const cardWrap = $("#cardWrap");
  const card = $("#card");
  const cardScroll = () => card.querySelector(".card-scroll");

  async function tear(dir = 0, snap = null) {
    if (busy || !pages.length) return;
    busy = true;
    cancelAnimationFrame(pullAnim);
    wheelTarget = null;
    const a = pages[0];
    // 탭으로 뜯을 때만: 원통에 감겨 있던 첫 칸 윗부분을 마저 풀어낸 뒤 끊음
    if (!snap && H < G.P) await animateH(G.P, 140, (t) => t * (2 - t));
    const carry = hangScroll()?.scrollTop || 0;
    // 늘어진 한 칸(페이지 0) 그대로 떼어냄
    const tilt = snap ? "" : hangEl.style.transform || "";
    const rect = { left: rig.getBoundingClientRect().left, top: hangEl.offsetTop + SEAM + rig.getBoundingClientRect().top + (H - G.P), width: G.L, height: G.P };
    const y0 = Math.max(0, G.P - H); // 절취선(떨어지는 장의 윗변)에서 늘어났다가 끊김
    hangEl.style.transition = "none";
    hangEl.style.transform = "";

    const fall = document.createElement("div");
    fall.className = "fall";
    Object.assign(fall.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, transformOrigin: "50% 0" });
    fall.innerHTML = pageHTML(a, 0, 1, true).replace('class="page"', 'class="page" style="position:absolute;inset:0"');
    document.body.appendChild(fall);
    fall.querySelector(".card-scroll").scrollTop = carry;

    // 남은 띠: 끊긴 자리에서 한 칸만큼 풀려 내려옴
    current = a;
    mode = "new";
    const leftover = Math.max(0, H - G.P);
    const rebuild = () => {
      buildRoll();
      setH(leftover);
      // 휠로 많이 풀어둔 상태면 그 길이 그대로 유지
      restH = Math.max(G.rest, Math.min(leftover, pages.length * G.P));
      if (pages.length && leftover < G.rest) setTimeout(() => animateH(G.rest, 700), dur(120));
    };
    if (leftover < 0.5) {
      // 늘어진 장만 숨기면 원통 겉면은 재구성 후와 똑같으니, 무거운 재구성은 떨어지는 동작이 시작된 뒤로 미룸
      hangEl.style.visibility = "hidden";
      requestAnimationFrame(() => requestAnimationFrame(rebuild));
    } else rebuild();
    // 읽기 화면도 떨어지는 동안 미리 그려둠 (넘어가는 순간 끊김 방지)
    setTimeout(() => { if (!reader.classList.contains("on")) { card.innerHTML = cardMarkup(a, "new"); card.dataset.pre = a.id; } }, 90);

    let tx = (dir ? dir * 0.16 : -0.03) * G.L, ty = (dir ? 0.12 : 0.2) * G.P;
    let rot = dir ? dir * 20 : -14;
    if (snap) {
      // 당긴 방향 그대로 떨어져 나감
      const s = snap.dx >= 0 ? 1 : -1;
      const len = Math.hypot(snap.dx, Math.max(0, snap.dy)) || 1;
      const vx = snap.dx / len, vy = Math.max(0, snap.dy) / len;
      tx = vx * 0.2 * G.L + s * 0.04 * G.L;
      ty = vy * 0.16 * G.P + 0.05 * G.P;
      rot = -s * (10 + 8 * Math.abs(vx));
    }
    const end = `translate(${tx}px, ${ty}px) rotate(${rot}deg)`;
    if (snap) {
      // 늘어난 모양에서 툭 끊기며 고무줄처럼 줄어들었다가 당긴 방향으로 떨어져 나감
      const cx = ((snap.dx >= 0 ? 1 : -1) * G.L) / 2; // 당기는 쪽 윗모서리 기준
      const about = (r, sx, sy) => `translate(${cx.toFixed(1)}px, ${y0.toFixed(1)}px) rotate(${r.toFixed(2)}deg) translate(${(-cx).toFixed(1)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) translate(0px, ${(-y0).toFixed(1)}px)`;
      await play(fall,
        [{ transform: about(snap.rot, snap.sx, snap.sy) }, { transform: end }],
        { duration: dur(300), easing: "cubic-bezier(.25,.55,.55,.9)", fill: "forwards" }
      );
    } else {
      await play(fall,
        [{ transform: tilt || "none" }, { transform: end }],
        { duration: dur(300), easing: "cubic-bezier(.3,.2,.5,1)", fill: "forwards" }
      );
    }
    openReader(a, "new", null, rot, carry, { x: rect.left + G.L / 2 + tx, y: rect.top + ty, w: G.L, vis: G.vis });
    play(fall, [{ opacity: 1 }, { opacity: 0 }], { duration: dur(140), fill: "forwards" }).then(() => fall.remove());
  }

  // 카드가 커지는 동안 그림자가 뒤따라 서서히 번지며 들어옴
  function fadeInShadow() {
    const end = getComputedStyle(cardWrap).filter;
    play(cardWrap,
      [{ filter: "drop-shadow(0px 0px 0px rgba(110, 125, 165, 0))" }, { filter: end }],
      { duration: dur(620), delay: dur(220), easing: "cubic-bezier(.33,0,.2,1)", fill: "backwards" }
    );
  }

  function openReader(a, m, fromRect, rot = -2, scrollTo = 0, top = null) {
    current = a;
    mode = m;
    cardWrap.style.setProperty("--c", CAT[a.cat].color);
    if (!(m === "new" && card.dataset.pre === a.id)) card.innerHTML = cardMarkup(a, m);
    delete card.dataset.pre;
    cardScroll().scrollTop = scrollTo;
    reader.classList.remove("leaving");
    reader.classList.add("on");
    reader.setAttribute("aria-hidden", "false");
    cardWrap.style.transform = "";
    const to = cardWrap.getBoundingClientRect();
    fadeInShadow();
    if (top) {
      // 떨어진 한 칸의 윗변에서 그대로 커지며 나머지가 펼쳐짐
      const sc0 = top.w / to.width;
      const opts = { duration: dur(720), easing: "cubic-bezier(.3,.55,.2,1)" };
      const anim = play(cardWrap,
        [
          { transformOrigin: "50% 0", transform: `translate(${top.x - (to.left + to.width / 2)}px, ${top.y - to.top}px) rotate(${rot}deg) scale(${sc0})` },
          { transformOrigin: "50% 0", transform: "none" },
        ],
        opts
      );
      // 자르기는 안쪽 카드에만 적용해서 그림자가 잘렸다가 한 번에 튀어나오지 않게 함
      play(card, [{ clipPath: `inset(0 0 ${((1 - top.vis) * 100).toFixed(1)}% 0)` }, { clipPath: "inset(0 0 0% 0)" }], opts);
      renderStatus();
      anim.then(() => { busy = false; card.querySelector(".done-btn")?.focus({ preventScroll: true }); });
      return;
    }
    const from = fromRect || to;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    // 회전된 바운딩 박스 → 실제 시트 크기로 근사
    const r = Math.abs((rot * Math.PI) / 180);
    const sw = (from.width * Math.cos(r) - from.height * Math.sin(r)) / Math.cos(2 * r) || from.width;
    const sc = clamp(sw / to.width, 0.05, 1);
    const anim = play(cardWrap, 
      [
        { transform: `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(${sc})`, opacity: 1 },
        { transform: "none", opacity: 1 },
      ],
      { duration: dur(720), easing: "cubic-bezier(.2,.85,.25,1)" }
    );
    renderStatus();
    anim.then(() => {
      busy = false;
      card.querySelector(".done-btn")?.focus({ preventScroll: true });
    });
  }

  /* 아래로 내려서 우하단 보관함에 쏙
   * 1) 카드가 종이 크기로 작아지며 폴더 입구 위로 (글자는 블러 후 페이드, 모서리는 둥글게)
   * 2) 폴더 뒷판과 앞판 사이에 같은 모양의 종이로 바꿔 끼우고 아래로 쏙 */
  async function finishReading(fling = null) {
    if (!current || busy) return;
    busy = true;
    const a = current;
    const start = cardWrap.style.transform || "none";
    const dragged = start !== "none" && start !== "";
    cardWrap.style.transition = "none";
    // 커진 보관함 기준 폴더 위치 (우하단 고정 확대 계산)
    const stackEl = $("#archiveStack");
    const A = archiveBtn.getBoundingClientRect(), st = stackEl.getBoundingClientRect();
    const S = 1 + GROW;
    const f = S / (1 + GROW * catchP);
    const tg = { left: A.right + (st.left - A.right) * f, top: A.bottom + (st.top - A.bottom) * f };
    archiveCatch(1, CAT[a.cat].color, true);
    cardWrap.style.transform = "";
    const r = cardWrap.getBoundingClientRect();
    cardWrap.style.transform = start === "none" ? "" : start;

    // 폴더 안 종이 (폴더 로컬 좌표): 카드 비율 그대로, 앞판 윗선 바로 위에서 출발
    const W = stackEl.offsetWidth, H = stackEl.offsetHeight;
    const pw = W * 0.5, ph = pw * (r.height / r.width);
    const pl = (W - pw) / 2;
    // 출발점은 폴더 위로 삐져나온 종이들보다 위 (아래 레이어인 카드가 폴더에 가려지지 않게)
    const restBottom = H * 0.9, mouthBottom = -H * 0.16;
    const sc = (pw * S) / r.width;
    const dx = tg.left + (pl + pw / 2) * S - (r.left + r.width / 2);
    const dy = tg.top + (mouthBottom - ph / 2) * S - (r.top + r.height / 2);
    const R = (4 * S) / sc; // 화면에서 4px 정도 라운드
    reader.classList.add("leaving");

    // 원근을 주고 아랫면이 뒤로 들어가며 빨려 들어감 (버튼, 끌기, 던지기 모두 같은 느낌)
    const P = (x, y, ax, rr, k) =>
      `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) perspective(900px) rotateX(${ax}deg) rotate(${rr.toFixed(2)}deg) scale(${k.toFixed(4)})`;
    // 출발 상태 (끌던 위치 그대로 이어받기)
    let from = { tx: 0, ty: 0, rot: 0, k: 1, ax: 0 };
    if (fling) from = { ax: 0, ...fling };
    else if (dragged) {
      const m = start.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)(?:\s*perspective\([^)]*\)\s*rotateX\(([-\d.]+)deg\))?\s*rotate\(([-\d.]+)deg\)\s*scale\(([-\d.]+)\)/);
      if (m) from = { tx: +m[1], ty: +m[2], ax: +(m[3] || 0), rot: +m[4], k: +m[5] };
    }
    // 정면으로 돌아오지 않고 기울어진 채 폴더 입구까지, 폴더 안에서 마저 펴짐
    const END_AX = -30;
    const L = (u, v, t) => u + (v - u) * t;
    const at = (t, ax, extraY = 0) =>
      P(L(from.tx, dx, t), L(from.ty, dy, t) + extraY, ax, L(from.rot, 0, t) - 2 * (1 - t), L(from.k, sc, t * 1.15 > 1 ? 1 : t * 1.15));
    const moved = fling || dragged;
    const ms = dur(moved ? 520 : 600);
    const flight = play(cardWrap,
      moved
        ? [
            { transform: P(from.tx, from.ty, from.ax, from.rot, from.k) },
            { transform: at(0.45, Math.min(from.ax, -38)) },
            { transform: at(0.8, -40) },
            { transform: P(dx, dy, END_AX, 0, sc) },
          ]
        : [
            { transform: P(0, 0, 0, 0, 1) },
            { transform: P(dx * 0.12, dy * 0.08 + 18, -34, -2, 0.82), offset: 0.28 },
            { transform: P(dx * 0.6, dy * 0.55, -42, -2, 0.42), offset: 0.62 },
            { transform: P(dx * 0.9, dy * 0.9, -38, -1, sc * 1.15), offset: 0.86 },
            { transform: P(dx, dy, END_AX, 0, sc) },
          ],
      { duration: ms, easing: moved ? "cubic-bezier(.3,.4,.2,1)" : "cubic-bezier(.5,0,.2,1)", fill: "forwards" }
    );
    // 글자와 이미지는 블러 → 페이드, 카드는 빈 종이가 되며 모서리 라운드
    card.style.overflow = "hidden";
    card.animate(
      [{ borderRadius: "0px" }, { borderRadius: `${R.toFixed(1)}px` }],
      { duration: ms, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }
    );
    [...card.children].forEach((el) =>
      el.animate(
        [
          { filter: "blur(0px)", opacity: 1 },
          { filter: "blur(6px)", opacity: 0.7, offset: 0.35 },
          { filter: "blur(14px)", opacity: 0 },
        ],
        { duration: ms * 0.75, easing: "ease-in", fill: "forwards" }
      )
    );
    await flight;

    if (mode === "new" && !readIds().includes(a.id)) {
      store.reads[today] = [...readIds(), a.id];
      store.archive = store.archive.filter((x) => !(x.id === a.id && x.date === today));
      store.archive.push({ id: a.id, date: today });
      save();
    }

    // 같은 프레임에 폴더 뒷판과 앞판 사이 종이로 바꿔 끼움
    const paper = document.createElement("span");
    paper.className = "f-in";
    Object.assign(paper.style, {
      left: `${pl}px`, top: `${restBottom - ph}px`, width: `${pw}px`, height: `${ph}px`,
      borderRadius: "4px",
    });
    stackEl.insertBefore(paper, stackEl.querySelector(".f-front"));
    const PP = `perspective(${(900 / S).toFixed(1)}px)`; // 화면에서 카드와 같은 원근
    closeReaderInstant();
    busy = true;
    await play(paper,
      [
        { transform: `translateY(${(mouthBottom - restBottom).toFixed(1)}px) ${PP} rotateX(${END_AX}deg) rotate(0deg)` },
        { transform: `translateY(2px) ${PP} rotateX(-8deg) rotate(-1.5deg)`, offset: 0.75 },
        { transform: `translateY(0px) ${PP} rotateX(0deg) rotate(-1deg)` },
      ],
      { duration: dur(280), easing: "cubic-bezier(.45,0,.2,1)", fill: "forwards" }
    );

    renderArchive();
    const btn = $("#archiveBtn");
    archiveCatch(0);
    btn.classList.remove("bump");
    void btn.offsetWidth;
    btn.classList.add("bump");
    paper.classList.add("out");
    setTimeout(() => paper.remove(), 400);
    // 쏙 들어가는 순간 멈칫하지 않게 두루마리는 한 박자 뒤에 다시 그림
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)));
    buildRoll();
    busy = false;
  }

  // 덜 읽고 닫기: 새 장은 두루마리에 다시 감기
  async function putBack() {
    if (!current || busy) return;
    if (mode === "reread") return finishReading();
    busy = true;
    reader.classList.add("leaving");
    const r = cardWrap.getBoundingClientRect();
    const hb = hangEl.getBoundingClientRect();
    const h = { left: hb.left, top: hb.top + G.rest - G.P, width: G.L, height: G.P };
    await play(cardWrap, 
      [
        { transform: "none", opacity: 1 },
        {
          transform: `translate(${h.left + h.width / 2 - (r.left + r.width / 2)}px, ${h.top + h.height / 2 - (r.top + r.height / 2)}px) scale(${h.width / r.width})`,
          opacity: 0,
        },
      ],
      { duration: dur(520), easing: "cubic-bezier(.5,0,.3,1)", fill: "forwards" }
    );
    closeReaderInstant();
    rollIn();
  }

  /* 다시 읽기: 양옆 카드는 앞 카드 뒤에 반쯤 숨고 블러, 옆으로 스크롤해서 넘기기 */
  const peeksEl = $("#peeks");
  const prevBtn = $("#prevBtn"), nextBtn = $("#nextBtn");
  // 슬롯별 위치(카드 폭 대비), 크기, 블러, 투명도
  const SLOTS = [
    { x: 0, k: 1, b: 0, o: 1 },
    { x: 0.37, k: 0.86, b: 3, o: 1 },
    { x: 0.55, k: 0.74, b: 6, o: 0.7 },
    { x: 0.65, k: 0.64, b: 9, o: 0 },
  ];
  let reList = [], reIdx = -1;
  const slotOf = (n) => {
    const sl = SLOTS[Math.min(3, Math.abs(n))];
    const x = Math.sign(n) * sl.x * cardSize().w;
    return { t: `translate(${x.toFixed(1)}px, 0px) scale(${sl.k})`, f: `blur(${sl.b}px)`, o: sl.o };
  };
  function updateNav() {
    prevBtn.disabled = !BY_ID[reList[reIdx - 1]];
    nextBtn.disabled = !BY_ID[reList[reIdx + 1]];
  }
  // shift: 각 카드가 직전에 있던 자리 (n + shift)에서 제자리로 움직임
  function buildPeeks(shift = 0, enter = false) {
    peeksEl.innerHTML = "";
    if (mode !== "reread" || reIdx < 0) return [];
    reader.classList.add("reread");
    updateNav();
    const opts = { duration: dur(520), easing: "cubic-bezier(.4,0,.15,1)", fill: "backwards" };
    const anims = [];
    for (let n = -3; n <= 3; n++) {
      const a = BY_ID[reList[reIdx + n]];
      if (!n || !a) continue;
      const el = document.createElement("div");
      el.className = "peek";
      el.dataset.n = n;
      el.style.zIndex = 4 - Math.abs(n);
      el.style.setProperty("--c", CAT[a.cat].color);
      el.innerHTML = `<article class="card">${cardMarkup(a, "reread", true)}</article>`;
      const inner = el.firstElementChild;
      const to = slotOf(n);
      el.style.transform = to.t;
      el.style.opacity = to.o;
      inner.style.filter = to.f;
      peeksEl.appendChild(el);
      if (shift) {
        const from = slotOf(n + shift);
        anims.push(play(el, [{ transform: from.t, opacity: from.o }, { transform: to.t, opacity: to.o }], opts));
        anims.push(play(inner, [{ filter: from.f }, { filter: to.f }], opts));
      } else if (enter) {
        // 서랍에서 열 때는 가운데 카드 뒤에서 양옆으로 밀려 나옴
        anims.push(play(el,
          [{ transform: slotOf(0).t, opacity: 0 }, { transform: to.t, opacity: to.o }],
          { ...opts, duration: dur(600), delay: dur(360), easing: "cubic-bezier(.2,.85,.25,1)" }));
      }
    }
    return anims;
  }
  async function goPeek(dir) {
    if (busy || !current || mode !== "reread") return;
    const next = BY_ID[reList[reIdx + dir]];
    busy = true;
    if (!next) {
      // 끝이면 살짝 밀렸다 돌아옴
      await play(cardWrap,
        [{ transform: "none" }, { transform: `translateX(${-dir * 22}px)` }, { transform: "none" }],
        { duration: dur(360), easing: "cubic-bezier(.3,.7,.3,1)" });
      busy = false;
      return;
    }
    // 먼저 바꿔 끼우고 움직임: 다음 카드(앞 레이어)는 옆자리에서 가운데로,
    // 지금 카드는 뒤 레이어 카드가 되어 가운데에서 옆으로 밀려나며 블러
    const oldScroll = cardScroll()?.scrollTop || 0;
    reIdx += dir;
    current = next;
    cardWrap.style.setProperty("--c", CAT[next.cat].color);
    card.innerHTML = cardMarkup(next, "reread");
    cardScroll().scrollTop = 0;
    const anims = buildPeeks(dir);
    const back = peeksEl.querySelector(`.peek[data-n="${-dir}"] .card-scroll`);
    if (back) back.scrollTop = oldScroll;
    const from = slotOf(dir);
    const opts = { duration: dur(520), easing: "cubic-bezier(.4,0,.15,1)" };
    anims.push(play(cardWrap, [{ transform: from.t }, { transform: "translate(0px, 0px) scale(1)" }], opts));
    anims.push(play(card, [{ filter: from.f }, { filter: "blur(0px)" }], opts));
    await Promise.all(anims);
    busy = false;
  }
  prevBtn.addEventListener("click", () => goPeek(-1));
  nextBtn.addEventListener("click", () => goPeek(1));
  peeksEl.addEventListener("click", (e) => {
    const el = e.target.closest(".peek");
    if (el) goPeek(Math.sign(+el.dataset.n));
  });
  // 트랙패드·휠 가로 스크롤: 한 번 넘기면 관성 스크롤이 멈출 때까지 잠금
  let wheelAcc = 0, wheelLock = false, wheelT = 0;
  addEventListener("wheel", (e) => {
    if (!current || mode !== "reread") return;
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    clearTimeout(wheelT);
    wheelT = setTimeout(() => { wheelLock = false; wheelAcc = 0; }, 180);
    if (wheelLock || busy) return;
    wheelAcc += e.deltaX;
    if (Math.abs(wheelAcc) > 50) {
      wheelLock = true;
      goPeek(Math.sign(wheelAcc));
      wheelAcc = 0;
    }
  }, { passive: false });

  function closeReaderInstant() {
    current = null;
    busy = false;
    reader.classList.remove("on", "leaving");
    cardWrap.classList.remove("lifted");
    reader.setAttribute("aria-hidden", "true");
    cardWrap.getAnimations({ subtree: true }).forEach((x) => x.cancel());
    peeksEl.innerHTML = "";
    reIdx = -1;
    reader.classList.remove("reread");
    card.style.overflow = "";
    cardWrap.style.transform = "";
    cardWrap.style.transition = "";
    cardWrap.style.opacity = "";
  }

  const springBack = () => {
    cardWrap.style.transition = "transform .45s cubic-bezier(.2,.9,.3,1.25), filter .35s ease";
    cardWrap.style.transform = "";
    archiveCatch(0);
  };

  // 보관함: 우하단 고정으로 커지며 뒤에 카테고리 컬러 빛
  const archiveBtn = $("#archiveBtn");
  const GROW = 0.6; // 최대 확대 비율 (CSS와 같음)
  let catchP = 0;
  function archiveCatch(p, color, ready = false) {
    catchP = p;
    archiveBtn.style.setProperty("--p", p.toFixed(3));
    if (color) archiveBtn.style.setProperty("--glow", color);
    archiveBtn.classList.toggle("catching", p > 0);
    archiveBtn.classList.toggle("ready", ready);
  }

  /* 카드 끌기
   * 아래로 바로 끌기: 보관함으로
   * 꾸욱 누르기: 카드가 들려서 어느 방향으로든 자유롭게 이동 (보관함 위에서 놓으면 보관)
   */
  (() => {
    const HOLD_MS = 160;
    let s = null, justDragged = false;
    const stack = () => $("#archiveStack").getBoundingClientRect();
    const overArchive = (x, y) => { const t = stack(); return x > t.left - 60 && y > t.top - 60; };

    // 이미지·링크의 브라우저 기본 드래그 막기
    cardWrap.addEventListener("dragstart", (e) => e.preventDefault());
    // 끌고 난 직후의 클릭(버튼·링크 위에서 놓은 경우)은 무시
    cardWrap.addEventListener("click", (e) => {
      if (justDragged) { e.preventDefault(); e.stopPropagation(); justDragged = false; }
    }, true);
    // 들린 상태에서는 터치 스크롤·길게 누르기 메뉴 막기
    cardWrap.addEventListener("touchmove", (e) => { if (s?.free) e.preventDefault(); }, { passive: false });
    cardWrap.addEventListener("contextmenu", (e) => { if (s) e.preventDefault(); });

    // 끌 때도 보관함에 가까워질수록 아랫면이 뒤로 들어감
    const place = (dx, dy, k, rot, ax = 0) => {
      const tx = s.gx * (1 - k) + dx, ty = s.gy * (1 - k) + dy;
      cardWrap.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) perspective(900px) rotateX(${ax.toFixed(2)}deg) rotate(${rot.toFixed(2)}deg) scale(${k.toFixed(4)})`;
    };

    const lift = () => {
      if (!s || s.active) return;
      s.free = s.active = true;
      try { cardWrap.setPointerCapture(s.id); } catch {}
      cardWrap.classList.add("lifted");
      cardWrap.style.transition = "transform .18s cubic-bezier(.2,.9,.3,1.3), filter .3s ease";
      place(s.lx - s.x0, s.ly0 - s.y0, 1.03, 0);
      setTimeout(() => { if (s?.free) cardWrap.style.transition = "none"; }, 180);
      navigator.vibrate?.(12);
    };

    cardWrap.addEventListener("pointerdown", (e) => {
      if (busy || e.button > 0 || (e.target.closest(".hero") && mode !== "reread")) return;
      justDragged = false;
      const r = cardWrap.getBoundingClientRect();
      const t = stack();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const ax = t.left + t.width / 2, ay = t.top + t.height / 2;
      s = {
        id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly0: e.clientY,
        active: false, free: false, ready: false,
        gx: e.clientX - cx, gy: e.clientY - cy, // 잡은 지점 (카드 중심 기준)
        dist: Math.max(160, ay - e.clientY), // 보관함까지 세로 거리
        ax, ay, d0: Math.max(200, Math.hypot(ax - e.clientX, ay - e.clientY)), // 보관함까지 직선 거리
        ly: 0, lt: performance.now(), v: 0, hist: [],
      };
      s.hold = setTimeout(lift, HOLD_MS);
    });

    cardWrap.addEventListener("pointermove", (e) => {
      if (!s || e.pointerId !== s.id) return;
      const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
      s.lx = e.clientX; s.ly0 = e.clientY;

      if (s.swipe) {
        const sx = e.clientX - s.x0;
        // 끝 카드면 고무줄처럼 덜 따라옴
        const has = BY_ID[reList[reIdx - Math.sign(sx)]];
        const x = has ? sx : sx * 0.3;
        cardWrap.style.transform = `translateX(${x.toFixed(1)}px) rotate(${(x * 0.01).toFixed(2)}deg)`;
        const now = performance.now();
        s.hist.push({ x: e.clientX, y: e.clientY, t: now });
        while (s.hist.length > 2 && now - s.hist[0].t > 90) s.hist.shift();
        s.sx = sx;
        return;
      }

      if (s.free) {
        // 자유 이동: 보관함에 가까워질수록 작아짐
        const d = Math.hypot(s.ax - e.clientX, s.ay - e.clientY);
        // 오른쪽으로 옮기는 만큼도 작아짐 (놓았을 때 갑자기 줄지 않게)
        const rx = Math.min(180, innerWidth * 0.14);
        const p = Math.max(clamp(1 - d / s.d0, 0, 1), clamp(dx / (rx * 2.4), 0, 1));
        const k = 1.03 - 0.75 * Math.pow(p, 1.2);
        const rot = clamp(-dx * 0.012, -6, 6); // 오른쪽으로 옮기면 아랫면이 보관함 쪽(우하단)을 향하게
        const ax = -40 * p;
        place(dx, dy, k, rot, ax);
        s.last = { tx: s.gx * (1 - k) + dx, ty: s.gy * (1 - k) + dy, k, rot, ax };
        const now = performance.now();
        s.hist.push({ x: e.clientX, y: e.clientY, t: now });
        while (s.hist.length > 2 && now - s.hist[0].t > 90) s.hist.shift();
        // 보관함 근처이거나 오른쪽으로 어느 정도 옮겼으면 놓았을 때 쏙
        const right = dx > rx || e.clientX > innerWidth * 0.66;
        s.ready = p > 0.55 || right || overArchive(e.clientX, e.clientY);
        archiveCatch(s.ready ? 1 : p * 0.8, CAT[current.cat].color, s.ready);
        return;
      }

      if (!s.active) {
        if (Math.hypot(dx, dy) > 14) clearTimeout(s.hold); // 움직이면 꾸욱 누르기 취소
        if (dy > 10 && dy > Math.abs(dx) * 1.1) {
          s.active = true;
          cardWrap.setPointerCapture(e.pointerId);
          cardWrap.style.transition = "none";
        } else if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) && mode === "reread" && reList.length > 1) {
          // 다시 읽기: 옆으로 밀면 이전·다음 카드로 넘기기
          clearTimeout(s.hold);
          s.active = s.swipe = true;
          s.x0 = e.clientX - Math.sign(dx) * 10; // 문턱만큼 튀지 않게
          try { cardWrap.setPointerCapture(e.pointerId); } catch {}
          cardWrap.style.transition = "none";
        } else if (Math.abs(dx) > 10 || (dy < -10 && e.pointerType === "mouse")) {
          // 옆이나 위로 바로 끌면 기다리지 않고 바로 들어서 자유 이동
          clearTimeout(s.hold);
          lift();
          return;
        } else if (dy < -12) { clearTimeout(s.hold); s = null; return; } // 터치에서 위로 밀기는 본문 스크롤
        else return;
      }
      // 아래로 끌기: 내릴수록 작아지고 잡은 지점은 손가락 아래 그대로
      const now = performance.now();
      const y = Math.max(0, dy);
      s.v = (y - s.ly) / Math.max(1, now - s.lt);
      s.ly = y; s.lt = now;
      const p = clamp(y / s.dist, 0, 1);
      place(dx, y, 1 - 0.72 * Math.pow(p, 0.8), -p * 5, -40 * p);
      s.ready = p > 0.55 || overArchive(e.clientX, e.clientY);
      archiveCatch(Math.max(p, s.ready ? 1 : 0), CAT[current.cat].color, s.ready);
    });

    const up = (cancel) => {
      if (!s) return;
      clearTimeout(s.hold);
      const { active, free, ready, v, hist, last, ax, ay, swipe, sx = 0 } = s;
      if (swipe) {
        s = null;
        justDragged = true;
        setTimeout(() => (justDragged = false), 0);
        const a = hist[0], b = hist[hist.length - 1];
        const vx = a && b && performance.now() - b.t < 120 ? (b.x - a.x) / Math.max(16, b.t - a.t) : 0;
        const dir = -Math.sign(Math.abs(vx) > 0.4 ? vx : sx);
        const go = !cancel && dir && (Math.abs(sx) > cardSize().w * 0.18 || Math.abs(vx) > 0.4) && BY_ID[reList[reIdx + dir]];
        if (go) {
          cardWrap.style.transition = "none";
          cardWrap.style.transform = "";
          goPeek(dir);
        } else springBack();
        return;
      }
      // 던지기 속도 (최근 90ms)
      let fling = null;
      if (free && hist.length > 1 && last) {
        const a = hist[0], b = hist[hist.length - 1];
        const dt = Math.max(16, b.t - a.t);
        const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
        const speed = Math.hypot(vx, vy);
        // 오른쪽으로 던지거나 보관함 쪽으로 던지면 쏙
        const tox = ax - b.x, toy = ay - b.y;
        const toward = (vx * tox + vy * toy) / (speed * Math.hypot(tox, toy) || 1);
        const recent = performance.now() - b.t < 120; // 멈췄다 놓은 건 던지기 아님
        if (recent && speed > 0.45 && (vx > 0.4 || toward > 0.6)) fling = { ...last, vx, vy };
      }
      s = null;
      // 들어가는 중에는 그림자 그대로 (바뀌면 버벅임)
      if (cancel || !(fling || (free && ready && last))) cardWrap.classList.remove("lifted");
      if (!active) return;
      justDragged = true;
      setTimeout(() => (justDragged = false), 0);
      if (!cancel && fling) finishReading(fling);
      else if (!cancel && free && ready && last) finishReading({ ...last, vx: 0, vy: 0 });
      else if (!cancel && (ready || (!free && v > 1.1))) finishReading();
      else springBack();
    };
    cardWrap.addEventListener("pointerup", () => up(false));
    cardWrap.addEventListener("pointercancel", () => up(true));
  })();

  card.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "done") finishReading();
    else if (act === "close") putBack();
  });
  $("#readerVeil").addEventListener("click", putBack);

  /* ───────── 상태 · 보관함 ───────── */
  function renderStatus() {
    const total = articles.length;
    const read = readIds().length;
    const done = read >= total;
    // 다 읽기 전에는 날짜 밑에 카운트다운, 다 읽으면 휴지 몸통에서만 보여줌
    $("#foot").innerHTML = `${formatDot(today)}<em>${read}/${total} 읽음</em>` +
      (done ? "" : `<b class="foot-cd" id="topCountdown"></b>`);
    tickCountdown();
    const note = rig.querySelector(".r-note");
    if (!note) return;
    if (done && !current) {
      note.innerHTML = `오늘의 이슈 ${total}장 완독<b id="countdown"></b>오전 9시에 새 tissue가 걸려요`;
      tickCountdown();
    } else note.innerHTML = "";
  }

  function tickCountdown() {
    const els = [$("#countdown"), $("#topCountdown")].filter(Boolean);
    if (!els.length) return;
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), ROLLOVER_H);
    if (next <= now) next.setDate(next.getDate() + 1);
    let s = Math.max(0, Math.floor((next - now) / 1000));
    const h = Math.floor(s / 3600); s %= 3600;
    const t = `${pad(h)}:${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
    els.forEach((el) => (el.textContent = t));
  }

  function renderArchive() {
    // 보관함 개수는 화면에 표시하지 않고 읽어주기용 이름에만 담음
    const n = store.archive.filter((x) => BY_ID[x.id]).length;
    $("#archiveBtn").setAttribute("aria-label", `보관함 열기 (${n}개)`);
  }

  function renderDrawer() {
    const list = store.archive.filter((x) => BY_ID[x.id]).slice().reverse();
    const box = $("#drawerList");
    if (!list.length) {
      box.innerHTML = `<p class="drawer-empty">아직 보관한 티슈가 없어요<br />한 칸씩 뜯어 읽고 보관함으로 드래그해 보세요</p>`;
      return;
    }
    let html = "", lastDate = "";
    for (const x of list) {
      const a = BY_ID[x.id];
      const c = CAT[a.cat];
      if (x.date !== lastDate) {
        html += `<div class="drawer-date">${formatDot(x.date)}</div>`;
        lastDate = x.date;
      }
      html += `<button class="drawer-item" data-id="${a.id}" style="--c:${c.color}">
        <span class="c">${c.ko}</span>
        <span class="t">${titleHTML(a.title)}</span>
        <span class="m">${a.minutes}분</span>
      </button>`;
    }
    box.innerHTML = html;
  }

  const drawer = $("#drawer");
  const drawerVeil = $("#drawerVeil");
  const openDrawer = () => {
    if (busy || current) return;
    renderDrawer();
    drawer.classList.add("on");
    drawerVeil.classList.add("on");
    drawer.setAttribute("aria-hidden", "false");
  };
  const closeDrawer = () => {
    drawer.classList.remove("on");
    drawerVeil.classList.remove("on");
    drawer.setAttribute("aria-hidden", "true");
  };
  // 테스트용 리셋은 로컬에서만 (배포 링크에서는 버튼 자체를 없앰)
  const isLocal = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname);
  if (!isLocal) $("#resetBtn")?.remove();
  $("#resetBtn")?.addEventListener("click", () => {
    if (busy) return;
    if (current) closeReaderInstant();
    closeDrawer();
    store = { reads: {}, archive: [] };
    save();
    rollIn();
    renderArchive();
  });
  $("#archiveBtn").addEventListener("click", openDrawer);
  $("#drawerClose").addEventListener("click", closeDrawer);
  drawerVeil.addEventListener("click", closeDrawer);
  $("#drawerList").addEventListener("click", (e) => {
    const item = e.target.closest(".drawer-item");
    if (!item) return;
    const from = $("#archiveStack").getBoundingClientRect();
    closeDrawer();
    busy = true;
    // 서랍 순서 그대로 옆으로 넘겨 볼 수 있게
    reList = [...$("#drawerList").querySelectorAll(".drawer-item")].map((el) => el.dataset.id);
    reIdx = reList.indexOf(item.dataset.id);
    openReader(BY_ID[item.dataset.id], "reread", from);
    buildPeeks(0, true);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (drawer.classList.contains("on")) closeDrawer();
      else if (current) putBack();
    } else if (current && mode === "reread" && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      goPeek(e.key === "ArrowRight" ? 1 : -1);
    } else if (current && e.key === "Enter" && !e.target.closest("button")) {
      e.preventDefault();
      finishReading();
    } else if ((e.key === "ArrowDown" || e.key === " " || e.key === "Enter") && !current && !busy && e.target === document.body) {
      e.preventDefault();
      tear();
    }
  });

  /* ───────── 출처 아이콘 말풍선 ───────── */
  (() => {
    const tip = document.createElement("div");
    tip.className = "cite-tip";
    document.body.appendChild(tip);
    const hide = () => tip.classList.remove("on");
    document.addEventListener("pointerover", (e) => {
      const el = e.target.closest?.(".cite");
      if (!el) return hide();
      tip.textContent = el.dataset.tip;
      const r = el.getBoundingClientRect();
      const half = Math.min(tip.offsetWidth / 2, innerWidth / 2 - 8);
      const x = Math.max(8 + half, Math.min(innerWidth - 8 - half, r.left + r.width / 2));
      tip.style.left = `${x}px`;
      tip.style.top = `${r.top}px`;
      tip.classList.add("on");
    });
    addEventListener("scroll", hide, true);
    addEventListener("pointerdown", hide);
  })();

  /* ───────── 커서 ───────── */
  (() => {
    const cur = $("#cursor");
    addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      cur.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      cur.classList.add("on");
    }, { passive: true });
    document.documentElement.addEventListener("pointerleave", () => cur.classList.remove("on"));
    addEventListener("pointerdown", () => cur.classList.add("press"));
    addEventListener("pointerup", () => cur.classList.remove("press"));
  })();

  /* ───────── 휴지 위에서 휠: 아래로 풀고 위로 감기 ───────── */
  (() => {
    const overRoll = (x, y) => {
      const r = rig.getBoundingClientRect();
      const bottom = Math.max(r.bottom, hangEl ? hangEl.getBoundingClientRect().bottom : 0);
      const pad = 16;
      return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= bottom + pad;
    };
    addEventListener("wheel", (e) => {
      if (busy || current || !G || !pages.length || drawer.classList.contains("on")) return;
      if (!overRoll(e.clientX, e.clientY)) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      const lip = Math.round(G.R * 0.22); // 다 감아도 잡을 끝자락은 남김
      const from = wheelTarget ?? H;
      const to = clamp(from - e.deltaY * unit * 0.8, lip, pages.length * G.P);
      const running = wheelTarget != null;
      wheelTarget = restH = to;
      if (!running) { cancelAnimationFrame(pullAnim); pullAnim = requestAnimationFrame(follow); }
    }, { passive: false });
  })();

  // 창 크기 바뀌면 축소 시트 다시 그리기
  let rz = 0;
  addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => {
      applyCardSize();
      if (!busy && !current) { buildRoll(); renderArchive(); }
    }, 150);
  });

  setInterval(() => {
    if (keyOf(issueDate()) !== today && !current) {
      setupDay();
      buildRoll();
      renderArchive();
    } else tickCountdown();
  }, 1000);

  applyCardSize();
  setupDay();
  buildRoll();
  renderArchive();
})();
