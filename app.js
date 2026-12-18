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
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  // 살짝 넘쳤다가 돌아오는 곡선
  const easeBack = (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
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
  // 프레임마다 fn(진행도)를 부르는 짧은 애니메이션
  const tween = (ms, fn, ease = (t) => t) => new Promise((res) => {
    const t0 = performance.now(), d = dur(ms);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / d);
      fn(ease(t), t);
      t < 1 ? requestAnimationFrame(step) : res();
    };
    requestAnimationFrame(step);
  });
  // 시드가 같으면 늘 같은 모양 (구겨진 휴지 모양을 저장 없이 다시 그림)
  const rng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const newSeed = () => (Math.random() * 4294967295) >>> 0;
  const plain = (t = "") => t.replace(/\s*\|\s*/g, " ").replace(/<[^>]+>/g, "");

  /* ───────── 인터랙션 기준값 (추후 조정용) ───────── */
  const MAX_TRASH = 5; // 바닥에 쌓일 수 있는 구겨진 휴지 최대 개수
  const SLOP = 10; // 제스처 방향을 정하기 전까지 무시하는 움직임(px)
  const tearDist = () => clamp(innerWidth * 0.12, 56, 90); // 칸을 옆으로 이만큼 당기면 뜯김 (가볍게)
  const dragDist = () => clamp(innerWidth * 0.3, 96, 240); // 카드를 이만큼 끌면 버리기·보관
  const K_BALL_DRAG = 0.42; // 다 구겨졌을 때 손가락 아래 카드 크기

  const CAT = Object.fromEntries(window.CATEGORIES.map((c, i) => [c.key, { ...c, order: i }]));
  const BY_ID = Object.fromEntries(window.ISSUES.map((a) => [a.id, a]));

  /* ───────── 저장소 ─────────
   * reads[날짜]: 끝까지 읽었거나 "다 읽었어요"를 누른 글 (읽음)
   * archive: 보관한 글 {id, date}
   * tossed: 바닥에 구겨져 있는 글 {id, date, seed, slot, rot}
   * gone[날짜]: 빗자루로 치운 글
   * pending: 뜯었지만 아직 보관도 구기지도 않은 글 {id, date, scroll} (한 번에 한 장만)
   *   이 휴지를 정리하기 전에는 다음 장을 뜯을 수 없음
   * 두루마리에서 빠지는 글 = 오늘 보관 ∪ 오늘 버림 ∪ 오늘 치움 (읽음과는 따로 관리) */
  const STORE = "tissue-issue:v1";
  const fresh = () => ({ reads: {}, archive: [], tossed: [], gone: {}, hints: {}, pending: null });
  const load = () => {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(STORE)); } catch {}
    const st = { ...fresh(), ...(s || {}) };
    st.tossed = st.tossed.filter((x) => BY_ID[x.id]);
    // 뜯어 둔 휴지가 사라졌거나 이미 정리된 글이면 비움
    const pd = st.pending;
    if (pd && (!BY_ID[pd.id] || st.archive.some((x) => x.id === pd.id && x.date === pd.date) || st.tossed.some((x) => x.id === pd.id && x.date === pd.date))) st.pending = null;
    return st;
  };
  const params = new URLSearchParams(location.search);
  if (params.has("reset")) {
    localStorage.removeItem(STORE);
    history.replaceState(null, "", location.pathname);
  }
  let store = load();
  const save = () => localStorage.setItem(STORE, JSON.stringify(store));
  const entryKey = (id, day) => `${day}|${id}`;
  const readOn = (day) => store.reads[day] || [];
  const isArchived = (id, day) => store.archive.some((x) => x.id === id && x.date === day);
  const archiveAdd = (id, day) => { if (!isArchived(id, day)) store.archive.push({ id, date: day }); };
  const archiveRemove = (id, day) => { store.archive = store.archive.filter((x) => !(x.id === id && x.date === day)); };
  const tossedOf = (k) => store.tossed.find((x) => entryKey(x.id, x.date) === k);
  function markRead(id, day) {
    if (!id || !day || readOn(day).includes(id)) return;
    store.reads[day] = [...readOn(day), id];
    save();
    renderStatus();
  }
  function learnHint(k) {
    if (store.hints[k]) return;
    store.hints[k] = true;
    save();
  }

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
  const readIds = () => readOn(today);
  function offRoll() {
    const s = new Set(store.gone[today] || []);
    store.archive.forEach((x) => x.date === today && s.add(x.id));
    store.tossed.forEach((x) => x.date === today && s.add(x.id));
    return s;
  }

  let current = null; // 읽는 중
  let mode = "new"; // new: 두루마리에서 뜯음 | reread: 보관함에서 꺼냄 | trash: 구겨진 휴지를 다시 폄
  let currentDay = null; // 읽는 글의 이슈 날짜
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
    const fig = (b) => `<figure class="inline"><img src="${b.img}" alt="${b.alt || ""}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()" />${b.credit ? `<figcaption>${b.credit}</figcaption>` : ""}</figure>`;
    // 사례(t) 앞의 이미지는 사례와 한 덩어리로: 이미지 → 제목 → 설명
    // 출시 소식만 소식 나열이라 제목 앞에 점을 찍어요
    const list = a.cat === "launch";
    const src = mini ? a.body.slice(0, 5) : a.body;
    let blocks = "";
    for (let i = 0; i < src.length; i++) {
      const b = src[i];
      if (b.img && src[i + 1]?.t) {
        const t = src[++i];
        blocks += `<section class="case${list ? " dot" : ""}" style="--c:${c.color}">${fig(b)}<h4>${t.t}</h4><p>${t.p}${cite(t)}</p></section>`;
      } else if (b.t) blocks += `<section class="case${list ? " dot" : ""}" style="--c:${c.color}"><h4>${b.t}</h4><p>${b.p}${cite(b)}</p></section>`;
      else if (b.p) blocks += `<p>${b.p}${cite(b)}</p>`;
      else if (b.h) blocks += `<h3>${b.h}</h3>`;
      else if (b.q) blocks += `<blockquote style="--c:${c.color}"><span>${b.q}</span>${b.by ? `<cite>${b.by}</cite>` : ""}</blockquote>`;
      else if (b.img) blocks += fig(b);
    }
    const take = !mini && a.takeaway?.length
      ? `<div class="takeaway"><b>Key takeaways</b><ul>${a.takeaway.map((t) => `<li>${t}</li>`).join("")}</ul></div>`
      : "";
    const keepLabel = m === "new" ? "다 읽었어요 보관함에 넣기" : m === "trash" ? "보관함에 넣기" : "보관함에 다시 넣기";
    const hint = m === "reread"
      ? "옆으로 밀면 보관한 다른 글을 볼 수 있어요"
      : m === "new"
        ? "카드를 왼쪽 아래로 끌면 구겨 버리고<br />오른쪽 아래로 끌면 보관함에 들어가요<br />둘 중 하나를 골라야 다음 휴지를 뜯을 수 있어요"
        : "카드를 왼쪽 아래로 끌면 구겨 버리고<br />오른쪽 아래로 끌면 보관함에 들어가요";
    return `
      <div class="card-head">
        <div class="meta">
          <span class="cat">${c.en}</span>
          <span class="meta-r">${formatDot(a.date || today)} · ${a.minutes}분</span>
        </div>
        ${mini ? "" : `<button class="icon-btn close" data-act="close" aria-label="닫기">✕</button>`}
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
          <div class="finish-btns">
            <button class="toss-btn" data-act="toss" aria-label="구겨 버리기" title="구겨 버리기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8c0-.4.3-.8.8-.8h3.4c.5 0 .8.4.8.8V7M6.5 7l.9 12.2c.1.9.8 1.8 1.8 1.8h5.6c1 0 1.7-.9 1.8-1.8L17.5 7M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
            <button class="done-btn" data-act="done">${keepLabel} <span class="arrow">↓</span></button>
          </div>
          <p class="finish-hint">${hint}</p>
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

  /* ───────── 두루마리 (원통 + 한 줄로 이어진 띠) ─────────
   * 띠 좌표 v: 늘어진 끝(아래)에서 위로 잰 길이. 페이지 j는 v ∈ [jP, (j+1)P].
   * 늘어진 부분: y = R ~ R + H (H = 늘어진 길이), 원통 겉면: θ = (v - H) / R 만큼 감겨 올라감.
   */
  const rig = $("#rig");
  // 늘어진 휴지를 원통 위로 살짝 겹쳐 올려, 원통과 만나는 정중앙에 틈(흰 줄)이 안 생기게
  const SEAM = 2;
  let G = null; // 기하 정보
  let pages = []; // 남은 페이지 (0 = 맨 아래 칸)
  let H = 0; // 늘어진 길이(px)
  let hangEl = null, hangStrip = null, slices = [];
  let pullAnim = 0;
  let restH = 0; // 손을 뗐을 때 머무는 늘어진 길이
  let wheelTarget = null; // 휠 부드럽게 따라가기 목표값

  const remaining = () => {
    const off = offRoll();
    const held = store.pending?.date === today ? store.pending.id : null;
    return articles.filter((a) => !off.has(a.id) && a !== current && a.id !== held);
  };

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
    renderHeld();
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

  function animateH(to, ms, ease = easeOut) {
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

  // 휠·터치로 정한 목표 길이까지 부드럽게 따라가기
  function follow() {
    if (wheelTarget == null) return;
    const d = wheelTarget - H;
    if (Math.abs(d) < 0.4) { setH(wheelTarget); wheelTarget = null; return; }
    setH(H + d * 0.2);
    pullAnim = requestAnimationFrame(follow);
  }

  // 늘어진 띠의 잘림을 윗변만 남기고 풀어줌 (칸이 옆으로 빠지거나 아래 칸이 내려와도 안 잘리게)
  const openClip = (on) => {
    if (!hangEl) return;
    hangEl.style.overflow = on ? "visible" : "";
    hangEl.style.clipPath = on ? "inset(0px -2000px -2000px -2000px)" : "";
    hangEl.style.zIndex = on ? "3" : ""; // 옆으로 당긴 칸이 원통 옆면(심) 위로 보이게
  };
  const pageEl = (j) => hangStrip?.querySelector(`.page[data-j="${j}"]`);

  /* ───────── 두루마리 제스처 ─────────
   *  · 가볍게 쓸기 (원통, 늘어진 휴지 어디서든): 휴지가 손가락을 따라 풀리고 말림
   *  · 늘어진 칸을 꾹 눌러 잡은 채 당기기: 그 칸이 절취선에서 뜯김
   *  · 톡 누르기만 하면 아무 일도 없음
   * 한 번 정해진 제스처는 손을 뗄 때까지 바뀌지 않음 */
  function bindHang() {
    const surf = rig.querySelector(".r-surf");
    const lip = () => Math.round(G.R * 0.22); // 다 감아도 잡을 끝자락은 남김
    const maxH = () => pages.length * G.P;
    const rollTo = (h) => {
      // 다 감긴 쪽 끝에서는 고무줄처럼 조금만 더 따라옴
      const lo = lip();
      const v = h < lo ? lo - 24 * (1 - Math.exp(-(lo - h) / 50)) : Math.min(h, maxH());
      restH = clamp(v, lo, maxH());
      setH(v);
    };
    const flingRoll = (v) => {
      // 손을 뗀 뒤 관성으로 조금 더 풀리거나 감김
      wheelTarget = restH = clamp(H + (Math.abs(v) < 0.05 ? 0 : clamp(v, -2.5, 2.5) * 180), lip(), maxH()); // 세게 튕겨도 한 번에 다 풀리지 않게
      cancelAnimationFrame(pullAnim);
      pullAnim = requestAnimationFrame(follow);
    };
    const trackV = (d, y) => {
      const now = performance.now(), dt = now - d.lt;
      if (dt > 0) d.v = 0.7 * ((y - d.ly) / dt) + 0.3 * (d.v || 0);
      d.ly = y; d.lt = now;
    };
    const releaseV = (d) => (performance.now() - d.lt < 80 ? d.v : 0);
    // 화면 y가 늘어진 띠의 몇 번째 칸인지 (절취선 위치 기준)
    const sheetAt = (y) => {
      const bottom = hangEl.getBoundingClientRect().top + SEAM + H;
      return clamp(Math.floor((bottom - y) / G.P), 0, pages.length - 1);
    };
    // 칸 j를 누르면 위·아래 절취선이 진해짐 (아래는 j 자신의 선, 위는 j+1의 선)
    const mark = (j, cls, on) => {
      if (j < 0) return;
      pageEl(j)?.classList.toggle(cls, on);
      pageEl(j + 1)?.classList.toggle(`${cls}-up`, on);
    };
    const HOLD_MS = 260;
    let g = null, hov = -1;
    const hover = (j) => {
      if (j === hov) return;
      mark(hov, "hov", false);
      hov = j;
      mark(j, "hov", true);
    };

    const down = (e, onHang) => {
      if (g || busy || current || !pages.length || e.button > 0) return;
      e.preventDefault();
      cancelAnimationFrame(pullAnim);
      if (wheelTarget != null) { restH = wheelTarget; wheelTarget = null; }
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      const now = performance.now();
      g = {
        id: e.pointerId, onHang, j: onHang ? sheetAt(e.clientY) : -1, mouse: e.pointerType === "mouse",
        x0: e.clientX, y0: e.clientY, t0: now, h0: H, mode: null, moved: 0, ly: e.clientY, lt: now, v: 0,
      };
      // 움직이지 않고 꾹 누르고 있으면 그 칸을 "잡음" → 이후 당기면 뜯김
      if (onHang) g.holdT = setTimeout(() => {
        if (!g || g.mode) return;
        // 뜯어 둔 휴지가 있으면 잠김, 맨 앞(맨 아래) 칸이 아니면 잠김
        if (store.pending) { g.mode = "locked"; refuse("pending"); return; }
        if (g.j > 0) { g.mode = "locked"; refuse("order"); return; }
        g.mode = "tear";
        mark(g.j, "sel", true);
        beginTear();
      }, HOLD_MS);
    };

    const beginTear = () => {
      const el = pageEl(g.j);
      if (!el) { g.mode = "roll"; return; }
      openClip(true);
      el.classList.add("tearing", "grab");
      el.style.transformOrigin = "50% 0";
      el.style.transition = "none";
      // 그 칸의 윗 절취선이 원통에서 떨어지는 지점까지 마저 풀어냄
      const need = (g.j + 1) * G.P;
      if (H < need - 0.5) { g.ext = true; animateH(need, 180); }
      navigator.vibrate?.(8);
    };

    const tearMove = (dx, dy) => {
      const j = g.j, el = pageEl(j);
      if (!el) return;
      // 옆으로든 아래로든 당긴 거리만큼 버티다가 뜯김 (위로 미는 건 무시)
      const ddy = Math.max(0, dy), pull = Math.hypot(dx, ddy);
      const T = tearDist(), s = dx >= 0 ? 1 : -1, f = Math.min(1, pull / T), side = pull ? Math.abs(dx) / pull : 0;
      let tf;
      if (j === 0) {
        // 맨 아래 칸: 옆으로 당기면 당기는 쪽 윗모서리를 축으로 기울고, 아래로 당기면 늘어나듯 버팀
        const cx = (s * G.L) / 2;
        tf = `translate(${(dx * 0.45).toFixed(1)}px, ${(ddy * 0.4).toFixed(1)}px) translate(${cx.toFixed(1)}px, 0px) rotate(${(-s * 10 * side * Math.pow(f, 1.3)).toFixed(2)}deg) translate(${(-cx).toFixed(1)}px, 0px) scale(${(1 - 0.02 * f).toFixed(4)}, ${(1 + 0.04 * f).toFixed(4)})`;
      } else {
        // 가운데 칸: 위아래 절취선 사이에서 빠져나옴
        tf = `translate(${(dx * 0.6).toFixed(1)}px, ${(ddy * 0.25).toFixed(1)}px) rotate(${(-s * 2.2 * side * f).toFixed(2)}deg) scale(${(1 - 0.015 * f).toFixed(4)}, ${(1 + 0.025 * f).toFixed(4)})`;
      }
      el.style.transform = tf;
      el.style.setProperty("--f", f.toFixed(3));
      if (pull >= T) {
        g = null;
        mark(j, "sel", false);
        tear(j, { transform: tf, dir: s });
      }
    };

    const settleSheet = (st) => {
      const el = pageEl(st.j);
      if (el) {
        el.style.transition = "transform .45s cubic-bezier(.2,1.6,.4,1)";
        el.style.transform = "";
      }
      el?.classList.remove("grab");
      setTimeout(() => { if (!g && !busy) { el?.classList.remove("tearing"); openClip(false); } }, dur(460));
      if (st.ext) animateH(restH, 420, easeBack);
    };

    const move = (e) => {
      if (!g) {
        if (e.pointerType === "mouse" && e.currentTarget === hangEl && !busy && !current) hover(!store.pending && sheetAt(e.clientY) === 0 ? 0 : -1);
        return;
      }
      if (e.pointerId !== g.id) return;
      const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      g.moved = Math.max(g.moved, Math.hypot(dx, dy));
      trackV(g, e.clientY);
      if (!g.mode) {
        if (g.moved < (g.mouse ? 5 : 9)) return;
        // 꾹 누르기 전에 움직이기 시작하면 가볍게 쓸기 → 풀고 말기
        clearTimeout(g.holdT);
        g.mode = "roll";
        g.y0 = e.clientY; g.h0 = H; // 방향이 정해진 자리부터 그대로 따라오게
      }
      if (g.mode === "roll") rollTo(g.h0 + (e.clientY - g.y0));
      else if (g.mode === "tear") tearMove(dx, dy);
    };

    const up = (e, cancel) => {
      if (!g || e.pointerId !== g.id) return;
      const st = g;
      g = null;
      clearTimeout(st.holdT);
      mark(st.j, "sel", false);
      if (st.mode === "roll") flingRoll(releaseV(st));
      else if (st.mode === "tear") settleSheet(st);
      else if (!st.mode && !cancel && st.onHang) {
        // 톡 눌렀을 때: 정리할 휴지가 있으면 그쪽을, 뒤 칸이면 맨 앞 칸을 가리킴
        if (store.pending) refuse("pending");
        else if (st.j > 0) refuse("order");
      }
    };

    hangEl.addEventListener("contextmenu", (e) => e.preventDefault());
    hangEl.addEventListener("pointerdown", (e) => down(e, true));
    surf.addEventListener("pointerdown", (e) => down(e, false));
    hangEl.addEventListener("pointerleave", () => { if (!g) hover(-1); });
    for (const el of [hangEl, surf]) {
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", (e) => up(e, false));
      el.addEventListener("pointercancel", (e) => up(e, true));
    }
  }

  /* ───────── 뜯기 → 크게 보기 ─────────
   * j: 뜯는 칸 (0 = 맨 아래). 실제로 뜯은 칸의 글이 열리고, 나머지 칸의 순서는 그대로 */
  const reader = $("#reader");
  const cardWrap = $("#cardWrap");
  const card = $("#card");
  const cardScroll = () => card.querySelector(".card-scroll");

  async function tear(j = 0, snap = null) {
    if (busy || current || !pages.length) return;
    // 한 번에 한 장, 맨 앞부터 차례로
    if (store.pending) return refuse("pending");
    if (j !== 0) return refuse("order");
    busy = true;
    cancelAnimationFrame(pullAnim);
    wheelTarget = null;
    learnHint("tear");
    const a = pages[j];
    // 톡으로 뜯을 때: 그 칸이 원통에 감겨 있으면 윗 절취선까지 마저 풀어낸 뒤 끊음
    if (!snap && H < (j + 1) * G.P - 0.5) await animateH((j + 1) * G.P, 160, (t) => t * (2 - t));
    const P = G.P, H0 = H;
    const rr = rig.getBoundingClientRect();
    const rect = { left: rr.left, top: rr.top + hangEl.offsetTop + SEAM + H0 - (j + 1) * P, width: G.L, height: P };
    const startT = snap?.transform || "none";

    const fall = document.createElement("div");
    fall.className = "fall";
    Object.assign(fall.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, transformOrigin: "50% 0", transform: startT });
    fall.innerHTML = pageHTML(a, 0, 1, true).replace('class="page"', 'class="page" style="position:absolute;inset:0"');
    document.body.appendChild(fall);
    const torn = pageEl(j);
    if (torn) torn.style.visibility = "hidden";

    current = a;
    mode = "new";
    currentDay = today;
    // 뜯는 순간부터 "손에 든 휴지": 보관하거나 구기기 전까지 다음 장은 잠김 (새로고침해도 유지)
    store.pending = { id: a.id, date: today, scroll: 0 };
    save();
    const n1 = pages.length - 1;
    const rebuild = () => {
      buildRoll(); // 뜯은 칸만 빠지고 나머지 순서는 그대로
      if (!n1) return;
      if (j === 0) {
        // 맨 아래 칸: 끊긴 자리에서 다음 칸이 풀려 내려옴
        const leftover = Math.max(0, H0 - P);
        setH(leftover);
        restH = Math.max(G.rest, Math.min(leftover, n1 * P));
        if (leftover < G.rest) setTimeout(() => animateH(G.rest, 700), dur(120));
      } else {
        // 가운데 칸: 아래 칸들은 그 자리에 남고, 위쪽이 한 칸 더 풀려 내려와 다시 이어짐
        const from = H0 - P, target = clamp(H0, G.rest, n1 * P);
        restH = target;
        setH(from);
        openClip(true);
        const lows = [...hangStrip.querySelectorAll(".page")].filter((p) => +p.dataset.j < j);
        tween(560, (e) => {
          const hc = lerp(from, target, e);
          setH(hc);
          const off = (H0 - hc) * (1 - e);
          lows.forEach((p) => (p.style.transform = `translateY(${off.toFixed(2)}px)`));
        }, easeOut).then(() => {
          lows.forEach((p) => (p.style.transform = ""));
          openClip(false);
        });
      }
    };
    if (j === 0 && H0 - P < 0.5) {
      // 늘어진 장만 숨기면 원통 겉면은 재구성 후와 똑같으니, 무거운 재구성은 떨어지는 동작이 시작된 뒤로 미룸
      hangEl.style.visibility = "hidden";
      requestAnimationFrame(() => requestAnimationFrame(rebuild));
    } else rebuild();
    // 읽기 화면도 떨어지는 동안 미리 그려둠 (넘어가는 순간 끊김 방지)
    setTimeout(() => { if (!reader.classList.contains("on")) { card.innerHTML = cardMarkup(a, "new"); card.dataset.pre = a.id; } }, 90);

    // 당긴 방향 그대로 떨어져 나감 (톡이면 살짝 아래로)
    const s = snap?.dir || 0;
    const tx = s ? s * 0.22 * G.L : -0.03 * G.L, ty = s ? 0.1 * P : 0.2 * P, rot = s ? -s * 14 : -14;
    await play(fall,
      [{ transform: startT }, { transform: `translate(${tx}px, ${ty}px) rotate(${rot}deg)` }],
      { duration: dur(snap ? 260 : 300), easing: snap ? "cubic-bezier(.25,.55,.55,.9)" : "cubic-bezier(.3,.2,.5,1)", fill: "forwards" }
    );
    openReader(a, "new", null, rot, 0, { x: rect.left + G.L / 2 + tx, y: rect.top + ty, w: G.L, vis: G.vis });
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
    const done = () => {
      busy = false;
      card.querySelector(".done-btn")?.focus({ preventScroll: true });
    };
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
      anim.then(done);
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
    anim.then(done);
  }

  // 카드 변형: 끌기·구기기·보관이 모두 같은 형식을 써서 서로 이어받을 수 있게
  const tfStr = (o) =>
    `translate(${o.tx.toFixed(1)}px, ${o.ty.toFixed(1)}px) perspective(900px) rotateX(${(o.ax || 0).toFixed(2)}deg) rotate(${o.rot.toFixed(2)}deg) scale(${o.k.toFixed(4)})`;

  /* 아래로 내려서 우하단 보관함에 쏙
   * 1) 카드가 종이 크기로 작아지며 폴더 입구 위로 (글자는 블러 후 페이드, 모서리는 둥글게)
   * 2) 폴더 뒷판과 앞판 사이에 같은 모양의 종이로 바꿔 끼우고 아래로 쏙
   * claim: "다 읽었어요"를 눌렀을 때만 읽음 처리 */
  async function finishReading(fling = null, claim = false) {
    if (!current || busy) return;
    busy = true;
    const a = current, m = mode, day = currentDay;
    clearCrumple();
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
    const W = stackEl.offsetWidth, Hh = stackEl.offsetHeight;
    const pw = W * 0.5, ph = pw * (r.height / r.width);
    const pl = (W - pw) / 2;
    // 출발점은 폴더 위로 삐져나온 종이들보다 위 (아래 레이어인 카드가 폴더에 가려지지 않게)
    const restBottom = Hh * 0.9, mouthBottom = -Hh * 0.16;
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
      const mm = start.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)(?:\s*perspective\([^)]*\)\s*rotateX\(([-\d.]+)deg\))?\s*rotate\(([-\d.]+)deg\)\s*scale\(([-\d.]+)\)/);
      if (mm) from = { tx: +mm[1], ty: +mm[2], ax: +(mm[3] || 0), rot: +mm[4], k: +mm[5] };
    }
    // 정면으로 돌아오지 않고 기울어진 채 폴더 입구까지, 폴더 안에서 마저 펴짐
    const END_AX = -30;
    const at = (t, ax) =>
      P(lerp(from.tx, dx, t), lerp(from.ty, dy, t), ax, lerp(from.rot, 0, t) - 2 * (1 - t), lerp(from.k, sc, Math.min(1, t * 1.15)));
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

    // 상태: 보관 (읽음은 따로)
    if (claim) store.reads[day] = [...new Set([...readOn(day), a.id])];
    archiveAdd(a.id, day);
    if (m === "new") store.pending = null;
    if (m === "trash") {
      store.tossed = store.tossed.filter((x) => entryKey(x.id, x.date) !== entryKey(a.id, day));
      unfolded = null;
    }
    save();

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
    busy = false;
    renderStatus();
    updateBroom();
  }

  // ✕·바깥 누르기·Esc: 열기 직전 상태로
  //  · 두루마리에서 뜯은 글 → 뜯긴 채로 두루마리 앞에 놓임 (다시 감기지 않음)
  //  · 보관함에서 꺼낸 글 → 보관함으로
  //  · 펼친 휴지 → 다시 구겨 바닥으로
  async function putBack() {
    if (!current || busy) return;
    if (mode === "reread") return finishReading();
    if (mode === "trash") return tossCurrent();
    return stashHeld();
  }

  /* ───────── 뜯어 둔 휴지 (손에 든 한 장) ─────────
   * 뜯은 글을 보관하지도 구기지도 않고 닫으면, 뜯긴 모양 그대로 두루마리 앞에 기울어져 놓임.
   * 누르면 다시 크게 열리고(읽던 자리로), 보관하거나 구겨야 다음 장이 풀림. */
  let heldEl = null;
  const HELD_ROT = -4;
  const heldPose = () => {
    const rr = rig.getBoundingClientRect();
    const { L, P, R, rest } = G;
    // 원래 매달려 있던 자리보다 살짝 아래로 내려앉고 기울어짐
    let k = 0.94;
    const x = rr.left + L / 2 - L * 0.03;
    let y = rr.top + R + rest - P + P * 0.34;
    // 바닥(보관함 바닥선) 아래로 내려가지 않게, 모자라면 조금 줄임
    const floor = groundY() - 10;
    if (y + P * k > floor) {
      k = clamp((floor - y) / P, 0.62, k);
      if (y + P * k > floor) y = floor - P * k;
    }
    return { x, y, w: L * k, k, rot: HELD_ROT };
  };
  function renderHeld() {
    const p = store.pending;
    const a = p && BY_ID[p.id];
    const opened = a && current && mode === "new" && current.id === a.id;
    if (!a || opened || !G) { heldEl?.remove(); heldEl = null; return; }
    const sig = `${a.id}|${G.L}|${G.P}`;
    if (!heldEl || heldEl.dataset.sig !== sig) {
      heldEl?.remove();
      heldEl = document.createElement("button");
      heldEl.className = "held";
      heldEl.dataset.sig = sig;
      heldEl.setAttribute("aria-label", `뜯어 둔 휴지 다시 보기: ${plain(a.title)} (보관하거나 구겨야 다음 장을 뜯을 수 있어요)`);
      heldEl.innerHTML = `<span class="held-in">${pageHTML(a, 0, 1, true).replace('class="page"', 'class="page" style="position:absolute;inset:0"')}</span>`;
      heldEl.addEventListener("click", openHeld);
      heldEl.addEventListener("contextmenu", (e) => e.preventDefault());
      document.body.appendChild(heldEl);
    }
    const t = heldPose();
    Object.assign(heldEl.style, {
      left: `${(t.x - G.L / 2).toFixed(1)}px`, top: `${t.y.toFixed(1)}px`,
      width: `${G.L.toFixed(1)}px`, height: `${G.P.toFixed(1)}px`,
      transform: `rotate(${t.rot}deg) scale(${t.k.toFixed(4)})`,
    });
  }
  // 정리할 차례라는 걸 알리는 흔들림 (soft: 가만히 있을 때의 가벼운 버전)
  function nagHeld(soft = false) {
    const el = heldEl?.firstElementChild;
    if (!el || reduced) return;
    const a = soft ? 1.6 : 3.2;
    el.animate(
      [
        { transform: "rotate(0deg)" },
        { transform: `rotate(${a}deg) translateY(${soft ? 2 : 4}px)` },
        { transform: `rotate(${-a * 0.7}deg)` },
        { transform: `rotate(${a * 0.4}deg)` },
        { transform: "rotate(0deg)" },
      ],
      { duration: soft ? 900 : 560, easing: "cubic-bezier(.3,.6,.3,1)" }
    );
  }
  // 맨 앞 칸을 살짝 당겨 보여줌 (뒤 칸을 잡았을 때)
  function tugFront() {
    if (!pageEl(0) || !G) return;
    pageEl(0).classList.add("sel");
    pageEl(1)?.classList.add("sel-up");
    const base = restH;
    animateH(Math.min(base + 14, pages.length * G.P), dur(520), (t) => Math.sin(Math.PI * t) * (1 - 0.3 * t)).then(() => {
      setH(base);
      pageEl(0)?.classList.remove("sel");
      pageEl(1)?.classList.remove("sel-up");
    });
  }
  let refuseAt = 0;
  function refuse(kind) {
    const now = performance.now();
    if (now - refuseAt < 500) return; // 연타 방지
    refuseAt = now;
    navigator.vibrate?.([10, 40, 10]);
    if (kind === "pending") {
      nagHeld();
      showHint("뜯은 휴지를 보관하거나 구겨야 다음 장을 뜯을 수 있어요");
    } else {
      tugFront();
      showHint("휴지는 맨 앞 장부터 차례로 뜯을 수 있어요");
    }
  }

  // 읽기 카드 → 뜯어 둔 휴지: 윗변을 축으로 작아지며 아래쪽이 잘려 한 칸 크기로
  async function stashHeld() {
    busy = true;
    const a = current;
    const sc = cardScroll();
    store.pending = { id: a.id, date: currentDay, scroll: Math.round(sc?.scrollTop || 0) };
    save();
    reader.classList.add("leaving");
    cardWrap.style.transform = "";
    const r = cardWrap.getBoundingClientRect();
    const t = heldPose();
    const opts = { duration: dur(560), easing: "cubic-bezier(.5,0,.25,1)", fill: "forwards" };
    // 접히는 동안 본문은 맨 위로 (휴지 한 칸에는 제목과 첫 문단이 보여요)
    const s0 = sc?.scrollTop || 0;
    if (s0) tween(360, (e) => { sc.scrollTop = s0 * (1 - e); }, easeInOut);
    const anim = play(cardWrap,
      [
        { transformOrigin: "50% 0", transform: "none" },
        { transformOrigin: "50% 0", transform: `translate(${(t.x - (r.left + r.width / 2)).toFixed(1)}px, ${(t.y - r.top).toFixed(1)}px) rotate(${t.rot}deg) scale(${(t.w / r.width).toFixed(4)})` },
      ],
      opts
    );
    play(card, [{ clipPath: "inset(0 0 0% 0)" }, { clipPath: `inset(0 0 ${((1 - G.vis) * 100).toFixed(1)}% 0)` }], opts);
    await anim;
    closeReaderInstant();
    card.getAnimations().forEach((x) => x.cancel());
    renderHeld();
    renderStatus();
    if (!store.hints.held) {
      learnHint("held");
      showHint("뜯은 휴지는 보관하거나 구겨야 다음 장을 뜯을 수 있어요");
    }
  }

  // 뜯어 둔 휴지를 누르면 그 자리에서 다시 크게 열리고, 읽던 자리로 돌아감
  function openHeld() {
    const p = store.pending;
    if (!p || !heldEl || busy || current || sweeping || drawer.classList.contains("on")) return;
    const a = BY_ID[p.id];
    if (!a) return;
    busy = true;
    hideToast();
    const t = heldPose();
    currentDay = p.date;
    mode = "new";
    current = a;
    renderHeld(); // 열린 글이 되었으니 바닥의 휴지는 치움
    openReader(a, "new", null, t.rot, 0, { x: t.x, y: t.y, w: t.w, vis: G.vis });
    if (p.scroll > 40) setTimeout(() => {
      if (current === a) cardScroll()?.scrollTo({ top: p.scroll, behavior: reduced ? "auto" : "smooth" });
    }, dur(760));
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
  let reList = [], reIdx = -1; // reList: [{id, date}]
  const reAt = (i) => BY_ID[reList[i]?.id];
  const slotOf = (n) => {
    const sl = SLOTS[Math.min(3, Math.abs(n))];
    const x = Math.sign(n) * sl.x * cardSize().w;
    return { t: `translate(${x.toFixed(1)}px, 0px) scale(${sl.k})`, f: `blur(${sl.b}px)`, o: sl.o };
  };
  function updateNav() {
    prevBtn.disabled = !reAt(reIdx - 1);
    nextBtn.disabled = !reAt(reIdx + 1);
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
      const a = reAt(reIdx + n);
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
    const next = reAt(reIdx + dir);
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
    currentDay = reList[reIdx].date;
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
    clearCrumple();
    reader.classList.remove("on", "leaving");
    cardWrap.classList.remove("lifted");
    reader.setAttribute("aria-hidden", "true");
    cardWrap.getAnimations({ subtree: true }).forEach((x) => x.cancel());
    peeksEl.innerHTML = "";
    reIdx = -1;
    reader.classList.remove("reread");
    card.style.overflow = "";
    card.style.clipPath = "";
    cardWrap.style.transform = "";
    cardWrap.style.transition = "";
    cardWrap.style.opacity = "";
  }

  const springBack = () => {
    cardWrap.style.transition = "transform .45s cubic-bezier(.2,.9,.3,1.25), filter .35s ease";
    cardWrap.style.transform = "";
    archiveCatch(0);
  };

  // 끌던 카드를 펼친 상태로 되돌림 (구겨지던 모양도 함께 펴짐)
  function settleCard(from) {
    archiveCatch(0);
    if (!from) { cardWrap.style.transform = ""; clearCrumple(); return Promise.resolve(); }
    const p0 = from.p || 0;
    busy = true;
    return tween(440, (e) => {
      cardWrap.style.transform = tfStr({ tx: lerp(from.tx, 0, e), ty: lerp(from.ty, 0, e), k: lerp(from.k, 1, e), rot: lerp(from.rot, 0, e), ax: lerp(from.ax || 0, 0, e) });
      if (p0) setCrumple(p0 * (1 - Math.min(1, e)));
    }, easeBack).then(() => {
      cardWrap.style.transform = "";
      clearCrumple();
      busy = false;
    });
  }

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

  /* ───────── 구기기 (카드 → 구겨진 공) ─────────
   * 바깥 꼭짓점 16개(네 모서리 포함)와 안쪽 8개, 가운데 1개로 이룬 그물을
   * 펼친 카드의 사각형 자리에서 공 모양 자리로 옮기며 면마다 음영을 줌.
   * 바닥의 공도 같은 시드로 같은 그물을 그려서, 구겨질 때와 떨어진 뒤 모양이 이어짐 */
  const NO = 16, NI = 8;
  const BALL_VB = 2.24; // 공 SVG 한 변 (단위 반지름 1 기준)
  const geoCache = new Map();
  function blobGeo(seed) {
    if (geoCache.has(seed)) return geoCache.get(seed);
    const r = rng(seed);
    const sq = (s) => {
      const t = s * Math.PI * 2, c = Math.cos(t), si = Math.sin(t), m = Math.max(Math.abs(c), Math.abs(si));
      return [c / m, si / m];
    };
    const V = [], outer = [], inner = [];
    for (let i = 0; i < NO; i++) {
      const s = 0.125 + i / NO; // i가 4의 배수면 사각형 모서리
      const [qx, qy] = sq(s);
      const ang = s * Math.PI * 2 + (r() - 0.5) * 0.36;
      const f = 0.76 + r() * 0.24; // 울퉁불퉁한 외곽
      outer.push(V.push({ rx: qx, ry: qy, bx: Math.cos(ang) * f, by: Math.sin(ang) * f, wx: r() - 0.5, wy: r() - 0.5 }) - 1);
    }
    for (let i = 0; i < NI; i++) {
      const s = 0.125 + (2 * i + 1) / NO;
      const [qx, qy] = sq(s);
      const gg = 0.3 + r() * 0.42;
      const ang = s * Math.PI * 2 + (r() - 0.5) * 0.9;
      inner.push(V.push({ rx: qx * gg, ry: qy * gg, bx: Math.cos(ang) * gg * 0.92, by: Math.sin(ang) * gg * 0.92, wx: r() - 0.5, wy: r() - 0.5 }) - 1);
    }
    const C = V.push({ rx: (r() - 0.5) * 0.15, ry: (r() - 0.5) * 0.15, bx: (r() - 0.5) * 0.36, by: (r() - 0.5) * 0.36, wx: 0, wy: 0 }) - 1;
    const F = [], T = [], E = [];
    for (let i = 0; i < NI; i++) {
      const o0 = outer[2 * i], o1 = outer[2 * i + 1], o2 = outer[(2 * i + 2) % NO], i0 = inner[i], i1 = inner[(i + 1) % NI];
      F.push([i0, o0, o1], [i0, o1, o2], [i0, o2, i1], [C, i0, i1]);
      // 주름선은 일부만, 불규칙하게
      if (r() < 0.55) E.push([i0, o1]);
      if (r() < 0.3) E.push([i0, o0]);
      if (r() < 0.3) E.push([C, i0]);
    }
    // 면 음영: 좌상단 빛을 받는 쪽은 밝게, 반대쪽은 어둡게 + 면마다 들쭉날쭉
    for (const f of F) {
      const cx = f.reduce((t, i) => t + V[i].bx, 0) / 3, cy = f.reduce((t, i) => t + V[i].by, 0) / 3;
      T.push(clamp(0.6 * (r() * 2 - 1) - 0.75 * (cx * 0.6 + cy * 0.8), -1, 1));
    }
    const ink = Math.floor(r() * F.length); // 인쇄된 글·사진이 비치는 면 하나
    const geo = { V, outer, F, T, E, ink };
    geoCache.set(seed, geo);
    return geo;
  }
  const toneFill = (t) => (t < 0 ? `rgba(58,74,112,${(0.03 + 0.13 * -t).toFixed(3)})` : `rgba(255,255,255,${(0.6 * t).toFixed(3)})`);

  function ballSVG(seed, color) {
    const g = blobGeo(seed);
    const pt = (i) => `${g.V[i].bx.toFixed(3)},${g.V[i].by.toFixed(3)}`;
    const outline = g.outer.map(pt).join(" ");
    const facets = g.F.map((f, i) => `<polygon points="${f.map(pt).join(" ")}" fill="${i === g.ink ? `color-mix(in srgb, ${color} 22%, transparent)` : toneFill(g.T[i])}"/>`).join("");
    const lines = g.E.map(([a, b]) => `<line x1="${g.V[a].bx.toFixed(3)}" y1="${g.V[a].by.toFixed(3)}" x2="${g.V[b].bx.toFixed(3)}" y2="${g.V[b].by.toFixed(3)}" vector-effect="non-scaling-stroke"/>`).join("");
    const h = BALL_VB / 2;
    return `<svg viewBox="${-h} ${-h} ${BALL_VB} ${BALL_VB}" aria-hidden="true">
      <polygon points="${outline}" fill="#f2f4f8" stroke="#f2f4f8" stroke-width=".04" stroke-linejoin="round"/>${facets}
      <g stroke="rgba(120,135,168,.3)" stroke-width=".7" stroke-linecap="round">${lines}</g>
      <polygon points="${outline}" fill="none" stroke="rgba(150,162,190,.22)" stroke-width=".6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>`;
  }

  let fx = null; // 카드 위 구김 레이어
  const NS = "http://www.w3.org/2000/svg";
  function ensureCrumple(seed) {
    if (fx && fx.seed === seed && fx.svg.isConnected) return fx;
    clearCrumple();
    const W = card.offsetWidth, Hc = card.offsetHeight;
    const geo = blobGeo(seed);
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "crumple-fx");
    svg.setAttribute("viewBox", `0 0 ${W} ${Hc}`);
    svg.setAttribute("aria-hidden", "true");
    const color = CAT[current?.cat]?.color || "#999";
    svg.innerHTML = `<defs><radialGradient id="crG" cx="34%" cy="30%" r="80%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d6dce6"/></radialGradient></defs>
      <polygon class="base" fill="url(#crG)"/>
      <g class="fg">${geo.F.map((_, i) => `<polygon fill="${i === geo.ink ? `color-mix(in srgb, ${color} 22%, transparent)` : toneFill(geo.T[i])}"/>`).join("")}</g>
      <g class="cr" stroke="rgba(120,135,168,.32)" stroke-width="1" stroke-linecap="round">${geo.E.map(() => `<line vector-effect="non-scaling-stroke"/>`).join("")}</g>`;
    card.appendChild(svg);
    fx = {
      seed, svg, geo, W, H: Hc, R0: 0.4 * Math.min(W, Hc), p: 0,
      base: svg.querySelector(".base"), fg: svg.querySelector(".fg"), cr: svg.querySelector(".cr"),
      polys: [...svg.querySelectorAll(".fg polygon")], lines: [...svg.querySelectorAll(".cr line")],
    };
    return fx;
  }
  function setCrumple(p) {
    if (!fx) return;
    p = clamp(p, 0, 1);
    fx.p = p;
    const kids = [...card.children].filter((el) => el !== fx.svg);
    if (p < 0.002) {
      card.style.clipPath = "";
      fx.svg.style.opacity = "0";
      kids.forEach((el) => (el.style.opacity = ""));
      return;
    }
    const { geo, W, H: Hc, R0 } = fx;
    const e = p * p * (3 - 2 * p);
    const wob = 0.1 * Math.min(W, Hc) * Math.sin(Math.PI * e); // 중간에 구겨지는 주름
    const cx = W / 2, cy = Hc / 2, X = [], Y = [];
    geo.V.forEach((v, i) => {
      X[i] = lerp(cx + (v.rx * W) / 2, cx + v.bx * R0, e) + v.wx * wob;
      Y[i] = lerp(cy + (v.ry * Hc) / 2, cy + v.by * R0, e) + v.wy * wob;
    });
    const pts = (ids) => ids.map((i) => `${X[i].toFixed(1)},${Y[i].toFixed(1)}`).join(" ");
    card.style.clipPath = `polygon(${geo.outer.map((i) => `${X[i].toFixed(1)}px ${Y[i].toFixed(1)}px`).join(",")})`;
    fx.base.setAttribute("points", pts(geo.outer));
    fx.polys.forEach((el, i) => el.setAttribute("points", pts(geo.F[i])));
    fx.lines.forEach((el, i) => {
      const [a, b] = geo.E[i];
      el.setAttribute("x1", X[a].toFixed(1)); el.setAttribute("y1", Y[a].toFixed(1));
      el.setAttribute("x2", X[b].toFixed(1)); el.setAttribute("y2", Y[b].toFixed(1));
    });
    fx.svg.style.opacity = "1";
    fx.base.style.opacity = (0.96 * smooth(0, 0.75, p)).toFixed(3);
    fx.fg.style.opacity = smooth(0, 0.6, p).toFixed(3);
    fx.cr.style.opacity = smooth(0.08, 0.7, p).toFixed(3);
    const o = (1 - smooth(0.3, 0.92, p)).toFixed(3);
    kids.forEach((el) => (el.style.opacity = o));
  }
  function clearCrumple() {
    card.style.clipPath = "";
    if (!fx) return;
    [...card.children].forEach((el) => (el.style.opacity = ""));
    fx.svg.remove();
    fx = null;
  }

  /* ───────── 바닥의 구겨진 휴지 ───────── */
  const balls = new Map(); // key → { el, r, entry, d, x, y, rot, sc, air }
  let unfolded = null; // 다시 펼쳐 읽는 중인 휴지 (그동안은 바닥 개수에서 빠짐)
  let sweeping = false;
  const ballBase = () => Math.round(clamp(innerWidth * 0.14, 50, 84));
  const onFloor = () => store.tossed.filter((x) => entryKey(x.id, x.date) !== unfolded);
  const floorCount = () => onFloor().length;
  const floorFull = () => floorCount() >= MAX_TRASH;
  // 자리 (공 지름 단위, 왼쪽 끝 기준): 바닥 둘 → 그 사이 위에 하나 얹고 → 옆으로
  const FLOOR_SLOTS = [[0.62, 0], [1.68, 0], [1.15, 1], [2.74, 0], [2.21, 1], [3.8, 0]];
  // 넓은 화면(900px 이상)에선 쌓지 않고 바닥에 한 줄로 나란히
  const FLOOR_ROW = [0.62, 1.68, 2.74, 3.8, 4.86, 5.92].map((u) => [u, 0]);
  const floorSlot = (entry) => { const S = innerWidth >= 900 ? FLOOR_ROW : FLOOR_SLOTS; return S[entry.slot % S.length]; };
  // 위에 얹힌 자리는 바로 아래 양옆 두 자리가 받쳐줌
  const SUPPORTS = FLOOR_SLOTS.map(([u, lv]) =>
    lv ? FLOOR_SLOTS.map(([u2, l2], j) => (!l2 && Math.abs(u2 - u) < 0.6 ? j : -1)).filter((j) => j >= 0) : []);
  // 휴지 하나를 집어 들면, 그걸 받침으로 쓰던 위 휴지는 빈자리로 굴러 떨어짐 (자리 맞바꿈)
  // 집어 든 휴지는 떨어진 휴지의 원래 자리(위)를 갖게 되어, 다시 버리면 그 위에 얹힘
  function collapse(entry) {
    if (innerWidth >= 900) return [];
    const N = FLOOR_SLOTS.length;
    const bySlot = new Map(onFloor().map((e) => [e.slot % N, e]));
    const fell = [];
    let hole = entry.slot % N;
    for (;;) {
      const top = [...bySlot].find(([s]) => SUPPORTS[s].includes(hole));
      if (!top) break;
      const [s, e] = top;
      bySlot.delete(s);
      bySlot.set(hole, e);
      e.slot = hole;
      entry.slot = s;
      fell.push(e);
      hole = s;
    }
    return fell;
  }
  function freeSlot() {
    const used = new Set(store.tossed.map((x) => x.slot));
    let i = 0;
    while (used.has(i)) i++;
    return i;
  }
  const groundY = () => archiveBtn.offsetTop + archiveBtn.offsetHeight; // 보관함 바닥선과 같은 높이
  function floorPos(entry, d) {
    const base = ballBase();
    const r = rng((entry.seed ^ 0x9e3779b9) >>> 0);
    const [u, lv] = floorSlot(entry);
    const left = Math.max(12, innerWidth - (archiveBtn.offsetLeft + archiveBtn.offsetWidth));
    return { x: left + (u + (r() - 0.5) * 0.16) * base, y: groundY() - d / 2 - lv * base * 0.78 + r() * 2 };
  }
  function paintBall(b) {
    b.el.style.transform = `translate(${(b.x - b.d / 2).toFixed(1)}px, ${(b.y - b.d / 2).toFixed(1)}px)`;
    b.r.style.transform = `rotate(${b.rot.toFixed(1)}deg) scale(${b.sc.toFixed(3)})`;
  }
  function makeBall(entry) {
    const key = entryKey(entry.id, entry.date);
    balls.get(key)?.el.remove();
    const a = BY_ID[entry.id];
    const el = document.createElement("button");
    el.className = floorSlot(entry)[1] > 0 ? "ball up" : "ball"; // 위에 얹힌 휴지는 아래 휴지보다 앞에 (그림자가 가려지지 않게)
    el.setAttribute("aria-label", `구겨진 휴지 다시 펴기: ${plain(a.title)}`);
    el.innerHTML = `<span class="ball-r">${ballSVG(entry.seed, CAT[a.cat].color)}</span><span class="ball-light"></span>`;
    const d = Math.round(ballBase() * (0.9 + ((entry.seed >>> 4) % 17) / 100));
    el.style.width = el.style.height = `${d}px`;
    document.body.appendChild(el);
    const b = { el, r: el.firstElementChild, entry, key, d, x: 0, y: 0, rot: entry.rot || 0, sc: 1, air: false };
    el.addEventListener("click", () => unfold(b));
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    balls.set(key, b);
    return b;
  }
  function renderFloor() {
    balls.forEach((b) => b.el.remove());
    balls.clear();
    for (const e of onFloor()) {
      const b = makeBall(e);
      const p = floorPos(e, b.d);
      b.x = p.x; b.y = p.y;
      paintBall(b);
    }
    teaseBalls();
    updateBroom();
  }
  // 다시 펼 수 있다는 걸 아직 모르면, 맨 마지막 휴지가 가끔 들썩임
  function teaseBalls() {
    const last = [...balls.values()].pop();
    balls.forEach((b) => b.el.classList.toggle("tease", !store.hints.unfold && b === last));
  }

  // 떨어져서 통통 튀고 굴러가다 멈춤. 세로는 중력·반발, 가로는 그 흐름에 맞춰 목표 자리까지
  function dropBall(b, to, vy0 = -240) {
    b.air = true;
    b.el.classList.add("air");
    const x0 = b.x, rot0 = b.rot, sc0 = b.sc, gy = to.y;
    const spin = (to.x < x0 ? -1 : 1) * (60 + Math.random() * 80);
    let y = Math.min(b.y, gy), vy = vy0, s = 0, u = 1, ground = false, rollT = 0;
    const dt = 1 / 120, GR = 2800, ROLL = 0.5, sm = [];
    for (let t = 0; t < 4; t += dt) {
      if (!ground) {
        vy += GR * dt; y += vy * dt;
        if (y >= gy) {
          y = gy;
          if (vy < 260) ground = true;
          else { vy = -vy * 0.42; u *= 0.7; }
        }
        s += u * dt;
      } else {
        rollT += dt;
        const k = 1 - rollT / ROLL;
        if (k <= 0) break;
        s += u * k * dt;
      }
      sm.push({ y, s });
    }
    const S = s || 1, total = sm.length * dt * 1000;
    return new Promise((res) => {
      const t0 = performance.now();
      const step = (now) => {
        const el = now - t0;
        const f = sm[Math.min(sm.length - 1, Math.floor(el / (dt * 1000)))];
        const q = f.s / S;
        b.x = lerp(x0, to.x, q);
        b.y = f.y;
        b.rot = rot0 + ((b.x - x0) / (b.d / 2)) * (180 / Math.PI) + spin * q;
        b.sc = lerp(sc0, 1, easeOut(Math.min(1, el / 280)));
        b.el.style.setProperty("--air", clamp((gy - b.y) / 160, 0, 1).toFixed(3));
        paintBall(b);
        if (el < total && !reduced) requestAnimationFrame(step);
        else {
          b.x = to.x; b.y = gy; b.sc = 1;
          paintBall(b);
          b.air = false;
          b.el.classList.remove("air");
          b.el.style.setProperty("--air", "0");
          res();
        }
      };
      requestAnimationFrame(step);
    });
  }

  /* 구겨 버리기: 손을 놓은 자리에서 끝까지 구겨진 뒤 좌하단 바닥으로 떨어짐
   * 읽음 처리는 하지 않음. 보관함에서 꺼낸 글이면 보관함에서 빠짐 */
  async function tossCurrent(from = null) {
    if (!current || busy) return;
    const k0 = entryKey(current.id, currentDay);
    const reToss = mode === "trash" && unfolded === k0;
    if (!reToss && floorFull()) {
      if (from) settleCard(from);
      callBroom();
      return;
    }
    busy = true;
    archiveCatch(0);
    const a = current, day = currentDay, m = mode;
    let entry = reToss ? tossedOf(k0) : null;
    const seed = entry?.seed ?? fx?.seed ?? newSeed();
    ensureCrumple(seed);
    const st = from ? { ...from } : { tx: 0, ty: 0, k: 1, rot: 0, ax: 0, p: 0 };
    const k1 = Math.min(st.k, K_BALL_DRAG * 0.92);
    const r1 = st.rot - 24 - Math.random() * 30;
    const ty1 = from ? st.ty : st.ty - 24;
    await tween(from ? 200 : 460, (e) => {
      cardWrap.style.transform = tfStr({ tx: st.tx, ty: lerp(st.ty, ty1, e), k: lerp(st.k, k1, e), rot: lerp(st.rot, r1, e), ax: lerp(st.ax || 0, 0, e) });
      setCrumple(lerp(st.p || 0, 1, e));
    }, from ? easeOut : easeInOut);

    // 같은 자리, 같은 크기의 바닥 휴지로 바꿔 끼움
    const r = cardWrap.getBoundingClientRect();
    const unit = (fx?.R0 || 150) * k1; // 화면에서 공 반지름 1의 길이
    if (!entry) {
      entry = { id: a.id, date: day, seed, slot: freeSlot(), rot: 0 };
      store.tossed.push(entry);
    }
    if (m === "reread") archiveRemove(a.id, day);
    if (m === "new") store.pending = null;
    unfolded = null;
    save();
    const b = makeBall(entry);
    b.x = r.left + r.width / 2;
    b.y = r.top + r.height / 2;
    b.rot = r1;
    b.sc = (unit * BALL_VB) / b.d;
    paintBall(b);
    closeReaderInstant();
    renderStatus();
    renderArchive();
    updateBroom();
    const to = floorPos(entry, b.d);
    await dropBall(b, to);
    entry.rot = Math.round(b.rot % 360);
    save();
    teaseBalls();
  }

  /* 구겨진 휴지를 누르면 그 자리에서 펼쳐지며 원래 글이 크게 열림 */
  async function unfold(b) {
    if (busy || current || b.air || sweeping || drawer.classList.contains("on")) return;
    const a = BY_ID[b.entry.id];
    if (!a) return;
    busy = true;
    hideToast();
    learnHint("unfold");
    unfolded = b.key;
    current = a;
    mode = "trash";
    currentDay = b.entry.date;
    cardWrap.style.setProperty("--c", CAT[a.cat].color);
    card.innerHTML = cardMarkup(a, "trash");
    delete card.dataset.pre;
    cardScroll().scrollTop = 0;
    reader.classList.remove("leaving", "reread");
    reader.classList.add("on");
    reader.setAttribute("aria-hidden", "false");
    cardWrap.style.transform = "";
    const to = cardWrap.getBoundingClientRect();
    const Cx = to.left + to.width / 2, Cy = to.top + to.height / 2;
    ensureCrumple(b.entry.seed);
    const k0 = (b.d * b.sc) / (BALL_VB * fx.R0);
    const r0 = (((b.rot % 360) + 540) % 360) - 180;
    const o0 = { tx: b.x - Cx, ty: b.y - Cy, k: k0, rot: r0, ax: 0 };
    setCrumple(1);
    cardWrap.style.transform = tfStr(o0);
    b.el.remove();
    balls.delete(b.key);
    // 받침이 사라진 위 휴지는 잠깐 기우뚱하다 굴러 떨어짐
    const fell = collapse(b.entry);
    if (fell.length) save();
    fell.forEach((e) => {
      const fb = balls.get(entryKey(e.id, e.date));
      if (!fb) return;
      fb.air = true;
      setTimeout(async () => {
        await dropBall(fb, floorPos(e, fb.d), 0);
        fb.el.classList.toggle("up", floorSlot(e)[1] > 0);
        e.rot = Math.round(fb.rot % 360);
        save();
      }, reduced ? 0 : 70);
    });
    teaseBalls();
    updateBroom();
    renderStatus();
    fadeInShadow();
    await tween(760, (t) => {
      const mv = easeOut(t);
      cardWrap.style.transform = tfStr({ tx: lerp(o0.tx, 0, mv), ty: lerp(o0.ty, 0, mv), k: lerp(k0, 1, easeInOut(t)), rot: lerp(r0, 0, mv), ax: 0 });
      setCrumple(1 - smooth(0.12, 0.95, t));
    });
    clearCrumple();
    cardWrap.style.transform = "";
    busy = false;
  }

  /* ───────── 빗자루 ───────── */
  const broom = $("#broom");
  const broomArt = broom.querySelector(".broom-art");
  function layoutBroom() {
    const b = $(".brand").getBoundingClientRect();
    // 타이틀 바로 아래, 왼쪽 끝을 맞춰서
    broom.style.left = `${Math.round(b.left - (broom.offsetWidth - broomArt.offsetWidth) / 2 + 8)}px`;
    broom.style.top = `${Math.round(b.bottom + 4)}px`;
  }
  function updateBroom() {
    const n = floorCount();
    broom.classList.toggle("off", n === 0);
    broom.setAttribute("aria-disabled", String(n === 0));
    broom.classList.toggle("itch", n >= MAX_TRASH); // 가득 차면 들썩이며 청소 유도
    broom.classList.toggle("full", n >= MAX_TRASH);
    broom.setAttribute("aria-label", n ? `구겨진 휴지 ${n}개 치우기` : "치울 휴지가 없어요");
  }
  let callT = 0;
  function callBroom() {
    broom.classList.remove("call");
    void broom.offsetWidth;
    broom.classList.add("call");
    clearTimeout(callT);
    callT = setTimeout(() => broom.classList.remove("call"), 1800);
    navigator.vibrate?.([10, 50, 10]);
  }

  /* 쓸기: 빗자루가 바닥으로 내려와 오른쪽에서 왼쪽으로 쓸고, 휴지는 빗자루 끝에 밀려 화면 밖으로 */
  let lastSweep = null;
  async function sweep() {
    if (busy || current || sweeping || drawer.classList.contains("on")) return;
    if (!balls.size) return;
    sweeping = busy = true;
    // 아직 떨어지는 휴지가 있으면 내려앉을 때까지 기다렸다가 쓸기
    for (let i = 0; i < 40 && [...balls.values()].some((b) => b.air); i++) await new Promise((r) => setTimeout(r, 60));
    const list = [...balls.values()];
    hideToast();
    broom.classList.remove("itch", "call", "full");
    broom.classList.add("sweeping");
    const bb = broom.getBoundingClientRect();
    const w = broomArt.offsetWidth;
    const ox = bb.left + broomArt.offsetLeft + w / 2, oy = bb.top + broomArt.offsetTop + broomArt.offsetHeight;
    const SC = 1.7, HOME = -14, SW = 24;
    const frontOff = (15 / 40) * w * SC; // 빗자루 축 → 솔 왼쪽 끝
    const ground = groundY();
    const maxD = Math.max(...list.map((b) => b.d));
    const fx0 = Math.max(...list.map((b) => b.x + b.d / 2)) + frontOff + 16;
    const fx1 = -(w * SC + maxD + 40);
    const T = (x, y, rot, sc) => `translate(${(x - ox).toFixed(1)}px, ${(y - oy).toFixed(1)}px) rotate(${rot.toFixed(1)}deg) scale(${sc.toFixed(3)})`;
    // 1) 바닥으로 내려옴
    await tween(480, (e) => {
      broomArt.style.transform = T(lerp(ox, fx0, e), lerp(oy, ground, e) - Math.sin(Math.PI * e) * 50, lerp(HOME, SW, e), lerp(1, SC, e));
    }, easeInOut);
    // 2) 쓸기: 솔 끝에 닿은 휴지는 그만큼 밀리며 굴러감 (얹힌 휴지는 밀리며 바닥으로 떨어짐)
    await tween(1050, (e, t) => {
      const x = lerp(fx0, fx1, e);
      const brush = Math.sin(t * Math.PI * 7);
      broomArt.style.transform = T(x, ground - Math.abs(brush) * 3, SW + brush * 4 * (1 - t), SC);
      const front = x - frontOff;
      for (const b of list) {
        const rr = b.d / 2;
        if (b.x + rr * 0.8 > front) {
          const nx = front - rr * 0.8;
          b.rot += ((nx - b.x) / rr) * (180 / Math.PI);
          b.x = nx;
          const gy = ground - rr;
          if (b.y < gy) b.y = Math.min(gy, b.y + (gy - b.y) * 0.25 + 2);
          paintBall(b);
        }
      }
    }, easeInOut);
    // 3) 제자리로
    await tween(560, (e) => {
      broomArt.style.transform = T(lerp(fx1, ox, e), lerp(ground, oy, e), lerp(SW, HOME, e), lerp(SC, 1, e));
    }, easeOut);
    broomArt.style.transform = "";
    broom.classList.remove("sweeping");

    // 상태: 치움 (버림 목록에서 빠지고, 실행 취소를 위해 잠깐 기억)
    const swept = onFloor();
    store.tossed = store.tossed.filter((x) => !swept.includes(x));
    for (const x of swept) {
      const gl = store.gone[x.date] || (store.gone[x.date] = []);
      if (!gl.includes(x.id)) gl.push(x.id);
    }
    save();
    list.forEach((b) => { b.el.remove(); balls.delete(b.key); });
    lastSweep = swept;
    sweeping = busy = false;
    updateBroom();
    showToast(`구겨진 휴지 ${swept.length}개를 치웠어요`, "되돌리기", undoSweep);
  }

  // 실행 취소: 치운 휴지가 왼쪽에서 굴러 들어와 원래 자리로
  function undoSweep() {
    hideToast();
    if (!lastSweep || busy || sweeping) return;
    const back = lastSweep;
    lastSweep = null;
    let room = MAX_TRASH - floorCount();
    for (const x of back) {
      if (room <= 0) break;
      if (store.tossed.some((t) => t.id === x.id && t.date === x.date)) continue;
      room--;
      store.gone[x.date] = (store.gone[x.date] || []).filter((id) => id !== x.id);
      if (store.tossed.some((t) => t.slot === x.slot)) x.slot = freeSlot();
      store.tossed.push(x);
      const b = makeBall(x);
      const to = floorPos(x, b.d);
      const x0 = -b.d, rot0 = (x.rot || 0) - ((to.x - x0) / (b.d / 2)) * (180 / Math.PI);
      b.y = to.y;
      b.air = true;
      tween(720 + Math.random() * 200, (e) => {
        b.x = lerp(x0, to.x, e);
        b.rot = rot0 + ((b.x - x0) / (b.d / 2)) * (180 / Math.PI);
        paintBall(b);
      }, easeOut).then(() => { b.air = false; });
    }
    save();
    teaseBalls();
    updateBroom();
  }

  broom.addEventListener("click", () => {
    if (broom.classList.contains("off")) return;
    sweep();
  });

  /* ───────── 안내 (말풍선 · 제스처 힌트 · 실행 취소) ───────── */
  const toast = $("#toast");
  let toastT = 0;
  function showToast(text, action, fn) {
    toast.querySelector("span").textContent = text;
    const btn = toast.querySelector("button");
    btn.hidden = false;
    btn.textContent = action;
    btn.onclick = fn;
    toast.classList.add("on");
    clearTimeout(toastT);
    toastT = setTimeout(() => { hideToast(); lastSweep = null; }, 5000);
  }
  // 버튼 없는 짧은 안내 (실행 취소가 떠 있는 동안엔 덮지 않음)
  function showHint(text) {
    if (lastSweep && toast.classList.contains("on")) return;
    toast.querySelector("span").textContent = text;
    toast.querySelector("button").hidden = true;
    toast.classList.add("on");
    clearTimeout(toastT);
    toastT = setTimeout(hideToast, 2800);
  }
  function hideToast() {
    toast.classList.remove("on");
    clearTimeout(toastT);
  }

  /* ───────── 읽는 중: 카드 끌기 ─────────
   * 위아래: 본문 스크롤 (브라우저 기본 스크롤, touch-action: pan-y)
   * 가로 이동이 충분하고 세로보다 뚜렷할 때만 끌기 시작 (세로로 읽다가 실수로 버리거나 보관되지 않게)
   *  · 왼쪽(아래)로: 점점 구겨지고, 기준 거리 넘겨 놓으면 바닥으로 버려짐
   *  · 오른쪽(아래)로: 작아지며 보관함이 반응하고, 기준 거리 넘겨 놓으면 보관
   *  · 기준 거리 전에 놓으면 펼쳐진 상태로 돌아옴
   * 보관함에서 꺼낸 글은 가로로 밀어 이전·다음 글로 넘김 */
  (() => {
    let s = null, justDragged = false;

    // 이미지·링크의 브라우저 기본 드래그 막기
    cardWrap.addEventListener("dragstart", (e) => e.preventDefault());
    // 끌고 난 직후의 클릭은 무시 (버튼·링크·배경 베일 어디서 놓았든)
    document.addEventListener("click", (e) => {
      if (justDragged) { e.preventDefault(); e.stopPropagation(); justDragged = false; }
    }, true);
    // 끌기로 정해진 터치는 끝날 때까지 스크롤·길게 누르기 메뉴 막기
    // 터치는 브라우저가 스크롤을 시작하기 전에(첫 몇 px) 끌기로 가져와야 함
    const CLAIM = 6;
    const claimOf = (dx, dy) => {
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (ax < CLAIM && ay < CLAIM) return null;
      return ax > ay * 0.55; // 대각선(좌하단·우하단)도 끌기로
    };
    cardWrap.addEventListener("touchmove", (e) => {
      const t = e.touches[0];
      if (s && !s.decided && s.claim == null && t) s.claim = claimOf(t.clientX - s.x0, t.clientY - s.y0);
      if (s?.decided || s?.claim) e.preventDefault();
    }, { passive: false });
    cardWrap.addEventListener("contextmenu", (e) => { if (s?.decided) e.preventDefault(); });

    // 잡은 지점이 손가락 아래 그대로 있게 크기를 줄임
    const place = (dx, dy, k, rot, ax = 0) => {
      const o = { tx: s.gx * (1 - k) + dx, ty: s.gy * (1 - k) + dy, k, rot, ax };
      cardWrap.style.transform = tfStr(o);
      return o;
    };

    function dragMove(dx, dy) {
      const prog = (Math.abs(dx) + 0.45 * Math.max(0, dy)) / dragDist();
      const ty = dy < 0 ? dy * 0.4 : dy;
      if (dx < 0) {
        let p = Math.min(1, prog);
        s.blocked = floorFull() && !(mode === "trash");
        if (s.blocked) {
          // 바닥이 가득: 조금만 구겨지다 버티고, 빗자루가 청소를 부름
          p = 0.22 * (1 - Math.exp(-prog * 2.4));
          if (prog > 0.7 && !s.called) { s.called = true; callBroom(); }
        }
        if (s.q) archiveCatch(0);
        ensureCrumple(s.seed);
        const damp = s.blocked ? 0.45 : 1; // 가득 찼으면 손가락을 덜 따라오며 버팀
        s.last = place(dx * damp, ty * damp, 1 - (1 - K_BALL_DRAG) * easeOut(p), -p * 16 + dx * damp * 0.008, 0);
        setCrumple(p);
        s.p = p; s.q = 0;
      } else {
        const q = Math.min(1, prog);
        if (s.p) setCrumple(0);
        s.last = place(dx, ty, 1 - 0.7 * Math.pow(q, 0.9), clamp(-dx * 0.012, -6, 6), -40 * q);
        archiveCatch(q >= 1 ? 1 : q * 0.8, CAT[current.cat].color, q >= 1);
        s.q = q; s.p = 0;
      }
    }

    cardWrap.addEventListener("pointerdown", (e) => {
      if (busy || !current || e.button > 0 || s) return;
      justDragged = false;
      const r = cardWrap.getBoundingClientRect();
      s = {
        id: e.pointerId, x0: e.clientX, y0: e.clientY, decided: null, hist: [], p: 0, q: 0,
        gx: e.clientX - (r.left + r.width / 2), gy: e.clientY - (r.top + r.height / 2), // 잡은 지점 (카드 중심 기준)
      };
    });

    cardWrap.addEventListener("pointermove", (e) => {
      if (!s || e.pointerId !== s.id) return;
      let dx = e.clientX - s.x0;
      const dy = e.clientY - s.y0;
      if (!s.decided) {
        if (s.claim == null) s.claim = claimOf(dx, dy);
        if (s.claim == null) return;
        // 세로가 앞서면 스크롤에 맡기고 이 터치는 끝까지 무시
        if (!s.claim) { s = null; return; }
        s.decided = mode === "reread" ? (reList.length > 1 ? "swipe" : null) : "drag";
        if (!s.decided) { s = null; return; }
        s.x0 += Math.sign(dx) * Math.min(Math.abs(dx), CLAIM); // 문턱만큼 튀지 않게
        dx = e.clientX - s.x0;
        try { cardWrap.setPointerCapture(e.pointerId); } catch {}
        cardWrap.style.transition = "none";
        if (s.decided === "drag") s.seed = (mode === "trash" && tossedOf(unfolded)?.seed) || newSeed();
      }
      const now = performance.now();
      s.hist.push({ x: e.clientX, y: e.clientY, t: now });
      while (s.hist.length > 2 && now - s.hist[0].t > 90) s.hist.shift();

      if (s.decided === "swipe") {
        // 끝 카드면 고무줄처럼 덜 따라옴
        const x = reAt(reIdx - Math.sign(dx)) ? dx : dx * 0.3;
        cardWrap.style.transform = `translateX(${x.toFixed(1)}px) rotate(${(x * 0.01).toFixed(2)}deg)`;
        s.sx = dx;
        return;
      }
      dragMove(dx, dy);
    });

    const up = (cancel) => {
      if (!s) return;
      const st = s;
      s = null;
      if (!st.decided) return;
      justDragged = true;
      setTimeout(() => (justDragged = false), 60);
      const a = st.hist[0], b = st.hist[st.hist.length - 1];
      const recent = b && performance.now() - b.t < 120; // 멈췄다 놓은 건 던지기 아님
      const vx = a && b && recent ? (b.x - a.x) / Math.max(16, b.t - a.t) : 0;

      if (st.decided === "swipe") {
        const sx = st.sx || 0;
        const dir = -Math.sign(Math.abs(vx) > 0.4 ? vx : sx);
        const go = !cancel && dir && (Math.abs(sx) > cardSize().w * 0.18 || Math.abs(vx) > 0.4) && reAt(reIdx + dir);
        if (go) {
          cardWrap.style.transition = "none";
          cardWrap.style.transform = "";
          goPeek(dir);
        } else springBack();
        return;
      }
      const last = { ...st.last, p: st.p };
      if (!cancel && st.p > 0 && !st.blocked && (st.p >= 1 || (vx < -0.5 && st.p > 0.3))) {
        learnHint("toss");
        tossCurrent(last);
      } else if (!cancel && st.q > 0 && (st.q >= 1 || (vx > 0.5 && st.q > 0.3))) {
        learnHint("keep");
        finishReading(last);
      } else {
        settleCard(last);
        if (st.blocked && !cancel && !st.called) callBroom();
      }
    };
    cardWrap.addEventListener("pointerup", () => up(false));
    cardWrap.addEventListener("pointercancel", () => up(true));
  })();

  card.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "done") finishReading(null, mode === "new");
    else if (act === "toss") tossCurrent();
    else if (act === "close") putBack(); // ✕: 언제나 이전 상태로 (배경 누르기·Esc와 같음)
  });
  $("#readerVeil").addEventListener("click", putBack);

  // 끝(버튼 영역)까지 스크롤하면 읽음. 버리거나 보관만 한 글은 읽음이 아님
  card.addEventListener("scroll", () => {
    if (!current || busy) return;
    const sc = cardScroll(), fin = sc?.querySelector(".finish");
    if (fin && fin.getBoundingClientRect().top < sc.getBoundingClientRect().bottom - 40) markRead(current.id, currentDay);
  }, { capture: true, passive: true });

  /* ───────── 상태 · 보관함 ───────── */
  function renderStatus() {
    const total = articles.length;
    const read = readIds().length;
    // 상단 숫자는 스크롤 읽음이 아니라 두루마리에서 정리한 장 수 (보관·버림·치움)
    const off = offRoll();
    const done = articles.filter((a) => off.has(a.id)).length;
    // 아직 달려 있는 휴지가 있으면 날짜 밑에 카운트다운, 다 뜯으면 휴지 몸통에서만 보여줌
    const hanging = pages.length > 0 || !!current || !!store.pending;
    $("#foot").innerHTML = `${formatDot(today)}<em>${done}/${total} 읽음</em>` +
      (hanging ? `<b class="foot-cd" id="topCountdown"></b>` : "");
    tickCountdown();
    const note = rig.querySelector(".r-note");
    if (!note) return;
    if (!hanging) {
      note.innerHTML = read >= total
        ? `오늘의 이슈 ${total}장 완독<b id="countdown"></b>오전 9시에 새 tissue가 걸려요`
        : `오늘의 tissue를 다 뜯었어요<b id="countdown"></b>오전 9시에 새 tissue가 걸려요`;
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
      box.innerHTML = `<p class="drawer-empty">아직 보관한 티슈가 없어요<br />한 칸씩 뜯어 읽고 오른쪽 아래로 끌어 보관해 보세요</p>`;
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
      html += `<button class="drawer-item" data-id="${a.id}" data-date="${x.date}" style="--c:${c.color}">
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
    if (busy || current || sweeping) return;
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
    if (busy || sweeping) return;
    if (current) closeReaderInstant();
    closeDrawer();
    hideToast();
    store = fresh();
    save();
    unfolded = null;
    lastSweep = null;
    renderFloor();
    rollIn();
    renderHeld();
    renderArchive();
  });
  $("#archiveBtn").addEventListener("click", openDrawer);
  $("#drawerClose").addEventListener("click", closeDrawer);
  drawerVeil.addEventListener("click", closeDrawer);
  $("#drawerList").addEventListener("click", (e) => {
    const item = e.target.closest(".drawer-item");
    if (!item || busy) return;
    const from = $("#archiveStack").getBoundingClientRect();
    closeDrawer();
    busy = true;
    // 서랍 순서 그대로 옆으로 넘겨 볼 수 있게
    const items = [...$("#drawerList").querySelectorAll(".drawer-item")];
    reList = items.map((el) => ({ id: el.dataset.id, date: el.dataset.date }));
    reIdx = items.indexOf(item);
    currentDay = item.dataset.date;
    openReader(BY_ID[item.dataset.id], "reread", from);
    buildPeeks(0, true);
  });

  document.addEventListener("keydown", (e) => {
    if (e.target.closest?.("input, textarea")) return;
    if (e.key === "Escape") {
      if (drawer.classList.contains("on")) closeDrawer();
      else if (current) putBack();
    } else if (current && mode === "reread" && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      goPeek(e.key === "ArrowRight" ? 1 : -1);
    } else if (current && (e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault();
      tossCurrent();
    } else if (current && e.key === "Enter" && !e.target.closest("button")) {
      e.preventDefault();
      finishReading(null, mode === "new");
    } else if ((e.key === "ArrowDown" || e.key === " " || e.key === "Enter") && !current && !busy && e.target === document.body) {
      e.preventDefault();
      // 뜯어 둔 휴지가 있으면 그것부터 다시 열고, 없으면 맨 앞 장을 뜯음
      if (store.pending && heldEl) openHeld();
      else tear(0);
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

  /* ───────── 가만히 두면: 휴지가 아래로 두 번 살짝 늘어나며 "뜯어 보라"고 부름 ───────── */
  (() => {
    const IDLE_MS = 6000, AGAIN_MS = 9000, DROP = 7;
    // 쭉-쭉: 두 번 늘어나는 걸 한 호흡으로. 사이에 다 돌아오지 않고 이어서 한 번 더 당김
    const pulls = (t) => 0.75 * (0.5 - 0.5 * Math.cos(4 * Math.PI * t)) + 0.25 * Math.sin(Math.PI * t);
    let t = 0, run = 0;
    const nudge = async () => {
      // 뜯어 둔 휴지가 있으면 두루마리 대신 그 휴지가 들썩이며 정리를 부름
      if (store.pending && heldEl && !busy && !current && !sweeping && !drawer.classList.contains("on")) {
        nagHeld(true);
        return schedule(AGAIN_MS);
      }
      // 바닥이 가득 차 빗자루질이 먼저일 땐 휴지는 가만히
      if (busy || current || sweeping || floorFull() || !G || !pages.length || drawer.classList.contains("on") || wheelTarget != null) return schedule(AGAIN_MS);
      const id = ++run, base = restH, to = Math.min(base + DROP, pages.length * G.P);
      await animateH(to, 900, pulls);
      if (id !== run) return;
      schedule(AGAIN_MS);
    };
    const schedule = (ms) => { clearTimeout(t); t = setTimeout(nudge, ms); };
    const poke = () => {
      if (run) { run++; } // 움직이는 중이면 중단 (손대는 쪽 제스처가 H를 이어받음)
      schedule(IDLE_MS);
    };
    for (const ev of ["pointerdown", "pointermove", "wheel", "keydown", "touchstart"]) addEventListener(ev, poke, { capture: true, passive: true });
    schedule(IDLE_MS);
  })();

  // 창 크기 바뀌면 축소 시트·바닥 휴지·빗자루 다시 배치
  let rz = 0;
  addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => {
      applyCardSize();
      layoutBroom();
      if (!busy && !current) { buildRoll(); renderArchive(); }
      else renderHeld();
      if (!sweeping && ![...balls.values()].some((b) => b.air)) renderFloor();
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
  layoutBroom();
  document.fonts?.ready.then(layoutBroom);
  renderFloor();
})();
