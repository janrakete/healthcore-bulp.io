# Push notifications

Sends push notifications to tokens stored in the local database through Firebase Admin. The service is used by scenario `push_notification` actions; that action also creates a scenario alert.

## Flow

```text
server startup
  -> PushService loads Firebase service account at CONF_pushFirebaseKeyPath

scenario push_notification action
  -> read tokens from push_tokens
  -> send notification in batches of at most 500
  -> remove tokens Firebase identifies as permanently invalid
```

If the service-account file is missing, the service logs that sending is unavailable; notifications are not sent until Firebase is initialized.

## Files

| File | Role |
|------|------|
| `PushService.js` | Initializes Firebase Admin and sends/removes push tokens |
