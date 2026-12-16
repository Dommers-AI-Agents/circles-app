/**
 * Thin HTTP client for the FavCircles backend (Node/Express on Cloud Run).
 * Worker port of ../src/backend.ts — every call forwards the caller's
 * validated bearer token; the backend re-verifies and scopes to that user.
 */

import type { AuthInfo } from "./auth";

export const DEFAULT_API_BASE = "https://api.favcircles.com/api";

export interface MyClaim {
  claimId: string;
  status: "pending" | "approved" | "denied" | string;
  businessName: string | null;
  address: string | null;
  venueId: string | null;
  denialReason: string | null;
  createdAt: string | null;
}

export class BackendError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "BackendError";
  }
}

export interface Circle {
  _id?: string;
  id?: string;
  name: string;
  description?: string | null;
  category?: string;
  privacy?: string;
  sharedWith?: string[];
  placesCount?: number;
  owner?: string;
  createdAt?: string;
}

export interface InnerCircleList {
  maxSize: number;
  userIds: string[];
  users: UserProfile[];
}

export interface Place {
  _id?: string;
  id?: string;
  name: string;
  address?: string;
  category?: string;
  circleId?: string;
  notes?: string | null;
  publicNotes?: string | null;
  privateNotes?: string | null;
  rating?: number | null;
  website?: string | null;
  phone?: string | null;
  location?: { type: string; coordinates: [number, number] } | null;
  /** followCircle | public | myNetwork | innerCircle | private */
  privacy?: string;
  /** Named people who may see this one save whatever its tier says. */
  sharedWith?: string[];
  /** The canonical venue record this save points at (links use it). */
  globalPlaceId?: string | null;
}

/** "Who can see my activity": audience × category, all booleans. */
export type ActivityAudience = "public" | "myNetwork" | "innerCircle";
export type ActivityCategory = "checkIns" | "photos" | "moments" | "savedPlaces" | "likesComments" | "circles";
export type ActivityPrivacy = Record<ActivityCategory, Record<ActivityAudience, boolean>>;

export interface UserProfile {
  _id?: string;
  id?: string;
  email?: string;
  displayName?: string;
  firstName?: string;
  lastName?: string;
  profilePicture?: string | null;
  bio?: string | null;
  location?: unknown;
  followersCount?: number;
  followingCount?: number;
  createdAt?: string;
}

export interface Connection {
  _id?: string;
  id?: string;
  status?: string;
  totalPlaces?: number;
  connectedUser?: UserProfile;
  /** Initiator's user id — compare with the caller's to infer direction. */
  userId?: string;
  connectedUserId?: string;
}

export interface Suggestion {
  _id?: string;
  id?: string;
  userId?: string;
  message?: string;
  placeId?: string | null;
  placeDetails?: { name?: string; address?: string; category?: string } | null;
  likesCount?: number;
  createdAt?: string;
  userDetails?: UserProfile;
}

/** Community-wide place record (global_places collection). */
export interface GlobalPlace {
  _id?: string;
  id?: string;
  name: string;
  address?: string;
  category?: string;
  location?: { type: string; coordinates: [number, number] } | null;
  googleData?: { rating?: number; website?: string; phone?: string } | null;
  totalCircleReferences?: number;
  qualityScore?: number;
}

export interface SearchedUser extends UserProfile {
  connectionStatus?: string;
  connectionDirection?: string | null;
  connectionId?: string | null;
  isFollowing?: boolean;
}

export interface ActivityItem {
  type?: string;
  entityName?: string;
  circleName?: string;
  placeName?: string;
  createdAt?: string;
  actor?: { displayName?: string } | null;
  [key: string]: unknown;
}

/** Circle as returned by the network endpoints — enriched with owner/places. */
export interface NetworkCircle extends Circle {
  ownerDetails?: UserProfile;
  placesWithDetails?: Place[];
}

/** Place as returned by the viewport endpoint — enriched with adder info. */
export interface NetworkPlace extends Place {
  addedBy?: string;
  addedByUser?: { id?: string; displayName?: string } | null;
}

export function docId(doc: { _id?: string; id?: string }): string {
  return doc._id || doc.id || "(no id)";
}

