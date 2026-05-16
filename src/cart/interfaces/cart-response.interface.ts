export type CartItemValidationStatus =
  | 'valid'
  | 'unavailable'
  | 'deleted'
  | 'price_changed'
  | 'restaurant_closed';

export type CartValidationIssue = {
  itemId?: string;
  menuItemId?: string;
  status: CartItemValidationStatus;
  message: string;
  currentPrice?: number | null;
  currentDiscountedPrice?: number | null;
};

export type CartPricing = {
  itemTotal: number;
  discountedSubtotal: number;
  discount: number;
  deliveryFee: number;
  platformFee: number;
  taxes: number;
  total: number;
};

export type CartRestaurantResponse = {
  id: string;
  name: string;
  image: string | null;
  isOpen: boolean;
};

export type CartItemResponse = {
  id: string;
  cartId: string;
  menuItemId: string;
  restaurantId: string;
  itemName: string;
  itemImage: string | null;
  price: number;
  discountedPrice: number | null;
  isVeg: boolean | null;
  quantity: number;
  status: CartItemValidationStatus;
  message?: string;
  currentPrice?: number | null;
  currentDiscountedPrice?: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CartResponse = {
  id: string;
  userId: string;
  restaurantId: string;
  restaurant: CartRestaurantResponse;
  items: CartItemResponse[];
  pricing: CartPricing;
  validation: {
    isValid: boolean;
    issues: CartValidationIssue[];
  };
  createdAt: Date;
  updatedAt: Date;
};
