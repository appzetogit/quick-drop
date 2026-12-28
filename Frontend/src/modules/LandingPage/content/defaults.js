/**
 * The home page as built into the site, shown until an admin publishes their
 * own version (Master admin -> Website Home Page). Same shape as the server's
 * normalizeHomeContent (Backend/src/core/cms/websiteHome.service.js).
 *
 * Every line here describes something the website does today. Do not add numbers,
 * delivery times, cities or guarantees nobody can back up.
 */
export const DEFAULT_HOME = {
  brand: { name: "QuickDrops India", logo_url: "" },
  seo: {
    title: "QuickDrops India: food, groceries, medicines, rides and parcels",
    description: "Order food, daily needs and medicines, book a ride or send a parcel. One app, one login. Order on the website or get the Android app.",
  },
  sections: [
    { id: "services", visible: true },
    { id: "how", visible: true },
    { id: "account", visible: true },
    { id: "video", visible: true },
    { id: "earn", visible: true },
    { id: "app", visible: true },
    { id: "faq", visible: true },
  ],
  hero: {
    title: "Need it? Quick Drop it.",
    text: "Order food, groceries and medicines, book a ride, or send a parcel across town. All from one place.",
    button_label: "Order now",
    button_href: "/order",
    image_url: "",
  },
  services: {
    title: "What can we drop off today?",
    text: "Pick one to start. You can order right here on the website.",
    items: [
      {
        key: "food", visible: true, name: "Food",
        line: "Meals from restaurants near you, brought to your door.",
        points: ["Show only pure veg places", "See the full bill before you pay"],
        button_label: "Order food", image_url: "",
      },
      {
        key: "dailyneeds", visible: true, name: "Daily needs",
        line: "Groceries and everyday things from stores nearby.",
        points: ["Order now or pick a time"],
        button_label: "Shop daily needs", image_url: "",
      },
      {
        key: "medical", visible: true, name: "Medical",
        line: "Medicines from pharmacies near you.",
        points: ["Upload a prescription", "Approve the bill first"],
        button_label: "Order medicines", image_url: "",
      },
      {
        key: "rides", visible: true, name: "Rides",
        line: "Bikes, scooties, autos and cabs. Set your pickup, choose a vehicle and go.",
        points: ["See the fare before you book", "Book now or for later"],
        button_label: "Book a ride", image_url: "",
      },
      {
        key: "parcel", visible: true, name: "Parcel",
        line: "Send a document, a gift or a box across town. Follow it until it's handed over.",
        points: ["You or the receiver can pay", "Send now or schedule it"],
        button_label: "Send a parcel", image_url: "",
      },
      {
        key: "services", visible: false, name: "Home services",
        line: "Book help for repairs, cleaning and more at home.",
        points: ["Choose a day and time"],
        button_label: "Book a service", image_url: "",
      },
    ],
  },
  how: {
    title: "From your phone to your door",
    steps: [
      { title: "You ask", text: "Choose what you need, tell us where, and see the price before you confirm." },
      { title: "It moves", text: "A shop, rider or driver accepts it. Follow each step on your order page." },
      { title: "It lands", text: "Your order reaches your door. If it has a delivery code, share it with the rider to finish." },
    ],
  },
  account: {
    title: "One login does all of it",
    text: "Sign in with your phone number. No password to remember.",
    points: [
      { title: "Every order together", text: "Meals, medicines, rides and parcels in one My orders page." },
      { title: "Your places, saved", text: "Keep home, work and other addresses for next time." },
      { title: "Pay how you like", text: "Pay online or from your wallet. Cash is available on some orders." },
      { title: "Offers in the right place", text: "See the promo codes you can use at checkout." },
    ],
  },
  video: { title: "Everything in one place", text: "Food, medicines, groceries and more, on the phone you already have." },
  earn: {
    title: "Earn with QuickDrops India",
    text: "Bring your shop online, or deliver in your own area.",
    items: [
      { title: "Sell with us", text: "For restaurants, stores and pharmacies. Apply online and start once you're approved.", button_label: "Become a partner", button_href: "/partner" },
      { title: "Deliver with us", text: "Get the rider app, sign up and send your documents for approval.", button_label: "Get the rider app", button_href: "https://play.google.com/store/apps/details?id=com.quickdrop.delivery" },
    ],
  },
  app: { title: "Keep it in your pocket", text: "Get the Android app for order updates on your phone." },
  faq: {
    title: "Good to know",
    items: [
      { question: "Do I need the app to order?", answer: "No. You can order food, daily needs and medicines, book rides and send parcels on this website. The Android app does the same." },
      { question: "Which areas do you cover?", answer: "Choose Order now and set your location. We'll show you what is available there." },
      { question: "How do I sign in?", answer: "Enter your phone number and the code we send you. You can use the same number on the website and in the app." },
      { question: "How can I pay?", answer: "Pay online or from your wallet. Cash is offered on some orders. You'll see every option you can use before you confirm." },
      { question: "How do I order medicines that need a prescription?", answer: "Upload a photo of your prescription in Medical. A pharmacy near you prepares the bill, you approve it, and then it's delivered." },
      { question: "How do I get help with an order?", answer: "Open Help and support at the bottom of this page, or call us on the number shown there." },
    ],
  },
  contact: {
    title: "Talk to us",
    phone: "+91 8091970707", whatsapp: "", email: "quickdrop.pvt@gmail.com",
    address: "", map_url: "", hours: "",
  },
  links: {
    play_store: "https://play.google.com/store/apps/details?id=com.quickdrop.user",
    app_store: "", facebook: "", instagram: "", x: "", youtube: "", linkedin: "",
  },
  footer: { line: "Need it? Quick Drop it." },
}

/** Which page each service opens, and the key App Services switches it by. */
export const SERVICE_TARGETS = {
  food: { href: "/order/food", switch: "food" },
  dailyneeds: { href: "/order/daily-needs", switch: "quick" },
  medical: { href: "/order/medical", switch: "medical" },
  rides: { href: "/order/rides", switch: "taxi" },
  parcel: { href: "/order/parcel", switch: "taxi" },
  services: { href: "/order/services", switch: null },
}

export const SECTION_LABELS = {
  services: "Services", how: "How it works", account: "One account", video: "Video",
  earn: "Earn with us", app: "Get the app", faq: "FAQ",
}

/** A saved page over the built-in one, so a key added later is never missing. */
export function withDefaults(saved) {
  if (!saved || typeof saved !== "object") return DEFAULT_HOME
  const out = {}
  for (const [key, base] of Object.entries(DEFAULT_HOME)) {
    const value = saved[key]
    if (Array.isArray(base)) out[key] = Array.isArray(value) ? value : base
    else out[key] = { ...base, ...(value && typeof value === "object" ? value : {}) }
  }
  return out
}
