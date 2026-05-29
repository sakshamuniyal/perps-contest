import crypto from "crypto";
import type { UserAccount, PerpOrder, RestingBookOrder, OrderBook, UserPosition, ADLEvent } from "./types";

export class PerpetualCexEngine {
  public users = new Map<string, UserAccount>();
  public userPositions = new Map<string, Map<string, UserPosition>>();
  public orderBook: OrderBook = { symbol: "BTC-PERP", bids: [], asks: [] };
  public insuranceFundBalance = 0;
  public adlEvents: ADLEvent[] = [];
  public currentMarkPrice = 100;

  private readonly MAINTENANCE_MARGIN_RATE = 0.005;

  public resetState() {
    this.users.clear();
    this.userPositions.clear();
    this.orderBook = { symbol: "BTC-PERP", bids: [], asks: [] };
    this.insuranceFundBalance = 0;
    this.adlEvents = [];
    this.currentMarkPrice = 70000;
  }

  public calculateLiquidationPrice(entryPrice: number, leverage: number, side: "long" | "short"): number {
    return side === "long"
      ? entryPrice * (1 - 1 / leverage + this.MAINTENANCE_MARGIN_RATE)
      : entryPrice * (1 + 1 / leverage - this.MAINTENANCE_MARGIN_RATE);
  }

  public getUserTotalEquity(userId: string): number {
    const user = this.users.get(userId);
    if (!user) return 0;

    let totalPositionMargin = 0;
    let totalUnrealizedPnl = 0;

    const userMap = this.userPositions.get(userId);
    if (userMap) {
      for (const pos of userMap.values()) {
        totalPositionMargin += pos.margin;
        if (pos.quantity > 0) {
          totalUnrealizedPnl += pos.side === "long"
            ? (this.currentMarkPrice - pos.averageEntryPrice) * pos.quantity
            : (pos.averageEntryPrice - this.currentMarkPrice) * pos.quantity;
        }
      }
    }
    return user.availableBalance + user.lockedMargin + totalPositionMargin + totalUnrealizedPnl;
  }

  public processOrderMatching(order: PerpOrder): any {
    const user = this.users.get(order.userId);
    if (!user) {
      return { status: "rejected", reason: "user not found", fills: [], remainingQuantity: order.quantity, cancelledQuantity: 0, margin: { locked: 0, used: 0, released: 0 } };
    }

    const initialLockMargin = (order.price * order.quantity) / order.leverage;
    if (user.availableBalance < initialLockMargin) {
      return { status: "rejected", reason: "insufficient margin", fills: [], remainingQuantity: 0, cancelledQuantity: order.quantity, margin: { locked: 0, used: 0, released: 0 } };
    }

    const isBuy = order.side === "long";
    const opponents = isBuy ? this.orderBook.asks : this.orderBook.bids;

    if (order.postOnly && opponents.length > 0) {
      const bestOpponent = opponents[0];
      if (bestOpponent) {
        const wouldCross = isBuy ? order.price >= bestOpponent.price : order.price <= bestOpponent.price;
        if (wouldCross) {
          return { status: "rejected", reason: "post-only violation", fills: [], remainingQuantity: 0, cancelledQuantity: order.quantity, margin: { locked: 0, used: 0, released: 0 } };
        }
      }
    }

    if (order.type === "market" && opponents.length === 0) {
      return { status: "rejected", reason: "no liquidity available for market order", fills: [], remainingQuantity: 0, cancelledQuantity: order.quantity, margin: { locked: 0, used: 0, released: 0 } };
    }

    let remainingQty = order.quantity;
    let fills: any[] = [];
    let marginUsed = 0;
    let orderId = "order-" + crypto.randomBytes(4).toString("hex");
    let simulatedBalance = user.availableBalance;

    while (remainingQty > 0 && opponents.length > 0) {
      const maker = opponents[0];
      if (!maker) break;

      const canCross = isBuy ? order.price >= maker.price : order.price <= maker.price;
      if (!canCross) break;

      const matchQty = Math.min(remainingQty, maker.quantity);
      const neededTakerMargin = (matchQty * maker.price) / order.leverage;

      if (order.type === "market" && maker.price > order.price) {
        if (simulatedBalance < neededTakerMargin) {
          if (fills.length === 0) {
            return { status: "rejected", reason: "insufficient margin bounds at market", fills: [], remainingQuantity: 0, cancelledQuantity: order.quantity, margin: { locked: 0, used: 0, released: 0 } };
          }
          break;
        }
      }
      
      simulatedBalance -= neededTakerMargin;
      marginUsed += neededTakerMargin;
      remainingQty -= matchQty;
      maker.quantity -= matchQty;

      fills.push({
        price: maker.price,
        quantity: matchQty,
        makerOrderId: maker.orderId,
        makerUserId: maker.userId,
        takerUserId: order.userId
      });

      this.applyPositionStateUpdates(order.userId, order.symbol, matchQty, maker.price, order.side, order.leverage);
      this.applyPositionStateUpdates(maker.userId, order.symbol, matchQty, maker.price, maker.side, maker.leverage, maker.orderId);

      if (maker.quantity === 0) opponents.shift();
    }

    let finalStatus = "filled";
    let marginLocked = 0;
    let marginReleased = 0;
    let cancelledQuantity = 0;

    if (remainingQty > 0) {
      if (order.type === "market") {
        finalStatus = "cancelled";
        cancelledQuantity = remainingQty;
        marginReleased = initialLockMargin - marginUsed;
        user.availableBalance += marginReleased;
      } else {
        finalStatus = fills.length > 0 ? "partially_filled" : "resting";
        marginLocked = (remainingQty * order.price) / order.leverage;
        user.availableBalance -= (marginLocked + marginUsed);
        user.lockedMargin += marginLocked;

        const restingNode: RestingBookOrder = {
          orderId, userId: order.userId, price: order.price, quantity: remainingQty, side: order.side, leverage: order.leverage, timestamp: Date.now()
        };

        if (isBuy) {
          this.orderBook.bids.push(restingNode);
          this.orderBook.bids.sort((a, b) => b.price - a.price || a.timestamp - b.timestamp);
        } else {
          this.orderBook.asks.push(restingNode);
          this.orderBook.asks.sort((a, b) => a.price - b.price || a.timestamp - b.timestamp);
        }
      }
    } else {
      user.availableBalance -= marginUsed;
      if (order.type === "market") {
        marginReleased = initialLockMargin - marginUsed;
        user.availableBalance += marginReleased;
      }
    }

    return {
      orderId,
      status: finalStatus,
      fills,
      remainingQuantity: remainingQty,
      cancelledQuantity,
      margin: {
        locked: order.type === "limit" ? (order.quantity * order.price) / order.leverage : initialLockMargin,
        used: marginUsed,
        released: marginReleased
      }
    };
  }

