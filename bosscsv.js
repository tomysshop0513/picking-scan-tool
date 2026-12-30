/* BOSSの出荷CSV（Ship_*.csv）の読み取りと、本日出荷リストとの突き合わせ。画面・通信なしの純粋関数。
   print.html から使う（window.BossCsv）。Node.js からも require できる（test: node dev/test-bosscsv.js）。

   同じ商品が RFC(RSL) と毛呂山の両方にあると、どちらから出すかは商品マスタのチェックでは分からない。
   BOSSが割り当てた「倉庫」を正とし、倉庫が「毛呂山」の行だけを出荷指示書の対象にする。
   CSVはブラウザの中だけで読み、どこにも送らない・保存しない。住所・電話番号の列は読み出さない（氏名は姓だけ、住所は都道府県だけ）。 */
(function (root) {
  const WAREHOUSE = "毛呂山";
  const CHANNELS = { "楽天市場": "楽天", "Yahoo!ショッピング": "Yahoo" };
  const COLS = { orderId: "モール注文番号", mall: "モール名", orderedAt: "モール注文日時", shipId: "出荷ID", warehouse: "倉庫",
                 name: "送付先氏名", pref: "送付先都道府県", method: "配送方法", sku: "SKUコード", item: "商品名", qty: "注文個数" };

  /** CSV → 行の配列（"" で囲んだ値の中の改行・カンマ・"" に対応） */
  function parseCsv(text) {
    const rows = [];
    let row = [], v = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') v += c;
        else if (text[i + 1] === '"') { v += '"'; i++; }
        else quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === ",") { row.push(v); v = ""; }
      else if (c === "\n") { row.push(v.replace(/\r$/, "")); rows.push(row); row = []; v = ""; }
      else v += c;
    }
    if (quoted) throw new Error("CSVが途中で切れています");
    if (v || row.length) { row.push(v.replace(/\r$/, "")); rows.push(row); }
    return rows.filter(r => r.some(x => x.trim()));
  }

  /** お届け先は、本日出荷リストと同じ「姓 様 / 都道府県」だけにする。姓と名が分かれていなければ氏名は出さない */
  function destination(name, pref) {
    const parts = name.trim().split(/[\s　]+/).filter(Boolean);
    return (parts.length > 1 ? `${parts[0]} 様` : "（氏名は送り状で確認）") + (pref ? ` / ${pref}` : "");
  }

  /** 「2026/12/30 4:23:00」→「2026-12-30 04:23」（本日出荷リストの注文日時と同じ形。並べ替えに使う） */
  function normDate(s) {
    const m = s.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})\s+(\d{1,2}):(\d{2})/);
    const p = n => n.padStart(2, "0");
    return m ? `${m[1]}-${p(m[2])}-${p(m[3])} ${p(m[4])}:${m[5]}` : "";
  }

  /** ファイル名 Ship_20261230160342.csv → "2026-12-30"（付け直した名前などで分からなければ ""） */
  function fileDate(name) {
    const m = String(name).match(/Ship_(\d{4})(\d{2})(\d{2})\d{6}/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
  }

  /** files: [{ name, text }] → { orders: Map(注文番号 → { orderId, channel, customer, orderedAt, method, lines: [{ sku, name, qty }] }),
   *                              other: Map(注文番号 → 倉庫名)（毛呂山の行が1つも無い注文） }
   *  1日に何度も出力することがあるため複数を合わせる。同じ出荷IDが重なったら後のファイルを使う（二重に数えない）。
   *  使えないファイルが1つでもあれば Error（一部だけで進めると、出荷漏れに気づけないため） */
  function read(files) {
    const shipments = new Map();
    [...files].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).forEach(f => {
      const fail = m => { throw new Error(`${f.name}：${m}`); };
      let rows;
      try { rows = parseCsv(f.text); } catch (e) { fail(e.message); }
      const head = (rows[0] || []).map(h => h.trim());
      const ix = {};
      for (const k in COLS) ix[k] = head.indexOf(COLS[k]);
      const missing = Object.keys(COLS).filter(k => ix[k] < 0).map(k => COLS[k]);
      if (missing.length) fail(`BOSSの出荷CSV（Ship_…csv）ではないようです。列がありません: ${missing.join("、")}`);
      const own = new Map();
      rows.slice(1).forEach((r, i) => {
        const g = k => (r[ix[k]] || "").trim();
        const qty = Number(g("qty"));
        if (!g("orderId") || !g("shipId")) fail(`${i + 2}行目の注文番号か出荷IDが空です`);
        if (!g("warehouse")) fail(`${g("orderId")} の倉庫が空です。BOSSで倉庫が決まってから出力してください`);
        if (!Number.isInteger(qty) || qty < 1) fail(`${g("orderId")} の注文個数を読めません`);
        const key = g("shipId");
        if (!own.has(key)) own.set(key, []);
        own.get(key).push({ orderId: g("orderId"), warehouse: g("warehouse"), channel: CHANNELS[g("mall")] || g("mall"),
          customer: destination(g("name"), g("pref")), orderedAt: normDate(g("orderedAt")), method: g("method"),
          line: { sku: g("sku"), name: g("item"), qty } });
      });
      own.forEach((v, k) => shipments.set(k, v));
    });
    const orders = new Map(), other = new Map();
    [...shipments.values()].flat().forEach(r => {
      if (r.warehouse !== WAREHOUSE) { other.set(r.orderId, r.warehouse); return; }
      if (!orders.has(r.orderId)) {
        const { orderId, channel, customer, orderedAt, method } = r;
        orders.set(orderId, { orderId, channel, customer, orderedAt, method, lines: [] });
      }
      orders.get(r.orderId).lines.push(r.line);
    });
    orders.forEach((_, id) => other.delete(id));
    return { orders, other };
  }

  const firstJan = t => String(t || "").split(/[,、，\s]+/).filter(Boolean)[0] || "";

  /** BOSSの商品の行 → 出荷指示書の行。商品マスタで名前・JANを引き、セットは単品に展開する（PC側の同期と同じ考え方） */
  function expand(lines, master) {
    const find = sku => {
      const l = sku.toLowerCase();
      return master.find(m => m.sku === sku) || master.find(m => m.sku.toLowerCase() === l) || null;
    };
    const out = new Map();
    const add = (sku, m, name, qty) => {
      const key = (m ? m.sku : sku || name).toLowerCase();
      if (out.has(key)) out.get(key).qty += qty;
      else out.set(key, { sku: m ? m.sku : sku, name: (m && m.name) || name || sku, jan: (m && m.jan) || "", qty });
    };
    lines.forEach(l => {
      const m = l.sku ? find(l.sku) : null;
      const comps = m && m.set ? root.PickList.parseSet(m.set) : null;
      if (comps && !comps.some(([s]) => s.toLowerCase() === m.sku.toLowerCase())) {
        comps.forEach(([s, n]) => add(s, find(s), s, l.qty * n));
      } else add(l.sku, m, l.name, l.qty);
    });
    return [...out.values()];
  }

  /** 同じ内容か。モールとBOSSでSKUが違う商品があるためJANごとの数で比べる。JANが分からない商品があれば合計の数だけで比べる */
  function sameItems(a, b) {
    const sum = items => items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
    if ([...a, ...b].some(it => !firstJan(it.jan))) return sum(a) === sum(b);
    const count = items => {
      const m = {};
      items.forEach(it => { const j = firstJan(it.jan); m[j] = (m[j] || 0) + Number(it.qty); });
      return JSON.stringify(Object.entries(m).sort((x, y) => x[0] < y[0] ? -1 : 1));
    };
    return count(a) === count(b);
  }

  /** 本日出荷リスト(list。全ステータス)と突き合わせる。printedAt: CSVから作った注文の印刷日時 {注文番号: 日時}
   *  → { orders: 出荷指示書の対象（boss: "list"=一覧にもある / "differs"=内容が違うのでBOSSの内容 / "added"=一覧に無くBOSSから作った）,
   *      notInBoss: 未処理だがBOSSの毛呂山分に無い注文（印刷しない）, closed: BOSSにあるが一覧では完了・対象外の注文（印刷しない） } */
  function merge(list, boss, master, printedAt = {}) {
    const byId = new Map(list.map(o => [o.orderId, o]));
    const orders = [], closed = [];
    boss.orders.forEach(b => {
      const items = expand(b.lines, master);
      const o = byId.get(b.orderId);
      if (!o) {
        orders.push({ orderId: b.orderId, channel: b.channel, customer: b.customer, orderedAt: b.orderedAt, items, status: "未処理",
                      warning: "", fetchedAt: "", printedAt: printedAt[b.orderId] || "", boss: "added", bossMethod: b.method });
      } else if (o.status !== "未処理") closed.push(o);
      else if (sameItems(o.items || [], items)) orders.push({ ...o, boss: "list", bossMethod: b.method });
      else orders.push({ ...o, items, boss: "differs", bossMethod: b.method });
    });
    const notInBoss = list.filter(o => o.status === "未処理" && !boss.orders.has(o.orderId))
      .map(o => ({ ...o, warehouse: boss.other.get(o.orderId) || "" }));
    return { orders, notInBoss, closed };
  }

  const api = { WAREHOUSE, parseCsv, read, expand, sameItems, merge, fileDate, destination };
  if (typeof module !== "undefined" && module.exports) { root.PickList = require("./picklist.js"); module.exports = api; }
  else root.BossCsv = api;
})(typeof window !== "undefined" ? window : {});
