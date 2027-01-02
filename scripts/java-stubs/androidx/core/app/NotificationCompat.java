package androidx.core.app;

import android.app.Notification;
import android.app.PendingIntent;

/** Minimal stand-in for androidx NotificationCompat (only what AlarmRingService uses). */
public class NotificationCompat {
    public static final int PRIORITY_MAX = 2;
    public static final int PRIORITY_HIGH = 1;
    public static final int PRIORITY_DEFAULT = 0;
    public static final int PRIORITY_LOW = -1;
    public static final int PRIORITY_MIN = -2;
    public static final int VISIBILITY_PUBLIC = 1;
    public static final int VISIBILITY_PRIVATE = 0;
    public static final int VISIBILITY_SECRET = -1;
    public static final String CATEGORY_ALARM = "alarm";
    public static final String CATEGORY_REMINDER = "reminder";
    public static final String CATEGORY_CALL = "call";

    public static class Builder {
        public Builder(android.content.Context context) { }
        public Builder setContentTitle(CharSequence title) { return this; }
        public Builder setContentText(CharSequence text) { return this; }
        public Builder setSubText(CharSequence text) { return this; }
        public Builder setTicker(CharSequence ticker) { return this; }
        public Builder setSmallIcon(int icon) { return this; }
        public Builder setPriority(int priority) { return this; }
        public Builder setCategory(String category) { return this; }
        public Builder setVisibility(int visibility) { return this; }
        public Builder setFullScreenIntent(PendingIntent intent, boolean highPriority) { return this; }
        public Builder setOngoing(boolean ongoing) { return this; }
        public Builder setAutoCancel(boolean autoCancel) { return this; }
        public Builder setDefaults(int defaults) { return this; }
        public Builder setContentIntent(PendingIntent intent) { return this; }
        public Builder setDeleteIntent(PendingIntent intent) { return this; }
        public Builder setSound(android.net.Uri sound) { return this; }
        public Builder setWhen(long when) { return this; }
        public Builder setShowWhen(boolean show) { return this; }
        public Builder setColor(int color) { return this; }
        public Builder setColorized(boolean colorized) { return this; }
        public Builder addAction(int icon, CharSequence title, PendingIntent intent) { return this; }
        public Builder setForegroundServiceBehavior(int behavior) { return this; }
        public Notification build() { return null; }
    }
}