export class Backend {
  constructor(
    private readonly auth: AuthInfo,
    private readonly baseUrl: string = DEFAULT_API_BASE
  ) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.auth.token}`,
        "Content-Type": "application/json",
        // Without this the backend rewrites the innerCircle privacy tier to
        // "private" in every response, so circles set to Inner Circle would be
        // reported to the assistant as more private than they are — and an
        // explicit "make this private" would be read as an old client echoing
        // that downgrade back, and silently ignored.
        "X-FC-Inner-Circle": "1",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    let json: any = {};
    try {
      json = await res.json();
    } catch {
      /* non-JSON error body */
    }

    if (!res.ok) {
      let message = json?.message || json?.error || `Backend returned HTTP ${res.status}`;
      if (Array.isArray(json?.errors) && json.errors.length > 0) {
        message += ` (${json.errors.join("; ")})`;
      }
      throw new BackendError(message, res.status);
    }
    return json as T;
  }

  async listCircles(): Promise<Circle[]> {
    const res = await this.request<{ circles?: Circle[]; data?: Circle[] }>("GET", "/circles");
    return res.circles || res.data || [];
  }

  async getCircle(circleId: string): Promise<Circle> {
    const res = await this.request<{ circle?: Circle; data?: Circle }>(
      "GET",
      `/circles/${encodeURIComponent(circleId)}`
    );
    const circle = res.circle || res.data;
    if (!circle) throw new BackendError("Circle not found in response", 404);
    return circle;
  }

  async getPlacesForCircles(circleIds: string[]): Promise<Place[]> {
    if (circleIds.length === 0) return [];
    // The batch endpoint caps at 50 circleIds per request — chunk and merge.
    const chunks: string[][] = [];
    for (let i = 0; i < circleIds.length; i += 50) {
      chunks.push(circleIds.slice(i, i + 50));
    }
    const results = await Promise.all(
      chunks.map((chunk) =>
        this.request<{ places?: Place[]; data?: Place[] }>("POST", "/places/batch", { circleIds: chunk })
      )
    );
    return results.flatMap((res) => res.places || res.data || []);
  }

  async createCircle(input: {
    name: string;
    description?: string;
    category?: string;
    privacy?: string;
  }): Promise<Circle> {
    const res = await this.request<{ circle?: Circle; data?: Circle }>("POST", "/circles", input);
    const circle = res.circle || res.data;
    if (!circle) throw new BackendError("Circle create succeeded but no circle in response", 500);
    return circle;
  }

  /**
   * Merge two accounts — a super-user operation. `dryRun` returns the plan
   * (what would move, who survives) and writes nothing; applied merges are
   * recorded in accountMerges/{mergeId} with who ran them.
   */
  async mergeAccounts(
    primaryId: string,
    secondaryId: string,
    dryRun: boolean
  ): Promise<{
    survivorId: string;
    mergedAccountId: string;
    swapped?: boolean;
    counts?: Record<string, number>;
    mergeId?: string | null;
    message?: string;
    primaryAccount?: { email?: string; displayName?: string };
  }> {
    return this.request("POST", "/users/merge-accounts", {
      primaryAccountId: primaryId,
      secondaryAccountId: secondaryId,
      dryRun,
    });
  }

  async updateCircle(
    circleId: string,
    updates: {
      name?: string;
      description?: string;
      category?: string;
      privacy?: string;
      /** Named people who may see this circle whatever its tier says. */
      sharedWith?: string[];
    }
  ): Promise<Circle> {
    const res = await this.request<{ circle?: Circle; data?: Circle }>(
      "PUT",
      `/circles/${encodeURIComponent(circleId)}`,
      updates
    );
    const circle = res.circle || res.data;
    if (!circle) throw new BackendError("Circle update succeeded but no circle in response", 500);
    return circle;
  }

  /** Hard-deletes the circle AND every place in it (backend batch delete). */
  async deleteCircle(circleId: string): Promise<void> {
    await this.request("DELETE", `/circles/${encodeURIComponent(circleId)}`);
  }

  /** One saved place by id. */
  async getPlace(placeId: string): Promise<Place> {
    const res = await this.request<{ place?: Place; data?: Place }>(
      "GET",
      `/places/${encodeURIComponent(placeId)}`
    );
    const place = res.place || res.data;
    if (!place) throw new BackendError("Place not found in response", 404);
    return place;
  }

  async updatePlace(
    placeId: string,
    updates: {
      name?: string;
      address?: string;
      category?: string;
      publicNotes?: string;
      privateNotes?: string;
      privacy?: string;
      /** Named people who may see this one save whatever its tier says. */
      sharedWith?: string[];
    }
  ): Promise<Place> {
    const res = await this.request<{ place?: Place; data?: Place }>(
      "PUT",
      `/places/${encodeURIComponent(placeId)}`,
      updates
    );
    const place = res.place || res.data;
    if (!place) throw new BackendError("Place update succeeded but no place in response", 500);
    return place;
  }

  /** Soft delete (deletedAt) — recoverable server-side, invisible in the app. */
  async deletePlace(placeId: string): Promise<void> {
    await this.request("DELETE", `/places/${encodeURIComponent(placeId)}`);
  }

  // ---- trash (per-user; retained until permanently deleted) ----

  async listTrash(): Promise<{ circles: Circle[]; places: Place[] }> {
    const res = await this.request<{ circles?: Circle[]; places?: Place[] }>("GET", "/trash");
    return { circles: res.circles || [], places: res.places || [] };
  }

  async restoreCircle(circleId: string): Promise<{ message: string; restoredPlaces?: number }> {
    return this.request("POST", `/trash/circles/${encodeURIComponent(circleId)}/restore`);
  }

  async permanentDeleteCircle(circleId: string): Promise<{ message: string }> {
    return this.request("DELETE", `/trash/circles/${encodeURIComponent(circleId)}`);
  }

  async restorePlace(placeId: string): Promise<{ message: string }> {
    return this.request("POST", `/trash/places/${encodeURIComponent(placeId)}/restore`);
  }

  async permanentDeletePlace(placeId: string): Promise<{ message: string }> {
    return this.request("DELETE", `/trash/places/${encodeURIComponent(placeId)}`);
  }

  // ---- current user & social graph (read-only network endpoints) ----

  async getMe(): Promise<UserProfile> {
    const res = await this.request<{ user?: UserProfile; data?: UserProfile }>("GET", "/auth/me");
    const user = res.user || res.data;
    if (!user) throw new BackendError("No user in /auth/me response", 500);
    return user;
  }

  /** The account-level "who can see my activity" grid (defaults filled in by the server). */
  async getActivityPrivacy(): Promise<ActivityPrivacy> {
    const res = await this.request<{ data: { activityPrivacy: ActivityPrivacy } }>("GET", "/users/me/activity-privacy");
    return res.data.activityPrivacy;
  }

  async setActivityPrivacy(activityPrivacy: ActivityPrivacy): Promise<ActivityPrivacy> {
    const res = await this.request<{ data: { activityPrivacy: ActivityPrivacy } }>(
      "PUT", "/users/me/activity-privacy", { activityPrivacy });
    return res.data.activityPrivacy;
  }

  /** The account-level Inner Circle list — one list, reused by every item set to that tier. */
  async getInnerCircle(): Promise<InnerCircleList> {
    const res = await this.request<{ data: InnerCircleList }>("GET", "/users/me/inner-circle");
    return res.data;
  }

  /** Replace the whole list. The backend rejects anyone who isn't an accepted connection. */
  async setInnerCircle(userIds: string[]): Promise<InnerCircleList> {
    const res = await this.request<{ data: InnerCircleList }>("PUT", "/users/me/inner-circle", { userIds });
    return res.data;
  }

  async addToInnerCircle(userId: string): Promise<InnerCircleList> {
    const res = await this.request<{ data: InnerCircleList }>(
      "POST", `/users/me/inner-circle/${encodeURIComponent(userId)}`);
    return res.data;
  }

  async removeFromInnerCircle(userId: string): Promise<InnerCircleList> {
    const res = await this.request<{ data: InnerCircleList }>(
      "DELETE", `/users/me/inner-circle/${encodeURIComponent(userId)}`);
    return res.data;
  }

  async getConnections(): Promise<Connection[]> {
    const res = await this.request<{ connections?: Connection[]; data?: Connection[] }>("GET", "/connections");
    return res.connections || res.data || [];
  }

  /** Circles (public/myNetwork) owned by the user's accepted connections. No place details. */
  async getMyNetworkCircles(): Promise<NetworkCircle[]> {
    const res = await this.request<{ data?: NetworkCircle[]; circles?: NetworkCircle[] }>(
      "GET",
      "/network/my-network-circles"
    );
    return res.data || res.circles || [];
  }

  /** A connection's visible circles WITH place details. 403 if not connected/following. */
  async getUserCircles(userId: string): Promise<{ user?: UserProfile; circles: NetworkCircle[] }> {
    const res = await this.request<{ data?: { user?: UserProfile; circles?: NetworkCircle[] } }>(
      "GET",
      `/network/user-circles/${encodeURIComponent(userId)}`
    );
    return { user: res.data?.user, circles: res.data?.circles || [] };
  }

  /** Network places within a radius of a point, nearest first, with adder attribution. */
  async getNetworkPlacesInViewport(params: {
    centerLat: number;
    centerLng: number;
    radiusM: number;
    limit?: number;
  }): Promise<NetworkPlace[]> {
    const qs = new URLSearchParams({
      centerLat: String(params.centerLat),
      centerLng: String(params.centerLng),
      radiusM: String(params.radiusM),
      ...(params.limit ? { limit: String(params.limit) } : {}),
    });
    const res = await this.request<{ places?: NetworkPlace[] }>("GET", `/network/places/viewport?${qs}`);
    return res.places || [];
  }

  // ---- suggestions, discovery, people, activity ----

  /** Suggestions feed: the user's own + their accepted connections', newest first. */
  async getNetworkSuggestions(): Promise<Suggestion[]> {
    const res = await this.request<{ data?: Suggestion[] }>("GET", "/suggestions/network");
    return res.data || [];
  }

  /** Broadcast a suggestion to the user's whole network (notifies all connections). */
  async createSuggestion(input: { message: string; placeId?: string }): Promise<Suggestion> {
    const res = await this.request<{ data?: Suggestion }>("POST", "/suggestions", input);
    if (!res.data) throw new BackendError("Suggestion created but no data in response", 500);
    return res.data;
  }

  /** Search the community-wide global_places collection (quality-ranked, optional geo filter). */
  async searchGlobalPlaces(params: {
    query?: string;
    category?: string;
    lat?: number;
    lng?: number;
    radiusKm?: number;
    limit?: number;
  }): Promise<GlobalPlace[]> {
    const qs = new URLSearchParams();
    if (params.query) qs.set("query", params.query);
    if (params.category) qs.set("category", params.category);
    if (params.lat != null && params.lng != null) {
      qs.set("lat", String(params.lat));
      qs.set("lng", String(params.lng));
      if (params.radiusKm != null) qs.set("radius", String(params.radiusKm));
    }
    if (params.limit) qs.set("limit", String(params.limit));
    const res = await this.request<{ data?: GlobalPlace[] }>("GET", `/places/global/search?${qs}`);
    return res.data || [];
  }

  async searchUsers(query: string): Promise<SearchedUser[]> {
    const res = await this.request<{ users?: SearchedUser[] }>(
      "GET",
      `/users/search?query=${encodeURIComponent(query)}`
    );
    return res.users || [];
  }

  /** 201 on new request; backend returns 200 "Already connected" / 409 "already pending". */
  async sendConnectionInvite(targetUserId: string, message?: string): Promise<Connection> {
    const res = await this.request<{ data?: Connection }>("POST", "/connections/invite", {
      targetUserId,
      ...(message ? { message } : {}),
    });
    return res.data || {};
  }

  async acceptConnection(connectionId: string): Promise<Connection> {
    const res = await this.request<{ data?: Connection }>(
      "POST",
      `/connections/${encodeURIComponent(connectionId)}/accept`
    );
    return res.data || {};
  }

  async declineConnection(connectionId: string): Promise<void> {
    await this.request("DELETE", `/connections/${encodeURIComponent(connectionId)}/decline`);
  }

  /** Lightweight home feed: ≤10 recent network activities + online users. */
  async getHomescreen(): Promise<{ recentActivities: ActivityItem[]; userList: UserProfile[] }> {
    const res = await this.request<{
      data?: { recentActivities?: ActivityItem[]; userList?: UserProfile[] };
    }>("GET", "/home/homescreen");
    return { recentActivities: res.data?.recentActivities || [], userList: res.data?.userList || [] };
  }

  async createPlace(input: {
    circleId: string;
    name: string;
    address: string;
    category: string;
    latitude: number;
    longitude: number;
    notes?: string;
    placeId?: string;
    spot?: boolean;
  }): Promise<Place> {
    const body = {
      // A community-database pick is linked to that one venue record, never
      // re-matched by name (which could mint a duplicate)
      ...(input.placeId ? { globalPlaceId: input.placeId } : {}),
      circleId: input.circleId,
      name: input.name,
      address: input.address,
      category: input.category,
      location: { type: "Point", coordinates: [input.longitude, input.latitude] },
      // The API keeps only the saver's private note (publicNotes is retired and dropped)
      ...(input.notes ? { privateNotes: input.notes } : {}),
      // A spot with no street address (a fishing hole, a GPS waypoint),
      // like a pin dropped in the app: live at once if the save is public and
      // reviewed after, else personal (backend services/placeApproval, Wes
      // 2026-12-03). Typed addresses and unlisted businesses still wait.
      ...(input.spot && !input.placeId ? { pinDropped: true } : {}),
    };
    const res = await this.request<{ place?: Place; data?: Place }>("POST", "/places", body);
    const place = res.place || res.data;
    if (!place) throw new BackendError("Place create succeeded but no place in response", 500);
    return place;
  }

  // ---- Place import API ----------------------------------------------------

  async prepareImport(payload: ImportPayload): Promise<ImportPreview> {
    const res = await this.request<{ preview: ImportPreview }>("POST", "/import/prepare", payload);
    return res.preview;
  }

  async executeImport(payload: ImportPayload): Promise<ImportExecuteOutcome> {
    const res = await this.request<ImportExecuteOutcome>("POST", "/import/execute", payload);
    return res;
  }

  // ---- Store-owner (rewards) API -------------------------------------------

  async getMyVenues(): Promise<{ venues: OwnerVenue[]; count: number }> {
    const res = await this.request<{ data: { venues: OwnerVenue[]; count: number } }>(
      "GET", "/rewards/my-venues");
    return res.data;
  }

  /** The caller's own ownership claims (pending / approved / denied), newest first. */
  async listMyClaims(): Promise<MyClaim[]> {
    try {
      const res = await this.request<{ data: { claims: MyClaim[] } }>("GET", "/rewards/claims/mine");
      return res.data?.claims || [];
    } catch (e) {
      // An API without the route yet: no claims to report, never an error
      if (e instanceof BackendError && e.status === 404) return [];
      throw e;
    }
  }

  async getVenueDashboard(venueId: string): Promise<VenueDashboard> {
    const res = await this.request<{ data: VenueDashboard }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/dashboard`);
    return res.data;
  }

  async getVenueFollowers(venueId: string): Promise<{ count: number; followers: VenuePerson[] }> {
    const res = await this.request<{ data: { count: number; followers: VenuePerson[] } }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/followers`);
    return res.data;
  }

  async getVenueSavers(venueId: string): Promise<{ totalCount: number; count: number; savers: VenuePerson[] }> {
    const res = await this.request<{ data: { totalCount: number; count: number; savers: VenuePerson[] } }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/savers`);
    return res.data;
  }

  async getVenueActivity(venueId: string): Promise<{ events: VenueEvent[] }> {
    const res = await this.request<{ data: { events: VenueEvent[] } }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/activity`);
    return res.data;
  }

  async updateVenuePlace(venueId: string, fields: {
    name?: string; description?: string; category?: string; phone?: string; website?: string;
    openingHours?: OpeningHour[];
  }): Promise<VenuePlaceDetails> {
    const res = await this.request<{ data: VenuePlaceDetails }>(
      "PATCH", `/rewards/venues/${encodeURIComponent(venueId)}/place`, fields);
    return res.data;
  }

  /** The owner's storefront: the website address and the owner's choices about the page. */
  async getStoreWebsite(venueId: string): Promise<StoreWebsite> {
    const res = await this.request<{ data: StoreWebsite }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/storefront`);
    return res.data;
  }

  /** The store's full menu as the owner sees it (whole storefront; the menu is `menu`). */
  async getStoreMenu(venueId: string): Promise<StoreMenuStorefront> {
    const res = await this.request<{ data: StoreMenuStorefront }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/storefront`);
    return res.data;
  }

  /** Replace the store's full menu (Business). */
  async setStoreMenu(venueId: string, sections: StoreMenuSection[]): Promise<StoreMenuStorefront> {
    const res = await this.request<{ data: StoreMenuStorefront }>(
      "PUT", `/rewards/venues/${encodeURIComponent(venueId)}/storefront/menu`, { sections, source: "manual" });
    return res.data;
  }

  /** Replace the owner's choices about the store's website (whole block). */
  async setStoreWebsite(venueId: string, site: StoreWebsiteSettings): Promise<StoreWebsite> {
    const res = await this.request<{ data: StoreWebsite }>(
      "PUT", `/rewards/venues/${encodeURIComponent(venueId)}/storefront/site`, site);
    return res.data;
  }

  /** Change the store's web address (primary owner only). */
  async setStoreWebAddress(venueId: string, slug: string): Promise<{ slug: string; url: string }> {
    const res = await this.request<{ data: { slug: string; url: string } }>(
      "PUT", `/rewards/venues/${encodeURIComponent(venueId)}/slug`, { slug });
    return res.data;
  }

  /** The store's own website design: what's live, the draft, the versions, and how to write a page. */
  async getStoreSiteDesign(venueId: string): Promise<StoreSiteDesign> {
    const res = await this.request<{ data: StoreSiteDesign }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/site-design`);
    return res.data;
  }

  /** Save a page as the draft (the server cleans it; customers see nothing yet). */
  async saveStoreSiteDraft(venueId: string, page: { html: string; css?: string; fonts?: string[]; title?: string; description?: string }): Promise<StoreSiteDraftSaved> {
    const res = await this.request<{ data: StoreSiteDraftSaved }>(
      "PUT", `/rewards/venues/${encodeURIComponent(venueId)}/site-design/draft`,
      { designHtml: page.html, designCss: page.css ?? "", fonts: page.fonts ?? [], title: page.title ?? null, description: page.description ?? null });
    return res.data;
  }

  /** Publish the draft, or bring back an earlier version. */
  async publishStoreSite(venueId: string, version?: number): Promise<{ url: string; published: StoreSiteDesignMeta }> {
    const res = await this.request<{ data: { url: string; published: StoreSiteDesignMeta } }>(
      "POST", `/rewards/venues/${encodeURIComponent(venueId)}/site-design/publish`, version ? { version } : {});
    return res.data;
  }

  /** Back to the standard page (the design and its versions stay saved). */
  async resetStoreSite(venueId: string): Promise<{ url: string | null; custom: boolean }> {
    const res = await this.request<{ data: { url: string | null; custom: boolean } }>(
      "POST", `/rewards/venues/${encodeURIComponent(venueId)}/site-design/reset`, {});
    return res.data;
  }

  /** Copy a picture from the web into FavCircles storage so a design can use it. */
  async importStoreSiteImage(venueId: string, url: string): Promise<{ url: string; copied: boolean }> {
    const res = await this.request<{ data: { url: string; copied: boolean } }>(
      "POST", `/rewards/venues/${encodeURIComponent(venueId)}/site-design/images`, { url });
    return res.data;
  }

  // ---- online stores, Business by card, orders, domains, feature requests (2026-12-16) ----

  /** Create the account's online store (free; a person at FavCircles approves it). */
  async createOnlineStore(profile: OnlineStoreProfileInput): Promise<OnlineStoreView> {
    const res = await this.request<{ data: OnlineStoreView }>("POST", "/rewards/online-store", profile);
    return res.data;
  }

  /** Where an online store stands: approval, preview and live links, what's next. */
  async getOnlineStore(venueId: string): Promise<OnlineStoreView> {
    const res = await this.request<{ data: OnlineStoreView }>("GET", `/rewards/venues/${encodeURIComponent(venueId)}/online-store`);
    return res.data;
  }

  async updateOnlineStore(venueId: string, profile: Partial<OnlineStoreProfileInput> & { coverPhotoUrl?: string }): Promise<OnlineStoreView> {
    const res = await this.request<{ data: OnlineStoreView }>("PUT", `/rewards/venues/${encodeURIComponent(venueId)}/online-store`, profile);
    return res.data;
  }

  /** Online ordering: on/off, prep time, and how orders reach customers. Send the whole setting. */
  async setStoreOrdering(venueId: string, setting: { enabled: boolean; leadMinutes?: number; note?: string | null; fulfilment?: { mode: string; shipping?: number; note?: string | null } }): Promise<StoreOrderingSetting> {
    const res = await this.request<{ data: StoreOrderingSetting }>("PUT", `/rewards/venues/${encodeURIComponent(venueId)}/ordering`, setting);
    return res.data;
  }

  /** The store's own payment account: the terms, what's connected, the settings. */
  async getStorePayments(venueId: string): Promise<StorePayments> {
    const res = await this.request<{ data: StorePayments }>("GET", `/rewards/venues/${encodeURIComponent(venueId)}/payments`);
    return res.data;
  }

  /** The provider's sign-in link. `acceptTerms` is the terms version the owner agreed to. */
  async connectStorePayments(venueId: string, provider: string, acceptTerms: string): Promise<{ url: string }> {
    const res = await this.request<{ data: { url: string } }>("POST", `/rewards/venues/${encodeURIComponent(venueId)}/payments/${encodeURIComponent(provider)}/connect`, { acceptTerms });
    return res.data;
  }

  async setStorePaymentSettings(venueId: string, settings: { mode?: "counter" | "pos"; captureOn?: "accept" | "pickup"; tips?: boolean; taxRate?: number }): Promise<StorePaymentSettings> {
    const res = await this.request<{ data: StorePaymentSettings }>("PUT", `/rewards/venues/${encodeURIComponent(venueId)}/payments/settings`, settings);
    return res.data;
  }

  /** FavCircles Business on this account, whichever way it's paid. */
  async getBusinessBilling(): Promise<BusinessBilling> {
    const res = await this.request<{ data: BusinessBilling }>("GET", "/billing/business");
    return res.data;
  }

  /** A link to Stripe's page to start Business by card for this store. */
  async startBusinessCheckout(venueId: string): Promise<{ url: string; priceCents: number; store: string | null; note: string }> {
    const res = await this.request<{ data: { url: string; priceCents: number; store: string | null; note: string } }>("POST", "/billing/business/checkout", { venueId });
    return res.data;
  }

  async changeBusinessBilling(action: "cancel" | "resume"): Promise<BusinessBilling> {
    const res = await this.request<{ data: BusinessBilling }>("POST", `/billing/business/${action}`, {});
    return res.data;
  }

  async businessBillingPortal(): Promise<{ url: string }> {
    const res = await this.request<{ data: { url: string } }>("POST", "/billing/business/portal", {});
    return res.data;
  }

  /** The store's orders: the open ones, or the last 50 with `history`. */
  async listStoreOrders(venueId: string, history = false): Promise<StoreOrder[]> {
    const res = await this.request<{ data: StoreOrder[] }>("GET", `/rewards/venues/${encodeURIComponent(venueId)}/orders${history ? "?history=1" : ""}`);
    return res.data || [];
  }

  async actOnStoreOrder(venueId: string, orderId: string, action: "accept" | "ready" | "picked_up" | "decline", body: { readyInMinutes?: number; reason?: string; tracking?: string }): Promise<StoreOrder> {
    const res = await this.request<{ data: StoreOrder }>("POST", `/rewards/venues/${encodeURIComponent(venueId)}/orders/${encodeURIComponent(orderId)}/${action}`, body);
    return res.data;
  }

  /** The store's domain requests; with `domain`, a look at whether that name seems free. */
  async getStoreDomain(venueId: string, domain?: string): Promise<StoreDomainInfo> {
    const res = await this.request<{ data: StoreDomainInfo }>("GET", `/rewards/venues/${encodeURIComponent(venueId)}/domain-request${domain ? `?domain=${encodeURIComponent(domain)}` : ""}`);
    return res.data;
  }

  async requestStoreDomain(venueId: string, domain: string, note?: string): Promise<{ id: string; domain: string; status: string; available: boolean | null; message: string }> {
    const res = await this.request<{ data: { id: string; domain: string; status: string; available: boolean | null; message: string } }>("POST", `/rewards/venues/${encodeURIComponent(venueId)}/domain-request`, { domain, note });
    return res.data;
  }

  /** Something the user asked FavCircles to do that it can't yet: a person reads it and follows up. */
  async sendFeatureRequest(body: { text: string; goal?: string; assistant?: string; venueId?: string }): Promise<{ id: string; message: string }> {
    const res = await this.request<{ data: { id: string; message: string } }>("POST", "/feature-requests", body);
    return res.data;
  }

  /** The venue record. GET /places/global/:id answers { data: { globalPlace, … } }. */
  async getGlobalPlace(globalPlaceId: string): Promise<VenueRecord> {
    const res = await this.request<{ place?: any; data?: any }>(
      "GET", `/places/global/${encodeURIComponent(globalPlaceId)}`);
    return res.data?.globalPlace || res.place || res.data || res;
  }

  /** Claim a business that's already in FavCircles (a save id or a venue id). */
  async claimPlace(placeId: string, input: ClaimContact): Promise<ClaimResult> {
    const res = await this.request<{ data: { claim: ClaimResult } }>(
      "POST", `/rewards/places/${encodeURIComponent(placeId)}/claim`, input);
    return res.data.claim;
  }

  /** Add-and-claim: a business nobody has saved yet, by its details. */
  async claimBusinessByDetails(input: ClaimContact & {
    name: string; address: string; lat: number; lng: number; category?: string; phone?: string; website?: string;
  }): Promise<ClaimResult> {
    const res = await this.request<{ data: { claim: ClaimResult } }>("POST", "/rewards/businesses/claim", input);
    return res.data.claim;
  }

  async setVenueCoverPhoto(venueId: string, url: string | null): Promise<string | null> {
    const res = await this.request<{ data: { coverPhotoUrl: string | null } }>(
      "PUT", `/rewards/venues/${encodeURIComponent(venueId)}/cover-photo`, { url });
    return res.data.coverPhotoUrl;
  }

  async addAnnouncement(venueId: string, input: { title: string; message: string; expiresAt?: string }): Promise<VenueAnnouncement[]> {
    const res = await this.request<{ data: { announcements: VenueAnnouncement[] } }>(
      "POST", `/rewards/venues/${encodeURIComponent(venueId)}/announcements`, input);
    return res.data.announcements;
  }

  async updateAnnouncement(venueId: string, announcementId: string, input: {
    title?: string; message?: string; expiresAt?: string | null; active?: boolean;
  }): Promise<VenueAnnouncement[]> {
    const res = await this.request<{ data: { announcements: VenueAnnouncement[] } }>(
      "PUT", `/rewards/venues/${encodeURIComponent(venueId)}/announcements/${encodeURIComponent(announcementId)}`, input);
    return res.data.announcements;
  }

  async deleteAnnouncement(venueId: string, announcementId: string): Promise<VenueAnnouncement[]> {
    const res = await this.request<{ data: { announcements: VenueAnnouncement[] } }>(
      "DELETE", `/rewards/venues/${encodeURIComponent(venueId)}/announcements/${encodeURIComponent(announcementId)}`);
    return res.data.announcements;
  }

  async addOffer(venueId: string, input: { title: string; pointsCost: number }): Promise<VenueOffer[]> {
    const res = await this.request<{ data: { offers: VenueOffer[] } }>(
      "POST", `/rewards/venues/${encodeURIComponent(venueId)}/offers`, input);
    return res.data.offers;
  }

  async updateOffer(venueId: string, offerId: string, input: {
    title?: string; pointsCost?: number; active?: boolean;
  }): Promise<VenueOffer[]> {
    const res = await this.request<{ data: { offers: VenueOffer[] } }>(
      "PUT", `/rewards/venues/${encodeURIComponent(venueId)}/offers/${encodeURIComponent(offerId)}`, input);
    return res.data.offers;
  }

  async setEarnRate(venueId: string, earnRate: number): Promise<number> {
    const res = await this.request<{ data: { earnRate: number } }>(
      "PATCH", `/rewards/venues/${encodeURIComponent(venueId)}`, { earnRate });
    return res.data.earnRate;
  }

  async createRedemptionCodes(venueId: string, input: { count: number; points: number; label?: string }): Promise<{ codes: any[]; summary?: unknown }> {
    const res = await this.request<{ data: { codes: any[]; summary?: unknown } }>(
      "POST", `/rewards/venues/${encodeURIComponent(venueId)}/codes`, input);
    return res.data;
  }

  async listRedemptionCodes(venueId: string): Promise<{ codes: any[]; summary?: unknown }> {
    const res = await this.request<{ data: { codes: any[]; summary?: unknown } }>(
      "GET", `/rewards/venues/${encodeURIComponent(venueId)}/codes`);
    return res.data;
  }

  async emailVenueQR(venueId: string): Promise<string> {
    const res = await this.request<{ data: { emailedTo: string } }>(
      "POST", `/rewards/venues/${encodeURIComponent(venueId)}/email-qr`);
    return res.data.emailedTo;
  }
}

