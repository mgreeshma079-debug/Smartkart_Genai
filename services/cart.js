const database = require("./database");

async function getCart(customerId, products) {
  const result = await database.query(
    "SELECT product_id, quantity FROM customer_carts WHERE customer_id = $1 ORDER BY updated_at",
    [customerId],
  );
  const items = result.rows
    .map(({ product_id: productId, quantity }) => {
      const product = products.find((entry) => entry.id === productId);
      return product ? { product, quantity, lineTotal: product.price * quantity } : null;
    })
    .filter(Boolean);
  const subtotal = items.reduce((total, item) => total + item.lineTotal, 0);
  const deliveryFee = subtotal === 0 || subtotal >= 299 ? 0 : 25;
  return { items, subtotal, deliveryFee, total: subtotal + deliveryFee };
}

async function addItem(customerId, productId, quantity, products) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
    return { status: 400, error: "Quantity must be between 1 and 20" };
  }
  if (!products.some((product) => product.id === productId)) {
    return { status: 404, error: "Product not found" };
  }
  await database.query(
    `INSERT INTO customer_carts (customer_id, product_id, quantity)
     VALUES ($1, $2, $3)
     ON CONFLICT (customer_id, product_id)
     DO UPDATE SET quantity = MIN(20, customer_carts.quantity + EXCLUDED.quantity),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [customerId, productId, quantity],
  );
  return { status: 200 };
}

async function removeItem(customerId, productId) {
  await database.query("DELETE FROM customer_carts WHERE customer_id = $1 AND product_id = $2", [customerId, productId]);
}

async function clear(customerId) {
  await database.query("DELETE FROM customer_carts WHERE customer_id = $1", [customerId]);
}

module.exports = { addItem, clear, getCart, removeItem };
