// server.js
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const AdminModel = require("./models/Admin/Admin.model");
const morgan = require("morgan");
const { reconcile } = require('./lib/quiz');
const { deliverPending } = require('./lib/quizNotifications');

const app = express();

require("dotenv").config();

// Middleware
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(morgan("dev"));

const PORT = process.env.PORT || 5000;

if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32 || process.env.AUTH_SECRET.startsWith('replace-')) throw new Error('Set AUTH_SECRET to a unique secret of at least 32 characters');
if (process.env.ADMIN_PASSWORD && (process.env.ADMIN_PASSWORD.length < 12 || process.env.ADMIN_PASSWORD.startsWith('replace-'))) throw new Error('Set ADMIN_PASSWORD to a unique password of at least 12 characters');

async function initAdmin() {
  const username = process.env.ADMIN_USERNAME?.trim();
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) return;

  // There is one configured administrator. Keep its database record in sync with .env
  // so password and username changes take effect after a server restart.
  const admin = await AdminModel.findOne({ username }) || await AdminModel.findOne();
  if (!admin) {
    await AdminModel.create({ username, password: await bcrypt.hash(password, 12), email: process.env.ADMIN_EMAIL || undefined });
    return;
  }
  admin.username = username;
  if (!admin.password?.startsWith('$2') || !(await bcrypt.compare(password, admin.password))) {
    admin.password = await bcrypt.hash(password, 12);
  }
  if (process.env.ADMIN_EMAIL) admin.email = process.env.ADMIN_EMAIL;
  if (admin.isModified()) await admin.save();
}

// MongoDB Connection
mongoose
  .connect(process.env.MONGO_URI)
  .then(async () => {
    await initAdmin();
    console.log("MongoDB connected");
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
    reconcile().catch(console.error);
    setInterval(() => reconcile().catch(console.error), 30000).unref();
    deliverPending().catch(console.error);
    setInterval(() => deliverPending().catch(console.error), 30000).unref();
  })
  .catch((err) => {
    console.error("MongoDB connection error:", err);
  });

// Routes

app.use("/api", require("./routes/routes"));
app.use((error, req, res, next) => {
  const status = error.status || (error.code === 11000 ? 409 : error.name === 'ValidationError' || error.name === 'CastError' ? 400 : 500);
  if (status === 500) console.error(error);
  res.status(status).json({ Error: status === 500 ? 'Internal server error' : error.message });
});