// ---- Place import types -----------------------------------------------------

export interface ImportPlaceInput {
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
  category?: string;
  notes?: string;
  tags?: string[];
  sourceExternalId?: string;
  sourceUrl?: string;
  visitCount?: number;
  firstVisitedAt?: string;
  lastVisitedAt?: string;
}

export interface ImportPayload {
  source: "mapstr" | "google_maps" | "swarm";
  lists: {
    name?: string;
    circleName?: string;
    existingCircleId?: string;
    places: ImportPlaceInput[];
  }[];
}

export interface ImportPreview {
  lists: {
    proposedCircleName: string;
    existingCircleId: string | null;
    places: (ImportPlaceInput & { status: string; duplicateOf?: unknown })[];
  }[];
  counts: { new: number; duplicate: number; unmapped: number };
}

export interface ImportExecuteOutcome {
  results: {
    circleId: string | null;
    circleName: string;
    created: number;
    skippedDuplicates: number;
    failed: { name: string; reason: string }[];
  }[];
  totals: { created: number; skippedDuplicates: number; failed: number };
}

// ---- Store-owner types ------------------------------------------------------

export interface VenueRecord {
  _id?: string;
  id?: string;
  name?: string;
  description?: string | null;
  phone?: string | null;
  website?: string | null;
  openingHours?: unknown;
  coverPhotoUrl?: string | null;
  photos?: ({ url: string } | string)[];
  googleData?: { phone?: string | null; website?: string | null; openingHours?: unknown } | null;
}

