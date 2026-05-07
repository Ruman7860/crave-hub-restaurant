export type MenuCategoryResponse = {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  displayOrder: number;
  createdAt: Date;
};

export type MenuItemResponse = {
  id: string;
  restaurantId: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  image: string | null;
  price: number;
  discountedPrice: number | null;
  isAvailable: boolean;
  isVeg: boolean | null;
  isBestseller: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
  category?: MenuCategoryResponse | null;
};
