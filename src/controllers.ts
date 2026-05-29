import type { Request, Response } from "express";
import { PerpetualCexEngine } from "./engine";
import type { PerpOrder } from "./types";

const engine = new PerpetualCexEngine();

export const resetSystem = (req: Request, res: Response) => {
  engine.resetState();
  return res.json({ ok: true });
};

export const createUser = (req: Request, res: Response) => {
  const { userId, initialBalance } = req.body;
  engine.users.set(userId, { userId, availableBalance: initialBalance, lockedMargin: 0, realizedPnl: 0 });
  return res.json({ userId });
};

export const placeOrder = (req: Request, res: Response) => {
  const order: PerpOrder = { ...req.body, timestamp: Date.now() };
  const result = engine.processOrderMatching(order);
  return res.json(result);
};

export const getUserBalance = (req: Request, res: Response) => {
  const userId = req.params.userId;
  if (!userId) return res.status(400).json({ error: "Missing userId parameter" });
  const user = engine.users.get(req.params.userId);
  if (!user) return res.status(404).json({ error: "User not found" });

  return res.json({
    userId: user.userId,
    availableBalance: user.availableBalance,
    lockedMargin: user.lockedMargin,
    totalEquity: engine.getUserTotalEquity(user.userId),
    realizedPnl: user.realizedPnl
  });
};

export const getUserPositions = (req: Request, res: Response) => {
  const marketMap = engine.userPositions.get(req.params.userId);
  const positionsArray: any[] = [];

  if (marketMap) {
    for (const pos of marketMap.values()) {
      if (pos.quantity === 0) continue;
      positionsArray.push({
        symbol: pos.symbol,
        side: pos.side,
        quantity: pos.quantity,
        averageEntryPrice: pos.averageEntryPrice,
        margin: pos.margin,
        unrealizedPnl: pos.side === "long" ? (engine.currentMarkPrice - pos.averageEntryPrice) * pos.quantity : (pos.averageEntryPrice - engine.currentMarkPrice) * pos.quantity,
        liquidationPrice: engine.calculateLiquidationPrice(pos.averageEntryPrice, pos.leverage, pos.side)
      });
    }
  }
  return res.json({ userId: req.params.userId, positions: positionsArray });
};

export const getOrderBook = (req: Request, res: Response) => {
  const formattedList = (orders: any[]) => orders.map(o => ({ orderId: o.orderId, userId: o.userId, price: o.price, quantity: o.quantity }));
  return res.json({
    symbol: "BTC-PERP",
    bids: formattedList(engine.orderBook.bids),
    asks: formattedList(engine.orderBook.asks)
  });
};

export const getInsuranceFund = (req: Request, res: Response) => {
  return res.json({ symbol: "BTC-PERP", balance: engine.insuranceFundBalance });
};

export const getAdlEvents = (req: Request, res: Response) => {
  return res.json({ events: engine.adlEvents });
};