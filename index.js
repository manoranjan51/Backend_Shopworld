const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");

// Load env variables first
dotenv.config();

const connectDB = require("./config/db.js");
// Connect database
connectDB();

const app = express();
const allowedOrigins = [
    ...(process.env.NODE_ENV === "production" ? [] : [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]),
    ...(process.env.FRONTEND_URLS || process.env.FRONTEND_URL || "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
];
app.use(cors({
    origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error("Origin is not allowed by CORS"));
    },
    credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({extended: true}));

app.get("/", (req, res) => {
    res.send("ShopWorld backend is working");
});

app.use("/api/auth",require("./routes/authroutes"));
app.use("/api/product",require('./routes/productroutes'));
app.use("/api/orders",require('./routes/orderroutes'));
app.use("/api/payment",require('./routes/paymentroutes'));
app.use("/api/analytics",require('./routes/analyticsroutes'));
app.use("/api/chatbot",require("./routes/chatbotroutes"));


const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});