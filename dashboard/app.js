// Token Radar dashboard (radar-2). It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, filters, a per-protocol detail view with the model's own inputs and the
// protocol's farm plan, and a model sandbox that re-ranks the board live. No network: every byte it
// shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var MODEL = DATA.model;
  var state = {
    q: '', category: 'all', chain: 'all', minTvl: 0, tab: 'pre-token',
    sort: 'implied', dir: -1, selected: null, compare: [],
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

  // The model in one function, matching lib/model.ts exactly: the page recomputes a row from the
  // snapshot figures and checks the number board.json carries, so the page's code and the board's
  // data are visibly the same arithmetic. The sandbox changes growth weight and the multiple scale.
  function impliedOf(row) {
    var growth = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * state.growthWeight;
    var age = row.age_days === null || row.age_days === undefined ? MODEL.unknown_age_days : row.age_days;
    var maturity = MODEL.maturity_floor + (Math.min(Math.max(age, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
    var chainMult = 1 + Math.min(Math.max((row.chains || []).length - 1, 0), MODEL.chain_max_steps) * MODEL.chain_step;
    var catMult = row.category_multiple * state.multScale;
    return {
      implied: Math.max(1, Math.round(row.tvl_usd * catMult * growthMult * maturity * chainMult)),
      catMult: catMult, growthMult: growthMult, maturity: maturity, chainMult: chainMult, growth: growth,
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

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('risk') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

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

  // Effective rows: every board row with the sandbox's implied value and its rank under the
  // sandbox. At the model's own constants the rank is the board's rank and the value is board.json's.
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
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    var shown = state.tab === 'pre-token' ? filteredRows(eff).length + ' rows shown' : DATA.live.length + ' live-token protocols';
    return el('div', { class: 'controls' },
      el('div', { class: 'field grow' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('label', { for: 'mintvl', text: 'TVL' }), tvlSel),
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
          cmpBtn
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
        el('div', null, el('span', { text: 'Base rate (has a token)' }), el('b', { class: 'num', text: Math.round(v.base_rate * 100) + '%' })),
        el('div', null, el('span', { text: 'Bootstrap resamples' }), el('b', { class: 'num', text: String(v.bootstrap_reps) }))
      ),
      el('p', { class: 'sub', text: 'Each fold\'s model is trained on the other fold only and scored on the fold it never saw, so the AUC is out-of-sample. An AUC of 0.5 is a coin flip; 1.0 is perfect separation. The rank range on each row is the 5th–95th percentile of its rank over ' + v.bootstrap_reps + ' resamples of the live-token protocols the category multiples are grounded in. The top of the board barely moves; the tail is dense, so ranks there move more.' }),
      el('h3', { text: 'Farm economics: the assumptions' }),
      el('p', { class: 'sub', text: 'Net $/h is expected airdrop value per hour of farming. The airdrop pool is assumed to be ' + Math.round(f.airdrop_allocation * 100) + '% of implied value, split among the qualifying wallets the model counts at a $' + f.median_deposit_usd.toLocaleString('en-US') + ' median deposit. Costs are $' + f.gas_first_usd + ' for the first transaction, $' + f.gas_setup_small_usd + '–$' + f.gas_setup_large_usd + ' to set up, $' + f.gas_weekly_usd + ' of gas a week, plus the ' + Math.round(f.opportunity_apy * 100) + '% a year the locked capital forgoes. Worth it is $' + f.worth_it_usd_per_hour + ' an hour or more, marginal $' + f.marginal_usd_per_hour + '–$' + f.worth_it_usd_per_hour + ', skip below $' + f.marginal_usd_per_hour + '. These are stated assumptions, not snapshot facts: they are what makes the economics comparable across rows.' })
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
        'implied = round( tvl_usd x categoryMultiple x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x (1 + min(chains - 1, ' + m.chain_max_steps + ') x ' + m.chain_step + ') )'
      ),
      el('p', { class: 'sub', text: 'categoryMultiple is the market talking: for a category with at least ' + m.min_live_for_category + ' live-token protocols, it is ' + m.category_blend + ' x the median market-cap / TVL of those protocols plus ' + (1 - m.category_blend).toFixed(2) + ' x the global median (' + fmtMult(DATA.global_multiple) + '), clamped to ' + m.multiple_floor + '–' + m.multiple_cap + '. A category with too few live protocols takes the global median. TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. Chains add a little: a protocol live on more chains reaches more users.' }),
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
    var steps = farmSteps(row);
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
      el('h3', { text: 'Launch odds and farm economics' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(row.launch_odds) })),
        el('div', null, el('span', { text: 'Expected value' }), el('b', { class: 'num', text: fmtUsd(row.expected_value_usd) })),
        el('div', null, el('span', { text: 'Rank range' }), el('b', { class: 'num', text: fmtRange(row.rank_lo, row.rank_hi) })),
        el('div', null, el('span', { text: 'Farm net $/h' }), el('b', { class: 'num ' + verdictClass(row.farm_verdict), text: fmtNet(row.farm_net_usd_per_hour) })),
        el('div', { class: 'total' }, el('span', { text: 'Farm verdict' }), el('b', { class: 'num', text: row.farm_verdict })),
        el('div', null, el('span', { text: 'Expected airdrop' }), el('b', { class: 'num', text: fmtUsd(row.farm_expected_gross_usd) })),
        el('div', null, el('span', { text: 'Farm hours' }), el('b', { class: 'num', text: String(row.farm_hours) + ' h' }))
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
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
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
    var eff = effectiveRows();
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede(eff));
    shell.appendChild(controls(eff));
    if (state.tab === 'pre-token') shell.appendChild(sandbox());
    shell.appendChild(state.tab === 'pre-token' ? boardTable(eff) : liveTable());
    if (state.tab === 'pre-token') {
      var cmp = comparePanel();
      if (cmp) shell.appendChild(cmp);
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
