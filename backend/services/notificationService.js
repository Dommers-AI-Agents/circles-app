// backend/services/notificationService.js
const { getFirestore, getMessaging } = require('../config/firebase');
const { localClock } = require('../utils/localClock');
const { COLLECTIONS, createNotification, validateNotification } = require('../models/FirestoreModels');
const emailService = require('./emailService');
const sseService = require('./sseService');
const { computeBadgeCount } = require('./badgeService');
const { categoryFor, prefKeyFor, shouldBadge, recordsRow, isUrgent, isStoresOnly, reachesStoresOnly } = require('./notificationTypes');
const flags = require('../config/flags');

const db = getFirestore();
const messaging = getMessaging();

class NotificationService {
  constructor() {
    this.messaging = messaging;
    this.db = db;
  }

  // Send notification to a specific user
  async sendToUser(userId, notification) {
    try {
      console.log(`🔔 sendToUser called for ${userId} with notification type: ${notification.type}`);
      
      // Get user document
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
      if (!userDoc.exists) {
        console.log(`🔔 User ${userId} not found in Firestore`);
        return { success: false, error: 'User not found' };
      }

      const userData = userDoc.data();

      // The bell row, for types that keep one (notificationTypes `record`),
      // whatever happens to the push below: muted, no phone, quiet hours —
      // the list is where someone catches up.
      if (recordsRow(notification.type) && !notification._rowWritten) {
        await this.writeRow(userId, notification);
      }
      
      // PUSH_DISABLED=1 (a staging copy): the bell row above is written, as
      // on the real server, and nothing leaves: no push, no browser push,
      // and no email in the push's place.
      if (flags.pushDisabled()) {
        return { success: false, error: 'Push disabled' };
      }

      const { deviceTokens = [], notificationPreferences = {} } = userData;

      // Can't reach them by push (no token, or notifications off on the
      // phone)? The important ones come by email instead. Their own switch
      // for this type still applies.
      if (this.isNotificationEnabled(notification.type, notificationPreferences)) {
        require('./emailFallback').maybeEmail(userId, userData, notification);
        // The web app, in any browser where they turned notifications on
        // (services/webPush: its own list, not deviceTokens). Same switches
        // and quiet hours as the phone; never delays or fails the push below.
        if (!this.isInQuietHours(notificationPreferences)) {
          require('./webPush').sendToUser(userId, notification).catch(() => {});
        }
      }
      
      console.log(`🔔 User ${userId} has ${deviceTokens.length} device tokens`);

      if (deviceTokens.length === 0) {
        console.log(`🔔 No device tokens for user ${userId}`);
        return { success: false, error: 'No device tokens' };
      }

      // Check if this notification type is enabled
      if (!this.isNotificationEnabled(notification.type, notificationPreferences)) {
        console.log(`🔔 Notification type ${notification.type} is disabled for user ${userId}`);
        return { success: false, error: 'Notification type disabled' };
      }

      // Check quiet hours
      if (this.isInQuietHours(notificationPreferences)) {
        console.log(`🔔 User ${userId} is in quiet hours, skipping notification`);
        return { success: false, error: 'Quiet hours' };
      }

      // APNs category (Lock Screen actions), from the one type table
      const category = categoryFor(notification.type);

      // The badge counts what is WAITING for this user — unread messages,
      // unanswered connection requests, unread rows in the Notifications list.
      // A push that leaves none of those behind (an "X added a place" banner,
      // say) gets no badge key at all, which leaves whatever is on the icon
      // untouched. Previously every push hardcoded `badge: 1`, and iOS SETS the
      // badge from that value, so an ephemeral banner put a 1 on the icon
      // pointing at something the app had no screen for, and nothing cleared it.
      let badgeValue;
      if (notification.badge !== undefined) {
        badgeValue = notification.badge;
      } else if (shouldBadge(notification.type)) {
        // Counted AFTER the caller has written its notification doc, so the
        // number the user sees already includes the thing we are announcing.
        badgeValue = await computeBadgeCount(userId);
      }

      // Prepare the message with enhanced iOS configuration
      const message = {
        notification: {
          title: notification.title,
          body: notification.body
          // Note: Do NOT include 'sound' here - it causes FCM errors
        },
        data: notification.data || {},
        apns: {
          payload: {
            aps: {
              alert: {
                title: notification.title,
                body: notification.body,
                ...(notification.subtitle && { subtitle: notification.subtitle })
                // Removed 'sound' from alert object - it goes at aps level
              },
              ...(badgeValue !== undefined && { badge: badgeValue }),
              sound: 'default',
              'content-available': 1,
              'mutable-content': 1, // Allows notification service extension to modify content
              // Time Sensitive for what someone is waiting on (notificationTypes `urgent`)
              'interruption-level': isUrgent(notification.type) ? 'time-sensitive' : 'active',
              'relevance-score': 1.0, // Ensures notifications persist in Notification Center
              'thread-id': notification.type || 'default', // Groups related notifications
              ...(category && { category }) // Add category if defined
            },
            // IMPORTANT: Add custom data at root level of payload (outside aps)
            // This ensures iOS can access the data when notification is tapped
            ...notification.data,
            // The SPECIFIC subtype (data.type) wins in the delivered payload —
            // the generic wrapper type used for preference gating was
            // overwriting it, so taps routed on the wrong string
            type: (notification.data && notification.data.type) || notification.type
          },
          headers: {
            'apns-priority': '10', // High priority for immediate delivery
            'apns-push-type': 'alert' // Explicitly set as alert notification
          }
        }
      };

      // Send per-platform. iOS keeps the notification+apns shape unchanged.
      // Android gets a DATA-ONLY message: a notification block would make the
      // FCM SDK post the tray notification itself and the tap would only
      // bring the task to front WITHOUT delivering data extras — the app's
      // own FcMessagingService builds the notification and owns tap routing.
      const iosTokens = deviceTokens.filter(dt => dt.platform !== 'android').map(dt => dt.token);
      const androidTokens = deviceTokens.filter(dt => dt.platform === 'android').map(dt => dt.token);
      const tokens = [...iosTokens, ...androidTokens];
      console.log(`🔔 Sending ${notification.type} notification to ${tokens.length} tokens for user ${userId} (${androidTokens.length} android)`);

      const sends = [];
      if (iosTokens.length > 0) {
        sends.push(this.messaging.sendEachForMulticast({ ...message, tokens: iosTokens }));
      }
      if (androidTokens.length > 0) {
        sends.push(this.messaging.sendEachForMulticast({
          data: {
            ...(notification.data || {}),
            title: notification.title || '',
            body: notification.body || '',
            type: (notification.data && notification.data.type) || notification.type || ''
          },
          android: { priority: 'high' },
          tokens: androidTokens
        }));
      }
      const results = await Promise.all(sends);
      const response = {
        successCount: results.reduce((n, r) => n + r.successCount, 0),
        failureCount: results.reduce((n, r) => n + r.failureCount, 0),
        responses: results.flatMap(r => r.responses)
      };

      console.log(`🔔 Notification send result - Success: ${response.successCount}, Failures: ${response.failureCount}`)
      
      // Handle failed tokens
      if (response.failureCount > 0) {
        const failedTokens = [];
        response.responses.forEach((resp, idx) => {
          if (!resp.success) {
            console.log(`🔔 ❌ Token failed: ${tokens[idx].substring(0, 20)}...`);
            console.log(`🔔 ❌ Error: ${resp.error?.message || 'Unknown error'}`);
            console.log(`🔔 ❌ Error code: ${resp.error?.code || 'No code'}`);
            failedTokens.push(tokens[idx]);
          }
        });
        
        // Only remove tokens with specific unrecoverable errors
        const unrecoverableErrors = ['messaging/invalid-registration-token', 'messaging/registration-token-not-registered'];
        const tokensToRemove = [];
        
        response.responses.forEach((resp, idx) => {
          if (!resp.success && resp.error?.code && unrecoverableErrors.includes(resp.error.code)) {
            tokensToRemove.push(tokens[idx]);
          }
        });
        
        if (tokensToRemove.length > 0) {
          console.log(`🔔 Removing ${tokensToRemove.length} invalid tokens`);
          await this.removeInvalidTokens(userId, tokensToRemove);
        }
      }

      return { 
        success: true, 
        successCount: response.successCount, 
        failureCount: response.failureCount,
        userId: userId,
        type: notification.type
      };
    } catch (error) {
      console.error('🔔 Error sending notification:', error);
      throw error;
    }
  }

