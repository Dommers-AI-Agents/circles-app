/**
 * Online stores through an AI assistant (Wes, 2026-12-16): any owner, with or
 * without a street address, creates a store, builds its website, previews it
 * at <name>.favcircles.com, then pays for FavCircles Business to go live,
 * take card payments on their own Stripe, ship orders and use their own
 * domain. Plus the "FavCircles can't do that yet" tool, for everyone.
 *
 * The rules live on the server (backend/services/onlineStore/storeState): a
 * person at FavCircles approves each online store; until Business is really
 * paid (a free period isn't) the site is a preview and nothing can be sold.
 *
 * Copy rules: no delivery; shipping is a flat charge the owner sets, US
 * addresses; the owner is the seller and responsible for their own sales tax;
 * a domain is requested, never promised; say what happens next, plainly.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Backend, BackendError, BusinessBilling, OnlineStoreView, OwnerVenue, StoreOrder } from "./backend";

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

export interface OnlineStoreToolHelpers {
  ok: (text: string, structured?: Record<string, unknown>) => ToolResult;
  err: (e: unknown) => ToolResult;
  storeErr: (e: unknown) => ToolResult;
  inv: (invoking: string, invoked: string) => Record<string, unknown>;
  resolveVenue: (venueId?: string) => Promise<OwnerVenue>;
  venueIdInput: z.ZodTypeAny;
  READ: Record<string, boolean>;
  CREATE: Record<string, boolean>;
  UPDATE: Record<string, boolean>;
  DESTRUCTIVE: Record<string, boolean>;
}

const STORE_KINDS = ["retail", "service", "healthcare", "fitness", "education", "finance", "entertainment", "restaurant", "cafe", "other"] as const;
const money = (cents: number | null | undefined) => (typeof cents === "number" ? `$${(cents / 100).toFixed(2)}` : "");

const STORE_OUT = {
  venueId: z.string(),
  name: z.string().nullable(),
  status: z.string().nullable().describe("pending (waiting for FavCircles to approve), approved, or declined"),
  paid: z.boolean().describe("FavCircles Business has really been paid for (a free period doesn't count)"),
  live: z.boolean().describe("Open to the public and able to sell"),
  canSell: z.boolean(),
  canRequestDomain: z.boolean(),
  siteUrl: z.string().nullable(),
  previewUrl: z.string().nullable().describe("The owner's own link: always opens, shows the newest draft"),
  ownDomain: z.string().nullable(),
  nextStep: z.string().nullable(),
  nextStepText: z.string().nullable(),
  about: z.string().nullable(),
  contactEmail: z.string().nullable(),
  phone: z.string().nullable(),
  website: z.string().nullable(),
  category: z.string().nullable(),
};

const storeStruct = (s: OnlineStoreView) => ({
  venueId: s.venueId, name: s.name ?? null, status: s.status ?? null, paid: !!s.paid, live: !!s.live, canSell: !!s.canSell,
  canRequestDomain: !!s.canRequestDomain, siteUrl: s.siteUrl ?? null, previewUrl: s.previewUrl ?? null, ownDomain: s.ownDomain ?? null,
  nextStep: s.nextStep ?? null, nextStepText: s.nextStepText ?? null, about: s.about ?? null, contactEmail: s.contactEmail ?? null,
  phone: s.phone ?? null, website: s.website ?? null, category: s.category ?? null,
});

const storeText = (s: OnlineStoreView) => [
  `${s.name ?? "Your store"}: ${s.status === "pending" ? "waiting for FavCircles to approve it" : s.status === "approved" ? (s.live ? "live" : "approved, in preview") : s.status === "declined" ? "not approved" : "a store with a street address"}.`,
  s.previewUrl ? `Your preview link (always works for you): ${s.previewUrl}` : "",
  s.siteUrl && s.status === "approved" ? `Its address: ${s.ownDomain ? `https://${s.ownDomain}` : s.siteUrl}${s.live ? "" : " (marked “Preview” and hidden from search until it goes live)"}` : "",
  s.nextStepText ? `\nNext: ${s.nextStepText}` : "",
].filter(Boolean).join("\n");

const BILLING_OUT = {
  subscribed: z.boolean(),
  source: z.string().nullable().describe("apple (bought in the iPhone app) or stripe (paid by card on the web)"),
  status: z.string().nullable(),
  renewsOrEndsAt: z.string().nullable(),
  endsAtPeriodEnd: z.boolean(),
  paid: z.boolean(),
  price: z.string(),
  link: z.string().nullable().describe("A page to open, when the action produced one"),
};
const billingStruct = (b: BusinessBilling, link: string | null = null) => ({
  subscribed: !!b.subscribed, source: b.source ?? null, status: b.status ?? null, renewsOrEndsAt: b.renewsOrEndsAt ?? null,
  endsAtPeriodEnd: !!b.endsAtPeriodEnd, paid: !!b.paid, price: `${money(b.priceCents ?? 4999)} a month`, link,
});
const billingText = (b: BusinessBilling) => {
  if (!b.subscribed) return "This account isn't on FavCircles Business. It's $49.99 a month, cancel anytime.";
  const how = b.source === "stripe" ? "paid by card" : "through the App Store";
  const when = b.renewsOrEndsAt ? ` ${b.endsAtPeriodEnd ? "It ends" : b.status === "trial" ? "The free period ends" : "It renews"} on ${b.renewsOrEndsAt.slice(0, 10)}.` : "";
  return `FavCircles Business is on (${how}${b.status === "trial" ? ", in a free period" : ""}).${when}`;
};

const ORDER_OUT = z.object({
  orderId: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  customerName: z.string(),
  customerPhone: z.string().nullable(),
  customerEmail: z.string().nullable(),
  items: z.array(z.object({ name: z.string(), qty: z.number(), price: z.string().nullable(), note: z.string().nullable() })),
  note: z.string().nullable(),
  how: z.string().describe("pickup, ship or service"),
  shipTo: z.string().nullable(),
  total: z.string().nullable(),
  paymentStatus: z.string().nullable(),
  tracking: z.string().nullable(),
  placedAt: z.string(),
});
const orderStruct = (o: StoreOrder) => {
  const a = o.fulfilment?.shipTo;
  return {
    orderId: o.orderId, status: o.status, statusLabel: o.statusLabel, customerName: o.customerName,
    customerPhone: o.customer?.phone ?? null, customerEmail: o.customer?.email ?? null,
    items: (o.lines || []).map((l) => ({ name: l.name, qty: l.qty, price: l.price ?? null, note: l.note ?? null })),
    note: o.note ?? null,
    how: o.fulfilment?.mode ?? "pickup",
    shipTo: a ? [a.name, a.line1, a.line2, `${a.city}, ${a.state} ${a.zip}`].filter(Boolean).join(", ") : null,
    total: o.payment?.amount?.total ? money(o.payment.amount.total) : (o.estimate ? `about $${Number(o.estimate).toFixed(2)}` : null),
    paymentStatus: o.payment?.status ?? null,
    tracking: o.tracking ?? null,
    placedAt: o.createdAt,
  };
};
const orderLine = (o: ReturnType<typeof orderStruct>) =>
  `• ${o.customerName}: ${o.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}${o.total ? ` · ${o.total}` : ""} · ${o.statusLabel}${o.shipTo ? `\n  Ship to: ${o.shipTo}` : ""}${o.customerPhone ? `\n  Phone: ${o.customerPhone}` : ""}${o.note ? `\n  Note: ${o.note}` : ""}\n  (orderId: ${o.orderId})`;

export function registerOnlineStoreTools(server: McpServer, backend: Backend, h: OnlineStoreToolHelpers): void {
  const { ok, err, storeErr, inv, resolveVenue, venueIdInput, READ, CREATE, UPDATE, DESTRUCTIVE } = h;

  // ------------------------------------------------------------ the store

  server.registerTool(
    "create_online_store",
    {
      title: "Create my online store",
      description:
        "Create an online store on FavCircles for a business with NO street address customers visit: someone who sells products online, a maker, a service provider, a consultant. (A business with a shop, restaurant or office customers come to uses claim_my_store instead, so it lands on the map.) " +
        "Creating it is free. A person at FavCircles approves each store, usually within a day; meanwhile the owner can already build the catalog and design the website, and only they can open it (the preview link). Once approved, the site opens at its favcircles.com address marked “Preview”. FavCircles Business ($49.99 a month) takes it live: search engines, orders and card payments, their own domain. " +
        "One online store per account. ALWAYS confirm the store's exact name, what it sells and the contact email with the user before calling; this notifies FavCircles staff.",
      inputSchema: {
        name: z.string().min(2).max(80).describe("The business name, exactly as customers know it"),
        kind: z.enum(STORE_KINDS).optional().describe("What kind of business: retail for products, service for services (default retail)"),
        about: z.string().max(1200).optional().describe("A few sentences about the business in the owner's own words; shown as the site's About"),
        contactEmail: z.string().email().optional().describe("An email customers and FavCircles can reach the business at (defaults to the account's email)"),
        phone: z.string().max(30).optional().describe("A business phone, if they want one shown"),
        website: z.string().max(200).optional().describe("A site or social page they already have, if any"),
      },
      outputSchema: STORE_OUT,
      annotations: { title: "Create my online store", ...CREATE },
      _meta: inv("Creating your store", "Created your store"),
    },
    async (input): Promise<ToolResult> => {
      try {
        const store = await backend.createOnlineStore({ name: input.name, category: input.kind, about: input.about, contactEmail: input.contactEmail, phone: input.phone, website: input.website });
        return ok(
          `${storeText(store)}\n\nWhat you can do now, before it's approved:\n• Add what you sell with save_store_menu (products or services, with prices; pictures go in with add_store_website_image first).\n• Design the website with get_store_website_design, then save_store_website_draft.\n• Set how orders reach customers with set_store_ordering.\nget_online_store shows where things stand at any time.`,
          storeStruct(store)
        );
      } catch (e) {
        if (e instanceof BackendError && e.status === 409) {
          return err(new Error("This account already has an online store (one per account). Use get_online_store to see it, or update_online_store to change it."));
        }
        return err(e);
      }
    }
  );

  server.registerTool(
    "get_online_store",
    {
      title: "My online store's status",
      description:
        "Where the user's online store stands: waiting for approval, approved and in preview, or live; its preview link and address; whether FavCircles Business is paid; and what comes next. Use it when they ask about their store, their website address, or what to do next.",
      inputSchema: { venueId: venueIdInput },
      outputSchema: STORE_OUT,
      annotations: { title: "My online store's status", ...READ },
      _meta: inv("Checking your store", "Checked your store"),
    },
    async ({ venueId }: { venueId?: string }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        const store = await backend.getOnlineStore(venue.venueId);
        return ok(storeText(store), storeStruct(store));
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  server.registerTool(
    "update_online_store",
    {
      title: "Update my online store's details",
      description:
        "Change an online store's name, kind, About, contact email, phone, own website link, or cover photo. Only the fields you send change. The cover photo must be a picture already stored with FavCircles: add it with add_store_website_image first and pass the address it returns. For a store with a street address, use update_store_details instead. Confirm the new wording with the owner first; a new name is reported to FavCircles.",
      inputSchema: {
        venueId: venueIdInput,
        name: z.string().min(2).max(80).optional(),
        kind: z.enum(STORE_KINDS).optional(),
        about: z.string().max(1200).optional(),
        contactEmail: z.string().email().optional(),
        phone: z.string().max(30).optional(),
        website: z.string().max(200).optional(),
        coverPhotoUrl: z.string().max(600).optional().describe("From add_store_website_image"),
      },
      outputSchema: STORE_OUT,
      annotations: { title: "Update my online store's details", ...UPDATE },
      _meta: inv("Updating your store", "Updated your store"),
    },
    async ({ venueId, kind, ...fields }: { venueId?: string; kind?: string; [k: string]: unknown }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        const store = await backend.updateOnlineStore(venue.venueId, { ...(fields as Record<string, string>), ...(kind ? { category: kind } : {}) });
        return ok(`Updated.\n\n${storeText(store)}`, storeStruct(store));
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  // ------------------------------------------------------------ selling

  const ORDERING_OUT = {
    enabled: z.boolean(),
    howOrdersArrive: z.string().describe("pickup, ship or service"),
    shippingCharge: z.string().nullable(),
    shippingNote: z.string().nullable(),
    readyMinutes: z.number().nullable(),
    takingOrdersNow: z.boolean().describe("Customers can order right now"),
    whatIsMissing: z.array(z.string()),
  };

  server.registerTool(
    "set_store_ordering",
    {
      title: "Set up online ordering",
      description:
        "Turn a store's online ordering on or off and set how orders reach customers: pickup (the customer collects at the counter; only for stores with an address), ship (sent to a US address for one flat shipping charge the owner sets, 0 for free), or service (nothing to send: the store confirms and arranges the work). Customers order from the store's catalog (save_store_menu). " +
        "Shipped and service orders are always paid by card when ordered, on the store's own Stripe account (connect_store_payments), and the card is charged when the store accepts. There is no delivery. The reply says what's still missing before customers can order. Confirm the shipping charge with the owner before setting it.",
      inputSchema: {
        venueId: venueIdInput,
        enabled: z.boolean().describe("Whether customers can order"),
        howOrdersArrive: z.enum(["pickup", "ship", "service"]).optional().describe("Leave out to keep the store's current way"),
        shippingCharge: z.number().min(0).max(500).optional().describe("Dollars per order for shipped orders, e.g. 6.5; 0 for free shipping"),
        shippingNote: z.string().max(200).optional().describe("Shown to customers, e.g. “Ships within 3 business days”"),
        readyMinutes: z.number().min(5).max(120).optional().describe("Pickup only: how long an order usually takes"),
      },
      outputSchema: ORDERING_OUT,
      annotations: { title: "Set up online ordering", ...UPDATE },
      _meta: inv("Saving your ordering setup", "Saved your ordering setup"),
    },
    async ({ venueId, enabled, howOrdersArrive, shippingCharge, shippingNote, readyMinutes }: { venueId?: string; enabled: boolean; howOrdersArrive?: string; shippingCharge?: number; shippingNote?: string; readyMinutes?: number }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        // The server replaces the setting, so start from what the store has
        const current = (await backend.getStoreMenu(venue.venueId)) as unknown as { ordering?: { leadMinutes?: number; note?: string | null; fulfilment?: { mode?: string; shippingCents?: number; note?: string | null } } };
        const was = current.ordering ?? {};
        const mode = howOrdersArrive ?? was.fulfilment?.mode;
        const fulfilment = mode
          ? { mode, shipping: shippingCharge ?? (was.fulfilment?.shippingCents ?? 0) / 100, note: shippingNote ?? was.fulfilment?.note ?? null }
          : undefined;
        const saved = await backend.setStoreOrdering(venue.venueId, { enabled, leadMinutes: readyMinutes ?? was.leadMinutes, note: was.note ?? null, ...(fulfilment ? { fulfilment } : {}) });
        const how = saved.fulfilment?.mode ?? "pickup";
        const missing: string[] = [];
        let store: OnlineStoreView | null = null;
        try { store = await backend.getOnlineStore(venue.venueId); } catch { /* a store with an address */ }
        if (enabled) {
          if (store && store.status && !store.canSell) missing.push(store.status === "approved" ? "FavCircles Business isn't paid yet (start_business_subscription)" : "the store is waiting for FavCircles to approve it");
          if (how !== "pickup") {
            const pay = await backend.getStorePayments(venue.venueId).catch(() => null);
            if (!pay || pay.connection?.provider !== "stripe" || pay.connection.status !== "connected") missing.push("the store's own Stripe account isn't connected (connect_store_payments)");
            else if (pay.settings?.mode !== "pos") missing.push("taking payment online isn't switched on (set_store_payment_settings)");
          }
        }
        const structured = {
          enabled: saved.enabled, howOrdersArrive: how,
          shippingCharge: how === "ship" ? (saved.fulfilment?.shippingCents ? money(saved.fulfilment.shippingCents) : "free") : null,
          shippingNote: saved.fulfilment?.note ?? null, readyMinutes: how === "pickup" ? saved.leadMinutes : null,
          takingOrdersNow: saved.enabled && missing.length === 0, whatIsMissing: missing,
        };
        const lines = [
          `Online ordering is ${saved.enabled ? "on" : "off"} for ${venue.venueName}. Orders are ${how === "ship" ? `shipped (${structured.shippingCharge} shipping per order, US addresses)` : how === "service" ? "services the store confirms and arranges" : `picked up (usually ready in ${saved.leadMinutes} minutes)`}.`,
          missing.length ? `Customers can't order yet:\n${missing.map((m) => `• ${m}`).join("\n")}` : saved.enabled ? "Customers can order now." : "",
        ];
        return ok(lines.filter(Boolean).join("\n"), structured);
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  const PAYMENTS_OUT = {
    connected: z.boolean(),
    provider: z.string().nullable(),
    account: z.string().nullable(),
    takingPaymentOnline: z.boolean(),
    salesTaxPercent: z.number(),
    chargedWhen: z.string().nullable(),
    termsAccepted: z.boolean(),
    termsVersion: z.string(),
    terms: z.array(z.string()),
    connectLink: z.string().nullable(),
  };
  const paymentsStruct = (p: import("./backend").StorePayments, connectLink: string | null = null) => ({
    connected: p.connection?.status === "connected", provider: p.connection?.provider ?? null, account: p.connection?.merchantName ?? null,
    takingPaymentOnline: p.settings?.mode === "pos", salesTaxPercent: (p.settings?.taxRateBps ?? 0) / 100,
    chargedWhen: p.settings?.mode === "pos" ? (p.settings.captureOn === "pickup" ? "at pickup" : "when the store accepts the order") : null,
    termsAccepted: !!p.termsAccepted, termsVersion: p.terms.version, terms: p.terms.points, connectLink,
  });

  server.registerTool(
    "get_store_payments",
    {
      title: "My store's payment setup",
      description:
        "How a store takes card payments for online orders: whether its own Stripe (or Square) account is connected, whether paying online is switched on, the sales tax rate it set, and the terms the owner agrees to before connecting. The money always goes straight to the store's own account; FavCircles never holds it and takes no cut.",
      inputSchema: { venueId: venueIdInput },
      outputSchema: PAYMENTS_OUT,
      annotations: { title: "My store's payment setup", ...READ },
      _meta: inv("Checking payments", "Checked payments"),
    },
    async ({ venueId }: { venueId?: string }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        const p = await backend.getStorePayments(venue.venueId);
        const s = paymentsStruct(p);
        return ok(
          s.connected
            ? `${venue.venueName} is connected to ${s.provider === "stripe" ? "Stripe" : s.provider}${s.account ? ` (${s.account})` : ""}. Paying online is ${s.takingPaymentOnline ? `on; cards are charged ${s.chargedWhen}` : "off"}. Sales tax: ${s.salesTaxPercent}%.`
            : `${venue.venueName} hasn't connected a payment account yet. To connect, the owner reads and agrees to the terms below, then signs in to their own Stripe account (connect_store_payments).\n\n${p.terms.title}:\n${p.terms.points.map((t) => `• ${t}`).join("\n")}`,
          s
        );
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  server.registerTool(
    "connect_store_payments",
    {
      title: "Connect my store's payment account",
      description:
        "Start connecting a store's OWN Stripe account (or Square, for a store with a register) so customers pay by card when they order. Two steps, and the owner must do both themselves: " +
        "(1) Call this without ownerAgreedToTermsVersion: it returns the terms. Show them to the owner IN FULL and ask whether they agree. " +
        "(2) Only after the owner has explicitly said yes in this conversation, call again with ownerAgreedToTermsVersion set to the version you showed. It returns a link; the owner opens it and signs in to their payment account (or creates one there). " +
        "NEVER pass ownerAgreedToTermsVersion on the owner's behalf, from an earlier conversation, or because they asked to “just set it up”: agreeing is a legal act that is recorded with their name and the time. Only the store's owner (not a manager) can connect, and the store needs FavCircles Business. An online store uses Stripe.",
      inputSchema: {
        venueId: venueIdInput,
        provider: z.enum(["stripe", "square"]).optional().describe("Default stripe"),
        ownerAgreedToTermsVersion: z.string().optional().describe("The terms version the owner just read and agreed to, exactly as returned by step 1"),
      },
      outputSchema: PAYMENTS_OUT,
      annotations: { title: "Connect my store's payment account", ...CREATE },
      _meta: inv("Preparing the connection", "Prepared the connection"),
    },
    async ({ venueId, provider, ownerAgreedToTermsVersion }: { venueId?: string; provider?: "stripe" | "square"; ownerAgreedToTermsVersion?: string }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        const p = await backend.getStorePayments(venue.venueId);
        const which = provider ?? "stripe";
        if (!ownerAgreedToTermsVersion) {
          return ok(
            `Before connecting, the owner reads and agrees to these terms (version ${p.terms.version}):\n\n${p.terms.title}\n${p.terms.points.map((t) => `• ${t}`).join("\n")}\n\nFavCircles' Terms of Service: ${p.terms.termsOfServiceUrl}\n\nAsk the owner: “Do you agree to these terms?” Call this tool again with ownerAgreedToTermsVersion only after they say yes.`,
            paymentsStruct(p)
          );
        }
        if (ownerAgreedToTermsVersion !== p.terms.version) {
          return err(new Error(`The terms are now version ${p.terms.version}. Show the owner the current terms (call this tool without ownerAgreedToTermsVersion) and ask again.`));
        }
        const { url } = await backend.connectStorePayments(venue.venueId, which, ownerAgreedToTermsVersion);
        return ok(
          `Agreement recorded. Open this link and sign in to your ${which === "stripe" ? "Stripe" : "Square"} account (or create one there) to finish connecting ${venue.venueName}:\n${url}\n\nThe link works for 20 minutes. When you're back, ask me to switch on paying online (set_store_payment_settings).`,
          paymentsStruct(p, url)
        );
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  server.registerTool(
    "set_store_payment_settings",
    {
      title: "Set how my store takes payment",
      description:
        "Switch paying by card online on or off for a store that has connected its own payment account, and set its sales tax rate. The owner is the seller: they choose the rate and are responsible for collecting and paying their own sales tax (FavCircles applies the rate to the items, not to shipping). Confirm the tax rate with the owner; don't guess it from their location.",
      inputSchema: {
        venueId: venueIdInput,
        takePaymentOnline: z.boolean().optional().describe("true: customers pay by card when they order. false: back to paying at the counter (pickup stores only)"),
        salesTaxPercent: z.number().min(0).max(20).optional().describe("e.g. 7.25; 0 for none"),
        chargeWhen: z.enum(["accept", "pickup"]).optional().describe("Pickup stores: charge when the store accepts (default) or at pickup. Shipped and service orders are always charged on accept"),
      },
      outputSchema: PAYMENTS_OUT,
      annotations: { title: "Set how my store takes payment", ...UPDATE },
      _meta: inv("Saving payment settings", "Saved payment settings"),
    },
    async ({ venueId, takePaymentOnline, salesTaxPercent, chargeWhen }: { venueId?: string; takePaymentOnline?: boolean; salesTaxPercent?: number; chargeWhen?: "accept" | "pickup" }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        await backend.setStorePaymentSettings(venue.venueId, {
          ...(takePaymentOnline === undefined ? {} : { mode: takePaymentOnline ? "pos" as const : "counter" as const }),
          ...(salesTaxPercent === undefined ? {} : { taxRate: salesTaxPercent }),
          ...(chargeWhen ? { captureOn: chargeWhen } : {}),
        });
        const s = paymentsStruct(await backend.getStorePayments(venue.venueId));
        return ok(`Paying online is ${s.takingPaymentOnline ? `on for ${venue.venueName}: cards are charged ${s.chargedWhen}` : `off for ${venue.venueName}`}. Sales tax: ${s.salesTaxPercent}%.`, s);
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  // ------------------------------------------------------------ Business

  server.registerTool(
    "start_business_subscription",
    {
      title: "Start FavCircles Business by card",
      description:
        "Get a link to pay for FavCircles Business by card ($49.99 a month, charged today and then monthly, cancel anytime) for a store the user owns. Business is what takes an online store live: search engines, orders and card payments, the store's own domain. The link opens Stripe's secure page; nothing is charged until the owner pays there. " +
        "For owners who can't or don't want to subscribe in the FavCircles iPhone app (where Business starts with 3 free months as an App Store subscription). An online store only goes live once Business is really paid, so the free months in the app don't take it live; paying by card here does, from today. An account has one Business subscription, from one place. An online store must be approved first. Tell the owner the amount and that it's charged today, and confirm they want to start before calling.",
      inputSchema: { venueId: venueIdInput },
      outputSchema: BILLING_OUT,
      annotations: { title: "Start FavCircles Business by card", ...CREATE },
      _meta: inv("Preparing your payment link", "Prepared your payment link"),
    },
    async ({ venueId }: { venueId?: string }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        const link = await backend.startBusinessCheckout(venue.venueId);
        const billing = await backend.getBusinessBilling();
        return ok(
          `Open this link to start FavCircles Business for ${venue.venueName}:\n${link.url}\n\n${link.note}\n\nWhen you've paid, come back and say “check my store” and I'll show what's next.`,
          billingStruct(billing, link.url)
        );
      } catch (e) {
        return err(e);
      }
    }
  );

  server.registerTool(
    "manage_business_subscription",
    {
      title: "My FavCircles Business subscription",
      description:
        "See, cancel or resume the account's FavCircles Business subscription, or get a link to change the card. cancel stops it at the end of the paid month: the store's website, catalog and customers are kept and the site pauses until they subscribe again. Cancel, resume and card only work for a subscription paid by card; one bought in the iPhone app is managed in the iPhone's Settings → Subscriptions. ALWAYS confirm with the owner before cancel.",
      inputSchema: { action: z.enum(["status", "cancel", "resume", "card"]).describe("status to look; cancel to stop at the period's end; resume to undo a cancel; card for a link to change the card or see invoices") },
      outputSchema: BILLING_OUT,
      annotations: { title: "My FavCircles Business subscription", ...DESTRUCTIVE },
      _meta: inv("Checking your subscription", "Checked your subscription"),
    },
    async ({ action }: { action: "status" | "cancel" | "resume" | "card" }): Promise<ToolResult> => {
      try {
        if (action === "card") {
          const { url } = await backend.businessBillingPortal();
          return ok(`Open this link to change your card or see your invoices:\n${url}`, billingStruct(await backend.getBusinessBilling(), url));
        }
        const b = action === "status" ? await backend.getBusinessBilling() : await backend.changeBusinessBilling(action);
        const lead = action === "cancel" ? "Cancelled: it stays on until the end of the paid month, then the store pauses. Nothing is deleted.\n" : action === "resume" ? "Resumed.\n" : "";
        return ok(`${lead}${billingText(b)}`, billingStruct(b));
      } catch (e) {
        return err(e);
      }
    }
  );

  // ------------------------------------------------------------ orders

  server.registerTool(
    "list_store_orders",
    {
      title: "My store's orders",
      description:
        "The orders customers placed at a store the user owns or manages: the ones waiting or in progress, or the last 50 with history. Each has the customer's name and contact, what they ordered, the total and where it stands; a shipped order has the address to send it to. Use update_store_order to accept, decline or mark one shipped.",
      inputSchema: { venueId: venueIdInput, history: z.boolean().optional().describe("true for the last 50 orders, finished ones included") },
      outputSchema: { store: z.string(), count: z.number(), orders: z.array(ORDER_OUT) },
      annotations: { title: "My store's orders", ...READ },
      _meta: inv("Loading orders", "Loaded orders"),
    },
    async ({ venueId, history }: { venueId?: string; history?: boolean }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        const orders = (await backend.listStoreOrders(venue.venueId, history === true)).map(orderStruct);
        const structured = { store: venue.venueName, count: orders.length, orders };
        if (!orders.length) return ok(history ? `${venue.venueName} has no orders yet.` : `${venue.venueName} has no open orders.`, structured);
        return ok(`${venue.venueName}: ${orders.length} ${history ? "recent" : "open"} order(s).\n\n${orders.map(orderLine).join("\n\n")}`, structured);
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  server.registerTool(
    "update_store_order",
    {
      title: "Accept, decline or finish an order",
      description:
        "Move one of the store's orders on. accept: the store takes it (the customer's card is charged then, for orders paid online; for pickup give readyInMinutes). decline: the store can't take it (give the reason; a held card is released, a charged one refunded). ready: a pickup order is ready at the counter. done: a pickup order was collected, a shipped order was sent (give the carrier and tracking number), or a service was completed. The customer is told each step. ALWAYS confirm with the owner before accept or decline: they move money.",
      inputSchema: {
        venueId: venueIdInput,
        orderId: z.string().describe("From list_store_orders"),
        action: z.enum(["accept", "decline", "ready", "done"]),
        readyInMinutes: z.number().min(0).max(240).optional().describe("accept, pickup orders: minutes until it's ready"),
        reason: z.string().max(200).optional().describe("decline: what to tell the customer"),
        tracking: z.string().max(200).optional().describe("done, shipped orders: carrier and tracking number, e.g. “USPS 9400 1000 0000 0000 0000 00”"),
      },
      outputSchema: { order: ORDER_OUT },
      annotations: { title: "Accept, decline or finish an order", ...DESTRUCTIVE },
      _meta: inv("Updating the order", "Updated the order"),
    },
    async ({ venueId, orderId, action, readyInMinutes, reason, tracking }: { venueId?: string; orderId: string; action: "accept" | "decline" | "ready" | "done"; readyInMinutes?: number; reason?: string; tracking?: string }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        const o = orderStruct(await backend.actOnStoreOrder(venue.venueId, orderId, action === "done" ? "picked_up" : action, { readyInMinutes, reason, tracking }));
        return ok(`${o.customerName}'s order is now: ${o.statusLabel}.${o.paymentStatus ? ` Payment: ${o.paymentStatus}.` : ""}${o.tracking ? ` Tracking: ${o.tracking}.` : ""}`, { order: o });
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  // ------------------------------------------------------------ domain

  const DOMAIN_OUT = {
    domain: z.string().nullable(),
    looksAvailable: z.boolean().nullable().describe("A hint only: true, false, or null when it couldn't be checked"),
    requested: z.boolean(),
    currentDomain: z.string().nullable(),
    requests: z.array(z.object({ domain: z.string(), status: z.string(), note: z.string().nullable() })),
    message: z.string(),
  };

  server.registerTool(
    "request_store_domain",
    {
      title: "Ask for a domain for my store",
      description:
        "Ask FavCircles to register a domain name (like mayascandles.com) for a store's website, or just check whether a name looks free. One standard domain comes with FavCircles Business once the store's first payment has gone through (not during a free period). FavCircles registers it in its own account, points it at the store's site, and hands it over on request if the store ever leaves. " +
        "With checkOnly: true it only looks (a hint, never a reservation). Without it, it sends the request to a person at FavCircles, who registers the name and emails the owner when it's live, usually within a couple of business days. NEVER tell the owner the name is theirs or reserved: it isn't until FavCircles registers it. " +
        "If the owner ALREADY OWNS a domain, don't use this: tell them to email wesley@favcircles.com with the domain and a phone number, and FavCircles calls them to make the DNS change together. Confirm the exact spelling with the owner before requesting.",
      inputSchema: {
        venueId: venueIdInput,
        domain: z.string().min(4).max(80).describe("The name wanted, e.g. mayascandles.com (endings: .com .net .org .co .us .shop .store .biz .info)"),
        checkOnly: z.boolean().optional().describe("true to only see whether it looks available"),
        note: z.string().max(300).optional().describe("Anything FavCircles should know, e.g. a second choice"),
      },
      outputSchema: DOMAIN_OUT,
      annotations: { title: "Ask for a domain for my store", ...CREATE },
      _meta: inv("Checking the domain", "Checked the domain"),
    },
    async ({ venueId, domain, checkOnly, note }: { venueId?: string; domain: string; checkOnly?: boolean; note?: string }): Promise<ToolResult> => {
      try {
        const venue = await resolveVenue(venueId);
        if (checkOnly) {
          const info = await backend.getStoreDomain(venue.venueId, domain);
          const message = info.check?.message ?? "Couldn't check that name.";
          return ok(message, {
            domain: info.check?.domain ?? null, looksAvailable: info.check?.available ?? null, requested: false, currentDomain: info.ownDomain ?? null,
            requests: info.requests.map((r) => ({ domain: r.domain, status: r.status, note: r.adminNote ?? null })), message,
          });
        }
        const made = await backend.requestStoreDomain(venue.venueId, domain, note);
        const info = await backend.getStoreDomain(venue.venueId);
        return ok(made.message, {
          domain: made.domain, looksAvailable: made.available, requested: true, currentDomain: info.ownDomain ?? null,
          requests: info.requests.map((r) => ({ domain: r.domain, status: r.status, note: r.adminNote ?? null })), message: made.message,
        });
      } catch (e) {
        return storeErr(e);
      }
    }
  );

  // ------------------------------------------------------------ "we can't do that yet"

  server.registerTool(
    "request_feature",
    {
      title: "Tell FavCircles what's missing",
      description:
        "Use this when the user asks FavCircles to do something that none of these tools can do (and it isn't something you can do for them another way with the tools here). It sends their request to the people who build FavCircles, who read every one, build what they can, and follow up with the user by email. " +
        "Before calling: tell the user FavCircles can't do that yet, and ask if they'd like you to pass the request along; send it only if they say yes, in their own words as closely as you can, with no personal details they didn't offer. After calling: tell them FavCircles has been notified and will follow up by email. Do NOT promise it will be built or by when. Not for bug reports about a tool failing (say what failed instead) and not for questions FavCircles' tools already answer.",
      inputSchema: {
        request: z.string().min(10).max(1000).describe("What they wanted FavCircles to do, in their words"),
        whatTheyWereDoing: z.string().max(300).optional().describe("One sentence of context, e.g. “setting up a tailoring store and wanted customers to book fittings”"),
        assistant: z.string().max(40).optional().describe("Which assistant you are, e.g. Claude, ChatGPT, Grok"),
        venueId: z.string().optional().describe("The store it's about, when it's about one of their stores"),
      },
      outputSchema: { sent: z.boolean(), requestId: z.string().nullable(), message: z.string() },
      annotations: { title: "Tell FavCircles what's missing", ...CREATE },
      _meta: inv("Telling FavCircles", "Told FavCircles"),
    },
    async ({ request, whatTheyWereDoing, assistant, venueId }: { request: string; whatTheyWereDoing?: string; assistant?: string; venueId?: string }): Promise<ToolResult> => {
      try {
        const made = await backend.sendFeatureRequest({ text: request, goal: whatTheyWereDoing, assistant, venueId });
        const message = "FavCircles has been told. A person reads every request; they'll follow up by email when it's built or if they have a question. No promise on timing.";
        return ok(message, { sent: true, requestId: made.id ?? null, message });
      } catch (e) {
        return err(e);
      }
    }
  );
}
