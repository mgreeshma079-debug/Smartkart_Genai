module.exports = {
  async authorize(order) {
    return {
      id: `PAY-${order.id}`,
      orderId: order.id,
      provider: "mock",
      status: "paid",
      amount: order.total,
      currency: "INR",
      method: "Mock payment",
    };
  },
};