  // Send notification to multiple users
  async sendToUsers(userIds, notification) {
    const results = [];
    for (const userId of userIds) {
      try {
        const result = await this.sendToUser(userId, notification);
        results.push({ userId, success: true, result });
      } catch (error) {
        results.push({ userId, success: false, error: error.message });
      }
    }
    return results;
  }

  // Check if notification type is enabled
  isNotificationEnabled(type, preferences) {
    // "Stores I follow only": everything else waits until they choose more
    if (isStoresOnly(preferences) && !reachesStoresOnly(type)) return false;
    const defaultPreferences = {
      newMessages: true,
      newSuggestions: true,
      newPlaces: true,
      connectionRequests: true,
      circleInvites: true,
      checkIns: true,
      dailySummary: true,
      discoveryPrompts: true,
      weekendRecommendations: true,
      socialActivity: true,
      milestones: true,
      tips: true
    };

    const preferencesKey = prefKeyFor(type);
    if (!preferencesKey) return true; // Allow unknown types by default

    return preferences[preferencesKey] !== false;
  }

  /**
   * A push that ALSO leaves a row in the bell. For the moments someone will
   * go looking for later — "did Dad get my invitation?", "did Mom say yes?" —
   * a push alone evaporates; the row is what they find. The push is sent
   * regardless of whether the row could be written.
   */
  async sendToUserWithRecord(userId, notification) {
    await this.writeRow(userId, notification);
    return this.sendToUser(userId, { ...notification, _rowWritten: true });
  }

