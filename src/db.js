import { DatabaseSync } from 'node:sqlite';

export function openDb(path = 'data.sqlite') {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile TEXT NOT NULL,
      name TEXT NOT NULL,
      brand TEXT,
      color TEXT,
      image_url TEXT,
      sizes TEXT,
      target_price REAL,
      created_at TEXT NOT NULL DEFAULT (date('now'))
    );
    CREATE TABLE IF NOT EXISTS sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      shop TEXT NOT NULL,
      shop_type TEXT NOT NULL DEFAULT 'public',
      url TEXT,
      price REAL,
      currency TEXT NOT NULL DEFAULT 'CZK',
      price_date TEXT,
      uncertain INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      price REAL NOT NULL,
      date TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile TEXT NOT NULL,
      shop TEXT NOT NULL DEFAULT 'all',
      code TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('percent','fixed')),
      value REAL NOT NULL,
      min_order REAL,
      valid_from TEXT,
      valid_to TEXT,
      note TEXT
    );
  `);
  // origin = 'wishlist' when the shop entry came from that shop's wishlist (the browser extension).
  // Only those can be removed when they disappear from the wishlist; shops added by hand never are.
  const sourceColumns = db.prepare('PRAGMA table_info(sources)').all().map((c) => c.name);
  if (!sourceColumns.includes('origin')) db.exec('ALTER TABLE sources ADD COLUMN origin TEXT');
  // availability = 'available', 'last_piece' or 'sold_out' as the shop showed it on the last wishlist
  // send (null when unknown). A sold-out shop is never the "cheapest".
  if (!sourceColumns.includes('availability')) db.exec('ALTER TABLE sources ADD COLUMN availability TEXT');
  // regular_price = the shop's own usual price shown next to a reduced one (null when not reduced).
  if (!sourceColumns.includes('regular_price')) db.exec('ALTER TABLE sources ADD COLUMN regular_price REAL');
  // A shop priced in another currency (Shopbop in USD): the price as the shop shows it. The CZK price
  // only changes when this changes, so the exchange rate moving is not a "price change".
  if (!sourceColumns.includes('foreign_price')) db.exec('ALTER TABLE sources ADD COLUMN foreign_price REAL');
  if (!sourceColumns.includes('foreign_currency')) db.exec('ALTER TABLE sources ADD COLUMN foreign_currency TEXT');
  // Suggested same-item pairs the person said are not the same ("12-48": the two item ids, smaller first).
  db.exec('CREATE TABLE IF NOT EXISTS match_dismissed (profile TEXT NOT NULL, pair TEXT NOT NULL, PRIMARY KEY (profile, pair))');
  // Per profile: the email address for target-price alerts.
  db.exec('CREATE TABLE IF NOT EXISTS profile_settings (profile TEXT PRIMARY KEY, email TEXT)');
  // Per profile and shop: delivery details the person entered (JSON), used over what the app knows.
  db.exec('CREATE TABLE IF NOT EXISTS shop_delivery (profile TEXT NOT NULL, shop TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (profile, shop))');
  // target_notified = the price an alert email was last sent for, so the same price is not emailed twice.
  const itemColumns = db.prepare('PRAGMA table_info(items)').all().map((c) => c.name);
  if (!itemColumns.includes('target_notified')) db.exec('ALTER TABLE items ADD COLUMN target_notified REAL');
  // Watch list: starred items are compared across shops automatically. watch_best = the cheapest offer
  // elsewhere at the last check (JSON), watch_notified = its delivered price when it was last emailed.
  if (!itemColumns.includes('watched')) db.exec('ALTER TABLE items ADD COLUMN watched INTEGER NOT NULL DEFAULT 0');
  if (!itemColumns.includes('watch_checked_at')) db.exec('ALTER TABLE items ADD COLUMN watch_checked_at TEXT');
  if (!itemColumns.includes('watch_best')) db.exec('ALTER TABLE items ADD COLUMN watch_best TEXT');
  if (!itemColumns.includes('watch_notified')) db.exec('ALTER TABLE items ADD COLUMN watch_notified REAL');
  // How many times in a row a watched item's check found no other shop (then it is checked weekly).
  if (!itemColumns.includes('watch_empty')) db.exec('ALTER TABLE items ADD COLUMN watch_empty INTEGER NOT NULL DEFAULT 0');
  // Google Shopping results per product, kept 7 days so opening Compare prices again (or after a
  // restart) costs no search. deep = it was a "Search harder" search.
  db.exec('CREATE TABLE IF NOT EXISTS google_cache (profile TEXT NOT NULL, item_id INTEGER NOT NULL, at TEXT NOT NULL, deep INTEGER NOT NULL DEFAULT 0, entry TEXT NOT NULL, PRIMARY KEY (profile, item_id))');
  // Google product tokens the app handed out (for /go), and the shops' own links once looked up.
  db.exec('CREATE TABLE IF NOT EXISTS google_links (token TEXT PRIMARY KEY, stores TEXT, at TEXT NOT NULL)');
  // Google searches the app used per month and purpose: click, watch, link.
  db.exec('CREATE TABLE IF NOT EXISTS serp_usage (month TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (month, kind))');
  // Weekly email of price drops and new sales: on unless switched off; when it was last sent and which
  // items were in it as "on sale" (so a sale is announced once).
  const settingColumns = db.prepare('PRAGMA table_info(profile_settings)').all().map((c) => c.name);
  if (!settingColumns.includes('digest')) db.exec('ALTER TABLE profile_settings ADD COLUMN digest INTEGER NOT NULL DEFAULT 1');
  if (!settingColumns.includes('digest_sent_at')) db.exec('ALTER TABLE profile_settings ADD COLUMN digest_sent_at TEXT');
  if (!settingColumns.includes('digest_sale_ids')) db.exec('ALTER TABLE profile_settings ADD COLUMN digest_sale_ids TEXT');
  return db;
}

const today = () => new Date().toISOString().slice(0, 10);

export function createStore(db) {
  const q = (sql) => db.prepare(sql);
  return {
    listItems(profile) {
      return q('SELECT * FROM items WHERE profile = ? ORDER BY id DESC').all(profile);
    },
    getItem(profile, id) {
      return q('SELECT * FROM items WHERE profile = ? AND id = ?').get(profile, id);
    },
    createItem(profile, i) {
      const r = q(
        'INSERT INTO items (profile, name, brand, color, image_url, sizes, target_price) VALUES (?,?,?,?,?,?,?)'
      ).run(profile, i.name, i.brand ?? null, i.color ?? null, i.image_url ?? null, i.sizes ?? null, i.target_price ?? null);
      return Number(r.lastInsertRowid);
    },
    updateItem(profile, id, i) {
      q('UPDATE items SET name = COALESCE(?, name), target_price = ?, sizes = COALESCE(?, sizes), image_url = COALESCE(?, image_url) WHERE profile = ? AND id = ?')
        .run(i.name ?? null, i.target_price ?? null, i.sizes ?? null, i.image_url ?? null, profile, id);
    },
    setImage(profile, id, imageUrl) {
      q('UPDATE items SET image_url = ? WHERE profile = ? AND id = ?').run(imageUrl, profile, id);
    },
    deleteItem(profile, id) {
      q('DELETE FROM items WHERE profile = ? AND id = ?').run(profile, id);
    },
    sourceBelongsTo(profile, sourceId) {
      return !!q(
        'SELECT 1 FROM sources s JOIN items i ON i.id = s.item_id WHERE s.id = ? AND i.profile = ?'
      ).get(sourceId, profile);
    },
    hasSourceUrl(profile, url) {
      return !!q('SELECT 1 FROM sources s JOIN items i ON i.id = s.item_id WHERE i.profile = ? AND s.url = ?').get(profile, url);
    },
    sourcesFor(itemId) {
      return q('SELECT * FROM sources WHERE item_id = ?').all(itemId);
    },
    addSource(itemId, s) {
      const r = q('INSERT INTO sources (item_id, shop, shop_type, url, price, currency, price_date, uncertain, origin, availability, regular_price) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(itemId, s.shop, s.shop_type ?? 'public', s.url ?? null, s.price ?? null, s.currency ?? 'CZK', s.price != null ? today() : null, s.uncertain ? 1 : 0, s.origin ?? null, s.availability ?? null, s.regular_price ?? null);
      const id = Number(r.lastInsertRowid);
      if (s.price != null) q('INSERT INTO price_history (source_id, price, date) VALUES (?,?,?)').run(id, s.price, today());
      return id;
    },
    setPrice(sourceId, price) {
      q('UPDATE sources SET price = ?, price_date = ? WHERE id = ?').run(price, today(), sourceId);
      q('INSERT INTO price_history (source_id, price, date) VALUES (?,?,?)').run(sourceId, price, today());
    },
    deleteSource(id) {
      q('DELETE FROM sources WHERE id = ?').run(id);
    },
    sourceByUrl(profile, url) {
      return q('SELECT s.* FROM sources s JOIN items i ON i.id = s.item_id WHERE i.profile = ? AND s.url = ?').get(profile, url);
    },
    markFromWishlist(sourceId) {
      q("UPDATE sources SET origin = 'wishlist' WHERE id = ?").run(sourceId);
    },
    setAvailability(sourceId, availability) {
      q('UPDATE sources SET availability = ? WHERE id = ?').run(availability, sourceId);
    },
    settings(profile) {
      const r = q('SELECT email, digest, digest_sent_at, digest_sale_ids FROM profile_settings WHERE profile = ?').get(profile);
      return { email: r?.email ?? null, digest: r ? Boolean(r.digest) : true, digest_sent_at: r?.digest_sent_at ?? null, digest_sale_ids: JSON.parse(r?.digest_sale_ids ?? '[]') };
    },
    setDigest(profile, on) {
      q('INSERT INTO profile_settings (profile, digest) VALUES (?, ?) ON CONFLICT(profile) DO UPDATE SET digest = excluded.digest').run(profile, on ? 1 : 0);
    },
    setDigestSent(profile, at, saleIds) {
      q('INSERT INTO profile_settings (profile, digest_sent_at, digest_sale_ids) VALUES (?, ?, ?) ON CONFLICT(profile) DO UPDATE SET digest_sent_at = excluded.digest_sent_at, digest_sale_ids = excluded.digest_sale_ids')
        .run(profile, at, JSON.stringify(saleIds));
    },
    profiles() {
      return q('SELECT DISTINCT profile FROM items').all().map((r) => r.profile);
    },
    setWatched(profile, id, on) {
      q('UPDATE items SET watched = ?, watch_notified = CASE WHEN ? THEN watch_notified ELSE NULL END WHERE profile = ? AND id = ?').run(on ? 1 : 0, on ? 1 : 0, profile, id);
    },
    watchedItems(profile) {
      return q('SELECT * FROM items WHERE profile = ? AND watched = 1 ORDER BY watch_checked_at IS NOT NULL, watch_checked_at').all(profile);
    },
    setWatchResult(profile, id, best, at) {
      q('UPDATE items SET watch_best = ?, watch_checked_at = ? WHERE profile = ? AND id = ?').run(best ? JSON.stringify(best) : null, at, profile, id);
    },
    setWatchEmpty(profile, id, n) {
      q('UPDATE items SET watch_empty = ? WHERE profile = ? AND id = ?').run(n, profile, id);
    },
    googleCacheGet(profile, itemId) {
      const r = q('SELECT at, deep, entry FROM google_cache WHERE profile = ? AND item_id = ?').get(profile, itemId);
      return r ? { at: r.at, deep: Boolean(r.deep), entry: JSON.parse(r.entry) } : null;
    },
    googleCacheSet(profile, itemId, entry, deep) {
      q('INSERT INTO google_cache (profile, item_id, at, deep, entry) VALUES (?, ?, ?, ?, ?) ON CONFLICT(profile, item_id) DO UPDATE SET at = excluded.at, deep = excluded.deep, entry = excluded.entry')
        .run(profile, itemId, new Date().toISOString(), deep ? 1 : 0, JSON.stringify(entry));
    },
    shopTokenAdd(token) {
      q('INSERT OR IGNORE INTO google_links (token, stores, at) VALUES (?, NULL, ?)').run(token, new Date().toISOString());
    },
    shopTokenGet(token) {
      const r = q('SELECT stores FROM google_links WHERE token = ?').get(token);
      return r ? { stores: r.stores ? JSON.parse(r.stores) : null } : null;
    },
    shopTokenResolve(token, stores) {
      q('UPDATE google_links SET stores = ? WHERE token = ?').run(JSON.stringify(stores), token);
    },
    usageAdd(kind, month = new Date().toISOString().slice(0, 7)) {
      q('INSERT INTO serp_usage (month, kind, n) VALUES (?, ?, 1) ON CONFLICT(month, kind) DO UPDATE SET n = n + 1').run(month, kind);
    },
    usage(month = new Date().toISOString().slice(0, 7)) {
      const out = { click: 0, watch: 0, link: 0 };
      for (const r of q('SELECT kind, n FROM serp_usage WHERE month = ?').all(month)) out[r.kind] = r.n;
      return out;
    },
    setWatchNotified(profile, id, total) {
      q('UPDATE items SET watch_notified = ? WHERE profile = ? AND id = ?').run(total, profile, id);
    },
    setEmail(profile, email) {
      q('INSERT INTO profile_settings (profile, email) VALUES (?, ?) ON CONFLICT(profile) DO UPDATE SET email = excluded.email').run(profile, email);
    },
    deliveryOverrides(profile) {
      return Object.fromEntries(q('SELECT shop, data FROM shop_delivery WHERE profile = ?').all(profile).map((r) => [r.shop, JSON.parse(r.data)]));
    },
    setDelivery(profile, shop, data) {
      if (data == null) q('DELETE FROM shop_delivery WHERE profile = ? AND shop = ?').run(profile, shop);
      else q('INSERT INTO shop_delivery (profile, shop, data) VALUES (?, ?, ?) ON CONFLICT(profile, shop) DO UPDATE SET data = excluded.data').run(profile, shop, JSON.stringify(data));
    },
    itemIdOfSource(sourceId) {
      return q('SELECT item_id FROM sources WHERE id = ?').get(sourceId)?.item_id ?? null;
    },
    setTargetNotified(profile, id, price) {
      q('UPDATE items SET target_notified = ? WHERE profile = ? AND id = ?').run(price, profile, id);
    },
    setForeignPrice(sourceId, amount, currency) {
      q('UPDATE sources SET foreign_price = ?, foreign_currency = ? WHERE id = ?').run(amount, currency, sourceId);
    },
    setRegularPrice(sourceId, regularPrice) {
      q('UPDATE sources SET regular_price = ? WHERE id = ?').run(regularPrice, sourceId);
    },
    // Records the price seen today. Returns true when it differs from the last known price.
    // The same price on a new day is recorded too, so the trend shows it stayed the same.
    updatePrice(sourceId, price) {
      const s = q('SELECT price, price_date FROM sources WHERE id = ?').get(sourceId);
      if (!s || (s.price === price && s.price_date === today())) return false;
      this.setPrice(sourceId, price);
      return s.price !== price;
    },
    // Every entry of one shop in this profile, with its product and how many shops the product has.
    shopEntries(profile, shop) {
      return q(
        `SELECT s.id AS source_id, s.url, s.origin, s.price, i.id AS item_id, i.brand, i.name, i.color, i.image_url,
                (SELECT COUNT(*) FROM sources s2 WHERE s2.item_id = s.item_id) AS shops
         FROM sources s JOIN items i ON i.id = s.item_id WHERE i.profile = ? AND s.shop = ?`
      ).all(profile, shop);
    },
    dismissedPairs(profile) {
      return new Set(q('SELECT pair FROM match_dismissed WHERE profile = ?').all(profile).map((r) => r.pair));
    },
    dismissPair(profile, pair) {
      q('INSERT OR IGNORE INTO match_dismissed (profile, pair) VALUES (?, ?)').run(profile, pair);
    },
    // Combines two products the person confirmed are the same item: the second one's shops (with their
    // price history) move to the first, empty details of the first are filled from the second, and the
    // second product is deleted. Returns { photoToDrop } (the second photo when it is no longer used),
    // or null when either product is not this profile's.
    mergeItems(profile, keepId, mergeId) {
      const keep = this.getItem(profile, keepId);
      const merge = this.getItem(profile, mergeId);
      if (!keep || !merge || keepId === mergeId) return null;
      q('UPDATE sources SET item_id = ?, uncertain = 0 WHERE item_id = ?').run(keepId, mergeId);
      q(`UPDATE items SET brand = COALESCE(brand, ?), color = COALESCE(color, ?), sizes = COALESCE(sizes, ?),
           image_url = COALESCE(image_url, ?), target_price = COALESCE(target_price, ?) WHERE id = ? AND profile = ?`)
        .run(merge.brand, merge.color, merge.sizes, merge.image_url, merge.target_price, keepId, profile);
      q('DELETE FROM items WHERE id = ? AND profile = ?').run(mergeId, profile);
      return { photoToDrop: keep.image_url && merge.image_url !== keep.image_url ? merge.image_url : null };
    },
    // Removes one shop entry; the product goes too when it has no shop left. Returns its photo if deleted.
    removeShopEntry(profile, sourceId) {
      const s = q('SELECT s.item_id, i.image_url FROM sources s JOIN items i ON i.id = s.item_id WHERE s.id = ? AND i.profile = ?').get(sourceId, profile);
      if (!s) return null;
      q('DELETE FROM sources WHERE id = ?').run(sourceId);
      if (q('SELECT COUNT(*) AS n FROM sources WHERE item_id = ?').get(s.item_id).n === 0) {
        q('DELETE FROM items WHERE id = ? AND profile = ?').run(s.item_id, profile);
        return { itemDeleted: true, image_url: s.image_url };
      }
      return { itemDeleted: false, image_url: null };
    },
    historyFor(itemId) {
      return q(
        `SELECT h.date, h.price, s.shop FROM price_history h JOIN sources s ON s.id = h.source_id
         WHERE s.item_id = ? ORDER BY h.date, h.id`
      ).all(itemId);
    },
    listCodes(profile) {
      return q('SELECT * FROM codes WHERE profile = ? ORDER BY id DESC').all(profile);
    },
    addCode(profile, c) {
      const r = q('INSERT INTO codes (profile, shop, code, type, value, min_order, valid_from, valid_to, note) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(profile, c.shop || 'all', c.code, c.type, c.value, c.min_order ?? null, c.valid_from ?? null, c.valid_to ?? null, c.note ?? null);
      return Number(r.lastInsertRowid);
    },
    deleteCode(profile, id) {
      q('DELETE FROM codes WHERE profile = ? AND id = ?').run(profile, id);
    },
  };
}
