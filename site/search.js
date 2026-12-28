/* HoudiniReference — 検索の決まり(記事のタブとノードのタブで共通)。空白区切りの AND。
   ひらがな・カタカナ・全角半角・長音の違いは同じ文字として扱う。他の図鑑の src/lib/nav/search-core.ts と同じ決まり。 */
(function () {
  "use strict";

  var DROP = /[ー\-‐-―・\s_/()「」『』、。,.:;'"’]/g;
  var LATIN = /^[a-z0-9#+]+$/;

  function soften(s) {
    return String(s).normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
  }
  function normalize(s) { return soften(s).replace(DROP, ""); }
  function isWord(c) { return c !== undefined && /[a-z0-9]/.test(c); }
  function toText(s) { var soft = soften(s || ""); return { soft: soft, tight: soft.replace(DROP, "") }; }
  function terms(q) {
    return String(q || "").split(/[\s ]+/).map(normalize).filter(Boolean).map(function (w) { return { word: w, latin: LATIN.test(w) }; });
  }
  /* 短い英字(vex・sop など)は単語の頭だけに当てる(convex の中の vex には当てない) */
  function has(text, t) {
    if (!t.latin || t.word.length >= 4) return text.tight.indexOf(t.word) >= 0;
    for (var from = 0; ;) {
      var at = text.soft.indexOf(t.word, from);
      if (at < 0) return false;
      if (!isWord(text.soft[at - 1]) && (t.word.length > 1 || !isWord(text.soft[at + 1]))) return true;
      from = at + 1;
    }
  }
  /* fields = [[文字, 重み], …] の先頭を名前とみなす。全部の語が当たったときの近さ(0 は当てはまらない) */
  function prepare(fields) {
    return fields.map(function (f) { return { text: toText(f[0]), weight: f[1] }; });
  }
  function score(doc, ts) {
    var sum = 0;
    for (var i = 0; i < ts.length; i++) {
      var best = 0;
      for (var k = 0; k < doc.length; k++) {
        if (!has(doc[k].text, ts[i])) continue;
        var tight = doc[k].text.tight, w = ts[i].word;
        best = doc[k].weight * (k > 0 ? 1 : tight === w ? 2 : (tight.indexOf(w) === 0 ? 1.4 : 1) + 0.2 * w.length / tight.length);
        break;
      }
      if (!best) return 0;
      sum += best;
    }
    return sum;
  }

  function pairs(s) { var m = {}; for (var i = 0; i < s.length - 1; i++) m[s.slice(i, i + 2)] = true; return m; }
  /* 当てはまる項目が無いときに出す、つづりの近い項目 */
  function closest(list, nameOf, q, max) {
    var a = pairs(normalize(q)), an = Object.keys(a).length;
    if (!an) return [];
    return list.map(function (x) {
      var b = Object.keys(pairs(normalize(nameOf(x)))), n = b.filter(function (p) { return a[p]; }).length;
      return { x: x, s: 0.7 * n / an + 0.6 * n / (an + b.length) };
    }).filter(function (h) { return h.s > 0.42; }).sort(function (x, y) { return y.s - x.s; }).slice(0, max).map(function (h) { return h.x; });
  }

  /* 文のうち、検索語に当たった範囲(元の文字の位置) */
  function ranges(text, ts) {
    var soft = "", softAt = [], tight = "", tightAt = [], out = [];
    for (var i = 0; i < text.length; i++) {
      var s = soften(text[i]);
      for (var j = 0; j < s.length; j++) {
        soft += s[j]; softAt.push(i);
        if (s[j].replace(DROP, "")) { tight += s[j]; tightAt.push(i); }
      }
    }
    ts.forEach(function (t) {
      var short = t.latin && t.word.length < 4, body = short ? soft : tight, at = short ? softAt : tightAt;
      for (var from = 0; ;) {
        var hit = body.indexOf(t.word, from);
        if (hit < 0) break;
        from = hit + 1;
        if (short && (isWord(body[hit - 1]) || (t.word.length === 1 && isWord(body[hit + 1])))) continue;
        out.push([at[hit], at[hit + t.word.length - 1] + 1]);
        from = hit + t.word.length;
      }
    });
    out.sort(function (a, b) { return a[0] - b[0]; });
    return out.reduce(function (m, r) {
      var last = m[m.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else m.push(r);
      return m;
    }, []);
  }
  /* 要素へ文字を入れ、当たった部分を <mark> で囲む(textContent だけを使う) */
  function fill(node, text, q) {
    var pos = 0;
    node.textContent = "";
    ranges(text, terms(q)).forEach(function (r) {
      node.appendChild(document.createTextNode(text.slice(pos, r[0])));
      var m = document.createElement("mark");
      m.className = "hit"; m.textContent = text.slice(r[0], r[1]);
      node.appendChild(m);
      pos = r[1];
    });
    node.appendChild(document.createTextNode(text.slice(pos)));
    return node;
  }

  window.HRSearch = { normalize: normalize, terms: terms, prepare: prepare, score: score, closest: closest, fill: fill };
})();
