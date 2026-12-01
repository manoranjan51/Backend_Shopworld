require("dotenv").config();

const mongoose = require("mongoose");
const Product = require("../model/Productmodel");

const products = [
  {
    name: "Soft Neutral Throw Pillow",
    description: "A softly textured neutral cushion, styled with relaxed layers to add a warm, comfortable touch to a living room.",
    price: 1299,
    categeory: "Home & Living",
    stock: 24,
    imageUrl: "https://images.unsplash.com/photo-1578500494198-246f612d3b3d?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Nordic Wooden Stool",
    description: "A simple, light-wood stool with a clean silhouette for an extra seat, a bedside perch or a quiet corner.",
    price: 12999,
    categeory: "Home & Living",
    stock: 7,
    imageUrl: "https://images.unsplash.com/photo-1503602642458-232111445657?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Amber Glow Candle",
    description: "A softly scented candle in warm amber glass. Light it for an easy evening reset or a little extra atmosphere.",
    price: 799,
    categeory: "Home & Living",
    stock: 32,
    imageUrl: "https://images.unsplash.com/photo-1603006905003-be475563bc59?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Arc Floor Lamp",
    description: "A minimal charcoal floor lamp with an adjustable shade, made for focused reading light and calm corners.",
    price: 3499,
    categeory: "Lighting",
    stock: 12,
    imageUrl: "https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Stacked Stoneware Plates",
    description: "A coordinated stack of softly glazed stoneware plates for everyday meals and unhurried dinners.",
    price: 1499,
    categeory: "Kitchen & Dining",
    stock: 40,
    imageUrl: "https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Clear Day Glass Bottle",
    description: "A reusable glass bottle with a clean, simple shape to keep water close at your desk, at home or on the go.",
    price: 749,
    categeory: "Kitchen & Dining",
    stock: 28,
    imageUrl: "https://images.unsplash.com/photo-1602143407151-7111542de6e8?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Studio Wall Lamp",
    description: "A neat black wall lamp that brings practical task lighting and a crisp, modern accent to a room.",
    price: 2799,
    categeory: "Lighting",
    stock: 15,
    imageUrl: "https://images.unsplash.com/photo-1494438639946-1ebd1d20bf85?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Everyday Writing Journal",
    description: "A paper journal for lists, sketches and passing thoughts, captured one handwritten page at a time.",
    price: 499,
    categeory: "Accessories",
    stock: 55,
    imageUrl: "https://images.unsplash.com/photo-1544816155-12df9643f363?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Natural Canvas Tote",
    description: "A roomy, reusable canvas tote for market trips, books and the things you like to keep close.",
    price: 899,
    categeory: "Accessories",
    stock: 30,
    imageUrl: "https://images.unsplash.com/photo-1544816155-12df9643f363?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Everyday Smartwatch",
    description: "A streamlined smartwatch with a clean display and a comfortable band for keeping your day in view.",
    price: 4599,
    categeory: "Accessories",
    stock: 11,
    imageUrl: "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Round Frame Sunglasses",
    description: "Lightweight round-frame sunglasses with dark lenses for bright commutes and relaxed weekends.",
    price: 1599,
    categeory: "Accessories",
    stock: 18,
    imageUrl: "https://images.unsplash.com/photo-1511499767150-a48a237f0083?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Act+Acre Restorative Hair Mask",
    description: "A restorative hair mask from Act+Acre, pictured in its original packaging. Add a little care to your weekly routine.",
    price: 2499,
    categeory: "Beauty & Wellness",
    stock: 8,
    imageUrl: "https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Polaroid OneStep 2 Instant Camera",
    description: "The Polaroid OneStep 2 instant camera, pictured in its original design, for turning favorite moments into prints.",
    price: 8999,
    categeory: "Tech & Gadgets",
    stock: 6,
    imageUrl: "https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Everyday Ceramic Mug",
    description: "A softly rounded white ceramic mug with a comfortable handle for coffee, tea and slow starts.",
    price: 549,
    categeory: "Kitchen & Dining",
    stock: 40,
    imageUrl: "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Midday Linen Dress",
    description: "A breathable linen dress with an easy silhouette, practical pockets and a relaxed waist for warm everyday wear.",
    price: 2499,
    categeory: "Dresses",
    sizeOptions: ["XS", "S", "M", "L", "XL"],
    stock: 20,
    imageUrl: "https://images.unsplash.com/photo-1595777457583-95e059d581b8?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Classic Black Midi Dress",
    description: "A polished black midi dress with a flattering neckline and comfortable fit for dinners, events and evenings out.",
    price: 3299,
    categeory: "Dresses",
    sizeOptions: ["XS", "S", "M", "L", "XL"],
    stock: 16,
    imageUrl: "https://images.unsplash.com/photo-1566174053879-31528523f8ae?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Summer Floral Maxi Dress",
    description: "A light floral maxi dress designed with a flowing skirt and softly defined waist for effortless summer days.",
    price: 2799,
    categeory: "Dresses",
    sizeOptions: ["XS", "S", "M", "L", "XL"],
    stock: 18,
    imageUrl: "https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Wireless Gaming Controller",
    description: "An ergonomic wireless controller with responsive triggers and textured grips for long, comfortable gaming sessions.",
    price: 3499,
    categeory: "Gaming",
    stock: 14,
    imageUrl: "https://images.unsplash.com/photo-1592840496694-26d035b52b48?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "RGB Gaming Keyboard",
    description: "A compact mechanical gaming keyboard with customizable RGB lighting and tactile keys for play and everyday work.",
    price: 4999,
    categeory: "Gaming",
    stock: 10,
    imageUrl: "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Precision Gaming Mouse",
    description: "A lightweight gaming mouse with adjustable DPI, programmable buttons and a precision sensor for competitive play.",
    price: 2199,
    categeory: "Gaming",
    stock: 22,
    imageUrl: "https://images.unsplash.com/photo-1527814050087-3793815479db?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Gaming Headset",
    description: "A comfortable over-ear headset with clear voice chat, adjustable headband and immersive surround sound.",
    price: 3899,
    categeory: "Gaming",
    stock: 13,
    imageUrl: "https://images.unsplash.com/photo-1599669454699-248893623440?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "The Art of Slow Living",
    description: "An inviting paperback on creating quieter routines, thoughtful habits and more meaningful everyday moments.",
    price: 699,
    categeory: "Books",
    stock: 35,
    imageUrl: "https://images.unsplash.com/photo-1544947950-fa07a98d237f?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Modern Fiction Collection",
    description: "A curated hardcover edition of contemporary stories, selected for readers who enjoy memorable characters and vivid writing.",
    price: 1299,
    categeory: "Books",
    stock: 24,
    imageUrl: "https://images.unsplash.com/photo-1495446815901-a7297e633e8d?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "A Year of Creative Ideas",
    description: "A practical illustrated book filled with prompts, projects and simple exercises to inspire a more creative routine.",
    price: 899,
    categeory: "Books",
    stock: 27,
    imageUrl: "https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Worlds in Reading",
    description: "A beautifully bound paperback collection for relaxed reading, travel days and long evenings with a good story.",
    price: 799,
    categeory: "Books",
    stock: 32,
    imageUrl: "https://images.unsplash.com/photo-1516979187457-637abb4f9353?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Leaf & Light Ceramic Planter",
    description: "A softly finished ceramic planter with a clean shape that brings a little greenery to shelves, desks and sunny windowsills.",
    price: 899,
    categeory: "Home & Living",
    stock: 26,
    imageUrl: "https://images.unsplash.com/photo-1485955900006-10f4d324d411?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Soft-Knit Everyday Throw",
    description: "A lightweight woven throw with a relaxed texture for cool evenings, reading corners and an extra layer on the sofa.",
    price: 1899,
    categeory: "Home & Living",
    stock: 19,
    imageUrl: "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Pocket Bluetooth Speaker",
    description: "A compact portable speaker with clear sound and a simple carry-friendly design for music at home or on the go.",
    price: 2599,
    categeory: "Tech & Gadgets",
    stock: 17,
    imageUrl: "https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Extended Gaming Desk Mat",
    description: "A smooth, generously sized desk mat that gives your keyboard and mouse a comfortable, steady surface for gaming.",
    price: 1199,
    categeory: "Gaming",
    stock: 25,
    imageUrl: "https://images.unsplash.com/photo-1612287230202-1ff1d85d1bdf?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "The Little Garden Handbook",
    description: "A friendly illustrated guide to choosing plants, caring for them through the seasons and making a greener home.",
    price: 949,
    categeory: "Books",
    stock: 21,
    imageUrl: "https://images.unsplash.com/photo-1543002588-bfa74002ed7e?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Garden Party Wrap Dress",
    description: "A breezy wrap dress with a softly defined waist and an easy flowing skirt for sunny afternoons and special occasions.",
    price: 2999,
    categeory: "Dresses",
    sizeOptions: ["XS", "S", "M", "L", "XL"],
    stock: 15,
    imageUrl: "https://images.unsplash.com/photo-1596783074918-c84cb06531ca?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Cocoa & Co. Dark Chocolate Collection",
    description: "A gift-ready selection of rich dark chocolate squares with a smooth finish for an after-dinner treat or a thoughtful gift.",
    price: 899,
    categeory: "Chocolate",
    stock: 32,
    imageUrl: "https://images.unsplash.com/photo-1606313564200-e75d5e30476c?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Sea Salt Caramel Chocolate Bites",
    description: "Bite-sized chocolates with a soft caramel center and a delicate sprinkle of sea salt for a sweet-and-salty snack.",
    price: 499,
    categeory: "Chocolate",
    stock: 45,
    imageUrl: "https://images.unsplash.com/photo-1548907040-4d42faa1bd34?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Retro Runner Sneakers",
    description: "Lightweight everyday sneakers with a cushioned sole and a classic low-profile shape for casual walks and weekends.",
    price: 2799,
    categeory: "Shoes",
    stock: 24,
    imageUrl: "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Cloudstep Everyday Sneakers",
    description: "Comfort-first sneakers with a breathable upper and supportive cushioning for busy days on your feet.",
    price: 3299,
    categeory: "Shoes",
    stock: 18,
    imageUrl: "https://images.unsplash.com/photo-1600185365483-26d7a4cc7519?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Oakline Coffee Table",
    description: "A clean-lined coffee table with a warm oak finish and a practical lower shelf for books, trays and everyday essentials.",
    price: 8499,
    categeory: "Furniture",
    stock: 8,
    imageUrl: "https://images.unsplash.com/photo-1499933374294-4584851497cc?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "Sage Modular Sofa",
    description: "A comfortable, softly upholstered sofa with a relaxed profile that brings an inviting focal point to a living room.",
    price: 24999,
    categeory: "Furniture",
    stock: 4,
    imageUrl: "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=900&q=85",
  },
  {
    name: "One Rupee Payment Test Item (Test Only)",
    description: "A development-only product for checking the payment flow. Hidden from the collection in production.",
    price: 1,
    categeory: "Payment Testing",
    stock: 100,
    imageUrl: "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=900&q=85",
    isTestProduct: true,
  },
];

const seedProducts = async () => {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required. Configure backend/.env before seeding.");
  }

  await mongoose.connect(process.env.MONGO_URI);
  const operations = products.map((product) => ({
    updateOne: {
      filter: {name: product.name},
      update: product.sizeOptions
        ? {
          $set: {sizeOptions: product.sizeOptions},
          $setOnInsert: Object.fromEntries(Object.entries(product).filter(([key]) => key !== "sizeOptions")),
        }
        : {$setOnInsert: product},
      upsert: true,
    },
  }));
  const result = await Product.bulkWrite(operations);
  console.log(`Product seed complete: ${result.upsertedCount} added, ${result.matchedCount} already present.`);
};

seedProducts()
  .catch((error) => {
    console.error("Product seeding failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
