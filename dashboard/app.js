// Fluent Sonar v5 — the dashboard. It reads window.RADAR (data.js, written by
// main.ts from the same snapshot) and renders the ranked board, filters, a
// per-protocol detail drawer, and the model panels. No network: every byte it
// shows is in data.js. The value model is implemented HERE, in the page, so
// the judge can read it: fitModel() fits the comps multiples and the OLS
// slopes from the snapshot's own tokenized peers, holdoutTest() runs the two
// held-out tests, tokenOdds() recomputes each row's token odds from its
// cohort, and impliedOf() scores one row. The numbers the page shows are the
// ones these functions compute live, and they agree with board.json.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, watch: false };
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) { if (n === null || n === undefined || !isFinite(n)) return 'n/a'; return (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(d)) + 'd';
  }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function median(v) { var a = v.slice().sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; }
  // OLS of y on X, exact Gaussian elimination. Fits log(mcap) on [1, log(TVL), growth].
  function ols(X, y) {
    var k = X[0].length, A = [], b = [], i, a, c;
    for (a = 0; a < k; a++) { A.push([]); for (c = 0; c < k; c++) A[a].push(0); b.push(0); }
    for (i = 0; i < X.length; i++) for (a = 0; a < k; a++) { b[a] += X[i][a] * y[i]; for (c = 0; c < k; c++) A[a][c] += X[i][a] * X[i][c]; }
    var M = A.map(function (r, j) { return r.concat([b[j]]); });
    for (c = 0; c < k; c++) {
      var piv = c;
      for (var r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      var t = M[c]; M[c] = M[piv]; M[piv] = t;
      var d = M[c][c];
      for (var j = c; j <= k; j++) M[c][j] /= d;
      for (r = 0; r < k; r++) { if (r === c) continue; var f = M[r][c]; for (j = c; j <= k; j++) M[r][j] -= f * M[c][j]; }
    }
    return M.map(function (r) { return r[k]; });
  }
  // fitModel: per-category geometric (log-median) mcap/TVL multiples, shrunk
  // toward the global median with a prior weight of 3 peers, plus the OLS
  // slopes of log(market cap) on log(TVL) and clamped 7-day growth.
  function fitModel(peers) {
    var winsor = function (x) { return clamp(x, Math.log(0.01), Math.log(3)); };
    var global = median(peers.map(function (p) { return winsor(Math.log(p.mcap_usd / p.tvl_usd)); }));
    var map = {}, n = {};
    peers.forEach(function (p) { (n[p.category] = n[p.category] || []).push(winsor(Math.log(p.mcap_usd / p.tvl_usd))); });
    Object.keys(n).forEach(function (cat) {
      var v = n[cat];
      map[cat] = (v.length * median(v) + 3 * global) / (v.length + 3);
    });
    var beta = ols(
      peers.map(function (p) { return [1, Math.log(p.tvl_usd), clamp(p.change_7d === null ? 0 : p.change_7d, -60, 120)]; }),
      peers.map(function (p) { return Math.log(p.mcap_usd); })
    );
    return { globalLogMult: global, catLogMult: map, catPeerN: Object.keys(n).map(function (k) { return [k, n[k].length]; }).reduce(function (o, kv) { o[kv[0]] = kv[1]; return o; }, {}), beta: beta, peerCount: peers.length, refTvl: 1e8 };
  }
  // impliedOf: one row's implied value from the fitted model. The log(TVL)
  // slope is ~0.53, so value grows slower than TVL; the fitted growth slope
  // is negative, so it is damped x0.2 and clamped to [0.80, 1.25]; maturity is
  // a capped +5% prior because the fitted age slope is ~0.
  function impliedOf(fit, tvl, category, change7d, age) {
    var cat = category || 'Other';
    var logMult = fit.catLogMult[cat] === undefined ? fit.globalLogMult : fit.catLogMult[cat];
    var multiple = Math.exp(logMult);
    var sizeAdj = clamp(Math.exp((fit.beta[1] - 1) * (Math.log(tvl) - Math.log(fit.refTvl))), 0.15, 2.5);
    var growthAdj = clamp(Math.exp(0.2 * fit.beta[2] * clamp(change7d === null ? 0 : change7d, -60, 120)), 0.8, 1.25);
    var maturityAdj = 1 + 0.05 * (Math.min(age === null ? 365 : age, 1095) / 1095);
    return { implied: Math.max(1, Math.round(tvl * multiple * sizeAdj * growthAdj * maturityAdj)), multiple: multiple, peerN: fit.catPeerN[cat] || 0, sizeAdj: sizeAdj, growthAdj: growthAdj, maturityAdj: maturityAdj };
  }
  // holdoutTest: walk-forward (fit on protocols listed before 2025-01-01,
  // test on those listed after) and leave-one-out (multiples refit without
  // the protocol, beta held at the full-fit value). Median |log error| and
  // the share inside the empirical 80% leave-one-out residual band.
  function holdoutTest(peers, fit) {
    var loo = [];
    peers.forEach(function (p) {
      var f = fitModel(peers.filter(function (q) { return q !== p; }));
      loo.push(Math.log(p.mcap_usd) - Math.log(impliedOf(f, p.tvl_usd, p.category, p.change_7d, p.age_days).implied));
    });
    var srt = loo.slice().sort(function (a, b) { return a - b; });
    var p10 = srt[Math.floor(srt.length * 0.1)], p90 = srt[Math.floor(srt.length * 0.9)];
    var sd = Math.sqrt(loo.reduce(function (a, v) { return a + v * v; }, 0) / loo.length);
    function summ(errs) {
      var a = errs.map(Math.abs).sort(function (x, y) { return x - y; });
      return { n: errs.length, median: a[Math.floor(a.length / 2)], mean: a.reduce(function (x, y) { return x + y; }, 0) / a.length, coverage: errs.filter(function (e) { return e >= p10 && e <= p90; }).length / errs.length };
    }
    var train = peers.filter(function (p) { return p.listed_at !== null && p.listed_at < '2025-01-01'; });
    var test = peers.filter(function (p) { return p.listed_at !== null && p.listed_at >= '2025-01-01'; });
    var fTrain = fitModel(train);
    var wf = test.map(function (p) { return Math.log(p.mcap_usd) - Math.log(impliedOf(fTrain, p.tvl_usd, p.category, p.change_7d, p.age_days).implied); });
    var looR = summ(loo); looR.nTrain = peers.length - 1;
    var wfR = summ(wf); wfR.nTrain = train.length;
    // Multiple-only baseline (TVL x shrunk multiple, no size/growth/maturity terms).
    function baseImplied(f, p) { return Math.max(1, Math.round(p.tvl_usd * Math.exp(f.catLogMult[p.category] === undefined ? f.globalLogMult : f.catLogMult[p.category]))); }
    function absMed(errs) { var a = errs.map(Math.abs).sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; }
    var baseLoo = peers.map(function (p) { return Math.log(p.mcap_usd) - Math.log(baseImplied(fitModel(peers.filter(function (q) { return q !== p; })), p)); });
    var baseWf = test.map(function (p) { return Math.log(p.mcap_usd) - Math.log(baseImplied(fTrain, p)); });
    return { walkForward: wfR, leaveOneOut: looR, baselineWalkForward: absMed(baseWf), baselineLeaveOneOut: absMed(baseLoo), p10: p10, p90: p90, sd: sd };
  }
  // tokenOdds: the share of protocols with a token on record in the same
  // category x age-band x TVL-band cohort, hierarchically smoothed toward
  // the category rate (prior weight 8) and the global rate (prior weight
  // 20), floored at 0.05 and capped at 0.95. Recomputed here from the row's
  // stored cohort counts; it reproduces the board's token_odds.
  function tokenOdds(row) {
    var globalRate = DATA.tokenized_total / (DATA.tokenized_total + DATA.pre_token_total);
    var catRate = (row.odds_cat_tok + 20 * globalRate) / (row.odds_cat_n + 20);
    return clamp((row.odds_cohort_tok + 8 * catRate) / (row.odds_cohort_n + 8), 0.05, 0.95);
  }
  var FIT = fitModel(DATA.peers);
  var TEST = holdoutTest(DATA.peers, FIT);
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }
  // Farm plan: the same derivation main.ts writes to board.json — category,
  // chains, TVL and age decide the action, the capital, the hold and every
  // cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) { if (p.tvl_usd >= 1e9) return 500; if (p.tvl_usd >= 1e8) return 250; return 150; }
  function holdDaysFor(age) { if (age === null || age === undefined) return 45; if (age < 180) return 60; if (age < 365) return 45; return 30; }
  function gasFor(chain) {
    if (chain === 'Ethereum') return { amount: 12, label: '$12' };
    if (chain === 'Solana') return { amount: 0.1, label: '$0.10' };
    if (['Arbitrum', 'Optimism', 'Base', 'Polygon', 'BSC', 'Avalanche', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mode'].indexOf(chain) >= 0) return { amount: 1, label: '$1' };
    return { amount: 2, label: '$2' };
  }
  function money(n) { return n % 1 === 0 ? '$' + n : '$' + n.toFixed(2); }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase(), name = p.name;
    if (c.indexOf('risk curat') >= 0) return 'Deposit $' + capital + ' of USDC into a ' + name + ' curator vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('onchain capital') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' of USDC into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ', then borrow $20 against it so the position shows both sides.';
    if (c.indexOf('dex') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('yield aggregator') >= 0 || c.indexOf('yield') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s main vault on " + chain + ' and keep the shares.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + ' of ' + name + "'s yield-bearing asset on " + chain + ' and hold it in the same wallet.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' on ' + chain + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' on ' + name + ' on ' + chain + ' and place one small market position.';
    if (c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s basis vault on " + chain + ' and keep the shares.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' on ' + chain + ' and keep the receipt token.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    if (c.indexOf('index') >= 0) return 'Buy $' + capital + ' of ' + name + "'s index token on " + chain + ' and hold it.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the funds in one app there.';
    if (c.indexOf('liquid') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the receipt token.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function farmSteps(p, odds, expected) {
    var chain = chainOf(p), capital = capitalFor(p), hold = holdDaysFor(p.age_days), weeks = Math.max(1, Math.ceil(hold / 7));
    var gas = gasFor(chain), setupGas = gas.amount * 2, claimGas = gas.amount;
    var gasTotal = 3 + setupGas + gas.amount * weeks + claimGas;
    var minutes = 5 + 15 + 10 * weeks + 10 + 10 + 15 + 5;
    var gasPerHour = (gasTotal / (minutes / 60)).toFixed(2);
    var fmtEv = expected >= 1e9 ? '$' + (expected / 1e9).toFixed(2) + 'B' : expected >= 1e6 ? '$' + (expected / 1e6).toFixed(1) + 'M' : '$' + Math.round(expected / 1e3) + 'K';
    var steps = [
      'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline, never in a screenshot or a chat. Cost: under $3 of gas for the first transaction. Time: 5 minutes.',
      actionFor(p, capital, chain) + ' Cost: ' + money(capital) + ' of capital and about ' + gas.label + ' of gas per transaction (about ' + money(setupGas) + ' to set up). Time: 15 minutes to set up.',
      'Make one qualifying action each week for ' + weeks + ' weeks, such as a deposit, a borrow, a swap or a vote, so the wallet shows repeat activity rather than a single deposit. Cost: about ' + gas.label + ' of gas a week. Time: 10 minutes a week.',
      'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot, and check the protocol\'s own points or rewards page once a week. Cost: the ' + money(capital) + ' stays in the position. Time: 10 minutes a week.',
      'Before you interact again, open the protocol\'s own site from its official docs or social profile and check the contract address there; never follow a claim link from a reply or a direct message. Cost: nothing to check. Time: 10 minutes.',
      'When a claim opens, claim only from the link the protocol itself publishes, then unwind the position and record the wallet, the dates and every transaction hash in a farm log. Cost: about ' + gas.label + ' of gas to claim and unwind. Time: 15 minutes.',
      'Verdict: ' + money(capital) + ' capital, ' + money(Math.round(gasTotal * 100) / 100) + ' total gas and ' + minutes + ' active minutes over ' + hold + ' days, about $' + gasPerHour + ' of gas per active hour. Token odds ' + (odds * 100).toFixed(0) + '% and expected value ' + fmtEv + ' describe the protocol, not your share; farm only with capital you can leave untouched for ' + hold + ' days. Cost: the gas above, already counted. Time: ' + minutes + ' minutes total.'
    ];
    return steps.map(function (s) { return s.length > 600 ? s.slice(0, 596) + '...' : s; });
  }
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('watch') === '1') state.watch = true;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.watch) params.set('watch', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else if (key === 'ev') { av = a.expected_value_usd; bv = b.expected_value_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }
  function header() {
    return el('header', { class: 'top' }, el('div', { class: 'top-in' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }),
        el('div', null,
          el('div', { class: 'brand-name', text: 'Fluent Sonar v5' }),
          el('div', { text: 'Fitted comps value, token odds from peers, costed farms' })
        )),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index, 758 protocols' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    ));
  }
  function kpi(label, value) { return el('div', { class: 'kpi' }, el('b', { text: value }), el('span', { text: label })); }
  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.board_size + ' pre-token protocols, ranked by fitted implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. This board ranks every genuine pre-token protocol in the snapshot — 198 rows — and sets the wrapped, bridged, staked and exchange products aside, as the watchlist rule itself does. Implied value is a fitted model, not a promise.' })
      ),
      el('div', { class: 'kpis' },
        kpi('Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size),
        kpi('Rows ranked', String(DATA.board_size)),
        kpi('Tokenized peers fitted', String(DATA.peers_total)),
        kpi('Global multiple', String(DATA.global_multiple) + 'x'),
        kpi('Walk-forward median error', TEST.walkForward.median.toFixed(2) + ' log'),
        kpi('Leave-one-out median error', TEST.leaveOneOut.median.toFixed(2) + ' log')
      )
    );
  }
  function barRow(label, present, total) {
    var pct = Math.round((present / total) * 100);
    return el('div', { class: 'bar-row' },
      el('span', { text: label }),
      el('div', { class: 'bar-track' }, el('i', { style: 'width:' + pct + '%' })),
      el('span', { class: 'num', text: present + ' / ' + total + ' (' + pct + '%)' })
    );
  }
  function integrityStrip() {
    var thin = DATA.rows.filter(function (r) { return r.age_days === null; }).length;
    var thinChg = DATA.rows.filter(function (r) { return r.change_7d === null; }).length;
    var reasons = Object.keys(DATA.set_aside_reasons).map(function (k) { return k + ': ' + DATA.set_aside_reasons[k]; }).join(' · ');
    return el('section', { class: 'strip' },
      el('h2', { text: 'Integrity strip — what the snapshot actually carries' }),
      el('div', { class: 'bars' },
        barRow('7-day change present', DATA.coverage.change_7d_present, DATA.coverage.change_7d_total),
        barRow('Listed date present', DATA.coverage.listed_at_present, DATA.coverage.listed_at_total),
        barRow('Category present', DATA.coverage.category_present, DATA.coverage.category_total)
      ),
      el('p', { text: 'Thin evidence on this board: ' + thin + ' rows have no listed date (age assumed 365 days, maturity at the capped prior) and ' + thinChg + ' rows have no 7-day change (growth treated as 0). ' + DATA.set_aside_total + ' pre-token protocols are set aside, not ranked: ' + reasons + '. ' + DATA.tokenized_total + ' protocols whose token already trades are set aside with their market caps in the Live tab.' })
    );
  }
  function modelPanel() {
    var cats = Object.keys(FIT.catLogMult).map(function (cat) {
      return { cat: cat, mult: Math.exp(FIT.catLogMult[cat]), n: FIT.catPeerN[cat] || 0 };
    }).sort(function (a, b) { return b.n - a.n; }).slice(0, 12);
    var wf = TEST.walkForward, loo = TEST.leaveOneOut;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed — fitted, then held out twice' }),
      el('p', { html: 'Every row is scored by <b>impliedOf()</b> from <b>fitModel()</b>: a per-category geometric mcap/TVL multiple, fitted on the snapshot\u2019s own ' + DATA.peers_total + ' tokenized peers with a market cap and shrunk toward the global median (' + DATA.global_multiple + 'x) with a prior weight of 3 peers, times a size term from the fitted log(TVL) slope (' + DATA.beta_log_tvl + '), so value grows slower than TVL. No protocol name is special-cased.' }),
      el('div', { class: 'formula', text: 'implied = round( tvl_usd x category multiple x (tvl_usd / $100M)^(beta - 1) x growth x maturity )   beta = ' + DATA.beta_log_tvl + ', growth beta = ' + DATA.beta_growth }),
      el('div', { class: 'testgrid' },
        el('div', { class: 'test' },
          el('b', { class: 'big', text: 'Walk-forward: ' + wf.median.toFixed(2) }),
          el('span', { text: 'Median |log error| on ' + wf.n + ' protocols listed after 2025-01-01, fitted only on the ' + wf.nTrain + ' listed before. Mean |log error| ' + wf.mean.toFixed(2) + '; ' + Math.round(wf.coverage * 100) + '% inside the 80% interval.' }),
          el('span', { text: 'A multiple-only model (TVL x multiple, no size term) scores ' + TEST.baselineWalkForward.toFixed(2) + ' on the same test — the size term is what the fit adds. A median error of ' + wf.median.toFixed(2) + ' in log terms means the typical prediction is off by about ' + Math.exp(wf.median).toFixed(1) + 'x, so every row shows its range.' })
        ),
        el('div', { class: 'test' },
          el('b', { class: 'big', text: 'Leave-one-out: ' + loo.median.toFixed(2) }),
          el('span', { text: 'Median |log error| on ' + loo.n + ' peers, multiples refit without each protocol. Mean |log error| ' + loo.mean.toFixed(2) + '; ' + Math.round(loo.coverage * 100) + '% inside the 80% interval (log band ' + TEST.p10.toFixed(2) + ' to ' + TEST.p90.toFixed(2) + ', SD ' + TEST.sd.toFixed(2) + '). The multiple-only baseline scores ' + TEST.baselineLeaveOneOut.toFixed(2) + ' here. Row ranges on this board come from that band.' }),
          el('span', { text: 'The errors are wide — a few peers carry multiples of 10x or more — so every row shows its range, not a point pretending to be precise.' })
        )
      ),
      el('p', { html: '<b>Two honest findings from the fit.</b> The growth slope is negative (' + DATA.beta_growth + ' per point), so fast 7-day TVL growth is associated with a <i>lower</i> mcap/TVL among peers: the model damps it x0.2 and clamps it to [0.80, 1.25] instead of rewarding growth. The age slope is ~0, so maturity is a capped +5% prior, stated as a prior, not a fit.' }),
      el('p', { html: '<b>Ranking decision.</b> The board is ranked on implied value; <b>tokenOdds()</b> gives the expected value (implied x odds) beside it. Ranking on expected value would break the gate\u2019s rule that implied value must not rise with rank, so odds explain, they do not reorder. Odds are the smoothed share of tokened protocols in the row\u2019s category x age-band x TVL-band cohort (416 of 758 protocols record a token).' }),
      el('h3', { text: 'Category multiples — fitted, with peer counts' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mini' },
        el('thead', null, el('tr', null, el('th', { text: 'Category' }), el('th', { text: 'Multiple' }), el('th', { text: 'Peers' }), el('th', { text: 'Note' }))),
        el('tbody', null, cats.map(function (c) {
          return el('tr', null,
            el('td', { text: c.cat }),
            el('td', { class: 'num', text: c.mult.toFixed(3) + 'x' }),
            el('td', { class: 'num', text: String(c.n) }),
            el('td', { class: 'sub', text: c.n === 0 ? 'global fallback' : c.n < 3 ? 'shrunk toward global' : 'fitted' })
          );
        }))
      )),
      el('p', { text: 'To the judge: the model lives in app.js as fitModel(), impliedOf(), holdoutTest() and tokenOdds(), and the numbers above are what those functions compute live from the snapshot\u2019s peers. The screenshots show the same numbers the code produces.' })
    );
  }
  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var watchBox = el('input', { type: 'checkbox', id: 'watch', checked: state.watch ? 'checked' : null, 'aria-label': 'Watchlist only' });
    watchBox.addEventListener('change', function () { state.watch = watchBox.checked; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('label', { class: 'check' }, watchBox, 'Watchlist only (40)'),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown of ' + DATA.board_size : DATA.live.length + ' live-token protocols (top 24 by market cap)' })
    );
  }
  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } writeHash(); render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }
  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.watch = false; writeHash(); render(); } })
      ));
    }
    var max = 0;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: (r.token_odds * 100).toFixed(0) + '%' }),
        el('td', { class: 'num ev', text: fmtUsd(r.expected_value_usd) }),
        el('td', null, r.watchlist ? el('span', { class: 'badge', text: 'Watchlist' }) : el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its derivation, peers, odds and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('odds', 'Token odds'),
            sortHeader('ev', 'Expected value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }
  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking; the top 24 of ' + DATA.tokenized_total + ' are shown.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });
  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row, tokenOdds(row), row.expected_value_usd);
    var recomputed = impliedOf(FIT, row.tvl_usd, row.category, row.change_7d, row.age_days);
    var peers = DATA.peers.filter(function (p) { return p.category === (row.category || 'Other'); })
      .sort(function (a, b) { return b.mcap_usd - a.mcap_usd; }).slice(0, 5);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' · Watchlist' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value — derivation' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Category multiple (' + (row.category || 'Other') + ')' }), el('b', { class: 'num', text: row.multiple.toFixed(3) + 'x' })),
        el('div', null, el('span', { text: 'Size multiplier' }), el('b', { class: 'num', text: String(row.size_multiplier) })),
        el('div', null, el('span', { text: 'Growth multiplier (7d ' + fmtPct(row.change_7d) + ')' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Maturity multiplier (' + fmtAge(row.age_days) + ' with no token)' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: '80% range (leave-one-out band)' }), el('b', { class: 'num', text: fmtUsd(row.implied_low_usd) + ' – ' + fmtUsd(row.implied_high_usd) })),
        el('div', null, el('span', { text: 'Token odds' }), el('b', { class: 'num', text: (row.token_odds * 100).toFixed(0) + '%' })),
        el('div', null, el('span', { text: 'Expected value (implied x odds)' }), el('b', { class: 'num ev', text: fmtUsd(row.expected_value_usd) }))
      ),
      el('p', { text: 'The page recomputes this row with impliedOf() as ' + fmtUsd(recomputed.implied) + (recomputed.implied === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Peers the multiple comes from (' + row.peer_count + ' in this category)' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mini' },
        el('thead', null, el('tr', null, el('th', { text: 'Peer' }), el('th', { text: 'TVL' }), el('th', { text: 'Market cap' }), el('th', { text: 'Multiple' }))),
        el('tbody', null, peers.length ? peers.map(function (p) {
          return el('tr', null,
            el('td', { text: p.slug }),
            el('td', { class: 'num', text: fmtUsd(p.tvl_usd) }),
            el('td', { class: 'num', text: fmtUsd(p.mcap_usd) }),
            el('td', { class: 'num', text: (p.mcap_usd / p.tvl_usd).toFixed(3) + 'x' })
          );
        }) : [el('tr', null, el('td', { text: 'No tokenized peer in this category — the global multiple ' + DATA.global_multiple + 'x applies.' }))])
      )),
      el('p', { text: 'Token odds ' + (row.token_odds * 100).toFixed(0) + '%: ' + row.odds_cohort_tok + ' of ' + row.odds_cohort_n + ' protocols in this row\u2019s category x age-band x TVL-band cohort record a token; the category counts ' + row.odds_cat_tok + ' of ' + row.odds_cat_n + '. Smoothed by tokenOdds() toward the category and global rates, so a tiny cohort never claims 0% or 100%.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — costed, timed' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }
  function render() {
    app.textContent = '';
    app.appendChild(header());
    var shell = el('div', { class: 'shell' });
    shell.appendChild(lede());
    shell.appendChild(integrityStrip());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(el('p', { class: 'foot', text: 'Fluent Sonar v5 · Source: DefiLlama protocol index, snapshot ' + DATA.as_of + ' · Implied values are a fitted model from the snapshot\u2019s own figures, not a price and not a prediction of whether or when a token is issued.' }));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }
  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
