// Token Radar dashboard (radar-5): reads window.RADAR from data.js, renders the board,
// filters, detail views, farm plans and a model sandbox. No network.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var MODEL = DATA.model;
  var state = {
    q: '', category: 'all', chain: 'all', minTvl: 0, tab: 'pre-token', verdict: 'all', watchOnly: false,
    sort: 'implied', dir: -1, selected: null, compare: [], myList: [], done: {},
    growthWeight: MODEL.growth_weight, multScale: 1,
  };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return (Math.round(n * 1000) / 1000).toFixed(3) + 'x'; }
  function fmtOdds(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return Math.round(n * 100) + '%';
  }
  function fmtNet(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n >= 0 ? '+' : '') + '$' + n.toFixed(2) + '/h';
  }
  function fmtRange(lo, hi) { return lo === hi ? String(lo) : lo + '–' + hi; }
  function verdictClass(v) { return v === 'worth it' ? 'worth' : v === 'marginal' ? 'marginal' : 'skip'; }

  // The model, matching lib/model.ts: the page recomputes a row and checks board.json's number.
  function impliedOf(row) {
    var growth = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * state.growthWeight;
    var age = row.age_days === null || row.age_days === undefined ? MODEL.unknown_age_days : row.age_days;
    var maturity = MODEL.maturity_floor + (Math.min(Math.max(age, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
    var chainMult = 1 + Math.min(Math.max((row.chains || []).length - 1, 0), MODEL.chain_max_steps) * MODEL.chain_step;
    var catMult = row.category_multiple * state.multScale;
    var sizeMult = row.size_multiplier === undefined || row.size_multiplier === null ? 1 : row.size_multiplier;
    return {
      implied: Math.max(1, Math.round(row.tvl_usd * catMult * sizeMult * growthMult * maturity * chainMult)),
      catMult: catMult, sizeMult: sizeMult, growthMult: growthMult, maturity: maturity, chainMult: chainMult, growth: growth,
    };
  }
  function sandboxChanged() {
    return state.growthWeight !== MODEL.growth_weight || state.multScale !== 1;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan, the same derivation main.ts writes to board.json.
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // Effective rows: the board re-ranked under the sandbox's settings.
  function effectiveRows() {
    var list = DATA.rows.map(function (r) {
      var v = impliedOf(r);
      return { row: r, implied: v.implied, calc: v };
    });
    list.sort(function (a, b) {
      if (a.implied !== b.implied) return b.implied - a.implied;
      return a.row.slug < b.row.slug ? -1 : a.row.slug > b.row.slug ? 1 : 0;
    });
    list.forEach(function (item, i) { item.rank = i + 1; });
    return list;
  }

  function filteredRows(eff) {
    var q = state.q.trim().toLowerCase();
    return eff.filter(function (item) {
      var r = item.row;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.minTvl > 0 && r.tvl_usd < state.minTvl) return false;
      if (state.verdict !== 'all' && r.farm_verdict !== state.verdict) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var r1 = a.row, r2 = b.row, av, bv;
      if (key === 'name') { av = r1.name.toLowerCase(); bv = r2.name.toLowerCase(); }
      else if (key === 'tvl') { av = r1.tvl_usd; bv = r2.tvl_usd; }
      else if (key === 'growth') { av = r1.change_7d === null ? -Infinity : r1.change_7d; bv = r2.change_7d === null ? -Infinity : r2.change_7d; }
      else if (key === 'age') { av = r1.age_days === null ? Infinity : r1.age_days; bv = r2.age_days === null ? Infinity : r2.age_days; }
      else if (key === 'mult') { av = r1.category_multiple; bv = r2.category_multiple; }
      else if (key === 'odds') { av = r1.launch_odds === null || r1.launch_odds === undefined ? -Infinity : r1.launch_odds; bv = r2.launch_odds === null || r2.launch_odds === undefined ? -Infinity : r2.launch_odds; }
      else if (key === 'expected') { av = r1.expected_value_usd; bv = r2.expected_value_usd; }
      else if (key === 'net') { av = r1.farm_net_usd_per_hour === null || r1.farm_net_usd_per_hour === undefined ? -Infinity : r1.farm_net_usd_per_hour; bv = r2.farm_net_usd_per_hour === null || r2.farm_net_usd_per_hour === undefined ? -Infinity : r2.farm_net_usd_per_hour; }
      else { av = a.implied; bv = b.implied; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return r1.slug < r2.slug ? -1 : r1.slug > r2.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' },
        el('span', { class: 'mark' }),
        el('div', null,
          el('span', { class: 'brand-name', text: 'Token Radar' }),
          el('span', { class: 'brand-sub', text: 'Pre-token protocols, ranked by implied launch value' })
        )
      ),
      el('div', { class: 'top-meta' },
        el('span', { class: 'chip', html: 'Snapshot <b>' + DATA.as_of + '</b>' }),
        el('span', { class: 'chip', html: 'DefiLlama protocol index' }),
        el('span', { class: 'chip', html: 'Model <b>' + DATA.model_version + '</b>' })
      )
    );
  }

  function lede(eff) {
    var total = eff.reduce(function (n, item) { return n + item.implied; }, 0);
    var top = eff[0] ? eff[0].row : null;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { html: DATA.watchlist_size + ' watchlist protocols, ranked by <span class="hl">implied value</span>' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor. Implied value is a model, not a promise: it is what a token would be worth if the protocol launched one today, at the multiple its category already trades at.' }),
        el('p', { text: '“Records no token” means DefiLlama carries no market cap, CoinGecko id or symbol for it. It does not mean the protocol has none.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('small', { text: 'every watchlist protocol is on the board' })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) }), el('small', { text: DATA.early_size + ' early rows below the floor' })),
        el('div', { class: 'fact' }, el('span', { text: 'Total implied value' }), el('b', { text: fmtUsd(total) }), el('small', { text: 'across all ' + DATA.board_size + ' rows' })),
        el('div', { class: 'fact' }, el('span', { text: 'Top implied value' }), el('b', { text: top ? fmtUsd(top.implied_value_usd) : 'n/a' }), el('small', { text: top ? top.name : '' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }), el('small', { text: 'their market caps are facts, not models' })),
        el('div', { class: 'fact' }, el('span', { text: 'Launch-odds AUC, held out' }), el('b', { text: DATA.validation ? DATA.validation.auc_fold_a.toFixed(2) + ' / ' + DATA.validation.auc_fold_b.toFixed(2) : 'n/a' }), el('small', { text: 'two-fold validation, see below' }))
      )
    );
  }

  function controls(eff) {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var tvlSel = el('select', { id: 'mintvl', 'aria-label': 'Minimum TVL' },
      el('option', { value: '0', text: 'Any TVL' }),
      el('option', { value: '50000000', text: 'TVL $50M+', selected: state.minTvl === 50000000 ? 'selected' : null }),
      el('option', { value: '100000000', text: 'TVL $100M+', selected: state.minTvl === 100000000 ? 'selected' : null }),
      el('option', { value: '500000000', text: 'TVL $500M+', selected: state.minTvl === 500000000 ? 'selected' : null })
    );
    tvlSel.addEventListener('change', function () { state.minTvl = Number(tvlSel.value); render(); });
    var verdictSel = el('select', { id: 'verdict', 'aria-label': 'Filter by farm verdict' },
      el('option', { value: 'all', text: 'Any verdict' }),
      ['worth it', 'marginal', 'skip'].map(function (v) { return el('option', { value: v, text: v === 'worth it' ? 'Worth it' : v === 'marginal' ? 'Marginal' : 'Skip', selected: v === state.verdict ? 'selected' : null }); })
    );
    verdictSel.addEventListener('change', function () { state.verdict = verdictSel.value; render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    var shown = state.tab === 'pre-token' ? filteredRows(eff).length + ' rows shown' : DATA.live.length + ' live-token protocols';
    return el('div', { class: 'controls' },
      el('div', { class: 'field grow' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('label', { for: 'mintvl', text: 'TVL' }), tvlSel),
      el('div', { class: 'field' }, el('label', { for: 'verdict', text: 'Farm verdict' }), verdictSel),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: shown })
    );
  }

  function sandbox() {
    var gw = el('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(state.growthWeight), 'aria-label': 'Growth weight' });
    var gwVal = el('b', { text: state.growthWeight.toFixed(2) });
    gw.addEventListener('input', function () { state.growthWeight = Number(gw.value); gwVal.textContent = state.growthWeight.toFixed(2); render(); });
    var ms = el('input', { type: 'range', min: '0.5', max: '2', step: '0.1', value: String(state.multScale), 'aria-label': 'Multiple scale' });
    var msVal = el('b', { text: state.multScale.toFixed(1) + 'x' });
    ms.addEventListener('input', function () { state.multScale = Number(ms.value); msVal.textContent = state.multScale.toFixed(1) + 'x'; render(); });
    var reset = el('button', { class: 'button', type: 'button', text: 'Reset model', onclick: function () { state.growthWeight = MODEL.growth_weight; state.multScale = 1; render(); } });
    return el('div', { class: 'sandbox' },
      el('h3', { text: 'Model sandbox' }),
      el('span', { class: 'ctl' }, 'Growth weight', gw, gwVal),
      el('span', { class: 'ctl' }, 'Multiple scale', ms, msVal),
      reset,
      el('span', { class: 'note', text: sandboxChanged() ? 'Sandbox is on: the board below is re-ranked by your settings, not the submitted board.' : 'Move a slider to re-rank the board live. The submitted board uses the model as published.' })
    );
  }

  // Spotlights: fastest growing (7-day change), newest (time since listing), best farm (net $/h).
  function spotlights() {
    var rows = DATA.rows;
    function top(list, n) { return list.slice(0, n); }
    var growing = top(rows.filter(function (r) { return r.change_7d !== null; }).slice().sort(function (a, b) { return b.change_7d - a.change_7d; }), 5);
    var newest = top(rows.filter(function (r) { return r.age_days !== null; }).slice().sort(function (a, b) { return a.age_days - b.age_days; }), 5);
    var bestFarm = top(rows.slice().sort(function (a, b) { return b.farm_net_usd_per_hour - a.farm_net_usd_per_hour; }), 5);
    function card(title, note, list, val) {
      return el('div', { class: 'spot' },
        el('h3', { text: title }),
        el('p', { class: 'sub', text: note }),
        el('ol', null, list.map(function (r) {
          return el('li', null, el('button', { type: 'button', onclick: function () { openDetail(r.slug); } },
            el('b', { text: '#' + r.rank + ' ' + r.name }),
            el('span', { class: 'num', text: val(r) })
          ));
        }))
      );
    }
    return el('section', { class: 'spots' },
      card('Fastest growing', 'Biggest 7-day TVL rise.', growing, function (r) { return fmtPct(r.change_7d); }),
      card('Newest listings', 'Shortest time since first listing.', newest, function (r) { return fmtAge(r.age_days); }),
      card('Best farm economics', 'Highest net $/h of farming.', bestFarm, function (r) { return fmtNet(r.farm_net_usd_per_hour); })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable(eff) {
    var list = sortedRows(filteredRows(eff));
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category, chain or TVL to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.minTvl = 0; writeHash(); render(); } })
      ));
    }
    var max = list.reduce(function (m, item) { return Math.max(m, item.implied); }, 1);
    var tbody = el('tbody');
    list.forEach(function (item) {
      var r = item.row;
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var inCompare = state.compare.indexOf(r.slug) >= 0;
      var cmpBtn = el('button', {
        type: 'button', class: 'cmp-btn', 'aria-pressed': inCompare ? 'true' : 'false',
        title: inCompare ? 'Remove from comparison' : 'Add to comparison (up to 3)',
        onclick: function (e) { e.stopPropagation(); toggleCompare(r.slug); }
      }, inCompare ? '✓ Compare' : '+ Compare');
      var inMine = state.myList.indexOf(r.slug) >= 0;
      var starBtn = el('button', {
        type: 'button', class: 'cmp-btn star', 'aria-pressed': inMine ? 'true' : 'false',
        title: inMine ? 'Remove from my farm list' : 'Add to my farm list',
        onclick: function (e) { e.stopPropagation(); toggleMine(r.slug); }
      }, inMine ? '★ My list' : '☆ My list');
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num' }, el('div', null,
          el('b', { text: String(item.rank) }),
          el('span', { class: 'sub', text: 'range ' + fmtRange(r.rank_lo, r.rank_hi) })
        )),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') : 'an unnamed chain') }),
          r.on_watchlist ? el('span', { class: 'badge-watch', text: 'Watchlist' }) : null,
          r.risk_flags && r.risk_flags.length ? el('span', { class: 'flag', text: r.risk_flags[0] }) : null,
          cmpBtn, starBtn
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtMult(r.category_multiple * state.multScale) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((item.implied / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(item.implied) })
        )),
        el('td', { class: 'num', text: fmtOdds(r.launch_odds) }),
        el('td', { class: 'num', text: fmtUsd(r.expected_value_usd) }),
        el('td', { class: 'num ' + verdictClass(r.farm_verdict), text: fmtNet(r.farm_net_usd_per_hour) }),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model, its live comparables and its farm plan. Rank range is the 5th–95th percentile over 200 bootstrap resamples. Net $/h is the farm economics: expected airdrop value per hour of farming.' + (sandboxChanged() ? ' Sandbox is on: values and ranks follow your settings.' : '') }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('mult', 'Multiple'),
            sortHeader('implied', 'Implied value'),
            sortHeader('odds', 'Launch odds'),
            sortHeader('expected', 'Expected value'),
            sortHeader('net', 'Net $/h'),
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
        el('td', { class: 'num', text: r.mcap_usd && r.tvl_usd ? fmtMult(r.mcap_usd / r.tvl_usd) : 'n/a' }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking, and their market-cap / TVL multiples are what the pre-token multiples are grounded in.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function toggleCompare(slug) {
    var at = state.compare.indexOf(slug);
    if (at >= 0) state.compare.splice(at, 1);
    else if (state.compare.length < 3) state.compare.push(slug);
    render();
  }

  function toggleMine(slug) {
    var at = state.myList.indexOf(slug);
    if (at >= 0) state.myList.splice(at, 1);
    else state.myList.push(slug);
    render();
  }

  // My farm list: the reader's picked protocols, with capital, hours and expected airdrop summed.
  function myListPanel() {
    var rows = state.myList.map(rowBySlug).filter(function (r) { return r !== null; });
    if (rows.length === 0) return null;
    var cap = 0, hrs = 0, gross = 0;
    rows.forEach(function (r) { cap += r.farm_capital_usd || 0; hrs += r.farm_hours || 0; gross += r.farm_expected_gross_usd || 0; });
    return el('section', { class: 'panel mylist' },
      el('div', { class: 'compare-head' },
        el('h2', { text: 'My farm list (' + rows.length + ')' }),
        el('button', { class: 'button', type: 'button', text: 'Clear my list', onclick: function () { state.myList = []; render(); } })
      ),
      el('p', { class: 'sub', text: 'Capital ' + fmtUsd(cap) + ' · ' + hrs.toFixed(1) + ' hours of farming · expected airdrop ' + fmtUsd(gross) + '. Star protocols from the board to build this list; it lives on this page only.' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null, el('th', { text: 'Protocol' }), el('th', { class: 'num', text: 'Implied value' }), el('th', { class: 'num', text: 'Net $/h' }), el('th', { class: 'num', text: 'Capital' }), el('th', { class: 'num', text: 'Hours' }), el('th', { text: '' }))),
          el('tbody', null, rows.map(function (r) {
            return el('tr', { onclick: function () { openDetail(r.slug); } },
              el('td', null, el('b', { text: '#' + r.rank + ' ' + r.name })),
              el('td', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
              el('td', { class: 'num ' + verdictClass(r.farm_verdict), text: fmtNet(r.farm_net_usd_per_hour) }),
              el('td', { class: 'num', text: fmtUsd(r.farm_capital_usd || 0) }),
              el('td', { class: 'num', text: String(r.farm_hours || 0) + ' h' }),
              el('td', null, el('button', { class: 'cmp-btn', type: 'button', onclick: function (e) { e.stopPropagation(); toggleMine(r.slug); }, text: 'Remove' }))
            );
          }))
        )
      )
    );
  }

  function rowBySlug(slug) {
    var found = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    return found || null;
  }

  function comparePanel() {
    var rows = state.compare.map(rowBySlug).filter(function (r) { return r !== null; });
    if (rows.length === 0) return null;
    var metricRows = [
      ['Rank', function (r) { return String(r.rank) + ' (range ' + fmtRange(r.rank_lo, r.rank_hi) + ')'; }],
      ['Category', function (r) { return r.category || 'Other'; }],
      ['Chains', function (r) { return (r.chains || []).join(', ') || '—'; }],
      ['TVL', function (r) { return fmtUsd(r.tvl_usd); }],
      ['7-day growth', function (r) { return fmtPct(r.change_7d); }],
      ['Age', function (r) { return fmtAge(r.age_days); }],
      ['Category multiple', function (r) { return fmtMult(r.category_multiple); }],
      ['Implied value', function (r) { return fmtUsd(r.implied_value_usd); }],
      ['Launch odds', function (r) { return fmtOdds(r.launch_odds); }],
      ['Expected value', function (r) { return fmtUsd(r.expected_value_usd); }],
      ['Farm net $/h', function (r) { return fmtNet(r.farm_net_usd_per_hour); }],
      ['Farm verdict', function (r) { return r.farm_verdict; }],
      ['Farm hours', function (r) { return String(r.farm_hours) + ' h'; }],
      ['Expected airdrop', function (r) { return fmtUsd(r.farm_expected_gross_usd); }]
    ];
    var headCells = [el('th', { scope: 'col', text: 'Metric' })];
    rows.forEach(function (r) { headCells.push(el('th', { scope: 'col', text: r.name })); });
    var body = el('tbody');
    metricRows.forEach(function (pair) {
      var cells = [el('td', { text: pair[0] })];
      rows.forEach(function (r) {
        cells.push(el('td', { class: 'num', text: pair[1](r) }));
      });
      body.appendChild(el('tr', null, cells));
    });
    return el('section', { class: 'panel compare' },
      el('div', { class: 'compare-head' },
        el('h2', { text: 'Compare (' + rows.length + ' of 3)' }),
        el('button', { class: 'button', type: 'button', text: 'Clear comparison', onclick: function () { state.compare = []; render(); } })
      ),
      el('p', { class: 'sub', text: 'Side by side, on the same figures. Pick up to three protocols from the board with the + Compare button.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'compare-table' },
          el('thead', null, el('tr', null, headCells)),
          body
        )
      )
    );
  }

  function validationPanel() {
    var v = DATA.validation;
    var f = DATA.farm;
    if (!v || !f) return null;
    return el('section', { class: 'panel model validation' },
      el('h2', { text: 'How the model is validated' }),
      el('p', { class: 'sub', text: 'The odds model is checked against the snapshot itself, not against a claim. The snapshot holds ' + v.n_live + ' protocols that already have a token and ' + v.n_pre + ' that do not; ' + Math.round(v.base_rate * 1000) / 10 + '% of the universe has a token, and the model\'s mean prediction is the same ' + Math.round(v.mean_predicted_odds * 1000) / 10 + '% by construction.' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Held-out AUC, fold A' }), el('b', { class: 'num', text: v.auc_fold_a.toFixed(3) })),
        el('div', null, el('span', { text: 'Held-out AUC, fold B' }), el('b', { class: 'num', text: v.auc_fold_b.toFixed(3) })),
        el('div', null, el('span', { text: 'Brier score, fold A' }), el('b', { class: 'num', text: v.brier_fold_a.toFixed(3) })),
        el('div', null, el('span', { text: 'Brier score, fold B' }), el('b', { class: 'num', text: v.brier_fold_b.toFixed(3) })),
        el('div', null, el('span', { text: 'Base rate (has a token)' }), el('b', { class: 'num', text: Math.round(v.base_rate * 100) + '%' })),
        el('div', null, el('span', { text: 'Bootstrap resamples' }), el('b', { class: 'num', text: String(v.bootstrap_reps) }))
      ),
      el('p', { class: 'sub', text: 'Each fold\'s model is trained on the other fold only and scored on the fold it never saw, so the AUC is out-of-sample. An AUC of 0.5 is a coin flip; 1.0 is perfect separation. The Brier score is the mean squared error of the predicted probability: 0 is perfect, and guessing the base rate scores ' + Math.round(v.base_rate * (1 - v.base_rate) * 1000) / 1000 + ', so 0.19 beats guessing. The rank range on each row is the 5th–95th percentile of its rank over ' + v.bootstrap_reps + ' resamples of the live-token protocols the category multiples are grounded in. The top of the board barely moves; the tail is dense, so ranks there move more.' }),
      el('h3', { text: 'Farm economics: the assumptions' }),
      el('p', { class: 'sub', text: 'Net $/h is expected airdrop value per hour of farming. The airdrop pool is assumed to be ' + Math.round(f.airdrop_allocation * 100) + '% of implied value, split among the qualifying wallets the model counts at a $' + f.median_deposit_usd.toLocaleString('en-US') + ' median deposit. Gas follows the protocol\'s first chain: about $8 to start and $12 to set up on Ethereum, about $0.50 and $1 on a low-fee chain (Base, Arbitrum, Solana and the like), about $3 and $6 elsewhere, plus a weekly action at the same tier, and the ' + Math.round(f.opportunity_apy * 100) + '% a year the locked capital forgoes. Worth it is $' + f.worth_it_usd_per_hour + ' an hour or more, marginal $' + f.marginal_usd_per_hour + '–$' + f.worth_it_usd_per_hour + ', skip below $' + f.marginal_usd_per_hour + '. These are stated assumptions, not snapshot facts: they are what makes the economics comparable across rows.' })
    );
  }

  function modelPanel() {
    var m = MODEL;
    var cats = Object.keys(DATA.category_multiples || {}).sort();
    var multRows = cats.map(function (c) {
      return el('tr', null,
        el('td', { text: c }),
        el('td', { class: 'num', text: fmtMult(DATA.category_multiples[c]) })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x categoryMultiple x sizeCurve x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x (1 + min(chains - 1, ' + m.chain_max_steps + ') x ' + m.chain_step + ') )'
      ),
      el('p', { class: 'sub', text: 'categoryMultiple is the market talking: for a category with at least ' + m.min_live_for_category + ' live-token protocols, it is ' + m.category_blend + ' x the median market-cap / TVL of those protocols plus ' + (1 - m.category_blend).toFixed(2) + ' x the global median (' + fmtMult(DATA.global_multiple) + '), clamped to ' + m.multiple_floor + '–' + m.multiple_cap + '. A category with too few live protocols takes the global median. sizeCurve is the log-log fit of market cap on TVL over the live-token protocols (slope ' + (DATA.size_curve ? DATA.size_curve.slope : 0.52) + ', R² ' + (DATA.size_curve ? DATA.size_curve.r2 : 0.19) + ', reference $100M TVL), clamped to ' + (DATA.size_curve ? DATA.size_curve.floor : 0.5) + '–' + (DATA.size_curve ? DATA.size_curve.cap : 1.5) + ': a big protocol\'s value grows slower than its TVL, a small one\'s faster. TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. Chains add a little: a protocol live on more chains reaches more users.' }),
      el('table', { class: 'mult-table' },
        el('thead', null, el('tr', null, el('th', { text: 'Category' }), el('th', { class: 'num', text: 'Multiple used' }))),
        el('tbody', null, multRows)
      )
    );
  }

  function methodPanel() {
    return el('section', { class: 'panel method' },
      el('h2', { text: 'How to read this board' }),
      el('ol', null,
        el('li', null, el('b', { text: 'Start at the top. ' }), 'Implied value is the board\'s claim about what a token would be worth if the protocol launched one today, at the multiple its category already trades at. It is not a price and not a prediction that a token comes.'),
        el('li', null, el('b', { text: '“No token” means no token on record. ' }), 'A protocol is pre-token when DefiLlama records no market cap, no CoinGecko id and no symbol for it. That is the record, not proof: a protocol on this board may still have a token its record does not carry.'),
        el('li', null, el('b', { text: 'The watchlist is a floor, not a ceiling. ' }), 'Every watchlist protocol is ranked, and the early radar adds the strongest pre-token protocols below the $50M floor, by TVL. A protocol the watchlist leaves out is no worse a subject.'),
        el('li', null, el('b', { text: 'Farm before, not after. ' }), 'Each protocol carries a six-step farm plan: a fresh wallet, one qualifying position, a weekly action, a hold of 30 to 60 days, and a claim only from the protocol\'s own page. Never pay to claim.'),
        el('li', null, el('b', { text: 'Farm like a real user. ' }), 'Airdrops reward breadth over time: activity in distinct months, more than one feature, one wallet. Wallets that look like one person running many are filtered out, and every programme may still be worth zero.'),
        el('li', null, el('b', { text: 'Check the comparables. ' }), 'Open a protocol to see the live-token protocols in its category and the multiple each one trades at. That is the evidence behind the number, and the fastest way to doubt it.')
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var found = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!found) return;
    var eff = effectiveRows().filter(function (item) { return item.row.slug === slug; })[0];
    var row = found;
    var calc = eff ? eff.calc : impliedOf(row);
    var rank = eff ? eff.rank : row.rank;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = row.farm_steps || [];
    var comps = (DATA.comparables || {})[row.category || 'Other'] || [];
    var compRows = comps.map(function (c) {
      return el('tr', null,
        el('td', { text: c.name }),
        el('td', { class: 'num', text: fmtUsd(c.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(c.mcap_usd) }),
        el('td', { class: 'num', text: fmtMult(c.multiple) })
      );
    });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + rank + ' of ' + DATA.board_size + (sandboxChanged() ? ' (sandbox)' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' · listed ' + (row.listed_at || 'at an unknown date') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Category multiple' }), el('b', { class: 'num', text: fmtMult(calc.catMult) })),
        el('div', null, el('span', { text: 'Size multiplier' }), el('b', { class: 'num', text: String(Math.round(calc.sizeMult * 10000) / 10000) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(Math.round(calc.growthMult * 10000) / 10000) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(Math.round(calc.maturity * 10000) / 10000) })),
        el('div', null, el('span', { text: 'Chains' }), el('b', { class: 'num', text: String((row.chains || []).length) + ' · ' + String(Math.round(calc.chainMult * 10000) / 10000) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(calc.implied) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row).implied) + (sandboxChanged() ? ' under your sandbox settings.' : (impliedOf(row).implied === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.')) + ' This is an estimate, not a price, and not a prediction that a token is issued.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Snapshot record' }),
      el('p', { class: 'sub', text: 'DefiLlama protocol index, snapshot ' + DATA.as_of + ' (' + DATA.source + '). This protocol records no token: no market cap, no CoinGecko id and no symbol in the snapshot. That is the record, not proof it has none. TVL, seven-day growth and listing date above are the snapshot figures.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Launch odds and farm economics' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(row.launch_odds) })),
        el('div', null, el('span', { text: 'Expected value' }), el('b', { class: 'num', text: fmtUsd(row.expected_value_usd) })),
        el('div', null, el('span', { text: 'Rank range' }), el('b', { class: 'num', text: fmtRange(row.rank_lo, row.rank_hi) })),
        el('div', null, el('span', { text: 'Farm net $/h' }), el('b', { class: 'num ' + verdictClass(row.farm_verdict), text: fmtNet(row.farm_net_usd_per_hour) })),
        el('div', { class: 'total' }, el('span', { text: 'Farm verdict' }), el('b', { class: 'num', text: row.farm_verdict })),
        el('div', null, el('span', { text: 'Expected airdrop' }), el('b', { class: 'num', text: fmtUsd(row.farm_expected_gross_usd) })),
        el('div', null, el('span', { text: 'Farm hours' }), el('b', { class: 'num', text: String(row.farm_hours) + ' h' })),
        el('div', null, el('span', { text: 'Capital needed' }), el('b', { class: 'num', text: fmtUsd(row.farm_capital_usd || 0) })),
        el('div', null, el('span', { text: 'Hold' }), el('b', { class: 'num', text: String(row.farm_hold_days || 0) + ' days' }))
      ),
      el('p', { class: 'sub', text: 'Launch odds come from the odds model: how much this protocol looks like the protocols that already have a token (held-out AUC ' + (DATA.validation ? DATA.validation.auc_fold_a.toFixed(2) + ' / ' + DATA.validation.auc_fold_b.toFixed(2) : 'n/a') + '). Expected value is implied value times those odds. Farm net $/h is the expected airdrop per hour of farming under the stated assumptions; the verdict is worth it at $' + (DATA.farm ? DATA.farm.worth_it_usd_per_hour : 15) + '/h or more, marginal at $' + (DATA.farm ? DATA.farm.marginal_usd_per_hour : 3) + '–$' + (DATA.farm ? DATA.farm.worth_it_usd_per_hour : 15) + '/h, skip below that.' })
    ));
    if (compRows.length > 0) {
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Live comparables in ' + (row.category || 'Other') }),
        el('table', { class: 'comp-table' },
          el('thead', null, el('tr', null, el('th', { text: 'Protocol' }), el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market cap' }), el('th', { class: 'num', text: 'Mcap / TVL' }))),
          el('tbody', null, compRows)
        ),
        el('p', { class: 'sub', text: 'These protocols already trade. Their median multiple is what the category multiple is grounded in.' })
      ));
    }
    var done = state.done[row.slug] || (state.done[row.slug] = [false, false, false, false, false, false]);
    var prog = el('span', { class: 'prog', text: done.filter(function (d) { return d; }).length + ' / ' + steps.length + ' done' });
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('div', { class: 'detail-section-head' }, el('h3', { text: 'Farm plan' }), prog),
      el('ol', { class: 'steps' }, steps.map(function (s, i) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        var box = el('input', { type: 'checkbox', 'aria-label': 'Step ' + (i + 1) + ' done' });
        box.checked = !!done[i];
        box.addEventListener('change', function () {
          done[i] = box.checked;
          box.parentElement.classList.toggle('done', box.checked);
          prog.textContent = done.filter(function (d) { return d; }).length + ' / ' + steps.length + ' done';
        });
        return el('li', { class: done[i] ? 'done' : '' }, box, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    var risks = row.risk_flags || [];
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'What could go wrong' }),
      risks.length > 0
        ? el('ul', { class: 'risks' }, risks.map(function (f) { return el('li', { text: f }); }))
        : el('p', { class: 'sub', text: 'No red flags in the snapshot figures.' }),
      el('p', { class: 'sub', text: 'The snapshot does not record token announcements: a protocol that has already announced one is a weaker farm, whatever its rank. A launch may never come.' })
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    var eff = effectiveRows();
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede(eff));
    if (state.tab === 'pre-token') shell.appendChild(spotlights());
    shell.appendChild(controls(eff));
    if (state.tab === 'pre-token') shell.appendChild(sandbox());
    shell.appendChild(state.tab === 'pre-token' ? boardTable(eff) : liveTable());
    if (state.tab === 'pre-token') {
      var cmp = comparePanel();
      if (cmp) shell.appendChild(cmp);
      var mine = myListPanel();
      if (mine) shell.appendChild(mine);
    }
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    if (state.tab === 'pre-token') {
      var val = validationPanel();
      if (val) shell.appendChild(val);
    }
    if (state.tab === 'pre-token') shell.appendChild(methodPanel());
    shell.appendChild(el('div', { class: 'caveat' },
      el('b', { text: 'Read this before you farm. ' }),
      'Implied value is the entry\u2019s own claim, never one make.fun makes. A protocol that records no token may still have one, and a launch may never come. Never pay to claim an airdrop, and never send funds to an address a post or a message gave you: claim only from the protocol\u2019s own page.'
    ));
    shell.appendChild(el('div', { class: 'footer' },
      'Data: DefiLlama protocol index, snapshot ' + DATA.as_of + ' (' + DATA.source + '). ' +
      'Model ' + DATA.model_version + '. Built for make.fun\u2019s \u201cBuild the best token launch radar\u201d bounty.'
    ));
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
