/* HoudiniReference — 静的サイト。data/items.json を読む。データ中の文字列は必ず textContent で入れる(innerHTML は使わない)。 */
(function () {
  "use strict";

  var TABS = ["news", "tips", "reference", "nodes", "updates"];
  var X_NOTE = "X の投稿は削除・変更されることがあります。元の投稿で確認してください。";
  var KIND_LABEL = { rss: "Web", youtube: "YouTube", github: "GitHub", x: "X" };
  var LANG_LABEL = { ja: "JA", en: "EN" };
  /* 関連サイト(フッター)。URL はここ 1 か所だけ。自サイトの url はデプロイ後に埋める(空なら名前だけ出す)。
     自サイトは self: true または url の origin が現在地と一致する時に「いま見ているサイト」として出し、リンクにしない。 */
  var RELATED_SITES = [
    { name: "Houdini リファレンス", desc: "Tips・ニュース・リファレンスを自動で集めて見る", url: "https://houdini-reference.vercel.app", self: true },
    { name: "アルゴリズム図鑑", desc: "動きを 1 コマずつ再生して学ぶ", url: "https://the-algorithm-illustrated.vercel.app" },
    { name: "基礎学習図鑑", desc: "言語・IT・DCC の土台を手順の図で", url: "https://foundations-encyclopedia.vercel.app" },
    { name: "色彩図鑑", desc: "色と図形の図鑑・色彩検定の対策", url: "https://color-encyclopedia.vercel.app" },
    { name: "シェーダー・3Dモーション図鑑", desc: "シェーダーと 3D の動きを、動くデモと 4 つの作り方で引く", url: "https://shader-motion-encyclopedia.pages.dev" }
  ];
  var FAV_KEY = "hr.fav", THEME_KEY = "hr.theme", VIEW_KEY = "hr.view", SEEN_KEY = "hr.seen", BASE_KEY = "hr.seenbase";
  var YT_ID = /^yt:([A-Za-z0-9_-]{11})$/;   /* 動画 ID はこの形のものだけ(サムネ・埋め込みの URL に入れてよい) */

  var state = { items: [], sources: [], refs: null, generated: null, loaded: false, failed: false, nodes: [], nodesFailed: false, nodesMounted: false, node: { id: "", ctx: "", cat: "", ver: "" },
                tab: "news", q: "", kind: "", lang: "", source: "", period: 0, favOnly: false, favs: {},
                sort: "", page: 1, view: "grid", base: "" };
  var PAGE_SIZE = 48;   /* 一覧 1 ページの件数 */
  var preview = { list: [], idx: -1, opener: null };
  var $ = function (id) { return document.getElementById(id); };

  /* ---- localStorage(読み書きは try/catch。無くても動く) ---- */
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function loadFavs() {
    var raw = lsGet(FAV_KEY), obj = {};
    try { obj = raw ? JSON.parse(raw) : {}; } catch (e) { obj = {}; }
    state.favs = (obj && typeof obj === "object" && !Array.isArray(obj)) ? obj : {};
  }
  /* ---- 新着(前回開いたときより後に増えた項目) ----
     基準の時刻は、このタブを開いている間は変えない(再読み込みで NEW が消えないように)。初めて開いたときは基準が無く、NEW は出さない。 */
  function initBase() {
    var base = null;
    try { base = window.sessionStorage.getItem(BASE_KEY); } catch (e) { base = null; }
    if (base === null) {
      base = lsGet(SEEN_KEY) || "";
      try { window.sessionStorage.setItem(BASE_KEY, base); } catch (e) { /* 保存できなくても動く */ }
    }
    state.base = base;
    lsSet(SEEN_KEY, new Date().toISOString());
  }
  function isNew(i) { return !!state.base && typeof i.first_seen === "string" && i.first_seen > state.base; }
  function saveFavs() { lsSet(FAV_KEY, JSON.stringify(state.favs)); }

  /* ---- テーマ ---- */
  function currentTheme() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    $("theme").textContent = t === "dark" ? "ライトにする" : "ダークにする";
  }

  /* ---- ユーティリティ ---- */
  function safeHref(u) {
    try { var p = new URL(u, location.href); return (p.protocol === "https:" || p.protocol === "http:") ? p.href : null; }
    catch (e) { return null; }
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "";
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function fmtDateTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "不明";
    return fmtDate(iso) + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  /* ---- URL ハッシュ: #tips?q=vellum&kind=youtube&p=2 / #nodes?ctx=SOP / #nodes/<ノード id>?q=… / #updates ----
     条件を URL に置くので、ブラウザの「戻る」・再読み込み・共有で同じ画面になる。
     履歴の 1 つごとに { y: 読んでいた位置, prev: 前の画面の名前, depth: ノードの一覧から何画面めか } を持たせる。 */
  function hashParts() {
    var m = /^#?([^/?]*)(?:\/([^?]*))?(?:\?(.*))?$/.exec(location.hash) || [];
    return { tab: m[1] || "", id: /^[a-z0-9_-]+$/.test(m[2] || "") ? m[2] : "", params: new URLSearchParams(m[3] || "") };
  }
  function query(pairs) {
    var p = new URLSearchParams();
    pairs.forEach(function (x) { if (x[1]) p.set(x[0], String(x[1])); });
    var s = p.toString();
    return s ? "?" + s : "";
  }
  function currentHash() {
    if (state.tab === "updates") return "#updates";
    if (state.tab === "nodes") {
      var n = state.node;
      return "#nodes" + (n.id ? "/" + n.id : "") + query([["q", state.q.trim()], ["ctx", n.ctx], ["cat", n.cat], ["ver", n.ver]]);
    }
    return "#" + state.tab + query([["q", state.q.trim()], ["kind", state.kind], ["lang", state.lang], ["source", state.source], ["period", state.period],
      ["fav", state.favOnly ? 1 : ""], ["sort", state.sort], ["p", state.page > 1 ? state.page : ""]]);
  }
  function screenTitle() {
    if (state.tab === "nodes" && state.node.id) {
      var n = state.nodes.filter(function (x) { return x.id === state.node.id; })[0];
      if (n) return n.name;
    }
    var name = { news: "ニュース", tips: "Tips", reference: "リファレンス", nodes: "ノード", updates: "更新情報" }[state.tab];
    var where = state.tab === "nodes" ? [state.node.ctx, state.node.cat].filter(Boolean).join(" ・ ") : "";
    return name + (where ? "(" + where + ")" : "") + (state.q.trim() && state.tab !== "updates" ? "「" + state.q.trim() + "」" : "") + "の一覧";
  }
  function entry() { return history.state && typeof history.state === "object" ? history.state : {}; }
  function setEntry(patch) {
    try { history.replaceState(Object.assign({}, entry(), patch), "", location.hash || "#" + state.tab); } catch (e) { /* 無視 */ }
  }
  /* 今の条件を URL へ写す。push = 履歴に残す(「戻る」で前の条件へ戻れる)。replace = 残さない(文字を打っている途中など) */
  function writeUrl(mode, extra) {
    var want = currentHash();
    if (location.hash === want) { shownTitle = screenTitle(); return; }
    try {
      if (mode === "push") {
        setEntry({ y: window.scrollY });
        history.pushState(Object.assign({ y: 0, prev: shownTitle, depth: 0 }, extra), "", want);
      } else { history.replaceState(entry(), "", want); }
    } catch (e) { /* 無視 */ }
    shownTitle = screenTitle();
  }
  var shownTitle = "";
  function readUrl() {
    var h = hashParts(), p = h.params, of = function (k, ok) { var v = p.get(k) || ""; return ok.indexOf(v) >= 0 ? v : ""; };
    state.tab = TABS.indexOf(h.tab) >= 0 ? h.tab : "news";
    state.q = p.get("q") || "";
    state.kind = of("kind", Object.keys(KIND_LABEL)); state.lang = of("lang", Object.keys(LANG_LABEL));
    state.source = p.get("source") || ""; state.period = parseInt(of("period", ["7", "30", "90"]), 10) || 0;
    state.favOnly = p.get("fav") === "1"; state.sort = of("sort", ["new", "popular"]);
    state.page = Math.max(1, parseInt(p.get("p"), 10) || 1);
    state.node = { id: state.tab === "nodes" ? h.id : "", ctx: p.get("ctx") || "", cat: p.get("cat") || "", ver: of("ver", ["ok", "unv"]) };
    $("q").value = state.q; $("period").value = String(state.period);
    if (state.loaded) dropUnknownNode();
  }
  function dropUnknownNode() {
    if (state.node.id && !state.nodes.some(function (n) { return n.id === state.node.id; })) state.node.id = "";
  }

  /* ---- データ読み込み ---- */
  function fetchJson(path) {
    return fetch(path, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }
  function load() {
    var items = fetchJson("data/items.json").then(function (d) {
      if (!d || !Array.isArray(d.items)) throw new Error("bad shape");
      state.items = d.items.filter(function (i) { return i && typeof i.id === "string" && typeof i.title === "string" && TABS.indexOf(i.tab) >= 0; });
      state.sources = Array.isArray(d.sources) ? d.sources : [];
      state.generated = d.generated_at || null;
    });
    var nodes = fetchJson("data/nodes.json").then(function (d) {
      if (!d || !Array.isArray(d.nodes)) throw new Error("bad shape");
      state.nodes = d.nodes;
    }).catch(function () { state.nodesFailed = true; });
    var refs = fetchJson("data/reference.json").then(function (d) { state.refs = d; }).catch(function () { state.refs = null; });
    return Promise.all([items.catch(function () { state.failed = true; }), refs, nodes]).then(function () { state.loaded = true; });
  }

  /* ---- 絞り込み ---- */
  var docs = {};   /* 検索用にそろえた文字。項目ごとに 1 回だけ作る */
  function docOf(i) {
    return docs[i.id] || (docs[i.id] = window.HRSearch.prepare([[i.title, 50], [(i.tags || []).join(" "), 30], [(i.source || "") + " " + (i.handle || ""), 20], [i.excerpt || "", 10]]));
  }
  /* そのタブで検索語に当たる件数(タブの見出しに出す) */
  function hitCount(tab) {
    var ts = window.HRSearch.terms(state.q);
    if (tab === "nodes") return window.HRNodes ? window.HRNodes.hits(state.nodes, state.q) : 0;
    return state.items.filter(function (i) { return i.tab === tab && window.HRSearch.score(docOf(i), ts) > 0; }).length;
  }
  function allForTab() {
    var byId = {}, list = [];
    state.items.forEach(function (i) { byId[i.id] = true; if (i.tab === state.tab) list.push(i); });
    if (state.favOnly) {   // データから消えた項目も、保存したスナップショットで残す
      Object.keys(state.favs).forEach(function (id) {
        var s = state.favs[id];
        if (!byId[id] && s && s.tab === state.tab && typeof s.title === "string") list.push(s);
      });
    }
    return list;
  }
  /* YouTube の動画 ID(`yt:<id>` の形で、ID が 11 文字の安全な文字だけのとき)。それ以外は null */
  function videoId(i) {
    var m = i && typeof i.id === "string" ? YT_ID.exec(i.id) : null;
    return m ? m[1] : null;
  }
  /* サムネ URL は保存せず、動画 ID から組み立てる(YouTube 以外は null → プレースホルダー) */
  function thumbUrl(i) {
    var id = i && i.kind === "youtube" ? videoId(i) : null;
    return id ? "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg" : null;
  }
  function embedUrl(i) {
    var id = i && i.kind === "youtube" ? videoId(i) : null;
    return id ? "https://www.youtube-nocookie.com/embed/" + id : null;
  }
  function viewsOf(i) { return typeof i.views === "number" && isFinite(i.views) && i.views >= 0 ? i.views : null; }
  function fmtViews(n) {
    var r, man = n / 1e4;
    if (man >= 9999.5) { r = (n / 1e8).toFixed(1).replace(/\.0$/, "") + "億"; }
    else if (n >= 1e4) { r = man.toFixed(man >= 100 ? 0 : 1).replace(/\.0$/, "") + "万"; }
    else { r = String(n); }
    return r + " 回視聴";
  }
  /* 並べ替え。選んでいなければ、検索しているときは近い順、それ以外は新しい順 */
  function sortOf() { return state.sort || (state.q.trim() ? "near" : "new"); }
  function sortRows(rows, ts) {
    var byDate = function (a, b) { return String(b.published).localeCompare(String(a.published)); };
    if (sortOf() === "near") {
      var near = {};
      rows.forEach(function (i) { near[i.id] = window.HRSearch.score(docOf(i), ts); });
      return rows.sort(function (a, b) { return near[b.id] - near[a.id] || byDate(a, b); });
    }
    if (sortOf() !== "popular") return rows.sort(byDate);
    return rows.sort(function (a, b) {   // 再生数の多い順。再生数の無い項目は後ろ(その中は新しい順)
      var va = viewsOf(a), vb = viewsOf(b);
      if (va === null && vb === null) return byDate(a, b);
      if (va === null) return 1;
      if (vb === null) return -1;
      return vb - va || byDate(a, b);
    });
  }
  function filtered() {
    var ts = window.HRSearch.terms(state.q);
    var minTime = state.period ? Date.now() - state.period * 86400000 : 0;
    return sortRows(allForTab().filter(function (i) {
      if (state.favOnly && !state.favs[i.id]) return false;
      if (state.kind && i.kind !== state.kind) return false;
      if (state.lang && i.lang !== state.lang) return false;
      if (state.source && i.source !== state.source) return false;
      if (minTime && new Date(i.published).getTime() < minTime) return false;
      return !ts.length || window.HRSearch.score(docOf(i), ts) > 0;
    }), ts);
  }

  /* ---- 描画 ---- */
  /* サムネ枠。16:9 の固定枠(読み込み前・失敗・YouTube 以外でも高さが変わらない)。
     下にプレースホルダー(出典の頭文字)を常に置き、画像が読めたときだけ上に重ねる。画像は保存せず参照表示のみ。 */
  function thumb(i, onOpen) {
    var wrap = el(onOpen ? "button" : "div", "thumb" + (onOpen ? " thumb-btn" : ""));
    if (onOpen) {
      wrap.type = "button";
      wrap.setAttribute("aria-label", "プレビューで再生: " + i.title);
      wrap.addEventListener("click", function () { openPreview(i, wrap); });
    } else { wrap.setAttribute("aria-hidden", "true"); }
    var ph = el("span", "ph", (String(i.source || "?").trim().charAt(0) || "?").toUpperCase());
    ph.setAttribute("aria-hidden", "true");
    wrap.appendChild(ph);
    var url = thumbUrl(i);
    if (url) {
      var img = el("img");
      img.alt = ""; img.loading = "lazy"; img.decoding = "async"; img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () { if (img.parentNode) img.parentNode.removeChild(img); });
      img.src = url;
      wrap.appendChild(img);
      wrap.appendChild(el("span", "play", "▶"));
    }
    return wrap;
  }

  function card(i) {
    var li = el("li", "card" + (i.kind === "youtube" ? "" : " nothumb"));   /* 動画でない項目は、リスト表示でサムネ枠を畳む(題名で走査できるように) */
    var canPreview = !!embedUrl(i);
    li.appendChild(thumb(i, canPreview ? true : null));
    var body = el("div", "card-body");
    var meta = el("div", "meta");
    meta.appendChild(el("span", "badge " + (KIND_LABEL[i.kind] ? i.kind : "rss"), KIND_LABEL[i.kind] || "Web"));
    meta.appendChild(el("span", "src", i.source || ""));
    if (LANG_LABEL[i.lang]) { var lg = el("span", "lang mono", LANG_LABEL[i.lang]); lg.setAttribute("lang", i.lang); lg.title = i.lang === "ja" ? "日本語" : "English"; meta.appendChild(lg); }
    if (i.kind === "x" && i.handle) meta.appendChild(el("span", "mono", "@" + i.handle));
    var d = fmtDate(i.published);
    if (d) { var t = el("time", "mono", d); t.setAttribute("datetime", i.published); meta.appendChild(t); }
    var v = viewsOf(i);
    if (v !== null) { var vs = el("span", "views mono", fmtViews(v)); vs.title = v.toLocaleString("en-US") + " 回視聴"; meta.appendChild(vs); }
    if (isNew(i)) { var nw = el("span", "new-badge", "NEW"); nw.title = "前回開いたときより後に増えた項目"; meta.appendChild(nw); }
    body.appendChild(meta);

    var href = safeHref(i.url);
    var h = el("h3");
    if (href) {
      var a = window.HRSearch.fill(el("a"), i.title, state.q);
      a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
      h.appendChild(a);
    } else { h.textContent = i.title; }
    if (i.kind !== "x") body.appendChild(h);   // X は本文(抜粋)が題名の代わり

    if (i.excerpt) body.appendChild(window.HRSearch.fill(el("p", "ex"), i.excerpt, state.q));
    if (i.kind === "x") {
      if (href) { var p = el("p", "ex"), a2 = el("a", null, "元の投稿を開く"); a2.href = href; a2.target = "_blank"; a2.rel = "noopener noreferrer"; p.appendChild(a2); body.appendChild(p); }
      body.appendChild(el("p", "xnote", X_NOTE));
    }

    var row = el("div", "foot-row");
    var tags = el("div", "tags");
    (i.tags || []).forEach(function (tg) { tags.appendChild(el("span", "tag", String(tg))); });
    row.appendChild(tags);
    var acts = el("div", "acts");
    if (canPreview) {
      var pv = el("button", "btn pv-btn", "▶ プレビュー");
      pv.type = "button";
      pv.setAttribute("aria-label", "プレビューで再生: " + i.title);
      pv.addEventListener("click", function () { openPreview(i, pv); });
      acts.appendChild(pv);
    }
    var fav = el("button", "fav", state.favs[i.id] ? "★" : "☆");
    fav.type = "button";
    fav.setAttribute("aria-pressed", state.favs[i.id] ? "true" : "false");
    fav.setAttribute("aria-label", "お気に入り: " + i.title);
    fav.addEventListener("click", function () { toggleFav(i); });
    acts.appendChild(fav);
    row.appendChild(acts);
    body.appendChild(row);
    li.appendChild(body);
    return li;
  }

  /* ---- プレビュー枠(<dialog>)。押したときだけ youtube-nocookie の iframe を作り、閉じたら破棄する。自動再生しない ---- */
  function destroyEmbed() { clear($("pv-stage")); }
  function showPreview() {
    var i = preview.list[preview.idx];
    if (!i) return;
    var src = embedUrl(i);
    var stage = $("pv-stage");
    destroyEmbed();
    if (!src) return;
    var f = el("iframe");
    f.src = src;   /* autoplay などのパラメータは付けない */
    f.title = i.title;
    f.setAttribute("allow", "picture-in-picture; fullscreen");
    f.setAttribute("allowfullscreen", "");
    f.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox");
    stage.appendChild(f);

    $("pv-title").textContent = i.title;
    var meta = $("pv-meta");
    clear(meta);
    meta.appendChild(el("span", "badge youtube", "YouTube"));
    meta.appendChild(el("span", "src", i.source || ""));
    var d = fmtDate(i.published);
    if (d) meta.appendChild(el("time", "mono", d));
    var v = viewsOf(i);
    if (v !== null) meta.appendChild(el("span", "views mono", fmtViews(v)));
    var href = safeHref(i.url), open = $("pv-open");
    if (href) { open.href = href; open.hidden = false; } else { open.removeAttribute("href"); open.hidden = true; }
    updatePreviewFav();
    $("pv-prev").disabled = preview.idx <= 0;
    $("pv-next").disabled = preview.idx >= preview.list.length - 1;
    $("pv-pos").textContent = (preview.idx + 1) + " / " + preview.list.length;
  }
  function updatePreviewFav() {
    var i = preview.list[preview.idx], on = !!(i && state.favs[i.id]), b = $("pv-fav");
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = (on ? "★" : "☆") + " お気に入り";
  }
  function openPreview(item, opener) {
    var dlg = $("preview");
    if (typeof dlg.showModal !== "function") {   /* dialog 非対応: 元の動画ページを開くだけ */
      var h = safeHref(item.url); if (h) window.open(h, "_blank", "noopener,noreferrer");
      return;
    }
    preview.list = filtered().filter(function (r) { return !!embedUrl(r); });
    preview.idx = preview.list.map(function (r) { return r.id; }).indexOf(item.id);
    if (preview.idx < 0) { preview.list = [item]; preview.idx = 0; }
    preview.opener = opener || null;
    showPreview();
    if (!dlg.open) dlg.showModal();
  }
  function stepPreview(d) {
    var n = preview.idx + d;
    if (n < 0 || n >= preview.list.length) return;
    preview.idx = n;
    showPreview();
  }
  function bindPreview() {
    var dlg = $("preview");
    function closePreview() { destroyEmbed(); dlg.close(); }
    $("pv-close").addEventListener("click", closePreview);
    $("pv-prev").addEventListener("click", function () { stepPreview(-1); });
    $("pv-next").addEventListener("click", function () { stepPreview(1); });
    $("pv-fav").addEventListener("click", function () {
      var i = preview.list[preview.idx]; if (i) { toggleFav(i); updatePreviewFav(); }
    });
    dlg.addEventListener("click", function (e) { if (e.target === dlg) closePreview(); });   /* 枠の外(バックドロップ)で閉じる */
    dlg.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft" && !e.altKey && e.target.tagName !== "IFRAME") { stepPreview(-1); }
      else if (e.key === "ArrowRight" && !e.altKey && e.target.tagName !== "IFRAME") { stepPreview(1); }
    });
    dlg.addEventListener("cancel", destroyEmbed);   /* Esc: 閉じる直前に iframe を破棄 */
    dlg.addEventListener("close", function () {   /* Esc・閉じるボタン・バックドロップのどれでも: iframe を破棄 */
      destroyEmbed();
      var o = preview.opener; preview.opener = null;
      if (o && document.body.contains(o)) o.focus(); else { var l = $("list"); if (l) l.focus(); }
    });
  }

  function toggleFav(i) {
    if (state.favs[i.id]) { delete state.favs[i.id]; }
    else { state.favs[i.id] = { id: i.id, tab: i.tab, kind: i.kind, source: i.source, handle: i.handle || "", title: i.title, url: i.url, published: i.published, excerpt: i.excerpt || "", tags: i.tags || [], lang: i.lang || "" }; }
    saveFavs();
    render(false);
  }

  function renderRefs() {
    var box = $("refs");
    clear(box);
    var show = state.tab === "reference" && state.refs && Array.isArray(state.refs.groups);
    box.hidden = !show;
    if (!show) return;
    var ts = window.HRSearch.terms(state.q);
    var any = false;
    state.refs.groups.forEach(function (g) {
      var links = (g.links || []).filter(function (l) {
        var doc = window.HRSearch.prepare([[l.title || "", 50], [(l.note || "") + " " + (g.title || ""), 10]]);
        return !state.kind && !state.lang && !state.source && !state.favOnly && (!ts.length || window.HRSearch.score(doc, ts) > 0);
      });
      if (!links.length) return;
      any = true;
      var sec = el("div");
      sec.appendChild(el("h2", null, g.title || ""));
      var ul = el("ul");
      links.forEach(function (l) {
        var href = safeHref(l.url);
        if (!href) return;
        var li = el("li"), a = el("a");
        a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.appendChild(el("span", "t", l.title || href));
        a.appendChild(el("span", "n", l.note || ""));
        li.appendChild(a); ul.appendChild(li);
      });
      sec.appendChild(ul); box.appendChild(sec);
    });
    if (!any) box.hidden = true;
  }

  function emptyState(kind) {
    var box = $("empty");
    clear(box);
    box.hidden = !kind;
    if (!kind) return;
    var strong = el("strong");
    if (kind === "failed") {
      strong.textContent = "データを読み込めませんでした";
      box.appendChild(strong);
      box.appendChild(el("span", null, "data/items.json が見つからない、または壊れています。収集を実行してください: "));
      box.appendChild(el("code", null, "python -m collector"));
    } else if (kind === "nodata") {
      strong.textContent = "まだデータがありません";
      box.appendChild(strong);
      box.appendChild(el("span", null, "収集を実行すると、ここに並びます: "));
      box.appendChild(el("code", null, "python -m collector"));
    } else {
      strong.textContent = state.favOnly ? "お気に入りはまだありません" : "条件に合う項目がありません";
      box.appendChild(strong);
      box.appendChild(el("span", null, state.favOnly ? "各項目の ☆ で追加できます。" : "検索語や絞り込みを変えてみてください。"));
      var near = state.favOnly ? [] : window.HRSearch.closest(allForTab(), function (i) { return i.title; }, state.q, 4);
      if (near.length) {
        var ul = el("ul", "near");
        ul.setAttribute("aria-label", "もしかして");
        near.forEach(function (i) {
          var href = safeHref(i.url); if (!href) return;
          var a = el("a", null, i.title); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
          ul.appendChild(el("li")).appendChild(a);
        });
        box.appendChild(el("span", "near-h", "もしかして"));
        box.appendChild(ul);
      }
      var b = el("button", "btn", "絞り込みを解除");
      b.type = "button";
      b.addEventListener("click", resetFilters);
      box.appendChild(el("div")).appendChild(b);
    }
  }

  /* 更新情報タブ: updates.js の履歴を新しい順に並べる(自分で書いた静的データなので fetch はしない) */
  function siteUpdates() { return Array.isArray(window.HR_UPDATES) ? window.HR_UPDATES : []; }
  function renderUpdates() {
    var panel = $("updates-panel"), list = siteUpdates();
    clear(panel);
    var ul = el("ul", "updates-list");
    list.forEach(function (u) {
      if (!u || typeof u.title !== "string") return;
      var li = el("li", "update-card");
      var t = el("time", "update-date", u.date || ""); t.setAttribute("datetime", u.date || "");
      li.appendChild(t);
      li.appendChild(el("h3", "update-title", u.title));
      li.appendChild(el("p", "update-desc", u.description || ""));
      ul.appendChild(li);
    });
    if (!ul.firstChild) panel.appendChild(el("div", "empty")).appendChild(el("strong", null, "まだ更新履歴がありません"));
    else panel.appendChild(ul);
  }

  function renderNodes() {
    var panel = $("nodes-panel");
    if (!state.loaded) return;
    if (state.nodesFailed || !window.HRNodes) {
      clear(panel);
      panel.appendChild(el("div", "empty")).appendChild(el("strong", null, "ノードのデータを読み込めませんでした"));
      state.nodesMounted = false;
      return;
    }
    if (state.nodesMounted) { window.HRNodes.select(nodeRoute()); return; }
    state.nodesMounted = true;
    window.HRNodes.mount(panel, state.nodes, {
      route: nodeRoute(),
      prev: function () { return entry().prev || ""; },
      /* 前の画面へ・ノードの一覧へ(来た一覧が履歴にあれば、条件も位置もそのままの一覧へ戻る) */
      back: function () { history.back(); },
      toList: function () { if (entry().depth > 0) history.go(-entry().depth); else { state.node.id = ""; writeUrl("push"); render(false); } },
      /* ノードのお気に入りも同じ保存先(hr.fav)。キーは "node:<id>"、tab は "nodes"(他のタブの一覧には混ざらない) */
      fav: {
        has: function (id) { return !!state.favs["node:" + id]; },
        toggle: function (n) {
          var k = "node:" + n.id;
          if (state.favs[k]) { delete state.favs[k]; }
          else { state.favs[k] = { id: k, tab: "nodes", kind: "node", source: "", handle: "", title: n.name, url: "#nodes/" + n.id, published: "", excerpt: "", tags: [], lang: "" }; }
          saveFavs();
          return !!state.favs[k];
        }
      },
      onChange: function (r, mode) {
        var wasOpen = !!state.node.id, depth = entry().depth || 0;
        state.q = r.q; $("q").value = r.q;
        state.node = { id: r.id, ctx: r.ctx, cat: r.cat, ver: r.ver };
        writeUrl(mode, { depth: !r.id ? 0 : !wasOpen ? 1 : depth > 0 ? depth + 1 : 0 });
        renderTabs();
      }
    });
  }
  function nodeRoute() { return { id: state.node.id, q: state.q, ctx: state.node.ctx, cat: state.node.cat, ver: state.node.ver }; }

  /* タブの見出し。検索しているときは「当たった件数 / 全体」にして、ほかのタブにあることが分かるようにする */
  function renderTabs() {
    document.title = screenTitle().replace(/の一覧$/, "") + " | HoudiniReference";
    var searching = !!state.q.trim();
    TABS.forEach(function (t) {
      var b = $("tab-" + t);
      b.setAttribute("aria-selected", t === state.tab ? "true" : "false");
      b.tabIndex = t === state.tab ? 0 : -1;
      var n = t === "nodes" ? state.nodes.length : t === "updates" ? siteUpdates().length : state.items.filter(function (i) { return i.tab === t; }).length;
      var ok = t === "nodes" ? !state.nodesFailed : t === "updates" ? true : !state.failed;
      document.querySelector('[data-count="' + t + '"]').textContent = !state.loaded || !ok ? "" : searching && t !== "updates" ? hitCount(t) + " / " + n : String(n);
      var nn = t === "nodes" || t === "updates" ? 0 : state.items.filter(function (i) { return i.tab === t && isNew(i); }).length;
      var nb = b.querySelector(".newcount");
      if (!nb) { nb = el("span", "newcount"); b.appendChild(nb); }
      nb.textContent = state.loaded && ok && nn > 0 ? "+" + nn : "";
      nb.title = nn > 0 ? "前回開いたときより後に " + nn + " 件増えました" : "";
    });
  }

  /* 一覧のページ送り。1 と最後と、今の前後 1 ページ */
  function renderPager(total, pages) {
    var nav = $("pager");
    clear(nav);
    nav.hidden = pages <= 1;
    if (pages <= 1) return;
    function add(label, p, aria) {
      var b = el("button", "btn", label);
      b.type = "button"; b.disabled = p < 1 || p > pages;
      if (aria) b.setAttribute("aria-label", aria);
      if (aria && p === state.page) b.setAttribute("aria-current", "page");
      b.addEventListener("click", function () {
        state.page = p; writeUrl("push"); render(false);
        $("status").scrollIntoView({ block: "start", behavior: "instant" });
      });
      nav.appendChild(b);
    }
    add("← 前", state.page - 1);
    var last = 0;
    for (var p = 1; p <= pages; p++) {
      if (p !== 1 && p !== pages && Math.abs(p - state.page) > 1) continue;
      if (p - last > 1) nav.appendChild(el("span", null, "…"));
      add(String(p), p, p + " ページ目");
      last = p;
    }
    add("次 →", state.page + 1);
    var from = (state.page - 1) * PAGE_SIZE;
    nav.appendChild(el("span", "mono", (from + 1) + "–" + Math.min(total, from + PAGE_SIZE) + " / " + total + " 件"));
  }

  function render(intro) {
    renderTabs();
    var isNodes = state.tab === "nodes", isUpdates = state.tab === "updates", isPanel = isNodes || isUpdates;
    ["filters", "activebar", "refs", "status", "list", "pager", "empty"].forEach(function (id) { if (isPanel) $(id).hidden = true; });
    $("filters").hidden = isPanel;
    $("nodes-panel").hidden = !isNodes;
    $("updates-panel").hidden = !isUpdates;
    if (isUpdates) { renderUpdates(); return; }
    if (isNodes) { renderNodes(); return; }
    $("status").hidden = false; $("list").hidden = false;
    $("list").setAttribute("aria-labelledby", "tab-" + state.tab);

    // 出典の選択肢(現在のタブにあるもの)。種別ごとにグループ化(情報源が増えても探しやすいように)
    var sel = $("source"), cur = state.source, names = {}, kindOf = {};
    state.items.forEach(function (i) { if (i.tab === state.tab) { names[i.source] = true; kindOf[i.source] = i.kind; } });
    if (cur && !names[cur]) { cur = ""; state.source = ""; }
    clear(sel);
    var o0 = el("option", null, "すべて"); o0.value = ""; sel.appendChild(o0);
    ["rss", "youtube", "github", "x"].forEach(function (k) {
      var group = Object.keys(names).filter(function (n) { return kindOf[n] === k; }).sort();
      if (!group.length) return;
      var og = el("optgroup"); og.label = KIND_LABEL[k] || k;
      group.forEach(function (n) { var o = el("option", null, n); o.value = n; og.appendChild(o); });
      sel.appendChild(og);
    });
    sel.value = cur;

    // 種別・言語・お気に入りボタン
    Array.prototype.forEach.call($("kind").querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-kind") === state.kind ? "true" : "false");
    });
    Array.prototype.forEach.call($("lang").querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-lang") === state.lang ? "true" : "false");
    });
    Array.prototype.forEach.call($("view").querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-view") === state.view ? "true" : "false");
    });
    $("sort").querySelector('[value="near"]').hidden = !state.q.trim();
    $("sort").value = sortOf();
    var fb = $("favonly");
    fb.setAttribute("aria-pressed", state.favOnly ? "true" : "false");
    fb.textContent = (state.favOnly ? "★" : "☆") + " お気に入りのみ";

    renderRefs();
    $("refs").className = "refs" + (intro ? " intro" : "");

    var list = $("list");
    clear(list);
    list.className = "list view-" + state.view + (intro ? " intro" : "");
    if (state.failed) { emptyState("failed"); $("status").textContent = ""; $("activebar").hidden = true; $("pager").hidden = true; return; }
    if (!state.items.length) { emptyState("nodata"); $("status").textContent = ""; return; }

    var rows = filtered();
    // リファレンスタブは「リリースノートの新着」の見出しを付ける
    var frag = document.createDocumentFragment();
    var pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages);
    rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE).forEach(function (i) { frag.appendChild(card(i)); });
    list.appendChild(frag);
    list.setAttribute("data-total", String(rows.length));
    renderPager(rows.length, pages);
    var total = allForTab().length;
    $("status").textContent = rows.length + " 件" + (rows.length !== total ? "(全 " + total + " 件中)" : "") +
      (state.tab === "reference" ? " — リリースノートの新着" : "") +
      (sortOf() === "popular" ? " — 再生数の多い順(再生数のない項目は後ろ)" : "");
    emptyState(rows.length ? null : "none");
    renderActive(rows.length, total);
  }

  /* ---- 適用中の条件(件数と、外せるチップ) ---- */
  function activeChips() {
    var chips = [];
    if (state.q.trim()) chips.push({ label: "検索: " + state.q.trim(), clear: function () { state.q = ""; $("q").value = ""; } });
    if (state.kind) chips.push({ label: "種別: " + (KIND_LABEL[state.kind] || state.kind), clear: function () { state.kind = ""; } });
    if (state.lang) chips.push({ label: "言語: " + (LANG_LABEL[state.lang] || state.lang), clear: function () { state.lang = ""; } });
    if (state.source) chips.push({ label: "出典: " + state.source, clear: function () { state.source = ""; } });
    if (state.period) chips.push({ label: "期間: " + state.period + " 日", clear: function () { state.period = 0; $("period").value = "0"; } });
    if (state.favOnly) chips.push({ label: "お気に入りのみ", clear: function () { state.favOnly = false; } });
    return chips;
  }
  function renderActive(resultCount, total) {
    var bar = $("activebar"), chips = activeChips();
    clear(bar);
    if (!chips.length) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.appendChild(el("span", "ab-count", "適用中 " + chips.length + " 件 ・ 結果 " + resultCount + " / " + total + " 件"));
    chips.forEach(function (c) {
      var b = el("button", "chip", c.label + " ×");
      b.type = "button";
      b.setAttribute("aria-label", c.label + " を外す");
      b.addEventListener("click", function () { c.clear(); changed("push"); });
      bar.appendChild(b);
    });
    var all = el("button", "chip chip-all", "すべて外す");
    all.type = "button";
    all.addEventListener("click", resetFilters);
    bar.appendChild(all);
  }

  function resetFilters() {
    state.q = ""; state.kind = ""; state.lang = ""; state.source = ""; state.period = 0; state.favOnly = false; state.sort = "";
    $("q").value = ""; $("period").value = "0";
    changed("push");
  }

  function isCurrentSite(site) {
    if (site.self) return true;
    try { return !!site.url && new URL(site.url).origin === location.origin; } catch (e) { return false; }
  }
  /* フッターとヘッダーのメニューで同じ一覧を作る(RELATED_SITES の 1 か所だけが元)。withDesc: 各サイトの一言も出す */
  function relatedItems(ul, withDesc) {
    clear(ul);
    RELATED_SITES.forEach(function (site) {
      var li = el("li");
      var href = safeHref(site.url);
      if (isCurrentSite(site)) {
        var cur = el("span", "rel-item rel-current", site.name);
        cur.setAttribute("aria-current", "true");
        li.appendChild(cur);
        li.appendChild(el("span", "rel-note", "いま見ているサイト"));
      } else if (href) {
        var a = el("a", "rel-item rel-link");
        a.href = href; a.rel = "noopener";
        if (withDesc) {   /* メニュー: 名前と一言を 1 つのリンクに(行全体が押せる) */
          a.appendChild(el("span", "rel-name", site.name));
          if (site.desc) a.appendChild(el("span", "rel-note", site.desc));
        } else { a.textContent = site.name; }
        li.appendChild(a);
      } else {
        li.appendChild(el("span", "rel-item", site.name));
      }
      ul.appendChild(li);
    });
  }
  function renderRelated() {
    relatedItems($("related-list"), false);
    relatedItems($("sites-list"), true);
  }

  /* ---- ヘッダーの「関連サイト」メニュー(開示パターン)。Esc・外側のクリック・フォーカスが外れる(Tab)で閉じる。↑↓/Home/End で項目を移動 ---- */
  function bindSitesMenu() {
    var root = $("sites"), btn = $("sites-btn"), panel = $("sites-panel");
    function links() { return Array.prototype.slice.call(panel.querySelectorAll("a")); }
    function setOpen(open, focusBtn) {
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open && focusBtn) btn.focus();
    }
    function isOpen() { return !panel.hidden; }
    function focusAt(i) { var l = links(); if (l.length) l[(i + l.length) % l.length].focus(); }
    btn.addEventListener("click", function () { setOpen(!isOpen(), false); });
    root.addEventListener("keydown", function (e) {
      var l = links(), idx = l.indexOf(document.activeElement);
      if (e.key === "Escape" && isOpen()) { e.preventDefault(); setOpen(false, true); return; }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!isOpen()) setOpen(true, false);
        focusAt(idx < 0 ? 0 : idx + 1);
      } else if (e.key === "ArrowUp") {
        if (!isOpen()) return;
        e.preventDefault();
        if (idx <= 0) btn.focus(); else focusAt(idx - 1);   /* 先頭の次は、押したボタンへ戻る */
      } else if (e.key === "Home" && isOpen() && idx >= 0) { e.preventDefault(); focusAt(0); }
      else if (e.key === "End" && isOpen() && idx >= 0) { e.preventDefault(); focusAt(l.length - 1); }
    });
    document.addEventListener("pointerdown", function (e) { if (isOpen() && !root.contains(e.target)) setOpen(false, false); });
    root.addEventListener("focusout", function (e) {   /* フォーカスがメニューの外へ出たら閉じる */
      if (isOpen() && e.relatedTarget && !root.contains(e.relatedTarget)) setOpen(false, false);
    });
  }

  function renderHealth() {
    var ul = $("health-list");
    clear(ul);
    if (!state.sources.length) { ul.appendChild(el("li", null, "情報がありません")); return; }
    state.sources.forEach(function (s) {
      var li = el("li");
      var label = s.ok === true ? "取得 OK" : s.ok === false ? "失敗: " + (s.error || "") : "スキップ: " + (s.skipped || "");
      li.appendChild(el("span", s.ok === false ? "ng" : "ok", s.name + " — " + label));
      if (s.last_ok) li.appendChild(el("span", null, "(最後に成功 " + fmtDateTime(s.last_ok) + ")"));
      ul.appendChild(li);
    });
  }

  function renderHeader() {
    $("updated").textContent = "最終更新 " + (state.generated ? fmtDateTime(state.generated) : "—");
    var n = $("stale");
    var age = state.generated ? (Date.now() - new Date(state.generated).getTime()) / 86400000 : null;
    var failed = state.sources.filter(function (s) { return s.ok === false; });
    var msgs = [];
    if (age !== null && age > 3) msgs.push("データが " + Math.floor(age) + " 日前のものです。収集が止まっている可能性があります。");
    if (failed.length) msgs.push("取得に失敗した情報源: " + failed.map(function (s) { return s.name; }).join("、") + "(古いデータを残しています)");
    n.hidden = msgs.length === 0;
    n.textContent = msgs.join(" ");
  }

  /* ---- 操作 ---- */
  /* 条件が変わったとき: 1 ページ目に戻し、描き直して、URL へ写す */
  function changed(mode) {
    state.page = 1;
    writeUrl(mode);   /* 描き直すと画面の高さが変わるので、読んでいた位置を先に控える */
    render(false);
  }
  /* 文字は打つたびに効かせ、URL へは打ち終わってから写す */
  var typing = 0;
  function flushTyping() { if (typing) { window.clearTimeout(typing); typing = 0; writeUrl("replace"); } }
  /* 検索語はタブを移っても残す(タブの見出しに当たった件数を出しているため) */
  function setTab(t, focus) {
    if (TABS.indexOf(t) < 0) t = "news";
    flushTyping();
    if (state.nodesMounted) window.HRNodes.flush();
    state.tab = t; state.source = ""; state.page = 1; state.node.id = "";
    writeUrl("push");
    render(false);
    if (focus) $("tab-" + t).focus();
  }

  function bind() {
    TABS.forEach(function (t, idx) {
      var b = $("tab-" + t);
      b.addEventListener("click", function () { setTab(t, false); });
      b.addEventListener("keydown", function (e) {
        var d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (d) { e.preventDefault(); setTab(TABS[(idx + d + TABS.length) % TABS.length], true); }
      });
    });
    $("q").addEventListener("input", function (e) {
      state.q = e.target.value; state.page = 1; render(false);
      window.clearTimeout(typing);
      typing = window.setTimeout(flushTyping, 250);
    });
    $("q").addEventListener("blur", flushTyping);
    $("source").addEventListener("change", function (e) { state.source = e.target.value; changed("push"); });
    $("period").addEventListener("change", function (e) { state.period = parseInt(e.target.value, 10) || 0; changed("push"); });
    Array.prototype.forEach.call($("kind").querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () { state.kind = b.getAttribute("data-kind") || ""; changed("push"); });
    });
    Array.prototype.forEach.call($("lang").querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () { state.lang = b.getAttribute("data-lang") || ""; changed("push"); });
    });
    $("sort").addEventListener("change", function (e) { state.sort = e.target.value === (state.q.trim() ? "near" : "new") ? "" : e.target.value; changed("replace"); });
    Array.prototype.forEach.call($("view").querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () { state.view = b.getAttribute("data-view") === "list" ? "list" : "grid"; lsSet(VIEW_KEY, state.view); render(false); });
    });
    bindPreview();
    bindSitesMenu();
    $("favonly").addEventListener("click", function () { state.favOnly = !state.favOnly; changed("push"); });
    $("theme").addEventListener("click", function () {
      var t = currentTheme() === "dark" ? "light" : "dark";
      applyTheme(t); lsSet(THEME_KEY, t);
    });
    /* 「/」で検索欄へ(入力中・動画の枠を開いているときは、ふつうの文字) */
    document.addEventListener("keydown", function (e) {
      var tag = e.target && e.target.tagName;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (document.querySelector("dialog[open]")) return;
      if (state.tab === "updates") setTab("nodes", false);
      var box = $(state.tab === "nodes" ? "nq" : "q");
      if (box) { e.preventDefault(); box.focus(); box.select(); }
    });
    bindHistory();
  }

  /* 戻る・進む・URL の書き換え。画面を描き直してから、読んでいた位置へ戻す */
  function bindHistory() {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    var timer = 0, moving = false;
    window.addEventListener("scroll", function () {
      if (moving) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(function () { setEntry({ y: window.scrollY }); }, 150);
    }, { passive: true });
    window.addEventListener("popstate", function () {
      window.clearTimeout(timer); window.clearTimeout(typing); typing = 0;
      if (location.hash && TABS.indexOf(hashParts().tab) < 0) return;   /* 「本文へ」(#list)など、画面を指さないもの */
      moving = true;
      readUrl();
      if (state.loaded) render(false);
      shownTitle = screenTitle();
      window.scrollTo({ top: entry().y || 0, behavior: "instant" });
      window.requestAnimationFrame(function () { moving = false; });
    });
  }

  function init() {
    var saved = lsGet(THEME_KEY);
    applyTheme(saved === "dark" || saved === "light" ? saved : currentTheme());
    loadFavs();
    state.view = lsGet(VIEW_KEY) === "list" ? "list" : "grid";
    bind();
    renderRelated();
    readUrl();
    initBase();
    load().then(function () {
      renderHeader(); renderHealth();
      dropUnknownNode(); writeUrl("replace");
      render(true);
      shownTitle = screenTitle();
      if (entry().y) window.scrollTo({ top: entry().y, behavior: "instant" });   /* 再読み込みのとき */
    });
  }

  init();
})();
