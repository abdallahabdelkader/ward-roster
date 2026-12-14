/* ==========================================================================
   جدول ورديات التمريض — app.js
   الواجهة: لوحة القسم، الجدول الأسبوعي، التبديل اليدوي، العدالة، والمقارنة.
   ========================================================================== */
(function () {
  'use strict';

  var R = window.Roster;
  var STORE = 'ward-roster-v2';

  var state = {
    cfg: null,
    assign: null,
    computed: null,   // آخر جدول محسوب (عشان «رجّعي المحسوب»)
    hist: [],         // سجل التبديلات للتراجع
    sel: null,        // الخانة المختارة {i,d}
    stale: false      // الأرقام الحالية مش ممكنة، الجدول المعروض قديم
  };

  /* ---------------- أدوات ---------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function initial(name) { var t = (name || '').trim(); return t ? t.charAt(0) : '؟'; }

  function weekDates() {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(state.cfg.weekStart || '');
    if (!m) return null;
    var base = new Date(+m[1], +m[2] - 1, +m[3]);
    var out = [];
    for (var i = 0; i < 7; i++) {
      var d = new Date(base.getTime() + i * 86400000);
      out.push({ d: d, label: pad(d.getDate()) + '/' + pad(d.getMonth() + 1), full: d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear() });
    }
    return out;
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function snapSaturday(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    var back = (d.getDay() - 6 + 7) % 7;   // السبت = 6
    d = new Date(d.getTime() - back * 86400000);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /* ---------------- التخزين ---------------- */
  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify({
        cfg: state.cfg, assign: state.assign, computed: state.computed
      }));
    } catch (e) { /* المتصفح مانع التخزين */ }
  }
  function load() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.cfg || !o.cfg.names || !o.cfg.names.length || !o.assign) return null;
      if (o.assign.length !== o.cfg.names.length) return null;
      return o;
    } catch (e) { return null; }
  }

  /* ---------------- الحساب ---------------- */
  function metrics() { return R.metrics(state.cfg, state.assign); }
  function issues() { return R.violations(state.cfg, state.assign); }
  function errs() { return issues().filter(function (v) { return v.level === 'error'; }); }

  function solveNow(seed) {
    var cfg = state.cfg;
    var pre = R.precheck(cfg);
    if (pre.some(function (p) { return p.level === 'error'; })) {
      state.stale = true;
      return false;
    }
    var res = R.solve(cfg, { seed: seed || (Date.now() % 100000) });
    if (!res.ok || !res.assign) { state.stale = true; return false; }
    state.stale = false;
    state.computed = R.clone(res.assign);
    state.assign = R.clone(res.assign);
    state.hist = [];
    state.sel = null;
    state.lastMs = res.ms;
    return true;
  }

  /* ---------------- الرسم: الهيدر ---------------- */
  function renderTop() {
    var cfg = state.cfg, dates = weekDates();
    $('wardName').value = cfg.ward;
    $('weekLabel').textContent = dates
      ? 'السبت ' + dates[0].full + ' ← الجمعة ' + dates[6].full
      : 'أسبوع';
    $('teamLabel').textContent = fmt(cfg.names.length) + ' ممرضة · ' + fmt(cfg.beds) + ' سرير';

    var e = errs().length;
    var edited = isEdited();
    var pill = $('statusPill');
    pill.className = 'status-pill' + (e ? ' is-bad' : edited ? ' is-edit' : '');
    pill.textContent = state.stale ? 'محتاجة تعديل' : e ? fmt(e) + ' مخالفة' : edited ? 'فيه تعديلات' : 'الجدول جاهز';
    $('btnUndo').hidden = state.hist.length === 0;
  }

  function isEdited() {
    if (!state.computed || !state.assign) return false;
    for (var i = 0; i < state.assign.length; i++)
      for (var d = 0; d < 7; d++)
        if (state.assign[i][d] !== state.computed[i][d]) return true;
    return false;
  }

  /* ---------------- الرسم: بطاقات الأرقام ---------------- */
  function renderKPIs() {
    var m = metrics(), lb = R.lowerBounds(state.cfg), e = errs().length;
    var totalNeed = lb.total, uncovered = m.uncovered;
    var covered = totalNeed - uncovered;

    var k1 = {
      cls: uncovered ? 'k-bad' : 'k-ok',
      label: 'تغطية الأسبوع',
      value: fmt(covered) + '<small> / ' + fmt(totalNeed) + '</small>',
      sub: uncovered ? 'ناقص ' + fmt(uncovered) + ' وردية' : 'كل وردية مغطاة',
      subCls: uncovered ? 'bad' : 'good'
    };
    var k2 = {
      cls: m.overtime > lb.overtime ? 'k-warn' : 'k-ok',
      label: 'ورديات إضافية',
      value: fmt(m.overtime),
      sub: m.overtime === lb.overtime ? 'الحد الأدنى الممكن' : 'أقل ممكن ' + fmt(lb.overtime),
      subCls: m.overtime === lb.overtime ? 'good' : 'warn'
    };
    var k3 = {
      cls: e ? 'k-bad' : 'k-ok',
      label: 'مخالفات القواعد',
      value: fmt(e),
      sub: e ? 'شوفي التحذيرات تحت' : 'كل القواعد متحققة',
      subCls: e ? 'bad' : 'good'
    };
    var k4 = {
      cls: '',
      label: 'تكلفة الأسبوع',
      value: fmt(m.cost.total) + '<small> ج.م</small>',
      sub: m.cost.premium ? 'منها ' + fmt(m.cost.premium) + ' ورديات إضافية' : 'من غير أي إضافي',
      subCls: ''
    };

    $('kpiGrid').innerHTML = [k1, k2, k3, k4].map(function (k, idx) {
      return '<div class="kpi ' + k.cls + '" style="animation-delay:' + (idx * 45) + 'ms">' +
        '<div class="kpi-label">' + k.label + '</div>' +
        '<div class="kpi-value">' + k.value + '</div>' +
        '<div class="kpi-sub ' + k.subCls + '">' + k.sub + '</div></div>';
    }).join('');
  }

  /* ---------------- الرسم: التنبيهات ---------------- */
  var IC = {
    err: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M10.3 4.3 2.5 18a1.6 1.6 0 0 0 1.4 2.4h16.2a1.6 1.6 0 0 0 1.4-2.4L13.7 4.3a1.6 1.6 0 0 0-2.8 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'
  };

  function renderAlerts() {
    var box = $('alerts'), html = '';
    var pre = R.precheck(state.cfg);
    var preErr = pre.filter(function (p) { return p.level === 'error'; });
    var v = issues();
    var e = v.filter(function (x) { return x.level === 'error'; });

    if (preErr.length) {
      html += '<div class="alert alert-error"><span class="alert-ic">' + IC.err + '</span><div>' +
        '<b>الأرقام دي مش ممكنة، فمفيش جدول بيغطيها:</b><ul>' +
        preErr.map(function (p) { return '<li>' + esc(p.text) + '</li>'; }).join('') +
        '</ul><div style="margin-top:5px">' + esc(suggestFix()) + '</div></div></div>';
    } else if (e.length) {
      var cov = e.filter(function (x) { return x.code === 'coverage'; });
      var per = e.filter(function (x) { return x.code !== 'coverage'; });
      var list = (cov.length ? cov : per).slice(0, 6);
      html += '<div class="alert alert-error"><span class="alert-ic">' + IC.err + '</span><div>' +
        '<b>' + (cov.length ? 'التغطية ناقصة في ' + fmt(cov.length) + ' وردية:' : 'فيه ' + fmt(e.length) + ' مخالفة لقواعد القسم:') + '</b>' +
        '<ul>' + list.map(function (x) { return '<li>' + esc(x.text) + '</li>'; }).join('') + '</ul>' +
        (e.length > list.length ? '<div style="margin-top:4px">وفيه ' + fmt(e.length - list.length) + ' كمان.</div>' : '') +
        '</div></div>';
    }
    var w = v.filter(function (x) { return x.level === 'warn'; });
    if (w.length && !preErr.length) {
      html += '<div class="alert alert-warn"><span class="alert-ic">' + IC.warn + '</span><div>' +
        '<b>ملاحظة:</b> ' + esc(w.slice(0, 3).map(function (x) { return x.text; }).join(' ')) +
        '</div></div>';
    }
    if (!html && !state.stale) {
      html = '<div class="alert alert-ok"><span class="alert-ic">' + IC.ok + '</span><div>' +
        '<b>الجدول ماشي على القواعد كلها.</b> تغطية كاملة، راحة بعد كل ليلي، مفيش صباحي بعد مسائي، ومفيش حد فوق الحد الأقصى.' +
        '</div></div>';
    }
    box.innerHTML = html;
  }

  function suggestFix() {
    var cfg = state.cfg, lb = R.lowerBounds(cfg);
    var need = Math.ceil(lb.total / cfg.maxShifts);
    if (cfg.names.length < need) return 'الحل: زوّدي الكادر لـ ' + need + ' ممرضات على الأقل، أو قللي وردية واحدة من يوم.';
    var perDay = cfg.demand.map(function (d) { return d[0] + d[1] + d[2]; });
    for (var d = 0; d < 7; d++) {
      if (perDay[d] > cfg.names.length) return 'الحل: قللي المطلوب يوم ' + R.DAYS[d] + '، أو زوّدي ممرضة للكادر.';
    }
    for (var d2 = 0; d2 < 6; d2++) {
      if (cfg.demand[d2][2] + perDay[d2 + 1] > cfg.names.length)
        return 'الحل: قللي ليلي ' + R.DAYS[d2] + ' أو قللي المطلوب يوم ' + R.DAYS[d2 + 1] + '، لأن اللي بتشتغل ليلي لازم ترتاح اليوم اللي بعده.';
    }
    return 'الحل: ظبطي الأرقام اللي فوق أو الكادر في «فريق التمريض».';
  }

  /* ---------------- الرسم: محرر الاحتياج ---------------- */
  function renderDemand() {
    var cfg = state.cfg, dates = weekDates() || [];
    var html = '<thead><tr><th class="rowlab"></th>';
    for (var d = 0; d < 7; d++) {
      html += '<th><span class="dname" style="display:block;font-size:10.5px;color:var(--ink-2)">' + R.DAY_SHORT[d] +
        '</span><span class="ddate" style="display:block;font-size:9px;color:var(--faint)">' + (dates[d] ? dates[d].label : '') + '</span></th>';
    }
    html += '</tr></thead><tbody>';
    for (var s = 0; s < 3; s++) {
      html += '<tr><th class="rowlab">' + R.SHIFTS[s] + '</th>';
      for (var d2 = 0; d2 < 7; d2++) {
        html += '<td><input class="dnum" type="number" inputmode="numeric" min="0" max="30" data-s="' + s +
          '" data-d="' + d2 + '" value="' + cfg.demand[d2][s] + '" aria-label="' + R.DAYS[d2] + ' ' + R.SHIFTS[s] + '"></td>';
      }
      html += '</tr>';
    }
    html += '</tbody>';
    $('demandTable').innerHTML = html;
  }

  /* ---------------- الرسم: جدول الورديات ---------------- */
  function cellHTML(i, d, v, badCells) {
    var cls = ['c-o', 'c-m', 'c-e', 'c-n'][v];
    var name = state.cfg.names[i] || ('ممرضة ' + (i + 1));
    var lbl = v ? R.SHIFTS[v - 1] : 'راحة';
    var bad = badCells && badCells[i + ':' + d];
    return '<td><button type="button" class="cell ' + cls + (bad ? ' is-bad' : '') +
      '" data-i="' + i + '" data-d="' + d + '" data-v="' + v +
      '" aria-label="' + esc(name + '، ' + R.DAYS[d] + '، ' + lbl) + '">' +
      '<span class="cl">' + (v ? R.SHIFT_LETTER[v - 1] : '·') + '</span>' +
      '<span class="cf">' + (v ? R.SHIFTS[v - 1] : 'راحة') + '</span></button></td>';
  }

  function renderRoster() {
    var cfg = state.cfg, dates = weekDates() || [], m = metrics(), t = m.tallies;
    var v = issues();
    var badCells = {}, badRows = {};
    v.forEach(function (x) {
      if (x.level !== 'error') return;
      if (x.code === 'coverage') {
        for (var i = 0; i < cfg.names.length; i++)
          if (state.assign[i][x.day] === x.shift + 1) badCells[i + ':' + x.day] = true;
      } else if (x.nurse != null) {
        badRows[x.nurse] = true;
        if (x.day != null) badCells[x.nurse + ':' + x.day] = true;
      }
    });

    var html = '<thead><tr><th>الممرضة</th>';
    for (var d = 0; d < 7; d++) {
      var wknd = (d === 0 || d === 6);
      html += '<th class="' + (wknd ? 'wknd' : '') + '"><span class="dname">' + R.DAY_SHORT[d] +
        '</span><span class="ddate">' + (dates[d] ? dates[d].label : '') + '</span></th>';
    }
    html += '</tr></thead><tbody>';

    for (var i = 0; i < cfg.names.length; i++) {
      var name = cfg.names[i] || ('ممرضة ' + (i + 1));
      html += '<tr class="' + (badRows[i] ? 'row-bad' : '') + '"><th>' +
        '<div class="nurse-cell"><span class="avatar">' + esc(initial(name)) + '</span>' +
        '<span class="nurse-meta"><span class="nurse-name">' + esc(name) + '</span>' +
        '<span class="load-chips">' +
        '<i class="lc lc-s" title="ورديات">' + t[i].shifts + '</i>' +
        '<i class="lc lc-n" title="ليالي">' + t[i].nights + '</i>' +
        '<i class="lc lc-w" title="ويك إند">' + t[i].weekend + '</i></span>' +
        '<span class="load-full">' + t[i].shifts + ' وردية · ' + t[i].nights + ' ليلي · ' + t[i].weekend + ' ويك إند</span>' +
        '</span></div></th>';
      for (var d2 = 0; d2 < 7; d2++) html += cellHTML(i, d2, state.assign[i][d2], badCells);
      html += '</tr>';
    }

    html += '</tbody><tfoot><tr><th style="font-size:10.5px;color:var(--muted);font-weight:600">التغطية</th>';
    for (var d3 = 0; d3 < 7; d3++) {
      var need = cfg.demand[d3][0] + cfg.demand[d3][1] + cfg.demand[d3][2];
      var got = m.coverage[d3][0] + m.coverage[d3][1] + m.coverage[d3][2];
      html += '<td style="font-size:10px;font-weight:600;color:' + (got === need ? 'var(--ok)' : 'var(--bad)') + '">' + got + '/' + need + '</td>';
    }
    html += '</tr></tfoot>';

    $('rosterTable').innerHTML = html;
    if (state.sel) markSelection();
  }

  function markSelection() {
    var btns = document.querySelectorAll('.cell'), sel = state.sel;
    for (var k = 0; k < btns.length; k++) {
      var b = btns[k];
      var isSel = sel && +b.dataset.i === sel.i && +b.dataset.d === sel.d;
      b.classList.toggle('is-sel', !!isSel);
      b.classList.toggle('is-target', !isSel);
      var partner = false;
      if (sel && !isSel) {
        var sameDay = +b.dataset.d === sel.d;
        var sameShift = state.assign[+b.dataset.i][+b.dataset.d] === state.assign[sel.i][sel.d];
        partner = sameDay || sameShift;
      }
      b.classList.toggle('is-partner', partner);
    }
  }

  /* ---------------- الرسم: العدالة والسلامة ---------------- */
  function renderFair() {
    var cfg = state.cfg, m = metrics(), t = m.tallies, lb = R.lowerBounds(cfg);
    var mrun = maxRunOf(t);
    var maxN = Math.max(cfg.maxNights, 1);
    var maxW = Math.max(2, cfg.maxNights, Math.max.apply(null, t.map(function (x) { return x.weekend; })));

    var html = '<div class="fair-head"><span>الممرضة</span><span>ليالي</span><span>ويك إند</span><span>أيام</span></div>';
    for (var i = 0; i < t.length; i++) {
      html += '<div class="fair-row">' +
        '<div class="fair-name"><span class="avatar" style="width:20px;height:20px;border-radius:7px;font-size:10px">' + esc(initial(cfg.names[i])) + '</span>' + esc(cfg.names[i] || ('ممرضة ' + (i + 1))) + '</div>' +
        '<div class="bar"><div class="bar-track"><div class="bar-fill f-n" style="width:' + Math.round(t[i].nights / maxN * 100) + '%"></div></div><span class="bar-num">' + t[i].nights + '</span></div>' +
        '<div class="bar"><div class="bar-track"><div class="bar-fill f-w" style="width:' + Math.round(t[i].weekend / maxW * 100) + '%"></div></div><span class="bar-num">' + t[i].weekend + '</span></div>' +
        '<div class="run-cell' + (t[i].maxRun >= cfg.maxConsecutive ? ' at-limit' : '') + '">' + t[i].maxRun + '</div>' +
        '</div>';
    }
    $('fairGrid').innerHTML = html;

    var parts = [];
    parts.push('الليالي: من <b>' + m.nights.min + '</b> لـ <b>' + m.nights.max + '</b> — أقل فرق ممكن <b>' + lb.nightSpread + '</b> لأن ' + lb.nights + ' ليلي على ' + cfg.names.length + ' ممرضة.');
    parts.push('الويك إند (الجمعة والسبت): من <b>' + m.weekend.min + '</b> لـ <b>' + m.weekend.max + '</b> — أقل فرق ممكن <b>' + lb.weekendSpread + '</b> لأن ' + lb.weekend + ' وردية ويك إند على ' + cfg.names.length + ' ممرضة.');
    parts.push('أطول سلسلة أيام ورا بعض <b>' + mrun + '</b> يوم، والحد <b>' + cfg.maxConsecutive + '</b>.');
    var fair = (m.nights.spread <= lb.nightSpread && m.weekend.spread <= lb.weekendSpread);
    $('fairNote').innerHTML = (fair ? '<b>التوزيع ده هو أعدل توزيع ممكن رياضيًا.</b> ' : '<b>لسه فيه فرق زيادة عن الحد الأدنى.</b> ') + parts.join(' ');
  }

  /* ---------------- الرسم: قبل وبعد ---------------- */
  function spreadTxt(s) { return s.min + ' – ' + s.max; }

  function renderCompare() {
    var cfg = state.cfg, lb = R.lowerBounds(cfg);
    var manualPlan = R.naivePlan(cfg);
    var manual = R.metrics(cfg, manualPlan);
    var mManual = R.violations(cfg, manualPlan).filter(function (x) { return x.level === 'error'; }).length;
    var comp = R.metrics(cfg, state.computed || state.assign);
    var compErr = R.violations(cfg, state.computed || state.assign).filter(function (x) { return x.level === 'error'; }).length;
    var cur = metrics();
    var curErr = errs().length;
    var edited = isEdited();

    function row(label, a, b, c, lowerBetter, fmtFn) {
      var f = fmtFn || function (x) { return x; };
      function cls(v, ref) {
        if (!lowerBetter) return '';
        if (v === ref) return 'good';
        return v > ref ? 'bad' : 'good';
      }
      var refVal = Math.min(a, b);
      return '<tr><th>' + label + '</th>' +
        '<td class="' + cls(a, refVal) + '">' + f(a) + '</td>' +
        '<td class="good">' + f(b) + '</td>' +
        (edited ? '<td class="col-now ' + cls(c, refVal) + '">' + f(c) + '</td>' : '') + '</tr>';
    }

    var html = '<thead><tr><th></th><th>توزيع يدوي</th><th>الجدول المحسوب</th>' +
      (edited ? '<th class="col-now">بعد تعديلاتك</th>' : '') + '</tr></thead><tbody>';
    html += row('مخالفات القواعد', mManual, compErr, curErr, true);
    html += row('ورديات إضافية', manual.overtime, comp.overtime, cur.overtime, true);
    html += row('الليالي (المدى)', manual.nights.spread, comp.nights.spread, cur.nights.spread, true);
    html += row('الويك إند (المدى)', manual.weekend.spread, comp.weekend.spread, cur.weekend.spread, true);
    html += row('أقصى أيام ورا بعض', maxRunOf(manual.tallies), maxRunOf(comp.tallies), maxRunOf(cur.tallies), true);
    html += row('التكلفة (ج.م)', manual.cost.total, comp.cost.total, cur.cost.total, false, fmt);
    html += '</tbody>';
    $('compareTable').innerHTML = html;

    var notes = [];
    notes.push('التوزيع اليدوي = الطريقة المعتادة: كل يوم وردية ورا وردية على أسماء الممرضات بالترتيب، من غير مراجعة الليالي ولا الراحة بعد الليلي.');
    if (manual.overtime === comp.overtime) {
      notes.push('الورديات الإضافية ' + fmt(comp.overtime) + ' في الحالتين، وده أقل عدد ممكن أصلًا: ' + lb.total + ' وردية على ' + cfg.names.length + ' ممرضة بنصاب ' + cfg.contractShifts + ' = ' + fmt(lb.overtime) + ' إضافي بالحد الأدنى.');
    }
    if (compErr === 0 && mManual > 0) notes.push('الجدول المحسوب بيشيل ' + fmt(mManual) + ' مخالفة كانت هتعدّي في اليدوي.');
    if (comp.nights.spread < manual.nights.spread) notes.push('والليالي بتتوزع أعدل: الفرق ' + comp.nights.spread + ' بدل ' + manual.nights.spread + '.');
    $('compareNote').textContent = notes.join(' ');
  }

  /* ---------------- الرسم: الفريق ---------------- */
  function renderTeam() {
    var cfg = state.cfg;
    var html = '';
    for (var i = 0; i < cfg.names.length; i++) {
      html += '<div class="team-row">' +
        '<span class="avatar">' + esc(initial(cfg.names[i])) + '</span>' +
        '<input type="text" value="' + esc(cfg.names[i]) + '" data-nurse="' + i + '" aria-label="اسم الممرضة ' + (i + 1) + '" spellcheck="false">' +
        '<button type="button" class="del" data-del="' + i + '" aria-label="شيل ' + esc(cfg.names[i]) + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
        '</button></div>';
    }
    $('teamList').innerHTML = html;
    $('teamCount').textContent = fmt(cfg.names.length) + ' ممرضة';
  }

  /* ---------------- الرسم: القواعد ---------------- */
  function renderRules() {
    var cfg = state.cfg;
    var rules = [
      { key: 'maxShifts', name: 'أقصى ورديات في الأسبوع', desc: 'أكتر من كده ممنوع على أي ممرضة', min: 1, max: 7 },
      { key: 'maxNights', name: 'أقصى ليالي في الأسبوع', desc: 'عدد الليالي المسموح لكل ممرضة', min: 0, max: 7 },
      { key: 'maxConsecutive', name: 'أقصى أيام ورا بعض', desc: 'بعدها لازم راحة يوم', min: 2, max: 7 },
      { key: 'contractShifts', name: 'نصاب الأسبوع', desc: 'أي وردية فوق النصاب بتتحسب إضافي ×1.5', min: 1, max: 7 }
    ];
    $('rulesList').innerHTML = rules.map(function (r) {
      return '<div class="rule-row"><div class="rule-txt"><div class="rule-name">' + r.name +
        '</div><div class="rule-desc">' + r.desc + '</div></div>' +
        '<div class="stepper"><button type="button" data-rule="' + r.key + '" data-step="-1" aria-label="أقل">−</button>' +
        '<span class="val">' + cfg[r.key] + '</span>' +
        '<button type="button" data-rule="' + r.key + '" data-step="1" aria-label="أكتر">+</button></div></div>';
    }).join('');

    var wd = $('weekStart');
    wd.value = cfg.weekStart;
    $('weekStartHint').textContent = 'الأسبوع بيبدأ السبت وبيخلص الجمعة';
  }

  /* ---------------- الرسم: الموديل ---------------- */
  function maxRunOf(t) { var mx = 0; for (var i = 0; i < t.length; i++) if (t[i].maxRun > mx) mx = t[i].maxRun; return mx; }

  function renderModel() {
    var cfg = state.cfg, lb = R.lowerBounds(cfg), m = metrics();
    var N = cfg.names.length, perDay = cfg.demand.map(function (d) { return d[0] + d[1] + d[2]; });
    var otOk = m.overtime === lb.overtime;
    var nOk = m.nights.spread === lb.nightSpread;
    var wOk = m.weekend.spread === lb.weekendSpread;

    var html = '';
    html += '<div class="mblock"><h3>المشكلة</h3><p>' + esc(cfg.ward) + ' فيه ' + N +
      ' ممرضة و' + cfg.beds + ' سرير. القسم محتاج تغطية ٣ ورديات كل يوم (صباحي ٧ص–٣م، مسائي ٣م–١١م، ليلي ١١م–٧ص) لمدة ٧ أيام = <b>' +
      lb.total + ' وردية في الأسبوع</b>، منهم <b>' + lb.nights + ' ليلي</b>. الجدول لازم يغطي كل وردية وفي نفس الوقت يحترم قواعد القسم: راحة بعد الليلي، مفيش صباحي بعد مسائي، وأيام متتالية محدودة.</p></div>';

    html += '<div class="mblock"><h3>المجموعات والمعاملات</h3><ul>' +
      '<li>الممرضات <b>I</b> — عددهم ' + N + '</li>' +
      '<li>الأيام <b>D</b> — ٧ أيام (السبت … الجمعة)</li>' +
      '<li>الورديات <b>S</b> — صباحي، مسائي، ليلي</li>' +
      '<li>الطلب <b>d(d,s)</b> — أرقام «المطلوب في كل وردية» فوق (مجموعها ' + lb.total + '، وأعلى يوم ' + Math.max.apply(null, perDay) + ' ممرضة)</li>' +
      '<li>حدود القسم — أقصى ورديات ' + cfg.maxShifts + '، أقصى ليالي ' + cfg.maxNights + '، أقصى أيام ورا بعض ' + cfg.maxConsecutive + '، النصاب ' + cfg.contractShifts + '، الويك إند الجمعة والسبت</li></ul></div>';

    html += '<div class="mblock"><h3>المتغيرات</h3>' +
      '<pre class="math">x[i][d][s] ∈ {0,1}   <span class="cm">// ممرضة i على وردية s يوم d</span>\ny[i][d]   ∈ {0,1}   <span class="cm">// ممرضة i شغالة يوم d (أي وردية)</span>\ne[i]      ≥ 0       <span class="cm">// ورديات إضافية فوق النصاب</span>\nNmax, Nmin           <span class="cm">// أقصى وأقل عدد ليالي لممرضة</span>\nWmax, Wmin           <span class="cm">// أقصى وأقل أيام ويك إند لممرضة</span>\nLmax, Lmin           <span class="cm">// أقصى وأقل عدد ورديات لممرضة</span></pre></div>';

    html += '<div class="mblock"><h3>دالة الهدف</h3>' +
      '<pre class="math">min  100000 · Σ uncovered(d,s)   <span class="cm">// تغطية ناقصة</span>\n   +   1000 · Σ e[i]              <span class="cm">// ورديات إضافية</span>\n   +    220 · (Nmax − Nmin)       <span class="cm">// عدالة الليالي</span>\n   +    130 · (Wmax − Wmin)       <span class="cm">// عدالة الويك إند</span>\n   +     70 · (Lmax − Lmin)       <span class="cm">// توازن عدد الورديات</span></pre>' +
      '<p>الأوزان مرتّبة بالأولوية: التغطية الأول، وبعدها الورديات الإضافية (بتكلفة)، وبعدها عدالة الليالي والويك إند، وأخيرًا توازن عدد الورديات.</p></div>';

    html += '<div class="mblock"><h3>القيود</h3>' +
      '<pre class="math">(1) Σ_s x[i][d][s] ≤ 1                       <span class="cm">// وردية واحدة في اليوم</span>\n(2) Σ_i x[i][d][s] = d(d,s)                  <span class="cm">// تغطية كل وردية</span>\n(3) Σ_{d,s} x[i][d][s] ≤ ' + cfg.maxShifts + '                     <span class="cm">// أقصى ورديات في الأسبوع</span>\n(4) Σ_d x[i][d][ليلي] ≤ ' + cfg.maxNights + '                   <span class="cm">// أقصى ليالي في الأسبوع</span>\n(5) x[i][d][ليلي] + Σ_s x[i][d+1][s] ≤ 1    <span class="cm">// راحة اليوم اللي بعد الليلي</span>\n(6) x[i][d][مسائي] + x[i][d+1][صباحي] ≤ 1   <span class="cm">// ممنوع صباحي بعد مسائي</span>\n(7) Σ_{k=d}^{d+' + (cfg.maxConsecutive - 1) + '} y[i][k] ≤ ' + cfg.maxConsecutive + '               <span class="cm">// مفيش ' + (cfg.maxConsecutive + 1) + ' أيام ورا بعض</span>\n(8) e[i] ≥ Σ_{d,s} x[i][d][s] − ' + cfg.contractShifts + '            <span class="cm">// الإضافي فوق النصاب</span></pre>' +
      '<p>القيد (5) و(6) هما قواعد السلامة: بعد الليلي ٨ ساعات راحة على الأقل قبل أي وردية تانية، والمسائي بينتهي ١١ بالليل فمينفعش تبدأ صباحي ٧ الصبح.</p></div>';

    html += '<div class="mblock"><h3>الطريقة</h3><p>المشكلة من نوع Nurse Rostering — تغطية ورديات بقيود جانبية — ومعروفة إنها NP-hard في حالتها العامة. الحل بيتم على مرحلتين:</p><ul>' +
      '<li><b>بناء:</b> توزيع جشع بيبدأ بالليلي (أصعب وردية) بعدين المسائي بعدين الصباحي، مع إعادة المحاولة ٩٠ مرة بترتيب وأولويات مختلفة، وكل محاولة بتتوقف فورًا لو كسرت قاعدة.</li>' +
      '<li><b>تحسين:</b> بحث محلي بالتبديلات — تبديل ورديتين في نفس اليوم، أو تبديل ورديتين من نفس النوع بين يومين — بيقلل دالة الهدف مع الحفاظ على التغطية، وكل خطوة بتتفلتر بقواعد القسم كلها.</li>' +
      '<li><b>فحص:</b> الجدول النهائي بيتفحص بمُدقّق مستقل بيعدّ كل وردية وكل ليلي لكل ممرضة ويقارنها بالقواعد، قبل ما يظهر على الشاشة.</li></ul>' +
      '<p>زمن الحساب الفعلي: ' + (state.lastMs || '—') + ' مللي ثانية على المتصفح.</p></div>';

    html += '<div class="honest"><b>بصراحة كاملة:</b> الطريقة دي heuristic — مش مضمون إنها تلاقي الحل الأمثل عالميًا لكل أرقام ممكنة. اللي بنقدر نثبته رياضيًا في الحالة دي تلات حاجات، وجدولنا بيحققها كلها:' +
      '<ul style="margin:6px 0 0;padding-inline-start:17px">' +
      '<li>الورديات الإضافية: ' + lb.total + ' وردية − ' + N + '×' + cfg.contractShifts + ' = <b>' + lb.overtime + '</b> بالحد الأدنى، وجدولنا فيه <b>' + m.overtime + '</b> ' + (otOk ? '✓' : '✗') + '</li>' +
      '<li>فرق الليالي: ' + lb.nights + ' ليلي على ' + N + ' ممرضة، لازم فرق <b>' + lb.nightSpread + '</b> على الأقل، وجدولنا <b>' + m.nights.spread + '</b> ' + (nOk ? '✓' : '✗') + '</li>' +
      '<li>فرق الويك إند: ' + lb.weekend + ' وردية على ' + N + ' ممرضة، لازم فرق <b>' + lb.weekendSpread + '</b> على الأقل، وجدولنا <b>' + m.weekend.spread + '</b> ' + (wOk ? '✓' : '✗') + '</li></ul></div>';

    $('modelBody').innerHTML = html;
  }

  /* ---------------- الطباعة ---------------- */
  function renderPrint() {
    var cfg = state.cfg, m = metrics(), dates = weekDates() || [];
    var html = '<div class="p-head"><div><div class="p-ward">' + esc(cfg.ward) + '</div>' +
      '<div class="p-sub">' + cfg.beds + ' سرير · ' + cfg.names.length + ' ممرضة · ٣ ورديات في اليوم</div></div>' +
      '<div><div class="p-title">جدول ورديات التمريض</div><div class="p-meta">الأسبوع: السبت ' +
      (dates[0] ? dates[0].full : '') + ' ← الجمعة ' + (dates[6] ? dates[6].full : '') + '</div></div></div>';

    html += '<table class="p-table"><thead><tr><th style="width:88px">الممرضة</th>';
    for (var d = 0; d < 7; d++) html += '<th>' + R.DAY_SHORT[d] + (dates[d] ? '<br>' + dates[d].label : '') + '</th>';
    html += '<th style="width:34px">ورديات</th><th style="width:30px">ليلي</th></tr></thead><tbody>';
    for (var i = 0; i < cfg.names.length; i++) {
      html += '<tr><th>' + esc(cfg.names[i]) + '</th>';
      for (var d2 = 0; d2 < 7; d2++) {
        var v = state.assign[i][d2];
        var cls = ['p-o', 'p-m', 'p-e', 'p-n'][v];
        html += '<td class="pc ' + cls + '">' + (v ? R.SHIFT_LETTER[v - 1] : '—') + '</td>';
      }
      html += '<td class="p-num">' + m.tallies[i].shifts + '</td><td class="p-num">' + m.tallies[i].nights + '</td></tr>';
    }
    html += '</tbody></table>';

    html += '<div class="p-legend"><span>ص = صباحي ٧ص–٣م</span><span>م = مسائي ٣م–١١م</span><span>ل = ليلي ١١م–٧ص</span><span>— = راحة</span></div>';
    html += '<div class="p-summary"><span>التغطية: <b>' + (m.uncovered ? 'ناقص ' + m.uncovered : 'كاملة') + '</b></span>' +
      '<span>مخالفات: <b>' + errs().length + '</b></span>' +
      '<span>ورديات إضافية: <b>' + m.overtime + '</b></span>' +
      '<span>الليالي: <b>' + m.nights.min + '–' + m.nights.max + '</b></span>' +
      '<span>الويك إند: <b>' + m.weekend.min + '–' + m.weekend.max + '</b></span>' +
      '<span>تكلفة الأسبوع: <b>' + fmt(m.cost.total) + ' ج.م</b></span></div>';
    html += '<div class="p-rules">قواعد القسم: وردية واحدة في اليوم · أقصى ' + cfg.maxShifts + ' ورديات وأقصى ' + cfg.maxNights +
      ' ليالي في الأسبوع · راحة إجبارية بعد الليلي · ممنوع صباحي بعد مسائي · أقصى ' + cfg.maxConsecutive + ' أيام ورا بعض · النصاب ' + cfg.contractShifts + ' ورديات.</div>';
    html += '<div class="p-sign"><div>إعداد: رئيسة التمريض</div><div>اعتماد: مدير التمريض</div></div>';

    $('printSheet').innerHTML = html;
  }

  /* ---------------- الشيت والتوست ---------------- */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2100);
  }

  function openSheet(title, bodyHTML, actions) {
    $('sheetTitle').textContent = title;
    $('sheetBody').innerHTML = bodyHTML;
    $('sheetActions').innerHTML = actions.map(function (a, idx) {
      return '<button type="button" class="btn ' + (a.primary ? 'btn-primary' : 'btn-ghost') + '" data-sheet="' + idx + '">' + a.label + '</button>';
    }).join('');
    $('sheetActions').__actions = actions;
    $('sheet').hidden = false;
    $('sheetBackdrop').hidden = false;
  }
  function closeSheet() {
    $('sheet').hidden = true;
    $('sheetBackdrop').hidden = true;
  }

  function sheetRow(k, v, cls) {
    return '<div class="sheet-row"><span class="k">' + k + '</span><span class="v ' + (cls || '') + '">' + v + '</span></div>';
  }

  /* ---------------- التبديل ---------------- */
  function clearSelection() {
    var btns = document.querySelectorAll('.cell');
    for (var k = 0; k < btns.length; k++) btns[k].classList.remove('is-sel', 'is-target', 'is-partner');
  }

  function onCellClick(btn) {
    var i = +btn.dataset.i, d = +btn.dataset.d;
    if (!state.sel) {
      state.sel = { i: i, d: d };
      markSelection();
      toast('دوسي على الوردية التانية عشان تبدّليهم');
      return;
    }
    if (state.sel.i === i && state.sel.d === d) {
      state.sel = null; clearSelection(); return;
    }
    var a = state.sel; state.sel = null; clearSelection();
    doSwap(a, { i: i, d: d });
  }

  function doSwap(a, b) {
    var cfg = state.cfg;
    var vA = state.assign[a.i][a.d], vB = state.assign[b.i][b.d];
    if (vA === vB) { toast('نفس الوردية، مفيش حاجة تتبدل'); return; }
    var before = metrics(), beforeV = errs().map(function (x) { return x.text; });
    state.hist.push(R.clone(state.assign));
    if (state.hist.length > 20) state.hist.shift();
    state.assign = R.swapCells(state.assign, a, b);
    var after = metrics(), afterV = errs();
    renderAll();
    animate([a, b]);

    var newV = afterV.filter(function (x) { return beforeV.indexOf(x.text) < 0; });
    var nameA = cfg.names[a.i] || '—', nameB = cfg.names[b.i] || '—';
    var body = '<div class="swap-line"><span class="pill" style="background:var(--primary-soft);color:var(--primary-2)">' +
      esc(nameA) + ' · ' + R.DAYS[a.d] + ' · ' + (vA ? R.SHIFTS[vA - 1] : 'راحة') + '</span>' +
      '<span class="arrow">⇄</span><span class="pill" style="background:var(--gold-soft);color:var(--gold)">' +
      esc(nameB) + ' · ' + R.DAYS[b.d] + ' · ' + (vB ? R.SHIFTS[vB - 1] : 'راحة') + '</span></div>';

    body += sheetRow('التغطية', after.uncovered ? 'ناقصة ' + fmt(after.uncovered) + ' وردية' : 'زي ما هي، كل وردية مغطاة', after.uncovered ? 'bad' : 'ok');
    if (afterV.length === 0) body += sheetRow('القواعد', 'كل القواعد متحققة', 'ok');
    else {
      var list = afterV.slice(0, 4).map(function (x) { return '• ' + esc(x.text); }).join('<br>');
      body += sheetRow('القواعد', (newV.length ? '<b>مخالفة جديدة:</b><br>' : '') + list, 'bad');
    }
    body += sheetRow('الليالي', before.nights.min + '–' + before.nights.max + ' ← ' + after.nights.min + '–' + after.nights.max, after.nights.spread <= before.nights.spread ? 'ok' : 'warn');
    body += sheetRow('الويك إند', before.weekend.min + '–' + before.weekend.max + ' ← ' + after.weekend.min + '–' + after.weekend.max, after.weekend.spread <= before.weekend.spread ? 'ok' : 'warn');
    var dCost = after.cost.total - before.cost.total;
    body += sheetRow('التكلفة', dCost === 0 ? 'زي ما هي' : (dCost > 0 ? '+' : '−') + fmt(Math.abs(dCost)) + ' ج.م', dCost > 0 ? 'warn' : 'ok');
    var dOt = after.overtime - before.overtime;
    body += sheetRow('ورديات إضافية', dOt === 0 ? 'زي ما هي' : (dOt > 0 ? '+' : '−') + Math.abs(dOt), dOt > 0 ? 'bad' : 'ok');

    var rep = after.uncovered ? tryRepair() : null;
    if (rep) {
      body += sheetRow('إصلاح مقترح', repairText(rep) + ' — كده التغطية ترجع كاملة', 'ok');
    }
    var title = after.uncovered ? 'التبديل ساب تغطية ناقصة'
      : afterV.length ? 'التبديل كسر قاعدة من قواعد القسم'
      : 'التبديل حصل وكل القواعد متحققة';
    var actions = [];
    if (rep) actions.push({ label: 'صلّحي التغطية', primary: true, run: function () { applyRepair(rep); } });
    actions.push({ label: 'تراجع', primary: !rep, run: undo });
    actions.push({ label: 'تمام', primary: false, run: closeSheet });
    openSheet(title, body, actions);
  }

  /* إصلاح التغطية: نلاقي أقرب تعديل يرجّع التغطية كاملة مع احترام كل القواعد */
  function tryRepair() {
    var cfg = state.cfg, budget = 600;

    function slots(b, over) {
      var cov = R.coverage(b), out = [], d, s;
      for (d = 0; d < 7; d++) for (s = 0; s < 3; s++) {
        if (over ? cov[d][s] > cfg.demand[d][s] : cov[d][s] < cfg.demand[d][s]) out.push({ d: d, s: s });
      }
      return out;
    }

    function walk(b, acc) {
      if (budget-- <= 0) return null;
      var def = slots(b, false);
      if (!def.length) return R.feasible(cfg, b) ? { assign: b, moves: acc } : null;
      var slot = def[0], sur = slots(b, true);
      for (var q = 0; q < sur.length; q++) {
        for (var i = 0; i < cfg.names.length; i++) {
          if (b[i][sur[q].d] !== sur[q].s + 1) continue;
          var b1 = R.clone(b); b1[i][sur[q].d] = 0;
          for (var j = 0; j < cfg.names.length; j++) {
            if (b1[j][slot.d] !== 0) continue;
            var b2 = R.clone(b1); b2[j][slot.d] = slot.s + 1;
            var r = walk(b2, acc.concat([{ from: i, d2: sur[q].d, s2: sur[q].s + 1, to: j, d1: slot.d, s1: slot.s + 1 }]));
            if (r) return r;
          }
        }
      }
      return null;
    }
    return walk(R.clone(state.assign), []);
  }

  function repairText(rep) {
    var cfg = state.cfg;
    return rep.moves.map(function (mv) {
      return esc(cfg.names[mv.from]) + ' تسيب ' + R.DAYS[mv.d2] + ' ' + R.SHIFTS[mv.s2 - 1] +
        ' · ' + esc(cfg.names[mv.to]) + ' تاخد ' + R.DAYS[mv.d1] + ' ' + R.SHIFTS[mv.s1 - 1];
    }).join('<br>');
  }

  function applyRepair(rep) {
    state.hist.push(R.clone(state.assign));
    state.assign = rep.assign;
    renderAll();
    closeSheet();
    toast('التغطية رجعت كاملة');
  }

  function animate(cells) {
    cells.forEach(function (c) {
      var b = document.querySelector('.cell[data-i="' + c.i + '"][data-d="' + c.d + '"]');
      if (b) { b.classList.add('just-changed'); setTimeout(function () { b.classList.remove('just-changed'); }, 500); }
    });
  }

  function undo() {
    if (!state.hist.length) { closeSheet(); return; }
    state.assign = state.hist.pop();
    closeSheet();
    renderAll();
    toast('رجعت الورديات زي ما كانت');
  }

  /* ---------------- الرسم الكلي ---------------- */
  function renderAll() {
    renderTop(); renderKPIs(); renderAlerts(); renderDemand(); renderRoster();
    renderFair(); renderCompare(); renderTeam(); renderRules(); renderModel();
    var dates = weekDates();
    $('footLine').innerHTML = esc(state.cfg.ward) + ' · أسبوع ' + (dates ? dates[0].label + ' ← ' + dates[6].label : '') +
      '<br>كل التعديلات بتتحفظ على الجهاز ده، والجدول بيتحسب في المتصفح في ' + (state.lastMs || '—') + ' مللي ثانية.';
    save();
  }
  function renderLight() {
    renderTop(); renderKPIs(); renderAlerts(); renderRoster(); renderFair(); renderCompare(); save();
  }

  /* ---------------- التعديلات ---------------- */
  function resolveAgain() {
    var ok = solveNow(Date.now() % 99991);
    renderAll();
    toast(ok ? 'ده جدول تاني بنفس القواعد' : 'الأرقام الحالية مش ممكنة');
  }

  function stepRule(key, step) {
    var cfg = state.cfg;
    var limits = { maxShifts: [1, 7], maxNights: [0, 7], maxConsecutive: [2, 7], contractShifts: [1, 7] };
    var lim = limits[key] || [0, 99];
    var v = cfg[key] + step;
    if (v < lim[0] || v > lim[1]) return;
    cfg[key] = v;
    solveNow();
    renderAll();
  }

  function addNurse() {
    state.cfg.names.push('ممرضة ' + (state.cfg.names.length + 1));
    solveNow();
    renderAll();
    toast('اتضافت ممرضة والجدول اتظبط من جديد');
    var inputs = document.querySelectorAll('.team-row input');
    if (inputs.length) { inputs[inputs.length - 1].focus(); inputs[inputs.length - 1].select(); }
  }

  function removeNurse(i) {
    if (state.cfg.names.length <= 2) { toast('لازم ممرضتين على الأقل'); return; }
    var name = state.cfg.names[i];
    state.cfg.names.splice(i, 1);
    if (state.assign) state.assign.splice(i, 1);
    if (state.computed) state.computed.splice(i, 1);
    solveNow();
    renderAll();
    toast('شيلنا ' + name + ' والجدول اتظبط');
  }

  /* ---------------- الأحداث ---------------- */
  function planningSaturday() {
    var sat = snapSaturday(todayISO());
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sat);
    var s = new Date(+m[1], +m[2] - 1, +m[3]);
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var diff = Math.round((today - s) / 86400000);
    if (diff > 1) s = new Date(s.getTime() + 7 * 86400000);
    return s.getFullYear() + '-' + pad(s.getMonth() + 1) + '-' + pad(s.getDate());
  }

  function wire() {
    document.addEventListener('click', function (e) {
      var cell = e.target.closest ? e.target.closest('.cell') : null;
      if (cell) { onCellClick(cell); return; }
      var rule = e.target.closest ? e.target.closest('[data-rule]') : null;
      if (rule) { stepRule(rule.dataset.rule, +rule.dataset.step); return; }
      var del = e.target.closest ? e.target.closest('[data-del]') : null;
      if (del) { removeNurse(+del.dataset.del); return; }
      var sh = e.target.closest ? e.target.closest('[data-sheet]') : null;
      if (sh) {
        var acts = $('sheetActions').__actions || [];
        var act = acts[+sh.dataset.sheet];
        if (act && act.run) act.run();
        return;
      }
      if (e.target.id === 'sheetBackdrop') closeSheet();
    });

    document.addEventListener('change', function (e) {
      var t = e.target;
      if (t.classList && t.classList.contains('dnum')) {
        var s = +t.dataset.s, d = +t.dataset.d;
        var v = Math.max(0, Math.min(30, parseInt(t.value, 10) || 0));
        state.cfg.demand[d][s] = v;
        var ok = solveNow();
        renderAll();
        if (!ok) toast('الأرقام دي مش ممكنة — شوفي التحذير الأحمر');
        return;
      }
      if (t.id === 'weekStart') {
        var sat = snapSaturday(t.value) || state.cfg.weekStart;
        state.cfg.weekStart = sat;
        renderAll();
        if (t.value !== sat) toast('الأسبوع بيبدأ السبت — ظبطناه على ' + sat);
      }
    });

    document.addEventListener('input', function (e) {
      var t = e.target;
      if (t.dataset && t.dataset.nurse != null) {
        state.cfg.names[+t.dataset.nurse] = t.value;
        var av = t.parentNode.querySelector('.avatar');
        if (av) av.textContent = initial(t.value);
        renderLight();
      } else if (t.id === 'wardName') {
        state.cfg.ward = t.value;
        save();
      }
    });

    $('btnPrint').addEventListener('click', function () { renderPrint(); setTimeout(function () { window.print(); }, 60); });
    $('btnResolve').addEventListener('click', resolveAgain);
    $('btnReset').addEventListener('click', function () {
      if (!state.computed) { resolveAgain(); return; }
      state.assign = R.clone(state.computed);
      state.hist = []; state.sel = null;
      renderAll();
      toast('رجّعنا الجدول المحسوب');
    });
    $('btnUndo').addEventListener('click', undo);
    $('btnAddNurse').addEventListener('click', addNurse);
    window.addEventListener('beforeprint', renderPrint);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { state.sel = null; clearSelection(); closeSheet(); }
    });
  }

  /* ---------------- البداية ---------------- */
  function init() {
    var saved = load();
    if (saved) {
      state.cfg = Object.assign(R.defaultConfig(), saved.cfg);
      state.assign = saved.assign;
      state.computed = saved.computed || R.clone(saved.assign);
      if (!R.violations(state.cfg, state.assign).length) state.stale = false;
    } else {
      state.cfg = R.defaultConfig();
      state.cfg.weekStart = planningSaturday();
      solveNow();
    }
    if (!state.cfg.weekStart) state.cfg.weekStart = planningSaturday();
    state.stale = R.precheck(state.cfg).some(function (p) { return p.level === 'error'; });
    wire();
    renderAll();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
