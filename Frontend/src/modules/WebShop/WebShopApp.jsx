import { Navigate, Route, Routes } from "react-router-dom"
import Shell from "./components/Shell"
import FoodHome from "./food/FoodHome"
import RestaurantPage from "./food/RestaurantPage"
import Checkout, { CheckoutPage, DAILY_CHECKOUT } from "./food/Checkout"
import DailyHome from "./dailyneeds/DailyHome"
import MedicalHome from "./medical/MedicalHome"
import RidesHome from "./rides/RidesHome"
import ParcelHome from "./rides/ParcelHome"
import Orders from "./account/Orders"
import OrderDetail from "./account/OrderDetail"
import Account from "./account/Account"
import ServicesHome from "./services/ServicesHome"
import CategoryPage from "./services/CategoryPage"
import BookService from "./services/BookService"
import BookingDetail from "./services/BookingDetail"

/**
 * The customer web shop: desktop-first ordering for every module, matching the
 * app. Mounted at /order/* (app/routes.jsx).
 */
export default function WebShopApp() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to="food" replace />} />
        <Route path="food" element={<FoodHome />} />
        <Route path="food/r/:id" element={<RestaurantPage />} />
        <Route path="food/checkout" element={<Checkout />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="account" element={<Account />} />
        <Route path="daily-needs" element={<DailyHome />} />
        <Route path="daily-needs/checkout" element={<CheckoutPage config={DAILY_CHECKOUT} />} />
        <Route path="daily-needs/*" element={<Navigate to="/order/daily-needs" replace />} />
        <Route path="medical" element={<MedicalHome />} />
        <Route path="medical/*" element={<Navigate to="/order/medical" replace />} />
        <Route path="rides" element={<RidesHome />} />
        <Route path="rides/*" element={<Navigate to="/order/rides" replace />} />
        <Route path="parcel" element={<ParcelHome />} />
        <Route path="parcel/*" element={<Navigate to="/order/parcel" replace />} />
        <Route path="services" element={<ServicesHome />} />
        <Route path="services/c/:id" element={<CategoryPage />} />
        <Route path="services/book" element={<BookService />} />
        <Route path="services/booking/:id" element={<BookingDetail />} />
        <Route path="services/*" element={<Navigate to="/order/services" replace />} />
        <Route path="*" element={<Navigate to="food" replace />} />
      </Route>
    </Routes>
  )
}