export interface ClaimContact {
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  message?: string;
}

export interface ClaimResult {
  claimId: string;
  status?: string;
  venueName?: string | null;
  placeName?: string | null;
  placeAddress?: string | null;
}

export interface OwnerVenue {
  venueId: string;
  venueName: string;
  placeName?: string | null;
  placeAddress?: string | null;
  googlePlaceId?: string | null;
  globalPlaceId?: string | null;
  ownerPremium?: boolean;
  earnRate?: number | null;
  isVirtual?: boolean;
  stats?: { scans?: number; signups?: number; saves?: number; visits?: number; redemptions?: number; followers?: number };
  offers?: VenueOffer[];
  announcements?: VenueAnnouncement[];
  windowCode?: string | null;
  orderingEnabled?: boolean;
  automations?: Record<string, any> | null;
  waitlist?: Record<string, any> | null;
  referrals?: Record<string, any> | null;
  isPrimaryOwner?: boolean;
  /** The store's own website, e.g. https://wooden-robot.favcircles.com */
  websiteUrl?: string | null;
}

export interface VenueDashboard {
  venueId: string;
  venueName: string;
  premium: { active: boolean };
  headline: { saves: number; followers: number; visits: number; scans: number; signups: number; redemptions: number };
  detail?: { monthly: Record<string, Record<string, number>>; newSavesThisMonth: number } | null;
}