  /** One Notifications-list row. Never throws; says so when it can't. */
  async writeRow(userId, notification) {
    try {
      const row = createNotification({
        userId,
        type: notification.type,
        title: notification.title,
        body: notification.body,
        data: notification.data || {}
      });
      const errors = validateNotification(row);
      if (errors.length > 0) {
        console.error(`🔔 Not recording ${notification.type} for ${userId}: ${errors.join('; ')}`);
        return null;
      }
      const ref = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(row);
      sseService.notifyUser(userId, 'new_notification', {
        notificationId: ref.id, type: row.type, title: row.title, body: row.body
      });
      return ref.id;
    } catch (error) {
      console.error(`🔔 Could not record ${notification.type} for ${userId}: ${error.message}`);
      return null;
    }
  }

  // Check if current time is in quiet hours.
  //
  // In the USER'S timezone. This used to read the server clock, which is UTC
  // on Cloud Run, so the window a user set was applied at their UTC offset
  // instead: 22:00-08:00 chosen by an Eastern user silenced 18:00-04:00 their
  // time. Every notification type on this path was affected.
  isInQuietHours(preferences) {
    if (!preferences.quietHoursEnabled) return false;

    const currentTime = localClock(preferences.timezone).minutes;

    const [startHour, startMin] = (preferences.quietHoursStart || '22:00').split(':').map(Number);
    const [endHour, endMin] = (preferences.quietHoursEnd || '08:00').split(':').map(Number);

    const startTime = startHour * 60 + startMin;
    const endTime = endHour * 60 + endMin;

    if (startTime <= endTime) {
      // Quiet hours don't cross midnight
      return currentTime >= startTime && currentTime < endTime;
    } else {
      // Quiet hours cross midnight
      return currentTime >= startTime || currentTime < endTime;
    }
  }

  // Remove invalid device tokens
  async removeInvalidTokens(userId, invalidTokens) {
    try {
      const userRef = db.collection(COLLECTIONS.USERS).doc(userId);
      const userDoc = await userRef.get();
      
      if (!userDoc.exists) return;

      const userData = userDoc.data();
      const deviceTokens = userData.deviceTokens || [];
      
      const validTokens = deviceTokens.filter(dt => !invalidTokens.includes(dt.token));
      
      await userRef.update({
        deviceTokens: validTokens,
        updatedAt: new Date().toISOString()
      });

      // Invalid tokens removed
    } catch (error) {
      console.error('🔔 Error removing invalid tokens:', error);
    }
  }

