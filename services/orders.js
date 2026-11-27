const { randomUUID } = require("node:crypto");
const database = require("./database");

const ORDER_SELECT = `
  SELECT o.id AS database_id, o.order_ref, o.subtotal_rupees, o.delivery_fee_rupees,
    o.total_rupees, o.status, o.payment_status, o.created_at, o.customer_id,
    oi.id AS order_item_id, oi.product_id, oi.product_name, oi.unit_price_rupees,
    oi.quantity, oi.line_total_rupees
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
`;

function mapOrders(rows) {
  const groupedOrders = new Map();
  for (const row of rows) {
    let order = groupedOrders.get(row.database_id);
    if (!order) {
      order = {
        id: row.order_ref,
        items: [],
        subtotal: Number(row.subtotal_rupees),
        deliveryFee: Number(row.delivery_fee_rupees),
        total: Number(row.total_rupees),
        status: row.status,
        paymentStatus: row.payment_status,
        createdAt: new Date(row.created_at).toISOString(),
        eta: "8–12 min",
      };
      groupedOrders.set(row.database_id, order);
    }
    if (row.order_item_id !== null) {
      order.items.push({
        product: {
          id: row.product_id,
          name: row.product_name,
          price: Number(row.unit_price_rupees),
        },
        quantity: Number(row.quantity),
        lineTotal: Number(row.line_total_rupees),
      });
    }
  }
  return [...groupedOrders.values()];
}

function mapOrder(rows) {
  return mapOrders(rows)[0] || null;
}

module.exports = {
  async create(customerId, cart) {
    return database.transaction(async (client) => {
      const insertedOrder = await client.query(
        `INSERT INTO orders (customer_id, subtotal_rupees, delivery_fee_rupees, total_rupees)
         VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
        [customerId, cart.subtotal, cart.deliveryFee, cart.total],
      );
      const databaseId = insertedOrder.rows[0].id;
      const orderRef = `SC-${String(databaseId).padStart(6, "0")}`;
      await client.query("UPDATE orders SET order_ref = $1 WHERE id = $2", [orderRef, databaseId]);

      for (const { product, quantity, lineTotal } of cart.items) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, product_name, unit_price_rupees, quantity, line_total_rupees)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [databaseId, product.id, product.name, product.price, quantity, lineTotal],
        );
      }

      await client.query(
        `INSERT INTO payment_records (id, order_id, provider_reference, amount_rupees)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), databaseId, `PAY-${orderRef}`, cart.total],
      );
      await client.query("DELETE FROM customer_carts WHERE customer_id = $1", [customerId]);

      return {
        id: orderRef,
        items: cart.items,
        subtotal: cart.subtotal,
        deliveryFee: cart.deliveryFee,
        total: cart.total,
        status: "confirmed",
        paymentStatus: "processing",
        createdAt: new Date(insertedOrder.rows[0].created_at).toISOString(),
        eta: "8–12 min",
      };
    });
  },

  async setPaymentStatus(orderRef, paymentStatus) {
    return database.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE payment_records SET status = $2,
          completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE order_id = (SELECT id FROM orders WHERE order_ref = $1)
         RETURNING order_id`,
        [orderRef, paymentStatus],
      );
      if (!updated.rowCount) return null;
      await client.query("UPDATE orders SET payment_status = $2 WHERE id = $1", [updated.rows[0].order_id, paymentStatus]);
      const result = await client.query(`${ORDER_SELECT} WHERE o.order_ref = $1`, [orderRef]);
      return mapOrder(result.rows);
    });
  },

  async getById(orderRef, customerId) {
    const result = await database.query(
      `${ORDER_SELECT} WHERE o.order_ref = $1 AND o.customer_id = $2`,
      [orderRef, customerId],
    );
    return mapOrder(result.rows);
  },

  async list(customerId) {
    const result = await database.query(
      `${ORDER_SELECT} WHERE o.customer_id = $1 ORDER BY o.created_at DESC, oi.id`,
      [customerId],
    );
    return mapOrders(result.rows);
  },
};