export interface VenuePerson {
  id: string;
  displayName: string;
  username?: string | null;
  profilePicture?: string | null;
  savedAt?: string | null;
}

export interface VenueEvent {
  id: string;
  type: string;
  points: number;
  createdAt?: string | null;
  offerTitle?: string | null;
  user?: VenuePerson | null;
}

export interface OpeningHour {
  day: number; // 0 = Sunday … 6 = Saturday
  open?: string | null; // "HH:MM" 24h
  close?: string | null;
  isClosed?: boolean;
}

export interface VenuePlaceDetails {
  globalPlaceId: string;
  name: string;
  description?: string | null;
  category?: string | null;
  phone?: string | null;
  website?: string | null;
  openingHours?: OpeningHour[] | null;
}

export interface VenueOffer {
  offerId: string;
  title: string;
  pointsCost: number;
  active?: boolean;
}

export interface VenueAnnouncement {
  announcementId?: string;
  id?: string;
  title: string;
  message: string;
  expiresAt?: string | null;
  active?: boolean;
}

export interface StoreWebsiteSettings {
  headline: string | null;
  tagline: string | null;
  hide: string[];
  first: string | null;
}

export interface StoreSiteDesignMeta {
  title: string | null; description: string | null; fonts: string[]; blocks: string[];
  savedAt: string | null; publishedAt: string | null; version: number | null;
}
export interface StoreSiteDesign {
  url: string | null; available: boolean; unavailableReason: string | null; custom: boolean;
  published: (StoreSiteDesignMeta & { html?: string; css?: string }) | null;
  draft: (StoreSiteDesignMeta & { html?: string; css?: string; previewUrl: string | null }) | null;
  versions: { version: number; publishedAt: string; title: string | null; live: boolean }[];
  photos: string[];
  guide: { blocks: { name: string; shows: string; tag: string }[]; allowedTags: string[]; rules: string[]; limits: Record<string, number> };
}
export interface StoreSiteDraftSaved {
  draft: StoreSiteDesignMeta & { html: string; css: string; previewUrl: string };
  removed: string[]; notes: string[];
}

