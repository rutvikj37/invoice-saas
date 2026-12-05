import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use(requireWritePermission('items.write'));
router.use((req, res, next) => (req.method === 'DELETE' ? requirePermission('records.delete')(req, res, next) : next()));
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const { search, type } = req.query;
    let sql = `SELECT * FROM items WHERE company_id = ?`;
    const params = [req.company.id];
    if (type && type !== 'ALL') {
      sql += ` AND item_type = ?`;
      params.push(type);
    }
    if (search) {
      sql += ` AND (name LIKE ? OR sku LIKE ? OR hsn_sac LIKE ? OR category LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term, term);
    }
    sql += ` ORDER BY name ASC`;
    const items = await query(sql, params);
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const {
      itemType = 'GOODS',
      name,
      sku = '',
      hsnSac = '',
      unit = 'Nos',
      salePrice = 0,
      purchasePrice = 0,
      gstRate = 18,
      stockQty = 0,
      lowStockAlert = 5,
      description = '',
      mrp = null,
      category = null,
      defaultQty = 1,
    } = req.body;
    const cleanName = String(name || '').trim();
    if (!cleanName) return res.status(400).json({ error: 'Item name is required.' });
    const type = itemType === 'SERVICE' ? 'SERVICE' : 'GOODS';

    const ins = await query(
      `INSERT INTO items (company_id, item_type, name, sku, hsn_sac, unit, sale_price, purchase_price, gst_rate, stock_qty, low_stock_alert, description, mrp, category, default_qty)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.company.id, type, cleanName, sku, hsnSac, unit || (type === 'SERVICE' ? 'Hrs' : 'Nos'),
        Number(salePrice), Number(purchasePrice), Number(gstRate),
        type === 'SERVICE' ? 0 : Number(stockQty), type === 'SERVICE' ? 0 : Number(lowStockAlert), description,
        mrp === '' || mrp === null || mrp === undefined ? null : Number(mrp), category || null, Number(defaultQty || 1),
      ]
    );
    const rows = await query(`SELECT * FROM items WHERE id = ?`, [ins.insertId]);
    res.status(201).json({ item: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const b = req.body;
    const cleanName = b.name !== undefined ? String(b.name || '').trim() : null;
    if (b.name !== undefined && !cleanName) {
      return res.status(400).json({ error: 'Item name is required.' });
    }
    await query(
      `UPDATE items SET
        item_type = COALESCE(?, item_type),
        name = COALESCE(?, name),
        sku = COALESCE(?, sku),
        hsn_sac = COALESCE(?, hsn_sac),
        unit = COALESCE(?, unit),
        sale_price = COALESCE(?, sale_price),
        purchase_price = COALESCE(?, purchase_price),
        gst_rate = COALESCE(?, gst_rate),
        stock_qty = COALESCE(?, stock_qty),
        low_stock_alert = COALESCE(?, low_stock_alert),
        description = COALESCE(?, description),
        mrp = CASE WHEN ? THEN ? ELSE mrp END,
        category = COALESCE(?, category),
        default_qty = COALESCE(?, default_qty)
       WHERE id = ? AND company_id = ?`,
      [
        b.itemType ?? null,
        cleanName,
        b.sku ?? null,
        b.hsnSac ?? null,
        b.unit ?? null,
        b.salePrice !== undefined ? Number(b.salePrice) : null,
        b.purchasePrice !== undefined ? Number(b.purchasePrice) : null,
        b.gstRate !== undefined ? Number(b.gstRate) : null,
        b.stockQty !== undefined ? Number(b.stockQty) : null,
        b.lowStockAlert !== undefined ? Number(b.lowStockAlert) : null,
        b.description ?? null,
        b.mrp !== undefined ? 1 : 0,
        b.mrp === '' || b.mrp === null || b.mrp === undefined ? null : Number(b.mrp),
        b.category ?? null,
        b.defaultQty !== undefined ? Number(b.defaultQty || 1) : null,
        req.params.id,
        req.company.id,
      ]
    );
    const rows = await query(`SELECT * FROM items WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Item not found.' });
    res.json({ item: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await query(`DELETE FROM items WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
