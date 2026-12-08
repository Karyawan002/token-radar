// Token Launch Radar dashboard: renders window.RADAR (written by main.ts
// from the sealed snapshot) with search, tier/category/chain filters,
// sorting, a per-protocol detail view, and the already-trading set kept
// visibly separate from the pre-token board. No network, no framework.
(function () {
  var data = window.RADAR;
  var rows = data.rows;
  var selected = rows[0];
  var maxImplied = rows[0].implied_value_usd;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function usd(n) {
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(0) + "k";
    return "$" + n;
  }
  function pct(v) {
    if (v === null || v === undefined) return "—";
    var cls = v >= 0 ? "up" : "down";
    return '<span class="' + cls + '">' + (v >= 0 ? "+" : "") + v.toFixed(1) + "%</span>";
  }
  function ageText(r) {
    return r.age_years === null ? "unlisted date" : r.age_years.toFixed(1) + " yrs";
  }

  document.getElementById("asof").textContent =
    "Snapshot as of " + data.as_of + " · watchlist floor " + usd(data.floor_usd) + " TVL";

  var s = data.stats;
  var stats = [
    [s.board, "protocols on the board"],
    [s.watchlist + " / " + s.watchlist, "watchlist covered"],
    [s.candidates, "pre-token candidates screened"],
    [usd(s.implied_total), "combined implied value"],
    [s.overall_multiple + "×", "median mcap/TVL, trading set"],
    [s.trading, "already trading, kept separate"],
  ];
  document.getElementById("stats").innerHTML = stats
    .map(function (x) { return '<div class="stat"><b>' + x[0] + "</b><span>" + x[1] + "</span></div>"; })
    .join("");

  document.getElementById("spotlight").innerHTML = rows.slice(0, 3)
    .map(function (r) {
      return '<article class="spot" data-slug="' + esc(r.slug) + '">' +
        '<div class="rank">#' + r.rank + " · " + esc(r.tier) + "</div>" +
        "<h3>" + esc(r.name) + "</h3>" +
        '<div class="val">' + usd(r.implied_value_usd) + "</div>" +
        '<div class="meta">' + esc(r.category) + " · TVL " + usd(r.tvl_usd) +
        " · " + r.multiple + "× multiple · tokenless " + ageText(r) + "</div></article>";
    })
    .join("");

  function fillSelect(id, values) {
    var el = document.getElementById(id);
    values.forEach(function (v) {
      var o = document.createElement("option");
      o.value = v; o.textContent = v;
      el.appendChild(o);
    });
  }
  fillSelect("cat", Array.from(new Set(rows.map(function (r) { return r.category; }))).sort());
  fillSelect("chain", Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort());

  function filtered() {
    var q = document.getElementById("q").value.trim().toLowerCase();
    var tier = document.getElementById("tier").value;
    var cat = document.getElementById("cat").value;
    var chain = document.getElementById("chain").value;
    var sort = document.getElementById("sort").value;
    var out = rows.filter(function (r) {
      if (tier && r.tier !== tier) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) === -1) return false;
      if (q && (r.name + " " + r.slug + " " + r.category + " " + r.chains.join(" "))
        .toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var key = {
      rank: function (r) { return r.rank; },
      tvl: function (r) { return -r.tvl_usd; },
      growth: function (r) { return -(r.change_7d === null ? -999 : r.change_7d); },
      age: function (r) { return -(r.age_years === null ? -1 : r.age_years); },
      name: function (r) { return r.name.toLowerCase(); },
    }[sort];
    return out.sort(function (a, b) {
      var ka = key(a), kb = key(b);
      return ka < kb ? -1 : ka > kb ? 1 : a.rank - b.rank;
    });
  }

  function renderBoard() {
    var list = filtered();
    document.getElementById("count").textContent =
      list.length + " of " + rows.length + " protocols";
    document.getElementById("empty").hidden = list.length > 0;
    document.getElementById("rows").innerHTML = list.map(function (r) {
      var width = Math.max(2, Math.round(100 * r.implied_value_usd / maxImplied));
      return '<tr data-slug="' + esc(r.slug) + '"' +
        (selected && selected.slug === r.slug ? ' class="selected"' : "") + ">" +
        "<td>" + r.rank + "</td>" +
        '<td><span class="name">' + esc(r.name) + "</span>" +
        '<span class="chip' + (r.tier === "early" ? " early" : "") + '">' + r.tier + "</span>" +
        '<div class="slug">' + esc(r.category) + " · " + esc(r.chains.slice(0, 3).join(", ")) +
        (r.chains.length > 3 ? " +" + (r.chains.length - 3) : "") + "</div></td>" +
        '<td><span class="val">' + usd(r.implied_value_usd) + '</span>' +
        '<div class="bar"><i style="width:' + width + '%"></i></div></td>' +
        "<td>" + usd(r.tvl_usd) + "</td>" +
        "<td>" + pct(r.change_7d) + "</td>" +
        "<td>" + r.multiple + "×</td>" +
        "<td>" + ageText(r) + "</td>" +
        "<td>›</td></tr>";
    }).join("");
  }

  function renderDetail() {
    var r = selected;
    if (!r) return;
    document.getElementById("detail").innerHTML =
      '<div class="meta">Rank #' + r.rank + " · " + r.tier + " · records no token</div>" +
      "<h2>" + esc(r.name) + "</h2>" +
      '<div class="big">' + usd(r.implied_value_usd) + "</div>" +
      '<div class="meta">implied launch value at today\'s record</div>' +
      '<div class="kv">' +
      "<span>Category</span><b>" + esc(r.category) + "</b>" +
      "<span>TVL</span><b>" + usd(r.tvl_usd) + "</b>" +
      "<span>7-day TVL change</span><b>" + pct(r.change_7d) + "</b>" +
      "<span>Tokenless for</span><b>" + ageText(r) + "</b>" +
      "<span>Chains</span><b>" + esc(r.chains.join(", ")) + "</b>" +
      "</div>" +
      '<div class="formula">' + usd(r.tvl_usd) + " TVL × <b>" + r.multiple + "×</b> " +
      esc(r.category) + " multiple (" + r.multiple_samples + " trading samples) × <b>" +
      r.growth_factor + "</b> growth × <b>" + r.age_factor + "</b> age × <b>" +
      r.breadth_factor + "</b> breadth = <b>" + usd(r.implied_value_usd) + "</b></div>" +
      "<h2 style=\"margin-top:16px\">Farm plan</h2><ol>" +
      r.farm_steps.map(function (step) { return "<li>" + esc(step) + "</li>"; }).join("") +
      "</ol>";
  }

  function select(slug) {
    var found = rows.find(function (r) { return r.slug === slug; });
    if (found) { selected = found; renderBoard(); renderDetail(); }
  }

  ["q", "tier", "cat", "chain", "sort"].forEach(function (id) {
    document.getElementById(id).addEventListener("input", renderBoard);
    document.getElementById(id).addEventListener("change", renderBoard);
  });
  document.getElementById("rows").addEventListener("click", function (e) {
    var tr = e.target.closest("tr[data-slug]");
    if (tr) select(tr.getAttribute("data-slug"));
  });
  document.getElementById("spotlight").addEventListener("click", function (e) {
    var card = e.target.closest("[data-slug]");
    if (card) select(card.getAttribute("data-slug"));
  });

  // Deep links for screenshots and sharing: #slug opens that protocol,
  // ?tier=early / ?cat=… / ?chain=… preset the filters.
  var params = new URLSearchParams(location.search);
  ["tier", "cat", "chain", "sort"].forEach(function (id) {
    if (params.get(id)) document.getElementById(id).value = params.get(id);
  });
  if (params.get("q")) document.getElementById("q").value = params.get("q");
  renderBoard();
  if (location.hash.length > 1) {
    document.body.classList.add("detail-only");
    select(decodeURIComponent(location.hash.slice(1)));
  } else if (params.get("tier") || params.get("cat") || params.get("chain") || params.get("q")) {
    var first = filtered()[0];
    if (first) select(first.slug); else renderDetail();
  } else renderDetail();

  document.getElementById("live").innerHTML = data.live.map(function (p) {
    return '<div class="livecard"><b>' + esc(p.name) + "</b> " +
      '<span class="chip">' + esc(p.symbol || "live") + "</span>" +
      '<div class="meta">' + esc(p.category) + " · mcap " + usd(p.mcap_usd) +
      " · TVL " + usd(p.tvl_usd) + " · " + p.ratio + "× mcap/TVL</div></div>";
  }).join("");
})();