export interface StoreMenuItem {
  id?: string;
  name: string;
  price?: string | null;
  description?: string | null;
  tags?: string[];
  photoUrl?: string | null;
}

export interface StoreMenuSection {
  id?: string;
  name: string;
  items: StoreMenuItem[];
}

export interface StoreMenuStorefront {
  menu?: { sections: StoreMenuSection[]; source?: string; updatedAt?: string | null };
  ordering?: { enabled?: boolean };
  orderingPage?: { slug: string; url: string } | null;
}

export interface StoreWebsite {
  orderingPage?: { slug: string; url: string } | null;
  site?: StoreWebsiteSettings;
  siteOptions?: { sections: { key: string; label: string }[]; first: { key: string; label: string }[] };
}

// ---- online stores (2026-12-16) ----

export interface OnlineStoreProfileInput {
  name: string;
  category?: string;
  about?: string;
  contactEmail?: string;
  phone?: string;
  website?: string;
}

export interface OnlineStoreView {
  venueId: string;
  name: string | null;
  category: string | null;
  about: string | null;
  contactEmail: string | null;
  phone: string | null;
  website: string | null;
  coverPhotoUrl: string | null;
  /** pending | approved | declined; null when the store isn't an online store */
  status: string | null;
  paid: boolean;
  live: boolean;
  canSell: boolean;
  canRequestDomain: boolean;
  siteUrl: string | null;
  previewUrl: string | null;
  ownDomain: string | null;
  nextStep: string | null;
  nextStepText: string | null;
  declineReason: string | null;
}