  private applyPositionStateUpdates(userId: string, symbol: string, quantity: number, price: number, side: "long" | "short", leverage: number, makerOrderId?: string) {
    const user = this.users.get(userId)!;
    if (makerOrderId) {
      user.lockedMargin -= (quantity * price) / leverage;
    }

    if (!this.userPositions.has(userId)) this.userPositions.set(userId, new Map());
    const marketMap = this.userPositions.get(userId)!;
    let pos = marketMap.get(symbol);

    if (!pos || pos.quantity === 0) {
      const margin = (quantity * price) / leverage;
      if (!makerOrderId) user.availableBalance -= margin;
      marketMap.set(symbol, { symbol, side, quantity, averageEntryPrice: price, margin, leverage });
      return;
    }

    if (pos.side === side) {
      const totalQty = pos.quantity + quantity;
      pos.averageEntryPrice = ((pos.quantity * pos.averageEntryPrice) + (quantity * price)) / totalQty;
      pos.quantity = totalQty;
      const additionalMargin = (quantity * price) / leverage;
      pos.margin += additionalMargin;
      if (!makerOrderId) user.availableBalance -= additionalMargin;
    } else {
      if (quantity < pos.quantity) {
        const closedProportion = quantity / pos.quantity;
        const releasedMargin = pos.margin * closedProportion;
        const pnl = pos.side === "long" ? (price - pos.averageEntryPrice) * quantity : (pos.averageEntryPrice - price) * quantity;
        
        pos.quantity -= quantity;
        pos.margin -= releasedMargin;
        user.availableBalance += (releasedMargin + pnl);
        user.realizedPnl += pnl;
      } else {
        const pnl = pos.side === "long" ? (price - pos.averageEntryPrice) * pos.quantity : (pos.averageEntryPrice - price) * pos.quantity;
        user.availableBalance += (pos.margin + pnl);
        user.realizedPnl += pnl;

        const leftoverQty = quantity - pos.quantity;
        if (leftoverQty === 0) {
          marketMap.delete(symbol);
        } else {
          const newMargin = (leftoverQty * price) / leverage;
          user.availableBalance -= newMargin;
          marketMap.set(symbol, { symbol, side, quantity: leftoverQty, averageEntryPrice: price, margin: newMargin, leverage });
        }
      }
    }
  }

}