  // Notification templates
  async notifyNewMessage(senderId, recipientId, message) {
    const senderDoc = await db.collection(COLLECTIONS.USERS).doc(senderId).get();
    const senderName = senderDoc.exists ? senderDoc.data().displayName : 'Someone';
    const senderPhoto = senderDoc.exists ? senderDoc.data().profilePicture : null;

    // Format the message body based on type
    let notificationBody = message.content || 'Sent a message';
    
    // Handle different message types
    if (message.type === 'suggestion') {
      notificationBody = '📍 Sent a place suggestion';
    } else if (message.type === 'connection_request') {
      notificationBody = '👋 Wants to connect with you';
    } else if (message.metadata && message.metadata.kind === 'postcard') {
      // Widgets-tab postcard: rides the image type, but the alert should
      // say what it is, not "a photo".
      const place = message.metadata.placeName;
      notificationBody = place ? `📮 Sent you a postcard from ${place}` : '📮 Sent you a postcard';
    } else if (message.metadata && message.metadata.kind === 'video') {
      notificationBody = message.content ? `🎥 ${message.content}` : '🎥 Sent a video';
    } else if (message.mediaUrl) {
      notificationBody = message.content ? `📷 ${message.content}` : '📷 Sent a photo';
    }
    
    // Truncate long messages for notification
    if (notificationBody.length > 100) {
      notificationBody = notificationBody.substring(0, 97) + '...';
    }

    const notificationTitle = `💬 ${senderName}`;

    // Save notification to Firestore
    const notificationData = createNotification({
      userId: recipientId,
      type: 'new_message',
      title: notificationTitle,
      body: notificationBody,
      data: {
        senderId: senderId,
        senderName: senderName,
        senderPhoto: senderPhoto,
        messageId: message.id,
        conversationId: message.conversationId,
        messageContent: message.content
      }
    });

    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      
      // Send SSE event for real-time notification count update
      sseService.notifyUser(recipientId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'new_message',
        title: notificationData.title,
        body: notificationData.body,
        data: notificationData.data
      });
    } else {
      console.error('❌ Validation errors for message notification:', validationErrors);
    }

    // Still unread an hour from now → an email (services/messageEmailNudge)
    if (message.conversationId) {
      require('./messageEmailNudge').queue(recipientId, message.conversationId);
    }

    // Also send push notification
    await this.sendToUser(recipientId, {
      type: 'new_message',
      title: notificationTitle,
      body: notificationBody,
      badge: 1, // This will increment the app badge
      data: {
        type: 'new_message',
        senderId: senderId,
        messageId: message.id,
        conversationId: message.conversationId,
        // The phone's Notification Service Extension titles the banner with
        // these (a communication notification); without them it said
        // "Someone" (Wes, 2026-12-16: "it popped up on her phone as someone
        // sent a message instead of Wesley"). FCM data is strings only.
        ...(typeof senderName === 'string' && senderName.trim() && { senderName: senderName.trim() }),
        ...(typeof senderPhoto === 'string' && /^https?:\/\//.test(senderPhoto) && { senderPhoto })
      }
    });
  }

  async notifyNewSuggestion(suggestionData, targetUserIds) {
    const creatorDoc = await db.collection(COLLECTIONS.USERS).doc(suggestionData.userId).get();
    const creatorName = creatorDoc.exists ? creatorDoc.data().displayName : 'Someone';

    // Each recipient also gets a bell row (a directed suggestion already did)
    const message = {
      type: 'new_suggestion',
      title: 'New Suggestion',
      body: `${creatorName} created a suggestion: "${suggestionData.title}"`,
      data: {
        type: 'new_suggestion',
        suggestionId: suggestionData.id,
        creatorId: suggestionData.userId,
        fromUserId: suggestionData.userId
      }
    };
    await Promise.all((targetUserIds || []).map((id) => this.sendToUserWithRecord(id, message)));
  }

  // Someone tagged you in a Moment. Accepted connections only (validated at
  // tag time in videoController). Persists in-app + SSE + best-effort push;
  // data.type moment_tag routes the tap to the moment itself.
  async notifyMomentTag(recipientId, { taggerId, taggerName, taggerPhoto, videoId, placeId, placeName }) {
    const body = `${taggerName} tagged you in a Moment${placeName ? ` at ${placeName}` : ''}`;
    const notifData = {
      type: 'moment_tag',
      fromUserId: taggerId,
      fromUserName: taggerName,
      fromUserPhoto: taggerPhoto || null,
      videoId,
      placeId: placeId || null
    };

    const notificationData = createNotification({
      userId: recipientId,
      type: 'moment_tag',
      title: 'Tagged in a Moment',
      body,
      data: notifData
    });
    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      sseService.notifyUser(recipientId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'moment_tag',
        title: notificationData.title,
        body,
        data: notifData
      });
    } else {
      console.error('❌ Validation errors for moment tag notification:', validationErrors);
    }

    await this.sendToUser(recipientId, {
      type: 'moment_tag',
      title: 'Tagged in a Moment',
      body,
      data: notifData
    });
  }

  // Directed suggestion (recommend a place to one person). Persists an in-app
  // notification — recipients with push off must still see "X suggested … for
  // you" — then fires SSE and a best-effort push. Mirrors notifyConnectionRequest.
  async notifyDirectedSuggestion(suggestionData, recipientId) {
    const authorDoc = await db.collection(COLLECTIONS.USERS).doc(suggestionData.userId).get();
    const authorName = authorDoc.exists ? authorDoc.data().displayName : 'Someone';
    const authorPhoto = authorDoc.exists ? authorDoc.data().profilePicture : null;

    const placeName = (suggestionData.placeDetails && suggestionData.placeDetails.name) || 'a place';
    const body = `${authorName} suggested ${placeName} for you`;
    const notifData = {
      fromUserId: suggestionData.userId,
      fromUserName: authorName,
      fromUserPhoto: authorPhoto,
      suggestionId: suggestionData.id || suggestionData._id || null,
      placeId: suggestionData.placeId || null
    };

    // In-app notification doc (visible regardless of push settings)
    const notificationData = createNotification({
      userId: recipientId,
      type: 'new_suggestion',
      title: 'New Suggestion',
      body,
      data: notifData
    });
    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      sseService.notifyUser(recipientId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'new_suggestion',
        title: notificationData.title,
        body,
        data: notifData
      });
    } else {
      console.error('❌ Validation errors for directed suggestion notification:', validationErrors);
    }

    // Best-effort push
    await this.sendToUser(recipientId, {
      type: 'new_suggestion',
      title: 'New Suggestion',
      body,
      data: { type: 'new_suggestion', ...notifData }
    });
  }

  // A store-ownership claim needs admin review. Notifies the admin account
  // (ADMIN_NOTIFY_EMAIL) in-app + SSE + push so the claim isn't buried in
  // email. Mirrors notifyDirectedSuggestion.
  async notifyStoreClaimSubmitted(claim, claimId) {
    if (flags.adminAlertsDisabled()) return;
    const adminEmail = process.env.ADMIN_NOTIFY_EMAIL || 'sgroiwes@gmail.com';
    const adminSnap = await db.collection(COLLECTIONS.USERS)
      .where('email', '==', adminEmail).limit(1).get();
    if (adminSnap.empty) {
      console.error(`❌ store_claim notification: no user found for admin email ${adminEmail}`);
      return;
    }
    const adminUserId = adminSnap.docs[0].id;

    const businessName = claim.venueName || claim.placeName || 'a business';
    const claimerName = claim.userDisplayName || claim.contactName || 'Someone';
    const body = `${claimerName} claimed ${businessName} — tap to review`;
    const notifData = {
      claimId,
      fromUserId: claim.userId || null,
      fromUserName: claimerName,
      placeId: claim.placeId || claim.globalPlaceId || null,
      placeName: businessName
    };

    // In-app notification doc (visible regardless of push settings)
    const notificationData = createNotification({
      userId: adminUserId,
      type: 'store_claim',
      title: 'Store Claim to Review',
      body,
      data: notifData
    });
    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      sseService.notifyUser(adminUserId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'store_claim',
        title: notificationData.title,
        body,
        data: notifData
      });
    } else {
      console.error('❌ Validation errors for store claim notification:', validationErrors);
    }

    // Best-effort push (FCM data values must be strings; skip nulls)
    const pushData = { type: 'store_claim', claimId };
    for (const [k, v] of Object.entries(notifData)) {
      if (typeof v === 'string' && v) pushData[k] = v;
    }
    await this.sendToUser(adminUserId, {
      type: 'store_claim',
      title: 'Store Claim to Review',
      body,
      data: pushData
    });
  }

  // A new paying subscriber — consumer premium or FavCircles Business — is
  // revenue the owner wants to hear about the moment it happens. Notifies the
  // admin account (ADMIN_NOTIFY_EMAIL) in-app + SSE + push, mirroring
  // notifyStoreClaimSubmitted. Callers fire only on the signup TRANSITION
  // (not on routine re-verifies), so every alert is a genuinely new sub.
  async notifyAdminPremiumSignup({ scope, userId, userName, userEmail, productId, status, venueId }) {
    if (flags.adminAlertsDisabled()) return;
    const adminEmail = process.env.ADMIN_NOTIFY_EMAIL || 'sgroiwes@gmail.com';
    const adminSnap = await db.collection(COLLECTIONS.USERS)
      .where('email', '==', adminEmail).limit(1).get();
    if (adminSnap.empty) {
      console.error(`❌ premium_signup notification: no user found for admin email ${adminEmail}`);
      return;
    }
    const adminUserId = adminSnap.docs[0].id;

    // Best-effort venue name for Business subs — the alert reads better as
    // "Business sub for Demo Cafe" than a bare venue id.
    let venueName = null;
    if (venueId) {
      try {
        const venueDoc = await db.collection('stickerVenues').doc(venueId).get();
        if (venueDoc.exists) venueName = venueDoc.data().venueName || null;
      } catch (e) { /* name is decoration; the alert still goes out */ }
    }

    const who = userName || userEmail || userId || 'Someone';
    const isTrial = status === 'trial';
    const title = scope === 'business'
      ? `🏪 New Business subscriber${isTrial ? ' (trial)' : ''}`
      : `⭐ New premium subscriber${isTrial ? ' (trial)' : ''}`;
    const body = scope === 'business'
      ? `${who} subscribed to FavCircles Business${venueName ? ` for ${venueName}` : ''}`
      : `${who} signed up for premium`;

    const notifData = {
      scope,
      subscriberUserId: userId || null,
      subscriberName: who,
      productId: productId || null,
      status: status || null,
      venueId: venueId || null,
      venueName
    };

    // In-app notification doc (visible regardless of push settings)
    const notificationData = createNotification({
      userId: adminUserId,
      type: 'premium_signup',
      title,
      body,
      data: notifData
    });
    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      sseService.notifyUser(adminUserId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'premium_signup',
        title,
        body,
        data: notifData
      });
    } else {
      console.error('❌ Validation errors for premium signup notification:', validationErrors);
    }

    // Best-effort push (FCM data values must be strings; skip nulls)
    const pushData = { type: 'premium_signup' };
    for (const [k, v] of Object.entries(notifData)) {
      if (typeof v === 'string' && v) pushData[k] = v;
    }
    await this.sendToUser(adminUserId, {
      type: 'premium_signup',
      title,
      body,
      data: pushData
    });
  }

  // The claimant becomes a store owner the moment an admin approves — tell
  // them, or they only find out by stumbling into owner mode on their place.
  async notifyStoreClaimApproved(claim, claimId, venueId) {
    if (!claim.userId) {
      console.error(`❌ store_claim_approved: claim ${claimId} has no userId`);
      return;
    }

    const businessName = claim.venueName || claim.placeName || 'your store';
    const body = `You now manage ${businessName} on FavCircles — tap to set up your store`;
    const notifData = {
      claimId,
      venueId: venueId || null,
      placeId: claim.placeId || claim.globalPlaceId || null,
      placeName: businessName
    };

    // In-app notification doc (visible regardless of push settings)
    const notificationData = createNotification({
      userId: claim.userId,
      type: 'store_claim_approved',
      title: 'Store claim approved! 🎉',
      body,
      data: notifData
    });
    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      sseService.notifyUser(claim.userId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'store_claim_approved',
        title: notificationData.title,
        body,
        data: notifData
      });
    } else {
      console.error('❌ Validation errors for claim-approved notification:', validationErrors);
    }

    // Best-effort push (FCM data values must be strings; skip nulls)
    const pushData = { type: 'store_claim_approved', claimId };
    for (const [k, v] of Object.entries(notifData)) {
      if (typeof v === 'string' && v) pushData[k] = v;
    }
    await this.sendToUser(claim.userId, {
      type: 'store_claim_approved',
      title: 'Store claim approved! 🎉',
      body,
      data: pushData
    });
  }

  async notifyNewPlace(placeData, circleData, interestedUserIds) {
    const adderDoc = await db.collection(COLLECTIONS.USERS).doc(placeData.addedBy).get();
    const adderName = adderDoc.exists ? adderDoc.data().displayName : 'Someone';

    await this.sendToUsers(interestedUserIds, {
      type: 'new_place',
      title: 'New Place Added',
      body: `${adderName} added "${placeData.name}" to ${circleData.name}`,
      data: {
        type: 'new_place',
        placeId: placeData.id,
        circleId: circleData.id,
        adderId: placeData.addedBy
      }
    });
  }

  async notifyConnectionRequest(fromUserId, toUserId, connectionId = null) {
    const fromUserDoc = await db.collection(COLLECTIONS.USERS).doc(fromUserId).get();
    const fromUserName = fromUserDoc.exists ? fromUserDoc.data().displayName : 'Someone';
    const fromUserPhoto = fromUserDoc.exists ? fromUserDoc.data().profilePicture : null;
    
    const toUserDoc = await db.collection(COLLECTIONS.USERS).doc(toUserId).get();
    const toUserEmail = toUserDoc.exists ? toUserDoc.data().email : null;

    // Save notification to Firestore
    const notificationData = createNotification({
      userId: toUserId,
      type: 'connection_request',
      title: 'New Connection Request',
      body: `${fromUserName} wants to connect with you`,
      data: {
        fromUserId: fromUserId,
        fromUserName: fromUserName,
        fromUserPhoto: fromUserPhoto,
        connectionId: connectionId
      }
    });

    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      
      // Send SSE event for real-time notification count update
      sseService.notifyUser(toUserId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'connection_request',
        title: notificationData.title,
        body: notificationData.body,
        data: notificationData.data
      });
    } else {
      console.error('❌ Validation errors for connection request notification:', validationErrors);
    }

    // Send push notification
    await this.sendToUser(toUserId, {
      type: 'connection_request',
      title: 'New Connection Request',
      body: `${fromUserName} wants to connect with you`,
      data: {
        type: 'connection_request',
        fromUserId: fromUserId,
        // iOS's Accept/Decline notification actions read requestId
        requestId: connectionId || null,
        connectionId: connectionId || null
      }
    });
    
    // Also send email notification
    if (toUserEmail) {
      try {
        await emailService.sendConnectionRequestEmail(toUserEmail, fromUserName, fromUserId);
      } catch (emailError) {
        console.error('Failed to send connection request email:', emailError);
        // Don't throw - email failure shouldn't break the notification
      }
    }
  }

  // Connection ACCEPTED: persist an in-app notification + SSE + push for the
  // original requester. (This used to be a bare push from the controller, so
  // the Notifications screen never showed "X accepted your request" — and when
  // the push failed, the event vanished entirely.)
  async notifyConnectionAccepted(acceptingUserId, requesterUserId, connectionId = null) {
    const acceptingDoc = await db.collection(COLLECTIONS.USERS).doc(acceptingUserId).get();
    const acceptingName = acceptingDoc.exists ? acceptingDoc.data().displayName : 'Someone';
    const acceptingPhoto = acceptingDoc.exists ? acceptingDoc.data().profilePicture : null;

    const notificationData = createNotification({
      userId: requesterUserId,
      type: 'connection_accepted',
      title: 'Connection Accepted',
      body: `${acceptingName} accepted your connection request`,
      data: {
        fromUserId: acceptingUserId,
        fromUserName: acceptingName,
        fromUserPhoto: acceptingPhoto,
        connectionId: connectionId
      }
    });

    const validationErrors = validateNotification(notificationData);
    if (validationErrors.length === 0) {
      const notificationRef = await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      sseService.notifyUser(requesterUserId, 'new_notification', {
        notificationId: notificationRef.id,
        type: 'connection_accepted',
        title: notificationData.title,
        body: notificationData.body,
        data: notificationData.data
      });
    } else {
      console.error('❌ Validation errors for connection accepted notification:', validationErrors);
    }

    await this.sendToUser(requesterUserId, {
      type: 'connection_accepted',
      title: 'Connection Accepted',
      body: `${acceptingName} accepted your connection request`,
      data: {
        type: 'connection_accepted',
        acceptedByUserId: acceptingUserId
      }
    });
  }

  async notifyCircleInvite(inviterUserId, invitedUserId, circleData) {
    const inviterDoc = await db.collection(COLLECTIONS.USERS).doc(inviterUserId).get();
    const inviterName = inviterDoc.exists ? inviterDoc.data().displayName : 'Someone';

    await this.sendToUser(invitedUserId, {
      type: 'circle_invite',
      title: 'Circle Invitation',
      body: `${inviterName} invited you to view "${circleData.name}"`,
      data: {
        type: 'circle_invite',
        circleId: circleData.id,
        inviterId: inviterUserId
      }
    });
  }

  // Update badge count for a user
  async updateBadgeCount(userId) {
    if (flags.pushDisabled()) return;
    try {
      // One definition of the badge, shared with sendToUser and the sync
      // endpoint. This used to count messages and connection requests only,
      // so an unread like or comment never reached the icon.
      const totalUnread = await computeBadgeCount(userId);

      // Send silent notification to update badge
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
      if (!userDoc.exists) return;

      const { deviceTokens = [] } = userDoc.data();
      if (deviceTokens.length === 0) return;

      const message = {
        data: {
          badge: totalUnread.toString()
        },
        apns: {
          payload: {
            aps: {
              badge: totalUnread,
              'content-available': 1
            }
          }
        }
      };

      const tokens = deviceTokens.map(dt => dt.token);
      await this.messaging.sendEachForMulticast({
        ...message,
        tokens: tokens
      });

      // Badge count updated
    } catch (error) {
      console.error('🔔 Error updating badge count:', error);
    }
  }

  async sendPlaceCommentNotification(toUserId, fromUserId, placeId, placeName, commentText) {
    try {
      // Get the commenting user's details
      const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(fromUserId).get();
      if (!userDoc.exists) {
        console.log('🔔 Commenter user not found');
        return;
      }
      const fromUser = userDoc.data();

      const notification = {
        type: 'place_comment',
        title: `${fromUser.displayName} commented on ${placeName}`,
        body: commentText.substring(0, 100) + (commentText.length > 100 ? '...' : ''),
        data: {
          // iOS's tap router handles 'place_commented' (opens the place WITH
          // comments); 'place_comment' fell to the default and lost them
          type: 'place_commented',
          placeId: placeId,
          fromUserId: fromUserId
        }
      };

      await this.sendToUser(toUserId, notification);
    } catch (error) {
      console.error('🔔 Error sending place comment notification:', error);
    }
  }

  async sendPlaceLikeNotification(toUserId, fromUserId, placeId, placeName) {
    try {
      // Get the liking user's details
      const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(fromUserId).get();
      if (!userDoc.exists) {
        console.log('🔔 Liking user not found');
        return;
      }
      const fromUser = userDoc.data();

      // Get the place details to find circleId
      const placeDoc = await this.db.collection(COLLECTIONS.PLACES).doc(placeId).get();
      const place = placeDoc.exists ? placeDoc.data() : {};

      const notificationTitle = `${fromUser.displayName} liked ${placeName}`;
      const notificationBody = `Your place "${placeName}" received a new like!`;

      // Save notification to Firestore
      const notificationData = createNotification({
        userId: toUserId,
        type: 'place_like',
        title: notificationTitle,
        body: notificationBody,
        data: {
          fromUserId: fromUserId,
          fromUserName: fromUser.displayName,
          fromUserPhoto: fromUser.profilePicture || null,
          placeId: placeId,
          placeName: placeName,
          circleId: place.circleId || null
        }
      });

      const validationErrors = validateNotification(notificationData);
      if (validationErrors.length === 0) {
        await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      }

      // Also send push notification
      const pushNotification = {
        type: 'place_like',
        title: notificationTitle,
        body: notificationBody,
        data: {
          type: 'place_liked', // the string iOS's tap router handles
          placeId: placeId,
          fromUserId: fromUserId
        }
      };

      await this.sendToUser(toUserId, pushNotification);
    } catch (error) {
      console.error('🔔 Error sending place like notification:', error);
    }
  }

  async sendPlaceCommentNotification(toUserId, fromUserId, placeId, placeName, commentText) {
    try {
      // Get the commenting user's details
      const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(fromUserId).get();
      if (!userDoc.exists) {
        console.log('🔔 Commenting user not found');
        return;
      }
      const fromUser = userDoc.data();

      // Get the place details to find circleId
      const placeDoc = await this.db.collection(COLLECTIONS.PLACES).doc(placeId).get();
      const place = placeDoc.exists ? placeDoc.data() : {};

      const notificationTitle = `${fromUser.displayName} commented on ${placeName}`;
      const notificationBody = commentText.length > 50 ? commentText.substring(0, 50) + '...' : commentText;

      // Save notification to Firestore
      const notificationData = createNotification({
        userId: toUserId,
        type: 'place_comment',
        title: notificationTitle,
        body: notificationBody,
        data: {
          fromUserId: fromUserId,
          fromUserName: fromUser.displayName,
          fromUserPhoto: fromUser.profilePicture || null,
          placeId: placeId,
          placeName: placeName,
          circleId: place.circleId || null,
          commentText: commentText
        }
      });

      const validationErrors = validateNotification(notificationData);
      if (validationErrors.length === 0) {
        await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      }

      // Also send push notification
      const pushNotification = {
        type: 'place_comment',
        title: notificationTitle,
        body: notificationBody,
        data: {
          // iOS's tap router handles 'place_commented' (opens the place WITH
          // comments); 'place_comment' fell to the default and lost them
          type: 'place_commented',
          placeId: placeId,
          fromUserId: fromUserId
        }
      };

      await this.sendToUser(toUserId, pushNotification);
    } catch (error) {
      console.error('🔔 Error sending place comment notification:', error);
    }
  }

  // Send notification for new follower
  async sendFollowerNotification(toUserId, fromUserId, fromUserName) {
    try {

      // Get the recipient user to check notification preferences
      const toUserDoc = await this.db.collection(COLLECTIONS.USERS).doc(toUserId).get();
      if (!toUserDoc.exists) {
        console.log('🔔 Recipient user not found for follower notification');
        return { success: false, message: 'Recipient user not found' };
      }

      const toUser = toUserDoc.data();

      // A follow from one of our test accounts tells only Wes, who wants to
      // know about every follow (Wes, 2026-11-01: testing kept pinging
      // Brittany and Sal)
      const fromDoc = await this.db.collection(COLLECTIONS.USERS).doc(fromUserId).get();
      const { isHiddenAccount } = require('./hiddenAccounts');
      const { TOLD_OF_EVERY_FOLLOW_EMAILS } = require('./defaultAccounts');
      if (fromDoc.exists && isHiddenAccount(fromDoc.data())
          && !TOLD_OF_EVERY_FOLLOW_EMAILS.includes(String(toUser.email || '').toLowerCase())) {
        return { success: false, message: 'Follower is a test account' };
      }

      // Check if user wants follower notifications. Block ONLY on an explicit
      // opt-out — a missing newFollowers key must default to ON, matching the
      // `!== false` convention isNotificationEnabled uses for every other type.
      // (Legacy accounts have a sparse notificationPreferences like
      // {dailySummary:true}; the old `&& !newFollowers` test silently blocked
      // every one of them.)
      if (toUser.notificationPreferences && toUser.notificationPreferences.newFollowers === false) {
        console.log('🔔 User has disabled follower notifications');
        return { success: false, message: 'User has disabled follower notifications' };
      }

      // Create notification title and body
      const notificationTitle = 'New Follower';
      const notificationBody = `${fromUserName} started following you`;

      // The follower's avatar rides along so the notification row shows the
      // right face — without it, iOS cells had nothing to load and reused
      // cells kept the previous row's photo. Best-effort.
      let fromUserPhoto = null;
      try {
        const fromUserDoc = await this.db.collection(COLLECTIONS.USERS).doc(fromUserId).get();
        if (fromUserDoc.exists) fromUserPhoto = fromUserDoc.data().profilePicture || null;
      } catch (e) { /* photo is cosmetic */ }

      // Save notification to Firestore
      const notificationData = createNotification({
        userId: toUserId,
        type: 'new_follower',
        title: notificationTitle,
        body: notificationBody,
        data: {
          fromUserId: fromUserId,
          fromUserName: fromUserName,
          ...(fromUserPhoto ? { fromUserPhoto } : {})
        }
      });

      const validationErrors = validateNotification(notificationData);
      if (validationErrors.length === 0) {
        await this.db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
      }

      // Send push notification
      const pushNotification = {
        type: 'new_follower',
        title: notificationTitle,
        body: notificationBody,
        data: {
          type: 'new_follower',
          fromUserId: fromUserId
        }
      };

      await this.sendToUser(toUserId, pushNotification);

      return { success: true, message: 'Follower notification sent' };
    } catch (error) {
      console.error('🔔 Error sending follower notification:', error);
      return { success: false, message: 'Failed to send notification', error };
    }
  }
}

module.exports = new NotificationService();