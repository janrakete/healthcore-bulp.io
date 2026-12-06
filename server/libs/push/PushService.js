/**
 * =============================================================================================
 * Push Service - Services for managing push notification tokens with Firebase
 * ===========================================================================
 * Initializes Firebase Admin when its service-account key is available and
 * sends notifications to registered device tokens in batches of up to 500.
 *
 * Example: sendAll("Door left open", "Please check the entrance.") sends the
 * notification to registered tokens and removes tokens Firebase marks invalid.
 */

const appConfig = require("../../../config");
const path      = require("path");

const firebaseAdmin = require("firebase-admin");

const BATCH_SIZE = 500; // Firebase allows sending to max 500 tokens at once

class PushService {
  constructor() {
    this.initialized = false;
    const keyPath = path.resolve(__dirname, "..", appConfig.CONF_pushFirebaseKeyPath + "push-firebase-admin.json"); // CONF_pushFirebaseKeyPath is relative to server/libs
    if (!require("fs").existsSync(keyPath)) {
        common.conLog("Push Service: Firebase key file not found at " + keyPath + ". Sending push notifications will not work.", "red");
    }
    else {
        const serviceAccount = require(keyPath);
        firebaseAdmin.initializeApp({credential: firebaseAdmin.credential.cert(serviceAccount)});  
        
        this.permanentInvalidTokenErrors = [ // list of error codes that indicate a token is permanently invalid and should be deleted
            "messaging/invalid-registration-token",
            "messaging/registration-token-not-registered",
            "messaging/invalid-recipient",
            "messaging/invalid-argument"
        ];
        this.initialized = true;
    }
  }

  /**
   * Send a push notification to all registered tokens 
   * @param {string} title 
   * @param {string} body 
   */
    async sendAll(pushTitle, pushBody = "") {
        if (this.initialized === true) {
            common.conLog("Push Service: Starting to send push notification with title '" + pushTitle + "'", "yel");
            
            const results = database.prepare("SELECT token FROM push_tokens").all(); // get all registered push tokens
            const tokens  = results.map(result => result.token);
            
            if (tokens.length > 0) {
                const message               = {}; // build push message
                message.notification        = {};
                message.notification.title  = pushTitle;
                message.notification.body   = pushBody;

                try { 
                    const batchSize = BATCH_SIZE; // send in batches to respect Firebase limits
                    
                    for (let batchIndex = 0; batchIndex < tokens.length; batchIndex += batchSize) {
                        const batchTokens = tokens.slice(batchIndex, batchIndex + batchSize);
                        const batchMessage = {
                            notification: message.notification,
                            tokens: batchTokens
                        };
                        
                        common.conLog("Push Service: Trying to send push message in batch " + (batchIndex / batchSize + 1) + ":", "std", false);
                        common.conLog(batchMessage, "std", false);

                        const call = await firebaseAdmin.messaging().sendEachForMulticast(batchMessage);
                        common.conLog("Push Service: Successfully sent push notification to " + call.successCount + " tokens", "gre");

                        let tokenIndex = 0;
                        for (const response of call.responses) {
                            if (response.success === false) { // delete invalid token
                                common.conLog("Push Service: Error sending to token:", "red");
                                common.conLog(response.error, "std", false);

                                if (this.permanentInvalidTokenErrors.includes(response.error.errorInfo.code)) {
                                    database.prepare("DELETE FROM push_tokens WHERE rowid IN (SELECT rowid FROM push_tokens WHERE token = ? LIMIT 1)").run(batchTokens[tokenIndex]);
                                    common.conLog("Push Service: Removed invalid push token '" + batchTokens[tokenIndex] + "' from database", "std", false);
                                }
                            }
                            tokenIndex++;
                        }
                    }
                }
                catch (error) {
                    common.conLog("Push Service: Error sending push notification:", "red", false);
                    common.conLog(error, "std", false);
                }
            }
            else {
                common.conLog("Push Service: No push tokens registered, skipping push notification", "red");
            }
        }
        else 
        {
            common.conLog("Push Service: Cannot send push notification, Firebase not initialized", "red");
        }
    }
}

module.exports = PushService;