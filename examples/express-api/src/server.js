import express from "express";
import cors from "cors";
import { auth } from "./routes/auth.js";
import { orders } from "./routes/orders.js";
import { webhooks } from "./routes/webhooks.js";
import { startJobs } from "./jobs/cleanup.js";

const app = express();
app.use(cors());
app.use("/webhooks", webhooks); // before json parser (needs raw body)
app.use(express.json());
app.use("/auth", auth);
app.use("/orders", orders);
app.get("/health", (_req, res) => res.send("ok"));

startJobs();
app.listen(process.env.PORT || 8080, () => console.log("listening"));
