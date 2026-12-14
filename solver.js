/* ==========================================================================
   جدول ورديات التمريض — solver.js
   منطق بناء الجدول الأسبوعي والتحقق من قواعده.

   التمثيل: assign[i][d] = 0 (راحة) أو 1 (صباحي) أو 2 (مسائي) أو 3 (ليلي)
            i = الممرضة، d = اليوم (0 = السبت … 6 = الجمعة)

   الطريقة: بناء جشع بعدة محاولات (restarts) + بحث محلي (تبديلات)
            وكل حل بيتفحص بقواعد كاملة قبل ما يظهر. مش ضامنين الأمثلية
            العالمية، لكن بنقدر نثبت الحد الأدنى في ثلاث نقاط (تحت).
   ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Roster = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
  var DAY_SHORT = ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];
  var SHIFTS = ['صباحي', 'مسائي', 'ليلي'];
  var SHIFT_LETTER = ['ص', 'م', 'ل'];
  var SHIFT_TIME = ['٧ ص – ٣ م', '٣ م – ١١ م', '١١ م – ٧ ص'];

  function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------- الإعدادات الافتراضية (قسم حقيقي بأرقامه) ---------- */
  function defaultConfig() {
    return {
      ward: 'قسم الباطنة — الدور الثالث',
      beds: 22,
      headNurse: '',
      weekStart: '2026-12-19',
      names: ['هبة', 'منى', 'سارة', 'نورهان', 'أميرة', 'رانيا', 'دعاء', 'إيمان', 'شيماء', 'مروة', 'أسماء'],
      demand: [[3, 2, 2], [3, 2, 2], [3, 2, 2], [3, 2, 2], [3, 2, 2], [3, 2, 2], [3, 2, 2]],
      maxShifts: 5,
      contractShifts: 4,
      maxNights: 3,
      maxConsecutive: 4,
      cost: [250, 280, 340],
      overtimeFactor: 1.5
    };
  }

  function emptyAssign(n) {
    var a = [], i;
    for (i = 0; i < n; i++) a.push([0, 0, 0, 0, 0, 0, 0]);
    return a;
  }

  function clone(a) { return a.map(function (r) { return r.slice(); }); }

  /* ---------- قراءات أساسية ---------- */
  function coverage(a) {
    var n = a.length, cov = [], d, s, i;
    for (d = 0; d < 7; d++) cov.push([0, 0, 0]);
    for (i = 0; i < n; i++) for (d = 0; d < 7; d++) { s = a[i][d]; if (s) cov[d][s - 1]++; }
    return cov;
  }

  function tallies(a) {
    var out = [], i, d;
    for (i = 0; i < a.length; i++) {
      var shifts = 0, nights = 0, weekend = 0, run = 0, maxRun = 0, per = [0, 0, 0];
      for (d = 0; d < 7; d++) {
        var v = a[i][d];
        if (v) {
          shifts++; per[v - 1]++;
          if (v === 3) nights++;
          if (d === 0 || d === 6) weekend++;
          run++; if (run > maxRun) maxRun = run;
        } else run = 0;
      }
      out.push({ shifts: shifts, nights: nights, weekend: weekend, maxRun: maxRun, per: per });
    }
    return out;
  }

  function spread(vals) {
    if (!vals.length) return { min: 0, max: 0, spread: 0, dev: 0 };
    var min = vals[0], max = vals[0], sum = 0, i;
    for (i = 0; i < vals.length; i++) { if (vals[i] < min) min = vals[i]; if (vals[i] > max) max = vals[i]; sum += vals[i]; }
    var dev = 0;
    for (i = 0; i < vals.length; i++) dev += Math.abs(vals[i] * vals.length - sum);
    return { min: min, max: max, spread: max - min, dev: dev, total: sum };
  }

  /* ---------- التكلفة ---------- */
  function costOf(cfg, a) {
    var t = tallies(a), base = 0, premium = 0, overtime = 0, per = [], i, k;
    for (i = 0; i < t.length; i++) {
      var nurseBase = 0, rates = [];
      for (k = 0; k < 3; k++) {
        nurseBase += t[i].per[k] * cfg.cost[k];
        for (var c = 0; c < t[i].per[k]; c++) rates.push(cfg.cost[k]);
      }
      base += nurseBase;
      var ot = Math.max(0, t[i].shifts - cfg.contractShifts);
      overtime += ot;
      rates.sort(function (x, y) { return y - x; });           // الإضافي على أغلى الورديات
      var extra = 0;
      for (k = 0; k < ot && k < rates.length; k++) extra += rates[k] * (cfg.overtimeFactor - 1);
      premium += extra;
      per.push(ot);
    }
    return { base: Math.round(base), premium: Math.round(premium), total: Math.round(base + premium), overtime: overtime, perNurse: per };
  }

  /* ---------- المقاييس ---------- */
  function metrics(cfg, a) {
    var cov = coverage(a), t = tallies(a);
    var uncovered = 0, over = 0, d, s;
    for (d = 0; d < 7; d++) for (s = 0; s < 3; s++) {
      var need = cfg.demand[d][s], got = cov[d][s];
      if (got < need) uncovered += need - got;
      else if (got > need) over += got - need;
    }
    var nights = t.map(function (x) { return x.nights; });
    var weekend = t.map(function (x) { return x.weekend; });
    var loads = t.map(function (x) { return x.shifts; });
    var c = costOf(cfg, a);
    return {
      coverage: cov, tallies: t, uncovered: uncovered, over: over,
      totalShifts: loads.reduce(function (x, y) { return x + y; }, 0),
      overtime: c.overtime, cost: c,
      nights: spread(nights), weekend: spread(weekend), loads: spread(loads),
      nightsRaw: nights, weekendRaw: weekend, loadsRaw: loads
    };
  }

  function objective(cfg, m) {
    return m.uncovered * 100000
      + m.over * 3000
      + m.overtime * 1000
      + m.nights.spread * 220
      + m.weekend.spread * 130
      + m.loads.spread * 70
      + m.nights.dev * 9
      + m.weekend.dev * 5;
  }

  /* ---------- التحقق: القواعد كلها في مكان واحد ---------- */
  function violations(cfg, a) {
    var out = [], N = a.length, i, d;
    var cov = coverage(a);

    for (d = 0; d < 7; d++) for (var s = 0; s < 3; s++) {
      var need = cfg.demand[d][s], got = cov[d][s];
      if (got < need) out.push({ level: 'error', code: 'coverage', day: d, shift: s,
        text: 'تغطية ناقصة: ' + DAYS[d] + ' ' + SHIFTS[s] + ' محتاجة ' + need + ' ومفيش غير ' + got + '.' });
      if (got > need) out.push({ level: 'warn', code: 'over', day: d, shift: s,
        text: 'زيادة في ' + DAYS[d] + ' ' + SHIFTS[s] + ': ' + got + ' ممرضات والمطلوب ' + need + '.' });
    }

    for (i = 0; i < N; i++) {
      var name = cfg.names[i] || ('ممرضة ' + (i + 1));
      var t = tallies([a[i]])[0];
      if (t.shifts > cfg.maxShifts)
        out.push({ level: 'error', code: 'maxShifts', nurse: i,
          text: name + ' عليها ' + t.shifts + ' ورديات في الأسبوع والحد ' + cfg.maxShifts + '.' });
      if (t.nights > cfg.maxNights)
        out.push({ level: 'error', code: 'maxNights', nurse: i,
          text: name + ' عليها ' + t.nights + ' ليالي في الأسبوع والحد ' + cfg.maxNights + '.' });
      if (t.maxRun > cfg.maxConsecutive)
        out.push({ level: 'error', code: 'consecutive', nurse: i,
          text: name + ' شغالة ' + t.maxRun + ' أيام ورا بعض والحد ' + cfg.maxConsecutive + '.' });

      var run = 0;
      for (d = 0; d < 7; d++) {
        var v = a[i][d];
        if (v) {
          if (d > 0 && a[i][d - 1] === 3)
            out.push({ level: 'error', code: 'restAfterNight', nurse: i, day: d,
              text: name + ' مطلوبة ' + DAYS[d] + ' بعد ليلي ' + DAYS[d - 1] + ' — لازم راحة بعد الليلي.' });
          if (v === 1 && d > 0 && a[i][d - 1] === 2)
            out.push({ level: 'error', code: 'morningAfterEvening', nurse: i, day: d,
              text: name + ' مسائي ' + DAYS[d - 1] + ' وصباحي ' + DAYS[d] + ' — مفيش وقت راحة كفاية (٨ ساعات).' });
        }
      }
      // ليليين ورا بعض: الليلي بينتهي ٧ الصبح ومينفعش تبدأ ليلي تاني في نفس اليوم
      for (d = 0; d < 6; d++) {
        if (a[i][d] === 3 && a[i][d + 1] === 3)
          out.push({ level: 'error', code: 'doubleNight', nurse: i, day: d + 1,
            text: name + ' ليلي ' + DAYS[d] + ' وليلي ' + DAYS[d + 1] + ' — لازم راحة بينهم.' });
      }
    }
    return out;
  }

  function feasible(cfg, a) {
    var N = a.length, i, d, s, cov = coverage(a);
    for (d = 0; d < 7; d++) for (s = 0; s < 3; s++) if (cov[d][s] !== cfg.demand[d][s]) return false;
    for (i = 0; i < N; i++) {
      var sh = 0, ng = 0, run = 0;
      for (d = 0; d < 7; d++) {
        var v = a[i][d];
        if (v) {
          sh++; if (v === 3) ng++;
          run++; if (run > cfg.maxConsecutive) return false;
          if (d > 0 && a[i][d - 1] === 3) return false;
          if (v === 1 && d > 0 && a[i][d - 1] === 2) return false;
          if (v === 3 && d < 6 && a[i][d + 1]) return false;
          if (v === 2 && d < 6 && a[i][d + 1] === 1) return false;
        } else run = 0;
      }
      if (sh > cfg.maxShifts) return false;
      if (ng > cfg.maxNights) return false;
    }
    return true;
  }

  /* ---------- فحص الإدخال قبل الحل ---------- */
  function precheck(cfg) {
    var out = [], N = cfg.names.length, d, s, total = 0, nights = 0;
    if (N < 1) out.push({ level: 'error', text: 'مفيش ممرضات في الكشف.' });
    for (d = 0; d < 7; d++) {
      var day = 0;
      for (s = 0; s < 3; s++) {
        var need = cfg.demand[d][s];
        total += need; if (s === 2) nights += need;
        day += need;
        if (need > N) out.push({ level: 'error', text: DAYS[d] + ' ' + SHIFTS[s] + ': مطلوب ' + need + ' ومجموع الكادر ' + N + '.' });
      }
      if (day > N) out.push({ level: 'error', text: DAYS[d] + ' محتاج ' + day + ' ممرضة في نفس اليوم والكادر ' + N + '.' });
    }
    if (total > N * cfg.maxShifts) out.push({ level: 'error', text: 'إجمالي المطلوب ' + total + ' وردية والكادر يقدر على ' + (N * cfg.maxShifts) + ' بالحد الأقصى.' });
    if (nights > N * cfg.maxNights) out.push({ level: 'error', text: 'إجمالي الليالي ' + nights + ' والحد الأقصى للكادر ' + (N * cfg.maxNights) + ' ليلي.' });
    for (d = 0; d < 6; d++) {
      var nextDay = cfg.demand[d + 1][0] + cfg.demand[d + 1][1] + cfg.demand[d + 1][2];
      if (cfg.demand[d][2] + nextDay > N)
        out.push({ level: 'error', text: 'ليلي ' + DAYS[d] + ' (' + cfg.demand[d][2] + ') لازم يرتاح اليوم اللي بعده، فمينفعش يغطّوا ' + nextDay + ' ممرضة في ' + DAYS[d + 1] + '.' });
    }
    if (cfg.maxConsecutive < 2) out.push({ level: 'error', text: 'حد الأيام المتتالية لازم يكون ٢ على الأقل.' });
    if (cfg.contractShifts > cfg.maxShifts) out.push({ level: 'warn', text: 'نصاب الأسبوع أكبر من الحد الأقصى للورديات — كل وردية زيادة هتتحسب إضافي.' });
    return out;
  }

  /* ---------- الحدود الدنيا المثبتة رياضيًا ---------- */
  function lowerBounds(cfg) {
    var N = cfg.names.length, d, s, total = 0, nights = 0, weekend = 0;
    for (d = 0; d < 7; d++) for (s = 0; s < 3; s++) {
      total += cfg.demand[d][s];
      if (s === 2) nights += cfg.demand[d][s];
      if (d === 0 || d === 6) weekend += cfg.demand[d][s];
    }
    var ot = Math.max(0, total - N * cfg.contractShifts);
    // أقل فرق ممكن بين ممرضتين: ٠ لو القسمة مضبوطة، ١ غير كده
    function minSpread(t, cap) {
      if (!N) return 0;
      var q = Math.floor(t / N), r = t % N;
      if (cap && q + (r ? 1 : 0) > cap) return 99;
      return r ? 1 : 0;
    }
    return {
      total: total, nights: nights, weekend: weekend,
      overtime: ot,
      nightSpread: minSpread(nights, cfg.maxNights),
      weekendSpread: minSpread(weekend, null),
      loadSpread: minSpread(total, cfg.maxShifts),
      capacity: N * cfg.maxShifts
    };
  }

  /* ---------- بناء جشع ---------- */
  function orders() {
    var o = [], d, s;
    // ١) يوم ورا يوم، الليلي الأول
    var a1 = []; for (d = 0; d < 7; d++) { a1.push([d, 3]); a1.push([d, 2]); a1.push([d, 1]); }
    // ٢) يوم ورا يوم، الليلي ثم الصباحي ثم المسائي
    var a2 = []; for (d = 0; d < 7; d++) { a2.push([d, 3]); a2.push([d, 1]); a2.push([d, 2]); }
    // ٣) الوردية ورا الوردية: الليالي كلها، ثم المسائي، ثم الصباحي
    var a3 = []; for (s = 3; s >= 1; s--) for (d = 0; d < 7; d++) a3.push([d, s]);
    // ٤) الليالي كلها، ثم الصباحي، ثم المسائي
    var a4 = []; for (d = 0; d < 7; d++) a4.push([d, 3]);
    for (d = 0; d < 7; d++) a4.push([d, 1]);
    for (d = 0; d < 7; d++) a4.push([d, 2]);
    // ٥) يوم ورا يوم لكن الليلي الأول من الآخر (توازن)
    var a5 = []; for (d = 6; d >= 0; d--) { a5.push([d, 3]); a5.push([d, 2]); a5.push([d, 1]); }
    return [a1, a2, a3, a4, a5];
  }

  function runAt(a, i, d) {
    var run = 1, k;
    for (k = d - 1; k >= 0 && a[i][k]; k--) run++;
    for (k = d + 1; k < 7 && a[i][k]; k++) run++;
    return run;
  }

  function weekendAt(a, i, d) {
    if (d !== 0 && d !== 6) return 0;
    var c = 0;
    if (d === 0) { for (var k = 0; k < 7; k++) if (a[i][k] && (k === 0 || k === 6)) c++; }
    else { for (var k2 = 0; k2 < 7; k2++) if (a[i][k2] && (k2 === 0 || k2 === 6)) c++; }
    return c;
  }

  function construct(cfg, rnd, order, relax) {
    var N = cfg.names.length, a = emptyAssign(N), i, d, s, p, k;
    var sh = [], ni = [];
    for (i = 0; i < N; i++) { sh.push(0); ni.push(0); }

    for (p = 0; p < order.length; p++) {
      d = order[p][0]; s = order[p][1];
      var need = cfg.demand[d][s - 1];
      if (!need) continue;
      var cands = [];
      for (i = 0; i < N; i++) {
        if (a[i][d]) continue;
        if (!relax) {
          if (sh[i] >= cfg.maxShifts) continue;
          if (s === 3 && ni[i] >= cfg.maxNights) continue;
          if (d > 0 && a[i][d - 1] === 3) continue;
          if (s === 3 && d < 6 && a[i][d + 1]) continue;
          if (s === 1 && d > 0 && a[i][d - 1] === 2) continue;
          if (s === 2 && d < 6 && a[i][d + 1] === 1) continue;
          if (runAt(a, i, d) > cfg.maxConsecutive) continue;
        }
        cands.push(i);
      }
      if (cands.length < need) return null;
      var scored = cands.map(function (idx) {
        var kk = (s === 3 ? ni[idx] * 120 : 0)
          + sh[idx] * 14
          + (s === 3 ? ni[idx] * 30 : 0)
          + weekendAt(a, idx, d) * 7
          + (runAt(a, idx, d) - 1) * 5
          + rnd() * 11;
        return { i: idx, k: kk };
      });
      scored.sort(function (x, y) { return x.k - y.k; });
      for (k = 0; k < need; k++) {
        i = scored[k].i;
        a[i][d] = s; sh[i]++; if (s === 3) ni[i]++;
      }
    }
    return a;
  }

  /* ---------- بحث محلي: تبديلات وتحويلات تحافظ على التغطية ---------- */
  function improve(cfg, a, budgetMs) {
    var N = a.length, t0 = now(), obj = objective(cfg, metrics(cfg, a));
    var rounds = 0, best;
    while (now() - t0 < budgetMs && rounds < 60) {
      rounds++;
      best = null;
      var bestObj = obj;
      var i, j, d, d2, s, tmp, o2, m;

      // ١) تبديل ورديتين في نفس اليوم بين ممرضتين (التغطية ثابتة)
      for (d = 0; d < 7; d++) for (i = 0; i < N; i++) for (j = i + 1; j < N; j++) {
        if (a[i][d] === a[j][d]) continue;
        tmp = a[i][d]; a[i][d] = a[j][d]; a[j][d] = tmp;
        if (feasible(cfg, a)) {
          o2 = objective(cfg, metrics(cfg, a));
          if (o2 < bestObj - 1e-9) { bestObj = o2; best = { t: 'swap', i: i, j: j, d: d }; }
        }
        tmp = a[i][d]; a[i][d] = a[j][d]; a[j][d] = tmp;
      }

      // ٢) نقل وردية من ممرضة لممرضة راحة في نفس اليوم
      for (d = 0; d < 7; d++) for (i = 0; i < N; i++) {
        if (!a[i][d]) continue;
        for (j = 0; j < N; j++) {
          if (i === j || a[j][d]) continue;
          a[j][d] = a[i][d]; a[i][d] = 0;
          if (feasible(cfg, a)) {
            o2 = objective(cfg, metrics(cfg, a));
            if (o2 < bestObj - 1e-9) { bestObj = o2; best = { t: 'move', i: i, j: j, d: d }; }
          }
          a[i][d] = a[j][d]; a[j][d] = 0;
        }
      }

      // ٣) تبديل ورديتين من نفس النوع بين يومين مختلفين (التغطية ثابتة)
      for (s = 1; s <= 3; s++) for (d = 0; d < 7; d++) for (d2 = d + 1; d2 < 7; d2++) {
        for (i = 0; i < N; i++) {
          if (a[i][d] !== s || a[i][d2]) continue;
          for (j = 0; j < N; j++) {
            if (i === j || a[j][d2] !== s || a[j][d]) continue;
            a[i][d] = 0; a[i][d2] = s; a[j][d2] = 0; a[j][d] = s;
            if (feasible(cfg, a)) {
              o2 = objective(cfg, metrics(cfg, a));
              if (o2 < bestObj - 1e-9) { bestObj = o2; best = { t: 'swapd', i: i, j: j, d: d, d2: d2 }; }
            }
            a[i][d] = s; a[i][d2] = 0; a[j][d2] = s; a[j][d] = 0;
          }
        }
      }

      if (!best) break;
      if (best.t === 'swap') { tmp = a[best.i][best.d]; a[best.i][best.d] = a[best.j][best.d]; a[best.j][best.d] = tmp; }
      else if (best.t === 'move') { a[best.j][best.d] = a[best.i][best.d]; a[best.i][best.d] = 0; }
      else { tmp = a[best.i][best.d]; a[best.i][best.d] = a[best.j][best.d2]; a[best.j][best.d2] = tmp; }
      obj = bestObj;
    }
    return a;
  }

  /* ---------- الحل ---------- */
  function solve(cfg, opts) {
    opts = opts || {};
    var t0 = now(), N = cfg.names.length;
    var pre = precheck(cfg);
    var hasError = pre.some(function (p) { return p.level === 'error'; });
    if (hasError) return { ok: false, assign: null, pre: pre, violations: [], metrics: null, ms: now() - t0 };

    var rnd = mulberry32((opts.seed || 1) >>> 0);
    var ords = orders();
    var restarts = opts.restarts || 90;
    var lb = lowerBounds(cfg);
    var best = null, bestObj = Infinity, tries = 0, r;

    for (r = 0; r < restarts; r++) {
      var a = construct(cfg, rnd, ords[r % ords.length], false);
      if (!a) continue;
      tries++;
      var o = objective(cfg, metrics(cfg, a));
      if (o < bestObj) { bestObj = o; best = a; }
      if (bestObj <= 1e-9) break;
    }

    var relaxed = false;
    if (!best) { best = construct(cfg, rnd, ords[0], true) || emptyAssign(N); relaxed = true; }

    var before = clone(best);
    var improved = improve(cfg, best, opts.budgetMs || 320);
    best = feasible(cfg, improved) ? improved : before;

    var m = metrics(cfg, best);
    var v = violations(cfg, best);
    return {
      ok: v.every(function (x) { return x.level !== 'error'; }),
      assign: best, metrics: m, violations: v, pre: pre, lb: lb,
      ms: Math.round(now() - t0), restarts: tries, relaxed: relaxed
    };
  }

  /* ---------- خطة يدوية للمقارنة ----------
     الطريقة اللي بتتعمل بيها الجداول بالإيد: توزيع بالدور على قايمة
     الممرضات، كل يوم وردية ورا وردية، من غير مراجعة قواعد الراحة والليالي. */
  function naivePlan(cfg) {
    var N = cfg.names.length, a = emptyAssign(N), d, s, k, idx = 0;
    for (d = 0; d < 7; d++) {
      for (s = 1; s <= 3; s++) {
        for (k = 0; k < cfg.demand[d][s - 1]; k++) {
          var guard = 0;
          while (guard++ < N * 2 && a[idx % N][d]) idx++;
          a[idx % N][d] = s;
          idx++;
        }
      }
    }
    return a;
  }

  /* خطة يدوية تانية: كل واحدة تكمّل نفس الوردية (استمرارية) */
  function naiveContinuity(cfg) {
    var N = cfg.names.length, a = emptyAssign(N), d, s, k, i;
    for (d = 0; d < 7; d++) {
      for (s = 1; s <= 3; s++) {
        var placed = 0, guard = 0;
        // ١) اللي شغالة نفس الوردية امبارح
        for (i = 0; i < N && placed < cfg.demand[d][s - 1]; i++) {
          if (a[i][d]) continue;
          if (d > 0 && a[i][d - 1] === s) { a[i][d] = s; placed++; }
        }
        // ٢) أقل عدد ورديات
        while (placed < cfg.demand[d][s - 1] && guard++ < 200) {
          var pick = -1, bestLoad = 99;
          for (i = 0; i < N; i++) {
            if (a[i][d]) continue;
            var load = 0; for (k = 0; k < 7; k++) if (a[i][k]) load++;
            if (load < bestLoad) { bestLoad = load; pick = i; }
          }
          if (pick < 0) break;
          a[pick][d] = s; placed++;
        }
      }
    }
    return a;
  }

  function swapCells(a, x, y) {
    var b = clone(a);
    var t = b[x.i][x.d]; b[x.i][x.d] = b[y.i][y.d]; b[y.i][y.d] = t;
    return b;
  }

  function fmtMoney(n) { return Math.round(n).toLocaleString('en-US'); }

  return {
    DAYS: DAYS, DAY_SHORT: DAY_SHORT, SHIFTS: SHIFTS, SHIFT_LETTER: SHIFT_LETTER, SHIFT_TIME: SHIFT_TIME,
    defaultConfig: defaultConfig, emptyAssign: emptyAssign, clone: clone,
    coverage: coverage, tallies: tallies, metrics: metrics, costOf: costOf, objective: objective,
    violations: violations, feasible: feasible, precheck: precheck, lowerBounds: lowerBounds,
    solve: solve, _construct: construct, _orders: orders, _improve: improve, naivePlan: naivePlan, naiveContinuity: naiveContinuity, swapCells: swapCells,
    fmtMoney: fmtMoney, mulberry32: mulberry32
  };
});
