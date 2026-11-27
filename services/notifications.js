const database = require("./database");

module.exports = {
  async sendOrderUpdate(order, payment) {
    const message = payment.status === "paid"
      ? `Payment received for ${order.id}. Your groceries are on the way!`
      : `We couldn't process payment for ${order.id}.`;
    await database.query(
      `INSERT INTO customer_notifications (customer_id, order_id, message)
       SELECT customer_id, id, $2 FROM orders WHERE order_ref = $1`,
      [order.id, message],
    );
  },

  async list(customerId) {
    const result = await database.query(
      `SELECT id, message, created_at
       FROM customer_notifications
       WHERE customer_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [customerId],
    );
    return result.rows.map((notification) => ({
      id: String(notification.id),
      message: notification.message,
      createdAt: new Date(notification.created_at).toISOString(),
    }));
  },
};
