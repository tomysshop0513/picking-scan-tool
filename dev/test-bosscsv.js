// bosscsv.js の試験（架空の注文だけ）。 起動: node dev/test-bosscsv.js
const assert = require("assert");
const B = require("../bosscsv.js");
const H = ["モール注文番号", "モール名", "モール注文日時", "出荷ID", "倉庫", "送付先氏名", "送付先都道府県", "配送方法", "SKUコード", "商品名", "注文個数"];
const row = (id, ship, wh, sku, qty, name = "試験 太郎") => [id, "楽天市場", "2026/12/30 4:05:00", ship, wh, name, "東京都", "宅配便", sku, "商品,\"名\"\n2行目", qty];
const csv = rows => [H, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n") + "\r\n";
const master = [{ sku: "a", jan: "111", name: "A", set: "" }, { sku: "a2", jan: "", name: "A2本", set: "a*2" }, { sku: "belt", jan: "222", name: "ベルト", set: "" }, { sku: "blank", jan: "", name: "", set: "" }];
const read = (...f) => B.read(f.map(([name, rows]) => ({ name, text: csv(rows) })));

let b = read(["Ship_20261230140000.csv", [row("1", "s1", "毛呂山", "A2", 1), row("2", "s2", "RFC", "a", 1), row("3", "s3", "毛呂山", "belt", 1), row("3", "s4", "RFC", "a", 1), row("4", "s5", "毛呂山", "a", 1), row("6", "s6", "毛呂山", "a", 1)]]);
assert.deepStrictEqual([...b.orders.keys()], ["1", "3", "4", "6"]);
assert.deepStrictEqual([...b.other], [["2", "RFC"]]);
assert.strictEqual(b.orders.get("3").lines.length, 1);                 // 混在注文は毛呂山の行だけ
assert.strictEqual(b.orders.get("1").customer, "試験 様 / 東京都");
assert.strictEqual(b.orders.get("1").orderedAt, "2026-12-30 04:05");
assert.strictEqual(b.orders.get("1").lines[0].name, '商品,"名"\n2行目');
const it = (jan, qty) => [{ sku: "x", jan, qty }];
const list = [{ orderId: "1", status: "未処理", items: it("111,999", 2), warning: "" }, { orderId: "2", status: "未処理", items: it("111", 1) },
              { orderId: "4", status: "完了", items: it("111", 1) }, { orderId: "5", status: "未処理", items: it("111", 1) }, { orderId: "6", status: "未処理", items: it("111", 3) }];
const m = B.merge(list, b, master, { 3: "2026-12-30 15:00" });
assert.deepStrictEqual(m.orders.map(o => [o.orderId, o.boss]), [["1", "list"], ["3", "added"], ["6", "differs"]]);
assert.strictEqual(m.orders[1].printedAt, "2026-12-30 15:00");
assert.deepStrictEqual(m.notInBoss.map(o => [o.orderId, o.warehouse]), [["2", "RFC"], ["5", ""]]);
assert.deepStrictEqual(m.closed.map(o => o.orderId), ["4"]);
assert.ok(B.sameItems(it("", 2), it("111", 2)) && !B.sameItems(it("", 2), it("111", 1)));
// 複数ファイル: 同じ出荷IDは二重に数えず、後のファイルを使う
b = read(["Ship_20261230160000.csv", [row("1", "s1", "RFC", "a", 1)]], ["Ship_20261230140000.csv", [row("1", "s1", "毛呂山", "a", 1), row("7", "s7", "毛呂山", "a", 1)]]);
assert.deepStrictEqual([...b.orders.keys()], ["7"]);
assert.strictEqual(B.destination("ヤマダタロウ", "東京都"), "（氏名は送り状で確認） / 東京都");
assert.strictEqual(B.fileDate("Ship_20261230160342.csv"), "2026-12-30");
assert.throws(() => read(["Order_1.csv", [row("1", "s1", "", "a", 1)]]), /倉庫が空/);
assert.throws(() => read(["x.csv", [row("1", "s1", "毛呂山", "a", "")]]), /注文個数/);
assert.throws(() => B.read([{ name: "x.csv", text: "a,b\n1,2\n" }]), /列がありません/);
assert.throws(() => B.read([{ name: "x.csv", text: csv([row("1", "s", "毛呂山", "a", 1)]).slice(0, -8) }]), /途中で切れ/);
console.log("OK");
