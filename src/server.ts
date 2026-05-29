import express from "express";
import * as ctrl from "./controllers";

const app = express();
app.use(express.json());

const PORT = 3000;

app.post("/api/reset", ctrl.resetSystem);
app.post("/api/users", ctrl.createUser);
app.post("/api/orders", ctrl.placeOrder);

app.get("/api/users/:userId/balance", ctrl.getUserBalance);
app.get("/api/users/:userId/positions", ctrl.getUserPositions);
app.get("/api/orderbook/:symbol", ctrl.getOrderBook);

app.get("/api/insurance-fund/:symbol", ctrl.getInsuranceFund);
app.get("/api/adl-events", ctrl.getAdlEvents);

app.listen(PORT, () => {
  console.log(`CEX Active on Port ${PORT}`);
});