export interface StoreOrderingSetting {
  enabled: boolean;
  leadMinutes: number;
  note: string | null;
  fulfilment?: { mode: string; shippingCents: number; note: string | null };
}

export interface StorePaymentSettings {
  mode: "counter" | "pos";
  provider?: string | null;
  captureOn?: string;
  tips?: boolean;
  taxRateBps?: number;
}

export interface StorePayments {
  terms: { version: string; title: string; points: string[]; termsOfServiceUrl: string };
  termsAccepted: boolean;
  connection: { provider: string; status: string; merchantName: string | null; lastError?: string | null } | null;
  settings: StorePaymentSettings;
  canConnect: boolean;
  providers: { key: string; label?: string; ready?: boolean; comingSoon?: boolean; note?: string | null }[];
}

export interface BusinessBilling {
  subscribed: boolean;
  source: "apple" | "stripe" | null;
  status: string | null;
  renewsOrEndsAt: string | null;
  endsAtPeriodEnd: boolean;
  paid: boolean;
  priceCents: number;
}

export interface StoreOrder {
  orderId: string;
  customerName: string;
  channel?: string;
  customer?: { name?: string; phone?: string | null; email?: string | null };
  lines: { name: string; qty: number; price?: string | null; note?: string | null }[];
  note: string | null;
  pickup?: { asap?: boolean; at?: string | null };
  fulfilment?: { mode: string; shippingCents?: number; shipTo?: { name: string; line1: string; line2?: string | null; city: string; state: string; zip: string }; shipToSummary?: string | null };
  payment?: { status?: string; amount?: { total?: number } } | null;
  estimate?: number | null;
  status: string;
  statusLabel: string;
  tracking?: string | null;
  readyAt?: string | null;
  createdAt: string;
}

export interface StoreDomainInfo {
  check: { domain: string; available: boolean | null; message: string } | null;
  requests: { id: string; domain: string; status: string; adminNote?: string | null; createdAt: string }[];
  ownDomain: string | null;
  contact: string;
  endings: string[];
}

