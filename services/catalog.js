const products = [
  { id: "p1", name: "Avocado", detail: "Ripe & ready · 2 pcs", price: 119, mrp: 149, category: "Fresh picks", emoji: "🥑", photo: "photo-1523049673857-eb18f1d7b578", tone: "mint", badge: "Farm fresh" },
  { id: "p2", name: "Blueberries", detail: "125 g · Naturally sweet", price: 149, mrp: 179, category: "Fresh picks", emoji: "🫐", photo: "photo-1498557850523-fd3d118b962e", tone: "lilac", badge: "Top rated" },
  { id: "p3", name: "Greek Yogurt", detail: "Plain · 400 g", price: 89, mrp: 110, category: "Dairy & eggs", emoji: "🥣", photo: "photo-1488477181946-6428a0291777", tone: "cream", badge: "High protein" },
  { id: "p4", name: "Sourdough Bread", detail: "Artisan baked · 400 g", price: 129, mrp: 160, category: "Bakery", emoji: "🍞", photo: "photo-1509440159596-0249088772ff", tone: "peach", badge: "Just baked" },
  { id: "p5", name: "Almond Milk", detail: "Unsweetened · 1 L", price: 149, mrp: 180, category: "Dairy & eggs", emoji: "🥛", photo: "photo-1550583724-b2692b85b150", tone: "sky", badge: "Plant based" },
  { id: "p6", name: "Baby Spinach", detail: "Washed & ready · 100 g", price: 49, mrp: 60, category: "Fresh picks", emoji: "🥬", photo: "photo-1576045057995-568f588f82fb", tone: "lime", badge: "Farm fresh" },
  { id: "p7", name: "Dark Chocolate", detail: "70% cocoa · 100 g", price: 99, mrp: 125, category: "Snacks", emoji: "🍫", photo: "photo-1511381939415-e44015466834", tone: "rose", badge: "Bestseller" },
  { id: "p8", name: "Free-range Eggs", detail: "Pack of 6 · Grade A", price: 89, mrp: 105, category: "Dairy & eggs", emoji: "🥚", photo: "photo-1506976785307-8732e854ad03", tone: "butter", badge: "Protein rich" },
  { id: "p9", name: "Wildflower Honey", detail: "Raw & unfiltered · 250 g", price: 189, mrp: 220, category: "Pantry", emoji: "🍯", photo: "photo-1587049352851-8d4e89133924", tone: "butter", badge: "Local favourite" },
];

module.exports = {
  list() {
    return products.map((product) => ({ ...product }));
  },
};
