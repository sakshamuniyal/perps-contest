export interface UserAccount {
  userId: string;
  availableBalance: number;
  lockedMargin: number;
  realizedPnl: number;
}

export interface PerpOrder {
  orderId: string;
  userId: string;
  symbol: string;
  side: "long" | "short";
  type: "limit" | "market";
  price: number;
  quantity: number;
  leverage: number;
  postOnly: boolean;
  clientOrderId?: string;
  timestamp: number;
}

export interface RestingBookOrder {
  orderId: string;
  userId: string;
  price: number;
  quantity: number;
  side: "long" | "short";
  leverage: number;
  timestamp: number;
}

export interface OrderBook {
  symbol: string;
  bids: RestingBookOrder[];
  asks: RestingBookOrder[];
}

export interface UserPosition {
  symbol: string;
  side: "long" | "short";
  quantity: number;
  averageEntryPrice: number;
  margin: number;
  leverage: number;
}

export interface ADLEvent {
  userId: string;
  symbol: string;
  reducedQuantity: number;
  bankruptcyPrice: number;
}