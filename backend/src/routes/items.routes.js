import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { sanitizeCustomFields } from '../services/customFields.js';
import { postStockAdjustment } from '../services/stockAdjustmentService.js';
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
    const { search, type, group, category } = req.query;
    let sql = `SELECT * FROM items WHERE company_id = ?`;
    const params = [req.company.id];
    if (type && type !== 'ALL') {
      sql += ` AND item_type = ?`;
      params.push(type);
    }
    if (group) {
      sql += ` AND group_name = ?`;
      params.push(group);
    }
    if (category) {
      sql += ` AND category = ?`;
      params.push(category);
    }
    if (search) {
      sql += ` AND (name LIKE ? OR sku LIKE ? OR hsn_sac LIKE ? OR category LIKE ? OR group_name LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term, term, term);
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
      groupName = null,
      defaultQty = 1,
    } = req.body;
    const cleanName = String(name || '').trim();
    if (!cleanName) return res.status(400).json({ error: 'Item name is required.' });
    const type = itemType === 'SERVICE' ? 'SERVICE' : 'GOODS';
    if (!(Number(salePrice) > 0)) return res.status(400).json({ error: `${type === 'SERVICE' ? 'Rate' : 'Sale price'} is required and must be more than 0.` });
    const cf = await sanitizeCustomFields(req.company.id, 'ITEM', req.body.customFields);
    if (!cf.ok) return res.status(cf.statusCode).json({ error: cf.error });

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
    await query(`UPDATE items SET group_name = ?, custom_fields_json = ? WHERE id = ?`, [groupName ? String(groupName).trim().slice(0, 120) || null : null, cf.json, ins.insertId]);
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
    const current = (await query(`SELECT * FROM items WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]))[0];
    if (!current) return res.status(404).json({ error: 'Item not found.' });
    let cfJson;
    if (b.customFields !== undefined) {
      const cf = await sanitizeCustomFields(req.company.id, 'ITEM', b.customFields);
      if (!cf.ok) return res.status(cf.statusCode).json({ error: cf.error });
      cfJson = cf.json;
    }
    // A changed stock quantity is posted as a stock adjustment so every change has a reason and a trail.
    const newQty = b.stockQty !== undefined && b.stockQty !== '' && b.stockQty !== null ? Number(b.stockQty) : null;
    const stockChanged = newQty !== null && Number.isFinite(newQty) && current.item_type === 'GOODS' && (b.itemType ?? current.item_type) === 'GOODS'
      && Math.abs(newQty - Number(current.stock_qty || 0)) > 0.0005;
    if (stockChanged) {
      await withTransaction((conn) => postStockAdjustment(conn, req.company.id, {
        date: new Date().toISOString().slice(0, 10),
        reason: 'Stock count correction',
        notes: String(b.stockReason || 'Quantity edited on the item.').slice(0, 500),
        lines: [{ itemId: current.id, mode: 'SET', qty: Math.max(0, newQty) }],
        userId: req.user.id,
      }));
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
        null, // stock quantity changes go through postStockAdjustment above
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
    if (b.groupName !== undefined || cfJson !== undefined) {
      await query(
        `UPDATE items SET group_name = CASE WHEN ? THEN ? ELSE group_name END, custom_fields_json = CASE WHEN ? THEN ? ELSE custom_fields_json END WHERE id = ? AND company_id = ?`,
        [b.groupName !== undefined ? 1 : 0, b.groupName ? String(b.groupName).trim().slice(0, 120) || null : null, cfJson !== undefined ? 1 : 0, cfJson ?? null, req.params.id, req.company.id]
      );
    }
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
